import { tr, rec } from './lang.ts'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { Store } from './store.ts'
import { accountKeyOf, configDirOf, engineOf, hasLogin, oauthOf, pageLogin, type Sub } from './accounts.ts'
import { passEnv } from './sandbox.ts'
import { goodZone, whenOf } from '../src/start-at.ts'

/**
 * A plan's limits read from its own login at no token cost: Claude's OAuth usage endpoint with the login's own token, Codex's app-server
 * `account/rateLimits/read`. Where a person signs in to the programs themselves (`pageLogin`), Claude's are what `claude -p /usage`
 * prints: no token is read and nothing is asked past the program. No model is called. Reads are kept per login folder for `TTL_MS`, so subs on one folder
 * and pages opened many times share one read. The account's id, hashed, is kept as `accountKey`: a sign-in into an
 * account that another subscription of the org already has is refused by it (app.ts).
 */
export interface Reading {
  limit5h?: number; reset5hAt?: number; limitWeek?: number; resetWeekAt?: number; limitWeekMins?: number
  accountKey?: string; error?: string; at: number
  /** The service could not be asked now (no network, a 429, a 5xx, a timeout): says nothing about the login, so known numbers stay. */
  pause?: boolean
}

const TTL_MS = Number(process.env.SDLC_USAGE_TTL_MS ?? 120_000)
const BACKOFF_MS = 10 * 60_000
/** A read that found no network (the PC has just booted, 2026-12-12 05:46Z) is tried again this soon, not at the next tick. */
const RETRY_MS = 30_000
const OFFLINE = () => tr('server.usage.no_connection_to_the_limits')
const LATE = () => tr('server.usage.codex_did_not_answer_in')
const TICK_MS = 10 * 60_000
const TIMEOUT_MS = 30_000
const DAY_MINS = 24 * 60

const left = (usedPct: unknown) => typeof usedPct === 'number' && Number.isFinite(usedPct) ? Math.max(0, Math.min(100, Math.round(100 - usedPct))) : undefined
const ms = (v: unknown) => typeof v === 'number' && v > 0 ? (v < 1e12 ? v * 1000 : v) : typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : undefined

/** Claude's `/api/oauth/usage`: five_hour / seven_day with utilization (percent used) and resets_at. */
export function parseClaudeUsage(d: any): Omit<Reading, 'at'> {
  const out: Omit<Reading, 'at'> = {}
  const win = (w: any) => w && typeof w === 'object' ? { left: left(w.utilization), at: ms(w.resets_at) } : undefined
  const five = win(d?.five_hour), week = win(d?.seven_day)
  // a window with no use yet comes back empty: all of it is left
  out.limit5h = five?.left ?? 100; if (five?.at) out.reset5hAt = five.at
  out.limitWeek = week?.left ?? 100; if (week?.at) out.resetWeekAt = week.at
  return out
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** «Jan 2, 2027, 4pm (Asia/Jakarta)», «Dec 31, 1am (…)», «4:59pm (…)»: the moment, the nearest one to come where the day or the year is left out. */
function resetAt(text: string, now: number): number | undefined {
  const m = /^(?:([a-z]{3})[a-z]* (\d{1,2})(?:, (\d{4}))?,? (?:at )?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm) \(([\w/+-]+)\)/i.exec(text)
  if (!m || !goodZone(m[7])) return undefined
  const two = (n: number) => String(n).padStart(2, '0'), time = `${two(Number(m[4]) % 12 + (m[6].toLowerCase() === 'pm' ? 12 : 0))}:${m[5] ?? '00'}`
  if (!m[1]) return whenOf(time, now, m[7])
  const of = (year: number) => whenOf(`${year}-${two(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${two(Number(m[2]))} ${time}`, now, m[7])
  const year = new Date(now).getUTCFullYear(), at = of(Number(m[3] ?? year))
  return !m[3] && at !== undefined && at < now - DAY_MINS * 60_000 ? of(year + 1) : at
}

/** What `claude -p /usage` prints. A line it does not have, or has in other words, is a number nobody shows. */
export function parseClaudeText(text: string, now = Date.now()): Omit<Reading, 'at'> {
  const out: Omit<Reading, 'at'> = {}
  const win = (name: RegExp) => { const l = text.split('\n').find(x => name.test(x)), used = /: (\d+(?:\.\d+)?)% used/.exec(l ?? '')?.[1]; return used === undefined ? undefined : { left: left(Number(used)), at: resetAt(/resets (.+)$/.exec(l!)?.[1] ?? '', now) } }
  const five = win(/^\s*Current session: /), week = win(/^\s*Current week \(all models\): /)
  if (five) { out.limit5h = five.left; if (five.at) out.reset5hAt = five.at }
  if (week) { out.limitWeek = week.left; if (week.at) out.resetWeekAt = week.at }
  return out
}

/** Codex's `account/rateLimits/read`: windows with usedPercent, windowDurationMins and resetsAt; a day or less is the 5-hour one. */
export function parseCodexUsage(d: any): Omit<Reading, 'at'> {
  const out: Omit<Reading, 'at'> = {}
  const rl = d?.rateLimits ?? d
  for (const w of [rl?.primary, rl?.secondary]) {
    if (!w || typeof w !== 'object') continue
    const l = left(w.usedPercent), mins = typeof w.windowDurationMins === 'number' ? w.windowDurationMins : undefined, at = ms(w.resetsAt)
    if (l === undefined) continue
    if (mins !== undefined && mins <= DAY_MINS) { out.limit5h = l; if (at) out.reset5hAt = at }
    else { out.limitWeek = l; if (at) out.resetWeekAt = at; if (mins) out.limitWeekMins = mins }
  }
  return out
}

export class Usage {
  private store: Store
  private log: (s: string) => void
  private cache = new Map<string, Reading>()
  private running = new Map<string, Promise<Reading>>()
  private timer?: NodeJS.Timeout
  private boot?: NodeJS.Timeout
  private retry?: NodeJS.Timeout
  private cliRefreshBroken = false
  private renewing = new Map<string, Promise<void>>()
  constructor(store: Store, log: (s: string) => void) { this.store = store; this.log = log }

  get enabled() { return process.env.SDLC_USAGE !== 'off' }

  /** Reads every login shortly after start (a restart must not leave hours-old numbers up), then every TICK_MS. */
  start() {
    if (!this.enabled) return
    const tick = () => void this.refreshAll().then(rs => {
      clearTimeout(this.retry)
      if (rs.some(r => r?.error === OFFLINE())) { this.retry = setTimeout(tick, RETRY_MS + 1_000); this.retry.unref() }
    }).catch(e => this.log(`tick: ${(e as Error).message}`))
    this.boot = setTimeout(tick, 5_000); this.boot.unref()
    this.timer = setInterval(tick, TICK_MS); this.timer.unref()
  }
  stop() { clearTimeout(this.boot); clearTimeout(this.retry); clearInterval(this.timer) }

  /** A new sign-in in this folder: what was read before it belongs to the old one. */
  forget(provider: string, dir?: string) { this.cache.delete(`${engineOf(provider)}|${dir ?? ''}`) }

  async refreshAll() { return Promise.all((this.store.all('subscriptions') as Sub[]).map(s => this.refresh(s).catch(() => undefined))) }

  /** Reads this sub's login (or takes the read of the last `TTL_MS`) and writes the numbers onto every sub of that login. */
  async refresh(sub: Sub, fresh = false): Promise<Reading | undefined> {
    if (!this.enabled || sub.kind !== 'plan') return undefined
    const engine = engineOf(sub.provider)
    if (!engine || engine === 'antigravity') return undefined   // Google's limits are not read yet
    if (!hasLogin(sub) || !pageLogin() && sub.status === 'attention') return undefined   // nobody signed in: the status says so
    const dir = configDirOf(sub)
    const k = `${engine}|${dir ?? ''}`
    const hit = this.cache.get(k), now = Date.now()
    // «Проверить» asks again unless the last read is under 30 s old (the endpoint answers 429 to fast repeats); a 429 waits its back-off whoever asks
    const maxAge = hit?.error?.includes('429') ? BACKOFF_MS : fresh || hit?.error === OFFLINE() ? RETRY_MS : TTL_MS
    let r: Reading
    if (hit && now - hit.at < maxAge) r = hit
    else {
      let p = this.running.get(k)
      if (!p) {
        p = (engine === 'claude-code' ? this.readClaude(dir) : this.readCodex(dir))
          .catch(e => ({ error: (e as Error).message.slice(0, 200), pause: (e as Error).message === OFFLINE(), at: Date.now() }) as Reading)
          .then(x => { this.cache.set(k, x); this.log(`read ${engine} ${dir ?? 'default login'}: ${x.error ? `failed: ${x.error}` : `5h ${x.limit5h ?? '-'}% week ${x.limitWeek ?? '-'}% account ${x.accountKey ?? '?'}`}`); return x })
          .finally(() => this.running.delete(k))
        this.running.set(k, p)
      }
      r = await p
    }
    this.write(engine, dir, r)
    return r
  }

  private write(engine: string, dir: string | undefined, r: Reading) {
    for (const s of this.store.all('subscriptions') as Sub[]) {
      if (s.kind !== 'plan' || engineOf(s.provider) !== engine || configDirOf(s) !== dir) continue
      if (!hasLogin(s)) continue
      const cur = s as Sub & Partial<Reading> & { usageError?: string }
      // a pause is not a broken login: the last numbers stay, with their age; only a sub never read says why it has none
      if (r.error) { if (!(r.pause && cur.usageAt) && cur.usageError !== r.error) this.store.patch('subscriptions', s.id, { usageError: r.error }, 'server'); continue }
      const next: Record<string, unknown> = { limit5h: r.limit5h, reset5hAt: r.reset5hAt, limitWeek: r.limitWeek, resetWeekAt: r.resetWeekAt, limitWeekMins: r.limitWeekMins, accountKey: r.accountKey ?? cur.accountKey, usageError: undefined }   // an id not reported this time keeps the known one
      const same = Object.entries(next).every(([f, v]) => (cur as Record<string, unknown>)[f] === v) && Number(cur.usageAt ?? 0) >= r.at
      if (!same) this.store.patch('subscriptions', s.id, { ...next, usageAt: r.at }, 'server')
    }
  }

  // --- Claude ---

  private async readClaude(dir: string | undefined): Promise<Reading> {
    if (!pageLogin()) {
      const said = await this.cliUsage()
      return said === undefined ? { error: tr('server.usage.claude_did_not_tell_its'), pause: true, at: Date.now() } : { ...parseClaudeText(said), at: Date.now() }
    }
    const home = dir ?? join(homedir(), '.claude')
    let creds = oauthOf(home)
    if (!creds) return { error: tr('shared.usage.the_account_is_not_signed'), at: Date.now() }
    if (creds.expiresAt && creds.expiresAt < Date.now() + 60_000) { await this.cliRefresh(dir); creds = oauthOf(home) ?? creds }
    let res = await this.ask(creds.accessToken)
    if (res.status === 401) { await this.cliRefresh(dir); creds = oauthOf(home) ?? creds; res = await this.ask(creds.accessToken) }
    if (res.status === 429) return { error: tr('server.usage.the_limits_service_asks_not'), pause: true, at: Date.now() }
    if (!res.ok) return { error: res.status === 401 ? tr('server.usage.sign_in_has_expired_press') : tr('server.usage.the_limits_service_answered', { status: res.status }), pause: res.status >= 500, at: Date.now() }
    return { ...parseClaudeUsage(res.body), accountKey: accountKeyOf('claude-code', home), at: Date.now() }
  }

  /**
   * What makes an engine in the organization's cloud (server/cloud.ts) use this login: a token that lives for hours and
   * cannot renew itself. The login stays here, so the container neither keeps it nor makes the server's copy stale.
   * Google's is the exception: the container of its organization gets the sign-in itself.
   */
  async lend(sub: Sub, forMs: number): Promise<Record<string, string>> {
    const dir = configDirOf(sub), over = () => new Error(rec('events.usage.the_sign_in_to_has', { subName: sub.name }))
    if (!dir) throw over()
    if (engineOf(sub.provider) === 'codex') {
      const auth = JSON.parse(readFileSync(join(dir, 'auth.json'), 'utf8'))
      if (!auth.tokens?.access_token) throw over()
      return { SDLC_CODEX_AUTH: JSON.stringify({ ...auth, tokens: { ...auth.tokens, refresh_token: '' }, last_refresh: new Date().toISOString() }) }
    }
    if (engineOf(sub.provider) === 'antigravity') {
      // Google documents neither its file nor a token to hand over: the sign-in's small files go whole, and there it renews itself
      const home = join(dir, '.gemini'), files = !existsSync(home) ? [] : readdirSync(home, { recursive: true, withFileTypes: true })
        .filter(e => e.isFile()).map(e => join(e.parentPath, e.name)).filter(f => statSync(f).size <= 64_000)
      if (!files.length) throw over()
      return { SDLC_AGY_AUTH: JSON.stringify({ id: sub.id, files: Object.fromEntries(files.map(f => [relative(dir, f), readFileSync(f, 'base64')])) }) }
    }
    const left = () => { const c = oauthOf(dir); return c ? (c.expiresAt ?? Infinity) - Date.now() : 0 }
    if (left() < forMs) {
      // the CLI renews only a token that has ended; by then the old one, if it was still good, is not needed by anyone new
      let going = this.renewing.get(dir)
      if (!going) this.renewing.set(dir, going = this.renew(dir).finally(() => this.renewing.delete(dir)))
      await going
    }
    const now = oauthOf(dir)
    if (!now || left() < 60_000) throw over()
    return { CLAUDE_CODE_OAUTH_TOKEN: now.accessToken }
  }
  private async renew(dir: string) {
    const file = join(dir, '.credentials.json'), mark = (expiresAt: number) => {
      const c = JSON.parse(readFileSync(file, 'utf8')); c.claudeAiOauth.expiresAt = expiresAt
      writeFileSync(`${file}.new`, JSON.stringify(c), { mode: 0o600 }); renameSync(`${file}.new`, file)
    }
    const was = oauthOf(dir)
    if (!was) return
    mark(1)
    await this.cliRefresh(dir)
    if (oauthOf(dir)?.accessToken === was.accessToken) mark(was.expiresAt ?? 1)   // not renewed: it is as good as it was
  }

  private async ask(token: string): Promise<{ ok: boolean; status: number; body?: unknown }> {
    const base = (process.env.SDLC_ANTHROPIC_URL ?? 'https://api.anthropic.com').replace(/\/$/, '')
    // fetch throws only when no answer came: no network, DNS, a timeout
    const r = await fetch(`${base}/api/oauth/usage`, { headers: { authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': 'metaframe-task-factory' }, signal: AbortSignal.timeout(15_000) }).catch(() => { throw new Error(OFFLINE()) })
    return { ok: r.ok, status: r.status, body: r.ok ? await r.json() : undefined }
  }

  /**
   * Lets Claude Code renew the login's token itself: `claude -p /usage` is answered by the CLI without a model call
   * (measured 2026-12-11: total_cost_usd 0, num_turns 0). If an answer ever shows a cost, it is never run again.
   */
  private async cliRefresh(dir: string | undefined) { await this.cliUsage(dir) }
  /** The text it answers with; nothing when it did not. */
  private cliUsage(dir?: string): Promise<string | undefined> {
    if (this.cliRefreshBroken) return Promise.resolve(undefined)
    const env = passEnv(); delete env.ANTHROPIC_API_KEY
    if (dir) env.CLAUDE_CONFIG_DIR = dir
    const cwd = mkdtempSync(join(tmpdir(), 'sdlc-usage-'))
    // nothing of it stays among the person's own conversations
    const args = ['-p', '/usage', '--output-format', 'json', ...(pageLogin() ? [] : ['--no-session-persistence'])]
    return new Promise(resolve => {
      execFile(process.env.SDLC_CLAUDE_BIN || 'claude', args, { env, cwd, timeout: TIMEOUT_MS, maxBuffer: 2_000_000 }, (_e, out) => {
        rmSync(cwd, { recursive: true, force: true })
        let said: string | undefined
        try {
          const d = JSON.parse(String(out))
          if (typeof d.result === 'string' && !d.is_error) said = d.result
          if (Number(d.total_cost_usd ?? 0) > 0 || Number(d.num_turns ?? 0) > 0) { this.cliRefreshBroken = true; this.log(`claude -p /usage cost tokens (usd=${d.total_cost_usd}); token renewal by the CLI is off`) }
        } catch { /* no JSON: the token file tells whether it worked */ }
        resolve(said)
      })
    })
  }

  // --- Codex ---

  private readCodex(dir: string | undefined): Promise<Reading> {
    const env = passEnv(); delete env.OPENAI_API_KEY; delete env.CODEX_API_KEY
    if (dir) env.CODEX_HOME = dir
    const cwd = mkdtempSync(join(tmpdir(), 'sdlc-usage-'))
    const child = spawn(process.env.SDLC_CODEX_BIN || 'codex', ['app-server'], { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    const send = (o: object) => { try { child.stdin.write(JSON.stringify(o) + '\n') } catch { /* gone */ } }
    return new Promise<Reading>(resolve => {
      const got: { limits?: any; account?: any; error?: string } = {}
      const done = () => {
        clearTimeout(t); child.kill(); rmSync(cwd, { recursive: true, force: true })
        if (!got.limits) {
          // codex words its own network failure in English: «error sending request for url (…)»
          const offline = /error sending request|timed out|dns error/i.test(got.error ?? ''), late = got.error === LATE()
          return resolve({ error: offline ? OFFLINE() : got.error ?? tr('server.usage.codex_did_not_tell_its'), pause: offline || late, at: Date.now() })
        }
        resolve({ ...parseCodexUsage(got.limits), accountKey: accountKeyOf('codex', dir ?? join(homedir(), '.codex')), at: Date.now() })
      }
      const t = setTimeout(() => { got.error ??= LATE(); done() }, TIMEOUT_MS)
      child.on('error', e => { got.error = e.message; done() })
      createInterface({ input: child.stdout }).on('line', l => {
        let d: any; try { d = JSON.parse(l) } catch { return }
        if (d.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'account/read', params: { refreshToken: false } }); send({ id: 3, method: 'account/rateLimits/read' }) }
        else if (d.id === 2) got.account = d.result
        else if (d.id === 3) { if (d.error) got.error = String(d.error.message ?? tr('server.usage.codex_refused')); else got.limits = d.result; done() }
      })
      send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'metaframe-task-factory', version: '1' } } })
    })
  }
}
