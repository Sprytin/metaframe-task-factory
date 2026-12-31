import { answersIn, inAll, inLang, locale, quoted, tr } from './lang.ts'
import { randomBytes, randomUUID } from 'node:crypto'
import { wall } from '../src/start-at.ts'
import { mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Doc } from './store.ts'
import { HttpError, type User } from './auth.ts'
import { configDirOf, engineOf, hasLogin, type Sub } from './accounts.ts'
import type { Account, Away, Agent, Assist, OnDelta } from './assist.ts'
import { PM_NAME, type PmTools, type Held, type HeldKey, type ToolDeps, type Turn } from './pm-tools.ts'
import { homeOf, least, Watches, type Watch, type WatchOrder } from './pm-watch.ts'
import { orgCall, serve } from './sdlc-mcp.ts'
import { HERE, type Runtime, type Runtimes } from './runtimes.ts'
import { isAdmin } from './runtime-lib.ts'
import type { Usage } from './usage.ts'
import { sizeText, type Attached, type Files } from './files.ts'
import { shortId } from './flow-edit.ts'
import { fallbackModels, fitTo, levelOf } from '../src/models.ts'
import { templateAgents } from '../src/new-project.ts'
import { PM_AGENT, templateSkills, templateTeam } from '../src/templates.ts'

/**
 * The manager: one standing conversation per project that administers it. The server owns the conversation: it writes
 * the question, what was done while it was answered, and the answer, into `project.pm`, so closing the page loses
 * nothing. An organization has one more, over all its projects: its conversation is `org.pm`, its id here «org/<id>».
 * The model gets the tools of server/pm-tools.ts over MCP with a token that lives as long as the answer.
 */
export interface PmAct { text: string; link?: string }
export interface PmAsk { items: string[]; state: 'open' | 'done' | 'cancelled'; until: number; from?: string; keys?: HeldKey[] }   // keys: what a connector needs, typed right under the question; from: an agent or an outside client asked, not the manager
export interface PmMessage { id: string; at: number; by: 'you' | 'pm'; who?: string; text: string; first?: boolean; files?: Attached[]; acts?: PmAct[]; ask?: PmAsk; error?: string; busy?: boolean
  wait?: boolean   // no runtime to answer from yet, or the server restarted under the answer (`pm_waits`)
  cut?: number   // how many times a stop of the server cut this answer: it goes on by itself
  watch?: { id: string; title: string } }   // said by itself: this watch woke it
type Home = Doc & { pm?: PmMessage[]; prompt?: string }
const whole = (id: string) => id.startsWith('org/')
/** `home`: whose conversation; `woken`: the watches that started the turn, no person did; `over` is when it has ended. */
interface Live extends Turn { home: string; user: User; lang: string /* it is written to in */; messageId: string; token: string; stop: AbortController; held: Held[]; late?: boolean /* the question waited for a runtime */; woken?: Watch[]; over?: Promise<void> }
interface Kept { agent_id: string; sub_id: string; session_id: string; usd: number }
/** Why no runtime can take the manager: there is none, the cloud is being made, it is off, away, or without a signed-in engine. */
type Lack = 'none' | 'cloud' | 'paused' | 'offline' | 'noengine' | 'nologin'
interface Spot { r?: Runtime; lack?: Lack; engine?: Account['engine'] }
/** Where it answers from, for people. */
export interface PmPlace { id?: string; name?: string; cloud?: boolean; box?: boolean; seenAt?: number; lack?: Lack; /** 'nologin': the engine to sign in to. */ engine?: Account['engine'] }

const KEEP = 200, WAITS = 20, CUTS = 5   // an answer cut more often than this may be what stops the server
/** Every key the held connectors need, each once. */
const keysOf = (held: Held[]) => { const all = held.flatMap(h => h.keys ?? []); return all.length ? all.filter((k, i) => all.findIndex(x => x.name === k.name) === i) : undefined }
const ASK_MS = 60 * 60_000, OUTSIDE_ASK_MS = 24 * 60 * 60_000   // whoever asked from outside the chat does not wait in it
const TIMEOUT_MS = Number(process.env.SDLC_PM_TIMEOUT_MS ?? 12 * 60_000)   // of silence, as for a task's run: a long order is not cut
const MINUTE = 60_000
/** The whole answer of a woken manager that has nothing to tell: nothing goes to the chat. */
const SILENT = () => tr('prompts.pm.silent')
/** A whole message that only agrees or refuses: it answers the open question, no model reads it. */
const YES = /^(да|ага|угу|ок|окей|давай|хорошо|верно|подтверждаю|подтвердить|удаляй|удали|делай|да,? (удаляй|удали|давай|делай|подтверждаю|конечно)|yes|ok|okay|sure|confirm|go ahead|do it|(yes,? )?(delete it|please)|是|是的|好|好的|可以|确认|同意|行|删除吧)[.!。！\s]*$/i   // i18n: agreement in every language
const NO = /^(нет|не надо|не нужно|отмена|отмени|отменить|стоп|нет,? (не надо|не нужно|отмена)|no|nope|cancel|stop|don[’']t|不|不是|不要|不用|取消|停)[.!。！\s]*$/i   // i18n: refusal in every language
/** Well-known shapes of keys and tokens: such a value is neither kept in the chat nor shown to the model. */
const SECRETS = [/\bsdlc_[\w-]{20,}/g, /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_\w{20,}/g, /\bxox[abprs]-[\w-]{10,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[\w-]{30,}/g, /\bey[A-Za-z0-9_-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, /\b\d{8,10}:[A-Za-z0-9_-]{30,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g]
const mask = (s: string) => SECRETS.reduce((t, re) => t.replace(re, tr('server.pm.secret_hidden')), s)
/** Attached files as the model reads of them: it opens one with file_get and gives its id to `files` of a task or a comment. */
const listed = (files: Attached[]) => files.map(f => `${f.id} ${quoted(f.name)}, ${sizeText(f.size)}`).join('; ')

const rules = (org: boolean) => tr('prompts.pm.how_you_work_you_run', { org: !!(org) })

/** Added when the session is a whole one. */
const WHOLE = () => tr('prompts.pm.your_own_tools_besides_mcp')
const NAMES: Record<string, string> = { get Bash() { return tr('server.pm.command') }, get Read() { return tr('server.pm.read') }, get Write() { return tr('server.pm.wrote') }, get Edit() { return tr('server.pm.edited') }, get Grep() { return tr('server.pm.searched_in_files') }, get Glob() { return tr('server.pm.searched_for_files') }, get WebSearch() { return tr('server.pm.searched_the_web') }, get WebFetch() { return tr('server.pm.opened') }, get Task() { return tr('server.engines.subagent_2') }, get Agent() { return tr('server.engines.subagent_2') }, get Monitor() { return tr('server.pm.monitor') } }
/** What the manager did with a tool of the engine, for the chat: people see all of it. The server's own tools say it themselves. */
function deed(tool: string, i: Record<string, unknown>): string | undefined {
  if (/^(mcp__sdlc__.*|ToolSearch|TodoWrite)$/.test(tool)) return undefined
  const what = [i.command, i.file_path, i.url, i.query, i.pattern, i.description].find(x => typeof x === 'string') as string | undefined
  const s = mask(what ?? '').replace(/\s+/g, ' ').trim()
  return `${NAMES[tool] ?? tool}${s ? `: ${s.length > 160 ? s.slice(0, 159) + '…' : s}` : ''}`
}

export class Pm {
  private d: Pick<ToolDeps, 'store' | 'auth'> & { tools: PmTools; files: Files; assist: Assist; runtimes: Runtimes; lend: Usage['lend']; dataDir: string; appDir: string; apiUrl: string; log: (s: string) => void }
  private tools: PmTools
  private live = new Map<string, Live>()     // conversation (a project's id or «org/<id>») → the answer being written
  private tokens = new Map<string, Live>()
  private closed = false
  private watches: Watches
  private timer?: NodeJS.Timeout
  private windowMs = Number(process.env.SDLC_PM_WAKE_MS ?? MINUTE)   // the events of one minute are one turn

  constructor(deps: Pm['d']) {
    this.d = deps; this.tools = deps.tools
    this.watches = new Watches({ store: deps.store, auth: deps.auth, tools: deps.tools, windowMs: this.windowMs })
    deps.store.db.exec(`CREATE TABLE IF NOT EXISTS pm_sessions (project_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, sub_id TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pm_asks (message_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, items TEXT NOT NULL, at INTEGER NOT NULL, news TEXT);
      CREATE TABLE IF NOT EXISTS pm_waits (reply_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, user_id TEXT NOT NULL, you_id TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pm_live (reply_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, user_id TEXT NOT NULL, you_id TEXT NOT NULL);`)
    if (!(deps.store.db.prepare(`PRAGMA table_info(pm_sessions)`).all() as Array<{ name: string }>).some(c => c.name === 'usd')) deps.store.db.exec(`ALTER TABLE pm_sessions ADD COLUMN usd REAL NOT NULL DEFAULT 0`)
    // an answer the last stop of the server cut goes on, before the messages that wait; what it had done stays
    for (const id of [...deps.store.all('projects').map(p => p.id), ...deps.store.all('orgs').map(o => `org/${o.id}`)]) for (const m of this.chat(id)) if (m.busy) {
      const by = deps.store.db.prepare(`SELECT user_id, you_id FROM pm_live WHERE reply_id = ?`).get(m.id) as { user_id: string; you_id: string } | undefined, cut = (m.cut ?? 0) + 1
      if (by && cut <= CUTS) { this.later(id, by.user_id, by.you_id, { ...m, at: 0 }); this.edit(id, m.id, { busy: undefined, wait: true, cut }) }
      else this.edit(id, m.id, { busy: undefined, error: tr('server.pm.the_server_restarted_and_the') })
    }
    deps.store.db.exec(`DELETE FROM pm_live`)
  }

  // ── the conversation ───────────────────────────────────────────────────────────────────────────────────────────
  /** The organization of a conversation this person may read and write. */
  private orgFor(user: User, id: string): string {
    const orgId = this.d.store.orgOf(...homeOf(id)) ?? ''
    if (!this.d.auth.roleIn(orgId, user.id)) throw new HttpError(404, whole(id) ? tr('server.pm.there_is_no_such_organization') : tr('server.pm_tools.no_such_project'))
    return orgId
  }
  private home(id: string) { return this.d.store.get(...homeOf(id)) as Home | undefined }
  private chat(id: string): PmMessage[] { const pm = this.home(id)?.pm; return Array.isArray(pm) ? pm : [] }
  /** Whose turn it is, as the tools read it: a project's, or the whole organization's. */
  private scope(id: string) { return whole(id) ? { projectId: '', chat: id } : { projectId: id } }
  /** A folder of its own: no project's id leads into the organization's. */
  private folder(id: string) { return whole(id) ? join(this.d.dataDir, 'pm-org', homeOf(id)[1]) : join(this.d.dataDir, 'pm', id) }
  /** What the person and the manager said: a question an agent or an outside client put here is neither's, and «да» does not answer it. */
  private said(id: string) { return this.chat(id).filter(m => !m.ask?.from) }
  private write(id: string, pm: PmMessage[]) { if (!this.closed) this.d.store.patch(...homeOf(id), { pm: pm.slice(-KEEP) }, 'server') }
  private edit(id: string, messageId: string, c: Partial<PmMessage>) { this.write(id, this.chat(id).map(m => m.id === messageId ? { ...m, ...c } : m)) }
  private message(id: string, messageId: string) { return this.chat(id).find(m => m.id === messageId) }

  /**
   * A message of a person. The answer goes on when the page is closed; `onDelta` only shows it while it is open.
   * «да» and «нет» under an open question answer that question.
   */
  async ask(user: User, projectId: string, raw: unknown, onDelta?: OnDelta, rawFiles?: unknown, first?: boolean): Promise<PmMessage & { model?: string }> {
    const text = mask(typeof raw === 'string' ? raw.trim().slice(0, 8000) : '')
    const orgId = this.orgFor(user, projectId)
    // files uploaded to the organization, as useUploads gives them: only the id is the client's
    const ids = Array.isArray(rawFiles) ? rawFiles.map(f => typeof f === 'string' ? f : (f as Attached | null)?.id).filter((x): x is string => typeof x === 'string') : []
    const files = this.d.files.fit(ids, orgId, '')   // of the org, and no task's yet
    if (!text && !files.length) throw new HttpError(400, tr('server.pm.there_is_no_question'))
    // behind the messages that wait for a runtime this one waits too, also while they are being answered
    const queued = this.waits(projectId).length || Number(!!this.live.get(projectId)?.late)
    if (!queued) await this.yield(projectId)
    if (!queued && this.live.has(projectId)) throw new HttpError(409, tr('server.pm.the_manager_is_still_answering'))
    const last = this.said(projectId).at(-1), you: PmMessage = { id: shortId(), at: Date.now(), by: 'you', who: user.name, text, ...(files.length ? { files } : {}), ...(first ? { first } : {}) }
    if (!files.length && last?.ask?.state === 'open' && last.ask.until > Date.now() && (YES.test(text) && !last.ask.keys || NO.test(text))) {
      this.write(projectId, [...this.chat(projectId), you])
      const r = await this.confirm(user, projectId, last.id, YES.test(text))
      const said: PmMessage = { id: shortId(), at: Date.now(), by: 'pm', text: r.error ? tr('server.pm.it_did_not_work') : YES.test(text) ? tr('prompts.pm_tools.done') : tr('server.pm.all_right_i_wont'), ...(r.acts.length ? { acts: r.acts } : {}), ...(r.error ? { error: r.error } : {}) }
      this.write(projectId, [...this.chat(projectId), said])
      return said
    }

    const reply: PmMessage = { id: shortId(), at: Date.now() + 1, by: 'pm', text: '' }
    if (queued || this.spot(orgId, this.leader(orgId)).lack) {
      if (queued >= WAITS) throw new HttpError(429, tr('server.pm.messages_are_already_waiting_for', { WAITS }))
      reply.wait = true
      this.later(projectId, user.id, you.id, reply)
      this.write(projectId, [...this.chat(projectId), you, reply])
      return reply
    }
    const engine = this.engine(orgId, projectId)   // no subscription: said before anything is written
    this.write(projectId, [...this.chat(projectId), you, reply])
    return this.answer(user, orgId, projectId, you, reply, engine, onDelta)
  }
  /** One question answered: `you` and `reply` are in the chat already. */
  private async answer(user: User, orgId: string, projectId: string, you: PmMessage, reply: PmMessage, engine: ReturnType<Pm['engine']>, onDelta?: OnDelta): Promise<PmMessage & { model?: string }> {
    const { text, files = [] } = you
    const t: Live = { user, lang: locale(), as: { kind: 'pm', by: PM_NAME }, orgId, home: projectId, ...this.scope(projectId), messageId: reply.id, watches: this.orders(), token: randomBytes(32).toString('base64url'), stop: new AbortController(), held: [], late: reply.wait,
      act: (text, link) => { const m = this.message(projectId, reply.id); if (m) this.edit(projectId, reply.id, { acts: [...(m.acts ?? []), { text, ...(link ? { link } : {}) }] }) },
      hold: h => { if (!t.held.some(x => x.text === h.text && x.projectId === h.projectId)) t.held.push(h) } }
    const said = this.said(projectId), history = said.slice(0, said.findIndex(m => m.id === you.id)).filter(m => !m.wait).slice(-20)
    this.edit(projectId, reply.id, { busy: true, wait: undefined, at: Date.now() })
    this.live.set(projectId, t); this.tokens.set(t.token, t)
    this.d.store.db.prepare(`INSERT OR REPLACE INTO pm_live (reply_id, project_id, user_id, you_id) VALUES (?, ?, ?, ?)`).run(reply.id, projectId, user.id, you.id)
    try {
      const r = await this.think(t, { ...engine, history, onDelta, who: tr('prompts.pm.is_writing', { named: this.named(t) }), body: [
        ...(reply.cut ? [tr('prompts.pm.you_were_already_answering_this', { actsLength: !!(reply.acts?.length), acts: (reply.acts?.length) ? reply.acts.map(a => a.text).join('; ') : '' })] : []),
        ...(files.length ? [tr('prompts.pm.the_person_attached_files_open', { files: listed(files) })] : []),
        ...(you.first ? [tr('prompts.pm.the_projects_first_task')] : []),
        tr('prompts.pm.the_persons_message', { text: text || tr('prompts.pm.no_text') })] })
      const said = this.tools.links(t, r.text.trim())
      this.finish(t, { text: said })
      return { ...this.message(projectId, reply.id) ?? { ...reply, busy: undefined, text: said }, model: r.model }
    } catch (e) {
      if (this.closed) return { ...reply, wait: true }   // the next server goes on with it
      if (reply.wait && (e as HttpError).status === 429) { this.later(projectId, user.id, you.id, reply); this.edit(projectId, reply.id, { busy: undefined, wait: true }); return reply }   // every place is taken: its turn comes again
      const msg = plain((e as Error).message)
      this.finish(t, t.stop.signal.aborted ? { text: tr('server.pm.stopped') } : { text: '', error: msg })
      if (!t.stop.signal.aborted && !(e instanceof HttpError)) this.d.log(`project=${projectId} ${(e as Error).stack ?? e}`)
      return this.message(projectId, reply.id) ?? { ...reply, busy: undefined, error: msg }
    } finally { if (!this.closed) this.d.store.db.prepare(`DELETE FROM pm_live WHERE reply_id = ?`).run(reply.id); this.tokens.delete(t.token); this.live.delete(projectId) }
  }

  private named(t: Live) { return tr('prompts.pm.of_the_organization', { userName: t.user.name.replace(/\s+/g, ' '), roleIn: !!(this.d.auth.roleIn(t.orgId, t.user.id) === 'owner') }) }
  private leader(orgId: string) { return (this.d.store.list('agents', [orgId]) as Agent[]).find(a => a.name === PM_AGENT) }
  /** The account and model the next answer comes from, and the models that account has, even while it refuses (an unpaid bill); none without an account. */
  model(user: User, id: string): { model: string; models: string[]; sub?: string; insteadOf?: string; at: PmPlace } {
    const orgId = this.orgFor(user, id), { r, lack, engine } = this.spot(orgId, this.leader(orgId))
    const at: PmPlace = { ...(r ? { id: r.id, name: r.name, cloud: r.cloud, box: r.box, seenAt: r.seenAt } : {}), lack, ...(lack === 'nologin' ? { engine } : {}) }
    try { const { model, models, sub, insteadOf } = this.engine(orgId, id, true).account; return { model, models, ...(sub ? { sub: sub.id } : {}), ...(insteadOf ? { insteadOf } : {}), at } } catch (e) { if (e instanceof HttpError) return { model: '', models: [], at }; throw e }
  }
  /** The choice is the agent's own model or account, the ones its page shows. The session stays with a new model: it is the agent's and the account's. */
  setModel(user: User, id: string, { model, sub: to, runtime }: { model?: unknown; sub?: unknown; runtime?: unknown }) {
    const orgId = this.orgFor(user, id), { store } = this.d
    if (runtime !== undefined) {
      if (typeof runtime !== 'string' || !this.d.runtimes.at(runtime, orgId)) throw new HttpError(400, tr('server.pm.there_is_no_such_runtime'))
      this.lead(orgId, id, this.leader(orgId), { environment: runtime })
      return this.model(user, id)
    }
    if (to !== undefined) {
      const s = (store.list('subscriptions', [orgId]) as Sub[]).find(x => x.id === to), agent = this.leader(orgId)
      if (!s || !['claude-code', 'codex'].includes(engineOf(s.provider) ?? '')) throw new HttpError(400, tr('server.pm.the_manager_does_not_work'))
      if (!hasLogin(s)) throw new HttpError(400, tr('server.pm.first_sign_in_to', { sName: s.name }))
      // its model stays when the new account has it, else the nearest there
      const models = s.models?.length ? s.models : fallbackModels(s.provider), was = agent?.model ?? this.model(user, id).model
      this.lead(orgId, id, agent, { engine: engineOf(s.provider)!, subscriptionId: s.id, model: models.includes(was) ? was : fitTo(s.provider, models, { engine: '', model: was }).model })
      return this.model(user, id)
    }
    const { agent, account: { sub, engine, models, insteadOf } } = this.engine(orgId, id, true)
    if (typeof model !== 'string' || !models.includes(model)) throw new HttpError(400, tr('server.pm.the_managers_subscription_does_not'))
    // an agent set to another engine or account than the one that answers takes those too: the pair he saw is the one he chose
    this.lead(orgId, id, agent, { model, ...(agent && !insteadOf && (agent.engine ?? 'claude-code') === engine ? {} : { engine, ...(sub ? { subscriptionId: sub.id } : {}) }) })
    return this.model(user, id)
  }
  private lead(orgId: string, id: string, agent: Agent | undefined, c: Partial<Agent>) {
    const { store } = this.d
    if (agent) store.patch('agents', agent.id, c, 'server')
    else {
      const made = { ...templateAgents(orgId, []).find(a => a.name === PM_AGENT)!, ...c }
      store.put('agents', made as unknown as Doc, orgId, 'server')
      store.db.prepare(`UPDATE pm_sessions SET agent_id = ? || substr(agent_id, 8) WHERE project_id = ? AND (agent_id = 'default' OR agent_id LIKE 'default@%')`).run(made.id, id)
    }
  }
  private engine(orgId: string, projectId: string, toShow = false) {
    const agent = this.leader(orgId), held = this.d.store.db.prepare(`SELECT agent_id, sub_id, session_id, usd FROM pm_sessions WHERE project_id = ?`).get(projectId) as unknown as Kept | undefined, spot = this.spot(orgId, agent)
    return { agent, held, spot, account: !spot.lack && spot.engine ? this.signedThere(agent, spot.engine) : this.d.assist.pmAccount(orgId, agent, held?.sub_id, toShow) as Account & { models: string[]; insteadOf?: string } }
  }

  // ── where it works ─────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * The runtime the next answer comes from, among the same places as the agents' (server/runtimes.ts): this computer is one only
   * where the server runs agents. The one its agent is set to, else the first that can work. `lack`: why none can.
   */
  private spot(orgId: string, agent: Agent | undefined): Spot {
    const { runtimes } = this.d, named = agent?.environment ? runtimes.at(agent.environment, orgId) : undefined
    const spots = (named ? [named] : runtimes.places(orgId)).map(r => ({ r, ...this.fit(r, orgId, agent) }))
    return spots.find(s => !s.lack && !s.bare) ?? spots.find(s => !s.lack) ?? spots[0] ?? { lack: 'none' }
  }
  /** Can it work there? `engine`: on a connected computer, the one signed in there, or to sign in to; this one and the cloud work on the organization's subscriptions, `bare`: it has none that answers. */
  private fit(r: Runtime, orgId: string, agent: Agent | undefined): { lack?: Lack; engine?: Account['engine']; bare?: boolean } {
    const { runtimes, assist } = this.d, lack = (e: string) => runtimes.lackOf(r, e, false) as Lack | undefined   // it works on records, not on code: no Git is needed
    if (runtimes.onSubs(r.id, orgId)) {
      try { return { lack: lack(assist.pmAccount(orgId, agent).engine) } } catch (e) { if (e instanceof HttpError) return { lack: lack('claude-code'), bare: true }; throw e }   // said by whoever asks for the account, if there is no better place
    }
    const engines = (['claude-code', 'codex'] as const).toSorted((a, b) => Number(b === agent?.engine) - Number(a === agent?.engine)), can = engines.find(e => !lack(e)), out = engines.find(e => lack(e) === 'nologin')
    return can ? { engine: can } : out ? { lack: 'nologin', engine: out } : { lack: lack(engines[0]) }
  }
  /** On a connected computer the engine's own sign-in answers: no subscription of the organization is asked or sent. */
  private signedThere(agent: Agent | undefined, engine: Account['engine']): Account & { models: string[]; insteadOf?: string } {
    const provider = engine === 'codex' ? 'openai' : 'anthropic', all = fallbackModels(provider)
    const model = agent?.model && (agent.engine ?? 'claude-code') === engine ? agent.model : fitTo(provider, all, { engine: '', model: agent?.model ?? 'sonnet' }).model
    return { engine, model, models: all.includes(model) ? all : [model, ...all] }
  }
  private async away(projectId: string, orgId: string, agent: Agent | undefined, r: Runtime, { sub, engine }: Account): Promise<Away> {
    const { runtimes, assist } = this.d, here = r.id === HERE, off = agent?.contextOff?.flatMap(x => x.startsWith('tool:') ? [x.slice(5)] : [])
    return { id: r.id, url: here ? this.d.apiUrl : r.url,
      // the container is the walls: its root may work unasked
      env: sub && here ? assist.env(sub, orgId) : sub ? { ...assist.keyed(sub, orgId), ...(sub.kind === 'plan' ? await this.d.lend(sub, 2 * 60 * MINUTE) : {}), IS_SANDBOX: '1' } : {},
      ...(here ? { box: { dataDir: this.d.dataDir, appDir: this.d.appDir, configDir: sub && configDirOf(sub), orgId } } : {}),
      // a person's computer has no walls, nor has this one: there it has what its agent is allowed, as an agent on a task would
      ...(r.cloud ? {} : { own: agent ? { tools: agent.tools, readOnly: agent.permissions === 'read-only', bypass: agent.permissions === 'bypass', without: off, root: here ? isAdmin() && !process.env.IS_SANDBOX : !!r.admin } : { tools: [], readOnly: true, bypass: false } }),
      open: () => {
        const id = randomUUID(), dir = join(`${this.folder(projectId)}.away`, id), runDir = join(dir, 'run')
        mkdirSync(runDir, { recursive: true, mode: 0o700 })
        if (here) { mkdirSync(this.folder(projectId), { recursive: true, mode: 0o700 }); return { dir, runDir, started: Date.now() } }
        const place = runtimes.place(r, id, join(dir, 'work'), whole(projectId) ? 'manager' : `pm-${projectId}`)
        return { dir, runDir, started: Date.now(), remote: runtimes.remote(id, dir, runDir, place, engine, { timeoutMs: 24 * 60 * MINUTE, idleMs: TIMEOUT_MS }) }
      } }
  }
  /** One turn; an account that refuses before anything is done hands it to the next one that works, so nobody has to repeat a message. */
  private async think(t: Live, o: Omit<Parameters<Pm['turn']>[1], 'news'>) {
    const { act } = t, news = this.news(t.home), tried = new Set<string>()
    let acted = false
    t.act = (text, link) => { acted = true; act(text, link) }
    for (let now = o; ;) {
      try { return await this.turn(t, { ...now, news }, () => { acted = true }) } catch (e) {
        const { sub } = now.account
        if (!sub || this.closed || t.stop.signal.aborted || acted || t.held.length) throw e
        tried.add(sub.id)
        let next: ReturnType<Pm['engine']>
        try { next = this.engine(t.orgId, t.home) } catch { throw e }
        if (next.spot.lack || !next.account.sub || tried.has(next.account.sub.id)) throw e
        now = { ...o, ...next }
      }
    }
  }
  /** One call of the project's session: the same for a person's message and for a watch. */
  private async turn(t: Live, o: { agent?: Agent; held?: Kept; spot: Spot; account: Account; history: PmMessage[]; news: string[]; who: string; body: string[]; onDelta?: OnDelta; budget?: number; spent?: (usd: number) => void }, used: () => void) {
    t.model = o.account.model
    const { orgId, home: projectId } = t, { agent, held, spot, account, history, news } = o, subId = account.sub?.id ?? ''
    if (!spot.r || spot.lack) throw new HttpError(409, tr('shared.pm.no_runtime_the_manager_is'))
    const away = await this.away(projectId, orgId, agent, spot.r, account), shell = account.engine === 'claude-code' && !away.own?.tools && !away.own?.readOnly
    const agentId = `${agent?.id ?? 'default'}@${away.id}`, resume = held && held.agent_id === agentId && held.sub_id === subId ? held.session_id : undefined
    const own = agent?.limitsOn === false ? undefined : agent   // a person's limits; none are set by default
    const follows = this.watches.lines(projectId), zone = this.tools.zone(t), now = Date.now()
    const prompt = (resumed: boolean) => [
      tr('prompts.pm.it_is_now', { now: wall(now, zone), now2: !!(wall(now, zone) === wall(now)), zone: !(wall(now, zone) === wall(now)) ? zone : '', now3: !(wall(now, zone) === wall(now)) ? wall(now) : '', who: o.who }),
      tr('prompts.pm.data_data', { summary: this.tools.summary(t) }),
      ...(follows.length ? [tr('prompts.pm.your_watches', { follows: follows.join('\n') })] : []),
      ...(!resumed && history.length ? [tr('prompts.pm.earlier_conversation_earlier_conversation', { history: history.map(m => tr('prompts.pm.by_person_you_mtext_fileslength', { by: !!(m.by === 'you'), mText: (m.text || m.error || '').slice(0, 1500), filesLength: !!(m.files?.length), files: (m.files?.length) ? listed(m.files) : '', actsLength: !!(m.acts?.length), acts: (m.acts?.length) ? m.acts.map(a => a.text).join('; ') : '' })).join('\n') })] : []),
      ...(news.length ? [tr('prompts.pm.since_the_last_answer', { news: news.join('; ') })] : []),
      ...o.body,
    ].join('\n\n')
    return this.d.assist.run(orgId, 'pm', this.system(projectId, orgId, agent, shell), prompt, o.onDelta, t.stop.signal, {
      account, resume, paid: held?.usd, level: levelOf(account.model, agent?.thinking), cwd: this.folder(projectId), away, ...(t.woken ? { lane: 'watch' } : {}),
      onTool: (name, input) => {
        used()
        const text = deed(name, input), w = t.woken?.[0]
        if (text && w) { (w.quiet ??= []).push({ text }); this.watches.save(w) } else if (text) t.act(text)
      },
      tools: { url: `${away.url}/api/pm/mcp`, token: t.token, maxTurns: own?.maxTurns, budgetUsd: least([own?.budgetUsd || undefined, o.budget]), timeoutMs: TIMEOUT_MS },
      onSession: (id, usd) => {
        o.spent?.(Math.max(0, usd - (id === held?.session_id ? held.usd : 0)))
        if (!this.closed) this.d.store.db.prepare(`INSERT INTO pm_sessions (project_id, agent_id, sub_id, session_id, at, usd) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (project_id) DO UPDATE SET agent_id = excluded.agent_id, sub_id = excluded.sub_id, session_id = excluded.session_id, at = excluded.at, usd = excluded.usd`).run(projectId, agentId, subId, id, Date.now(), usd)
      },
    })
  }

  // ── the watches (server/pm-watch.ts) ───────────────────────────────────────────────────────────────────────────
  /** The server listens: what the manager was following goes on. */
  start() {
    this.watches.start()
    this.drain()
    this.timer = setInterval(() => { try { this.tick() } catch (e) { this.d.log(`watches: ${(e as Error).stack}`) } }, Math.min(5000, this.windowMs))
    this.timer.unref()
  }
  private lack(projectId: string) { const orgId = this.d.store.orgOf(...homeOf(projectId)) ?? ''; return this.spot(orgId, this.leader(orgId)).lack }
  // ── the messages that wait for a runtime ───────────────────────────────────────────────────────────────────────
  private waits(projectId?: string) { return this.d.store.db.prepare(`SELECT reply_id, project_id, user_id, you_id FROM pm_waits ${projectId ? 'WHERE project_id = ?' : ''} ORDER BY at, rowid`).all(...(projectId ? [projectId] : [])) as Array<{ reply_id: string; project_id: string; user_id: string; you_id: string }> }
  private later(projectId: string, userId: string, youId: string, reply: PmMessage) { this.d.store.db.prepare(`INSERT INTO pm_waits (reply_id, project_id, user_id, you_id, at) VALUES (?, ?, ?, ?, ?)`).run(reply.id, projectId, userId, youId, reply.at) }
  /** A runtime is there: an answer a restart cut goes on, then the oldest message of each conversation is answered, with the rights its author has now. */
  private drain() {
    const waits = this.waits()
    for (const projectId of new Set(waits.map(w => w.project_id))) {
      if (this.live.get(projectId) || this.home(projectId) && this.lack(projectId)) continue
      const w = waits.find(x => x.project_id === projectId)!, orgId = this.d.store.orgOf(...homeOf(projectId)) ?? '', you = this.message(projectId, w.you_id), reply = this.message(projectId, w.reply_id)
      this.d.store.db.prepare(`DELETE FROM pm_waits WHERE reply_id = ?`).run(w.reply_id)
      if (!you || !reply) continue
      const user = (this.d.auth.members(orgId).users as unknown as User[]).find(u => u.id === w.user_id), fail = (error: string) => this.edit(projectId, reply.id, { wait: undefined, error })
      if (!user) { fail(tr('server.pm.the_author_of_the_message')); continue }
      let engine: ReturnType<Pm['engine']>
      try { engine = this.engine(orgId, projectId) } catch (e) { fail(plain((e as Error).message)); continue }
      void inLang(this.d.auth.langOf(user.id), () => this.answer({ id: user.id, name: user.name, email: user.email }, orgId, projectId, you, reply, engine)).catch(e => { if (!this.closed) this.d.log(`waiting project=${projectId} ${(e as Error).stack}`) })
    }
  }
  private tick() {
    if (this.closed) return
    this.drain()
    for (const projectId of new Set(this.watches.list().map(w => w.projectId))) {
      if (this.closed || this.live.has(projectId)) continue
      for (const w of this.watches.of(projectId)) inLang(this.d.auth.langOf(w.userId), () => this.giveUp(w))
      const ready = this.watches.of(projectId).filter(w => this.watches.ready(w))
      if (ready.length && !this.lack(projectId)) void inLang(this.d.auth.langOf(ready[0].userId), () => this.wake(ready.filter(w => w.userId === ready[0].userId))).catch(e => this.d.log(`watch project=${projectId} ${(e as Error).stack}`))
    }
  }
  private orders(during?: Watch[]) { return { save: (t: Turn, a: WatchOrder) => this.watches.put(t, a, during), end: (t: Turn, id: string) => this.watches.end(t, id, during) } }
  private tell(projectId: string, w: Watch, m: Partial<PmMessage> & { text: string }) {
    const id = shortId()
    this.write(projectId, [...this.chat(projectId), { id, at: Date.now(), by: 'pm', watch: { id: w.id, title: w.title }, ...m }])
    return id
  }
  /** What the watches' turns did and nobody was told yet. */
  private acts(ws: Watch[]): { acts?: PmAct[] } {
    const acts = ws.flatMap(w => [...w.quiet ?? [], ...w.did])
    for (const w of ws) w.quiet = undefined
    return acts.length ? { acts } : {}
  }
  /** A watch that may not go on ends, and the chat says why. */
  private giveUp(w: Watch) {
    const why = this.watches.stops(w)
    if (!why) return
    this.watches.remove(w)
    this.d.log(`watch ${w.id} project=${w.projectId} ended: ${why}`)
    this.tell(w.projectId, w, { text: tr('server.pm.i_am_no_longer_watching', { wTitle: w.title, why }), ...this.acts([w]) })
  }
  /** A turn nobody asked for in the chat: the watches give the order, the person who gave it lends the rights. */
  private async wake(ws: Watch[]): Promise<void> {
    const [{ orgId, projectId }] = ws, user = this.watches.user(ws[0])!
    const refill = () => this.spot(orgId, this.leader(orgId)).engine ? 0 : this.d.assist.pmReady(orgId, this.leader(orgId))   // a connected computer has a sign-in of its own
    const wait = refill()
    if (wait) { for (const w of ws) { w.retry = wait; this.watches.save(w) } return }   // no plan has limit left: the order waits for the refill
    let over!: () => void, usd = 0
    const t: Live = { user: { id: user.id, name: user.name, email: user.email }, lang: locale(), as: { kind: 'pm', by: PM_NAME }, orgId, home: projectId, ...this.scope(projectId), messageId: '', watches: this.orders(ws), token: randomBytes(32).toString('base64url'), stop: new AbortController(), held: [],
      woken: ws, over: new Promise(r => { over = r }),
      act: (text, link) => { ws[0].did.push({ text, ...(link ? { link } : {}) }); this.watches.save(ws[0]) },
      hold: h => { if (!t.held.some(x => x.text === h.text && x.projectId === h.projectId)) t.held.push(h) } }
    this.live.set(projectId, t); this.tokens.set(t.token, t)
    const given = ws.map(w => ({ w, told: w.news.length, at: w.at }))
    const count = (wakes: number) => { for (const w of ws) { w.wakes += wakes; w.usd += usd / ws.length; this.watches.save(w) } }
    try {
      const r = await this.think(t, { ...this.engine(orgId, projectId), history: this.said(projectId).slice(-20), budget: least(ws.map(w => w.maxUsd && Math.max(0.05, w.maxUsd - w.usd))), spent: n => { usd = n },
        who: tr('prompts.pm.the_person_is_not_writing', { named: this.named(t) }),
        body: [tr('prompts.pm.events_events', { ws: ws.map(w => this.watches.event(w)).join('\n\n') }),
          tr('prompts.pm.do_at_once_with_the', { SILENT: SILENT() })] })
      if (this.closed) return
      usd ||= r.usd
      count(1)
      const text = this.tools.links(t, inAll('prompts.pm.silent').reduce((s, x) => s.replaceAll(x, ''), r.text).trim())
      if (text || ws.some(w => w.did.length) || t.held.length) { t.messageId = this.tell(projectId, ws[0], { text, ...this.acts(ws) }); this.finish(t, {}) }
      for (const { w, told, at } of given) {
        if (!this.watches.has(w)) continue
        if (this.watches.done(w, told, at) && !t.held.length) { this.watches.remove(w); if (w.quiet?.length) this.tell(projectId, w, { text: '', ...this.acts([w]) }) }   // a question it asked is still part of the order
        else { w.ended = undefined; this.watches.save(w); this.giveUp(w) }
      }
      this.watches.show(projectId)
    } catch (e) {
      if (this.closed) return
      const left = ws.filter(w => this.watches.has(w))
      if (!left.includes(ws[0]) && (ws[0].did.length || ws[0].quiet?.length)) this.tell(projectId, ws[0], { text: tr('server.pm.stopped'), ...this.acts([ws[0]]) })   // cancelled: what it had done is said
      for (const w of left) w.ended = undefined
      if (t.stop.signal.aborted) return count(1)   // a person writes or cancelled a watch: the events stay and come again
      const at = refill() ||((e as HttpError).status === 429 ? Date.now() + MINUTE : 0)
      count(at ? 0 : 1)
      this.d.log(`watch project=${projectId} ${e instanceof HttpError ? e.message : (e as Error).stack}`)
      for (const w of left) {
        w.retry = at || Date.now() + Math.min(60, 2 ** ++w.fails) * MINUTE
        if (!at && w.fails === 3) this.tell(projectId, w, { text: tr('server.pm.i_cant_continue_yet_ill', { wTitle: w.title }), error: plain((e as Error).message) })
        this.watches.save(w)
      }
    } finally { this.tokens.delete(t.token); this.live.delete(projectId); over() }
  }
  /** A person comes first: a turn a watch started gives way, and its events come back after the answer. */
  private async yield(projectId: string) {
    const t = this.live.get(projectId)
    if (t?.woken) { t.stop.abort(); await t.over }
  }
  /** A person ends a watch; the manager hears of it with the next message. */
  unwatch(user: User, projectId: string, id: string) {
    this.orgFor(user, projectId)
    const w = this.watches.of(projectId).find(x => x.id === id), t = this.live.get(projectId)
    if (!w) throw new HttpError(404, tr('server.pm.this_watch_no_longer_exists'))
    this.watches.remove(w)
    if (t?.woken?.includes(w)) t.stop.abort()
    else if (w.quiet?.length) this.tell(projectId, w, { text: tr('server.pm.i_am_no_longer_watching_2', { wTitle: w.title }), ...this.acts([w]) })
    this.d.store.db.prepare(`INSERT INTO pm_asks (message_id, project_id, items, at, news) VALUES (?, ?, '[]', ?, ?)`).run(shortId(), projectId, Date.now(), JSON.stringify([tr('prompts.pm.the_person_cancelled_the_watch', { wTitle: w.title })]))
  }

  private finish(t: Live, c: Partial<PmMessage>) {
    this.tokens.delete(t.token)
    if (this.closed) return
    const keys = keysOf(t.held)
    const ask: PmAsk | undefined = t.held.length ? { items: t.held.map(h => h.text), state: 'open', until: Date.now() + (t.woken || keys ? OUTSIDE_ASK_MS : ASK_MS), ...(keys ? { keys } : {}) } : undefined   // a key takes time to get
    if (ask) this.d.store.db.prepare(`INSERT INTO pm_asks (message_id, project_id, items, at) VALUES (?, ?, ?, ?)`).run(t.messageId, t.home, JSON.stringify(t.held), Date.now())
    this.edit(t.home, t.messageId, { busy: undefined, ...c, ...(ask ? { ask } : {}) })
  }

  /** A question from outside the chat (an agent at work, a client with a token): it waits here for any person of the project. */
  hold(projectId: string, from: string, h: Held) {
    const open = this.chat(projectId).filter(m => m.ask?.from && m.ask.state === 'open' && m.ask.until > Date.now())
    if (open.some(m => m.ask!.items.includes(h.text))) return
    if (open.length >= 20) throw new HttpError(429, tr('prompts.pm.20_questions_are_already_waiting'))
    const m: PmMessage = { id: shortId(), at: Date.now(), by: 'pm', text: '', ask: { items: [h.text], state: 'open', until: Date.now() + OUTSIDE_ASK_MS, from, ...(h.keys ? { keys: h.keys } : {}) } }
    this.d.store.db.prepare(`INSERT INTO pm_asks (message_id, project_id, items, at) VALUES (?, ?, ?, ?)`).run(m.id, projectId, JSON.stringify([h]), m.at)
    this.write(projectId, [...this.chat(projectId), m])
  }

  /** Runs what an open question holds, with the rights of the person who agrees; or drops it. */
  async confirm(user: User, projectId: string, messageId: string, yes: boolean, rawKeys?: unknown): Promise<{ acts: PmAct[]; error?: string }> {
    if (this.confirming.has(messageId)) throw new HttpError(409, tr('server.pm.already_in_progress'))   // reaching a connector takes seconds
    this.confirming.add(messageId)
    try { return await this.answered(user, projectId, messageId, yes, rawKeys) } finally { this.confirming.delete(messageId) }
  }
  private confirming = new Set<string>()
  private async answered(user: User, projectId: string, messageId: string, yes: boolean, rawKeys: unknown): Promise<{ acts: PmAct[]; error?: string }> {
    const orgId = this.orgFor(user, projectId), m = this.message(projectId, messageId)
    const row = this.d.store.db.prepare(`SELECT items FROM pm_asks WHERE message_id = ? AND project_id = ?`).get(messageId, projectId) as { items: string } | undefined
    if (!m?.ask || !row || m.ask.state !== 'open') throw new HttpError(409, tr('server.pm.this_question_has_already_been'))
    if (m.ask.until < Date.now()) throw new HttpError(409, tr('shared.pm.the_question_is_out_of'))
    const items = JSON.parse(row.items) as Held[], acts: PmAct[] = [], failed: string[] = [], again: Held[] = []
    const typed = Object.fromEntries(Object.entries(rawKeys && typeof rawKeys === 'object' ? rawKeys : {}).flatMap(([k, v]) => typeof v === 'string' && v.trim() ? [[k, v.trim()]] : []))
    const hide = (s: string) => mask(Object.values(typed).reduce((x, v) => x.replaceAll(v, tr('server.pm.secret_hidden')), s))
    const t: Turn = { user, as: { kind: 'pm', by: PM_NAME }, orgId, ...this.scope(projectId), act: (text, link) => { acts.push({ text, ...(link ? { link } : {}) }) }, hold: () => {} }
    if (yes) {
      const missing = this.tools.keysNow(t, keysOf(items) ?? []).find(k => !k.set && !typed[k.name])
      if (missing) throw new HttpError(400, tr('server.pm.enter', { missingTitle: missing.title }))
      for (const h of items) try { await this.tools.confirmed({ ...t, projectId: h.projectId ?? t.projectId }, h, typed) } catch (e) { failed.push(hide((e as Error).message)); if (h.keys) again.push(h); if (!(e instanceof HttpError)) this.d.log(`confirm ${h.tool}: ${(e as Error).stack}`) }
    }
    const error = failed.length ? failed.join('; ') : undefined
    this.d.log(`confirm project=${projectId} user=${user.id} ${yes ? items.map(h => h.tool).join(',') : 'cancelled'}${error ? ` failed: ${error}` : ''}`)
    // a wrong key is typed again right there: what did not connect stays a question, the rest is done
    const left = again.map(h => ({ ...h, keys: this.tools.keysNow(t, h.keys!) })), keys = keysOf(left)
    if (keys) {
      this.d.store.db.prepare(`UPDATE pm_asks SET items = ? WHERE message_id = ?`).run(JSON.stringify(left), messageId)
      this.edit(projectId, messageId, { ask: { ...m.ask, items: left.map(h => h.text), keys }, acts: [...(m.acts ?? []), ...acts], error })
      return { acts, error }
    }
    this.edit(projectId, messageId, { ask: { ...m.ask, state: yes && acts.length ? 'done' : 'cancelled' }, acts: [...(m.acts ?? []), ...acts], error })
    const news = yes ? [...acts.map(a => tr('prompts.pm.the_person_confirmed_done', { aText: a.text })), ...failed.map(f => tr('prompts.pm.confirmed_but_it_failed', { f }))] : items.map(h => tr('prompts.pm.the_person_cancelled', { hText: h.text }))
    const w = m.watch && this.watches.get(m.watch.id)
    if (w) { this.watches.news(w, news, Date.now()); this.watches.save(w) }   // the order waited for this answer and goes on
    if (m.ask.from || w) this.d.store.db.prepare(`DELETE FROM pm_asks WHERE message_id = ?`).run(messageId)   // the manager did not ask it, or its watch tells it
    else this.d.store.db.prepare(`UPDATE pm_asks SET news = ? WHERE message_id = ?`).run(JSON.stringify(news), messageId)
    return { acts, error }
  }
  /** What people confirmed or cancelled since the last answer: the model did not see it happen. */
  private news(projectId: string): string[] {
    const rows = this.d.store.db.prepare(`SELECT message_id, news FROM pm_asks WHERE project_id = ? AND news IS NOT NULL ORDER BY at`).all(projectId) as Array<{ message_id: string; news: string }>
    for (const r of rows) this.d.store.db.prepare(`DELETE FROM pm_asks WHERE message_id = ?`).run(r.message_id)
    this.d.store.db.prepare(`DELETE FROM pm_asks WHERE at < ?`).run(Date.now() - 2 * OUTSIDE_ASK_MS)
    return rows.flatMap(r => JSON.parse(r.news) as string[])
  }

  stop(user: User, projectId: string) { this.orgFor(user, projectId); const t = this.live.get(projectId); if (!t?.woken) t?.stop.abort() }
  /** A new conversation: the messages, the open questions and the engine's session go; the watches stay. */
  async clear(user: User, projectId: string) {
    this.orgFor(user, projectId)
    await this.yield(projectId)
    if (this.live.has(projectId)) throw new HttpError(409, tr('server.pm.the_manager_is_still_answering_2'))
    // a question from outside is not part of the conversation: it stays until someone answers
    const keep = this.chat(projectId).filter(m => m.ask?.from && m.ask.state === 'open' && m.ask.until > Date.now()), ids = new Set(keep.map(m => m.id))
    for (const table of ['pm_sessions', 'pm_waits']) this.d.store.db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(projectId)
    for (const r of this.d.store.db.prepare(`SELECT message_id FROM pm_asks WHERE project_id = ?`).all(projectId) as Array<{ message_id: string }>) if (!ids.has(r.message_id)) this.d.store.db.prepare(`DELETE FROM pm_asks WHERE message_id = ?`).run(r.message_id)
    this.write(projectId, keep)
  }
  /** The server stops: answers in flight stay marked as unfinished, and the next start goes on with them. */
  close() { this.closed = true; clearInterval(this.timer); for (const t of this.live.values()) t.stop.abort(); this.tokens.clear() }

  private system(id: string, orgId: string, agent: Agent | undefined, shell: boolean): string {
    const projectPrompt = whole(id) ? undefined : this.home(id)?.prompt
    const a = agent ?? templateTeam().find(x => x.name === PM_AGENT)! as { systemPrompt?: string; skills?: string[]; contextOff?: string[] }
    const all = agent ? this.d.store.list('skills', [orgId]) as Array<Doc & { name: string; body?: string }> : templateSkills()
    const skills = all.filter(k => (a.skills ?? []).includes(k.name) && !a.contextOff?.includes(`skill:${k.name}`))
    // the project's own rules (project settings), as the runner gives them to the project's agents
    return answersIn([a.systemPrompt?.trim(), projectPrompt?.trim() && tr('prompts.pm.project', { projectPrompt: projectPrompt.trim() }), ...skills.map(k => String(k.body ?? '').trim()), ...(shell ? [WHOLE()] : []), rules(whole(id))].filter(Boolean).join('\n\n---\n\n'), a.systemPrompt, projectPrompt)
  }

  // ── the tools' address ─────────────────────────────────────────────────────────────────────────────────────────
  /** One MCP request of an answer in flight: its token says whose chat it is, and nothing else is taken from the caller. */
  async mcp(req: IncomingMessage, res: ServerResponse) {
    const t = this.tokens.get(/^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '')
    if (!t) throw new HttpError(401, tr('server.pm.the_answer_is_already_finished'))
    await inLang(t.lang, () => serve(req, res, this.tools.tools, { kind: t.chat ? 'org' : 'pm' }, async (name, tool, { project, ...args }) => {
      if (this.tokens.get(t.token) !== t) throw new HttpError(409, tr('server.pm.the_answer_is_stopped'))
      if (!this.d.auth.roleIn(t.orgId, t.user.id)) throw new HttpError(403, tr('server.pm.the_person_no_longer_has'))
      const projectId = t.chat ? orgCall(this.tools, t.orgId, name, { ...args, project }) : t.projectId
      const turn: Turn = t.chat ? { ...t, projectId, hold: h => t.hold({ ...h, projectId }) } : t
      const ids = [args.task, ...(Array.isArray(args.tasks) ? args.tasks : [])].flatMap(x => { try { return typeof x === 'string' ? [this.tools.waitsFor(turn, x)] : [] } catch { return [] } })
      return this.watches.own(t.home, ids, async () => tool.run(turn, args as never))
    }, s => this.d.log(`project=${t.home} tool ${s}`)))
  }
}

/** An engine's failure in words a person can act on. */
function plain(msg: string): string {
  if (/error_max_turns/.test(msg)) return tr('server.pm.i_stopped_at_the_step')
  if (/error_max_budget/.test(msg)) return tr('server.pm.i_stopped_at_the_budget')
  if (/usage limit|hit your limit|rate.?limit/i.test(msg)) return tr('server.pm.the_managers_subscription_has_run')
  const helper = tr('server.pm.the_helper')
  return msg.startsWith(helper) ? tr('server.pm.the_manager') + msg.slice(helper.length) : msg
}
