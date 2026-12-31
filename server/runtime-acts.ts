/**
 * What a runtime does on its machine besides work: put Git or an engine there, update it, sign it
 * in. The server sends only a name from ACTS; what stands behind a name is written here and nowhere else. Everything goes
 * into the runtime's own folder under the same user, from the official registry; nothing asks for a password. A sign-in is
 * the engine's own, in its own folder on this machine: only the page to open and the outcome are told.
 */
import { execFile, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Logins } from './login.ts'
import { put, type Put } from './runtime-own.ts'
import { binOf, gitBy, isAdmin, type Act, type ActNews, type EngineId, type GitBy } from './runtime-lib.ts'

const REGISTRY = 'https://registry.npmjs.org/', PKG = { 'claude-code': '@anthropic-ai/claude-code', codex: '@openai/codex' }
// Only official metadata is read. A failed lookup leaves the update status unknown.
let releases: { until: number; data: Promise<Record<string, string>> } | undefined
export function latestVersions() {
  if (releases && releases.until > Date.now()) return releases.data
  const sources = { 'claude-code': REGISTRY + PKG['claude-code'] + '/latest', codex: REGISTRY + PKG.codex + '/latest',
    antigravity: 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json' }
  const data = Promise.all(Object.entries(sources).map(async ([engine, url]) => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) })
      const version = r.ok && (await r.json()).version
      if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) return [engine, version]
    } catch { /* offline */ }
  })).then(rows => Object.fromEntries(rows.filter(row => !!row)))
  releases = { until: Date.now() + 30 * 60_000, data }
  return data
}
const GIT: Partial<Record<GitBy, string[][]>> = {
  apt: [['apt-get', 'update', '-q'], ['apt-get', 'install', '-y', '-q', '--no-install-recommends', 'git', 'ca-certificates']],
  dnf: [['dnf', 'install', '-y', 'git']], apk: [['apk', 'add', 'git']], zypper: [['zypper', '-n', 'install', 'git']], pacman: [['pacman', '-Sy', '--noconfirm', 'git']],
}
const LIMIT = 15 * 60_000
export const ENGINES_DIR = 'engines'

const says = (bin: string) => new Promise<boolean>(ok => { execFile(bin, ['--version'], { timeout: 30_000 }, e => ok(!e)) })
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/[\r\n]+/).map(l => l.trim()).filter(Boolean)

export class Acts {
  private root: string
  private logins: Logins
  private queue: Promise<unknown> = Promise.resolve()   // one installer at a time
  installing = 0
  constructor(root: string) { mkdirSync(root, { recursive: true, mode: 0o700 }); this.root = root; this.logins = new Logins(join(root, 'sign-in'), true) }

  /** Does one action; `tell` hears how it goes, the returned word is its end. */
  async run(id: string, act: Act, tell: (n: ActNews) => void, home?: string, thing?: Put): Promise<ActNews> {
    if (act.startsWith('put:')) try { put(act.split(':')[1] as EngineId, thing!); return { state: 'ok' } } catch (e) { return { state: 'fail', error: (e as Error).message } }
    const [what, x] = act.split(':') as ['install' | 'update' | 'login', 'git' | EngineId]
    if (what === 'login') return this.signIn(id, x as EngineId, tell, home)
    this.installing++
    const mine = this.queue.then(() => { tell({ state: 'run' }); return x === 'git' ? this.git(tell) : this.engine(x, tell) })
    this.queue = mine.catch(() => {})
    try { await mine; return { state: 'ok' } } catch (e) { return { state: 'fail', error: (e as Error).message } } finally { this.installing-- }
  }

  private async engine(e: EngineId, tell: (n: ActNews) => void) {
    if (e === 'antigravity') {
      // Google's installer skips an existing binary. Verify a fresh copy before replacing it.
      const stage = mkdtempSync(join(this.root, 'agy-')), installer = join(stage, 'install.sh'), bin = join(this.root, ENGINES_DIR, 'bin')
      try {
        await this.exec(['curl', '-fsSL', 'https://antigravity.google/cli/install.sh', '-o', installer], tell)
        await this.exec(['bash', installer, '--dir', stage], tell, stage)
        if (!await says(join(stage, 'agy'))) throw new Error('Antigravity does not start on this system')
        mkdirSync(bin, { recursive: true })
        renameSync(join(stage, 'agy'), join(bin, 'agy'))
      } finally { rmSync(stage, { recursive: true, force: true }) }
    } else {
      const scope = PKG[e].split('/')[0]
      await this.exec(['npm', 'install', '--global', '--prefix', join(this.root, ENGINES_DIR), '--registry', REGISTRY, `--${scope}:registry=${REGISTRY}`, '--no-audit', '--no-fund', '--loglevel', 'http', `${PKG[e]}@latest`], tell)
    }
    if (!await says(binOf(e))) throw new Error('Installed, but does not start on this system')
  }
  private async git(tell: (n: ActNews) => void) {
    const steps = GIT[gitBy()]
    if (!steps || !isAdmin()) throw new Error('Administrator rights are needed')
    for (const s of steps) await this.exec(s, tell)
  }
  private exec(cmd: string[], tell: (n: ActNews) => void, home?: string): Promise<void> {
    return new Promise((ok, no) => {
      const c = spawn(cmd[0], cmd.slice(1), { cwd: this.root, env: { ...process.env, ...(home && { HOME: home }), DEBIAN_FRONTEND: 'noninteractive' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: LIMIT })
      let tail: string[] = []
      const take = (b: Buffer) => { const l = clean(String(b)); if (!l.length) return; tail = [...tail, ...l].slice(-40); tell({ state: 'run', line: l.at(-1) }) }
      c.stdout.on('data', take); c.stderr.on('data', take)
      c.on('error', e => no(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? `The computer has no ${cmd[0]}` : e.message)))
      c.on('close', (code, signal) => {
        if (code === 0) return ok()
        const why = tail.map(l => /^(?:npm (?:error|ERR!)|E:|error:)\s*(.+)/i.exec(l)?.[1]).filter(l => l && !/^(code|errno|syscall|path) |complete log/.test(l))
        no(new Error(signal ? 'It did not finish in 15 minutes' : why.slice(0, 2).join(' ') || tail.at(-1) || `${cmd[0]}: code ${code}`))
      })
    })
  }

  private async signIn(id: string, e: EngineId, tell: (n: ActNews) => void, home?: string): Promise<ActNews> {
    try {
      if (home) mkdirSync(home, { recursive: true, mode: 0o700 })
      tell({ state: 'run', page: await this.logins.start(id, e, false, home) })
      for (;;) {
        const r = await this.logins.wait(id, 60_000)
        if (!r) continue
        if (r.ok) {
          if (e === 'codex') {   // in place of the old one only now, whole
            const home = process.env.CODEX_HOME || join(homedir(), '.codex'), to = join(home, 'auth.json')
            mkdirSync(home, { recursive: true, mode: 0o700 }); copyFileSync(join(r.dir, 'auth.json'), `${to}.new`); renameSync(`${to}.new`, to)
          }
          this.logins.clear(r.dir); return { state: 'ok' }
        }
        return { state: 'fail', error: e !== 'codex' ? 'The code did not fit or is out of date: start again' : r.error }
      }
    } catch (x) { return { state: 'fail', error: (x as Error).message } }
  }
  /** The code a person pasted: to the engine and nowhere else. What is wrong with it is told; a finished sign-in is told by `run`. */
  async code(id: string, code: string, tell: (n: ActNews) => void) {
    const r = await this.logins.enter(id, code)
    if (r) tell({ state: 'run', said: r.split(code.trim()).join('…') })
  }
  stop(id: string) { this.logins.stop(id) }
  stopAll() { this.logins.stopAll() }
}
