/**
 * A runtime: the program on another machine that runs agents for SDLC. It holds a
 * stream open to the server, down which its work comes, so the machine opens no port. The engine runs here outside this
 * program (server/outlive.ts) and under this machine's own sign-in; what it prints is kept in files and sent from where
 * the server has it, so a lost connection or a restart of either side loses nothing.
 *   node runtime-agent.ts join <folder> <address> <code>    once: the code becomes this machine's key
 *   node runtime-agent.ts run <folder>
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join, relative, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as nap } from 'node:timers/promises'
import { fed, feed, outlive, type Ended, type Running } from './outlive.ts'
import { binOf, copiesIn, copiesMs, cpuMeter, dropCopy, forget, git, GIT_ROOTS, heads, HOME_MARK, lay, machine, NESTED_HOOK, nestedHook, pack, packMain, RUNTIME_FILES, unpack, type Act, type ActNews, type EngineId, type Read } from './runtime-lib.ts'
import type { Put } from './runtime-own.ts'
import { gitRoots, passEnv } from './sandbox.ts'

/** What the server gives to run; every path in it is of this machine already. */
export interface Job { id: string; engine: EngineId; args: string[]; env: Record<string, string>; cwd: string; runDir: string; timeoutMs?: number; idleMs: number; files: string[]; input?: boolean
  own?: boolean         // with the person's own skills and MCP servers there (server/runtime-own.ts)
  home?: string         // where its skills are laid: the same folder for every run of a session, as on the server
  runnable?: string[]   // of `files`, what runs (a skill's script): it keeps the right to
  code?: { dir: string; repo: string; branch: string; head?: string; origin?: string } }
/** A job as the server knows it: how much of the output it has, how many messages there are for the engine, whether to stop it. */
export interface JobState { id: string; out: number; inputs: number; stop: boolean; news?: string; /** of the task's, what was laid after the start */ files?: string[]; /** as `out`, of what its monitors said */ events?: number }
type Key = { url: string; key: string; id: string }
interface Held { job: Job; live: string; running?: Running; end?: Ended; head?: string; news?: string; heard?: string; stopped?: boolean }

const [mode, folder = '', ...rest] = process.argv.slice(2), root = resolve(folder), keyFile = join(root, 'key.json'), CHUNK = 1 << 20, BEAT = Number(process.env.SDLC_RUNTIME_BEAT_MS ?? 1000)
/** How often the server is told this machine is here (it answers down the stream), and how long a stream may be silent: a proxy or a sleep may cut it without a word. */
const WORD = BEAT * 5, QUIET = Math.max(BEAT * 15, 5000)
type Owed = { version: string; jobs: JobState[]; acts?: Array<{ id: string; act: Act; code?: string; n?: number; put?: Put }>; reads?: Read[] }
process.env.PATH = [join(root, 'engines', 'bin'), process.env.PATH].join(delimiter)   // the engines put here from the window (runtime-acts.ts) come first
const REVOKED = 3   // run.sh does not start it again
const say = (s: string) => console.log(`${new Date().toISOString()} ${s}`)
class Refused extends Error { status: number; constructor(status: number, m: string) { super(m); this.status = status } }

async function call(url: string, key: string, path: string, init: { method?: string; json?: unknown; body?: BodyInit; length?: number; signal?: AbortSignal } = {}): Promise<Response> {
  const body = init.json === undefined ? init.body : JSON.stringify(init.json)
  const r = await fetch(`${url}/api/runtime/${path}`, { method: init.method ?? (body === undefined ? 'GET' : 'POST'), body, signal: init.signal ?? AbortSignal.timeout(init.body instanceof ReadableStream ? 1_800_000 : 60_000), ...(init.body instanceof ReadableStream ? { duplex: 'half' } : {}),
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(init.json === undefined ? {} : { 'content-type': 'application/json' }) } } as RequestInit)
  if (!r.ok) throw new Refused(r.status, ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`)
  return r
}
const keep = (file: string, text: string | Buffer) => { writeFileSync(`${file}.new`, text, { mode: 0o600 }); renameSync(`${file}.new`, file) }
const keyOf = (): Key | undefined => { try { return JSON.parse(readFileSync(keyFile, 'utf8')) } catch { return undefined } }

async function join_(url: string, code: string, already: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const old = keyOf(), me = { ...await machine(), root, url, keys: true }
  if (old?.url === url && await call(url, old.key, 'hello', { json: me }).then(() => true, e => { if (e instanceof Refused && e.status === 401) return false; throw e })) return console.log(already)
  const made = await (await call(url, '', 'join', { json: { ...me, code } })).json() as { id: string; key: string; told: string }
  keep(keyFile, JSON.stringify({ url, id: made.id, key: made.key }))
  console.log(made.told)
}

async function run() {
  const me = keyOf(), pidFile = join(root, 'pid'), jobs = new Map<string, Held>(), busy = new Set<string>()
  if (!me) { say('no key: connect the computer again'); process.exit(REVOKED) }
  const other = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0
  if (other && other !== process.pid && works(other)) { say(`already running, process ${other}`); process.exit(REVOKED) }
  writeFileSync(pidFile, String(process.pid))
  const ask = (path: string, init?: Parameters<typeof call>[3]) => call(me.url, me.key, path, init)
  const appDir = import.meta.dirname
  // an older program takes only the files it knew: the rest is fetched before they are needed, so a file newer than sandbox.ts is imported only below this
  if (RUNTIME_FILES.some(f => !existsSync(join(appDir, f)))) { await update(me.url).catch(e => say(`cannot update: ${(e as Error).message}`)); process.exit(0) }
  const { HIDDEN, hiding } = await import('./hide.ts'), { Acts } = await import('./runtime-acts.ts'), { layOwn, named: ownNames } = await import('./runtime-own.ts'), acts = new Acts(root), acting = new Set<string>()
  const over = new Set<string>()   // jobs and actions whose end the server has heard: its last word may still name them
  const mine = version(RUNTIME_FILES.map(f => readFileSync(join(appDir, f))))

  const hold = (job: Job, live: string, started: number, back: boolean, hide = job.env.SDLC_HIDE ? hiding(JSON.parse(job.env.SDLC_HIDE)).text : undefined): Held => {
    const h: Held = { job, live }
    const { SDLC_CODEX_AUTH: auth, SDLC_AGY_AUTH: google, SDLC_HIDE: values, ...own } = job.env, env = { ...passEnv(), ...own }
    // the run's skills are in a HOME of its own (`codexCommand`): the login stays where this machine keeps it
    if (job.engine === 'codex' && own.HOME) env.CODEX_HOME ??= join(homedir(), '.codex')
    if (auth) {   // Codex reads a login only from its file (`lend` in server/usage.ts)
      const dir = join(homedir(), '.codex')
      mkdirSync(dir, { recursive: true, mode: 0o700 }); keep(join(dir, 'auth.json'), auth)
    }
    if (google) {   // so does Antigravity, and it rewrites them: each subscription has a HOME of its own, runs side by side do not mix
      const { id, files } = JSON.parse(google) as { id: string; files: Record<string, string> }
      env.HOME = join(root, 'google', createHash('sha256').update(id).digest('hex').slice(0, 16))
      for (const [f, body] of Object.entries(files)) {
        const to = join(env.HOME, f)
        mkdirSync(dirname(to), { recursive: true, mode: 0o700 }); keep(to, Buffer.from(body, 'base64'))
      }
    }
    const roots = job.code ? gitRoots(job.code.dir) : []
    const hook = JSON.stringify(nestedHook(appDir)).slice(1, -1)   // it stands inside a JSON or TOML string
    const args = job.args.map(a => a.replace(JSON.stringify(GIT_ROOTS), roots.length ? roots.map(r => JSON.stringify(r)).join(',') : JSON.stringify(job.runDir)).replace(NESTED_HOOK, hook).replaceAll(HOME_MARK, homedir()))
    h.running = outlive({ dir: live, started, runDir: job.runDir, back }, { cwd: job.engine === 'antigravity' ? job.runDir : job.cwd, timeoutMs: job.timeoutMs, idleMs: job.idleMs, ...(job.engine === 'claude-code' ? { settings: { dir: env.CLAUDE_CONFIG_DIR } } : {}), hide, onLines: () => {}, cmd: () => ({ cmd: [...(values ? [process.execPath, '--no-warnings', join(appDir, 'veil.ts')] : []), binOf(job.engine), ...args], env: values ? { ...env, SDLC_HIDE: values } : env, input: job.input ? readFileSync(join(live, 'first'), 'utf8') : undefined }) })
    h.running.done.then(e => { h.end = e }, e => { h.end = { code: 1, stderr: String(e), at: Date.now() } })
    return h
  }
  // the engines that went on while this program was away
  const lives = join(root, 'live')
  for (const id of existsSync(lives) ? readdirSync(lives) : []) try {
    const { job, started, head, veiled } = JSON.parse(readFileSync(join(lives, id, 'job.json'), 'utf8'))
    // its secrets were only in memory: the server says them again, and if it cannot now, no word of a monitor is written
    const hide = veiled ? await ask(`jobs/${id}`, { signal: AbortSignal.timeout(5000) }).then(async r => hiding(JSON.parse(((await r.json()) as Job).env.SDLC_HIDE)).text).catch(() => () => HIDDEN) : undefined
    jobs.set(id, Object.assign(hold(job, join(lives, id), started, true, hide), { head }))
    say(`${id}: back in touch with the work`)
  } catch { rmSync(join(lives, id), { recursive: true, force: true }) }   // it had not begun

  async function fetchTo(id: string, f: string, to: string, runnable = false) {
    mkdirSync(dirname(to), { recursive: true })
    await pipeline(Readable.fromWeb((await ask(`jobs/${id}/file?path=${encodeURIComponent(f)}`)).body as never), createWriteStream(to, { mode: runnable ? 0o700 : 0o600 }))
  }
  async function start(id: string) {
    starts++; await clearing
    const job = await (await ask(`jobs/${id}`)).json() as Job, live = join(lives, id), started = Date.now()
    say(`${id}: starting, ${job.engine}`)
    try {
      mkdirSync(live, { recursive: true, mode: 0o700 }); mkdirSync(job.runDir, { recursive: true, mode: 0o700 }); mkdirSync(job.cwd, { recursive: true })
      rmSync(join(job.runDir, 'home'), { recursive: true, force: true })   // a start that did not end: nothing is written through its links
      for (const f of job.files) await fetchTo(id, f, join(job.runDir, f), job.runnable?.includes(f))
      let head: string | undefined
      if (job.code) head = await checkout(id, job.code, live)
      if (job.input) writeFileSync(join(live, 'first'), await (await ask(`jobs/${id}/in/1`)).text(), { mode: 0o600 })
      // Reattachment follows the existing process. Launch arguments and credentials stay in memory.
      keep(join(live, 'job.json'), JSON.stringify({ job: { ...job, env: {}, args: [] }, started, head, veiled: !!job.env.SDLC_HIDE }))
      const h = hold(settled(job.own ? { ...job, args: layOwn(job.engine, job.runDir, job.args) } : job), live, started, false)
      h.head = head; jobs.set(id, h)
    } catch (e) {
      if (e instanceof TypeError || e instanceof Refused && e.status >= 500) throw e   // no connection: the same job comes again
      say(`${id}: cannot start: ${(e as Error).message}`)
      const at = Date.now()
      await ask(`jobs/${id}/exit`, { json: { code: 1, err: `Could not prepare the work on this computer: ${(e as Error).message}`, at } })
      over.add(id)
      clear(id, job)
    }
  }
  let starts = 0, swept = 0, clearing: Promise<void> | undefined
  const stays = new Set<string>()   // copies left and why, to say it once
  /** The working copies of finished tasks go, as on the server (`Runner.sweepCopies`); a task that starts meanwhile goes first. */
  async function clearCopies() {
    const folder = join(root, 'work'), repos = join(root, 'repos'), n = starts
    const all = await copiesIn(folder, existsSync(repos) ? readdirSync(repos).map(d => join(repos, d)) : [])
    if (!all.length) return
    const { done } = await (await ask('copies', { json: { names: all.map(c => basename(c.dir)) } })).json() as { done: string[] }
    for (const c of all) {
      if (starts !== n) return
      if (!done.includes(basename(c.dir))) continue
      const why = await dropCopy(c), said = why ? `the copy ${basename(c.dir)} is kept: ${why}` : `the copy ${basename(c.dir)} is removed`
      if (!stays.has(said)) say(said)
      if (why) stays.add(said)
    }
  }
  const bare = async (repo: string) => { if (!existsSync(repo)) { mkdirSync(repo, { recursive: true }); await git(repo, ['init', '--quiet', '--bare']) } }
  /** A repository only this machine can read, under its own sign-in: whether it can, or its main for the server. */
  async function read(w: Read) {
    const file = join(root, `${w.id}.bundle`)
    let branch: string | undefined
    try {
      branch = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(await git(root, ['ls-remote', '--symref', '--', w.url, 'HEAD'], undefined, 30_000))?.[1]
      if (!branch) throw new Error('no commits')
      if (w.repo) {
        const repo = join(root, 'repos', w.repo)
        await bare(repo)
        await git(repo, ['fetch', '--quiet', '--prune', '--', w.url, '+refs/heads/*:refs/remotes/origin/*'])
        await packMain(repo, `refs/remotes/origin/${branch}`, w.id, file, w.have ?? [])
      }
    } catch (e) {
      rmSync(file, { force: true })
      say(`${w.url}: cannot read: ${(e as Error).message}`)
      await ask(`reads/${w.id}`, { json: { error: (e as Error).message } })
      return
    }
    try {
      await ask(`reads/${w.id}?branch=${encodeURIComponent(branch)}`, w.repo ? { method: 'PUT', body: Readable.toWeb(createReadStream(file)) as never } : { json: {} })
    } finally { rmSync(file, { force: true }) }
  }
  /** The task's code here: one bare repository per repository, a worktree per task, its branch and edits as the server has them. */
  async function checkout(id: string, c: NonNullable<Job['code']>, live: string): Promise<string> {
    const repo = join(root, 'repos', c.repo), file = join(live, 'code.bundle')
    await bare(repo)
    const have = await heads(repo)
    await pipeline(Readable.fromWeb((await ask(`jobs/${id}/code`, { json: { have } })).body as never), createWriteStream(file, { mode: 0o600 }))
    const w = await unpack(repo, id, file)
    rmSync(file)
    if (c.origin) await git(repo, ['remote', 'add', 'origin', c.origin]).catch(() => git(repo, ['remote', 'set-url', 'origin', c.origin!]))
    if (w.main) await git(repo, ['update-ref', 'refs/remotes/origin/main', w.main])
    if (!existsSync(join(c.dir, '.git'))) { mkdirSync(dirname(c.dir), { recursive: true }); await git(repo, ['worktree', 'prune']); await git(repo, ['worktree', 'add', '--quiet', '--force', '-B', c.branch, c.dir, w.head]) }
    await lay(c.dir, w); await forget(repo, id)
    return w.head
  }

  /** One job and the server: its messages in, the output out, and at the end the files, the code and the engine's code. */
  async function sync(h: Held, s: JobState) {
    const { job, live } = h, id = job.id
    if (s.stop && !h.stopped) { h.stopped = true; h.running?.stop() }
    // before the message that names them; one cut in the middle comes again
    for (const f of h.end ? [] : s.files ?? []) { const to = join(job.runDir, f); if (!existsSync(to)) { await fetchTo(id, f, `${to}.part`); renameSync(`${to}.part`, to) } }
    while (job.input && !h.end && fed(live).length < s.inputs) feed(live, await (await ask(`jobs/${id}/in/${fed(live).length + 1}`)).text())
    if (!h.end && s.news !== h.news) {   // what is new for Codex (the hook in server/engines.ts takes it)
      h.news = s.news
      const f = join(job.runDir, 'news')
      if (s.news) keep(f, s.news); else rmSync(f, { force: true })
    }
    const done = !!h.end   // looked at first: what was written by then is sent
    // the events first: a line of the output puts the ones before it in their place
    for (const [f, had] of [['events', s.events], ['out', s.out]] as const) for (let from = had; from !== undefined;) {
      const b = part(join(live, f), from)
      if (!b.length) break
      s[f] = from = Number(await (await ask(`jobs/${id}/${f}?at=${from}`, { method: 'PUT', body: b as BodyInit })).text())
    }
    const read = join(job.runDir, 'news.read'), heard = existsSync(read) ? readFileSync(read, 'utf8') : undefined
    if (heard && heard !== h.heard) { await ask(`jobs/${id}/heard`, { json: { text: heard } }); h.heard = heard }
    if (!done) return
    for (const path of named(readFileSync(join(live, 'out'), 'utf8'))) {
      let file: string
      try { file = realpathSync(resolve(job.cwd, path)) } catch { continue }
      const size = statSync(file)
      if (size.isFile() && [job.cwd, job.runDir].some(d => !relative(realpathSync(d), file).startsWith('..'))) await ask(`jobs/${id}/sent?path=${encodeURIComponent(resolve(job.cwd, path))}`, { method: 'PUT', body: Readable.toWeb(createReadStream(file)) as never }).catch(e => { if (!(e instanceof Refused) || e.status >= 500) throw e })
    }
    if (job.code && existsSync(job.code.dir)) {
      const file = join(live, 'back.bundle')
      const broken = await pack(job.code.dir, id, file, [h.head ?? '']).then(() => '', e => (e as Error).message)
      if (broken) await ask(`jobs/${id}/trouble`, { json: { text: broken } })
      else await ask(`jobs/${id}/back`, { method: 'PUT', body: Readable.toWeb(createReadStream(file)) as never })
    }
    const e = h.end!
    await ask(`jobs/${id}/exit`, { json: { code: e.code, err: e.stderr, stopped: e.timedOut, at: e.at } })
    over.add(id)
    say(`${id}: finished, code ${e.code}`)
  }
  function clear(id: string, job?: Job) {
    jobs.delete(id); rmSync(join(lives, id), { recursive: true, force: true })
    if (job) rmSync(job.runDir, { recursive: true, force: true })
    if (job?.home && ![...jobs.values()].some(h => h.job.home === job.home)) rmSync(job.home, { recursive: true, force: true })   // the session's next run may have it already
  }
  /** The skills, laid in the run's folder, go to the session's own, and the engine is told that one. */
  function settled(job: Job): Job {
    const laid = join(job.runDir, 'home'), to = job.home
    if (!to || !existsSync(laid)) return job
    rmSync(to, { recursive: true, force: true }); renameSync(laid, to)
    const at = (s: string) => s === laid ? to : s
    return { ...job, args: job.args.map(at), env: Object.fromEntries(Object.entries(job.env).map(([k, v]) => [k, at(v)])) }
  }

  let told = 0, lost = false, measured = Date.now(), cpu: number | undefined
  const load = cpuMeter(), began = Date.now()
  let whole = false   // an engine is here and every one is signed in: until then a sign-in is looked for often, a person waits for it
  let names = '', looked = Date.now()   // the person's own skills and servers, as the server heard them
  const own = (engines: EngineId[]) => engines.map(e => ({ engine: e, ...ownNames(e) }))
  const hello = async () => {
    told = Date.now()
    const it = await machine(), has = own(it.engines.map(e => e.engine))
    it.engines.forEach((e, i) => { if (e.engine !== 'antigravity') Object.assign(e, { skills: has[i].skills, mcp: has[i].mcp }) })
    whole = !!it.engines.length && it.engines.every(e => e.login)
    await ask('hello', { json: { ...it, root, url: me.url, keys: true /* takes secrets: they stay in memory */ } })
    names = JSON.stringify(has)
  }
  /** One action from the window; it is over for the server only when the server has heard its end. */
  async function act(id: string, name: Act, thing?: Put) {
    say(`${name}: starting`)
    let last = 0, held: NodeJS.Timeout | undefined
    const send = (n: ActNews) => ask('act', { json: { id, ...n } })
    const end = await acts.run(id, name, n => {   // lines come fast: the newest one twice a second is enough
      clearTimeout(held)
      const go = () => { last = Date.now(); void send(n).catch(() => {}) }
      if (n.page || Date.now() - last > 500) go(); else held = setTimeout(go, 500)
    }, undefined, thing)
    clearTimeout(held); say(`${name}: ${end.state === 'ok' ? 'done' : 'failed'}`)
    await hello().catch(() => {})   // what has changed here is known before «done»
    for (let i = 0; i < 30; i++) try { await send(end); over.add(id); break } catch (e) { if (e instanceof Refused && e.status < 500) break; await nap(2000) }
  }
  const leave = () => { acts.stopAll(); for (const h of jobs.values()) h.running?.leave(); process.exit(0) }   // the engines go on
  process.on('SIGTERM', leave); process.on('SIGINT', leave)
  let owed: Owed | undefined, updating = false, worded = 0, heardAt = 0, line = new AbortController()   // `owed`: the server's last word, while there is a stream
  const entered = new Map<string, number>()   // by sign-in: the last code taken
  /** What there is to do by the server's last word: at once when it comes, and every beat for what the engines have written since. */
  const turn = () => {
    const b = owed
    if (!b || updating) return
    for (const a of b.acts ?? []) {
      if (!acting.has(a.id) && !over.has(a.id)) { acting.add(a.id); void act(a.id, a.act, a.put).finally(() => { acting.delete(a.id); entered.delete(a.id) }) }
      else if (a.code && a.n !== entered.get(a.id)) { entered.set(a.id, a.n!); void acts.code(a.id, a.code, n => void ask('act', { json: { id: a.id, ...n } }).catch(() => {})) }
    }
    for (const id of acting) if (!b.acts?.some(a => a.id === id)) acts.stop(id)   // a sign-in nobody waits for
    for (const s of b.jobs) {
      if (busy.has(s.id) || over.has(s.id) || acts.installing && !jobs.has(s.id)) continue   // an engine is not started while it is being replaced
      busy.add(s.id)
      const h = jobs.get(s.id)
      void (h ? sync(h, s) : s.stop ? ask(`jobs/${s.id}/exit`, { json: { code: 143, at: Date.now() } }).then(() => { over.add(s.id) }) : start(s.id)).catch(e => say(`${s.id}: ${(e as Error).message}`)).finally(() => busy.delete(s.id))
    }
    for (const w of b.reads ?? []) if (!busy.has(w.id) && !over.has(w.id)) {
      busy.add(w.id)
      void read(w).then(() => { over.add(w.id) }, e => { if (e instanceof Refused && e.status < 500) over.add(w.id); say(`${w.url}: ${(e as Error).message}`) }).finally(() => busy.delete(w.id))
    }
    const wanted = new Set(b.jobs.map(s => s.id))
    for (const [id, h] of jobs) if (!wanted.has(id) && !busy.has(id)) {
      // done, or the server no longer wants it: the folder goes once the engine has
      if (h.end) clear(id, h.job); else if (!h.stopped) { h.stopped = true; h.running?.stop() }
    }
    if (b.version !== mine && !jobs.size && !busy.size && !acting.size) { updating = true; void update(me.url).then(() => { say('updated'); process.exit(0) }, e => { say(`cannot update: ${(e as Error).message}`); updating = false }) }
  }
  setInterval(() => {
    const now = Date.now()
    if (heardAt && now - heardAt > QUIET) line.abort(new Error('the server is silent'))
    if (!owed) return
    if (now - told > (whole ? 600_000 : now - began < 1800_000 ? 5000 : 60_000)) void hello().catch(() => {})
    if (names && now - looked > BEAT * 30) { looked = now; if (JSON.stringify(own((JSON.parse(names) as Array<{ engine: EngineId }>).map(x => x.engine))) !== names) void hello().catch(() => {}) }   // a skill made, renamed or gone
    if (now - swept > copiesMs() && !clearing) { swept = now; clearing = clearCopies().catch(e => say(`copies: ${(e as Error).message}`)).finally(() => { clearing = undefined }) }
    if (now - measured > 10_000) { cpu = load(); measured = now }
    if (now - worded >= WORD) { worded = now; void ask('beat', { json: { cpu, stream: true } }).then(r => r.body?.cancel()).catch(() => {}) }
    turn()
  }, BEAT)
  for (;;) {
    try {
      if (!told) { await hello().catch(e => { told = 0; throw e }); say(`in touch with ${me.url}`) }
      line = new AbortController(); heardAt = Date.now()
      const r = await ask('stream', { signal: line.signal }), words = new TextDecoder()
      let text = ''
      for await (const some of r.body!) {
        heardAt = Date.now(); text += words.decode(some, { stream: true })
        for (let end: number; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) if (text.startsWith('data: ')) {
          owed = JSON.parse(text.slice(6, end)) as Owed
          if (lost) { say('the connection is back'); lost = false }
          turn()
        }
      }
      throw new Error('the connection was closed')
    } catch (e) {
      owed = undefined; heardAt = 0
      if (e instanceof Refused && e.status === 401) {
        say('the key is revoked: the work is stopped'); acts.stopAll()
        for (const h of jobs.values()) h.running?.stop(2000)
        await Promise.race([Promise.all([...jobs.values()].map(h => h.running?.done)), nap(5000)])
        rmSync(keyFile, { force: true }); process.exit(REVOKED)
      }
      // the server went back to a version from before the stream: so does this program, or it would never hear of work again
      if (e instanceof Refused && e.status === 404) await ask('beat', { json: {} }).then(async r => { if ((await r.json() as Owed).version !== mine) { await update(me.url); say('updated'); leave() } }).catch(x => say(`cannot update: ${(x as Error).message}`))
      const again = lost
      if (!lost) { say(`no connection: ${(e as Error).message}`); lost = true }
      await nap(again ? Math.min(BEAT * 3, 5000) : BEAT)
    }
  }
}

const version = (files: Buffer[]) => { const h = createHash('sha256'); for (const f of files) h.update(f); return h.digest('hex').slice(0, 16) }
/** The server's program in place of this one, all of it or none. A server put back to an older version refuses the files it does not know (401): that program needs none of them. */
async function update(url: string) {
  const got = await Promise.all(RUNTIME_FILES.map(async f => ({ f, text: await call(url, '', `app/${f}`).then(r => r.text(), e => { if (f !== 'runtime-agent.ts' && e instanceof Refused && e.status === 401) return; throw e }) })))
  for (const { f, text } of got) if (text !== undefined) keep(join(import.meta.dirname, f), text)
}
function works(pid: number) {
  try { process.kill(pid, 0) } catch { return false }
  try { return readFileSync(`/proc/${pid}/cmdline`, 'latin1').includes('runtime-agent') } catch { return process.platform !== 'linux' }
}
function part(file: string, from: number): Buffer {
  let fd: number
  try { fd = openSync(file, 'r') } catch { return Buffer.alloc(0) }
  try { const b = Buffer.alloc(CHUNK); return b.subarray(0, readSync(fd, b, 0, CHUNK, from)) } finally { closeSync(fd) }
}
/** The files the engine's report names with `[[файл: путь]]`: the output is JSON lines, so a path stands in it as JSON writes it. */
function named(out: string): string[] {
  const all = [...out.matchAll(/\[\[(?:файл|file):\s*(.+?)\s*\]\]/g)].map(m => { try { return JSON.parse(`"${m[1]}"`) as string } catch { return m[1] } })   // i18n: a mark, not text
  return [...new Set(all)].slice(-20)
}

if (mode === 'join') await join_(rest[0], rest[1], rest[2] /* the server's words, in the person's language */).catch(e => { console.error(`${rest[3]}: ${(e as Error).message}`); process.exit(1) })
else if (mode === 'run') await run()
