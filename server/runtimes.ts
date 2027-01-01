import { cause, inLang, locale, rec, tr } from './lang.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join, posix, relative } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { hash } from './access.ts'
import { HttpError } from './auth.ts'
import type { Remote } from './outlive.ts'
import { pageLogin } from './accounts.ts'
import type { Limits } from './engines.ts'
import type { Job, JobState } from './runtime-agent.ts'
import { Acts } from './runtime-acts.ts'
import type { Put } from './runtime-own.ts'
import { ACTS, forget, git, heads, lay, machine, pack, RUNTIME_FILES, snapshot, unpack, type Act, type ActNews, type EngineId, type EngineInfo, type GitBy, type Read } from './runtime-lib.ts'
import type { Secrets } from './secrets.ts'
import type { Doc, Store } from './store.ts'

/**
 * The other machines agents work on. A person makes a one-time code, the machine trades it for a
 * key of its own (kept here as a hash, gone with the runtime) and holds a stream open for work: nothing here calls out, and
 * a key opens only the jobs of its own runtime. A job is the run's `live/` folder (server/outlive.ts): the machine fills
 * `out`, `err` and `exit` in it, so the rest of the server reads a run there as it reads one at home.
 */
export interface Runtime extends Doc { orgId: string; name: string; host: string; os: string; engines: EngineInfo[]; slots?: number; paused?: boolean; box?: boolean; cloud?: boolean /* made by server/cloud.ts; no `root` yet: being made */; noGit?: GitBy; admin?: boolean; keys?: boolean /* its program takes secrets */; cpu?: number; online?: boolean; seenAt?: number; limits?: Partial<Record<string, Limits>> /* by engine: what its sign-in there has left, as its runs said */; root: string; url: string; createdAt: number }
/** This computer as a place of work: a runtime like the others where the server runs agents itself, none where it does not (`only`). */
export const HERE = 'server', HERE_NAME = () => tr('shared.runner.this_computer')
/** Why a place takes no work of an engine now. */
export type Lack = 'gone' | 'cloud' | 'paused' | 'offline' | 'nogit' | 'noengine' | 'nologin'
/** Where a run is on the other machine. `here`: the same work folder on this one. */
export interface Place { runtimeId: string; cwd: string; runDir: string; here: string; code?: string /* the checkout in it, on this machine */; own?: boolean /* with the person's own skills and MCP servers there */; home?: string /* its skills there, the same folder for every run of a session */ }
interface Held { dir: string; runtimeId: string; runDir: string; job: Job; code?: string; tree?: string; stopAt?: number }

/** An action asked of a machine. `code` is a sign-in's, held only until the machine answers it; `n` is which one it is, so that a stream opened anew does not enter it twice. */
type Target = Pick<Runtime, 'id' | 'orgId' | 'name'>
interface Doing { id: string; act: Act; state: 'wait' | ActNews['state']; line?: string; page?: ActNews['page']; said?: string; error?: string; code?: string; n?: number; put?: Put }
/** The pages a sign-in may open: a machine that is not itself any more must not show a person another one. */
const PAGES: Record<EngineId, RegExp> = { antigravity: /^https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?[!-~]+$/, 'claude-code': /^https:\/\/(claude\.ai|claude\.com|platform\.claude\.com|console\.anthropic\.com)\/[!-~]+$/, codex: /^https:\/\/auth\.openai\.com\/[!-~]+$/ }
const GITS: GitBy[] = ['apt', 'dnf', 'apk', 'zypper', 'pacman', 'xcode', 'other']
const going = (a: Doing) => a.state === 'wait' || a.state === 'run'
const till = async (f: () => unknown, ms: number) => { for (const end = Date.now() + ms; !f() && Date.now() < end;) await new Promise(r => setTimeout(r, 100)) }

/** How often an open stream looks for something new for its machine. */
const LOOK_MS = 200
/** No word for this long: the machine is not connected. */
const silentMs = () => Number(process.env.SDLC_RUNTIME_SILENT_MS ?? 15_000)
const CODE_MS = 3600_000, MAX_FILE = 100_000_000, MAX_CODE = 2_000_000_000
const str = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/\p{Cc}/gu, ' ').trim().slice(0, max) : ''
const APP = import.meta.dirname
/** A work folder named by a task's number (`Runner.scratch`): it says nothing of whose it is. */
const SCRATCH = /^\d{1,7}(-\d+)?$/
// read once: a release changes the files a moment before this server restarts
const PROGRAM = new Map(RUNTIME_FILES.map(f => [f, readFileSync(join(APP, f), 'utf8')]))
const version = (() => { const h = createHash('sha256'); for (const text of PROGRAM.values()) h.update(text); return h.digest('hex').slice(0, 16) })()

/** Every path of `pairs` in a text becomes the one it has on the other machine. */
export function moved(text: string, pairs: Array<[string, string]>): string {
  for (const [from, to] of pairs) text = text.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])', 'g'), () => to)
  return text
}
export const pairsOf = (runDir: string, p: Place): Array<[string, string]> => [[runDir, p.runDir], [p.here, p.cwd]]

export class Runtimes {
  private local: Acts
  private signed = new Map<string, boolean>()
  private jobs = new Map<string, Held>()
  private seen = new Map<string, number>()
  private streams = new Map<string, ServerResponse>()   // by runtime: the one its work goes down
  /** Set by the server: the runner knows whose task is finished. */
  copyDone: (name: string, orgId: string) => boolean = () => false
  private born = Date.now()
  private timer: NodeJS.Timeout
  private silent = silentMs()
  private store: Store
  private dataDir: string
  private log: (s: string) => void
  private lacks = new Map<string, string[]>()   // by the code's hash: what the script did not find on a machine
  private cpuAt = new Map<string, number>()
  private completedAt = new Map<string, number>()
  private acts = new Map<string, Doing[]>()   // by runtime: what was asked since this server began, the last of each name
  private reads = new Map<string, Read & { runtimeId: string; base?: string; end?: { error?: string } }>()
  private only: boolean   // this server runs nobody's agent itself
  private secrets: Secrets
  constructor(store: Store, secrets: Secrets, dataDir: string, log: (s: string) => void, only = false) {
    this.only = only; this.secrets = secrets
    this.local = new Acts(join(dataDir, 'here'))
    this.store = store; this.dataDir = dataDir; this.log = log
    // a code has no runtime yet and ends by itself; a key has no end
    store.db.exec(`CREATE TABLE IF NOT EXISTS runtime_keys (token TEXT PRIMARY KEY, org_id TEXT NOT NULL, runtime_id TEXT, expires_at INTEGER)`)
    try { store.db.exec(`ALTER TABLE runtime_keys ADD COLUMN cloud_id TEXT`) } catch { /* has it: the runtime a code is for, when that is there already */ }
    // who asked a machine for what and how it ended; it stays when the runtime is gone
    store.db.exec(`CREATE TABLE IF NOT EXISTS runtime_acts (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, runtime_id TEXT NOT NULL, runtime TEXT NOT NULL, act TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL, state TEXT)`)
    const live = join(dataDir, 'live')
    for (const id of existsSync(live) ? readdirSync(live) : []) try { this.jobs.set(id, { ...this.unsealed(JSON.parse(readFileSync(join(live, id, 'job.json'), 'utf8'))), dir: join(live, id) }) } catch { /* a run of this machine */ }
    this.timer = setInterval(() => this.sweep(), Math.min(5000, this.silent)); this.timer.unref()
  }
  stop() { clearInterval(this.timer); this.local.stopAll(); for (const id of this.streams.keys()) this.hang(id) }
  private hang(id: string) { this.streams.get(id)?.destroy(); this.streams.delete(id) }

  // The CLI is installed once for this server. Its Google login and conversations belong to just one organization.
  // Without sign-ins on the page there is no such login: Antigravity works under the computer's own, as a subscription of the organization.
  agyHome(org: string) { return join(this.dataDir, 'agy', hash(org)) }
  hasAgy(org: string) { return this.signed.get(org) }
  async here(org: string) {
    const it = await machine(pageLogin() ? this.agyHome(org) : undefined)
    this.signed.set(org, pageLogin() && !it.noGit && it.engines.some(e => e.engine === 'antigravity' && e.login))
    return it
  }

  get(id: string, orgId: string): Runtime | undefined { return this.store.orgOf('runtimes', id) === orgId ? this.store.get('runtimes', id) as Runtime : undefined }
  /** A place by its id, this computer too: agents and the manager are placed by the same names. */
  at(id: string, orgId: string): Runtime | undefined { return id !== HERE ? this.get(id, orgId) : this.only ? undefined : { id: HERE, orgId, name: HERE_NAME(), host: '', os: '', engines: [], root: this.dataDir, url: '', createdAt: 0 } }
  /** Every place of an organization, the one its agents go to by themselves first: the default, this computer, the cloud, the others. */
  places(orgId: string): Runtime[] {
    const def = this.store.get('orgs', orgId)?.runtime, rank = (r: Runtime) => r.id === def ? 0 : r.id === HERE ? 1 : r.cloud ? 2 : 3
    return [this.at(HERE, orgId) ?? [], this.store.list('runtimes', [orgId]) as Runtime[]].flat().sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt)
  }
  /** Why this place takes no work of the engine now, the same for an agent and the manager; nothing: it does. `git`: the work is on code. */
  lackOf(r: Runtime | undefined, engine: string, git = true): Lack | undefined {
    if (!r) return 'gone'
    if (r.id === HERE) return undefined
    if (r.cloud && !r.root) return 'cloud'
    if (r.paused) return 'paused'
    if (!this.online(r.id)) return 'offline'
    if (git && r.noGit) return 'nogit'
    const its = r.engines?.find(e => e.engine === engine)
    if (!its) return r.cloud ? 'cloud' : 'noengine'   // in the cloud it is on its way (`complete`)
    return its.login || r.cloud ? undefined : 'nologin'
  }
  /** An agent nobody placed by hand goes only where its engine is and is signed in (`lackOf` in src/runtime.tsx says the same to a person). */
  fits(id: string, agent: Doc): boolean { const r = this.get(id, String(agent.orgId)); if (r?.cloud) return true; return !!r && !r.noGit && r.engines.some(e => e.engine === (agent.engine ?? 'claude-code') && e.login) }
  whereOf(agent: Doc): string {
    if (agent.environment) return String(agent.environment)
    const def = String(this.store.get('orgs', String(agent.orgId))?.runtime ?? '')
    return this.fits(def, agent) ? def : HERE
  }
  /** Its agents work under the organization's subscriptions: this computer, and the organization's own cloud. */
  onSubs(where: string, orgId: string): boolean { return where === HERE || !!this.get(where, orgId)?.cloud }
  /** After a start of the server a machine has the usual time to be heard again before it counts as gone. */
  online(id: string) { return Date.now() - (this.seen.get(id) ?? (this.store.get('runtimes', id)?.online ? this.born : 0)) < this.silent }
  private sweep() { for (const r of this.store.all('runtimes') as Runtime[]) if (r.online && !this.online(r.id)) { this.store.patch('runtimes', r.id, { online: false, seenAt: this.seen.get(r.id) ?? r.seenAt }, 'server'); this.log(`${r.id} offline`); this.hang(r.id); for (const a of this.acts.get(r.id) ?? []) this.end(a, 'fail', tr('server.runtimes.the_connection_was_lost')) } }

  // --- a person ---

  /** The language of who made the code: a terminal has none of its own. */
  private readonly speaks = new Map<string, string>()
  newCode(orgId: string, cloud?: string): { code: string; expiresAt: number } {
    const code = randomBytes(18).toString('base64url'), expiresAt = Date.now() + CODE_MS
    this.store.db.prepare('DELETE FROM runtime_keys WHERE expires_at < ?').run(Date.now())
    this.store.db.prepare('INSERT INTO runtime_keys (token, org_id, expires_at, cloud_id) VALUES (?, ?, ?, ?)').run(hash(code), orgId, expiresAt, cloud ?? null)
    this.speaks.set(hash(code), locale())
    return { code, expiresAt }
  }
  change(id: string, b: Record<string, unknown>) {
    const name = str(b.name, 60), slots = Number(b.slots)
    this.store.patch('runtimes', id, { ...(name ? { name } : {}), ...(Number.isInteger(slots) && slots > 0 && slots < 100 ? { slots } : {}), ...(typeof b.paused === 'boolean' ? { paused: b.paused } : {}) }, 'server')
    const orgId = this.store.orgOf('runtimes', id)!
    if (typeof b.default === 'boolean' && (b.default || this.store.get('orgs', orgId)?.runtime === id)) this.store.patch('orgs', orgId, { runtime: b.default ? id : undefined }, 'server')
  }
  /** What the machine where this code was tried lacks, told by the script there. */
  missing(code: string): string[] { return this.lacks.get(hash(code)) ?? [] }
  lack(b: Record<string, unknown>) {
    const key = hash(String(b.code ?? ''))
    const row = this.store.db.prepare('SELECT org_id FROM runtime_keys WHERE token = ? AND runtime_id IS NULL AND expires_at > ?').get(key, Date.now()) as { org_id: string } | undefined
    if (!row) throw new HttpError(403, tr('server.runtimes.the_code_does_not_work'))
    const what = ['node', 'node-coming'].filter(x => str(b.what, 40).split(' ').includes(x))
    this.lacks.set(key, what)
    this.log(`install org=${row.org_id}: ${what.join(' ') || 'node ready'}`)   // with «joined» after it, where the time of a setup goes
    return { ok: true }
  }

  /** One of ACTS for a machine, asked by an owner (server/app.ts). The same one under way is not asked twice. */
  act(r: Target, act: unknown, user: string, put?: Put): Doing {
    if (!put && !(ACTS as readonly unknown[]).includes(act)) throw new HttpError(400, tr('server.runtimes.there_is_no_such_action'))
    const a = { id: randomUUID(), act: act as Act, state: 'wait' as const, ...(put ? { put } : {}) }, list = this.acts.get(r.id) ?? [], same = list.find(x => x.act === act && going(x))
    if (same) return same
    const here = r.id.startsWith('here/')
    if (a.act.startsWith('login:') && !pageLogin()) throw new HttpError(400, tr('server.app.sign_in_in_a_terminal'))
    if (here && (act === 'install:git' || act === 'login:codex' || act === 'login:claude-code')) throw new HttpError(400, tr('server.runtimes.there_is_no_such_action_2'))
    if (!here && !this.online(r.id)) throw new HttpError(409, tr('server.runtimes.is_offline', { rName: r.name }))
    const [what, engine] = a.act.split(':')
    if (what === 'update' && [...this.jobs.values()].some(h => h.runtimeId === r.id && h.job.engine === engine)) throw new HttpError(409, tr('server.runtimes.agents_are_working_there_update'))
    this.acts.set(r.id, [...list.filter(x => x.act !== act), a])
    this.store.db.prepare('INSERT INTO runtime_acts (id, org_id, runtime_id, runtime, act, user, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.id, r.orgId, r.id, r.name, a.act, user, Date.now())
    this.log(`${r.id} act ${a.act} user=${user}`)
    if (here) {
      const update = (n: ActNews) => { if (going(a)) Object.assign(a, n) }
      void this.local.run(a.id, a.act, update, this.agyHome(r.orgId)).then(async result => {
        if (result.state === 'ok' && engine === 'antigravity') await this.here(r.orgId)
        this.end(a, result.state === 'ok' ? 'ok' : 'fail', result.error)
      }).catch(() => this.end(a, 'fail', tr('server.runtimes.could_not_carry_out_the')))
    }
    return a
  }
  /** A new skill or MCP server among the person's own there, for one engine; back when it is there. */
  async put(r: Runtime, engine: EngineId, what: Put, user: string) {
    const its = r.engines.find(e => e.engine === engine)
    if (!its || engine === 'antigravity') throw new HttpError(400, tr('server.runtimes.has_no_such_engine', { rName: r.name }))
    if (!its.skills) throw new HttpError(409, tr('server.runtimes.the_program_on_is_old', { rName: r.name }))
    if ((what.kind === 'skill' ? its.skills : its.mcp ?? []).includes(what.name)) throw new HttpError(409, tr('server.runtimes.is_already_on', { whatName: what.name, rName: r.name }))
    const a = this.act(r, `put:${engine}:${what.name}`, user, what)
    await till(() => !going(a), 30_000)
    if (going(a)) this.end(a, 'fail', tr('server.runtimes.did_not_answer', { rName: r.name }))
    this.acts.set(r.id, (this.acts.get(r.id) ?? []).filter(x => x !== a))   // the log keeps it
    if (a.state !== 'ok') throw new HttpError(502, a.error ?? tr('server.runtimes.could_not_install'))
  }
  private end(a: Doing, state: 'ok' | 'fail', error?: string, kept: string = state) {
    if (!going(a)) return
    this.local.stop(a.id)
    Object.assign(a, { state, error, put: undefined, code: undefined, page: undefined, line: undefined })
    this.store.db.prepare('UPDATE runtime_acts SET state = ? WHERE id = ?').run(kept, a.id)
  }
  /** What is under way there, and who asked for what. */
  actsOf(id: string) {
    const log = this.store.db.prepare('SELECT id, act, user, at, state FROM runtime_acts WHERE runtime_id = ? ORDER BY at DESC, rowid DESC LIMIT 100').all(id)
    return { acts: (this.acts.get(id) ?? []).map(({ act, state, line, error }) => ({ act, state, line, error })), log }
  }
  /** The window's talk of a sign-in, the same as a subscription's (accountLogin in server/app.ts), only the engine is there. */
  async signIn(r: Target, engine: EngineId, b: Record<string, unknown>, user: string): Promise<object> {
    const act: Act = `login:${engine}`
    let a = (this.acts.get(r.id) ?? []).find(x => x.act === act && going(x))
    const over = () => !going(a!), answer = () => a!.state === 'ok' ? { ok: true } : { ok: false, again: true, error: a!.error ?? tr('shared.runtimes.sign_in_failed') }
    if (b.cancel === true || b.again === true) { if (a) this.end(a, 'fail', tr('server.runtimes.sign_in_cancelled'), 'stop'); a = undefined; if (b.cancel === true) return { ok: true } }
    if (typeof b.code === 'string' && b.code.trim() || b.wait === true) {
      // the one that has just ended answers too: it may have done so between two questions
      a ??= (this.acts.get(r.id) ?? []).find(x => x.act === act)
      if (!a) return { ok: false, again: true, error: 'Sign-in has expired: start again' }
      if (b.wait === true) { await till(over, 25_000); return over() ? answer() : { ok: false, open: true } }
      if (over()) return answer()
      a.said = undefined; a.code = String(b.code).trim().slice(0, 2000); a.n = (a.n ?? 0) + 1
      if (r.id.startsWith('here/')) void this.local.code(a.id, a.code, n => { a!.said = n.said })
      await till(() => over() || a!.said, 75_000)
      a.code = undefined
      return over() ? answer() : { ok: false, error: a.said ?? tr('server.runtimes.the_runtime_did_not_answer') }
    }
    a = this.act(r, act, user)
    await till(() => over() || a!.page, 40_000)
    if (a.page) return a.page
    const error = a.error ?? tr('server.runtimes.the_runtime_did_not_show')
    this.end(a, 'fail', error); throw new HttpError(502, error)
  }
  /** The key ends at once; what the machine was doing is owed again (server/runner.ts). Its agents go to `to`: another runtime, or this computer, as do those who cannot work there. */
  remove(id: string, to = 'server') {
    const orgId = this.store.orgOf('runtimes', id)!, next = to !== id && this.get(to, orgId) ? to : 'server'
    for (const a of this.store.list('agents', [orgId])) if (a.environment === id) this.store.patch('agents', a.id, { environment: this.fits(next, a) ? next : 'server' }, 'server')
    if (this.store.get('orgs', orgId)?.runtime === id) this.store.patch('orgs', orgId, { runtime: next === 'server' ? undefined : next }, 'server')
    this.store.db.prepare('DELETE FROM runtime_keys WHERE runtime_id = ?').run(id)
    for (const [job, h] of this.jobs) if (h.runtimeId === id) this.jobs.delete(job)
    this.store.delete('runtimes', id, 'server'); this.acts.delete(id); this.hang(id)
    // after the runtime is gone, so that a run there is owed by itself and not twice
    for (const t of this.store.list('tasks', [orgId])) if (t.runtime === id) this.store.patch('tasks', t.id, { runtime: undefined }, 'server')
  }

  // --- the runner ---

  /** This work is no longer wanted from a machine that is away: it hears so and stops when it is back. */
  drop(id: string) { const h = this.jobs.get(id); this.jobs.delete(id); if (h) rmSync(join(h.dir, 'job.json'), { force: true }) }

  /**
   * A repository this server cannot or may not read, read by the machine that works on it, with that machine's own git and
   * sign-in: the server opens no connection. No `base`: only whether it can; else its main comes into that clone here.
   */
  async readRepo(runtimeId: string, url: string, base?: string): Promise<void> {
    const id = randomUUID(), name = String(this.store.get('runtimes', runtimeId)?.name ?? tr('server.runtimes.computer')), fresh = !!base && !existsSync(join(base, '.git'))
    try {
      if (base && fresh) { mkdirSync(base, { recursive: true }); await git(base, ['init', '--quiet']); await git(base, ['remote', 'add', 'origin', url]) }
      const w: Read & { runtimeId: string; base?: string; end?: { error?: string } } = { id, runtimeId, url, base, ...(base ? { repo: await this.repoId(base), have: await heads(base) } : {}) }
      this.reads.set(id, w)
      await till(() => w.end || !this.store.get('runtimes', runtimeId), base ? 15 * 60_000 : 60_000)
      if (!w.end) throw new Error(tr('server.runtimes.does_not_answer_turn_this', { name }))
      if (w.end.error) { this.log(`${runtimeId} cannot read ${url}: ${w.end.error}`); throw new Error(tr('server.runtimes.cannot_read_it_give_this', { name })) }
    } catch (e) {
      if (base && fresh) rmSync(base, { recursive: true, force: true })
      throw e
    } finally { this.reads.delete(id) }
  }
  /** What the machine calls its copy of a repository here. */
  private async repoId(dir: string) { return createHash('sha256').update(await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).digest('hex').slice(0, 16) }
  /** A job as it was kept: its environment holds the agent's secrets. One from an older server has it open. */
  private unsealed({ sealed, ...held }: Omit<Held, 'dir'> & { sealed?: string }): Omit<Held, 'dir'> {
    return sealed ? { ...held, job: { ...held.job, env: JSON.parse(this.secrets.open(sealed)) } } : held
  }
  /** Why no secret goes to this machine, if none does: they need https, or a way that does not leave this computer (loopback, the bridge of a cloud's container). */
  keyless(r: Runtime): 'old' | 'open' | undefined {
    const at = new URL(r.url)
    if (!r.cloud && at.protocol !== 'https:' && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(at.hostname)) return 'open'
    return r.keys ? undefined : 'old'
  }

  /** `skills`: the name of the session's folder of skills. */
  place(r: Runtime, runId: string, here: string, folder: string, code?: string, skills?: string): Place {
    return { runtimeId: r.id, here, code, cwd: posix.join(r.root, 'work', folder), runDir: posix.join(r.root, 'runs', runId), ...(skills ? { home: posix.join(r.root, 'runs', skills) } : {}) }
  }
  /** A run's `live/` folder filled by the other machine; `engine` is what to start there. */
  remote(id: string, dir: string, runDir: string, p: Place, engine: Job['engine'], clocks: { timeoutMs?: number; idleMs: number }): Remote {
    return {
      alive: () => { const h = this.jobs.get(id); return !!h && !(h.stopAt && Date.now() - h.stopAt > 10_000 && !this.online(h.runtimeId)) },   // a machine that is away cannot say it has stopped
      stop: () => { const h = this.jobs.get(id); if (h) h.stopAt ??= Date.now() },
      start: ({ cmd, env, input }) => {
        const pairs = pairsOf(runDir, p), to = (s: string) => moved(s, pairs)
        const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [relative(runDir, join(d, e.name))])
        const files = walk(runDir)
        const job: Job = { id, engine, args: cmd.slice(1).map(to), env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, to(v)])), cwd: p.cwd, runDir: p.runDir, ...clocks, ...(p.own ? { own: true } : {}), ...(p.home ? { home: p.home } : {}), files, runnable: files.filter(f => statSync(join(runDir, f)).mode & 0o100), input: input !== undefined }
        const held = { runtimeId: p.runtimeId, runDir, job, code: p.code }
        writeFileSync(join(dir, 'job.json'), JSON.stringify({ ...held, job: { ...job, env: {} }, sealed: this.secrets.seal(JSON.stringify(job.env)) }), { mode: 0o600 })
        this.jobs.set(id, { ...held, dir })
      },
    }
  }

  // --- the machine ---

  /** The script of the one command, and the program it downloads: no secret in either. */
  file(path: string, at = ''): string | undefined {
    if (path === 'install') return install()
    const r = /^r\/([\w-]{24})(\/box)?$/.exec(path)   // the short command: the address and the code are in the script
    if (r) return inLang(this.speaks.get(hash(r[1])) ?? locale(), () => r[2] ? box().replaceAll('@URL@', at).replaceAll('@CODE@', r[1]) : `set -- '${at}' '${r[1]}'\n${install()}`)
    const f = /^app\/([\w-]+\.m?[jt]s)$/.exec(path)?.[1]
    return f && PROGRAM.get(f)
  }

  private about(b: Record<string, unknown>) {
    const names = (v: unknown) => [...new Set((Array.isArray(v) ? v.slice(0, 300) : []).map(x => str(x, 80)).filter(Boolean))]
    const root = str(b.root, 500), url = str(b.url, 300).replace(/\/$/, '')
    if (!/^\/[^\0]*[^/]$/.test(root) || posix.normalize(root) !== root || !/^https?:\/\/[^\s/]+$/.test(url)) throw new HttpError(400, tr('server.runtimes.wrong_description_of_the_computer'))
    const engines = (Array.isArray(b.engines) ? b.engines : []).flatMap((e): EngineInfo[] => e?.engine === 'claude-code' || e?.engine === 'codex' || e?.engine === 'antigravity' ? [{ engine: e.engine, version: str(e.version, 40), login: e.login === true, ...(str(e.plan, 20) ? { plan: str(e.plan, 20) } : {}), ...(Array.isArray(e.skills) ? { skills: names(e.skills), mcp: names(e.mcp) } : {}) }] : [])
    const host = str(b.host, 80), box = b.box === true || undefined
    // a container's name goes into a command a person is shown (src/RuntimeSetup.tsx): only what Docker itself takes for a name
    return { host: !box ? host || tr('server.runtimes.computer') : /^[a-zA-Z0-9][\w.-]*$/.test(host) ? host : '', os: str(b.os, 80), engines: engines.filter((e, i) => engines.findIndex(x => x.engine === e.engine) === i), box, noGit: GITS.find(x => x === b.noGit), admin: b.admin === true || undefined, keys: b.keys === true || undefined, root, url }
  }
  join(b: Record<string, unknown>) { return inLang(this.speaks.get(hash(String(b.code ?? ''))) ?? locale(), () => this.joined(b)) }
  private joined(b: Record<string, unknown>) {
    const row = this.store.db.prepare('SELECT org_id, cloud_id FROM runtime_keys WHERE token = ? AND runtime_id IS NULL AND expires_at > ?').get(hash(String(b.code ?? '')), Date.now()) as { org_id: string; cloud_id: string | null } | undefined, cloud = row?.cloud_id ? this.get(row.cloud_id, row.org_id) : undefined
    if (!row || !this.store.get('orgs', row.org_id) || row.cloud_id && !cloud) throw new HttpError(403, tr('server.runtimes.the_code_does_not_work_2'))
    const about = this.about(b), id = cloud?.id ?? randomUUID().slice(0, 8), key = `rt_${randomBytes(32).toString('base64url')}`
    const taken = new Set(this.store.list('runtimes', [row.org_id]).map(r => r.name))
    const own = about.box ? tr('server.runtimes.container') : about.host
    let name = cloud?.name ?? own
    if (!cloud) for (let n = 2; taken.has(name); n++) name = `${own} ${n}`
    this.store.tx(() => {
      this.store.db.prepare('DELETE FROM runtime_keys WHERE token = ?').run(hash(String(b.code)))
      this.store.db.prepare('INSERT INTO runtime_keys (token, org_id, runtime_id) VALUES (?, ?, ?)').run(hash(key), row.org_id, id)
      this.store.put('runtimes', { ...cloud, id, orgId: row.org_id, name, ...about, online: false, createdAt: Date.now() }, row.org_id, 'server')
      // with nowhere else to work the first one is the default, or its agents wait beside it
      if (this.only && !this.store.get('orgs', row.org_id)!.runtime) this.store.patch('orgs', row.org_id, { runtime: id }, 'server')
    })
    this.log(`${id} joined org=${row.org_id}`)
    const engines = about.engines.map(e => tr('server.runtimes.sh_engine', { engine: e.engine, version: e.version, login: e.login })).join(', ')
    return { id, key, name, told: tr('server.runtimes.sh_joined', { name, engines: engines || tr('server.runtimes.sh_no_engines') }) }
  }
  private byKey(req: IncomingMessage): Runtime {
    const key = /^Bearer (rt_[\w-]{43})$/.exec(String(req.headers.authorization ?? ''))?.[1]
    const row = key && this.store.db.prepare('SELECT runtime_id FROM runtime_keys WHERE token = ? AND runtime_id IS NOT NULL').get(hash(key)) as { runtime_id: string } | undefined
    const r = row && this.store.get('runtimes', row.runtime_id) as Runtime | undefined
    if (!r) throw new HttpError(401, tr('server.runtimes.the_runtimes_key_is_revoked'))
    return r
  }
  /** Our cloud has every engine, also one made before an engine was in its image. What did not install is tried again in 10 minutes. */
  private complete(r: Runtime) {
    for (const engine of ['claude-code', 'codex', 'antigravity'] as const) {
      const act: Act = `install:${engine}`, key = `${r.id} ${act}`
      if (r.engines.some(e => e.engine === engine) || Date.now() - (this.completedAt.get(key) ?? 0) < 10 * 60_000) continue
      this.completedAt.set(key, Date.now()); this.act(r, act, 'server')
    }
  }
  private heard(r: Runtime) {
    this.seen.set(r.id, Date.now())
    if (!r.online) { this.store.patch('runtimes', r.id, { online: true, seenAt: Date.now() }, 'server'); this.log(`${r.id} online`) }
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string, url: URL, readJson: (max: number) => Promise<Record<string, unknown>>): Promise<object | undefined> {
    const r = this.byKey(req)
    if (path === 'hello') {
      const about: Partial<Runtime> = this.about(await readJson(300_000))
      // signed in anew, perhaps to another account: what the old one had left says nothing
      const as = (l?: EngineInfo[]) => (e: string) => { const x = l?.find(i => i.engine === e); return `${x?.login} ${x?.plan}` }
      if (r.limits) about.limits = Object.fromEntries(Object.entries(r.limits).filter(([e]) => as(about.engines)(e) === as(r.engines)(e)))
      if (Object.entries(about).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(r[k]))) this.store.patch('runtimes', r.id, about, 'server')
      this.heard(r)
      if (r.cloud) this.complete({ ...r, ...about })
      return { id: r.id }
    }
    if (path === 'copies') {   // the machine's working copies: which of them are of finished tasks
      const names = (await readJson(100_000)).names
      return { done: (Array.isArray(names) ? names : []).map(String).filter(n => !SCRATCH.test(n) && this.copyDone(n, String(r.orgId))) }
    }
    if (path === 'beat') {
      this.heard(r)
      const b = await readJson(1000), cpu = Number(b.cpu)
      // a number for the eye: written when it has changed enough, so that a quiet machine writes nothing
      if (cpu >= 0 && cpu <= 100 && Math.abs(cpu - (r.cpu ?? -100)) >= 5 && Date.now() - (this.cpuAt.get(r.id) ?? 0) > 10_000) { this.cpuAt.set(r.id, Date.now()); this.store.patch('runtimes', r.id, { cpu: Math.round(cpu) }, 'server') }
      const stream = this.streams.get(r.id)
      stream?.write(':\n\n')   // the machine hears that its stream is whole
      if (stream || b.stream) return { version }
      // a program from before the stream asks here every second, until it has no work and takes the new one
      const all = this.owed(r.id)
      for (const a of this.acts.get(r.id) ?? []) a.code = undefined
      return all
    }
    if (path === 'stream') { this.stream(r, res); return undefined }
    if (path === 'act') {
      const b = await readJson(10_000), a = this.acts.get(r.id)?.find(x => x.id === b.id), error = str(b.error, 300) || undefined
      if (!a || !going(a)) {   // the window has let it go; how it ended is still written down
        if (b.state === 'ok') this.store.db.prepare(`UPDATE runtime_acts SET state = 'ok' WHERE id = ? AND runtime_id = ?`).run(String(b.id), r.id)
        return { ok: true }
      }
      if (b.state === 'ok' || b.state === 'fail') {
        if (b.state === 'ok' && a.act.startsWith('login:') && r.limits) this.store.patch('runtimes', r.id, { limits: { ...r.limits, [a.act.slice('login:'.length)]: undefined } }, 'server')   // another account may be in
        this.end(a, b.state, error); return { ok: true }
      }
      const engine = a.act.slice('login:'.length) as EngineId, page = a.act.startsWith('login:') && b.page ? b.page as { url?: unknown; code?: unknown } : undefined
      a.state = 'run'
      if (page) {
        const url = String(page.url ?? '').slice(0, 2000), code = page.code === undefined ? undefined : String(page.code)
        if (!PAGES[engine].test(url) || code !== undefined && !/^[A-Z0-9]{4}-[A-Z0-9]{4,6}$/.test(code)) { this.end(a, 'fail', tr('server.runtimes.the_runtime_sent_a_foreign')); this.log(`${r.id} act ${a.act}: a page of another site`) } else a.page = { url, code }
      } else if (b.said) a.said = str(b.said, 300); else a.line = str(b.line, 200) || a.line
      return { ok: true }
    }
    const w = this.reads.get(/^reads\/([0-9a-f-]{36})$/.exec(path)?.[1] ?? '')
    if (w && w.runtimeId === r.id && !w.end) {
      if (req.method !== 'PUT') { const error = str((await readJson(20_000)).error, 500); w.end = error || w.base ? { error: error || 'no code came' } : {}; return { ok: true } }
      if (!w.base) throw new HttpError(400, tr('server.runtimes.nobody_asked_for_the_code'))
      const bundle = join(w.base, '.git', `${w.id}.bundle`), main = `refs/remotes/origin/${url.searchParams.get('branch') ?? ''}`
      try {
        await receive(req, bundle, MAX_CODE)
        await git(w.base, ['update-ref', main, (await unpack(w.base, w.id, bundle)).head]); await git(w.base, ['symbolic-ref', 'refs/remotes/origin/HEAD', main])
        w.end = {}
      } finally { rmSync(bundle, { force: true }); await forget(w.base, w.id) }
      return { ok: true }
    }
    const m = /^jobs\/([0-9a-f-]{36})(?:\/([a-z]+)(?:\/(\d+))?)?$/.exec(path), h = m && this.jobs.get(m[1])
    if (!m || !h || h.runtimeId !== r.id || existsSync(join(h.dir, 'exit'))) throw new HttpError(404, tr('server.runtimes.there_is_no_such_work'))
    const [, id, what, n] = m, put = req.method === 'PUT', file = (f: string) => join(h.dir, f)
    if (!what) return { ...h.job, code: h.code && await this.codeOf(h.code) }
    if (what === 'in' && n) return send(res, file(`in.${n}`))
    if (what === 'file') { const p = url.searchParams.get('path') ?? ''; if (!h.job.files.includes(p) && !this.laidSince(h).includes(p)) throw new HttpError(404, tr('server.app.there_is_no_such_file')); return send(res, join(h.runDir, p)) }
    if (what === 'code' && h.code) {
      const bundle = file('code.bundle'), have = (await readJson(20_000)).have
      h.tree = (await pack(h.code, id, bundle, Array.isArray(have) ? have.map(String).slice(0, 60) : [])).tree
      writeFileSync(file('tree'), h.tree)
      return send(res, bundle)
    }
    if ((what === 'out' || what === 'events') && put) {
      const size = () => { try { return statSync(file(what)).size } catch { return 0 } }, chunks: Buffer[] = []
      let got = 0
      for await (const c of req) { got += c.length; if (got > 4_000_000) throw new HttpError(413, tr('server.app.the_request_is_too_large')); chunks.push(c) }
      if (Number(url.searchParams.get('at')) === size()) appendFileSync(file(what), Buffer.concat(chunks), { mode: 0o600 })   // a piece that came twice is not written twice
      res.writeHead(200, { 'content-type': 'text/plain' }); res.end(String(size()))
      return undefined
    }
    if (what === 'sent' && put) {
      const p = posix.normalize(url.searchParams.get('path') ?? ''), to = join(h.runDir, 'back', p)
      if (![h.job.cwd, h.job.runDir].some(d => p.startsWith(`${d}/`))) throw new HttpError(403, tr('server.runtimes.the_file_is_not_from'))
      mkdirSync(dirname(to), { recursive: true })
      await receive(req, to, MAX_FILE)
      return { ok: true }
    }
    if (what === 'back' && put && h.code) {
      const bundle = file('back.bundle')
      await receive(req, bundle, MAX_CODE)
      if (!existsSync(file('laid'))) {
        await this.takeBack(id, h, bundle).catch(e => {
          const kept = join(this.dataDir, 'kept'); mkdirSync(kept, { recursive: true, mode: 0o700 }); renameSync(bundle, join(kept, `${id}.bundle`))
          this.trouble(h, rec('events.runtimes.the_changes_from_did_not', { rName: r.name, eMessage: cause((e as Error).message), kept: join(kept, `${id}.bundle`) }))
        })
        writeFileSync(file('laid'), '')
      }
      return { ok: true }
    }
    if (what === 'heard') {
      const text = String((await readJson(500_000)).text ?? ''), news = join(h.runDir, 'news')
      writeFileSync(join(h.runDir, 'news.read'), text, { mode: 0o600 })
      if (existsSync(news) && readFileSync(news, 'utf8') === text) rmSync(news)
      return { ok: true }
    }
    if (what === 'trouble') { this.trouble(h, rec('events.runtimes.the_changes_stayed_on_in', { rName: r.name, cwd: h.job.cwd, text: str((await readJson(20_000)).text, 500) })); return { ok: true } }
    if (what === 'exit') {
      const b = await readJson(200_000), at = Number(b.at)
      writeFileSync(file('err'), String(b.err ?? '').slice(-4000), { mode: 0o600 })
      if (b.stopped === 'total' || b.stopped === 'idle') writeFileSync(file('stopped'), b.stopped)
      writeFileSync(file('exit.new'), Number.isInteger(b.code) ? String(b.code) : '')
      if (at > 0 && at < Date.now()) utimesSync(file('exit.new'), at / 1000, at / 1000)
      renameSync(file('exit.new'), file('exit'))
      return { ok: true }
    }
    throw new HttpError(404, tr('server.app.there_is_no_such_address'))
  }
  /** All that a machine has to do now. */
  private owed(id: string) {
    for (const [job, h] of this.jobs) if (!existsSync(join(h.dir, 'job.json'))) this.jobs.delete(job)   // its run is written down
    return { version, jobs: [...this.jobs].filter(([, h]) => h.runtimeId === id && !existsSync(join(h.dir, 'exit'))).map(([job, h]) => this.state(job, h)),
      reads: [...this.reads.values()].filter(w => w.runtimeId === id && !w.end).map(({ id, url, repo, have }) => ({ id, url, repo, have })),
      acts: (this.acts.get(id) ?? []).filter(going).map(({ id, act, code, n, put }) => ({ id, act, ...(code ? { code, n } : {}), ...(put ? { put } : {}) })) }
  }
  /** Server-sent events: the whole of what is owed at once, and again when it changes. A lost event needs no repeat: a new stream begins with everything. */
  private stream(r: Runtime, res: ServerResponse) {
    this.hang(r.id); this.heard(r)
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    this.streams.set(r.id, res)
    let told = ''
    const look = () => {
      try {
        // how much of the output has come is not news to the one who sends it
        const all = this.owed(r.id), now = JSON.stringify(all, (k, v) => k === 'out' || k === 'events' ? undefined : v)
        if (now !== told) { told = now; res.write(`data: ${JSON.stringify(all)}\n\n`) }
      } catch (e) { this.log(`${r.id} stream: ${(e as Error).message}`); res.destroy() }
    }
    const timer = setInterval(look, LOOK_MS)
    res.on('close', () => { clearInterval(timer); if (this.streams.get(r.id) === res) this.streams.delete(r.id) })
    look()
  }
  private trouble(h: Held, text: string) { writeFileSync(join(h.dir, 'trouble'), text); this.log(`job ${h.job.id}: ${text}`) }

  /** The task's files that came after the start: a message to the agent at work names them. */
  private laidSince(h: Held): string[] {
    const dir = join(h.runDir, 'files')
    return existsSync(dir) ? readdirSync(dir).filter(f => !f.endsWith('.part')).map(f => join('files', f)).filter(f => !h.job.files.includes(f)) : []
  }
  private state(id: string, h: Held): JobState {
    let inputs = 0
    while (existsSync(join(h.dir, `in.${inputs + 1}`))) inputs++
    const size = (f: string) => { try { return statSync(f).size } catch { return 0 } }, news = join(h.runDir, 'news')
    const files = this.laidSince(h)   // after the messages were counted: a message never goes ahead of its files
    return { id, out: size(join(h.dir, 'out')), events: size(join(h.dir, 'events')), inputs, stop: !!h.stopAt, ...(files.length ? { files } : {}), ...(h.job.engine === 'codex' && existsSync(news) ? { news: readFileSync(news, 'utf8') } : {}) }
  }

  /** What the machine needs to have the same checkout: its folder there, the branch, and origin without a login in it. */
  private async codeOf(dir: string): Promise<Job['code']> {
    const h = [...this.jobs.values()].find(x => x.code === dir)!, p = h.job
    const origin = await git(dir, ['remote', 'get-url', 'origin']).catch(() => '')
    const clean = /^(https?|ssh):\/\//.test(origin) ? (() => { try { const u = new URL(origin); u.password = ''; if (u.protocol !== 'ssh:') u.username = ''; return u.href } catch { return undefined } })() : /^[\w.-]+@[\w.-]+:/.test(origin) ? origin : undefined
    const sub = this.sub(h)
    return { dir: sub ? posix.join(p.cwd, sub) : p.cwd, repo: await this.repoId(dir), branch: await git(dir, ['branch', '--show-current']) || `sdlc/${p.id}`, origin: clean }
  }
  /** The checkout is the work folder itself, or a folder in it that its agent made. */
  private sub(h: Held) { const k = JSON.parse(readFileSync(join(h.dir, 'run.json'), 'utf8')) as { remote?: Place }; return k.remote ? relative(k.remote.here, h.code!) : '' }

  /** The work comes home: the task's folder here becomes what it was there. Someone's edits made here meanwhile stay in a ref. */
  private async takeBack(id: string, h: Held, bundle: string) {
    const dir = h.code!, w = await unpack(dir, id, bundle), now = await snapshot(dir), was = existsSync(join(h.dir, 'tree')) ? readFileSync(join(h.dir, 'tree'), 'utf8') : now.tree
    if (now.tree !== was) { await git(dir, ['update-ref', `refs/sdlc/kept/${id}`, now.snap]); this.trouble(h, rec('events.runtimes.something_was_changed_in_the', { id })) }
    await lay(dir, w); await forget(dir, id)
  }
}

async function receive(req: IncomingMessage, to: string, max: number) {
  let size = 0
  await pipeline(req, new Transform({ transform(c, _e, done) { size += c.length; done(size > max ? new HttpError(413, tr('server.runtimes.the_file_is_too_large')) : null, c) } }), createWriteStream(to, { mode: 0o600 }))
}
async function send(res: ServerResponse, file: string): Promise<undefined> {
  if (!existsSync(file)) throw new HttpError(404, tr('server.app.there_is_no_such_file'))
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
  await pipeline(createReadStream(file), res)
}

/** Run as `curl … | sh -s -- <address> <code>`. Everything stays in one folder; the service keeps it going after a reboot where systemd has one for the user. */
const install = () => `set -eu
url=\${1%/} code=$2 dir=\${SDLC_RUNTIME_DIR:-$HOME/.sdlc-runtime}
tell() { curl -fsS -o /dev/null -H 'content-type: application/json' -d "{\\"code\\":\\"$code\\",\\"what\\":\\"$1\\"}" "$url/api/runtime/lack" 2>/dev/null || :; }
fits() { node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>23||a===23&&b>=6||a===22&&b>=18?0:1)' 2>/dev/null; }
nonode() { tell node; echo "$1 ${tr('server.runtimes.sh_node')}" >&2; exit 1; }
echo "${tr('server.runtimes.sh_connecting')}"
if ! fits; then
  PATH=$dir/node/bin:$PATH
  if ! fits; then
    case $(uname -s)-$(uname -m) in Linux-x86_64) p=linux-x64;; Linux-aarch64|Linux-arm64) p=linux-arm64;; Darwin-arm64) p=darwin-arm64;; Darwin-x86_64) p=darwin-x64;; *) nonode "${tr('server.runtimes.sh_no_node')}";; esac
    ! ldd --version 2>&1 | grep -qi musl || nonode "${tr('server.runtimes.sh_no_node')}"
    tell node-coming; echo "${tr('server.runtimes.sh_getting_node', { to: '$dir/node' })}"
    z=gz; if [ "$(uname -s)" = Darwin ] || command -v xz >/dev/null; then z=xz; fi   # xz is half the size; a Mac's tar opens it by itself
    from=https://nodejs.org/dist/latest-v24.x; mkdir -p "$dir/node.new"; tgz=$dir/node.new/tgz
    line=$(curl -fsS "$from/SHASUMS256.txt" | grep -E "^[0-9a-f]{64}  node-v[0-9.]+-$p\\.tar\\.$z$") || nonode "${tr('server.runtimes.sh_node_lost')}"
    curl -f# "$from/\${line##* }" -o "$tgz" || nonode "${tr('server.runtimes.sh_node_lost')}"
    sum=$({ sha256sum "$tgz" 2>/dev/null || shasum -a 256 "$tgz"; } | cut -d' ' -f1)
    [ "$sum" = "\${line%% *}" ] || { rm -f "$tgz"; nonode "${tr('server.runtimes.sh_node_broken')}"; }
    tar -xf "$tgz" --strip-components=1 -C "$dir/node.new" || nonode "${tr('server.runtimes.sh_node_packed')}"
    rm -rf "$tgz" "$dir/node"; mv "$dir/node.new" "$dir/node"
    fits || nonode "${tr('server.runtimes.sh_node_dead')}"
  fi
fi
tell ''
mkdir -p "$dir/app"; chmod 700 "$dir"; dir=$(cd "$dir" && pwd -P)
echo "${tr('server.runtimes.sh_getting_program')}"
set --; for f in ${RUNTIME_FILES.join(' ')}; do set -- "$@" "$url/api/runtime/app/$f" -o "$dir/app/$f"; done; curl -fsS --fail-early "$@"   # one connection for all; without --fail-early only the last file's failure counts
echo '{"type":"module"}' >"$dir/app/package.json"
echo "${tr('server.runtimes.sh_checking')}"
node "$dir/app/runtime-agent.ts" join "$dir" "$url" "$code" "${tr('server.runtimes.sh_already')}" "${tr('server.runtimes.sh_failed')}"
q() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\\\\\''/g")"; }
cat >"$dir/run.sh" <<END
export PATH=$(q "$PATH")
while :; do node $(q "$dir/app/runtime-agent.ts") run $(q "$dir"); [ \\$? = 3 ] && exit 0; sleep 3; done
END
if [ "\${SDLC_RUNTIME_SERVICE-}" = no ]; then exit 0; fi
if systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  printf '[Unit]\\nDescription=Metaframe Task Factory runtime\\n[Service]\\nExecStart=/bin/sh "%s"\\nRestart=on-failure\\nKillMode=process\\n[Install]\\nWantedBy=default.target\\n' "$dir/run.sh" >"$HOME/.config/systemd/user/sdlc-runtime.service"
  systemctl --user daemon-reload; systemctl --user enable --quiet sdlc-runtime; systemctl --user restart sdlc-runtime
  loginctl enable-linger >/dev/null 2>&1 || true
else
  nohup sh "$dir/run.sh" >>"$dir/log" 2>&1 </dev/null &
  echo "${tr('server.runtimes.sh_reboot', { command: 'sh $dir/run.sh' })}"
fi
echo "${tr('server.runtimes.sh_done')}"
`

/**
 * «Контейнер здесь»: the same runtime in a container of this computer. Nothing of this computer is given to it, so the sign-in
 * there is its own; the host's network, because the server listens on this computer only. Connected again after a reboot.
 */
const box = () => `set -eu
command -v docker >/dev/null || { echo "${tr('server.runtimes.sh_docker')}" >&2; exit 1; }
echo "${tr('server.runtimes.sh_box')}"
docker build -t sdlc-box - <<'END'
FROM node:24-bookworm-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends git curl ca-certificates ripgrep >/dev/null && rm -rf /var/lib/apt/lists/* && npm i -g --silent @anthropic-ai/claude-code @openai/codex
USER node
WORKDIR /home/node
END
name=sdlc-$(date +%H%M%S)
docker run -d --init --restart unless-stopped --network host --hostname $name --name $name sdlc-box sh -c '
r=$HOME/.sdlc-runtime/run.sh
[ -e "$r" ] || curl -fsS @URL@/r/@CODE@ | SDLC_RUNTIME_SERVICE=no sh
[ -e "$r" ] && sh "$r"
exec sleep infinity' >/dev/null
echo "${tr('server.runtimes.sh_box_done', { name: '$name' })}"
`
