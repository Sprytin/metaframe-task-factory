import { rec } from './lang.ts'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { Doc, Store } from './store.ts'

/** Why the provider refused the account before any work. `times`: refusals in a row, see `restsUntil`. */
export type Refusal = { reason: string; retryAt: number; times?: number }
/** A refused account is left alone this long, then tried again. */
export const REFUSAL_DELAY = 5 * 60_000
const LONGEST_REST = 6 * 3_600_000
/** The next refusal after `last`. A run that started before `last` was known is the same refusal, not one more. */
export const refusedAgain = (last: Refusal | undefined, reason: string, started: number, now = Date.now()): Refusal =>
  ({ reason, retryAt: now + REFUSAL_DELAY, times: last?.reason !== reason ? 1 : (last.times ?? 1) + (started >= last.retryAt - REFUSAL_DELAY ? 1 : 0) })
/**
 * While another account of the pool can work, one that keeps refusing is tried ever more rarely: 5 minutes, 10, 20… up to
 * 6 hours (an unpaid plan was tried 219 times in a week). A spent quota comes back by itself: always 5 minutes.
 */
export const restsUntil = (r: Refusal) => r.reason === rec('events.engines.limit_used_up') ? r.retryAt
  : r.retryAt - REFUSAL_DELAY + Math.min(LONGEST_REST, REFUSAL_DELAY * 2 ** ((r.times ?? 1) - 1))

/** A subscription document as the runner and the status check read it. */
export type Sub = Doc & {
  orgId: string; name: string; provider: string; kind: 'plan' | 'api'; plan?: string
  configDir?: string; secretName?: string; slots?: number
  limit5h?: number; limitWeek?: number; reset5hAt?: number; resetWeekAt?: number; usageAt?: number; status?: string
  refusal?: Refusal
  accountKey?: string; demo?: boolean
  models?: string[]; modelsFrom?: string; modelsAt?: number; modelsError?: string
}
export type Pool = Doc & { orgId: string; name: string; members: string[]; strategy: 'most-left' | 'in-order'; slots: number }
export type Engine = 'claude-code' | 'codex' | 'antigravity'

export const engineOf = (provider: string): Engine | undefined => provider === 'anthropic' ? 'claude-code' : provider === 'openai' ? 'codex' : provider === 'google' ? 'antigravity' : undefined
/** Does the agent's pool or subscription hold a Google account? An Antigravity agent without one uses the computer's sign-in. */
export const onGoogle = (subs: Sub[], pools: Pool[], ref?: string): boolean =>
  !!ref && (pools.find(p => p.id === ref)?.members ?? [ref]).some(id => subs.find(s => s.id === id)?.provider === 'google')
export const providerOf = (engine: string): string => engine === 'codex' ? 'openai' : engine === 'antigravity' ? 'google' : 'anthropic'

/**
 * Two ways to an account. A new installation works through Claude Code, Codex and Antigravity under the sign-in a person made in
 * them on this computer, or on an API key: the server starts no sign-in, keeps none, and neither reads nor writes the files a login
 * is in; all it knows is what the programs answer (server/programs.ts). SDLC_SIGN_IN=1 is the other way: a sign-in on the page into
 * a folder of its own, many accounts of one service, pools. An installation that has such accounts keeps it by itself.
 */
let page = process.env.SDLC_SIGN_IN === '1'
export const pageLogin = () => page
/** Before anything reads the store: which way this installation is on. An account signed in on the page is remembered, so taking the last one away does not switch it. */
export function chooseWay(store: Store) {
  const said = process.env.SDLC_SIGN_IN, had = () => !!store.db.prepare(`SELECT v FROM meta WHERE k = 'page-login'`).get()
  if (said) page = said === '1'
  else if (!(page = had()) && (store.all('subscriptions') as Sub[]).some(s => s.kind === 'plan' && !!s.configDir?.trim())) {
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('page-login', ?)`).run(String(Date.now())); page = true
  }
  if (!page) delete process.env.CLAUDE_CODE_OAUTH_TOKEN   // no login of a person goes from here into a program
}

/** The folder of this subscription's own login: `~/x` or an absolute path. The server user's `~/.claude` and `~/.codex` are nobody's own. */
export function configDirOf(s: Pick<Sub, 'configDir'>): string | undefined {
  if (!page) return undefined
  const d = typeof s.configDir === 'string' ? s.configDir.trim() : ''
  if (!d || d.includes('\0')) return undefined
  const full = d === '~' ? homedir() : d.startsWith('~/') ? homedir() + d.slice(1) : d
  if (!isAbsolute(full) || ['.claude', '.codex'].some(x => resolve(full) === join(homedir(), x))) return undefined
  return full
}

/**
 * One subscription is one account with a login of its own. A plan without its own folder waits for somebody to sign in: it used to
 * run on the server user's login, which another program switches, so two cards silently became one account.
 * SDLC_SERVER_LOGIN=1 (tests, a one-person install) lets such a plan, and an agent with no account, use that login.
 */
export const serverLogin = () => process.env.SDLC_SERVER_LOGIN === '1'
export const hasLogin = (s: Pick<Sub, 'kind' | 'configDir' | 'demo'>): boolean => s.kind !== 'plan' || (page ? !!configDirOf(s) || serverLogin() && !s.configDir?.trim() : !s.demo)
export const NO_LOGIN = rec('events.accounts.not_signed_in')

const readJson = (file: string): any => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }

/** Claude's login in a folder: its token, the account it belongs to and that account's plan (`default_claude_max_5x`). */
export function oauthOf(dir: string): { accessToken: string; expiresAt?: number; accountUuid?: string; tier?: string } | undefined {
  if (!page) return undefined
  const c = readJson(join(dir, '.credentials.json'))?.claudeAiOauth
  return c && typeof c.accessToken === 'string' ? { accessToken: c.accessToken, expiresAt: Number(c.expiresAt) || undefined, accountUuid: c.accountUuid ?? readJson(join(dir, '.claude.json'))?.oauthAccount?.accountUuid, ...(typeof c.rateLimitTier === 'string' ? { tier: c.rateLimitTier } : {}) } : undefined
}

/** ChatGPT's login in a folder: a person in a workspace (two people of one team share the workspace's id). */
function chatgptOf(dir: string): string | undefined {
  if (!page) return undefined
  const t = readJson(join(dir, 'auth.json'))?.tokens
  if (!t) return undefined
  let a: { chatgpt_user_id?: string; chatgpt_account_id?: string } = {}
  try { a = JSON.parse(Buffer.from(String(t.id_token).split('.')[1], 'base64url').toString())['https://api.openai.com/auth'] ?? {} } catch { /* no readable token: the account id alone */ }
  const parts = [a.chatgpt_user_id, t.account_id ?? a.chatgpt_account_id].filter(Boolean)
  return parts.length ? parts.join('|') : undefined
}

/** Which account a login folder holds, as a subscription remembers it: a hash of its id, never the id. Google's is not read. */
export function accountKeyOf(engine: Engine, dir: string): string | undefined {
  if (engine === 'antigravity') return undefined
  const id = engine === 'codex' ? chatgptOf(dir) : oauthOf(dir)?.accountUuid
  return id ? createHash('sha256').update(id).digest('hex').slice(0, 12) : undefined
}

/**
 * Puts a finished sign-in into the subscription's own folder: only the login moves, its sessions and settings stay.
 * Antigravity's folder is the HOME it ran under, its login somewhere in ~/.gemini: the whole of it becomes the folder.
 */
export function moveLogin(engine: Engine, from: string, to: string) {
  if (engine === 'antigravity') { rmSync(to, { recursive: true, force: true }); mkdirSync(dirname(to), { recursive: true, mode: 0o700 }); cpSync(from, to, { recursive: true }); return }
  mkdirSync(to, { recursive: true, mode: 0o700 })
  const place = (name: string, write: (tmp: string) => void) => { const tmp = join(to, `${name}.new`); write(tmp); chmodSync(tmp, 0o600); renameSync(tmp, join(to, name)) }
  for (const name of engine === 'codex' ? ['auth.json'] : ['.credentials.json']) if (existsSync(join(from, name))) place(name, tmp => copyFileSync(join(from, name), tmp))
  if (engine === 'codex') return
  const fresh = readJson(join(from, '.claude.json'))
  if (fresh) place('.claude.json', tmp => writeFileSync(tmp, JSON.stringify({ ...fresh, ...readJson(join(to, '.claude.json')), oauthAccount: fresh.oauthAccount }, null, 2)))
}

/** What was read from a login, cleared when the login is gone or is another account's. */
export const NO_READING = { limit5h: undefined, reset5hAt: undefined, limitWeek: undefined, resetWeekAt: undefined, limitWeekMins: undefined, usageAt: undefined, usageError: undefined, accountKey: undefined }

/** At start: a plan with no login of its own says so and carries nobody's numbers; the others know their account. */
export function settleLogins(store: Store): number {
  let n = 0
  if (!page) return n   // the programs say it when they are asked
  for (const s of store.all('subscriptions') as Sub[]) {
    const engine = engineOf(s.provider)
    if (s.kind !== 'plan' || !engine) continue
    const dir = configDirOf(s)
    if (s.demo && !dir) continue   // the demo organization's numbers are made up and stay
    const want: Record<string, unknown> = dir ? { accountKey: accountKeyOf(engine, dir) ?? s.accountKey } : serverLogin() ? {} : { ...NO_READING, status: 'attention' }
    if (Object.entries(want).every(([k, v]) => s[k as keyof Sub] === v)) continue
    store.patch('subscriptions', s.id, want, 'server'); n++
  }
  return n
}

/** The env that hands an engine an API key: Claude Code reads ANTHROPIC_API_KEY, Codex OPENAI_API_KEY / CODEX_API_KEY. */
export const keyEnv = (provider: string, key: string): Record<string, string> =>
  engineOf(provider) === 'codex' ? { OPENAI_API_KEY: key, CODEX_API_KEY: key } : engineOf(provider) === 'antigravity' ? {} : { ANTHROPIC_API_KEY: key }

/** The environment that makes an engine use this login. */
export function loginEnv(s: Pick<Sub, 'provider' | 'configDir'>): Record<string, string> {
  const dir = configDirOf(s)
  if (!dir) return {}
  const engine = engineOf(s.provider)
  return engine === 'codex' ? { CODEX_HOME: dir } : engine === 'antigravity' ? { HOME: dir } : { CLAUDE_CONFIG_DIR: dir }
}

export interface AccountStatus { loggedIn: boolean; method?: string; account?: string; error?: string; checkedAt: number }

const cache = new Map<string, { at: number; status: AccountStatus }>()
const TTL = 60_000, TIMEOUT = 15_000

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string; err?: string }> {
  return new Promise(resolve => {
    execFile(cmd, args, { env, timeout: TIMEOUT, maxBuffer: 1_000_000, windowsHide: true }, (e, out, errOut) => {
      if (e && (e as NodeJS.ErrnoException).code === 'ENOENT') return resolve({ code: null, out: '', err: rec('events.accounts.was_not_found', { cmd }) })
      if (e && (e as { killed?: boolean }).killed) return resolve({ code: null, out: '', err: rec('events.accounts.the_check_did_not_answer') })
      resolve({ code: e ? Number((e as { code?: unknown }).code ?? 1) : 0, out: String(out), err: String(errOut) })
    })
  })
}

/** Is the engine's login for this plan alive? Never returns an email, org or token: the method and the plan's name only. */
export async function planStatus(s: Sub, fresh = false): Promise<AccountStatus> {
  const engine = engineOf(s.provider)
  const dir = configDirOf(s)
  const key = `${engine}|${dir ?? ''}`
  const hit = cache.get(key)
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.status
  const checkedAt = Date.now()
  let status: AccountStatus
  if (!engine) status = { loggedIn: false, error: rec('events.accounts.this_provider_has_no_engine'), checkedAt }
  else if (!hasLogin(s)) status = { loggedIn: false, error: NO_LOGIN, checkedAt }
  else {
    const env: NodeJS.ProcessEnv = { ...process.env, ...loginEnv(s) }
    if (engine === 'claude-code') {
      const r = await run(process.env.SDLC_CLAUDE_BIN || 'claude', ['auth', 'status'], env)
      if (r.code === null) status = { loggedIn: false, error: r.err, checkedAt }
      else {
        let d: { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown } = {}
        try { d = JSON.parse(r.out) } catch { /* not JSON: judged by the exit code below */ }
        const loggedIn = d.loggedIn === true
        status = { loggedIn, method: typeof d.authMethod === 'string' ? d.authMethod : undefined, account: typeof d.subscriptionType === 'string' ? d.subscriptionType : undefined,
          error: loggedIn ? undefined : NO_LOGIN, checkedAt }
      }
    } else if (engine === 'antigravity') {
      const r = await run(process.env.SDLC_AGY_BIN || 'agy', ['login', '--status'], env)
      status = r.code === null ? { loggedIn: false, error: r.err, checkedAt } : { loggedIn: r.code === 0, method: r.code === 0 ? 'google' : undefined, error: r.code === 0 ? undefined : NO_LOGIN, checkedAt }
    } else {
      const r = await run(process.env.SDLC_CODEX_BIN || 'codex', ['login', 'status'], env)
      if (r.code === null) status = { loggedIn: false, error: r.err, checkedAt }
      else {
        const text = `${r.out}\n${r.err ?? ''}`
        const loggedIn = r.code === 0 && /logged in/i.test(text) && !/not logged in/i.test(text)
        const method = /using\s+(an?\s+)?([A-Za-z][A-Za-z ]*?)\s*(\n|$|\()/i.exec(text)?.[2]?.trim()
        status = { loggedIn, method: loggedIn ? method : undefined, error: loggedIn ? undefined : NO_LOGIN, checkedAt }
      }
    }
  }
  cache.set(key, { at: Date.now(), status })
  return status
}

/**
 * The account rule: an agent names a
 * pool, served by its members, or one subscription, served by it alone. Before this rule a subscription that belonged to a
 * pool was served by the pool; agents set that way are moved to that pool once, so they keep running where they ran and
 * now say so. The old paid checks' answers (`probe`) go with it.
 */
export function agentsToPools(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'agents-to-pools'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const a of store.all('agents') as Array<Doc & { subscriptionId?: string; probe?: unknown }>) {
      const orgId = store.orgOf('agents', a.id)
      if (!orgId) continue
      const pools = store.list('pools', [orgId]) as Pool[]
      const changes: Record<string, unknown> = {}
      if (a.probe !== undefined) changes.probe = undefined
      const ref = a.subscriptionId
      const pool = ref && !pools.some(p => p.id === ref) ? pools.find(p => p.members?.includes(ref)) : undefined
      if (pool) { changes.subscriptionId = pool.id; n++ }
      if (Object.keys(changes).length) store.patch('agents', a.id, changes, 'server')
    }
    for (const s of store.all('subscriptions') as Array<Doc & { probe?: unknown }>) if (s.probe !== undefined) store.patch('subscriptions', s.id, { probe: undefined }, 'server')
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('agents-to-pools', ?)`).run(String(Date.now()))
  })
  return n
}
