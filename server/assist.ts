import { tr } from './lang.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Store, Doc } from './store.ts'
import type { Secrets } from './secrets.ts'
import type { Runtime, Runtimes } from './runtimes.ts'
import { engineOf, hasLogin, keyEnv, loginEnv, REFUSAL_DELAY, refusedAgain, type Sub } from './accounts.ts'
import { passEnv, sandboxArgs, sandboxReady, sweepLogin, type SandboxSpec } from './sandbox.ts'
import { cheapest, codexUsd, fallbackModels, fitTo, helperModel, helperSub, type Level } from '../src/models.ts'
import { feed, outlive, type Live, type Running } from './outlive.ts'
import { accountRefusal, claudeEnv, claudeTools, codexBare, parseLimitError, stopGroup, type EngineRun } from './engines.ts'
import { HttpError } from './auth.ts'
import { PLAIN, enrichAnswer, enrichAsk } from './enrich.ts'
import { cycleAnswer, cycleAsk } from './cycle-draft.ts'
import { firstTitle } from '../src/fields.ts'

/**
 * The org's helper model: one-shot, tool-less answers for the interface («Улучшить», «Собрать»), and the engine
 * call under the project manager's chat, which has tools and a session (server/pm.ts). It runs on a connected computer under the sign-in there,
 * among the same places as the manager's, or here through the org's own subscription: the one named in `org.assistant`, else the first Claude
 * plan, then ChatGPT (Codex without its shell). The model is the cheapest it has (a cycle: the middle one). Every call is counted in the `assists` table (cost, tokens, ok/failed), per org.
 */
export type AssistKind = 'enrich' | 'cycle' | 'skill'
export interface AssistResult { ok: true; kind: AssistKind; text: string; data?: unknown; model: string; engine: string; usd: number; tokens: number; ms: number }

const TIMEOUT_MS = Number(process.env.SDLC_ASSIST_TIMEOUT_MS ?? 90_000)
/** A whole cycle with its skills is a longer answer than one text. */
const CYCLE_TIMEOUT_MS = Math.max(TIMEOUT_MS, 240_000)
const MAX_PARALLEL = 3
/** One org may hold this many of the slots: the others keep theirs. */
const PER_ORG_PARALLEL = 2
/** Helper calls per org a minute: each one is a paid model call. */
const PER_MINUTE = 20

type Org = Doc & { assistant?: { subscriptionId?: string; model?: string } }
/** `sub`: none on a connected computer, the engine there has a sign-in of its own. */
export interface Account { sub?: Sub; engine: 'claude-code' | 'codex'; model: string }
type Paid = Account & { sub: Sub }
/** A call that keeps its session: the account and folder it lives in, and the tools it may call. */
/** `paid`: what the session had cost before: a resumed CLI reports the whole session's cost, not this call's. `lane`: places of its own, so a turn nobody waits for takes none from the people who do.
 * `away`: the runtime it works on, always: this server is one only where it runs agents. `onTool` hears of each use of the engine's own tools. */
export interface Session { account: Account; cwd: string; lane?: string; resume?: string; paid?: number; level?: Level; tools: EngineTools; away: Away; onTool?: (name: string, input: Record<string, unknown>) => void; onSession?: (id: string, usd: number) => void }
/** The server's own tools for one call: their address, the call's token, and what bounds the work (`timeoutMs`: of silence, not of the whole answer). */
export interface EngineTools { url: string; token: string; maxTurns?: number; budgetUsd?: number; timeoutMs: number }
/** The runtime a session works on, as a task's run does: the organization's container (server/cloud.ts), a connected computer, or this one (`box`: the walls its agents have when those are on).
 * `open`: a folder and a job for one call. `own`: which of the engine's own tools it has there; every one when not said. */
export interface Away { id: string; url: string; env: Record<string, string>; own?: Pick<EngineRun, 'tools' | 'readOnly' | 'bypass' | 'without' | 'root'>; box?: Omit<SandboxSpec, 'runDir'>; open: () => Live }
/** `restart`: a new message begins, what was streamed before it was said on the way. */
export type OnDelta = (s: string, restart?: boolean) => void
export type Agent = Doc & { name: string; role?: string; description?: string; systemPrompt?: string; skills?: string[]; model?: string; engine?: string; subscriptionId?: string; contextOff?: string[]; limitsOn?: boolean; maxTurns?: number; budgetUsd?: number; thinking?: string; environment?: string; tools?: string[]; permissions?: string }
type Pool = Doc & { members?: string[] }

/** A window with a percent left or less that has not refilled yet. */
const spent = (left?: number, reset?: number) => (left ?? 100) <= 1 && !(reset && reset <= Date.now())
/** When the account works again, as far as it is known; 0 for now. */
const freeAt = (s: Sub) => { const at = Math.max(s.refusal?.retryAt ?? 0, spent(s.limit5h, s.reset5hAt) ? s.reset5hAt ?? 0 : 0, spent(s.limitWeek, s.resetWeekAt) ? s.resetWeekAt ?? 0 : 0); return at > Date.now() ? at : 0 }

export class Assist {
  private busy = new Map<string, number>()
  private calls = new Map<string, number[]>()
  private store: Store
  private secrets: Secrets
  private runtimes: Runtimes
  private log: (s: string) => void
  constructor(store: Store, secrets: Secrets, runtimes: Runtimes, log: (s: string) => void) {
    this.store = store; this.secrets = secrets; this.runtimes = runtimes; this.log = log
    store.db.exec(`CREATE TABLE IF NOT EXISTS assists (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, kind TEXT NOT NULL, model TEXT, engine TEXT, at INTEGER NOT NULL,
      ms INTEGER NOT NULL, usd REAL NOT NULL, tokens INTEGER NOT NULL, ok INTEGER NOT NULL, error TEXT);
      CREATE INDEX IF NOT EXISTS assists_org ON assists (org_id, at);`)
  }

  /** What the helper has cost the org: the honest counter. */
  usage(orgId: string) {
    const rows = this.store.db.prepare(`SELECT kind, COUNT(*) n, SUM(usd) usd, SUM(tokens) tokens, SUM(1 - ok) failed FROM assists WHERE org_id = ? GROUP BY kind`)
      .all(orgId) as Array<{ kind: string; n: number; usd: number; tokens: number; failed: number }>
    const sum = (f: (r: typeof rows[number]) => number) => rows.reduce((a, r) => a + f(r), 0)
    return { count: sum(r => r.n), failed: sum(r => r.failed), usd: +sum(r => r.usd).toFixed(6), tokens: sum(r => r.tokens),
      byKind: Object.fromEntries(rows.map(r => [r.kind, { count: r.n, usd: +r.usd.toFixed(6), tokens: r.tokens, failed: r.failed }])) }
  }

  /** The account and model for this org, or why there is none. */
  pick(orgId: string, kind?: string): Paid {
    const org = this.store.get('orgs', orgId) as Org | undefined
    const all = (this.store.list('subscriptions', [orgId]) as Sub[]).sort((a, b) => Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0))
    const sub = helperSub(all, org?.assistant?.subscriptionId, hasLogin)
    if (!sub) throw new HttpError(409, this.need(orgId))
    const model = helperModel(Array.isArray(sub.models) ? sub.models as string[] : [], sub.provider, sub.id === org?.assistant?.subscriptionId ? org.assistant.model : undefined, kind)
    return { sub, engine: engineOf(sub.provider) === 'codex' ? 'codex' : 'claude-code', model: model ?? '' }
  }

  /** The subscription the helper would take can answer now. */
  private ready(orgId: string, chosenOnly = false): boolean {
    const chosen = (this.store.get('orgs', orgId) as Org | undefined)?.assistant?.subscriptionId, sub = helperSub(this.store.list('subscriptions', [orgId]) as Sub[], chosen, hasLogin)
    return !!sub && hasLogin(sub) && !freeAt(sub) && (!chosenOnly || sub.id === chosen)
  }
  /** The connected computer that answers, among the same places as the manager's (`Pm.spot`); none: a subscription does. One a person chose for the helper comes first. */
  private computer(orgId: string): { r: Runtime; engine: Account['engine'] } | undefined {
    if (this.ready(orgId, true)) return undefined
    for (const r of this.runtimes.places(orgId)) {
      if (this.runtimes.onSubs(r.id, orgId)) { if (this.ready(orgId)) return undefined; continue }
      const engine = (['claude-code', 'codex'] as const).find(e => !this.runtimes.lackOf(r, e, false))
      if (engine) return { r, engine }
    }
    return undefined
  }
  /** What to do when neither a computer nor a subscription can answer. */
  private need(orgId: string): string {
    const r = this.runtimes.places(orgId).find(r => !this.runtimes.onSubs(r.id, orgId)), lack = this.runtimes.lackOf(r, 'claude-code', false), or = tr('server.assist.or_add_a_claude_or')
    if (!r) return tr('server.assist.the_helper_needs_claude_or')
    return lack === 'offline' ? tr('server.assist.is_offline_turn_this_computer', { rName: r.name, or }) : lack === 'paused' ? tr('server.assist.is_paused_resume_it', { rName: r.name, or }) : tr('server.assist.is_not_signed_in_to', { rName: r.name, or })
  }
  /** One call there, in `tmp` here. Nobody waits for a machine that went away or never began: its job is dropped. */
  private there(r: Runtime, engine: Account['engine'], tmp: string, timeoutMs: number): Away {
    const { runtimes } = this
    return { id: r.id, url: r.url, env: {}, open: () => {
      const id = randomUUID(), dir = join(tmp, id), runDir = join(dir, 'run'), started = Date.now()
      mkdirSync(runDir, { recursive: true, mode: 0o700 })
      const remote = runtimes.remote(id, dir, runDir, runtimes.place(r, id, join(dir, 'work'), 'helper'), engine, { timeoutMs, idleMs: timeoutMs })
      return { dir, runDir, started, remote: { ...remote, alive: () => { if (!runtimes.online(r.id) || Date.now() - started > timeoutMs + 10_000) runtimes.drop(id); return remote.alive() } } }
    } }
  }

  /** The account and model a person chose for one cycle; nothing chosen: undefined, and `pick` decides. */
  private chosen(orgId: string, body: Record<string, unknown>): Account | undefined {
    if (body.subscriptionId === undefined && body.model === undefined) return undefined
    const sub = (this.store.list('subscriptions', [orgId]) as Sub[]).find(s => s.id === body.subscriptionId && (s.provider === 'anthropic' || s.provider === 'openai'))
    if (!sub) throw new HttpError(400, tr('server.app.there_is_no_such_subscription'))
    const models = Array.isArray(sub.models) && sub.models.length ? sub.models as string[] : fallbackModels(sub.provider)
    const model = models.find(m => m === body.model)
    if (!model) throw new HttpError(400, tr('server.assist.the_subscription_has_no_such', { subName: sub.name }))
    return { sub, engine: engineOf(sub.provider) === 'codex' ? 'codex' : 'claude-code', model }
  }

  private claudes(orgId: string): Sub[] {
    return (this.store.list('subscriptions', [orgId]) as Sub[]).filter(s => engineOf(s.provider) === 'claude-code').sort((a, b) => Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0))
  }

  /**
   * The project manager's account: its agent's subscription or pool, else the org's helper account, else any Claude plan.
   * Its session lives in one account's folder, so it stays on `held` while that one works, and moves to one that is
   * signed in and has limits left when it does not. Acting on records needs a model that reads a request right, so
   * without a choice of the org it is Sonnet, not the cheapest. `toShow`: the account is only to be shown, one that refuses will do.
   * When the agent's own account cannot work, another plan of the org answers until it can: `insteadOf` is the one it stands in for.
   * A turn tries a refused one again once its time comes; what is shown stays the stand-in until that works.
   */
  pmAccount(orgId: string, agent: Agent | undefined, held?: string, toShow = false): Paid & { models: string[]; insteadOf?: string } {
    const { org, chosen, subs, others } = this.pmSubs(orgId, agent)
    const usable = (s: Sub) => hasLogin(s) && s.status !== 'attention' && (toShow ? !s.refusal : (s.refusal?.retryAt ?? 0) <= Date.now()) && !spent(s.limit5h, s.reset5hAt) && !spent(s.limitWeek, s.resetWeekAt)
    const works = (l: Sub[]) => l.find(s => s.id === held && usable(s)) ?? l.find(usable), own = works(subs), other = own ? undefined : works(others)
    const sub = own ?? other ?? subs.find(s => !s.refusal && !freeAt(s)) ?? subs.find(s => !s.refusal) ?? (toShow ? subs[0] : undefined)
    if (!sub && subs.length) throw new HttpError(409, tr('server.assist.no_claude_or_chatgpt_subscription'))
    if (!sub) throw new HttpError(409, tr('server.assist.the_manager_needs_a_claude'))
    const models = Array.isArray(sub.models) && sub.models.length ? sub.models as string[] : fallbackModels(sub.provider)
    const want = [agent?.model, chosen.includes(sub) ? org?.assistant?.model : undefined].find(m => m && models.includes(m))
    const engine = engineOf(sub.provider) === 'codex' ? 'codex' : 'claude-code'
    // a stand-in without the agent's model gets the nearest it has
    const near = other && agent?.model ? fitTo(sub.provider, models, { engine: '', model: agent.model }).model : undefined
    return { sub, engine, models, ...(other ? { insteadOf: subs[0].id } : {}), model: want ?? near ?? (engine === 'codex' ? undefined : models.find(m => m.includes('sonnet'))) ?? cheapest(models) ?? '' }
  }
  /** When a plan of the manager has limit again; 0 when one has it now, or when only trying will tell. */
  pmReady(orgId: string, agent: Agent | undefined): number {
    const { subs, others } = this.pmSubs(orgId, agent), at = [...subs, ...others].filter(s => hasLogin(s) && s.status !== 'attention').map(freeAt)
    return at.length ? Math.min(...at) : 0
  }
  private pmSubs(orgId: string, agent: Agent | undefined) {
    // Claude first; Codex when the org has no Claude, its tools over MCP and no shell (codexBare)
    const org = this.store.get('orgs', orgId) as Org | undefined, all = [...this.claudes(orgId), ...(this.store.list('subscriptions', [orgId]) as Sub[]).filter(s => engineOf(s.provider) === 'codex').sort((a, b) => Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0))]
    const pool = (this.store.list('pools', [orgId]) as Pool[]).find(p => p.id === agent?.subscriptionId)
    // the agent's account nobody signed in to (the server's Claude of an org on ChatGPT alone) is no account: the others are
    const named = pool ? (pool.members ?? []).flatMap(id => all.filter(s => s.id === id)) : all.filter(s => s.id === agent?.subscriptionId), own = named.some(hasLogin) ? named : []
    const chosen = all.filter(s => s.id === org?.assistant?.subscriptionId)
    // plans only: an API key is paid by the token, so nobody is moved to one unasked, also when every plan is signed out.
    // The org's own choice counts while the agent has none; an org with keys alone has nothing else to answer with
    const any = [...chosen, ...all.filter(s => !chosen.includes(s))], free = any.filter(s => s.kind === 'plan' || !named.length && chosen.includes(s))
    return { org, chosen, subs: own.length ? own : free.length ? free : any, others: own.length ? free.filter(s => !own.includes(s)) : [] }
  }

  /** An API key as its engine reads it; nothing for a plan. An account nobody signed in to is refused in words. */
  keyed(sub: Sub, orgId: string): Record<string, string> {
    if (!hasLogin(sub)) throw new HttpError(409, tr('server.assist.sign_in_to_the_account', { subName: sub.name }))
    if (sub.kind !== 'api') return {}
    const v = this.secrets.valueOf(orgId, sub.secretName)
    if (!v) throw new HttpError(409, tr('server.assist.the_subscription_has_no_key', { subName: sub.name }))
    return keyEnv(sub.provider, v)
  }
  /** What an engine started on this computer gets: the account's own login or key. */
  env(sub: Sub, orgId: string): Record<string, string> {
    this.keyed(sub, orgId)
    const env = passEnv()   // the agents' allowlist, not the server's whole env
    if (sub.kind === 'api') return { ...env, ...this.keyed(sub, orgId) }
    for (const k of engineOf(sub.provider) === 'codex' ? ['OPENAI_API_KEY', 'CODEX_API_KEY'] : ['ANTHROPIC_API_KEY']) delete env[k]   // the plan's own login
    return { ...env, ...loginEnv(sub) }
  }

  /** Runs the helper once, or with `session` a turn of the manager on its runtime. `onDelta` gets the text as it is written (Claude only; Codex answers whole). `chosen`: a person's own choice, no other account stands in for it. */
  async run(orgId: string, kind: AssistKind | 'title' | 'pm', system: string, prompt: string | ((resumed: boolean) => string), onDelta?: OnDelta, signal?: AbortSignal,
    session?: Session, chosen?: Account): Promise<{ text: string; model: string; engine: string; usd: number; tokens: number; ms: number; row: string; resumed: boolean; subId?: string }> {
    const pc = session || chosen ? undefined : this.computer(orgId)
    let { sub, engine, model }: Account = session?.account ?? chosen ?? (pc ? { engine: pc.engine, model: helperModel([], pc.engine === 'codex' ? 'openai' : 'anthropic', undefined, kind) ?? '' } : this.pick(orgId, kind))
    let env = session ? session.away.env : pc ? {} : this.env(sub!, orgId)
    // a manager's answer takes minutes and a helper's seconds: each kind has its own places, so neither holds up the other; so has each computer
    const lane = session ? session.lane ?? 'pm' : pc ? `helper@${pc.r.id}` : 'helper', slot = `${lane}:${orgId}`
    if ((this.busy.get(lane) ?? 0) >= MAX_PARALLEL || (this.busy.get(slot) ?? 0) >= PER_ORG_PARALLEL) throw new HttpError(429, tr('server.assist.the_helper_is_busy_try'))
    const now = Date.now(), recent = (this.calls.get(orgId) ?? []).filter(t => now - t < 60_000)
    if (recent.length >= PER_MINUTE) throw new HttpError(429, tr('server.assist.too_many_requests_to_the'))
    recent.push(now); this.calls.set(orgId, recent)   // counted only once the busy checks passed
    const take = (d: number) => { for (const k of [lane, slot]) { const n = (this.busy.get(k) ?? 0) + d; if (n) this.busy.set(k, n); else this.busy.delete(k) } }
    take(1)
    const t0 = Date.now(), text = (resumed: boolean) => typeof prompt === 'string' ? prompt : prompt(resumed)
    const cwd = session ? session.cwd : mkdtempSync(join(tmpdir(), 'sdlc-assist-'))
    const timeoutMs = kind === 'cycle' ? CYCLE_TIMEOUT_MS : TIMEOUT_MS
    let away = session?.away ?? (pc && this.there(pc.r, pc.engine, cwd, timeoutMs))
    try {
      let resume = session?.resume
      const call = () => runEngine(engine, model, system, text(!!resume), env, cwd, onDelta, signal, session && { ...session, resume }, timeoutMs, away)
      let r = await call()
      // a resumed call that failed before any token (claude: «No conversation found…», error_during_execution) starts over once
      if (resume && r.error && !r.text && !r.tokens && !signal?.aborted && !accountRefusal(r.error)) {
        this.log(`assist org=${orgId} kind=${kind}: session ${resume} is gone, a new one starts`)
        resume = undefined
        r = await call()
      }
      // the computer went away or its engine did no work: a subscription answers, if there is one
      if (pc && r.error && !signal?.aborted) {
        const lack = this.runtimes.lackOf(this.runtimes.get(pc.r.id, orgId), pc.engine, false)
        if (lack || !r.tokens) {
          this.log(`assist org=${orgId} kind=${kind} runtime=${pc.r.id} failed: ${lack ?? r.error.slice(0, 200)}`)
          if (this.ready(orgId)) {
            ({ sub, engine, model } = this.pick(orgId, kind))
            env = this.env(sub!, orgId); away = undefined
            r = await call()
          } else if (lack) throw new HttpError(409, this.need(orgId))
        }
      }
      // an account the provider refuses before any work is marked, as for a task's run, and a one-shot goes on to the next one;
      // a session lives in its account's folder, so the manager moves with its next message
      for (const tried = new Set<string>(); ;) {
        const reason = sub && r.error && !r.tokens && !signal?.aborted ? accountRefusal(r.error) : undefined
        if (!reason || !sub) break
        this.store.patch('subscriptions', sub.id, { refusal: refusedAgain(sub.refusal, reason, Date.now()) }, 'server')
        this.log(`assist org=${orgId} kind=${kind}: subscription ${sub.id} refused (${reason})`)
        const next = session || chosen ? undefined : this.pick(orgId, kind)
        if (!next || tried.add(sub.id).has(next.sub.id)) break
        ;({ sub, engine, model } = next)
        env = this.env(sub, orgId)
        r = await call()
      }
      if (!r.error && sub?.refusal) this.store.patch('subscriptions', sub.id, { refusal: undefined }, 'server')
      // a spent plan is marked, as for a task's run: the manager's next turn takes another one, or waits for the refill
      const empty = session && sub?.kind === 'plan' && r.error && !signal?.aborted ? parseLimitError(r.error) : undefined
      if (sub && empty) this.store.patch('subscriptions', sub.id, { ...empty, ...(empty.reset5hAt || empty.resetWeekAt ? {} : { reset5hAt: Date.now() + REFUSAL_DELAY }) }, 'server')
      const total = r.usd, paid = resume ? session?.paid ?? 0 : 0
      if (total >= paid) r.usd = total - paid
      if (session && r.sessionId && total) session.onSession?.(r.sessionId, total)
      const ms = Date.now() - t0
      const row = this.record(orgId, kind, model, engine, ms, r.usd, r.tokens, !r.error, r.error)
      this.log(`assist org=${orgId} kind=${kind} model=${model} usd=${r.usd.toFixed(4)} ms=${ms}${away ? ` runtime=${away.id}` : ''}${session ? ` session=${r.sessionId ?? '-'}${resume ? ' resumed' : ' new'}` : ''}${r.error ? ` failed: ${r.error.slice(0, 200)}` : ''}`)
      if (r.error) throw new HttpError(502, tr('server.assist.the_helper_did_not_answer', { error: r.error }))
      return { text: r.text, model, engine, usd: r.usd, tokens: r.tokens, ms, row, resumed: !!resume, subId: sub?.id }
    } finally { take(-1); if (!session) rmSync(cwd, { recursive: true, force: true }) }
  }

  private record(orgId: string, kind: string, model: string, engine: string, ms: number, usd: number, tokens: number, ok: boolean, error?: string): string {
    const id = randomUUID()
    this.store.db.prepare(`INSERT INTO assists (id, org_id, kind, model, engine, at, ms, usd, tokens, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, orgId, kind, model, engine, Date.now(), ms, usd, tokens, ok ? 1 : 0, error?.slice(0, 300) ?? null)
    return id
  }

  /** Answers a request: builds the prompt from the org's real data, runs the helper, checks what came back. */
  async answer(orgId: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<AssistResult> {
    const kind = body.kind as AssistKind
    if (kind === 'enrich') {
      const ask = enrichAsk(this.store, orgId, body)
      const { row, resumed: _r, subId: _u, ...r } = await this.run(orgId, 'enrich', ask.system, ask.prompt, undefined, signal)
      const d = enrichAnswer(ask, parseJson(r.text))
      if (!d) { this.markBad(row); throw new HttpError(502, tr('server.assist.the_helpers_answer_came_in')) }
      return { ok: true, kind, ...r, text: d.text, data: d }
    }
    if (kind === 'cycle') {
      const text = str(body.text, 8000)   // what to change, the cycle as it stands and all that was asked before
      if (!text) throw new HttpError(400, tr('server.assist.there_is_no_description'))
      const chosen = this.chosen(orgId, body)
      const project = typeof body.projectId === 'string' && this.store.orgOf('projects', body.projectId) === orgId ? this.store.get('projects', body.projectId) : undefined
      const own = body.own === true
      const ask = cycleAsk(this.store, orgId, text, project, own)
      const { row, resumed: _r, subId: _u, ...r } = await this.run(orgId, 'cycle', ask.system, ask.prompt, undefined, signal, undefined, chosen)
      const d = cycleAnswer(this.store, orgId, parseJson(r.text), own)
      if (!d) { this.markBad(row); throw new HttpError(502, tr('server.assist.the_helpers_answer_came_in')) }
      return { ok: true, kind, ...r, text: d.name, data: d }
    }
    if (kind === 'skill') {
      const text = str(body.text, 4000), given = str(body.name, 60)
      if (!text) throw new HttpError(400, tr('server.assist.there_is_no_description'))
      const system = tr('prompts.assist.you_write_a_skill_a', { PLAIN: PLAIN() })
      const { row, resumed: _r, subId: _u, ...r } = await this.run(orgId, 'skill', system, tr('prompts.assist.what_the_agent_must_be', { given: !!(given), given2: (given) ? given : '', text }), undefined, signal)
      const d = parseJson(r.text) as { name?: unknown; description?: unknown; body?: unknown } | undefined
      const slug = (v: unknown) => (typeof v === 'string' ? v : '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
      const name = slug(given) || slug(d?.name)
      const description = typeof d?.description === 'string' ? d.description.trim().replace(/\s+/g, ' ').slice(0, 200) : ''
      const text2 = typeof d?.body === 'string' ? d.body.trim().slice(0, 12000) : ''
      if (!name || !description || !text2) { this.markBad(row); throw new HttpError(502, tr('server.assist.the_helpers_answer_came_in')) }
      return { ok: true, kind, ...r, text: name, data: { name, description, body: text2 } }
    }
    throw new HttpError(400, tr('server.assist.unknown_kind_of_request'))
  }

  /**
   * A better name for a task that still has the one taken from its description (`firstTitle`). A name a person wrote, before
   * or while the model thinks, is left alone; with no account, or no usable answer, the first one stays. Returns the name it has.
   */
  async nameTask(orgId: string, id: string): Promise<string> {
    const task = () => this.store.get('tasks', id) as (Doc & { title: string; description?: string }) | undefined
    const now = () => task()?.title ?? ''
    const first = now(), text = task()?.description ?? ''
    if (!text.trim() || first !== firstTitle(text)) return first
    const system = tr('prompts.assist.name_the_task_from_its')
    try {
      const r = await this.run(orgId, 'title', system, tr('prompts.assist.description', { text: str(text, 4000) }))
      const d = parseJson(r.text) as { title?: unknown } | undefined
      const title = typeof d?.title === 'string' ? d.title.replace(/\s+/g, ' ').trim().replace(/\.$/, '') : ''
      if (!title || title.length > 120) this.markBad(r.row)
      else if (now() === first) this.store.patch('tasks', id, { title, updatedAt: Date.now() }, 'server')
    } catch (e) { this.log(`org=${orgId} kind=title task=${id}: ${(e as Error).message}`) }
    return now()
  }

  /** An answer that arrived but could not be used is a failure in the counter too (its cost stays). */
  private markBad(id: string) {
    this.store.db.prepare(`UPDATE assists SET ok = 0, error = 'формат' WHERE id = ?`).run(id)   // i18n: a word of the table
  }
}

const str = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : ''

/** The first JSON object in a model's text (it may wrap it in a fence or a sentence). */
export function parseJson(text: string): unknown {
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return undefined
  try { return JSON.parse(text.slice(a, b + 1)) } catch { return undefined }
}

interface EngineOut { text: string; usd: number; tokens: number; error?: string; sessionId?: string }

/** Helper processes in flight: the server stops them when it closes. */
const live = new Set<ChildProcess>()
export function stopAssists() { for (const c of live) stopGroup(c, 2000) }

/**
 * One call of the engine's CLI, the prompt on stdin (Claude) or as the argument (Codex), here or on the runtime `away`. Without `session`
 * it is one-shot, with no tools, and leaves nothing. With it the engine runs on the session's runtime and only there; Claude keeps it
 * on disk, continuing `resume` when given. `session.tools` are the server's, over MCP, with the token only in the environment.
 */
function runEngine(engine: 'claude-code' | 'codex', model: string, system: string, prompt: string, env: Record<string, string>, cwd: string, onDelta?: OnDelta, signal?: AbortSignal, session?: Pick<Session, 'resume' | 'paid' | 'level' | 'tools' | 'onTool' | 'onSession'>, timeoutMs = TIMEOUT_MS, away?: Away): Promise<EngineOut> {
  const claude = engine === 'claude-code', tools = session?.tools
  const mcp = { mcpServers: tools ? { sdlc: { type: 'http', url: tools.url, headers: { Authorization: 'Bearer ${SDLC_PM_TOKEN}' } } } : {} }
  if (tools) env = { ...env, ...(claude ? { SDLC_PM_TOKEN: tools.token, ENABLE_TOOL_SEARCH: 'false' } : { SDLC_PM_AUTH: `Bearer ${tools.token}` }) }   // only what this call needs leaves this server
  if (claude && away) env = claudeEnv(env)
  const cmd = claude ? process.env.SDLC_CLAUDE_BIN || 'claude' : process.env.SDLC_CODEX_BIN || 'codex'
  const its = session && away ? claudeTools({ readOnly: false, bypass: true, ...away.own, away: !away.box }, ['mcp__sdlc']) : ['--tools', '']
  const args = claude
    ? ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', model, ...its, ...(session && !its.includes('--allowedTools') ? ['--allowedTools', 'mcp__sdlc'] : []), session ? '--append-system-prompt' : '--system-prompt', system,
       '--setting-sources', '', '--strict-mcp-config', '--mcp-config', JSON.stringify(mcp), ...(its.includes('--disable-slash-commands') ? [] : ['--disable-slash-commands']), ...(tools && !tools.maxTurns ? [] : ['--max-turns', String(tools?.maxTurns ?? 1)]),
       ...(session?.level ? ['--effort', session.level] : []),
       ...(tools?.budgetUsd ? ['--max-budget-usd', String(tools.budgetUsd)] : []),
       ...(session ? (session.resume ? ['--resume', session.resume] : []) : ['--no-session-persistence'])]
    : ['exec', '--json', '--skip-git-repo-check', ...(away ? [] : ['-C', cwd]), '-m', model, '-s', 'read-only', ...codexBare(),
       // the manager's tools, as a task's MCP is given to Codex (server/engines.ts): approved, the token in the env
       ...(tools ? ['-c', 'mcp_servers.sdlc.default_tools_approval_mode="approve"', '-c', `mcp_servers.sdlc.url=${JSON.stringify(tools.url)}`, '-c', 'mcp_servers.sdlc.env_http_headers.Authorization="SDLC_PM_AUTH"'] : []),
       `${system}\n\n---\n\n${prompt}`]
  return new Promise(resolve => {
    if (signal?.aborted) return resolve({ text: '', usd: 0, tokens: 0, error: tr('server.assist.the_request_was_cancelled') })
    const child = away ? undefined : spawn(cmd, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    if (child) live.add(child)
    let gone = false, far: Running | undefined, kill: NodeJS.Timeout | undefined
    const halt = () => { if (child) stopGroup(child, 2000); else far?.stop() }
    const used = new Set<string>()   // calls of the engine's tools told already
    const leave = () => { gone = true; halt() }   // the person closed the page: a paid call nobody reads stops
    signal?.addEventListener('abort', leave, { once: true })
    let stderr = '', text = '', streamed = '', usd = 0, tokens = 0, seenIn = 0, seenOut = 0, error: string | undefined, timedOut = false, sessionId: string | undefined
    const onLine = (line: string) => {
      let d: any
      try { d = JSON.parse(line) } catch { return }
      if (claude) {
        if (typeof d.session_id === 'string' && d.session_id && d.session_id !== sessionId) { sessionId = d.session_id as string; if (!d.is_error) session?.onSession?.(sessionId, session.resume === sessionId ? session.paid ?? 0 : 0) }
        if (d.type === 'stream_event' && d.event?.type === 'content_block_delta' && d.event.delta?.type === 'text_delta') { streamed += d.event.delta.text; onDelta?.(d.event.delta.text) }
        else if (d.type === 'stream_event' && d.event?.type === 'message_start') { if (streamed) { streamed = ''; onDelta?.('', true) } const u = d.event.message?.usage ?? {}; seenIn = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) }
        else if (d.type === 'stream_event' && d.event?.type === 'message_delta') seenOut = d.event.usage?.output_tokens ?? seenOut
        else if (d.type === 'assistant') { for (const b of d.message?.content ?? []) if (b.type === 'tool_use' && !used.has(b.id)) { used.add(b.id); session?.onTool?.(b.name, b.input ?? {}) } }
        else if (d.type === 'result') {
          const u = d.usage ?? {}
          text = d.is_error ? '' : d.result ?? ''; usd = d.total_cost_usd ?? 0
          tokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0)
          if (d.is_error) error = d.subtype === 'success' ? (d.result || tr('shared.assist.error')) : [d.subtype, typeof d.result === 'string' ? d.result : ''].filter(Boolean).join(': ')
        }
      } else {
        const item = d.item ?? {}
        if (d.type === 'item.completed' && item.type === 'agent_message') text = item.text ?? ''
        else if (d.type === 'turn.completed') {
          const u = d.usage ?? {}
          tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0)
          usd = codexUsd(model, { input: (u.input_tokens ?? 0) - (u.cached_input_tokens ?? 0), cached: u.cached_input_tokens ?? 0, output: u.output_tokens ?? 0 }, u.input_tokens)
        } else if (d.type === 'turn.failed' || d.type === 'error') error = d.error?.message ?? d.message ?? tr('shared.assist.error')
      }
    }
    const end = (code: number | null) => {
      clearTimeout(kill); if (child) live.delete(child); signal?.removeEventListener('abort', leave)
      if (!text && streamed) text = streamed
      if (!tokens) tokens = seenIn + seenOut   // cut short: the tokens streamed so far are real; the price is not known and stays 0
      const err = gone ? tr('server.assist.the_request_was_cancelled') : timedOut ? tr('server.assist.ran_out_of_time') : error ?? (away && !session && code === null ? tr('server.assist.the_computer_did_not_answer') : undefined) ?? (code !== 0 ? tr('server.assist.the_engine_ended_with_code', { code, stderr: stderr.trim().slice(-300) }) : !text.trim() ? tr('server.assist.empty_answer') : undefined)
      resolve({ text, usd, tokens, error: err, sessionId })
    }
    if (!child) {   // on another machine its clocks run there
      const l = away!.open(), broken = (e: unknown) => { stderr = String(e); end(null) }
      try {
        far = outlive(l, { cwd, timeoutMs: 0, idleMs: tools?.timeoutMs ?? timeoutMs, onLines: x => x.forEach(onLine), cmd: () => ({ cmd: [...(away!.box && sandboxReady() ? ['bwrap', ...sandboxArgs(engine, cmd, cwd, env, { ...away!.box, runDir: l.runDir })] : []), cmd, ...args], env: { ...env, SDLC_RUN_DIR: l.runDir }, ...(claude ? { input: prompt } : {}) }) })
        if (claude) feed(l.dir, '')
        far.done.then(r => { stderr = r.stderr; timedOut = !!r.timedOut; end(r.code) }, broken).finally(() => { sweepLogin(l.runDir); rmSync(l.dir, { recursive: true, force: true }) })
      } catch (e) { broken(e) }
      return
    }
    kill = setTimeout(() => { timedOut = true; halt() }, timeoutMs)
    child.stderr!.on('data', d => { stderr = (stderr + d.toString()).slice(-600) })
    child.stdin!.on('error', () => {})
    child.stdin!.end(claude ? prompt : '')
    createInterface({ input: child.stdout! }).on('line', onLine)
    child.on('error', e => { stderr += String(e) })
    child.on('close', end)
  })
}
