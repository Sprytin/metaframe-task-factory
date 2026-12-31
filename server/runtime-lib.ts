/**
 * What the server and a runtime (server/runtime-agent.ts) both do: carry a checkout between two machines as a git bundle,
 * and tell which engines a machine has. A runtime downloads this file, so it imports only Node's own modules.
 */
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, realpathSync, rmSync } from 'node:fs'
import { arch, cpus, hostname, platform, release, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export type EngineId = 'claude-code' | 'codex' | 'antigravity'
export interface EngineInfo { engine: EngineId; version: string; login: boolean; plan?: string /* what it is signed in with: «Max», «ChatGPT» */
  skills?: string[]; mcp?: string[] /* the names of the person's own there (server/runtime-own.ts); none from an older program */ }
/** What puts Git on this system; only root can, so a person is shown the command (src/runtime.tsx). */
export type GitBy = 'apt' | 'dnf' | 'apk' | 'zypper' | 'pacman' | 'xcode' | 'other'
export interface Machine { host: string; os: string; engines: EngineInfo[]; box?: boolean /* a container */; noGit?: GitBy; admin?: boolean /* the program is root there already */ }
/** Everything the server may ask of a machine besides work. A name and nothing more: what it does is in server/runtime-acts.ts there. */
export const ACTS = ['install:git', 'install:claude-code', 'install:codex', 'update:claude-code', 'update:codex', 'login:claude-code', 'login:codex', 'install:antigravity', 'update:antigravity', 'login:antigravity'] as const
/** `put:<engine>:<name>`: a skill or an MCP server for the person's own; only the manager asks it (`Runtimes.put`). */
export type Act = typeof ACTS[number] | `put:${EngineId}:${string}`
/** How an action goes: its last line, the page of a sign-in, what is wrong with the code (`said`), why it failed. */
export interface ActNews { state: 'run' | 'ok' | 'fail'; line?: string; page?: { url: string; code?: string }; said?: string; error?: string }
/** The files a runtime runs, all of them from `server/`. */
export const RUNTIME_FILES = ['runtime-agent.ts', 'runtime-lib.ts', 'outlive.ts', 'hide.ts', 'veil.ts', 'sandbox.ts', 'runtime-acts.ts', 'runtime-own.ts', 'login.ts', 'no-nested-agent.mjs']
/** Stands in Codex's arguments for the git folders its sandbox opens: only the machine with the checkout knows them. */
export const GIT_ROOTS = '@SDLC_GIT_ROOTS@'
/** Stands in an engine's arguments for the home folder of the machine that runs it (Codex's commands get it back, `codexCommand`). */
export const HOME_MARK = '@SDLC_HOME@'
/** The hook that refuses a nested agent (server/no-nested-agent.mjs), as a shell command on the machine whose files are in `dir`. */
export const nestedHook = (dir: string) => `'${process.execPath}' '${join(dir, 'no-nested-agent.mjs')}'`
/** Stands in an engine's arguments for that hook: only the machine that runs it knows where its files are. */
export const NESTED_HOOK = '@SDLC_NESTED_HOOK@'

// hooks off: a hook in a repository is not ours to run
export const git = (dir: string, args: string[], env?: Record<string, string>, timeout = 300_000) => new Promise<string>((ok, no) =>
  execFile('git', ['-c', 'core.hooksPath=/dev/null', '-C', dir, ...args], { timeout, maxBuffer: 20_000_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } }, (e, out, err) => e ? no(new Error(String(err || e.message).trim().slice(0, 500))) : ok(out.trim())))

const WHO = { GIT_AUTHOR_NAME: 'sdlc', GIT_AUTHOR_EMAIL: 'sdlc@agents.sdlc', GIT_COMMITTER_NAME: 'sdlc', GIT_COMMITTER_EMAIL: 'sdlc@agents.sdlc' }
/** The whole checkout as a commit of its own, edits and new files too (what .gitignore names stays out); the checkout and its index are untouched. */
export async function snapshot(dir: string): Promise<{ head: string; snap: string; tree: string }> {
  const head = await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}']), own = await git(dir, ['rev-parse', '--absolute-git-dir'])
  const index = join(own, 'sdlc-index'), env = { ...WHO, GIT_INDEX_FILE: index }
  try {
    if (existsSync(join(own, 'index'))) copyFileSync(join(own, 'index'), index)
    await git(dir, ['add', '-A'], env)
    const tree = await git(dir, ['write-tree'], env)
    return { head, tree, snap: await git(dir, ['commit-tree', tree, '-p', head, '-m', 'work in progress'], env) }
  } finally { rmSync(index, { force: true }) }
}

const at = (id: string) => `refs/sdlc/sync/${id}`
/** A repository a machine reads for the server, which may not itself: only whether it can, or (`repo`: its bare one there) its main too. */
export interface Read { id: string; url: string; repo?: string; have?: string[] }
/** What a repository has, for the other side's `have`. */
export const heads = async (repo: string) => (await git(repo, ['for-each-ref', '--count=60', '--sort=-creatordate', '--format=%(objectname)', 'refs/heads', 'refs/remotes'])).split('\n').filter(Boolean)
const without = async (dir: string, have: string[]) => { const known: string[] = []; for (const h of have) if (/^[0-9a-f]{40,64}$/.test(h) && await git(dir, ['cat-file', '-e', `${h}^{commit}`]).then(() => true, () => false)) known.push(`^${h}`); return known }
/** A bare repository's `main` alone, for `unpack`: under a commit of its own, since git makes no bundle of what the other side has. */
export async function packMain(repo: string, main: string, id: string, file: string, have: string[]) {
  const ref = `${at(id)}/snap`, known = await without(repo, have)
  await git(repo, ['update-ref', ref, await git(repo, ['commit-tree', `${main}^{tree}`, '-p', main, '-m', 'main'], WHO)])
  try { await git(repo, ['bundle', 'create', '--quiet', file, ref, ...known]) } finally { await git(repo, ['update-ref', '-d', ref]).catch(() => undefined) }
}
/** Puts the checkout's commits and edits into a bundle; `have`: commits the other side holds already. */
export async function pack(dir: string, id: string, file: string, have: string[]): Promise<{ head: string; tree: string }> {
  const s = await snapshot(dir), refs = [`${at(id)}/snap`], known = await without(dir, have)
  const main = await git(dir, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/HEAD^{commit}']).catch(() => '')
  // a bundle leaves out a ref the other side holds; the snapshot is always new, and the branch's commit is its parent
  await git(dir, ['update-ref', refs[0], s.snap])
  if (main) { refs.push(`${at(id)}/main`); await git(dir, ['update-ref', refs[1], main]) }
  try { await git(dir, ['bundle', 'create', '--quiet', file, ...refs, ...known]) } finally { for (const r of refs) await git(dir, ['update-ref', '-d', r]).catch(() => undefined) }
  return s
}

/** Takes a bundle in (`repo`: a checkout or a bare repository); no `main`: it was here already. */
export async function unpack(repo: string, id: string, file: string): Promise<{ head: string; snap: string; main?: string }> {
  await git(repo, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', file, `+${at(id)}/*:refs/sdlc/in/${id}/*`])
  const ref = (n: string) => git(repo, ['rev-parse', '--verify', '--quiet', `refs/sdlc/in/${id}/${n}`])
  return { head: await ref('snap^'), snap: await ref('snap'), main: await ref('main').catch(() => undefined) }
}
export async function forget(repo: string, id: string) { for (const n of ['snap', 'main']) await git(repo, ['update-ref', '-d', `refs/sdlc/in/${id}/${n}`]).catch(() => undefined) }

/** The checkout becomes what the other side had: its branch at `head`, its files as in `snap`, what differs left uncommitted. */
export async function lay(dir: string, w: { head: string; snap: string }) {
  await git(dir, ['add', '-A'])   // so that a new file the other side deleted goes too
  await git(dir, ['read-tree', '--reset', '-u', w.snap])
  await git(dir, ['reset', '--quiet', '--soft', w.head])
  await git(dir, ['reset', '--quiet'])
}

/** How often finished tasks' working copies are looked for. */
export const copiesMs = () => Number(process.env.SDLC_COPIES_MS ?? 10 * 60_000)
/** A task's working copy, as its repository knows it. */
export interface Copy { dir: string; base: string; head: string; branch?: string }
/** The copies in `folder` that these repositories made: asked of the repositories, never of a copy, where an agent could have written anything. */
export async function copiesIn(folder: string, bases: string[]): Promise<Copy[]> {
  if (!existsSync(folder)) return []
  const root = realpathSync(folder), out: Copy[] = []
  for (const base of bases) for (const part of (await git(base, ['worktree', 'list', '--porcelain']).catch(() => '')).split('\n\n')) {
    const of = (k: string) => part.split('\n').find(l => l.startsWith(`${k} `))?.slice(k.length + 1), dir = of('worktree'), head = of('HEAD')
    if (dir && head && dirname(dir) === root && existsSync(dir)) out.push({ dir, base, head, branch: of('branch')?.replace(/^refs\/heads\//, '') })
  }
  return out
}
/** Takes a copy away; its branch stays. Work that is nowhere else keeps it: the answer is why. */
export async function dropCopy(c: Copy): Promise<string | undefined> {
  try {
    if (await git(c.base, ['rev-list', '-n1', c.head, '--not', '--branches', '--remotes'])) return 'there are commits outside branches'
    // without --force git itself refuses edits and files it does not know; a repository's setting may not hide them from it
    await git(c.base, ['-c', 'core.fsmonitor=false', '-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', c.dir], { LC_ALL: 'C' })
  } catch (e) { const why = (e as Error).message; return /modified or untracked/.test(why) ? 'there are unsaved files' : why }
}

const said = (cmd: string, args: string[], home?: string, cwd?: string, timeout = 20_000) => new Promise<{ ok: boolean; out: string }>(r => { execFile(cmd, args, { timeout, cwd, env: home ? { ...process.env, HOME: home } : process.env }, (e, out, err) => r({ ok: !e, out: `${out}\n${err}`.trim() })).stdin?.end() })
const BIN: Record<EngineId, () => string> = { 'claude-code': () => process.env.SDLC_CLAUDE_BIN || 'claude', codex: () => process.env.SDLC_CODEX_BIN || 'codex', antigravity: () => process.env.SDLC_AGY_BIN || 'agy' }
export const binOf = (e: EngineId) => BIN[e]()
export const isAdmin = () => process.getuid?.() === 0
export const gitBy = (): GitBy => platform() === 'darwin' ? 'xcode' : (['apt-get', 'dnf', 'apk', 'zypper', 'pacman'] as const).find(x => ['/usr/bin', '/sbin', '/bin'].some(d => existsSync(join(d, x))))?.replace('-get', '') as GitBy ?? 'other'
const signedIn = (s: { ok: boolean; out: string }) => s.ok && !/"loggedIn":\s*false|not logged in/i.test(s.out)
const PROVEN_MS = 10 * 60_000, DOUBT_MS = 10_000
let proof: { of: string; at: number; ok: boolean } | undefined
/**
 * `claude auth status` only looks whether a login is stored. One left by an old install (a Mac's keychain outlives the program) reads as signed in
 * while Claude itself asks to sign in. `-p /usage`, answered without a model, makes Claude use the login: a dead one it throws away, so the second
 * status tells the truth; one it keeps with neither limits nor an account is dead too. With no network a login with an account stays believed.
 */
async function claudeLogin(status: { ok: boolean; out: string }): Promise<boolean> {
  if (!signedIn(status)) return false
  if (!/"authMethod":\s*"claude\.ai"/.test(status.out)) return true
  if (proof?.of === status.out && Date.now() - proof.at < (proof.ok ? PROVEN_MS : DOUBT_MS)) return proof.ok
  const usage = await said(binOf('claude-code'), ['-p', '/usage', '--output-format', 'json', '--no-session-persistence'], undefined, tmpdir(), 8_000)
  let ok = /Current (?:session|week)/.test(usage.out)
  if (!ok) { const again = await said(binOf('claude-code'), ['auth', 'status']); ok = signedIn(again) && !/"email":\s*null/.test(again.out) }
  proof = { of: status.out, at: Date.now(), ok }
  return ok
}
/** This machine: its name, system, engines with their versions and whether each is signed in (the answer itself, with the account in it, goes nowhere). */
export async function machine(agyHome?: string): Promise<Machine> {
  const engines = await Promise.all((Object.keys(BIN) as EngineId[]).map(async engine => {
    const home = engine === 'antigravity' ? agyHome : undefined
    const v = await said(binOf(engine), ['--version'], home), version = /\d+\.\d+[\w.-]*/.exec(v.out)?.[0]
    if (!v.ok || !version) return undefined
    // `auth login --claudeai` came in 2.1.79 (`auth` itself in 2.1.40): an older one cannot sign in or say it is signed in, so the window installs ours
    if (engine === 'claude-code' && version.localeCompare('2.1.79', 'en', { numeric: true }) < 0) return undefined
    const s = await said(binOf(engine), engine === 'antigravity' ? ['login', '--status'] : engine === 'codex' ? ['login', 'status'] : ['auth', 'status'], home)
    const plan = engine === 'codex' ? /using (?:an )?(ChatGPT|API)/.exec(s.out)?.[1] : /"subscriptionType":\s*"([a-z]+)"/.exec(s.out)?.[1] ?? (/"authMethod":\s*"api/.test(s.out) ? 'API' : undefined)
    const login = engine === 'claude-code' ? await claudeLogin(s) : signedIn(s)
    return { engine, version, login, ...(login && plan ? { plan: plan[0].toUpperCase() + plan.slice(1) } : {}) }
  }))
  const git = await (platform() === 'darwin' ? said('xcode-select', ['-p']) : said('git', ['--version']))   // a Mac's git with no tools behind it opens a window
  return { ...(git.ok ? {} : { noGit: gitBy() }), ...(isAdmin() ? { admin: true } : {}), host: hostname().slice(0, 80), os: `${{ darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[platform() as string] ?? platform()} ${release().split(/[-+]/)[0]}, ${arch()}`, engines: engines.filter(e => !!e), ...(existsSync('/.dockerenv') || existsSync('/run/.containerenv') ? { box: true } : {}) }
}

const ticks = () => cpus().reduce((s, c) => { const all = Object.values(c.times).reduce((a, b) => a + b, 0); return { all: s.all + all, idle: s.idle + c.times.idle } }, { all: 0, idle: 0 })
/** How busy the processors are, in percent, since the last asking. */
export function cpuMeter() {
  let was = ticks()
  return () => { const now = ticks(), all = now.all - was.all, idle = now.idle - was.idle; was = now; return all > 0 ? Math.round(100 * (1 - idle / all)) : 0 }
}
