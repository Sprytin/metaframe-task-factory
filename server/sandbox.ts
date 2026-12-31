/**
 * The agent's walls: every engine run goes through bubblewrap, so the agent sees the host read-only and none of what it
 * must not: the server's data folder (secret.key, sdlc.db with other tasks' run tokens, other tasks' worktrees), the
 * host user's home (keys, git credentials, other agents' transcripts), other processes (/proc of the server holds its
 * env). What it can write: its own work folder (and the repository's .git for the worktree), its run folder, a private
 * /tmp, and the engine's login folder, where everything but the login itself is covered up; the engine's sessions live
 * in a folder of the product's own, so a later step can resume them.
 * Off with SDLC_SANDBOX=off, or when bwrap is
 * missing: then the run says so in its config.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

export interface SandboxSpec {
  dataDir: string      // the server's data folder, hidden whole
  runDir: string       // this run's folder (mcp.json, the covers), writable
  appDir: string       // the server's code: the task MCP server and its node_modules, read-only
  configDir?: string   // the account's CLAUDE_CONFIG_DIR / CODEX_HOME; default ~/.claude / ~/.codex
  orgId?: string       // whose run: engine sessions are kept per org
  skills?: string      // the run's skills as the engine's own (server/engines.ts laySkills), read-only
}

// what stays visible in the engine's login folder; the rest is covered with an empty folder or file
const KEEP: Record<'claude-code' | 'codex', RegExp> = {
  'claude-code': /^(\.credentials\.json.*|policy-limits.*|remote-settings.*)$/,
  codex: /^(auth\.json|auth\.json\.lock|auth\.lock|installation_id|packages|\.tmp|tmp)$/,
}
const SESSIONS: Record<'claude-code' | 'codex', string> = { 'claude-code': 'projects', codex: 'sessions' }
// what the engine reads as its own instructions or settings when it runs on the host: one the run created there (the
// login folder is writable, for the login's own refresh) is removed when the run ends (sweepLogin)
const CONFIG: Record<'claude-code' | 'codex', RegExp> = {
  'claude-code': /^(CLAUDE(\.local)?\.md|settings(\.local)?\.json|\.claude\.json|\.mcp\.json|keybindings\.json|agents|commands|skills|plugins|hooks|output-styles|rules|statusline.*)$/i,
  codex: /^(config\.toml|AGENTS(\.override)?\.md|prompts|rules|skills|hooks|plugins)$/i,
}
const planted = new Map<string, { conf: string; engine: 'claude-code' | 'codex'; before: Set<string> }>()   // by run folder

let probed: boolean | undefined
/**
 * Runs go through bwrap only when SDLC_SANDBOX=on and bwrap may make namespaces here (it may not inside some
 * containers). Off by default: the walls stay here, tested, for when it comes back.
 */
export const sandboxReady = () => /^(on|1|true)$/i.test(process.env.SDLC_SANDBOX ?? '') && wallsWork()
/** Whether a session that has a shell only inside the walls (the project manager's) may have one: SDLC_SANDBOX=off says no. */
export function wallsWork(): boolean {
  if (/^(off|0|false)$/i.test(process.env.SDLC_SANDBOX ?? '')) return false
  if (probed === undefined) {
    try { execFileSync('bwrap', ['--ro-bind', '/', '/', '--unshare-pid', '--proc', '/proc', '--dev', '/dev', '--', 'true'], { stdio: 'ignore', timeout: 10_000 }); probed = true } catch { probed = false }
  }
  return probed
}

// what of the server's env a program it starts for an org gets: a shell's basics, proxies and CA, the engines' provider settings
const PASS_ENV = /^(PATH|LANG|LANGUAGE|LC_[A-Z]+|TERM|TZ|USER|LOGNAME|HOME|SHELL|NODE_EXTRA_CA_CERTS|SSL_CERT_(FILE|DIR)|(HTTPS?|NO|ALL)_PROXY|(https?|no|all)_proxy|ANTHROPIC_[A-Z_]+|OPENAI_[A-Z_]+|CODEX_[A-Z_]+|CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_[A-Z_]+|CLAUDE_CODE_SKIP_[A-Z_]+_AUTH|DISABLE_AUTOUPDATER)$/

/** The allowlisted part of the server's env (runtime audit, finding 4). SDLC_PASS_ENV adds name prefixes (tests: FAKE_). */
export function passEnv(engine = true): Record<string, string> {
  const env: Record<string, string> = {}
  const extra = (process.env.SDLC_PASS_ENV ?? '').split(',').map(x => x.trim()).filter(Boolean)
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && (PASS_ENV.test(k) || extra.some(x => k.startsWith(x)))) env[k] = v
  // a program that is not an engine (an MCP connector) gets no engine login or provider key
  if (!engine) for (const k of Object.keys(env)) if (/^(ANTHROPIC_|OPENAI_|CODEX_|CLAUDE_)/.test(k)) delete env[k]
  return env
}

const under = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith('/') ? dir : dir + '/')
const real = (p: string) => { try { return realpathSync(p) } catch { return undefined } }

function which(cmd: string, path: string): string | undefined {
  if (isAbsolute(cmd)) return real(cmd)
  for (const d of path.split(delimiter)) if (d && existsSync(join(d, cmd))) return real(join(d, cmd))
  return undefined
}

/** The folder a program is installed in: up from its bin/ (node) or versions/ (claude), else its own folder. */
function installRoot(file: string): string {
  const d = dirname(file)
  return /\/(bin|versions)$/.test(d) ? dirname(d) : d
}

/** The repository's .git folder (for a worktree, the main one it commits into, outside the work folder). */
export function gitCommonDir(cwd: string): string | undefined {
  try {
    const out = execFileSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim()
    return out || undefined
  } catch { return undefined }
}

/**
 * The folders outside a worktree that git writes for a commit on its branch and a fetch, for Codex's own sandbox. Not the
 * whole .git: its hooks and config, the other worktrees and every other branch stay read-only. Git makes its lock file
 * beside the branch, so the branch's folder has to be open: only one that holds no other branch is (runner.workspace
 * gives the task's branch such a folder). They are made here, because git drops the ones it has emptied.
 */
export function gitRoots(cwd: string): string[] {
  const ask = (...a: string[]) => { try { return execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() } catch { return '' } }
  const own = ask('rev-parse', '--absolute-git-dir'), git = gitCommonDir(cwd)
  if (!own || !git || own === git) return []   // no repository, or not a worktree: that .git is everyone's
  const branch = ask('symbolic-ref', '--quiet', 'HEAD'), folder = dirname(branch)
  const alone = folder.startsWith('refs/heads/') && ask('for-each-ref', '--format=%(refname)', folder) === branch
  const refs = [...(alone ? [folder] : []), 'refs/remotes']
  const roots = [own, ...['objects', 'refs/tags', ...refs, ...refs.map(r => `logs/${r}`)].map(d => join(git, d))]
  for (const d of roots) mkdirSync(d, { recursive: true })
  return roots
}

/**
 * What git runs or reads as settings in a repository, mounted read-only: a hook or a config line (core.fsmonitor, a
 * filter, core.sshCommand) written by an agent would run outside the walls at the next git command of the server or of
 * a person there. Covers the hooks and config of the repository, its worktrees (config.worktree) and its submodules.
 */
function gitCovers(git: string): string[] {
  const dirs = [git, ...sub(join(git, 'worktrees')), ...sub(join(git, 'modules'))]
  // git looks for hooks in <gitdir>/hooks by default: a missing one would be the agent's to create
  for (const d of [git, ...sub(join(git, 'modules'))]) try { mkdirSync(join(d, 'hooks'), { recursive: true }) } catch { /* a read-only repository */ }
  const paths = dirs.flatMap(d => [join(d, 'hooks'), join(d, 'config'), join(d, 'config.worktree'), join(d, 'commondir'), join(d, 'gitdir')])
  return paths.filter(p => existsSync(p)).flatMap(p => ['--ro-bind', p, p])
}
const sub = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => join(dir, d.name)) } catch { return [] } }

/**
 * What leads out of the walls though the disk is read-only: a socket answers all the same. Docker's and the user's
 * systemd start programs outside, and so does WSL for a Windows .exe; its drives are the host person's files.
 */
function doors(): string[] {
  const dns = real('/etc/resolv.conf')   // WSL keeps it in /mnt/wsl
  return [...['/mnt', '/media', '/run/user', '/run/WSL', '/run/docker', '/run/containerd', '/run/podman'].filter(d => existsSync(d)).flatMap(d => ['--tmpfs', d]),
    ...(existsSync('/run/docker.sock') ? ['--ro-bind', '/dev/null', '/run/docker.sock'] : []),
    ...(dns && under(dns, '/mnt') ? ['--ro-bind', dns, dns] : [])]
}

/**
 * The walls every program the server starts for an org sits in (an engine run, an MCP connector's probe): the host
 * read-only, no home, no server data, its own /tmp and process tree; only the programs it needs are mounted back.
 */
function baseArgs(bin: string, env: Record<string, string>, s: Pick<SandboxSpec, 'dataDir' | 'appDir'>): string[] {
  const home = homedir()
  const path = env.PATH ?? process.env.PATH ?? ''
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent', ...doors(), '--tmpfs', '/tmp', '--tmpfs', home]
  const data = resolve(s.dataDir)
  if (!under(data, home) && !under(data, '/tmp')) a.push('--tmpfs', data)
  const ro = (p: string | undefined) => { if (p && existsSync(p)) a.push('--ro-bind', p, p) }
  // the programs: PATH folders in the home, the engine, node (the task MCP server runs on it), the server's code
  for (const d of path.split(delimiter)) if (d && under(d, home)) ro(d)
  const engineBin = which(bin, path)
  if (engineBin) ro(installRoot(engineBin))
  ro(installRoot(real(process.execPath) ?? process.execPath))
  ro(s.appDir)
  // a checkout whose node_modules links to another checkout (git worktrees): its packages live outside the app folder
  const mods = join(s.appDir, 'node_modules'), modsReal = real(mods)
  if (modsReal && modsReal !== mods) ro(modsReal)
  const npm = join(home, '.npm')
  if (existsSync(npm)) a.push('--bind', npm, npm)   // npx-started connectors keep their package cache
  return a
}

/** bwrap's arguments for a connector's probe: the walls, and only its scratch folder writable. Ends in `--`. */
export function probeArgs(bin: string, cwd: string, env: Record<string, string>, s: Pick<SandboxSpec, 'dataDir' | 'appDir'>): string[] {
  return [...baseArgs(bin, env, s), '--bind', cwd, cwd, '--chdir', cwd, '--']
}

/** bwrap's arguments for this run, ending in `--`; the engine's command line follows. */
export function sandboxArgs(engine: 'claude-code' | 'codex' | 'antigravity', bin: string, cwd: string, env: Record<string, string>, s: SandboxSpec): string[] {
  const home = homedir()
  const data = resolve(s.dataDir)
  const a = baseArgs(bin, env, s)

  // the login folder, with everything but the login covered; sessions go to the product's own folder
  if (engine === 'antigravity') {
    const orgHome = join(data, 'agy', createHash('sha256').update(s.orgId!).digest('hex'))
    const own = s.configDir ?? orgHome   // a Google subscription's folder, or this computer's sign-in of the org
    const mine = join(home, '.gemini')   // the sign-in a person made in Antigravity itself
    if (env.HOME === own) a.push('--bind', own, own)
    else if (!s.configDir && (env.HOME ?? home) === home) { if (existsSync(mine)) a.push('--bind', mine, mine) }
    else throw new Error('Wrong Antigravity folder')
  } else loginArgs(a, engine, s, home, data)

  // the work: its folder, the run folder, the repository's .git a worktree commits into
  const git = gitCommonDir(cwd)
  a.push('--bind', cwd, cwd, '--bind', s.runDir, s.runDir)
  if (git) a.push('--bind', git, git, ...gitCovers(git))
  if (s.skills && existsSync(s.skills)) a.push('--ro-bind', s.skills, s.skills)
  a.push('--chdir', engine === 'antigravity' ? s.runDir : cwd, '--')
  return a
}

function loginArgs(a: string[], engine: 'claude-code' | 'codex', s: SandboxSpec, home: string, data: string) {
  const conf = s.configDir ?? join(home, engine === 'codex' ? '.codex' : '.claude')
  const refused = loginRefusal(conf, s)
  if (refused) throw new Error(refused)
  if (existsSync(conf)) {
    a.push('--bind', conf, conf)
    planted.set(s.runDir, { conf, engine, before: new Set(readdirSync(conf)) })
    const covers = join(s.runDir, 'covers')
    mkdirSync(covers, { recursive: true })
    let i = 0
    for (const name of readdirSync(conf)) {
      if (KEEP[engine].test(name) || name === SESSIONS[engine]) continue
      const p = join(conf, name)
      let dir = false
      try { dir = statSync(p).isDirectory() } catch { continue }
      if (dir) { a.push('--tmpfs', p); continue }
      const cover = join(covers, String(i++))
      writeFileSync(cover, name.endsWith('.json') ? '{}' : '', { mode: 0o600 })
      a.push('--bind', cover, p)
    }
    const shared = join(data, 'engine-sessions', engine, createHash('sha256').update(real(conf) ?? conf).digest('hex').slice(0, 16))
    const sessions = s.orgId ? join(shared + '-orgs', createHash('sha256').update(s.orgId).digest('hex').slice(0, 16)) : shared
    mkdirSync(sessions, { recursive: true, mode: 0o700 })
    a.push('--bind', sessions, join(conf, SESSIONS[engine]))
  }

}

/**
 * A login folder the run must not get: it is bound writable, so one that holds (or sits in) the server's data or code,
 * or holds the home folder, would hand the agent those. The person sees it on the task.
 */
export function loginRefusal(conf: string, s: Pick<SandboxSpec, 'dataDir' | 'appDir'>): string | undefined {
  const c = real(conf) ?? resolve(conf), home = real(homedir()) ?? homedir()
  // a sign-in made in the product has a folder of its own there (server/app.ts): that one and nothing around it
  const own = dirname(c) === join(real(s.dataDir) ?? resolve(s.dataDir), 'logins')
  for (const p of own ? [s.appDir] : [s.dataDir, s.appDir]) {
    const r = real(p) ?? resolve(p)
    if (under(c, r) || under(r, c)) return `The sign-in folder ${conf} is the server’s data or code or contains them: it cannot be given to an agent`
  }
  if (under(home, c)) return `The sign-in folder ${conf} contains the server’s home folder: it cannot be given to an agent`
  return undefined
}

/** For a run that outlives the server: what its login folder held before it, to be given back to `replant`. */
export const plantedIn = (runDir: string) => { const p = planted.get(runDir); return p && { ...p, before: [...p.before] } }
export const replant = (runDir: string, p: ReturnType<typeof plantedIn>) => { if (p) planted.set(runDir, { ...p, before: new Set(p.before) }) }

/** After a run: what it left in the login folder that the engine would read as settings or instructions on the host goes. */
export function sweepLogin(runDir: string): string[] {
  const p = planted.get(runDir)
  if (!p) return []
  planted.delete(runDir)
  let now: string[] = []
  try { now = readdirSync(p.conf) } catch { return [] }
  const gone = now.filter(n => !p.before.has(n) && CONFIG[p.engine].test(n))
  for (const n of gone) rmSync(join(p.conf, n), { recursive: true, force: true })
  return gone
}
