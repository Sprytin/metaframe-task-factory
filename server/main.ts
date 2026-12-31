import { execFileSync } from 'node:child_process'
import { homedir, totalmem } from 'node:os'
import { delimiter, join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { dataHome, keeperFromEnv } from './env.ts'
import { googleFromEnv } from './google.ts'
import { noteServer } from './prod.ts'

/**
 * Entry point. Settings come from the environment:
 *   SDLC_PORT (5182), SDLC_HOST (127.0.0.1), SDLC_DATA (~/.local/share/metaframe-task-factory), SDLC_MAX_RUNS (by memory),
 *   SDLC_STATIC (the built UI, default dist/ when it exists), SDLC_SECURE_COOKIE (1 behind https),
 *   SDLC_SECRET_KEY (base64 32 bytes; else a key file in the data folder), SDLC_OPEN_SIGNUP (1: anyone may sign up;
 *   default the first account, then invited addresses), SDLC_TRUST_PROXY (1 behind a reverse proxy),
 *   SDLC_TELEGRAM_API / SDLC_GITHUB_API (the input channels' outside addresses; the public ones by default),
 *   SDLC_LEGAL_NAME, SDLC_LEGAL_COUNTRY, SDLC_LEGAL_EMAIL (who keeps the server for others: all three open /terms and /privacy).
 *   SDLC_AGENTS_SLICE (deploy/sdlc-agents.slice): under systemd, where the agents run, outside this service, so that they
 *   outlive its restart; LISTEN_FDS from deploy/sdlc-server.socket: the port stays open meanwhile.
 *   SDLC_SIGN_IN (1: sign-ins on the page, many accounts of one service, pools; 0: only the sign-ins made in the programs themselves;
 *   default 0, and 1 where accounts were signed in on the page before), SDLC_TERMINAL (the program that opens a terminal window with
 *   the script it is given; off: none, the page shows the command).
 *   Schedules fire in this process's local time zone (TZ).
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
// The machine's own guard until a person sets another number in «Рантаймы» (Runner.hereSlots): a run with its checks takes about 1 GB, and the
// agents' memory cap counts when there is one.
const slice = process.env.SDLC_AGENTS_SLICE
const cap = () => { try { return Number(execFileSync('systemctl', ['--user', 'show', slice!, '-p', 'MemoryHigh', '--value'], { encoding: 'utf8', timeout: 5000 })) || Infinity } catch { return Infinity } }
const maxRuns = process.env.SDLC_MAX_RUNS ? Number(process.env.SDLC_MAX_RUNS) : Math.max(1, Math.floor(Math.min(slice ? cap() : process.constrainedMemory() || Infinity, totalmem() / 2) / 2 ** 30))
const fd = process.env.LISTEN_FDS && Number(process.env.LISTEN_PID) === process.pid ? 3 : undefined
for (const k of ['LISTEN_FDS', 'LISTEN_PID', 'LISTEN_FDNAMES']) delete process.env[k]
const dataDir = process.env.SDLC_DATA ?? dataHome()
process.env.PATH = [join(dataDir, 'here', 'engines', 'bin'), process.env.PATH, join(homedir(), '.local', 'bin')].join(delimiter)   // the last: where the engines' own installers put them
mkdirSync(homedir(), { recursive: true })   // in Docker it is in the data volume (Dockerfile)
const google = googleFromEnv(process.env, dataDir)
const app = createApp({
  fd,
  port: Number(process.env.SDLC_PORT ?? 5182),
  host: process.env.SDLC_HOST ?? '127.0.0.1',
  dataDir,
  maxRuns,
  boxes: process.env.SDLC_BOXES_SOCKET,
  staticDir: process.env.SDLC_STATIC ?? (existsSync(dist) ? dist : undefined),
  secureCookie: process.env.SDLC_SECURE_COOKIE === '1',
  openSignup: process.env.SDLC_OPEN_SIGNUP === '1',
  trustProxy: process.env.SDLC_TRUST_PROXY === '1',
  google,
  legal: keeperFromEnv(process.env),
  backups: process.env.SDLC_BACKUPS,
  channels: { telegramApi: process.env.SDLC_TELEGRAM_API, githubApi: process.env.SDLC_GITHUB_API },
  log: s => console.log(`${new Date().toISOString()} ${s}`),
})
// a bug must not leave a half-alive server: log it and exit, the service manager starts it again and owed runs resume
process.on('uncaughtException', e => { console.error(`${new Date().toISOString()} uncaught: ${e?.stack ?? e}`); process.exit(1) })
process.on('unhandledRejection', e => { console.error(`${new Date().toISOString()} unhandled rejection: ${(e as Error)?.stack ?? e}`) })
await app.listen().catch(e => {
  if (e.code !== 'EADDRINUSE') throw e
  console.error(`Port ${process.env.SDLC_PORT ?? 5182} is taken by another program. Choose another one: SDLC_PORT=5190 npm start`)
  process.exit(1)
})
if (google) noteServer(dataDir, 'start')   // «Админка» is only there with Google
console.log(`${new Date().toISOString()} sdlc server on http://${process.env.SDLC_HOST ?? '127.0.0.1'}:${process.env.SDLC_PORT ?? 5182}, at most ${app.runner.hereSlots} agents at once`)
// a restart leaves the agents at work for the next server; Ctrl+C in a terminal ends them too
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { if (google) noteServer(dataDir, 'stop'); app.close(sig === 'SIGINT').finally(() => process.exit(0)) })
