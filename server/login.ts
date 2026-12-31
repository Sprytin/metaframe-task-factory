import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineId as Engine } from './runtime-lib.ts'

/**
 * Signing an account in from the page. The product runs the engine's own sign-in in an empty folder and shows
 * what it prints: for Claude (`claude auth login`) the page to open, whose code comes back here; for ChatGPT
 * (`codex login --device-auth`) the page and a one-time code to enter there, and the CLI ends by itself. Nothing of the
 * login (token, email) ever leaves the CLI: it writes its credentials into the folder, and the server reads only the
 * page, the one-time code, the exit and a short message. The caller looks at whose account came in and moves the login
 * into the subscription's folder (app.ts): until then the account it had keeps working, and a closed, failed or refused
 * sign-in leaves nothing.
 *
 * One sign-in per account: a second start while one is under way gives the same page back. The old one was killed
 * instead, and its failed start killed the new one too, so opening the dialog (React runs an effect twice in
 * development) showed «Вход не начался».
 */
interface Pending { child: ChildProcess; engine: Engine; dir: string; out: string; missing?: string; exit?: number; waiters: Array<() => void>; timer: NodeJS.Timeout; page?: Promise<Page> }
export type Page = { url: string; code?: string }
/** `dir`: the folder with the finished login; the caller takes what it needs and calls `clear(dir)`. */
export type LoginEnd = { ok: true; dir: string } | { ok: false; error: string; again?: boolean }

const LIFE = { antigravity: 10 * 60_000, 'claude-code': 10 * 60_000, codex: 15 * 60_000 }
const URL_WAIT = 20_000, CODE_WAIT = 60_000
const INSTALL = { antigravity: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', 'claude-code': 'npm install -g @anthropic-ai/claude-code', codex: 'npm install -g @openai/codex' }
const NAME = { antigravity: 'Google', 'claude-code': 'Claude', codex: 'ChatGPT' }
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '')

/** The page (and, for ChatGPT, the one-time code) in what the CLI has printed so far. */
export function pageIn(engine: Engine, out: string): Page | undefined {
  if (engine === 'antigravity') {
    const url = /https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?\S+/.exec(out)?.[0]
    return url && out.includes('Paste the authorization code') ? { url } : undefined
  }
  if (engine === 'claude-code') { const url = /https:\/\/\S+\/oauth\/authorize\S*/.exec(out)?.[0]; return url ? { url } : undefined }
  const url = /https:\/\/auth\.openai\.com\/\S+/.exec(out)?.[0], code = /^\s*([A-Z0-9]{4}-[A-Z0-9]{4,6})\s*$/m.exec(out)?.[1]
  return url && code ? { url, code } : undefined
}

export class Logins {
  private live = new Map<string, Pending>()
  private root: string
  private own: boolean

  /** `own`: the sign-in is this machine's (server/runtime-acts.ts), so Claude keeps it where it always does. Codex drops the sign-in it had as a new one starts, so its new one is in the folder here too. */
  constructor(root: string, own = false) { this.root = root; this.own = own; this.clear(root) }   // sign-ins cut by a restart

  /** The sign-in under way for this account, or a new one (`again` drops the old one first): the page to open. */
  start(subId: string, engine: Engine, again = false, home?: string): Promise<Page> {
    const cur = this.live.get(subId)
    if (cur && !again && cur.exit === undefined && cur.engine === engine && cur.page) return cur.page
    this.stop(subId)
    const dir = join(this.root, randomBytes(9).toString('hex'))
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const [cmd, args, env] = engine === 'antigravity'
      ? [process.env.SDLC_AGY_BIN || 'agy', ['login', '--no-browser'], { HOME: home ?? dir }]
      : engine === 'codex'
      ? [process.env.SDLC_CODEX_BIN || 'codex', ['login', '--device-auth'], { CODEX_HOME: dir }]
      : [process.env.SDLC_CLAUDE_BIN || 'claude', ['auth', 'login', '--claudeai'], { CLAUDE_CONFIG_DIR: dir }]
    const child = spawn(cmd, args, { cwd: dir, env: { ...process.env, ...this.own && engine === 'claude-code' ? {} : env, BROWSER: 'true' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const p: Pending = { child, engine, dir, out: '', waiters: [], timer: setTimeout(() => this.drop(subId, p), LIFE[engine]) }
    const wake = () => { for (const w of p.waiters.splice(0)) w() }
    const take = (c: Buffer) => { p.out = (p.out + plain(String(c))).slice(-20_000); wake() }
    child.stdin!.on('error', () => { /* the CLI ended before it read the code: its exit says so */ })
    child.stdout!.on('data', take); child.stderr!.on('data', take)
    // no CLI on this machine: say so, not the system's words
    child.on('error', e => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') p.missing = `${NAME[engine]} is not installed where MetaFrame runs. Install it there: ${INSTALL[engine]}`
      else p.out += `\n${e.message}`
      p.exit = -1; wake()
    })
    child.on('close', code => { p.exit = code ?? -1; clearTimeout(p.timer); wake() })
    this.live.set(subId, p)
    p.page = this.page(subId, p)
    return p.page
  }

  private async page(subId: string, p: Pending): Promise<Page> {
    const found = await this.until(p, () => !!pageIn(p.engine, p.out) || p.exit !== undefined, URL_WAIT)
    const page = pageIn(p.engine, p.out)
    if (page) return page
    this.drop(subId, p)
    throw new Error(found ? `Sign-in did not start: ${p.missing || lastLine(p.out) || 'the sign-in program ended'}` : `${NAME[p.engine]} did not show the sign-in page in 20 seconds`)
  }

  /** Hands Claude the page's code (`again`: that sign-in is over, a new one is needed); resolves when the CLI is done. Also answers «done» when the browser finished it alone. */
  async code(subId: string, code: string): Promise<LoginEnd> {
    const p = this.live.get(subId)
    if (!p) return { ok: false, again: true, error: 'Sign-in has expired: start again' }
    const said = await this.enter(subId, code)
    if (said) return this.live.get(subId) === p ? { ok: false, error: said } : { ok: false, again: true, error: said }
    return this.ended(subId, p, 'The code did not fit or is out of date: start again and paste the new code')
  }

  /** Types the code in; what the CLI has against it, or nothing once the CLI has ended. */
  async enter(subId: string, code: string): Promise<string | undefined> {
    const p = this.live.get(subId)
    if (!p || p.exit !== undefined) return
    // the page's code is «code#state»; a part of it makes the CLI ask again instead of failing
    if (p.engine === 'claude-code' && !/^\S+#\S+$/.test(code.trim())) return 'Copy the whole code, together with the # in the middle'
    const mark = p.out.length
    p.child.stdin!.write(code.trim() + '\n')
    // the CLI either ends, or says something and waits for another try: then the sign-in stays open for it
    await this.until(p, () => p.exit !== undefined || !!lastLine(p.out.slice(mark)), CODE_WAIT)
    if (p.exit === undefined && lastLine(p.out.slice(mark))) await this.until(p, () => p.exit !== undefined, 3000)
    if (p.exit !== undefined) return
    const said = lastLine(p.out.slice(mark))
    if (said) return p.engine === 'antigravity' ? 'Check the Google code' : said
    this.drop(subId, p); return 'The engine did not answer in a minute: start again'
  }

  /** Waits until the sign-in ends by itself (ChatGPT's does); `undefined` while it is still open after `ms`. */
  async wait(subId: string, ms: number): Promise<LoginEnd | undefined> {
    const p = this.live.get(subId)
    if (!p) return { ok: false, again: true, error: 'Sign-in has expired: start again' }
    await this.until(p, () => p.exit !== undefined, ms)
    return p.exit === undefined ? undefined : this.ended(subId, p, 'The code was not entered or is out of date: start again')
  }

  private ended(subId: string, p: Pending, why: string): LoginEnd {
    if (this.live.get(subId) === p) this.live.delete(subId)
    if (p.exit === 0) return { ok: true, dir: p.dir }
    this.clear(p.dir)
    return { ok: false, again: true, error: why }
  }

  /** Ends the sign-in under way, if there is one. */
  stop(subId: string) {
    const p = this.live.get(subId)
    if (p) this.drop(subId, p)
  }

  /** Ends this very sign-in, never a newer one of the same account. */
  private drop(subId: string, p: Pending) {
    if (this.live.get(subId) === p) this.live.delete(subId)
    clearTimeout(p.timer)
    if (p.exit !== undefined) return this.clear(p.dir)
    p.child.once('close', () => this.clear(p.dir))
    p.child.kill('SIGTERM')
  }

  clear(dir: string) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* the next start of the server clears it */ } }

  stopAll() { for (const id of [...this.live.keys()]) this.stop(id) }

  private until(p: Pending, ok: () => boolean, ms: number): Promise<boolean> {
    return new Promise(resolve => {
      if (ok()) return resolve(true)
      const t = setTimeout(() => resolve(false), ms)
      const check = () => { if (ok()) { clearTimeout(t); resolve(true) } else p.waiters.push(check) }
      p.waiters.push(check)
    })
  }
}

/** The CLI's last words, without anything that looks like an address or a secret. */
function lastLine(s: string): string {
  const lines = s.split('\n').map(l => l.trim()).filter(l => l && !/https?:\/\/|token|sk-ant/i.test(l) && !/^Paste code/i.test(l))
  return (lines.at(-1) ?? '').slice(0, 300)
}
