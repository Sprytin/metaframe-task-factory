// Models come from each subscription's engine (server/models.ts): the provider's /v1/models with the key or the
// login's token, Codex's own cache; the fallback list (src/models.ts) only when the engine cannot be asked.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { FALLBACK_MODELS, cheapest, codexUsd, freshFirst, priceOf } from '../../src/models.ts'
import { freePort } from './port.ts'

process.env.SDLC_MODELS = 'on'   // npm test turns discovery off for the other files
const dir = mkdtempSync(join(tmpdir(), 'sdlc-models-'))
const seen: Array<{ url: string; auth?: string; key?: string; beta?: string }> = []
let anthropicDown = false
const fake: Server = createServer((req, res) => {
  seen.push({ url: String(req.url), auth: req.headers.authorization, key: req.headers['x-api-key'] as string | undefined, beta: req.headers['anthropic-beta'] as string | undefined })
  if (req.url?.startsWith('/anthropic/v1/models')) {
    if (anthropicDown) { res.writeHead(503).end(); return }
    const ok = req.headers.authorization === 'Bearer oauth-tok' || req.headers['x-api-key'] === 'sk-ant-key'
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
    res.end(JSON.stringify(ok ? { data: [{ id: 'claude-fable-9' }, { id: 'claude-haiku-9' }] } : { error: 'no' }))
  } else if (req.url === '/openai/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'o9' }, { id: 'gpt-9' }, { id: 'gpt-9-mini' }, { id: 'text-embedding-9' }, { id: 'gpt-9-realtime' }, { id: 'dall-e-9' }] }))
  } else res.writeHead(404).end()
})
const claudeDir = join(dir, 'claude'), oldDir = join(dir, 'claude-old'), codexDir = join(dir, 'codex')
for (const d of [claudeDir, oldDir, codexDir]) mkdirSync(d)
writeFileSync(join(claudeDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'oauth-tok', expiresAt: Date.now() + 3600_000 } }))
writeFileSync(join(oldDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'oauth-tok', expiresAt: Date.now() - 1000 } }))
writeFileSync(join(codexDir, 'models_cache.json'), JSON.stringify({ fetched_at: 'x', models: [{ slug: 'gpt-9-luna', visibility: 'list' }, { slug: 'gpt-reserve', visibility: 'hide' }, { slug: 'gpt-8-luna', visibility: 'list' }] }))

const port = await freePort()
const base = `http://127.0.0.1:${port}`
let app: ReturnType<typeof createApp>
let cookie = ''
const req = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json() as any }
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
const sub = (id: string) => app.store.get('subscriptions', id) as any
const until = async <T>(fn: () => T | undefined, ms = 5000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 30)) }
}

before(async () => {
  await new Promise<void>(r => fake.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(fake.address() as { port: number }).port}`
  process.env.SDLC_ANTHROPIC_URL = `${at}/anthropic`; process.env.SDLC_OPENAI_URL = `${at}/openai`
  app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
  await app.listen()
  assert.equal((await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })).status, 200)
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 })
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'ANTHROPIC_API_KEY', value: 'sk-ant-key', createdAt: 0 })
  await put('secrets', { id: 'k2', orgId: 'o1', name: 'OPENAI_API_KEY', value: 'sk-oa-key', createdAt: 0 })
})
after(async () => { await app.close(true); fake.close(); rmSync(dir, { recursive: true, force: true }) })

test('models: a new subscription gets its engine\'s list at once — plan token, API keys, Codex cache', async () => {
  app.store.put('subscriptions', { id: 'plan', orgId: 'o1', name: 'Max', provider: 'anthropic', kind: 'plan', models: ['claude-old-1'], configDir: claudeDir, createdAt: 1 }, 'o1', 'test')
  await put('subscriptions', { id: 'akey', orgId: 'o1', name: 'API', provider: 'anthropic', kind: 'api', models: [], secretName: 'ANTHROPIC_API_KEY', createdAt: 2 })
  await put('subscriptions', { id: 'okey', orgId: 'o1', name: 'OAI', provider: 'openai', kind: 'api', models: [], secretName: 'OPENAI_API_KEY', createdAt: 3 })
  app.store.put('subscriptions', { id: 'codex', orgId: 'o1', name: 'GPT', provider: 'openai', kind: 'plan', models: [], configDir: codexDir, createdAt: 4 }, 'o1', 'test')
  for (const id of ['plan', 'akey', 'okey', 'codex']) await until(() => sub(id).modelsAt)
  assert.deepEqual([sub('plan').models, sub('plan').modelsFrom], [['claude-fable-9', 'claude-haiku-9'], 'api'])
  assert.deepEqual(sub('akey').models, ['claude-fable-9', 'claude-haiku-9'])
  assert.deepEqual([sub('okey').models, sub('okey').modelsFrom], [['gpt-9-mini', 'gpt-9', 'o9'], 'api'], 'chat models only, gpt-* first')
  assert.deepEqual([sub('codex').models, sub('codex').modelsFrom], [['gpt-9-luna', 'gpt-8-luna'], 'cli'], 'visible ones from the cache')
  const oauth = seen.find(s => s.auth === 'Bearer oauth-tok')!
  assert.equal(oauth.beta, 'oauth-2025-04-20')
  assert.ok(seen.some(s => s.key === 'sk-ant-key') && seen.some(s => s.auth === 'Bearer sk-oa-key'))
})

test('models: a failed ask keeps the list the engine gave; with none the fallback, and the reason', async () => {
  anthropicDown = true
  try {
    const st = await req('GET', '/api/orgs/o1/subscriptions/status?fresh=1')
    assert.equal(st.status, 200)
    await until(() => sub('plan').modelsError)
    assert.deepEqual(sub('plan').models, ['claude-fable-9', 'claude-haiku-9'], 'kept')
    assert.match(sub('plan').modelsError, /503/)
  } finally { anthropicDown = false }
  app.store.put('subscriptions', { id: 'old', orgId: 'o1', name: 'Old', provider: 'anthropic', kind: 'plan', models: [], configDir: oldDir, createdAt: 5 }, 'o1', 'test')
  await until(() => sub('old').modelsFrom)
  assert.equal(sub('old').modelsAt, undefined, 'a failed ask is not fresh: the next sweep asks again')
  assert.deepEqual([sub('old').models, sub('old').modelsFrom], [FALLBACK_MODELS.anthropic, 'fallback'])
  assert.match(sub('old').modelsError, /истёк/)
  // the server's fields are not the client's to write
  await put('subscriptions', { ...sub('old'), modelsFrom: 'api', modelsAt: 1 })
  assert.equal(sub('old').modelsFrom, 'fallback')
})

test('models: one table of prices and cost order for the server and the interface', () => {
  assert.deepEqual(priceOf('claude-opus-5-5'), [4, 20, 0.2])
  assert.deepEqual(priceOf('claude-haiku-5-5'), [0.1, 0.5, 0.01])
  // the Standard table of https://developers.openai.com/api/docs/pricing
  for (const [m, p] of Object.entries({ 'gpt-6.3-astra': [8, 40, 0.4], 'gpt-6.2-astra': [8, 40, 0.4], 'gpt-6.2-sol': [2, 10, 0.1], 'gpt-6.1-terra': [1, 5, 0.05], 'gpt-6-luna': [0.1, 0.5, 0.01], 'gpt-5.5': [5, 30, 0.5], 'gpt-5.4-mini': [0.75, 4.5, 0.075], 'gpt-5.2': [1.75, 14, 0.175] })) assert.deepEqual(priceOf(m), p, m)
  const million = { input: 1e6, cached: 1e6, output: 1e6 }
  assert.deepEqual([272_000, 272_001].map(n => codexUsd('gpt-6.3-astra', million, n)), [48.4, 76.8])
  assert.equal(codexUsd('gpt-5.2', million, 300_000), 15.925, 'one price for any length')
  assert.equal(cheapest(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']), 'claude-haiku-5-5')
  assert.equal(cheapest(['gpt-6-luna', 'gpt-5.6-luna']), 'gpt-6-luna', 'ties keep the list order')
  assert.equal(cheapest(FALLBACK_MODELS.anthropic), 'claude-haiku-5-5')
})

test('models: a list to pick from goes from the fresh to the old, two subscriptions with different lists too', () => {
  const c = (s: string) => s.split(' ').map(x => `claude-${x}`)
  assert.deepEqual(freshFirst([...c('fable-5-2 haiku-5-5 sonnet-5-5 opus-5-5 fable-5-1 opus-5 haiku-4-5-20251001'), ...c('sonnet-5-6 opus-5-6 fable-5-2')]),
    c('fable-5-2 opus-5-6 sonnet-5-6 haiku-5-5 fable-5-1 opus-5-5 sonnet-5-5 haiku-4-5-20251001 opus-5'))
  assert.deepEqual(freshFirst(['gpt-5.6-luna', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6.3-astra', 'gpt-5.2-2025-12-11']),
    ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.2-2025-12-11'])
})
