import { tr } from './lang.ts'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Store } from './store.ts'
import type { Secrets } from './secrets.ts'
import { configDirOf, engineOf, hasLogin, NO_LOGIN, pageLogin, type Sub } from './accounts.ts'
import { fallbackModels } from '../src/models.ts'

/**
 * The models a subscription can use, asked of its engine and written onto the subscription as `models`, with
 * `modelsFrom` (api: the provider's /v1/models; cli: the engine's own list; fallback: src/models.ts) and `modelsAt`.
 *
 * - Claude, API key: GET /v1/models with x-api-key.
 * - Claude, plan, signed in on the page: the same endpoint with the login's OAuth token (<login folder>/.credentials.json), which lists what
 *   that login may use. The token is sent to Anthropic only, as Claude Code itself does.
 * - Claude, plan, the program's own sign-in: no command lists them, so the ones of src/models.ts.
 * - OpenAI, API key: GET /v1/models, the chat models (gpt-*, o*, codex*) only.
 * - OpenAI, plan: Codex keeps the list its backend gave it in <CODEX_HOME>/models_cache.json; the visible ones.
 * A failed ask keeps the models the subscription has; a subscription with none gets the fallback.
 */
export type ModelsFrom = 'api' | 'cli' | 'fallback'
export interface Listed { models: string[]; from: ModelsFrom; error?: string }

/** A list older than this is asked again on start and by the timer; a failed ask is retried at the next sweep. */
export const MODELS_TTL_MS = Number(process.env.SDLC_MODELS_TTL_MS ?? 6 * 3600_000)
const TIMEOUT_MS = 10_000
const anthropicUrl = () => process.env.SDLC_ANTHROPIC_URL || 'https://api.anthropic.com'
const openaiUrl = () => process.env.SDLC_OPENAI_URL || 'https://api.openai.com'

async function getJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })   // a key never follows a redirect
  if (!res.ok) throw new Error(tr('server.models.answered', { host: new URL(url).host, status: res.status }))
  return res.json()
}

const ids = (body: unknown): string[] => {
  const data = (body as { data?: Array<{ id?: unknown }> })?.data
  return Array.isArray(data) ? data.map(d => d?.id).filter((x): x is string => typeof x === 'string') : []
}

async function anthropicModels(auth: { key: string } | { oauth: string }): Promise<string[]> {
  const headers: Record<string, string> = 'key' in auth
    ? { 'x-api-key': auth.key, 'anthropic-version': '2023-06-01' }
    : { authorization: `Bearer ${auth.oauth}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'oauth-2025-04-20' }
  return ids(await getJson(`${anthropicUrl()}/v1/models?limit=100`, headers)).filter(m => m.startsWith('claude-'))
}

/** A chat model an agent can run on: not embeddings, audio, images, moderation or search. */
const CHAT = /^(gpt-|o\d|codex)/
const NOT_CHAT = /audio|realtime|tts|transcribe|image|embedding|moderation|search|dall-e|whisper|instruct/
async function openaiModels(key: string): Promise<string[]> {
  return ids(await getJson(`${openaiUrl()}/v1/models`, { authorization: `Bearer ${key}` })).filter(m => CHAT.test(m) && !NOT_CHAT.test(m))
    .sort((a, b) => Number(!a.startsWith('gpt-')) - Number(!b.startsWith('gpt-')) || b.localeCompare(a))   // gpt-* first: the first one is a new agent's default
}

function claudeToken(sub: Sub): string {
  const dir = configDirOf(sub) ?? join(homedir(), '.claude')
  let creds: { claudeAiOauth?: { accessToken?: unknown; expiresAt?: unknown } }
  try { creds = JSON.parse(readFileSync(join(dir, '.credentials.json'), 'utf8')) } catch { throw new Error(tr('server.models.there_is_no_claude_code')) }
  const o = creds.claudeAiOauth
  if (typeof o?.accessToken !== 'string') throw new Error(tr('server.models.there_is_no_claude_code'))
  if (typeof o.expiresAt === 'number' && o.expiresAt < Date.now()) throw new Error(tr('server.models.the_claude_code_sign_in'))
  return o.accessToken
}

function codexModels(sub: Sub): string[] {
  const dir = configDirOf(sub) ?? join(homedir(), '.codex')
  let cache: { models?: Array<{ slug?: unknown; visibility?: unknown }> }
  try { cache = JSON.parse(readFileSync(join(dir, 'models_cache.json'), 'utf8')) } catch { throw new Error(tr('server.models.codex_has_not_received_the')) }
  return (cache.models ?? []).filter(m => typeof m.slug === 'string' && m.visibility !== 'hide').map(m => m.slug as string)
}

/** Asks the subscription's engine; never throws: a failure comes back as the fallback with the reason. */
export async function listModels(sub: Sub, key?: string): Promise<Listed> {
  const engine = engineOf(sub.provider)
  try {
    let got: string[] = []
    let from: ModelsFrom = 'api'
    if (sub.kind === 'api') {
      if (!key) throw new Error(tr('server.models.the_subscriptions_key_is_not'))
      got = engine === 'codex' ? await openaiModels(key) : await anthropicModels({ key })
    } else if (!hasLogin(sub)) throw new Error(NO_LOGIN)
    else if (engine === 'claude-code' && !pageLogin()) { got = fallbackModels(sub.provider); from = 'cli' }
    else if (engine === 'claude-code') got = await anthropicModels({ oauth: claudeToken(sub) })
    else if (engine === 'codex') { got = codexModels(sub); from = 'cli' }
    else if (engine === 'antigravity') { got = fallbackModels(sub.provider); from = 'cli' }   // agy picks the model itself
    if (!got.length) throw new Error(tr('server.models.the_engine_returned_no_models'))
    return { models: [...new Set(got)], from }
  } catch (e) {
    return { models: fallbackModels(sub.provider), from: 'fallback', error: String((e as Error)?.message ?? e) }
  }
}

/** What an ask depends on: a change of any of these asks again. */
const whose = (s: Sub) => JSON.stringify([s.kind, s.provider, s.configDir ?? '', s.secretName ?? ''])

/** Keeps every subscription's `models` fresh from its engine. */
export class ModelCatalog {
  private timer?: NodeJS.Timeout
  private stopped = false
  private busy = new Map<string, Promise<void>>()

  private store: Store
  private secrets: Secrets
  private log: (s: string) => void

  constructor(store: Store, secrets: Secrets, log: (s: string) => void = () => {}) {
    this.store = store; this.secrets = secrets; this.log = log
    if (process.env.SDLC_MODELS === 'off') return   // npm test: no calls to the providers from tests that are not about this
    // a new subscription, or one whose login or key changed, is asked at once
    store.onChange(c => {
      if (c.table !== 'subscriptions' || c.op !== 'put' || c.origin === 'server') return
      const d = c.doc as Sub, p = c.prev as Sub | undefined
      if (!p || whose(p) !== whose(d)) void this.refresh(d.id)
    })
  }

  start() {
    if (process.env.SDLC_MODELS === 'off') return
    void this.refreshAll()
    this.timer = setInterval(() => { void this.refreshAll() }, Math.min(MODELS_TTL_MS, 15 * 60_000))
    this.timer.unref()
  }
  stop() { clearInterval(this.timer); this.stopped = true }

  /** Every subscription whose list is older than `maxAge`. */
  async refreshAll(maxAge = MODELS_TTL_MS) {
    const stale = (this.store.all('subscriptions') as Sub[]).filter(s => !(Number(s.modelsAt) > Date.now() - maxAge))
    await Promise.all(stale.map(s => this.refresh(s.id)))
  }

  /** Asks the engine of one subscription and writes the answer; one ask per subscription at a time. */
  refresh(id: string): Promise<void> {
    if (process.env.SDLC_MODELS === 'off') return Promise.resolve()
    const running = this.busy.get(id)
    if (running) return running
    const p = this.ask(id).finally(() => this.busy.delete(id))
    this.busy.set(id, p)
    return p
  }

  private async ask(id: string): Promise<void> {
    if (this.stopped) return
    try {
      const sub = this.store.get('subscriptions', id) as Sub | undefined
      const orgId = this.store.orgOf('subscriptions', id)
      if (!sub || !orgId) return
      const asked = whose(sub)
      const got = await listModels(sub, sub.kind === 'api' ? this.secrets.valueOf(orgId, sub.secretName) : undefined)
      if (this.stopped) return
      const now = this.store.get('subscriptions', id) as Sub | undefined
      if (!now) return
      if (whose(now) !== asked) return this.ask(id)   // its login or key changed while asking: ask again for the new one
      const had = Array.isArray(now.models) ? now.models as string[] : []
      // a failed ask keeps a list the engine gave before; only an empty one takes the fallback. It stays stale
      // (no modelsAt), so the next sweep asks again
      const keep = got.from === 'fallback' && had.length > 0
      if (got.error) this.log(`models of ${id}: ${got.error}`)
      this.store.patch('subscriptions', id, {
        models: keep ? had : got.models, modelsFrom: keep ? now.modelsFrom ?? 'fallback' : got.from,
        modelsAt: got.error ? now.modelsAt : Date.now(), modelsError: got.error }, 'server')
    } catch (e) { this.log(`models of ${id}: ${String((e as Error)?.stack ?? e)}`) }
  }
}
