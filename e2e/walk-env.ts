/**
 * An isolated instance for an agent-driven walk: server :5292 on a temp SDLC_DATA, vite :5291
 * proxying to it, a tiny git repo. Runs until SIGTERM/SIGINT, then removes its temp dir.
 * WALK_BUILT=1: the server gives the built UI (npm run build) itself, as people get it, with its security headers; no vite.
 * Sign-ins are on the page, as on our own servers; SDLC_SIGN_IN=0: as in a new installation.
 * Run: node e2e/walk-env.ts   (WALK_KEEP=1 keeps the temp dir; WALK_API_PORT / WALK_WEB_PORT override the ports)
 */
import './ru.ts'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reapAfterMe } from './reap.ts'

const root = new URL('..', import.meta.url).pathname
const built = !!process.env.WALK_BUILT, WEB = Number(process.env.WALK_WEB_PORT ?? 5291), API = built ? WEB : Number(process.env.WALK_API_PORT ?? 5292)
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-walk-'))
const data = join(tmp, 'data'), repo = join(tmp, 'repo')
const procs: ChildProcess[] = []
reapAfterMe(data, process.env.WALK_KEEP ? '' : tmp)
writeFileSync(join(tmp, process.env.WALK_KEEP ? 'keep' : 'pid'), String(process.pid))
// walks killed together with their watcher (the end of an agent's run ends both): their folders go with the next walk
for (const d of readdirSync(tmpdir()).filter(d => /^sdlc-walk-(admin-|bin-)?[A-Za-z0-9]{6}$/.test(d)).map(d => join(tmpdir(), d))) try {
  if (d === tmp || existsSync(join(d, 'keep'))) continue
  const pid = existsSync(join(d, 'pid')) ? Number(readFileSync(join(d, 'pid'), 'utf8')) : 0
  // without a number: from before this was written, or another walk this very moment
  if (pid ? existsSync(`/proc/${pid}`) : Date.now() - statSync(d).mtimeMs < 86_400_000) continue
  rmSync(d, { recursive: true, force: true })
} catch { /* another walk took it first */ }

function git(...args: string[]) { return execFileSync('git', ['-c', 'user.name=walk', '-c', 'user.email=walk@example.com', ...args], { cwd: repo, encoding: 'utf8' }) }
mkdirSync(repo, { recursive: true })
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'add.js'), 'export function add(a, b) {\n  return a - b\n}\n')
writeFileSync(join(repo, 'README.md'), '# tiny\n\n`add(a, b)` returns the sum of a and b.\n')
git('add', '-A'); git('commit', '-qm', 'init')

async function up(url: string, ms = 40_000) {
  const end = Date.now() + ms
  while (Date.now() < end) { try { if ((await fetch(url)).ok) return } catch { /* not yet */ } await new Promise(r => setTimeout(r, 300)) }
  throw new Error(`${url} did not come up`)
}
let stopping = false
async function cleanup() {
  if (stopping) return; stopping = true
  // SIGINT ends its agents too, a restart (SIGTERM) leaves them at work
  if (server.exitCode === null && server.signalCode === null) { const gone = new Promise(r => server.once('exit', r)); server.kill('SIGINT'); await gone }
  for (const p of procs) { try { p.pid && process.kill(-p.pid) } catch { /* not a group */ } try { p.kill('SIGTERM') } catch { /* gone */ } }
  if (!process.env.WALK_KEEP) rmSync(tmp, { recursive: true, force: true })
  process.exit(0)
}
process.on('SIGTERM', cleanup); process.on('SIGINT', cleanup)

let server: ChildProcess
function startServer() {
  server = spawn(process.execPath, ['server/main.ts'], { cwd: root, env: { SDLC_SIGN_IN: '1', ...process.env, SDLC_PORT: String(API), SDLC_DATA: data, SDLC_STATIC: built ? join(root, 'dist') : '' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  server.stdout!.on('data', d => process.stdout.write(`server: ${d}`)); server.stderr!.on('data', d => process.stdout.write(`server! ${d}`))
  procs.push(server)
}
startServer()
// `kill -USR2 <walk-env pid>` restarts only the server on the same data dir (to check that data survives a restart);
// WALK_DOWN_MS keeps it down that much longer, so that a page is sure to ask meanwhile
process.on('SIGUSR2', async () => {
  const old = server; try { old.pid && process.kill(-old.pid) } catch { /* gone */ }
  await new Promise(r => old.once('exit', r)); console.log('WALK_SERVER_DOWN'); await new Promise(r => setTimeout(r, Number(process.env.WALK_DOWN_MS ?? 0))); startServer(); await up(`http://127.0.0.1:${API}/api/health`); console.log('WALK_SERVER_RESTARTED')
})
if (!built) procs.push(spawn(join(root, 'node_modules/.bin/vite'), ['--port', String(WEB), '--strictPort'], { cwd: root, env: { ...process.env, SDLC_PORT: String(API), VITE_DEMO: '1' }, stdio: 'ignore', detached: true }))
await up(`http://127.0.0.1:${API}/api/health`); await up(`http://localhost:${WEB}`)
console.log(`WALK_READY url=http://localhost:${WEB} api=http://127.0.0.1:${API} repo=${repo} data=${data}`)
// the script that started this one may be killed (`timeout`, a stopped agent) without a word: it ends its own server, vite and agents then,
// or they stay in the scope of the run that began it until systemd's limit
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) void cleanup() }, 1000)
