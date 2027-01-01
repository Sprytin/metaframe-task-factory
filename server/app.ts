import { inLang, langOf, locale, rec, said, tr } from './lang.ts'
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, extname, normalize, sep, dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { fixPrompts } from './prompt-fixes.ts'
import { updateTemplates } from './template-update.ts'
import { fixCodexPrices, fixCosts, fixLevels, fixStopped, markExcused, wholeManager } from './cost-fixes.ts'
import { keptIn } from './outlive.ts'
import { fixShares } from './plan-share.ts'
import { addSpent } from './spent.ts'
import { addClassify, addAccept, addLook, addMine, fixFlows } from './flow-fixes.ts'
import { nameYou } from './people-fixes.ts'
import { newOpus, ownedBy, wholeAgents } from './agent-fixes.ts'
import { Store, applyPatch, isTable, SERVER_ONLY, SYNCED, type Table, type Doc, type Change } from './store.ts'
import { Versions } from './versions.ts'
import { release } from './release.ts'
import { wellFormed } from './shape.ts'
import { Auth, HttpError, checkPhoto, type User, type Role } from './auth.ts'
import { Secrets } from './secrets.ts'
import { freeName, nextKey, projectKey, type Named } from '../src/keys.ts'
import { Runner } from './runner.ts'
import { HERE_NAME, Runtimes } from './runtimes.ts'
import { cpuMeter, machine, type EngineId } from './runtime-lib.ts'
import { latestVersions } from './runtime-acts.ts'
import { Assist, stopAssists } from './assist.ts'
import { Pm } from './pm.ts'
import { PmTools } from './pm-tools.ts'
import { SdlcMcp, agentTools, methodsOf } from './sdlc-mcp.ts'
import { Access } from './access.ts'
import { OAuth } from './oauth.ts'
import { News } from './news.ts'
import { Files } from './files.ts'
import { Usage } from './usage.ts'
import { probe, type Connector } from './connectors.ts'
import { Cloud } from './cloud.ts'
import { nextAccount } from '../src/queue.ts'
import { accountKeyOf, agentsToPools, chooseWay, onGoogle, pageLogin, providerOf, configDirOf, engineOf, moveLogin, NO_READING, planStatus, settleLogins, type Pool, type Sub, type AccountStatus } from './accounts.ts'
import { connected, dropSeeded, give, giveFirst, refit } from './first-sub.ts'
import { Logins } from './login.ts'
import { Programs } from './programs.ts'
import { ModelCatalog } from './models.ts'
import { Channels, type ChannelOptions } from './channels.ts'
import { checkRepo, tidyRepo } from './repocheck.ts'
import { publicAddresses } from './outward.ts'
import { CODE_IS, moveRepos, notThese, othersRepo, usedRepos } from './task-repos.ts'
import { engineProvider, fallbackModels, pairFits } from '../src/models.ts'
import { isPerson, personFor, withoutYou } from '../src/people.ts'
import { mergeThread } from '../src/thread.ts'
import { Voice, isLang } from './voice.ts'
import type { Keeper } from './env.ts'
import { Google, type GoogleOptions } from './google.ts'
import { prodState } from './prod.ts'

export interface AppOptions { dataDir: string; port: number; fd?: number /* the port, open already: systemd holds it (deploy/sdlc-server.socket) */; host: string; maxRuns: number; boxes?: string /* the socket of deploy/user-box.sh: a new organization gets a cloud (server/cloud.ts) */; staticDir?: string; secureCookie?: boolean; log?: (s: string) => void; waitMs?: number
  openSignup?: boolean      // anyone may sign up (default: the first account, then invited addresses only)
  trustProxy?: boolean      // behind a reverse proxy: the client address is the last X-Forwarded-For hop
  backups?: string          // the folder of the nightly copies, for «Админка» (server/prod.ts)
  legal?: Keeper           // who keeps the server for others: with it the page has the terms and the privacy (src/Legal.tsx)
  google?: GoogleOptions    // sign in with Google only, by invitation (server/google.ts); passwords are off
  channels?: Omit<ChannelOptions, 'log'>   // outside addresses and timings of the input channels (tests point them at fakes)
}

type Op = { table: string; op: 'put' | 'patch' | 'delete'; id: string; doc?: Doc; changes?: Record<string, unknown>; unset?: string[] }
/** An open feed; `session` is the sign-in it was opened with, so signing out closes it. */
type Conn = { user: User; client: string; session: string; res: ServerResponse; orgs: Set<string> }

const COOKIE = 'sdlc_session'
const GSTATE = 'sdlc_google_state'   // the Google state, in the browser that pressed the button (server/google.ts)
/** The values the prototype seeded into «Секреты»: placeholders, never anyone's real secret. */
const PLACEHOLDER_SECRETS = new Set(['ghp_mock000000000000000000000000', 'sntrys_mock0000000000', 'postgres://mock@localhost/app'])
const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** Fields only the server writes; a client's value for them is ignored. */
const OWNED: Partial<Record<Table, string[]>> = {
  projects: ['pm', 'watches', 'pastKeys', 'lastKey', 'repo', 'repoNot'],   // 'repo', 'repoNot': a tab opened before tasks kept their own code
  tasks: ['stepTime', 'spent', 'agentRun', 'source', 'outside', 'chain', 'repoBy', 'repoNot', 'came', 'back', 'chosenAt', 'returnTo', 'startAt'],
  flows: ['inputs'],
  connectors: ['status', 'error', 'checkedAt', 'server', 'methods', 'builtin'],
  secrets: ['set', 'tail'],
  subscriptions: ['refusal', 'configDir', 'status', 'limit5h', 'limitWeek', 'reset5hAt', 'resetWeekAt', 'limitWeekMins', 'usageAt', 'usageError', 'accountKey', 'modelsFrom', 'modelsAt', 'modelsError', 'demo'],
  orgs: ['demo', 'gone', 'runtime', 'pm', 'watches'],
}
/** The demo organization is marked when it is made, never later; only its accounts may carry made-up limits. */
const DEMO_LIMITS = ['demo', 'limit5h', 'limitWeek', 'reset5hAt', 'resetWeekAt', 'usageAt']
// ids name folders too (worktrees, workspaces): one path segment, never . or .., no separators or control characters
const ID = /^(?!\.\.?$)[^/\\\x00-\x1f]{1,100}$/
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.webp': 'image/webp' }

export function createApp(opts: AppOptions) {
  const log = opts.log ?? ((s: string) => console.log(s))
  const store = new Store(opts.dataDir), versions = new Versions(store)   // before the updates below: they are versions too
  chooseWay(store)
  /** One update of the stored documents, whole or not at all. One that fails is tried again at the next start: a document it cannot read must not keep the server down for everybody. */
  const brought = <T>(update: () => T, none: T): T => {
    try { return inLang('ru', () => store.tx(update)) } catch (e) { log(`[store] an update failed and was taken back: ${frames(e)}`); return none }
  }
  const fixed = brought(() => fixPrompts(store), 0)   // template text of agents and skills orgs already have: no task_get/task_comment
  if (fixed) log(`[store] ${fixed} agent prompts and skills brought to the current cycle rules`)
  const unlinked = brought(() => fixFlows(store), 0)
  if (unlinked) log(`[store] ${unlinked} cycles and agents brought to one agent per step, one session per task`)
  const simpler = brought(() => updateTemplates(store), 0)
  if (simpler) log(`[store] ${simpler} untouched template texts and steps brought to the current template`)
  const whole = brought(() => wholeAgents(store), [])
  if (whole.length) log(`[store] agents with every tool of their engine and no limits: ${whole.join(', ')}`)
  const looks = brought(() => addLook(store), 0)
  if (looks) log(`[store] ${looks} cycles got a step for a person to look before the end`)
  const accept = brought(() => addAccept(store), 0)
  if (accept) log(`[store] ${accept} cycles built by an agent got acceptance before the end`)
  const mine = brought(() => addMine(store), 0)
  if (mine) log(`[store] ${mine} cycles got a step for questions after the entry`)
  const skilled = brought(() => addClassify(store), 0)
  if (skilled) log(`[store] ${skilled} organizations got the skill classify`)
  const timed = brought(() => addSpent(store), 0)
  if (timed) log(`[store] ${timed} tasks got the time of agents and of people from their history`)
  const recounted = brought(() => fixCosts(store), 0)
  if (recounted) log(`[store] ${recounted} runs of continued sessions: their own cost instead of the session's running total`)
  const atWork = new Set(keptIn(opts.dataDir).flatMap(k => k.run?.docId ?? []))
  const priced = brought(() => fixStopped(store, atWork), 0)
  if (priced) log(`[store] ${priced} runs: a stopped call has its own cost, the one after it no longer pays for it`)
  const halved = brought(() => fixCodexPrices(store, atWork), 0)
  if (halved) log(`[store] ${halved} runs of Codex: the Standard price instead of the Fast one`)
  const levels = brought(() => fixLevels(store), [])
  if (levels.length) log(`[store] agents at the level they have been working at: ${levels.join(', ')}`)
  for (const line of brought(() => moveRepos(store), [])) log(`[store] the code of a project is now its tasks': ${line}`)
  const shared = brought(() => fixShares(store), 0)
  if (shared) log(`[store] ${shared} tasks: the share of the subscription's limits from their own usage`)
  const excused = brought(() => markExcused(store), 0)
  if (excused) log(`[store] ${excused} runs no longer count as failures: the plan refused or ran out, or the task was moved`)
  const free = brought(() => wholeManager(store), 0)
  if (free) log(`[store] ${free} project managers: the limits the product had put on them are off`)
  const auth = new Auth(store)
  const sessionSeconds = (opts.secureCookie ? 7 : 30) * 86400
  auth.showAll()
  // prod (Google sign-in): only the orgs the admins own; dev: all of them
  const opus = brought(() => newOpus(store, opts.google && ownedBy(auth, opts.google.admins ?? [])), [])
  if (opus.length) log(`[store] agents on Opus 5.6 instead of 5.5: ${opus.join(', ')}`)
  const named = brought(() => nameYou(store, orgId => personFor({}, undefined, auth.peopleOf(orgId))), 0)
  if (named) log(`[store] ${named} tasks: a person by their id instead of “you”`)
  const secrets = new Secrets(store, opts.dataDir)
  // limits come from each login's own usage answer, never from a model call
  const usage = new Usage(store, s => log(`[usage] ${s}`))
  const moved = brought(() => agentsToPools(store), 0)
  if (moved) log(`[store] ${moved} agents set to the pool their subscription served them from`)
  const settled = brought(() => settleLogins(store), 0)
  if (settled) log(`[store] ${settled} subscriptions: the account of their own login, or not signed in`)
  const logins = new Logins(join(opts.dataDir, 'logins-new'))
  const programs = new Programs(opts.dataDir)
  const finishing = new Map<string, Promise<object>>()
  const catalog = new ModelCatalog(store, secrets, s => log(`[models] ${s}`))
  const files = new Files(store, opts.dataDir, !opts.maxRuns)
  const voice = new Voice(join(opts.dataDir, 'here', 'voice'), { log: s => log(`[voice] ${s}`) })
  if (process.env.SDLC_VOICE !== 'off') void voice.prepare()
  const runtimes = new Runtimes(store, secrets, opts.dataDir, s => log(`[runtimes] ${s}`), !opts.maxRuns)
  const assist = new Assist(store, secrets, runtimes, s => log(`[assist] ${s}`))
  const cloud = opts.boxes ? new Cloud(store, runtimes, opts.boxes, s => log(`[cloud] ${s}`)) : undefined
  const onSubs = (a: Doc) => runtimes.onSubs(runtimes.whereOf(a), String(a.orgId))
  const seeded = dropSeeded(store, onSubs, opts.dataDir)
  if (seeded.dropped) log(`[store] ${seeded.dropped} subscriptions nobody signed in to removed; the database before that: ${seeded.copy}`)
  store.onChange(c => { if (c.table === 'subscriptions' && c.op === 'put' && c.doc?.modelsAt && !c.prev?.modelsAt) refit(store, c.doc as Sub) })
  // the agents and the manager come back over the address the server listens on: prod's is the boxes' bridge, not loopback
  const apiUrl = `http://${['0.0.0.0', '::'].includes(opts.host) ? '127.0.0.1' : opts.host.includes(':') ? `[${opts.host}]` : opts.host}:${opts.port}`
  const runner = new Runner(store, secrets, { files, runtimes, lend: (sub, ms) => usage.lend(sub, ms), dataDir: opts.dataDir, apiUrl, maxRuns: opts.maxRuns, langOf: id => auth.langOf(id), log: s => log(`[runner] ${s}`) })
  runtimes.copyDone = (name, orgId) => runner.copyDone(name, orgId)
  const channels = new Channels(store, secrets, { ...opts.channels, log: s => log(`[channels] ${s}`) })
  const access = new Access(store, auth), news = new News(store), oauth = new OAuth(store, auth, access, !!opts.secureCookie)
  const tools = new PmTools({ store, auth, news, files, applyOp, waitMs: opts.waitMs, newRepo, removeMember: dropMember, peopleChanged: (orgId, email) => { tell({ email }); tellOrg(orgId) }, startTask: (id, chain) => runner.startTask(id, chain), laterTask: (id, at, o) => runner.laterTask(id, at, o), stopTask: id => runner.stopTask(id), roster: id => runner.roster(id),
    putThere: (id, engine, what, user) => runtimes.put(store.get('runtimes', id) as unknown as Parameters<typeof runtimes.put>[0], engine, what, user),
    programs: !!opts.maxRuns, connect: async (user, c, keys, reached) => {
      const got = await reach(c, keys)
      reached?.()
      applyOp(user, 'pm', { table: 'connectors', op: 'put', id: c.id, doc: c as unknown as Doc })
      store.patch('connectors', c.id, { status: 'connected', error: undefined, checkedAt: Date.now(), ...got }, 'server')
    } })
  const pm = new Pm({ store, auth, tools, files, assist, runtimes, lend: (sub, ms) => usage.lend(sub, ms), dataDir: opts.dataDir, appDir: APP_DIR, apiUrl, log: s => log(`[pm] ${s}`) })
  const mcp = new SdlcMcp({ store, auth, access, tools, challenge: req => oauth.challenge(req), origin: req => oauth.origin(req), runOf: t => runner.byToken(t), hold: (projectId, from, h) => pm.hold(projectId, from, h), hit, log: s => log(`[mcp] ${s}`) })
  const conns = new Set<Conn>()
  const attempts = new Map<string, number[]>()

  // every change reaches every session of its org, the writer's too: the server may have changed what was written
  // (a secret's value taken out, a server-owned field kept), and the feed's order is the order of the changes
  store.onChange(c => { for (const conn of conns) send(conn, c) })
  function send(conn: Conn, c: Change) {
    if (!conn.orgs.has(c.orgId)) {
      if (c.op === 'delete' || !auth.roleIn(c.orgId, conn.user.id)) return
      conn.orgs.add(c.orgId)
    }
    conn.res.write(`id: ${c.seq}\ndata: ${JSON.stringify({ seq: c.seq, table: c.table, op: c.op, id: c.id, doc: c.op === 'put' ? c.doc : undefined })}\n\n`)
  }

  /** Someone's organizations, role, invitations or profile changed: their open tabs and devices read them again. */
  function tell(who: { id?: string; email?: string }) {
    for (const c of conns) if (c.user.id === who.id || c.user.email === who.email?.trim().toLowerCase()) c.res.write(`data: {"account":true}\n\n`)
  }
  const tellOrg = (orgId: string) => { for (const c of conns) if (auth.roleIn(orgId, c.user.id)) c.res.write(`data: {"account":true}\n\n`) }

  /** This server's own MCP, the same for every org: its methods come from the code, so a new version is shown at once. */
  const builtinConnector = (orgId: string): Connector => ({ id: `sdlc-${orgId}`, orgId, name: 'sdlc', about: tr('server.app.tasks_cycles_agents_and_spending'), transport: 'http', url: '/api/mcp', builtin: true, status: 'connected', server: { name: 'sdlc', version: '2' }, methods, agent: inContext, createdAt: 0 })
  const methods = methodsOf(tools.tools), inContext = agentTools(tools.tools)
  const ensureBuiltin = (orgId: string) => {
    const id = `sdlc-${orgId}`, want = builtinConnector(orgId), c = store.get('connectors', id)
    if (!c) return void store.put('connectors', want as unknown as Doc, orgId, 'server')
    const { createdAt: _, ...now } = want, changes = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(c[k]) !== JSON.stringify(v)))
    if (Object.keys(changes).length || c.command || c.error) store.patch('connectors', id, { ...changes, command: undefined, error: undefined }, 'server')
  }
  for (const o of store.all('orgs')) ensureBuiltin(o.id)
  const google = opts.google && new Google(opts.google, auth)

  /** The org a doc belongs to; everything it points at (project, cycle, parent task) must be of the same org. */
  function orgFor(table: Table, doc: Doc): string | undefined {
    if (table === 'orgs') return doc.id
    const byProject = typeof doc.projectId === 'string' ? store.orgOf('projects', doc.projectId) : undefined
    const org = typeof doc.orgId === 'string' ? doc.orgId : byProject
    if (!org) return undefined
    const refs: Array<[Table, unknown]> = [['projects', doc.projectId], ['flows', doc.flowId], ['tasks', doc.parentId]]
    for (const [t, id] of refs) {
      if (id === undefined || id === null || id === '') continue
      const of = typeof id === 'string' ? store.orgOf(t, id) : undefined
      if (of !== undefined && of !== org) throw new HttpError(403, tr('server.app.a_link_to_another_organization'))
    }
    return org
  }

  /** Throws 403 with `msg` unless the caller is an owner of the org. */
  function owner(user: User, orgId: string | undefined, msg: string) {
    if (member(user, orgId) !== 'owner') throw new HttpError(403, msg)
  }

  function member(user: User, orgId: string | undefined): Role {
    const role = orgId ? auth.roleIn(orgId, user.id) : undefined
    if (!role) throw new HttpError(403, tr('server.access.no_access_to_the_organization'))
    return role
  }

  function clean(table: Table, doc: Doc, existing?: Doc): Doc {
    const out: Doc = { ...doc }
    const given = existing ? [] : table === 'orgs' ? ['demo'] : table === 'subscriptions' && doc.demo === true && store.get('orgs', String(doc.orgId))?.demo === true ? DEMO_LIMITS : []
    for (const k of OWNED[table] ?? []) { if (existing && k in existing) out[k] = existing[k]; else if (!given.includes(k)) delete out[k] }
    return out
  }

  /**
   * Who wrote what in a task is the server's to say: a new line signed as a person is signed by the one writing, and «Вы»
   * of a tab opened before people had names is that same person.
   */
  function signed(user: User, doc: Doc, existing?: Doc): Doc {
    type Line = { id?: string; gone?: boolean; at?: number; by?: string; for?: string; text?: string; files?: unknown }
    const out = withoutYou(doc, user.id) ?? { ...doc }
    for (const field of ['comments', 'log'] as const) {
      if (!Array.isArray(out[field]) || out[field] === existing?.[field]) continue
      const key = (x: Line) => field === 'comments' ? String(x.id) : `${x.at} ${x.text}`
      const had = new Map(((Array.isArray(existing?.[field]) ? existing[field] : []) as Line[]).map(x => [key(x), x]))
      out[field] = (out[field] as Line[]).map(x => {
        if (!x || typeof x !== 'object') return x
        const was = had.get(key(x))
        // the files of a message already written, and the message itself, are its author's to take off
        if (was) return { ...x, by: was.by, ...(was.by !== user.id ? { gone: undefined, ...(x.files || was.files ? { files: was.files } : {}) } : {}) }
        return { ...x, ...(isPerson(x.by) ? { by: user.id } : {}), ...(x.for ? { for: user.id } : {}) }
      })
    }
    // a message missing from what came is one its writer had not seen yet, never a removal
    if (Array.isArray(out.comments)) out.comments = mergeThread((Array.isArray(existing?.comments) ? existing.comments : []) as Array<{ id: string }>, (out.comments as Array<{ id: string }>).filter(x => x && typeof x === 'object'))
    return out
  }

  const vouched = new Set<string>()
  /** A repository a person names over MCP, checked: from here on their organization's tasks may have it. Throws why not. */
  async function newRepo(orgId: string, raw: string): Promise<string> {
    const repo = tidyRepo(raw)
    if (othersRepo(store, repo, orgId)) throw new HttpError(403, tr('server.app.cannot_take_the_repository_another', { repo }))
    const seen = await checkRepo(repo, opts.dataDir, !opts.maxRuns)
    if (!seen.ok) throw new HttpError(400, seen.note)
    vouched.add(`${orgId} ${repo}`)
    return repo
  }
  /**
   * A person chooses the code of a task: one the organization already works on, or one `newRepo` has checked, never a path
   * a client made up. Who chose it stays on the task, so an agent no longer changes it by itself.
   */
  function coded(user: User, org: string, doc: Doc, existing: Doc | undefined, op: Op): Doc {
    const was = existing?.repo as string | undefined, whole = existing && op.op === 'put'   // a whole task from a tab may be older than its code
    const repo = whole ? was : typeof doc.repo === 'string' && doc.repo ? doc.repo : undefined
    const out: Doc = { ...doc, repo }
    if (repo === was) return out
    if ((existing?.agentRun as { status?: string } | undefined)?.status === 'running') throw new HttpError(409, tr('server.app.an_agent_is_working_on'))
    if (repo && !vouched.has(`${org} ${repo}`) && !usedRepos(store, org).some(u => u.repo === repo)) throw new HttpError(400, tr('server.app.nobody_has_worked_on_here', { repo }))
    if (existing) out.log = [...((doc.log as unknown[] | undefined) ?? []), { at: Date.now(), by: user.id, text: `${CODE_IS}${repo ?? rec('events.app.find_again')}` }]
    return { ...out, repoBy: repo ? user.id : undefined, repoNot: notThese(existing?.repoNot as string[] | undefined, was, repo) }
  }

  /** An agent cannot be given an engine and a model that do not run together; one saved so before can still be renamed. */
  function checkPair(doc: Doc, existing?: Doc) {
    if (doc.engine === 'antigravity' && (existing?.engine !== doc.engine || existing.environment !== doc.environment)) {
      const where = runtimes.whereOf(doc)
      if (runtimes.onSubs(where, String(doc.orgId)) ? !onGoogle(store.list('subscriptions', [String(doc.orgId)]) as Sub[], store.list('pools', [String(doc.orgId)]) as Pool[], doc.subscriptionId as string | undefined) && !(where === 'server' && runtimes.hasAgy(String(doc.orgId))) : !runtimes.fits(where, doc)) throw new HttpError(400, tr('server.app.choose_a_runtime_signed_in'))
    }
    if (typeof doc.engine !== 'string' || ['engine', 'model', 'fallbackModel'].every(k => doc[k] === existing?.[k])) return
    if (doc.engine !== existing?.engine && !engineProvider(doc.engine)) throw new HttpError(400, tr('server.app.the_engine_does_not_work', { engine: doc.engine }))
    for (const m of [doc.model, doc.fallbackModel]) if (typeof m === 'string' && !pairFits(doc.engine, m)) throw new HttpError(400, tr('server.app.the_model_does_not_work', { m, engine: doc.engine }))
  }
  function applyOp(user: User, client: string, op: Op, via?: string) {
    if (!isTable(op.table) || SERVER_ONLY.has(op.table)) throw new HttpError(400, tr('server.app.the_table_is_not_written', { table: op.table }))
    const table = op.table
    if (typeof op.id !== 'string' || !ID.test(op.id)) throw new HttpError(400, tr('server.app.wrong_id'))
    const existing = store.get(table, op.id)
    const curOrg = existing ? store.orgOf(table, op.id) : undefined
    const restricted = ['connectors', 'subscriptions', 'secrets'].includes(table) || (table === 'projects' && op.op === 'delete')
    const authorize = (org: string | undefined) => restricted ? owner(user, org, tr('server.app.owner_rights_are_needed')) : member(user, org)
    if (existing) authorize(curOrg)
    // members may choose the org's helper model; what the organization is called and its photo are its owner's
    const touches = (field: string) => op.op === 'put' ? op.doc?.[field] !== existing?.[field]
      : [...Object.keys(op.changes ?? {}), ...(Array.isArray(op.unset) ? op.unset : [])].some(k => String(k).split('.')[0] === field)
    if (existing && table === 'orgs' && op.op !== 'delete') {
      if (touches('name')) owner(user, curOrg, tr('server.app.only_an_owner_can_rename'))
      if (touches('photo')) owner(user, curOrg, tr('server.app.only_an_owner_can_change'))
    }
    if (op.op === 'delete') {
      if (!existing) return
      if (table === 'orgs') {
        owner(user, curOrg, tr('server.app.only_an_owner_can_delete'))
        const { users, invites } = auth.members(op.id)
        // rights and access keys end together with the documents, or nothing does; the runner stops a deleted task's agent itself
        store.tx(() => {
          for (const t of SYNCED) if (t !== 'orgs') for (const d of store.list(t, [op.id])) { if (t === 'secrets') secrets.forget(d.id, op.id); store.delete(t, d.id, client) }
          store.delete('orgs', op.id, client)
          store.db.prepare(`DELETE FROM members WHERE org_id = ?`).run(op.id)
          store.db.prepare(`DELETE FROM invites WHERE org_id = ?`).run(op.id)
          access.drop(op.id)
        })
        for (const u of users as Array<{ id: string }>) tell({ id: u.id })
        for (const i of invites) tell({ email: i.email })
        for (const c of conns) c.orgs.delete(op.id)
        return
      }
      if (table === 'connectors' && existing.builtin) throw new HttpError(400, tr('server.app.a_built_in_connector_cannot'))
      if (table === 'secrets') secrets.forget(op.id, curOrg!)
      store.tx(() => {
        const p = table === 'tasks' && store.get('projects', String(existing.projectId)) as Doc & { lastKey?: number } | undefined
        // its number is not given again; the highest one at once, so a cycle deleted task by task writes the project once
        if (p && Number(existing.key) > (p.lastKey ?? 0)) store.patch('projects', p.id, { lastKey: nextKey(p, store.list('tasks', [curOrg!]) as Array<Doc & { projectId: string; key: number }>) - 1 }, 'server')
        if (table === 'projects') {
          const { id, pastKeys } = existing as Doc & Named, lastKey = nextKey(existing as Doc & Named, store.list('tasks', [curOrg!]) as Array<Doc & { projectId: string; key: number }>) - 1
          if (lastKey) store.patch('orgs', curOrg!, { gone: [...(store.get('orgs', curOrg!)?.gone as Named[] | undefined ?? []), { id, key: projectKey(existing as Doc & Named), pastKeys, lastKey }] }, 'server')
          // with all that is in it: by one right, the owner's, and all at once
          for (const t of ['tasks', 'flows'] as const) for (const d of store.find(t, 'projectId', op.id, curOrg)) store.delete(t, d.id, client)
        }
        store.delete(table, op.id, client)
        // its agents go on with what is left (`nextAccount`); who has nothing keeps the name of what is gone, and takes the first account that fits once there is one
        if (table === 'pools' || table === 'subscriptions') {
          const subs = store.list('subscriptions', [curOrg!]) as Sub[]
          if (table === 'subscriptions') for (const p of store.list('pools', [curOrg!]) as Pool[]) if (p.members?.includes(op.id)) store.patch('pools', p.id, { members: p.members.filter(m => m !== op.id) }, 'server')
          for (const a of store.find('agents', 'subscriptionId', op.id, curOrg) as Array<Doc & { engine?: string }>) {
            const to = nextAccount(a, subs, s => runner.ready(s), (existing as Partial<Pool>).members)
            if (to) store.patch('agents', a.id, { subscriptionId: to.id }, 'server')
          }
        }
        type Step = { data?: Record<string, unknown> }
        // its steps are left as «Без агента» leaves them; a namesake keeps them, since steps know an agent by name
        if (table === 'agents' && !store.find('agents', 'name', existing.name as string, curOrg).length) for (const f of store.list('flows', [curOrg!]) as Array<Doc & { nodes?: Step[] }>) {
          const its = (n: Step) => !!existing.name && n.data?.agent === existing.name
          if (f.nodes?.some(its)) store.patch('flows', f.id, { nodes: f.nodes.map(n => its(n) ? { ...n, data: { ...n.data, agent: '', fresh: undefined, pinned: undefined } } : n) }, 'server', { by: user.id, via })
        }
      })
      return
    }
    let doc: Doc
    if (op.op === 'patch') {
      if (!existing) return            // a patch of something deleted meanwhile
      const changes: Record<string, unknown> = { ...(op.changes ?? {}) }
      for (const k of Array.isArray(op.unset) ? op.unset : []) if (typeof k === 'string') changes[k] = undefined
      for (const k of Object.keys(changes)) if ((OWNED[table] ?? []).includes(k.split('.')[0]) || k === 'id') delete changes[k]
      if (existing.builtin && table === 'connectors') for (const k of Object.keys(changes)) if (!['order', 'icon', 'about'].includes(k)) delete changes[k]
      doc = applyPatch(existing, changes)
    } else {
      if (!op.doc || op.doc.id !== op.id) throw new HttpError(400, tr('server.app.a_document_without_an_id'))
      if (existing?.builtin && table === 'connectors') return
      doc = clean(table, op.doc, existing)
    }
    if (table === 'orgs' && doc.photo !== undefined && doc.photo !== existing?.photo) checkPhoto(doc.photo)
    const org = orgFor(table, doc)
    if (!org) throw new HttpError(400, tr('server.app.cannot_tell_whose_this_is'))
    if (existing && org !== curOrg) throw new HttpError(403, tr('server.app.the_organization_cannot_be_changed'))
    if (table === 'orgs' && !existing) {
      if (store.orgOf('orgs', doc.id) || store.list('projects', [doc.id]).length) throw new HttpError(409, tr('server.app.there_is_already_such_an'))
      auth.addMember(doc.id, user.id, 'owner')
    } else authorize(org)
    if (!wellFormed(table, doc)) throw new HttpError(400, tr('server.app.wrong_kind_of_document'))
    if (table === 'agents') checkPair(doc, existing)
    // an account is there when its program on this computer is signed in (`lookAtPrograms`), one of each: nothing for pools to choose from
    if (!pageLogin() && !existing && !doc.demo && (table === 'pools' || table === 'subscriptions' && doc.kind === 'plan')) throw new HttpError(400, tr('server.app.sign_in_in_a_terminal'))
    // one name, one agent or secret. A new one gets the next name; a rename is refused: the steps in the same batch already say the name it asked for
    if ((table === 'agents' || table === 'secrets') && doc.name !== existing?.name) {
      const name = freeName(String(doc.name), store.list(table, [org]).filter(d => d.id !== doc.id).map(d => String(d.name)), table === 'secrets' ? '_' : ' ')
      if (existing && name !== doc.name) throw new HttpError(409, tr('server.app.the_name_is_taken', { docName: doc.name }))
      doc = { ...doc, name }
    }
    // a template's step says `dev` where the organization's own agent is `DEV`: the step takes the agent's spelling, it is found by it
    if (table === 'flows') {
      const agents = store.list('agents', [org]).map(a => String(a.name)), low = (s: string) => s.toLowerCase()
      const spelled = (a: unknown) => typeof a !== 'string' || agents.includes(a) ? a : agents.find(x => low(x) === low(a)) ?? a
      doc = { ...doc, nodes: (doc.nodes as Array<{ data: { agent?: unknown } }>).map(n => spelled(n.data?.agent) === n.data?.agent ? n : { ...n, data: { ...n.data, agent: spelled(n.data.agent) } }) }
    }
    // two tabs, or a tab and a webhook, may count the same number: the one who came second gets the next
    if (table === 'tasks' && !existing) {
      const project = store.get('projects', String(doc.projectId)) as Doc | undefined, all = store.find('tasks', 'projectId', String(doc.projectId), org) as Array<Doc & { projectId: string; key: number }>
      if (project && all.some(t => t.key === doc.key)) doc = { ...doc, key: nextKey(project, all) }
    }
    // the key is the name's unless it was given, so a rename changes it too
    if (table === 'projects' && existing) {
      type Keyed = { name?: string; key?: string; pastKeys?: string[] }
      const was = projectKey(existing as Keyed)
      if (projectKey(doc as Keyed) !== was) doc.pastKeys = [...new Set([...((existing as Keyed).pastKeys ?? []), was])]
    }
    if (table === 'secrets') doc = secrets.absorb(doc, org)
    if (table === 'tasks') doc = files.clean(coded(user, org, signed(user, doc, existing), existing, op), org)
    if (table === 'tasks' && existing && existing.stepId !== doc.stepId) delete doc.chain   // a person moved it: agents' starts count from zero again
    store.put(table, doc, org, client, false, { by: user.id, via })
    if (table === 'orgs' && !existing) { ensureBuiltin(doc.id); cloud?.give(doc.id, user.id) }
    if (table === 'subscriptions' && connected(doc as Sub) && !(existing && connected(existing as Sub))) giveFirst(store, onSubs, doc.id)   // by a key; a sign-in is in accountLogin
  }

  /** The person, the organizations they are in with their role, and the invitations waiting for them. */
  function me(user: User) {
    return { user: { ...user, photo: auth.photoOf(user.id), tz: auth.zoneOf(user.id), lang: auth.langOf(user.id) }, orgs: auth.orgsOf(user.id).map(id => ({ id, role: auth.roleIn(id, user.id), people: auth.peopleIn(id) })), invites: auth.invitationsOf(user), ...auth.readsOf(user.id), ...(google ? { google: true } : {}), ...(pageLogin() ? {} : { own: true }), ...(google?.isAdmin(user.email) ? { admin: true } : {}) }
  }

  /** Takes a person out of an org; their open feed stops carrying it at once (their sessions fail the role check everywhere else). */
  function dropMember(orgId: string, userId: string) {
    store.tx(() => { auth.removeMember(orgId, userId); access.drop(orgId, userId) })
    for (const c of conns) if (c.user.id === userId) c.orgs.delete(orgId)
    tell({ id: userId })
  }

  /** `runsFrom`: the browser has the runs up to that change, so it gets the later ones and the ids of all: they are nearly the whole weight. */
  function snapshot(user: User, runsFrom = 0) {
    const orgs = auth.orgsOf(user.id)
    const seq = Number((store.db.prepare(`SELECT v FROM meta WHERE k = 'seq'`).get() as { v: string } | undefined)?.v ?? 0)
    const part = runsFrom > 0 && runsFrom <= seq   // past the end: the browser knew another database
    const tables: Record<string, Doc[]> = {}
    for (const t of SYNCED) tables[t] = store.list(t, orgs, part && t === 'runs' ? runsFrom : undefined)
    return { seq, tables, ...(part ? { runIds: store.ids('runs', orgs) } : {}) }
  }

  /** The first sign-in brings the browser's own data: allowed while the account has no org yet. */
  function importData(user: User, tables: Record<string, Doc[]>) {
    if (auth.orgsOf(user.id).length) throw new HttpError(409, tr('server.app.the_account_already_has_data'))
    const order: Table[] = ['orgs', 'projects', 'flows', 'tasks', 'agents', 'skills', 'subscriptions', 'pools', 'secrets', 'service', 'connectors']
    let n = 0
    store.tx(() => {
      for (const o of Array.isArray(tables.orgs) ? tables.orgs : []) {
        if (typeof o?.id !== 'string' || store.get('orgs', o.id)) continue
        auth.addMember(o.id, user.id, 'owner')
      }
      for (const t of order) for (const raw of Array.isArray(tables[t]) ? tables[t] : []) {
        if (typeof raw?.id !== 'string' || !ID.test(raw.id)) continue
        let doc = clean(t, raw)
        let org: string | undefined
        try { org = orgFor(t, doc) } catch { continue }
        if (!org || auth.roleIn(org, user.id) !== 'owner' || store.get(t, doc.id) || !wellFormed(t, doc)) continue
        // the prototype's generated content stays behind: sample tasks, placeholder secrets, made-up usage
        if (t === 'tasks' && doc.sample === true) continue
        if (t === 'secrets' && PLACEHOLDER_SECRETS.has(String(doc.value ?? ''))) continue
        if (t === 'subscriptions') for (const k of ['limit5h', 'limitWeek', 'reset5hAt', 'resetWeekAt', 'renewsAt', 'usageAt']) delete doc[k]
        if (t === 'secrets') doc = secrets.absorb(doc, org)
        if (t === 'orgs') delete doc.photo   // the browser's own data never had one
        if (t === 'tasks') { doc = withoutYou(doc, user.id) ?? doc; delete doc.repo }   // a path of another machine
        store.put(t, doc, org, 'import'); n++
      }
    })
    for (const o of auth.orgsOf(user.id)) ensureBuiltin(o)
    return n
  }

  async function connect(user: User, id: string) {
    const c = store.get('connectors', id) as unknown as Connector | undefined
    if (!c) throw new HttpError(404, tr('server.app.there_is_no_such_connector'))
    member(user, c.orgId)
    return probeConnector(id)
  }

  async function probeConnector(id: string) {
    const c = store.get('connectors', id) as unknown as Connector | undefined
    if (!c) return undefined
    if (c.builtin) { ensureBuiltin(c.orgId); store.patch('connectors', id, { checkedAt: Date.now() }, 'server'); return store.get('connectors', id) }
    store.patch('connectors', id, { status: 'connecting', error: undefined }, 'server')
    try {
      store.patch('connectors', id, { status: 'connected', error: undefined, checkedAt: Date.now(), ...await reach(c) }, 'server')
    } catch (e) {
      store.patch('connectors', id, { status: 'error', error: String((e as Error)?.message ?? e).slice(0, 500), checkedAt: Date.now() }, 'server')
    }
    return store.get('connectors', id)
  }

  /** Starts or calls a connector as it is described, kept or not, and reads its methods. */
  async function reach(c: Connector, keys?: Record<string, string>) {
    const launch = runner.launchOf(c, keys)
    if (launch.type === 'http' && !/^https?:\/\//.test(launch.url)) throw new Error(tr('server.app.the_address_must_start_with'))
    if (launch.type === 'stdio' && !launch.command) throw new Error(tr('server.app.no_start_command_is_given'))
    // a server for many organizations runs none of their programs on itself and opens none of its inner addresses for them
    if (!opts.maxRuns && launch.type === 'stdio') throw new Error(tr('server.app.programs_are_not_run_on'))
    if (!opts.maxRuns && launch.type === 'http') await publicAddresses(new URL(launch.url).hostname)   // a clear word first; the connection itself is held by outwardFetch
    const scratch = join(opts.dataDir, 'runs', `probe-${randomUUID()}`)
    mkdirSync(scratch, { recursive: true, mode: 0o700 })
    return probe(launch, scratch, { dataDir: opts.dataDir, appDir: APP_DIR }, !opts.maxRuns).finally(() => rmSync(scratch, { recursive: true, force: true }))
  }

  /** Is each subscription of the org usable now? Writes the answer onto the doc as status connected / attention. */
  async function subscriptionStatus(orgId: string, fresh: boolean) {
    const out: Record<string, AccountStatus> = {}
    await Promise.all((store.list('subscriptions', [orgId]) as Sub[]).map(async s => { out[s.id] = await checkAccount(s, fresh) }))
    return out
  }

  async function checkAccount(s: Sub, fresh: boolean, limitsToo = false): Promise<AccountStatus> {
    let st: AccountStatus
    if (s.kind === 'api') {
      const sec = secrets.named(s.orgId, s.secretName)
      const has = !!sec && secrets.has(sec.id, s.orgId)
      st = { loggedIn: has, method: 'api-key', error: has ? undefined : s.secretName ? tr('server.app.the_secret_was_not_found', { secretName: s.secretName }) : tr('server.app.no_secret_with_a_key'), checkedAt: Date.now() }
    } else st = await planStatus(s, fresh)
    if (fresh) void catalog.refresh(s.id)   // «Проверить» asks the engine for its models too; they arrive by the feed
    if (st.loggedIn) {   // its limits, by the feed
      const read = usage.refresh(s, fresh).catch(e => log(`[usage] ${s.id}: ${(e as Error).message}`))
      if (limitsToo) await read
    }
    const want = st.loggedIn ? 'connected' : 'attention'
    if (store.get('subscriptions', s.id) && store.get('subscriptions', s.id)?.status !== want) store.patch('subscriptions', s.id, { status: want }, 'server')
    return st
  }

  /**
   * Signing an account in: POST {} starts it and returns the page, {code} finishes Claude's, {wait} waits for ChatGPT's to
   * end by itself, {cancel} drops it. An id with no subscription yet (with {orgId, provider}) is an account being added:
   * its record is made here only when the sign-in succeeded, so closing the dialog half-way leaves nothing behind. The login then goes into the
   * subscription's own folder. An account another subscription of the org already has is refused: one subscription is
   * one account, and the login this one had stays.
   */
  async function accountLogin(user: User, id: string, b: Record<string, unknown>) {
    if (!pageLogin()) throw new HttpError(400, tr('server.app.sign_in_in_a_terminal'))
    const s = store.get('subscriptions', id) as Sub | undefined
    const orgId = s?.orgId ?? (typeof b.orgId === 'string' ? b.orgId : undefined), provider = s?.provider ?? String(b.provider ?? '')
    if (!orgId || !ID.test(id)) throw new HttpError(404, tr('server.app.there_is_no_such_subscription'))
    owner(user, orgId, tr('server.app.only_an_owner_can_sign'))
    const engine = engineOf(provider)
    if (!engine || s && s.kind !== 'plan') throw new HttpError(400, tr('server.app.only_claude_chatgpt_and_google'))
    const key = `${orgId}/${id}`
    const finish = async (from: string) => {
      try {
        const accountKey = accountKeyOf(engine, from), cur = store.get('subscriptions', id) as Sub | undefined
        if (cur?.orgId !== s?.orgId || auth.roleIn(orgId, user.id) !== 'owner') throw new HttpError(403, tr('server.app.no_access_to_the_subscription'))
        const subs = store.list('subscriptions', [orgId]) as Sub[]
        const twin = accountKey ? subs.find(x => x.id !== id && x.kind === 'plan' && x.provider === provider && x.accountKey === accountKey) : undefined
        log(`login sub=${id} ${twin ? `refused: the account of ${twin.id}` : 'ok'}`)
        if (twin) return { ok: false, again: true, duplicate: twin.name, error: tr('server.app.this_account_is_already_connected', { twinName: twin.name }) }
        const dir = (cur && configDirOf(cur)) ?? join(opts.dataDir, 'logins', id)
        moveLogin(engine, from, dir)
        usage.forget(provider, dir)   // the folder may hold another account now
        if (!cur) {
          const taken = new Set(subs.map(x => x.name)), base = engine === 'codex' ? 'ChatGPT' : engine === 'antigravity' ? 'Google' : 'Claude'
          let name = base
          for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
          store.put('subscriptions', { id, orgId, name, provider, kind: 'plan', models: fallbackModels(provider), configDir: dir, accountKey, createdAt: Date.now() }, orgId, 'server')
        } else store.patch('subscriptions', id, { ...(cur.accountKey && cur.accountKey === accountKey ? {} : NO_READING), configDir: dir, accountKey, refusal: undefined }, 'server')
        if (!cur || !connected(cur)) giveFirst(store, onSubs, id)
        return { ok: true, account: (await checkAccount(store.get('subscriptions', id) as Sub, true, true)).account }
      } finally { logins.clear(from); finishing.delete(from) }
    }
    // two requests may wait for one sign-in: it ends once, and both get its answer
    const finished = (from: string) => { const p = finishing.get(from) ?? finish(from); finishing.set(from, p); return p }
    if (b.cancel === true) { logins.stop(key); return { ok: true } }
    if (typeof b.code === 'string' && b.code.trim() || b.wait === true) {
      const r = b.wait === true ? await logins.wait(key, 25_000) : await logins.code(key, String(b.code).slice(0, 2000))
      if (!r) return { ok: false, open: true }
      if (r.ok) return finished(r.dir)
      log(`login sub=${id} failed`)
      return r
    }
    try {
      const page = await logins.start(key, engine, b.again === true)
      log(`login sub=${id} started`)
      return page
    } catch (e) { log(`login sub=${id} did not start: ${(e as Error).message}`); throw new HttpError(502, (e as Error).message) }
  }

  /**
   * The programs on this computer, for who set it up (`pageLogin`): each one a person has signed in to becomes a subscription of the
   * organization, which holds no login, only the program's name. Nobody else may work on that person's sign-ins, so they see none.
   */
  async function lookAtPrograms(user: User, orgId: string, req: IncomingMessage) {
    if (pageLogin() || !opts.maxRuns || !auth.isHost(user.id) || store.get('orgs', orgId)?.demo) return []
    const list = await programs.look(fromHere(req)), subs = () => (store.list('subscriptions', [orgId]) as Sub[]).filter(s => !s.demo)
    const first = !subs().some(connected), fresh: string[] = []
    for (const p of list) {
      const provider = providerOf(p.engine), had = subs().filter(s => s.kind === 'plan' && s.provider === provider), ready = p.state === 'ready'
      if (!ready) for (const s of had) { if (s.status === 'connected') { store.patch('subscriptions', s.id, { ...NO_READING, status: 'attention' }, 'server'); void checkAccount(s, true) } }
      else if (!had.length) {
        const taken = new Set(subs().map(x => x.name)), base = p.engine === 'codex' ? 'ChatGPT' : p.engine === 'antigravity' ? 'Google' : 'Claude', id = randomUUID().slice(0, 8)
        let name = base
        for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
        store.put('subscriptions', { id, orgId, name, provider, kind: 'plan', own: true, models: fallbackModels(provider), status: 'connected', createdAt: Date.now() }, orgId, 'server')
        fresh.push(id)
      } else for (const s of had) if (s.status !== 'connected' || !s.own) { store.patch('subscriptions', s.id, { own: true, status: 'connected', refusal: undefined }, 'server'); fresh.push(s.id) }
    }
    if (!fresh.length) return list
    log(`programs signed in org=${orgId}: ${fresh.join(', ')}`)
    const now = subs().filter(s => fresh.includes(s.id))
    if (first) give(store, onSubs, orgId, now)
    for (const s of now) { usage.forget(s.provider); void checkAccount(s, true) }
    runner.pump()
    return list
  }

  /** Is the page open on this very computer? A tunnel or a proxy to it says so in its headers or in the address it was opened by. */
  function fromHere(req: IncomingMessage): boolean {
    const host = String(req.headers.host ?? ''), origin = req.headers.origin
    return /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress ?? '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
      && !['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'via', 'cf-connecting-ip'].some(h => h in req.headers) && (!origin || origin === `http://${host}`)
  }

  // --- HTTP ---

  const answering = new Set<ServerResponse>()
  const server: Server = createServer((req, res) => {
    answering.add(res); res.once('close', () => answering.delete(res))
    inLang(langOf(req), () => handle(req, res).catch(e => {
      const status = e instanceof HttpError ? e.status : 500
      if (status === 500) log(`error ${req.method} ${frames(e)}`)
      if (!res.headersSent) json(res, status, { error: status === 500 ? tr('server.app.server_error') : e.message })
      else res.end()
    }))
  })

  server.requestTimeout = 30 * 60_000   // a video from a phone takes longer than Node's five minutes

  /** A file as it comes in; a size that is refused anyway is refused before it is sent. */
  function receive(req: IncomingMessage, orgId: string, by: string, name: string) {
    files.room(orgId, Number(req.headers['content-length'] ?? 0))
    return files.add(orgId, by, name, req)
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = address(req.url)
    const path = url.pathname
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'same-origin')
    res.setHeader('content-security-policy', CSP)
    res.setHeader('x-frame-options', 'DENY')   // frame-ancestors for what does not read it
    if (opts.secureCookie) res.setHeader('strict-transport-security', 'max-age=31536000')   // this host alone: no includeSubDomains, no preload
    if (path.startsWith('/.well-known/')) { const doc = oauth.metadata(path, req); return json(res, doc ? 200 : 404, doc ?? { error: tr('server.app.there_is_no_such_address') }) }
    if (path.startsWith('/r/') && req.method === 'GET') {   // the one command that connects a machine (server/runtimes.ts)
      const text = runtimes.file(path.slice(1), oauth.origin(req))
      if (!text) throw new HttpError(404, tr('server.app.there_is_no_such_address'))
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(text); return
    }
    if (!path.startsWith('/api/')) return serveStatic(path, res)
    // an outside system calling a trigger's address: the address is the credential, no session and no x-sdlc header
    const hook = /^\/api\/hooks\/([\w-]{20,64})$/.exec(path)
    if (hook && req.method === 'POST') {
      hit(`hook:${clientAddress(req)}`, 120)
      if (!channels.knows(hook[1])) return json(res, 404, { error: tr('server.app.there_is_no_such_address') })
      const raw = await readBody(req, 512_000)
      let body: Record<string, unknown> = {}
      try {
        const ct = String(req.headers['content-type'] ?? '')
        const text = ct.includes('application/x-www-form-urlencoded') ? new URLSearchParams(raw).get('payload') ?? '' : raw
        const v = text.trim() ? JSON.parse(text) : {}
        body = v && typeof v === 'object' && !Array.isArray(v) ? v : { text: String(v) }
      } catch { body = { text: raw.slice(0, 20_000) } }
      const r = await channels.hook(hook[1], req.headers, body)
      return json(res, r.status, r.body)
    }
    // the project manager's tools: the token of one answer, not a session
    if (path === '/api/pm/mcp') return pm.mcp(req, res)
    // everyone else's: an agent's run token or a person's access token, not a session
    if (path === '/api/mcp') return mcp.handle(req, res, clientAddress(req))
    // a program signing in on a person's behalf: it has no session either, and the person allows it on /oauth/authorize
    const step = /^\/api\/oauth\/(register|token|revoke)$/.exec(path)?.[1]
    if (step && req.method === 'POST') {
      hit(`oauth-${step}:${clientAddress(req)}`, step === 'register' ? 20 : 120)
      const r = step === 'register' ? oauth.register(await readJson(req, 20_000)) : oauth[step as 'token' | 'revoke'](Object.fromEntries(new URLSearchParams(await readBody(req, 20_000))), req)
      return json(res, r.status, r.body)
    }
    // a file sent or taken by a program with the address it got over MCP: the address is the credential
    const ticket = /^\/api\/files\/(upload|ticket)\/([\w-]{32})(?:\/([^/]*))?$/.exec(path)
    if (ticket) {
      hit(`file:${clientAddress(req)}`, 120)
      const t = files.holder(ticket[2])
      if (ticket[1] === 'ticket' && t.fileId && req.method === 'GET') return files.send(req, res, t.fileId, t.orgId)
      if (ticket[1] !== 'upload' || t.fileId || req.method !== 'PUT' && req.method !== 'POST') throw new HttpError(404, tr('server.app.there_is_no_such_address'))
      files.spend(ticket[2])   // taken before the first byte: two uploads cannot share one address
      return json(res, 200, await receive(req, t.orgId, t.by, unescaped(ticket[3] ?? '')))
    }
    // another machine: the script that connects it, then its own key (server/runtimes.ts)
    const rt = /^\/api\/runtime\/([\w./-]+)$/.exec(path)?.[1]
    if (rt) {
      const text = req.method === 'GET' && runtimes.file(rt)
      if (text) { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(text); return }
      if (rt === 'join' && req.method === 'POST') { hit(`runtime:${clientAddress(req)}`, 20); return json(res, 200, runtimes.join(await readJson(req, 50_000))) }
      if (rt === 'lack' && req.method === 'POST') { hit(`runtime:${clientAddress(req)}`, 20); return json(res, 200, runtimes.lack(await readJson(req, 1000))) }
      const r = await runtimes.handle(req, res, rt, url, max => readJson(req, max))
      return r && json(res, 200, r)
    }
    if (req.method !== 'GET' && req.headers['x-sdlc'] !== '1') throw new HttpError(403, tr('server.app.the_x_sdlc_header_is'))

    if (path === '/api/health') return json(res, 200, { ok: true, runs: runner.activeCount })

    if (path === '/api/auth/google' && req.method === 'GET' && google) {
      hit(`google:${clientAddress(req)}`, 30)
      const { url: to, state } = google.start()
      res.writeHead(302, { location: to, 'set-cookie': `${GSTATE}=${state}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${opts.secureCookie ? '; Secure' : ''}` }); return void res.end()
    }
    if (path === '/api/auth/google/callback' && req.method === 'GET' && google) {
      hit(`google:${clientAddress(req)}`, 30)
      let to = '/'
      try {
        const user = await google.callback(url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '', cookie(req, GSTATE) ?? '')
        res.setHeader('set-cookie', [`${COOKIE}=${auth.createSession(user.id, sessionSeconds)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionSeconds}${opts.secureCookie ? '; Secure' : ''}`, `${GSTATE}=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0`])
        log(`auth google user=${user.id}`)
      } catch (e) { to = `/?signin=${encodeURIComponent(e instanceof HttpError ? e.message : tr('server.app.google_did_not_answer_try'))}` }
      res.writeHead(302, { location: to }); return void res.end()
    }
    if (path === '/api/auth/signup' || path === '/api/auth/login') {
      if (google) throw new HttpError(403, tr('server.app.sign_in_here_is_only'))
      const b = await readJson(req, 10_000)
      limit(req, String(b.email ?? '').trim().toLowerCase())
      const user = path.endsWith('signup')
        ? await auth.signup(String(b.email ?? ''), String(b.name ?? ''), String(b.password ?? ''), opts.openSignup)
        : await auth.login(String(b.email ?? ''), String(b.password ?? ''))
      const token = auth.createSession(user.id, sessionSeconds)
      res.setHeader('set-cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionSeconds}${opts.secureCookie ? '; Secure' : ''}`)
      log(`auth ${path.endsWith('signup') ? 'signup' : 'login'} user=${user.id}`)
      return json(res, 200, { user })
    }
    if (path === '/api/auth/status') return json(res, 200, { users: auth.userCount() > 0, ...(google ? { google: true } : {}), ...(opts.legal ? { legal: opts.legal } : {}) })
    // an invitation's link, opened before anyone signs in: whose it is and where to
    let m = /^\/api\/invite\/([\w-]{20,64})$/.exec(path)
    if (m && req.method === 'GET') {
      hit(`invite:${clientAddress(req)}`, 60)
      const i = auth.invitationByToken(m[1])
      if (!i) throw new HttpError(404, tr('server.app.the_invitation_no_longer_works'))
      return json(res, 200, { ...i, ...(google ? { google: true } : {}) })
    }

    const token = cookie(req, COOKIE)
    const user = auth.userBySession(token)
    if (!user) throw new HttpError(401, tr('server.app.you_need_to_sign_in'))

    if (path === '/api/auth/logout') {
      auth.endSession(token!)
      for (const c of conns) if (c.session === token) { conns.delete(c); c.res.end() }   // its open feeds stop with it
      res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`); return json(res, 200, { ok: true }) }
    // dictation (server/voice.ts): start one, then its audio in pieces, the words back with each
    if (path === '/api/voice' && req.method === 'POST') {
      hit(`voice:${user.id}`, 60)
      const lang = url.searchParams.get('lang') ?? locale().slice(0, 2)
      if (!isLang(lang)) throw new HttpError(400, tr('server.app.there_is_no_such_language'))
      const id = voice.start(user.id, lang)
      if (!id) throw new HttpError(503, tr('server.app.speech_recognition_is_still_loading'))
      return json(res, 200, { id })
    }
    const dictation = /^\/api\/voice\/([\w-]{36})$/.exec(path)
    if (dictation && req.method === 'POST') {
      const pcm = await readBody(req, 128_000, true)
      const r = voice.feed(user.id, dictation[1], pcm, url.searchParams.has('end'))
      if (!r) throw new HttpError(404, tr('server.app.the_recording_has_ended'))
      return json(res, 200, r)
    }
    if (path === '/api/oauth/request' && req.method === 'GET') return json(res, 200, oauth.request(user, Object.fromEntries(url.searchParams), req))
    if (path === '/api/oauth/answer' && req.method === 'POST') {
      hit(`oauth-answer:${user.id}`, 60)
      const b = await readJson(req, 20_000), r = oauth.answer(user, b, req)
      log(`oauth user=${user.id} ${b.yes === true ? `allowed scope=${String(b.scope)}` : 'refused'}`)
      return json(res, 200, r)
    }
    if (path === '/api/tokens' && req.method === 'GET') return json(res, 200, access.list(user, url.searchParams.get('org') ?? ''))
    if (path === '/api/tokens' && req.method === 'POST') {
      hit(`token:${user.id}`, 10)
      const b = await readJson(req, 10_000), made = access.create(user, String(b.orgId ?? ''), b.name, b.scope)
      log(`access token=${made.id} user=${user.id} scope=${made.scope} created`)
      return json(res, 200, made)
    }
    const gone = /^\/api\/tokens\/([\w-]{36})$/.exec(path)
    if (gone && req.method === 'DELETE') { access.revoke(user, gone[1]); log(`access token=${gone[1]} user=${user.id} revoked`); return json(res, 200, { ok: true }) }
    if (path === '/api/me' && req.method === 'GET') return json(res, 200, me(user))
    if (path === '/api/release' && req.method === 'GET') return json(res, 200, await release())
    if (path.startsWith('/api/admin/')) {
      if (!google?.isAdmin(user.email)) throw new HttpError(403, tr('server.app.only_for_the_servers_administrator'))
      if (path === '/api/admin/state' && req.method === 'GET') return json(res, 200, prodState(opts.dataDir, opts.backups))
      if (path === '/api/admin/access' && req.method === 'GET') return json(res, 200, google.access())
      if (path === '/api/admin/access' && req.method === 'POST') { const b = await readJson(req, 10_000); log(`admin allow user=${user.id}`); return json(res, 200, google.allow(String(b.email ?? ''))) }
      const one = /^\/api\/admin\/access\/([^/]+)$/.exec(path)
      if (one && req.method === 'DELETE') {
        const email = decodeURIComponent(one[1]).trim().toLowerCase()
        const list = google.deny(email), denied = auth.byEmail(email)
        if (denied) {
          auth.endOtherSessions(denied.id, '')
          oauth.forget(denied.id)
          for (const org of auth.orgsOf(denied.id)) access.drop(org, denied.id)
          for (const c of conns) if (c.user.id === denied.id) { conns.delete(c); c.res.end() }
        }
        log(`admin deny user=${user.id}`)
        return json(res, 200, list)
      }
    }
    if (path === '/api/me' && req.method === 'PATCH') {
      const b = await readJson(req, 250_000)
      if (typeof b.lang === 'string') auth.setLang(user.id, b.lang)
      auth.setProfile(user.id, { name: typeof b.name === 'string' ? b.name : undefined, photo: b.photo === null || typeof b.photo === 'string' ? b.photo : undefined, tz: typeof b.tz === 'string' ? b.tz : undefined })
      tell(user)
      return json(res, 200, me(auth.userBySession(token)!))
    }
    if (path === '/api/me/read' && req.method === 'POST') {
      const b = await readJson(req, 100_000), id = String(b.task ?? '')
      member(user, store.orgOf('tasks', id))
      const seen = new Set(Array.isArray(b.answers) ? b.answers : [])
      const ids = ((store.get('tasks', id)?.comments ?? []) as Array<{ id: string; thread?: string }>).filter(c => c.thread && seen.has(c.id)).map(c => c.id)
      if (!ids.length) throw new HttpError(404, tr('server.app.there_are_no_such_answers'))
      auth.readAnswers(user.id, ids)
      tell({ id: user.id })
      return json(res, 200, { ok: true })
    }
    if (google && (path === '/api/me/password' || path === '/api/me/email')) throw new HttpError(403, tr('server.app.sign_in_here_is_only'))
    if (path === '/api/me/password' && req.method === 'POST') {
      hit(`confirm:${user.id}`, 10)
      const b = await readJson(req, 10_000)
      await auth.setPassword(user.id, String(b.current ?? ''), String(b.next ?? ''))
      auth.endOtherSessions(user.id, token!)
      for (const c of conns) if (c.user.id === user.id && c.session !== token) { conns.delete(c); c.res.end() }
      log(`auth password user=${user.id}`)
      return json(res, 200, { ok: true })
    }
    if (path === '/api/me/email' && req.method === 'POST') {
      hit(`confirm:${user.id}`, 10)
      const b = await readJson(req, 10_000)
      await auth.setEmail(user.id, String(b.password ?? ''), String(b.email ?? ''))
      const now = auth.userBySession(token)!
      for (const c of conns) if (c.user.id === user.id) c.user = now
      tell(user); log(`auth email user=${user.id}`)
      return json(res, 200, me(now))
    }
    if (path === '/api/invites/accept' && req.method === 'POST') {
      const b = await readJson(req, 10_000)
      const t = typeof b.token === 'string' ? auth.invitationByToken(b.token) : undefined
      if (t && t.email !== user.email) throw new HttpError(403, tr('server.app.this_invitation_is_for', { email: t.email }))
      const orgId = t?.orgId ?? String(b.orgId ?? '')
      auth.accept(user, orgId)
      log(`invite accepted org=${orgId} user=${user.id}`)
      tell(user); tellOrg(orgId)
      return json(res, 200, { orgId, ...me(user) })
    }
    if (path === '/api/invites/decline' && req.method === 'POST') {
      const orgId = String((await readJson(req, 10_000)).orgId ?? '')
      auth.decline(user, orgId)
      tell(user); tellOrg(orgId)
      return json(res, 200, me(user))
    }
    if (path === '/api/snapshot') return json(res, 200, snapshot(user, Number(url.searchParams.get('runs')) || 0))
    if (path === '/api/events') return events(req, res, user, url.searchParams.get('client') ?? '', token!)
    if (path === '/api/ops' && req.method === 'POST') {
      const b = await readJson(req, 5_000_000)
      const client = String(b.client ?? '')
      const ops = Array.isArray(b.ops) ? b.ops as Op[] : []
      const failed: Array<{ i: number; error: string }> = []
      let seq = 0   // the feed that has come to it has all of this batch
      ops.forEach((op, i) => { try { applyOp(user, client, op); seq = Math.max(seq, store.seqOf(op.table as Table, op.id)) } catch (e) {
        if (!(e instanceof HttpError)) log(`error op ${op?.op} ${op?.table}: ${frames(e)}`)
        failed.push({ i, error: e instanceof HttpError ? e.message : tr('server.app.server_error') })
      } })
      return json(res, 200, { ok: failed.length === 0, failed, seq })
    }
    if (path === '/api/import' && req.method === 'POST') {
      const b = await readJson(req, 50_000_000)
      const n = importData(user, (b.tables ?? {}) as Record<string, Doc[]>)
      log(`import user=${user.id} docs=${n}`)
      return json(res, 200, { imported: n })
    }
    m = /^\/api\/orgs\/([^/]+)\/files$/.exec(path)
    if (m && req.method === 'POST') {
      member(user, m[1]); hit(`file:${user.id}`, 60)
      return json(res, 200, await receive(req, m[1], user.id, url.searchParams.get('name') ?? ''))
    }
    m = /^\/api\/files\/([0-9a-f]{24})$/.exec(path)
    if (m && req.method === 'GET') {
      const org = files.orgOf(m[1])
      if (!org || !auth.roleIn(org, user.id)) throw new HttpError(404, tr('server.app.there_is_no_such_file'))
      return files.send(req, res, m[1], org)
    }
    m = /^\/api\/connectors\/([^/]+)\/connect$/.exec(path)
    if (m && req.method === 'POST') return json(res, 200, await connect(user, decodeURIComponent(m[1])))
    m = /^\/api\/flows\/([^/]+)\/hooks\/([^/]+)$/.exec(path)
    if (m && req.method === 'POST') {
      member(user, store.orgOf('flows', decodeURIComponent(m[1])))
      try { return json(res, 200, { token: channels.newHook(decodeURIComponent(m[1]), decodeURIComponent(m[2])) }) } catch (e) { throw new HttpError(404, (e as Error).message) }
    }
    // «История» of a scheme: the list, one version to look at, its name, «Вернуть»
    m = /^\/api\/flows\/([^/]+)\/versions(?:\/(\d+)(\/restore)?)?$/.exec(path)
    if (m) {
      const flow = decodeURIComponent(m[1]), id = Number(m[2])
      member(user, store.orgOf('flows', flow))
      if (!m[2] && req.method === 'GET') return json(res, 200, versions.list(flow))
      const v = versions.get(flow, id)
      if (!v) throw new HttpError(404, tr('server.app.this_version_no_longer_exists'))
      if (!m[3] && req.method === 'GET') return json(res, 200, v)
      if (!m[3] && req.method === 'PATCH') { versions.name(flow, id, String((await readJson(req, 10_000)).name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)); return json(res, 200, { ok: true }) }
      if (m[3] && req.method === 'POST') { versions.restore(flow, id, user.id); return json(res, 200, { ok: true }) }
    }
    // «Рантаймы»: this computer, a code for another one, its name and places, and the end of its key
    if (path === '/api/runtimes/latest' && req.method === 'GET') return json(res, 200, await latestVersions())
    if (path === '/api/runtimes/here' && req.method === 'GET') {
      const org = url.searchParams.get('org')
      if (org) member(user, org)
      // a server for people from outside runs nobody's agent itself: nothing of its own machine to look up or show
      if (!opts.maxRuns) return json(res, 200, { engines: [], maxRuns: 0 })
      return json(res, 200, { ...await (org ? runtimes.here(org) : machine()), maxRuns: runner.hereSlots, fits: opts.maxRuns })
    }
    if (path === '/api/runtimes/here' && req.method === 'PATCH') {
      owner(user, url.searchParams.get('org') ?? undefined, tr('server.app.only_an_owner_can_change_2'))
      const slots = Number((await readJson(req, 1000)).slots)
      if (!opts.maxRuns || !Number.isInteger(slots) || slots < 1 || slots > 99) throw new HttpError(400, tr('server.app.tasks_at_once_from_1'))
      runner.setHereSlots(slots); log(`this computer: ${slots} agents at once user=${user.id}`)
      return json(res, 200, { ok: true })
    }
    if (path === '/api/runtimes/here/cpu' && req.method === 'GET') { const load = cpuMeter(); await new Promise(r => setTimeout(r, 500)); return json(res, 200, { cpu: load() }) }
    m = /^\/api\/orgs\/([^/]+)\/runtimes\/lack$/.exec(path)
    if (m && req.method === 'POST') { owner(user, m[1], tr('server.app.only_an_owner_can_add')); return json(res, 200, { missing: runtimes.missing(String((await readJson(req, 1000)).code ?? '')) }) }
    m = /^\/api\/orgs\/([^/]+)\/runtimes$/.exec(path)
    if (m && req.method === 'POST') { owner(user, m[1], tr('server.app.only_an_owner_can_add')); hit(`runtime:${user.id}`, 20); return json(res, 200, runtimes.newCode(m[1])) }
    m = /^\/api\/runtimes\/([\w-]+)$/.exec(path)
    if (m && (req.method === 'PATCH' || req.method === 'DELETE')) {
      owner(user, store.orgOf('runtimes', m[1]), tr('server.app.only_an_owner_can_change_2'))
      if (req.method === 'DELETE') { runtimes.remove(m[1], String((await readJson(req, 1000)).to ?? 'server')); log(`runtime ${m[1]} removed user=${user.id}`) } else runtimes.change(m[1], await readJson(req, 10_000))
      return json(res, 200, { ok: true })
    }
    // what a machine lacks, its engines' updates and sign-ins: names from a closed list, each written down (server/runtimes.ts)
    m = /^\/api\/runtimes\/(here\/[\w-]+|[\w-]+)\/(acts|login)(?:\/(claude-code|codex|antigravity))?$/.exec(path)
    if (m && (req.method === 'POST' || req.method === 'GET' && m[2] === 'acts')) {
      const here = m[1].startsWith('here/')
      const org = here ? m[1].slice(5) : store.orgOf('runtimes', m[1]); owner(user, org, tr('server.app.only_an_owner_can_set'))
      if (req.method === 'GET') return json(res, 200, runtimes.actsOf(m[1]))
      const r = here ? { id: m[1], orgId: org!, name: HERE_NAME() } : runtimes.get(m[1], org!)!, b = await readJson(req, 10_000)
      if (m[2] === 'login' && m[3]) {
        const result = await runtimes.signIn(r, m[3] as EngineId, b, user.id)
        if (here && 'ok' in result && result.ok) runner.pump()
        return json(res, 200, result)
      }
      if (here && runner.usingHere(String(b.act).split(':')[1])) throw new HttpError(409, tr('server.app.an_agent_is_using_the'))
      if (m[2] === 'acts' && !m[3]) { hit(`runtime-act:${user.id}`, 30); if (String(b.act).startsWith('login:')) throw new HttpError(400, tr('server.app.sign_in_is_started_in')); runtimes.act(r, b.act, user.id); return json(res, 200, runtimes.actsOf(r.id)) }
    }
    // the engines' programs on this computer: what each one says of itself, and a terminal window for the sign-in of one
    m = /^\/api\/orgs\/([^/]+)\/programs(?:\/(claude-code|codex|antigravity))?$/.exec(path)
    if (m && req.method === 'POST') {
      owner(user, m[1], tr('server.app.only_an_owner_can_sign'))
      if (!m[2]) return json(res, 200, { programs: await lookAtPrograms(user, m[1], req) })
      hit(`terminal:${user.id}`, 20)
      if (pageLogin() || !opts.maxRuns || !auth.isHost(user.id) || !fromHere(req)) throw new HttpError(403, tr('server.app.a_terminal_opens_only_on'))
      await programs.open(m[2] as EngineId)
      log(`terminal opened for ${m[2]} user=${user.id}`)
      return json(res, 200, { ok: true })
    }
    m = /^\/api\/subscriptions\/([^/]+)\/login$/.exec(path)
    if (m && req.method === 'POST') return json(res, 200, await accountLogin(user, decodeURIComponent(m[1]), await readJson(req, 10_000)))
    // «Запустить» and «Остановить» on a task
    m = /^\/api\/tasks\/([^/]+)\/(start|stop|now|turn|later)$/.exec(path)
    if (m && (req.method === 'POST' || m[2] === 'turn' && req.method === 'GET')) {
      const id = decodeURIComponent(m[1])
      const org = store.orgOf('tasks', id)
      if (!org || !auth.roleIn(org, user.id)) throw new HttpError(404, tr('server.app.there_is_no_such_task'))
      if (req.method === 'GET') return json(res, 200, { wait: runner.waitOf(id) })   // what carrying it up would give
      const b = m[2] === 'turn' || m[2] === 'later' ? await readJson(req, 10_000) : {}, ref = (v: unknown) => typeof v === 'string' ? v : undefined
      const r = m[2] === 'turn' ? runner.turnTask(id, { before: ref(b.before), after: ref(b.after) }) : m[2] === 'later' ? runner.laterTask(id, b.at === null ? null : Number(b.at), { by: user.id, tz: auth.zoneOf(user.id) }) : m[2] === 'start' ? runner.startTask(id) : m[2] === 'now' ? runner.nowTask(id) : runner.stopTask(id)
      log(`task ${m[2]} ${id}${r.ok ? '' : `: ${r.error}`}`)
      return json(res, r.ok ? 200 : 409, r)
    }
    // a task made from a description alone gets its name; finished whether or not the page is still there
    m = /^\/api\/tasks\/([^/]+)\/title$/.exec(path)
    if (m && req.method === 'POST') {
      const id = decodeURIComponent(m[1]), org = store.orgOf('tasks', id)
      if (!org || !auth.roleIn(org, user.id)) throw new HttpError(404, tr('server.app.there_is_no_such_task'))
      return json(res, 200, { title: await assist.nameTask(org, id) })
    }
    // an agent answers a message of the thread: «Повторить» after a failure, or «Спросить» under one that named nobody
    m = /^\/api\/tasks\/([^/]+)\/ask$/.exec(path)
    if (m && req.method === 'POST') {
      const id = decodeURIComponent(m[1]), org = store.orgOf('tasks', id)
      if (!org || !auth.roleIn(org, user.id)) throw new HttpError(404, tr('server.app.there_is_no_such_task'))
      const b = await readJson(req, 10_000) as { comment?: unknown; agent?: unknown }
      const r = runner.askAbout(id, String(b.comment ?? ''), String(b.agent ?? ''))
      return json(res, r.ok ? 200 : 409, r)
    }
    m = /^\/api\/orgs\/([^/]+)\/subscriptions\/status$/.exec(path)
    if (m && req.method === 'GET') { member(user, m[1]); return json(res, 200, await subscriptionStatus(m[1], url.searchParams.get('fresh') === '1')) }
    // the org's helper model: «Улучшить», «Собрать». POST {kind, ...}
    m = /^\/api\/orgs\/([^/]+)\/assist$/.exec(path)
    if (m && req.method === 'POST') {
      member(user, m[1])
      const gone = new AbortController()   // the page went away: the helper's paid call stops
      res.on('close', () => { if (!res.writableFinished) gone.abort() })
      return json(res, 200, await assist.answer(m[1], await readJson(req, 100_000), gone.signal))
    }
    // a manager's chat, the project's or the organization's. POST {text} answers as NDJSON while it is written; the answer
    // itself lives in the record's `pm` and is finished whether or not anyone is still reading
    const chatOf = (kind: string, id: string) => (kind === 'orgs' ? 'org/' : '') + decodeURIComponent(id)
    m = /^\/api\/(projects|orgs)\/([^/]+)\/pm$/.exec(path)
    if (m && req.method === 'POST') {
      const b = await readJson(req, 100_000)
      const say = (o: unknown) => { if (res.destroyed) return; if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' }); res.write(JSON.stringify(o) + '\n') }
      const r = await pm.ask(user, chatOf(m[1], m[2]), b.text, (delta, restart) => say(restart ? { restart } : { delta }), b.files, b.first === true)
      say({ done: true, ...r }); res.end()
      return
    }
    if (m && req.method === 'DELETE') { await pm.clear(user, chatOf(m[1], m[2])); return json(res, 200, { ok: true }) }
    m = /^\/api\/(projects|orgs)\/([^/]+)\/pm\/model$/.exec(path)
    if (m && req.method === 'GET') return json(res, 200, pm.model(user, chatOf(m[1], m[2])))
    if (m && req.method === 'POST') return json(res, 200, pm.setModel(user, chatOf(m[1], m[2]), await readJson(req, 10_000)))
    m = /^\/api\/(projects|orgs)\/([^/]+)\/pm\/watches\/([^/]+)$/.exec(path)
    if (m && req.method === 'DELETE') { pm.unwatch(user, chatOf(m[1], m[2]), decodeURIComponent(m[3])); return json(res, 200, { ok: true }) }
    m = /^\/api\/(projects|orgs)\/([^/]+)\/pm\/(confirm|stop)$/.exec(path)
    if (m && req.method === 'POST') {
      if (m[3] === 'stop') { pm.stop(user, chatOf(m[1], m[2])); return json(res, 200, { ok: true }) }
      const b = await readJson(req, 50_000)   // a key typed under the question may be a long one
      return json(res, 200, await pm.confirm(user, chatOf(m[1], m[2]), String(b.messageId ?? ''), b.yes === true, b.keys))
    }
    m = /^\/api\/orgs\/([^/]+)\/assists$/.exec(path)
    if (m && req.method === 'GET') { member(user, m[1]); return json(res, 200, assist.usage(m[1])) }
    m = /^\/api\/orgs\/([^/]+)\/members$/.exec(path)
    if (m && req.method === 'GET') return json(res, 200, auth.members(m[1], member(user, m[1]) === 'owner'))
    m = /^\/api\/orgs\/([^/]+)\/invites$/.exec(path)
    if (m && req.method === 'POST') {
      owner(user, m[1], tr('server.app.only_an_owner_can_invite'))
      const b = await readJson(req, 10_000)
      auth.invite(m[1], String(b.email ?? ''), b.role === 'owner' ? 'owner' : 'member', user.id)
      tell({ email: String(b.email) })
      return json(res, 200, auth.members(m[1], true))
    }
    m = /^\/api\/orgs\/([^/]+)\/invites\/([^/]+)$/.exec(path)
    if (m && req.method === 'DELETE') {
      owner(user, m[1], tr('server.app.only_an_owner_can_revoke'))
      auth.revokeInvite(m[1], decodeURIComponent(m[2]))
      tell({ email: decodeURIComponent(m[2]) })
      return json(res, 200, auth.members(m[1], true))
    }
    m = /^\/api\/orgs\/([^/]+)\/transfer$/.exec(path)
    if (m && req.method === 'POST') {
      owner(user, m[1], tr('server.app.only_an_owner_can_hand'))
      hit(`confirm:${user.id}`, 10)
      const b = await readJson(req, 10_000)
      if (!google) await auth.confirm(user.id, String(b.password ?? ''))   // a Google account has no password; the page asks for the organization's name
      auth.transfer(m[1], user.id, String(b.userId ?? ''))
      log(`org transfer org=${m[1]} from=${user.id} to=${String(b.userId)}`)
      tellOrg(m[1])
      return json(res, 200, auth.members(m[1]))
    }
    m = /^\/api\/orgs\/([^/]+)\/members\/([^/]+)$/.exec(path)
    if (m && (req.method === 'DELETE' || req.method === 'PATCH')) {
      const target = decodeURIComponent(m[2])
      // an owner changes anyone; anyone may leave on their own (the last owner is still kept by removeMember)
      const leaving = req.method === 'DELETE' && target === user.id && member(user, m[1])
      if (!leaving) owner(user, m[1], tr('server.app.only_an_owner_can_change_3'))
      if (req.method === 'PATCH') {
        const b = await readJson(req, 10_000)
        if (b.role !== 'owner' && b.role !== 'member') throw new HttpError(400, tr('server.app.role_owner_or_member'))
        auth.setRole(m[1], target, b.role)
      } else {
        dropMember(m[1], target)
      }
      tellOrg(m[1])
      return json(res, 200, auth.members(m[1], auth.roleIn(m[1], user.id) === 'owner'))
    }
    throw new HttpError(404, tr('server.app.there_is_no_such_address'))
  }

  function events(req: IncomingMessage, res: ServerResponse, user: User, client: string, session: string) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    res.write(`retry: 2000\n\n`)
    const conn: Conn = { user, client, session, res, orgs: new Set(auth.orgsOf(user.id)) }
    conns.add(conn)
    const beat = setInterval(() => res.write(`: beat\n\n`), 25_000)
    req.on('close', () => { clearInterval(beat); conns.delete(conn) })
  }

  const packed = new Map<string, ReturnType<typeof pack>>()   // the UI's files compressed once each
  async function serveStatic(path: string, res: ServerResponse) {
    let decoded: string
    try { decoded = decodeURIComponent(path) } catch { return json(res, 400, { error: tr('server.app.wrong_address') }) }
    const dir = opts.staticDir
    if (!dir || !existsSync(dir)) return json(res, 404, { error: tr('server.app.there_is_no_such_address') })
    let file = normalize(join(dir, decoded))
    if (file !== normalize(dir) && !file.startsWith(normalize(dir) + sep)) return json(res, 403, { error: tr('shared.app.not_allowed') })
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(dir, 'index.html')
    const ext = extname(file), raw = readFileSync(file), how = PACKED.has(ext) ? packing(res, raw.length) : undefined
    let body = raw
    if (how) {
      const key = `${how} ${file} ${statSync(file).mtimeMs}`
      if (!packed.has(key)) packed.set(key, pack(raw, how, 9))
      body = await packed.get(key)!
    }
    res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
    res.end(body)
  }

  /** At most 20 sign-in attempts a minute from one address, and 10 for one account from anywhere. */
  function hit(key: string, max: number) {
    const now = Date.now()
    if (attempts.size > 10_000) for (const [k, l] of attempts) if (!l.some(t => now - t < 60_000)) attempts.delete(k)
    const list = (attempts.get(key) ?? []).filter(t => now - t < 60_000)
    if (list.length >= max) throw new HttpError(429, tr('server.app.too_many_attempts_wait_a'))
    list.push(now); attempts.set(key, list)
  }
  function limit(req: IncomingMessage, email: string) {
    hit(`ip:${clientAddress(req)}`, 20)
    if (email) hit(`email:${email}`, 10)
  }
  // the proxy is this host: a box on the bridge that writes X-Forwarded-For itself is not believed
  function clientAddress(req: IncomingMessage): string {
    const from = req.socket.remoteAddress ?? '?', proxy = /^(127\.|::1$|::ffff:127\.)/.test(from) || from === req.socket.localAddress
    const fwd = opts.trustProxy && proxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').map(x => x.trim()).filter(Boolean).at(-1) : undefined
    return fwd ?? from
  }

  return {
    server, store, auth, runner, runtimes, secrets, channels, assist, pm, files, voice,
    listen: () => new Promise<void>((r, no) => server.once('error', no).listen(opts.fd === undefined ? { port: opts.port, host: opts.host } : { fd: opts.fd }, () => { server.off('error', no); runner.start(); channels.start(); catalog.start(); usage.start(); pm.start(); r() })),
    // the port closes first: what comes from now on waits for the next server (vite.config.ts) instead of being half done here
    // agents stay at work for the next server, so a call of theirs under way is answered first, 3 s at most (`runs`: they are stopped too)
    close: async (runs = false) => {
      const shut = new Promise(r => server.close(r)), late = setTimeout(() => server.closeAllConnections(), 3000)
      usage.stop(); cloud?.stop(); runtimes.stop(); files.close(); channels.stop(); catalog.stop(); pm.close(); stopAssists(); logins.stopAll()
      await runner.stop(runs)
      for (const c of conns) c.res.end()
      // a connection kept open would bring this server another request: each ends with its answer
      for (const res of answering) { res.shouldKeepAlive = false; res.once('finish', () => res.socket?.end()) }
      await shut; clearTimeout(late); store.close()
    },
  }
}

/**
 * What the page may load and who may show it; files people attach have a stricter one of their own (files.ts).
 * blob: scripts are the dictation's worklet (src/voice.tsx) and the tab icon's clock (src/favicon.ts); styles are inline all over
 * React and the canvas; the fonts are index.html's. Nobody frames the app, so «Разрешить» is never clicked through another page.
 */
const CSP = [`default-src 'self'`, `script-src 'self' blob:`, `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`, `font-src 'self' https://fonts.gstatic.com`,
  `img-src 'self' data:`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`].join('; ')

/** A name from an address, as it was before the address was made of it. */
const unescaped = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }

const brotlied = promisify(brotliCompress), gzipped = promisify(gzip)
const PACKED = new Set(['.html', '.js', '.css', '.svg', '.json'])   // pictures and fonts are compressed already
/** How an answer of this size goes to who asked: compressed as their browser reads it, a short one as it is. Says so in the headers. */
function packing(res: ServerResponse, size: number): 'br' | 'gzip' | undefined {
  res.setHeader('vary', 'accept-encoding')
  if (size < 1024) return
  const reads = String(res.req.headers['accept-encoding'] ?? '').split(',').filter(x => !/;\s*q=0(\.0*)?\s*$/.test(x)).map(x => x.split(';')[0].trim())
  const how = reads.includes('br') ? 'br' : reads.includes('gzip') ? 'gzip' : undefined
  if (how) res.setHeader('content-encoding', how)
  return how
}
const pack = (body: string | Buffer, how: 'br' | 'gzip', quality: number) => how === 'br' ? brotlied(body, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } }) : gzipped(body)

/** An error of a program that has no dictionaries (a connected computer, the sign-in) is said here in the language of who asks. */
const worded = (body: unknown) => { const b = body as { error?: unknown } | undefined; return typeof b?.error === 'string' ? { ...b, error: said(b.error) } : body }
async function json(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(worded(body)), how = packing(res, text.length), out = how ? await pack(text, how, 4) : text
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(out)
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return undefined
}

async function readBody(req: IncomingMessage, max: number): Promise<string>
async function readBody(req: IncomingMessage, max: number, raw: true): Promise<Buffer>
async function readBody(req: IncomingMessage, max: number, raw = false): Promise<string | Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, tr('server.app.the_request_is_too_large')); chunks.push(c) }
  return raw ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8')
}

async function readJson(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const raw = await readBody(req, max)
  if (!raw) return {}
  let body: unknown
  try { body = JSON.parse(raw) } catch { throw new HttpError(400, tr('server.app.wrong_json')) }
  if (typeof body !== 'object' || body === null) throw new HttpError(400, tr('server.app.wrong_json'))
  return body as Record<string, unknown>
}

/** Both URLs and exception messages can contain credentials: only the stack frames go to the log. */
const frames = (e: unknown) => e instanceof Error ? e.stack?.split('\n').filter(line => line.startsWith('    at ')).join('\n') ?? '' : ''

/** Refused here, so that no route has to mind a `%` that decodes to nothing. */
function address(raw = '/'): URL {
  try { const url = new URL(raw, 'http://x'); decodeURIComponent(url.pathname); return url } catch { throw new HttpError(400, tr('server.app.wrong_address')) }
}
