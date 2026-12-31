import { tr, rec } from './lang.ts'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Store, Doc, Change } from './store.ts'
import type { Secrets } from './secrets.ts'
import { nextKey, projectKey } from '../src/keys.ts'
import { githubOf, usedRepos } from './task-repos.ts'
import { DEFAULT_SPEC, firesAt, validSpec, type Spec } from '../src/cron.ts'

/**
 * Input channels: where a cycle's tasks come from besides a person.
 * A trigger card names its channel; this makes each one real:
 *   cron      a schedule fires a task into the step after the trigger (server's local time; never twice for one minute,
 *             never while the previous task of that trigger is still open);
 *   webhook,
 *   alert,
 *   github    POST /api/hooks/<token> creates a task: GitHub issue events, Alertmanager alerts, or any JSON {title, text};
 *   github    also polls one GitHub repository of the board's tasks for new issues, so no public address is needed;
 *   telegram  a bot (its token from the org's secrets) turns messages from allowed chats into tasks and answers.
 * What a trigger last did is written on its cycle as `inputs[nodeId]` (server-owned), for the builder to show.
 */
type Node = { id: string; data: { kind: string; title: string; subtitle?: string; channel?: string; schedule?: Spec; disabled?: boolean; secret?: string; allow?: string; label?: string; trusted?: boolean; repo?: string } }
type Flow = Doc & { projectId: string; name: string; nodes: Node[]; edges: Array<{ source: string; target: string }>; inputs?: Record<string, Input>; order?: number }
type Project = Doc & { orgId: string; name: string; key?: string; lastKey?: number }
type Task = Doc & { projectId: string; flowId: string; key: number; title: string; stepId: string; state: string; source?: Source; hold?: boolean; repo?: string }
export type Source = { channel: string; trigger: string; ref?: string; url?: string; chat?: string; from?: string }
export type Input = { token?: string; lastAt?: number; lastTask?: string; note?: string; error?: string; channel?: string; repo?: string }   // repo: the code a GitHub card follows; channel: the one the note, error and last task are about

export interface ChannelOptions {
  log: (s: string) => void
  telegramApi?: string        // https://api.telegram.org
  githubApi?: string          // https://api.github.com
  telegramWaitSec?: number    // long-poll wait (25)
  githubEveryMs?: number      // poll a repository this often (120 s)
  tickMs?: number             // schedules and pollers are looked at this often (20 s)
}

const HOOK_CHANNELS = new Set(['webhook', 'alert', 'github'])
const PER_HOUR = 30            // tasks one trigger may create in an hour from outside: a loop or a flood stops here
const PAGE_SIZE = 30           // GitHub issues per request
const MAX_PAGES = 5            // pages one poll may read looking for what is new
const CATCH_UP_MIN = 60        // a schedule missed while the server was down fires once if it was due within the hour
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>(r => {
  const onAbort = () => { clearTimeout(t); r() }
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); r() }, ms)   // the timer path must not leave its listener behind
  signal?.addEventListener('abort', onAbort, { once: true })
})

export class Channels {
  private store: Store; private secrets: Secrets; private opts: Required<ChannelOptions>
  private ticker?: NodeJS.Timeout
  private bots = new Map<string, { stop: AbortController; token: string }>()    // by the token's hash
  private polled = new Map<string, number>()                                       // GitHub: trigger → last poll
  private recent = new Map<string, number[]>()                                     // trigger → creation times this hour
  private told = new Map<string, number>()                                         // Telegram chats told they are not allowed
  private stopped = false

  constructor(store: Store, secrets: Secrets, opts: ChannelOptions) {
    this.store = store; this.secrets = secrets
    this.opts = { telegramApi: 'https://api.telegram.org', githubApi: 'https://api.github.com', telegramWaitSec: 25, githubEveryMs: 120_000, tickMs: 20_000, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) } as Required<ChannelOptions>
    store.db.exec(`CREATE TABLE IF NOT EXISTS channel_state (k TEXT PRIMARY KEY, v TEXT NOT NULL)`)
    store.onChange(c => this.onChange(c))
  }

  start() {
    this.migrate()
    this.ticker = setInterval(() => this.tick(), this.opts.tickMs)
    this.ticker.unref()
    this.tick()
  }

  stop() {
    this.stopped = true
    if (this.ticker) clearInterval(this.ticker)
    for (const b of this.bots.values()) b.stop.abort()
    this.bots.clear()
  }

  /** Schedules made before they fired did nothing; now that they fire, the ones made before start switched off. */
  private migrate() {
    if (this.state('mig:service-cron-off')) return
    for (const f of this.store.all('flows') as Flow[]) {
      if (!Array.isArray(f.nodes)) continue
      const nodes = f.nodes.map(n => n.data?.kind === 'trigger' && n.data.channel === 'cron' && n.data.disabled === undefined ? { ...n, data: { ...n.data, disabled: true } } : n)
      if (JSON.stringify(nodes) !== JSON.stringify(f.nodes)) this.store.put('flows', { ...f, nodes }, this.store.orgOf('flows', f.id)!, 'server')
    }
    this.setState('mig:service-cron-off', '1')
  }

  // --- the tick: schedules, GitHub polls, Telegram bots ---

  tick(now = Date.now()) {
    if (this.stopped) return
    const bots = new Map<string, { token: string }>()
    this.keepOffCron(now)
    for (const { flow, node } of this.triggers()) {
      try {
        const ch = node.data.channel
        const inp = flow.inputs?.[node.id]
        if ((inp?.error || inp?.note || inp?.lastAt) && inp.channel !== ch) this.note(flow, node, {})   // the card switched channel: its old error and last task go
        if (ch === 'cron') this.cron(flow, node, now)
        else if (ch === 'github' && now - (this.polled.get(key(flow, node)) ?? 0) >= this.opts.githubEveryMs) {
          this.polled.set(key(flow, node), now)
          void this.pollGithub(flow, node).catch(e => this.note(flow, node, { error: clean(String((e as Error)?.message ?? e)) }))
        } else if (ch === 'telegram') {
          const token = this.secretOf(flow, node.data.secret)
          if (!token) { this.note(flow, node, { error: node.data.secret ? tr('server.channels.the_secret_was_not_found', { secret: node.data.secret }) : tr('server.channels.choose_a_secret_with_the') }); continue }
          const h = hash(token)
          if (!bots.has(h)) bots.set(h, { token })
        }
      } catch (e) { this.opts.log(`channels ${key(flow, node)}: ${(e as Error)?.message ?? e}`) }
    }
    for (const [h, b] of this.bots) if (!bots.has(h)) { b.stop.abort(); this.bots.delete(h) }
    for (const [h, { token }] of bots) if (!this.bots.has(h)) {
      const stop = new AbortController()
      this.bots.set(h, { stop, token })
      void this.bot(h, token, stop.signal)
    }
  }

  /** Every enabled trigger card of every cycle, in the cycles' order. */
  private triggers(): Array<{ flow: Flow; node: Node }> {
    const out: Array<{ flow: Flow; node: Node }> = []
    const flows = (this.store.all('flows') as Flow[]).filter(f => Array.isArray(f.nodes)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    for (const flow of flows) for (const node of flow.nodes) if (node?.data?.kind === 'trigger' && !node.data.disabled) out.push({ flow, node })
    return out
  }

  /** A switched-off schedule keeps its clock current, so turning it on does not fire for a minute that passed while it was off. */
  private keepOffCron(now: number) {
    const minute = Math.floor(now / 60_000) * 60_000
    for (const flow of this.store.all('flows') as Flow[]) for (const node of Array.isArray(flow.nodes) ? flow.nodes : [])
      if (node?.data?.kind === 'trigger' && node.data.channel === 'cron' && node.data.disabled && this.state(`cron:${key(flow, node)}`) !== undefined) this.setState(`cron:${key(flow, node)}`, String(minute))
  }

  private cron(flow: Flow, node: Node, now: number) {
    const spec = node.data.schedule ?? DEFAULT_SPEC   // what the card shows when no time was picked
    if (!validSpec(spec)) return
    const k = `cron:${key(flow, node)}`
    const minute = Math.floor(now / 60_000) * 60_000
    const last = Number(this.state(k) ?? 0)
    if (last === minute) return
    this.setState(k, String(minute))
    if (!last) return                                     // first sight: count from now, no backfill
    let due = 0
    for (let t = Math.max(last + 60_000, minute - (CATCH_UP_MIN - 1) * 60_000); t <= minute; t += 60_000) if (firesAt(spec!, new Date(t))) due = t
    if (!due) return
    const open = (this.store.find('tasks', 'source.trigger', key(flow, node), this.store.orgOf('flows', flow.id)) as Task[]).find(t => t.stepId !== 'done')
    if (open) { this.note(flow, node, { note: tr('server.channels.the_run_at_was_skipped', { due: stamp(due) }) }); return }
    const next = this.nextNode(flow, node)
    this.create(flow, node, { title: `${next?.data.title ?? flow.name} · ${stamp(due)}`, description: [next?.data.subtitle, rec('events.channels.created_by_the_schedule')].filter(Boolean).join('\n\n') }, { channel: 'cron', trigger: key(flow, node) }, false)
  }

  // --- task creation ---

  /** Creates a task in the step after the trigger; the runner takes it from there. */
  create(flow: Flow, node: Node, t: { title: string; description?: string }, source: Source, limited = true, repo?: string): { ok: true; task: Task; duplicate?: true } | { ok: false; status: number; error: string } {
    const project = this.store.get('projects', flow.projectId) as Project | undefined
    const orgId = this.store.orgOf('flows', flow.id)
    if (!project || !orgId) return { ok: false, status: 404, error: tr('server.channels.a_cycle_without_a_project') }
    if (!this.nextNode(flow, node)) { this.note(flow, node, { error: tr('server.channels.the_input_is_not_linked') }); return { ok: false, status: 409, error: tr('server.channels.the_input_is_not_linked_2') } }
    if (source.ref) {
      const dup = (this.store.find('tasks', 'source.ref', source.ref, orgId) as Task[]).find(x => x.flowId === flow.id)
      if (dup) return { ok: true, task: dup, duplicate: true }
    }
    const now = Date.now()
    if (limited) {
      const recent = (this.recent.get(key(flow, node)) ?? []).filter(x => now - x < 3_600_000)
      if (recent.length >= PER_HOUR) { this.note(flow, node, { error: tr('server.channels.more_than_tasks_in_an', { PERHOUR: PER_HOUR }) }); return { ok: false, status: 429, error: tr('server.channels.too_many_tasks_in_an') } }
      recent.push(now); this.recent.set(key(flow, node), recent)
    }
    const keyN = nextKey(project, this.store.list('tasks', [orgId]) as Task[])
    // a public repository's issues are anyone's words: an agent with tools must not take them as orders unasked
    const hold = source.channel === 'github' && !node.data.trusted
    const task: Task = {
      id: randomUUID().slice(0, 8), projectId: project.id, flowId: flow.id, key: keyN,
      title: String(t.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || tr('server.channels.untitled'), description: t.description === undefined ? undefined : String(t.description).slice(0, 20_000),
      stepId: this.nextNode(flow, node)?.id ?? 'done', state: 'queued', priority: 'normal', costUsd: 0, createdAt: now, updatedAt: now,
      source, ...(repo ? { repo } : {}), ...(hold ? { hold: true } : {}),
      log: [{ at: now, text: rec('events.channels.came_from', { CHANNELNAME: CHANNEL_NAME[source.channel] ?? source.channel, from: !!(source.from), from2: (source.from) ? source.from : '', hold: !!(hold) }) }],
    }
    this.store.put('tasks', task, orgId, 'channel')
    this.note(flow, node, { lastAt: now, lastTask: task.id, error: undefined, note: undefined })
    this.opts.log(`channels ${source.channel} → task ${projectKey(project)}-${keyN} in ${flow.id}`)
    return { ok: true, task }
  }

  private nextNode(flow: Flow, node: Node): Node | undefined {
    const e = flow.edges.find(x => x.source === node.id && flow.nodes.some(n => n.id === x.target && n.data.kind !== 'trigger'))
    return e ? flow.nodes.find(n => n.id === e.target) : undefined
  }

  // --- webhooks ---

  /** A new address for a trigger (or a new one in place of the old): the old address stops working. */
  newHook(flowId: string, nodeId: string): string {
    const flow = this.store.get('flows', flowId) as Flow | undefined
    const node = flow?.nodes?.find(n => n.id === nodeId && n.data?.kind === 'trigger')
    if (!flow || !node) throw Object.assign(new Error(tr('server.channels.there_is_no_such_input')), { status: 404 })
    const token = randomBytes(24).toString('base64url')
    this.note(flow, node, { token })
    return token
  }

  /** An outside call to /api/hooks/<token>. */
  async hook(token: string, headers: Record<string, string | string[] | undefined>, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    try { return await this.hookOf(token, headers, body) } catch { return { status: 400, body: { error: tr('server.channels.could_not_read_the_request') } } }
  }
  /** Is there a trigger with this address (checked before the body is read). */
  knows(token: string) { return token.length >= 20 && !!this.byToken(token) }

  private async hookOf(token: string, headers: Record<string, string | string[] | undefined>, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    const found = token.length >= 20 ? this.byToken(token) : undefined
    if (!found) return { status: 404, body: { error: tr('server.app.there_is_no_such_address') } }
    const { flow, node } = found
    if (node.data.disabled) return { status: 409, body: { error: tr('server.channels.the_input_is_off') } }
    const event = String(headers['x-github-event'] ?? '')
    const trigger = key(flow, node)
    let t: { title: string; description?: string } | undefined, source: Source = { channel: node.data.channel ?? 'webhook', trigger }, code: string | undefined
    if (event === 'ping') return { status: 200, body: { ok: true, pong: true } }
    if (event) {
      const issue = body.issue as { number?: number; title?: string; body?: string; html_url?: string; labels?: Array<{ name?: string }>; pull_request?: unknown } | undefined
      const repo = String((body.repository as { full_name?: string } | undefined)?.full_name ?? '')
      const action = String(body.action ?? '')
      const want = node.data.label?.trim()
      if (event === 'issues' && issue && (action === 'opened' || action === 'labeled' && want) && !issue.pull_request) {
        if (want && !issue.labels?.some(l => l.name === want)) return { status: 202, body: { ok: true, ignored: tr('server.channels.no_label', { want }) } }
        t = { title: `#${issue.number} ${issue.title ?? ''}`, description: [issue.body ?? '', issue.html_url ?? ''].filter(Boolean).join('\n\n') }
        source = { ...source, channel: 'github', ref: `github:${repo.toLowerCase()}#${issue.number}`, url: issue.html_url }
        code = await this.codeAt(flow, repo)
      } else return { status: 202, body: { ok: true, ignored: `${event}${action ? `.${action}` : ''}` } }
    } else if (Array.isArray(body.alerts)) {
      const alerts = (body.alerts as Array<{ status?: string; labels?: Record<string, string>; annotations?: Record<string, string> }>).filter(a => a && typeof a === 'object' && a.status !== 'resolved')
      if (!alerts.length) return { status: 202, body: { ok: true, ignored: 'resolved' } }
      const ann = (body.commonAnnotations ?? {}) as Record<string, string>, lab = (body.commonLabels ?? {}) as Record<string, string>
      t = { title: ann.summary ?? alerts[0].annotations?.summary ?? lab.alertname ?? alerts[0].labels?.alertname ?? tr('server.channels.alert'),
        description: alerts.map(a => `- ${a.labels?.alertname ?? ''} ${a.annotations?.description ?? a.annotations?.summary ?? ''}`.trim()).join('\n') }
      source = { ...source, ref: body.groupKey ? `alert:${trigger}:${body.groupKey}:${alerts.map(a => (a as { startsAt?: string }).startsAt ?? '').join()}` : undefined }
    } else {
      const text = ['text', 'description', 'message', 'body'].map(k => body[k]).find(v => typeof v === 'string') as string | undefined
      const title = typeof body.title === 'string' ? body.title : text?.split('\n')[0]
      t = { title: title || tr('server.channels.webhook_call'), description: text ?? (Object.keys(body).length ? '```json\n' + JSON.stringify(body, null, 2).slice(0, 8000) + '\n```' : undefined) }
      if (typeof body.id === 'string' || typeof body.id === 'number') source = { ...source, ref: `hook:${trigger}:${body.id}` }
    }
    const r = this.create(flow, node, t, source, true, code)
    if (!r.ok) return { status: r.status, body: { error: r.error } }
    const p = this.store.get('projects', flow.projectId) as Project
    return { status: r.duplicate ? 200 : 201, body: { ok: true, ...(r.duplicate ? { duplicate: true } : {}), task: { id: r.task.id, key: `${projectKey(p)}-${r.task.key}`, title: r.task.title } } }
  }

  private byToken(token: string): { flow: Flow; node: Node } | undefined {
    for (const flow of this.store.all('flows') as Flow[]) for (const [nodeId, inp] of Object.entries(flow.inputs ?? {})) {
      if (!inp?.token || !sameToken(inp.token, token)) continue
      const node = flow.nodes?.find(n => n.id === nodeId && n.data?.kind === 'trigger')
      if (node && HOOK_CHANNELS.has(node.data.channel ?? '')) return { flow, node }
    }
    return undefined
  }

  // --- GitHub: new issues of one repository ---

  /** The organization's code that is this repository on GitHub: its issue's task starts there. */
  private async codeAt(flow: Flow, name: string): Promise<string | undefined> {
    const org = this.store.orgOf('flows', flow.id)!
    for (const u of [...usedRepos(this.store, org, flow.projectId), ...usedRepos(this.store, org)]) if ((await githubOf(u.repo))?.toLowerCase() === name.toLowerCase()) return u.repo
    return undefined
  }

  /** What a card follows: the code a person chose on it, else what it began with, else the board's most used one on GitHub. */
  private async followed(flow: Flow, node: Node): Promise<string | undefined> {
    const org = this.store.orgOf('flows', flow.id)!, chosen = node.data.repo
    if (chosen && usedRepos(this.store, org).some(u => u.repo === chosen)) return chosen
    const kept = (this.store.get('flows', flow.id) as Flow | undefined)?.inputs?.[node.id]?.repo
    if (kept) return kept
    const board = usedRepos(this.store, org, flow.projectId)
    for (const u of board) if (await githubOf(u.repo)) { this.note(flow, node, { repo: u.repo }); return u.repo }
    return board[0]?.repo
  }

  async pollGithub(flow: Flow, node: Node) {
    const code = await this.followed(flow, node)
    // no code yet is a normal state: GitHub itself can call the card's address, and the poll begins once an agent has found the code
    if (!code) { this.note(flow, node, { error: undefined, note: tr('server.channels.it_will_start_watching_when') }); return }
    const full = await githubOf(code)
    if (!full) { this.note(flow, node, { error: undefined, note: tr('server.channels.the_tasks_code_is_not') }); return }
    const [owner, repo] = full.split('/')
    if (/^\.+$/.test(owner) || /^\.+$/.test(repo)) { this.note(flow, node, { error: tr('server.channels.the_github_repository_address_is') }); return }
    const token = node.data.secret ? this.secretOf(flow, node.data.secret) : undefined
    if (node.data.secret && !token) { this.note(flow, node, { error: tr('server.channels.the_secret_was_not_found', { secret: node.data.secret }) }); return }
    const label = node.data.label?.trim()
    const k = `gh:${key(flow, node)}:${owner}/${repo}`
    const seen = this.state(k), watching = tr('server.channels.connected_to_new_issues_will', { owner, repo })
    type Issue = { number: number; title: string; body?: string; html_url?: string; pull_request?: unknown; user?: { login?: string } }
    const issues: Issue[] = []
    for (let page = 1; page <= (seen === undefined ? 1 : MAX_PAGES); page++) {
      const url = `${this.opts.githubApi}/repos/${owner}/${repo}/issues?state=open&sort=created&direction=desc&per_page=${PAGE_SIZE}&page=${page}${label ? `&labels=${encodeURIComponent(label)}` : ''}`
      const res = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'sdlc-server', ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(20_000) })
      if (!res.ok) {
        const why = res.status === 404 ? tr('server.channels.the_repository_was_not_found', { owner, repo, token: !!(token) }) : res.status === 401 ? tr('server.channels.the_github_token_does_not') : res.status === 403 ? tr('server.channels.github_refused_request_limit_or') : tr('server.channels.github_answered', { status: res.status })
        this.note(flow, node, { error: why }); return
      }
      const raw = await res.json() as Issue[]
      issues.push(...raw.filter(i => !i.pull_request))
      // newest first: stop once a page reaches an issue already seen, or runs out
      if (raw.length < PAGE_SIZE || seen === undefined || raw.some(i => i.number <= Number(seen))) break
    }
    const top = Math.max(0, ...issues.map(i => i.number))
    if (seen === undefined) { this.setState(k, String(top)); this.note(flow, node, { error: undefined, note: watching }); return }
    const fresh = issues.filter(i => i.number > Number(seen)).sort((a, b) => a.number - b.number)
    let upTo = Number(seen)
    for (const i of fresh) {
      const r = this.create(flow, node, { title: `#${i.number} ${i.title}`, description: [i.body ?? '', i.html_url ?? ''].filter(Boolean).join('\n\n') },
        { channel: 'github', trigger: key(flow, node), ref: `github:${`${owner}/${repo}`.toLowerCase()}#${i.number}`, url: i.html_url, from: i.user?.login }, true, code)
      if (!r.ok) break                                     // over the hour's cap: the rest come on a later poll
      upTo = i.number
    }
    if (upTo > Number(seen)) this.setState(k, String(upTo))
    if (!fresh.length) this.note(flow, node, { error: undefined, note: watching })
  }

  // --- Telegram: one long poll per bot ---

  private async bot(h: string, token: string, signal: AbortSignal) {
    const api = (method: string, body: unknown) => fetch(`${this.opts.telegramApi}/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout((this.opts.telegramWaitSec + 15) * 1000)]),
    }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) as { ok?: boolean; result?: unknown; description?: string } }))
    const k = `tg:${h}`
    while (!signal.aborted && !this.stopped) {
      try {
        const off = Number(this.state(k) ?? 0)
        const r = await api('getUpdates', { offset: off || undefined, timeout: this.opts.telegramWaitSec, allowed_updates: ['message'] })
        if (r.status === 401 || r.status === 404) { this.botError(h, tr('server.channels.telegram_did_not_accept_the')); await sleep(60_000, signal); continue }
        if (r.status === 409) { this.botError(h, tr('server.channels.another_application_already_reads_this')); await sleep(60_000, signal); continue }
        if (!r.body.ok) { this.botError(h, `Telegram: ${clean(r.body.description ?? String(r.status))}`); await sleep(15_000, signal); continue }
        const updates = r.body.result as Array<{ update_id: number; message?: TgMessage }>
        for (const u of updates) {
          if (u.message) {
            // a bad update is noted and skipped once; the offset moves only after it was handled (a crash replays it, the ref dedupes)
            try { await this.onTelegram(h, u.message, (chat, text) => api('sendMessage', { chat_id: chat, text }).then(() => undefined, () => undefined)) }
            catch (e) { if (signal.aborted) return; this.botError(h, tr('server.channels.the_message_was_not_processed', { String: clean(String((e as Error)?.message ?? e), token) })) }
          }
          this.setState(k, String(u.update_id + 1))
        }
        if (!updates.length && this.opts.telegramWaitSec === 0) await sleep(200, signal)
      } catch (e) {
        if (signal.aborted) return
        this.botError(h, tr('server.channels.no_connection_to_telegram', { String: clean(String((e as Error)?.message ?? e), token) }))
        await sleep(15_000, signal)
      }
    }
  }

  private botTriggers(h: string) { return this.triggers().filter(({ flow, node }) => node.data.channel === 'telegram' && hash(this.secretOf(flow, node.data.secret) ?? '') === h) }
  private botError(h: string, error: string) { for (const { flow, node } of this.botTriggers(h)) this.note(flow, node, { error }) }

  private async onTelegram(h: string, msg: TgMessage, reply: (chat: number, text: string) => Promise<void>) {
    const text = String(msg.text ?? msg.caption ?? '').trim()
    const chat = msg.chat?.id
    if (chat === undefined) return
    const user = msg.from?.username ? `@${msg.from.username}` : String(msg.from?.first_name ?? chat)
    const all = this.botTriggers(h)
    const allowed = (n: Node) => (n.data.allow ?? '').split(/[\s,;]+/).filter(Boolean).some(a => a === String(chat) || a.replace(/^@/, '').toLowerCase() === String(msg.from?.username ?? '').toLowerCase() && !!msg.from?.username)
    const target = all.find(({ node }) => allowed(node))
    if (!target) {
      const last = this.told.get(String(chat)) ?? 0
      if (Date.now() - last > 600_000) {
        if (this.told.size > 5000) this.told.clear()
        this.told.set(String(chat), Date.now())
        await reply(chat, tr('server.channels.this_chat_is_not_connected', { chat }))
        for (const { flow, node } of all) this.note(flow, node, { note: tr('server.channels.someone_wrote_from_a_chat', { chat, user }) })
      }
      return
    }
    const { flow, node } = target
    if (!text || /^\/start\b/.test(text)) { await reply(chat, tr('server.channels.write_a_task_as_a', { flowName: flow.name })); return }
    const r = this.create(flow, node, { title: text.split('\n')[0].slice(0, 120), description: text }, { channel: 'telegram', trigger: key(flow, node), ref: `tg:${chat}:${msg.message_id}`, chat: String(chat), from: user })
    const p = this.store.get('projects', flow.projectId) as Project
    await reply(chat, r.ok ? tr('server.channels.task_is_created', { p: projectKey(p), key: r.task.key, taskTitle: r.task.title }) : tr('server.channels.not_created', { error: r.error }))
  }

  /** A task that came from Telegram tells its chat when it is done, failed or waits for a person. */
  private onChange(c: Change) {
    if (c.table !== 'tasks' || c.op !== 'put' || !c.prev) return
    const t = c.doc as Task, prev = c.prev as Task
    const s = t.source
    if (s?.channel !== 'telegram' || !s.chat) return
    const what = t.stepId === 'done' && prev.stepId !== 'done' ? tr('server.channels.is_done') : t.state === 'failed' && prev.state !== 'failed' ? tr('server.channels.failed') : t.state === 'waiting' && prev.state !== 'waiting' ? tr('server.channels.waits_for_a_persons_decision') : ''
    if (!what) return
    const [flowId, nodeId] = s.trigger.split(':')
    const flow = this.store.get('flows', flowId) as Flow | undefined
    const node = flow?.nodes?.find(n => n.id === nodeId)
    const token = flow && node ? this.secretOf(flow, node.data.secret) : undefined
    if (!token) return
    const p = this.store.get('projects', t.projectId) as Project | undefined
    void fetch(`${this.opts.telegramApi}/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ chat_id: Number(s.chat), text: tr('server.channels.task', { p: projectKey(p), key: t.key, what, tTitle: t.title }) }) }).catch(() => undefined)
  }

  // --- small helpers ---

  private secretOf(flow: Flow, name?: string): string | undefined {
    if (!name) return undefined
    const orgId = this.store.orgOf('flows', flow.id)
    return orgId ? this.secrets.valueOf(orgId, name) : undefined
  }

  /** Writes what a trigger did onto its cycle, only when it changed (every write reaches every open builder). */
  private note(flow: Flow, node: Node, patch: Partial<Input>) {
    const cur = (this.store.get('flows', flow.id) as Flow | undefined)?.inputs?.[node.id] ?? {}
    const stale = (cur.error || cur.note || cur.lastAt) && cur.channel !== node.data.channel   // written about the channel the card had before
    const next: Input = { ...cur, ...(stale ? { error: undefined, note: undefined, lastAt: undefined, lastTask: undefined } : {}), ...patch, ...(patch.error || patch.note || patch.lastAt || stale ? { channel: node.data.channel } : {}) }
    for (const k of Object.keys(next) as Array<keyof Input>) if (next[k] === undefined) delete next[k]
    if (JSON.stringify(next) === JSON.stringify(cur)) return
    this.store.patch('flows', flow.id, { [`inputs.${node.id}`]: next }, 'server')
  }

  private state(k: string): string | undefined { return (this.store.db.prepare(`SELECT v FROM channel_state WHERE k = ?`).get(k) as { v: string } | undefined)?.v }
  private setState(k: string, v: string) { this.store.db.prepare(`INSERT INTO channel_state (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`).run(k, v) }
}

type TgMessage = { message_id: number; text?: string; caption?: string; chat?: { id: number }; from?: { username?: string; first_name?: string } }
const CHANNEL_NAME: Record<string, string> = { cron: rec('events.channels.on_schedule'), webhook: 'webhook', alert: rec('events.channels.a_monitoring_alert'), github: 'GitHub', telegram: 'Telegram', chat: rec('events.channels.chat') }
const key = (flow: Flow, node: Node) => `${flow.id}:${node.id}`
/** Constant-time comparison: digests have equal length whatever the tokens are. */
const sameToken = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)
const stamp = (t: number) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
/** An error message without a bot token in it (a failed fetch may name its address). */
const clean = (s: string, token?: string) => (token ? s.split(token).join('•••') : s).replace(/bot\d+:[\w-]+/g, 'bot•••').slice(0, 300)
