import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'
import { placeFor } from './pm-place.ts'
import { firstTitle } from '../../src/fields.ts'

// the helper model, with the fake engine: no model is ever called
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-assist-test-'))
const seen = join(dir, 'seen.jsonl')
process.env.FAKE_ASSIST_FILE = seen
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, log: () => {} })

class Client {
  cookie = ''
  async req(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: await res.json() as any }
  }
}
const ann = new Client(), eve = new Client()
const calls = () => existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
const flow = { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0,
  nodes: [{ id: 'trigger', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'work', data: { kind: 'step', title: 'В работе', agent: 'dev' } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }],
  edges: [{ source: 'trigger', target: 'work' }, { source: 'work', target: 'done' }] }
const task = (id: string, key: number, stepId: string, state: string, costUsd: number) => ({ id, projectId: 'p1', flowId: 'f1', key, title: `Задача ${key}`, stepId, state, priority: 'normal', costUsd, createdAt: 1, updatedAt: Date.now() })

before(async () => {
  await app.listen()
  assert.equal((await ann.req('POST', '/api/auth/signup', { email: 'ann@example.com', name: 'A', password: 'long-enough-1' })).status, 200)
  app.auth.invite('o2', 'eve@example.com', 'owner')
  assert.equal((await eve.req('POST', '/api/auth/signup', { email: 'eve@example.com', name: 'E', password: 'long-enough-2' })).status, 200)
  app.auth.addMember('o2', (await eve.req('GET', '/api/me')).body.user.id, 'owner')   // o2 has no document, so nothing to accept
  const r = await ann.req('POST', '/api/import', { tables: {
    orgs: [{ id: 'o1', name: 'Org', createdAt: 1 }], projects: [{ id: 'p1', orgId: 'o1', name: 'Проект', key: 'PR', createdAt: 1 }], flows: [flow],
    agents: [{ id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 1 }],
    tasks: [task('t1', 1, 'work', 'waiting', 0.5), task('t2', 2, 'done', 'queued', 1.25)],
    subscriptions: [{ id: 'sub1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', configDir: '/acct/X', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], createdAt: 1 }],
  } })
  assert.equal(r.status, 200)
  app.store.patch('subscriptions', 'sub1', { configDir: '/acct/X' }, 'server')   // its sign-in: an import brings none
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('assist: the cheapest model of the org\'s account by default, the org\'s choice when it has one; tool-less, nothing kept; every call is counted', async () => {
  const r = await ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', at: { title: 'Экспорт' } })
  assert.equal(r.status, 200); assert.equal(r.body.model, 'claude-haiku-5-5')
  const c = calls().at(-1)
  assert.equal(c.model, 'claude-haiku-5-5'); assert.equal(c.cfg, '/acct/X')
  assert.ok(c.args.includes('--tools') && c.args.includes('--no-session-persistence') && !c.args.includes('--allowedTools'))
  app.store.patch('orgs', 'o1', { assistant: { subscriptionId: 'sub1', model: 'claude-sonnet-5-5' } })
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', at: { title: 'Экспорт' } })).body.model, 'claude-sonnet-5-5')
  app.store.patch('orgs', 'o1', { assistant: undefined })
  const u = (await ann.req('GET', '/api/orgs/o1/assists')).body
  assert.equal(u.count, 2); assert.equal(u.failed, 0); assert.ok(Math.abs(u.usd - 0.0084) < 1e-9); assert.equal(u.byKind.enrich.count, 2)
})

test('assist: enrich returns its text and subtasks', async () => {
  const e = await ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', at: { title: 'Экспорт в PDF' }, subtasks: true })
  assert.equal(e.status, 200); assert.deepEqual(e.body.data, { text: 'Цель понятна.\nГотово, когда тесты зелёные.', subtasks: ['Шаг А', 'Шаг Б'] })
})

test('assist: skill returns a validated {name, description, body}; a given name wins and is slugged; no text is 400; bad format 502', async () => {
  const a = await ann.req('POST', '/api/orgs/o1/assist', { kind: 'skill', text: 'Проверять выкатку после деплоя' })
  assert.equal(a.status, 200); assert.deepEqual(a.body.data, { name: 'deploy-check', description: 'Проверять выкатку', body: 'Открой адрес после выкатки' })
  assert.match(calls().at(-1).prompt, /Проверять выкатку после деплоя/)
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'skill', name: 'My Skill', text: 'x y z' })).body.data.name, 'my-skill')
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'skill', text: '  ' })).status, 400)
  process.env.FAKE_ASSIST = 'bad'
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'skill', text: 'что-то' })).status, 502)
  delete process.env.FAKE_ASSIST
  assert.equal((await ann.req('GET', '/api/orgs/o1/assists')).body.byKind.skill.failed, 1)
})

test('assist: an answer in the wrong format is a 502 and counted as failed; an engine failure too', async () => {
  process.env.FAKE_ASSIST = 'bad'
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: 'a, b, c' })).status, 502)
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', text: 'x' })).status, 502)
  delete process.env.FAKE_ASSIST
  process.env.FAKE_ASSIST_FAIL = '1'
  const f = await ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', text: 'x' })
  delete process.env.FAKE_ASSIST_FAIL
  assert.equal(f.status, 502); assert.match(f.body.error, /Помощник не ответил/)
  assert.equal((await ann.req('GET', '/api/orgs/o1/assists')).body.failed, 4)
})

test('assist: scoped to the org: a stranger gets 403, bad input 400', async () => {
  assert.equal((await eve.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', text: 'x' })).status, 403)
  assert.equal((await eve.req('GET', '/api/orgs/o1/assists')).status, 403)
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'pm', projectId: 'p1', question: 'q' })).status, 400)   // the manager has its own route (pm.test.ts)
  assert.equal((await ann.req('POST', '/api/orgs/o1/assist', { kind: 'zzz' })).status, 400)
  const before = calls().length
  // an org with no subscription has no helper
  assert.equal((await eve.req('POST', '/api/orgs/o2/assist', { kind: 'enrich', text: 'x' })).status, 409)
  assert.equal(calls().length, before)
})

test('assist: a reader who leaves mid-answer stops the helper; it is counted as a failed call', async () => {
  process.env.FAKE_ASSIST_SLEEP = '1500'
  const failed = (await ann.req('GET', '/api/orgs/o1/assists')).body.failed
  const leave = new AbortController()
  const n = calls().length
  const res = fetch(base + '/api/orgs/o1/assist', { method: 'POST', signal: leave.signal, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: ann.cookie }, body: JSON.stringify({ kind: 'enrich', text: 'Долго' }) }).catch(() => {})
  while (calls().length === n) await new Promise(r => setTimeout(r, 20))
  await new Promise(r => setTimeout(r, 200))
  leave.abort(); await res
  const t0 = Date.now()
  for (;;) {
    const u = (await ann.req('GET', '/api/orgs/o1/assists')).body
    if (u.failed === failed + 1) break
    assert.ok(Date.now() - t0 < 1200, 'the stopped call is recorded at once, not after the whole answer')
    await new Promise(r => setTimeout(r, 100))
  }
  delete process.env.FAKE_ASSIST_SLEEP
  const row = app.store.db.prepare(`SELECT tokens, usd FROM assists WHERE ok = 0 AND error LIKE '%отмен%' ORDER BY at DESC LIMIT 1`).get() as { tokens: number; usd: number }
  assert.equal(row.tokens, 300, 'what was streamed before the stop is counted; the price stays unknown (0)')
})

test('assist: one org holds at most two of the slots; the refused call is not counted against the minute', async () => {
  process.env.FAKE_ASSIST_SLEEP = '400'
  const ask = () => ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', text: 'q' })
  const all = await Promise.all([ask(), ask(), ask()])
  delete process.env.FAKE_ASSIST_SLEEP
  assert.deepEqual(all.map(r => r.status).sort(), [200, 200, 429])
  assert.match(all.find(r => r.status === 429)!.body.error, /занят/)
})

test('assist: a ChatGPT subscription runs the helper as Codex without its shell; calls per org are capped a minute', async () => {
  const r0 = await eve.req('POST', '/api/orgs/o2/assist', { kind: 'enrich', text: 'x' })
  assert.equal(r0.status, 409); assert.match(r0.body.error, /Claude или ChatGPT/)
  app.store.put('subscriptions', { id: 'sub2', orgId: 'o2', name: 'Codex', provider: 'openai', kind: 'plan', configDir: join(dir, 'codex'), models: ['gpt-5.5'], createdAt: 1 }, 'o2', 'test')
  process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url))
  process.env.FAKE_CODEX_ARGS = join(dir, 'codex-args.json')
  try {
    const r = await eve.req('POST', '/api/orgs/o2/assist', { kind: 'enrich', text: 'x' })
    assert.match(r.body.error ?? '', /формате/)   // the fake answers «ok»: Codex was asked
    assert.equal((app.store.db.prepare(`SELECT usd FROM assists WHERE model = 'gpt-5.5'`).get() as { usd: number }).usd, 0.0047, 'at this model\'s own price')
    const { args } = JSON.parse(readFileSync(process.env.FAKE_CODEX_ARGS, 'utf8'))
    for (const a of ['features.shell_tool=false', 'features.unified_exec=false', 'web_search="disabled"', '--ignore-user-config', 'read-only']) assert.ok(args.includes(a), a)
  } finally { delete process.env.FAKE_CODEX_ARGS; app.store.delete('subscriptions', 'sub2') }   // the next test counts this org's Claude accounts
  let status = 0, n = 0
  while (n < 25 && status !== 429) { n++; status = (await ann.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', text: 'q' })).status }
  assert.equal(status, 429); assert.ok(n <= 20, `capped after ${n}`)
})

test('assist: a refused account is marked and the next one answers; with none left the reason is said', async () => {
  // an organization of its own: the earlier tests have used up this minute's calls of the first one
  for (const [id, acct, createdAt] of [['r1', '/acct/a/X', 1], ['r2', '/acct/b/Y', 2]] as const)
    app.store.put('subscriptions', { id, orgId: 'o2', name: id, provider: 'anthropic', kind: 'plan', configDir: acct, models: ['claude-haiku-5-5'], createdAt }, 'o2')
  const ask = () => eve.req('POST', '/api/orgs/o2/assist', { kind: 'enrich', at: { title: 'Экспорт' } })
  const refusal = (id: string) => (app.store.get('subscriptions', id) as any).refusal?.reason
  const asked = (from: number) => calls().slice(from).map(c => c.cfg)
  let n = calls().length
  process.env.FAKE_REFUSE = '/X'
  try {
    assert.equal((await ask()).status, 200)
    assert.equal(refusal('r1'), 'Просрочена оплата')
    assert.equal((await ask()).status, 200)
    assert.deepEqual(asked(n), ['/acct/a/X', '/acct/b/Y', '/acct/b/Y'])   // the refused one is not asked again
    process.env.FAKE_REFUSE = '/Y'
    n = calls().length
    assert.equal((await ask()).status, 200)   // the second is refused now: the first, though marked, is the last one left
    assert.deepEqual(asked(n), ['/acct/b/Y', '/acct/a/X'])
    assert.deepEqual([refusal('r1'), refusal('r2')], [undefined, 'Просрочена оплата'])   // a success clears the mark
    app.store.patch('subscriptions', 'r2', { configDir: '/acct/b/X', refusal: undefined }, 'server')
    process.env.FAKE_REFUSE = '/X'
    n = calls().length
    const r = await ask()
    assert.equal(r.status, 502); assert.match(r.body.error, /payment is past due/)
    assert.deepEqual(asked(n), ['/acct/a/X', '/acct/b/X'])   // each once
  } finally { delete process.env.FAKE_REFUSE }
})

test('title: the first name is the first thought of the description, short and without markup', () => {
  assert.equal(firstTitle('На телефоне кнопка отправки уезжает под клавиатуру, и сообщение не отправить. Надо, чтобы её было видно.'), 'На телефоне кнопка отправки уезжает под клавиатуру')
  assert.equal(firstTitle('\n## **Fix** the [login](https://x.y) page.\nMore'), 'Fix the login page')
  assert.equal(firstTitle('- [ ] Работает ли `npm ci`? Проверь'), 'Работает ли npm ci?')
  assert.equal(firstTitle('---'), 'Новая задача')
  for (const s of ['слово '.repeat(40), 'ж'.repeat(300)]) { const t = firstTitle(s); assert.ok(t.length <= 71 && t.endsWith('…'), t) }
})

test('title: a task made from a description alone is named by the model; without it the first name stays; a person\'s name is never replaced', async () => {
  // an organization of its own: the minute's calls of the first one are used up
  app.store.put('orgs', { id: 'o3', name: 'Org 3', createdAt: 1 }, 'o3')
  app.auth.addMember('o3', (await ann.req('GET', '/api/me')).body.user.id, 'owner')
  app.store.put('projects', { id: 'p3', orgId: 'o3', name: 'P3', createdAt: 1 }, 'o3')
  const description = 'На телефоне кнопка отправки уезжает под клавиатуру. Надо, чтобы её было видно.', first = firstTitle(description)
  const make = (id: string, title: string) => app.store.put('tasks', { ...task(id, 1, 'trigger', 'queued', 0), projectId: 'p3', title, description }, 'o3')
  const name = (id: string, who = ann) => who.req('POST', `/api/tasks/${id}/title`, {})
  const title = (id: string) => (app.store.get('tasks', id) as any).title

  make('n1', first)   // no subscription: the first name stays, and it is no error
  assert.deepEqual(await name('n1'), { status: 200, body: { title: first } })

  app.store.put('subscriptions', { id: 's3', orgId: 'o3', name: 'Claude', provider: 'anthropic', kind: 'plan', configDir: '/acct/T', models: ['claude-sonnet-5-5', 'claude-haiku-5-5'], createdAt: 1 }, 'o3')
  await name('n1'); assert.equal(title('n1'), 'Кнопка отправки видна над клавиатурой')
  assert.equal(calls().at(-1).model, 'claude-haiku-5-5'); assert.ok(calls().at(-1).prompt.includes(description))

  make('n2', 'Моё название')   // written by a person: the model is not even asked
  const n = calls().length
  await name('n2'); assert.equal(title('n2'), 'Моё название'); assert.equal(calls().length, n)

  make('n3', first)   // changed by a person while the model thinks
  process.env.FAKE_ASSIST_SLEEP = '600'
  const slow = name('n3'); while (calls().length === n) await new Promise(r => setTimeout(r, 20))
  app.store.patch('tasks', 'n3', { title: 'Поправил сам' }); await slow
  delete process.env.FAKE_ASSIST_SLEEP
  assert.equal(title('n3'), 'Поправил сам')

  make('n4', first); process.env.FAKE_ASSIST = 'bad'   // an answer of no use
  await name('n4'); delete process.env.FAKE_ASSIST; assert.equal(title('n4'), first)
  assert.equal((await name('n4', eve)).status, 404)
})

test('no subscription in the studio, a computer is connected: «Улучшить», «Собрать», a skill and a task\'s name are answered there; off, a subscription answers', async () => {
  app.store.put('orgs', { id: 'o4', name: 'Org 4', createdAt: 1 }, 'o4')
  app.auth.addMember('o4', (await ann.req('GET', '/api/me')).body.user.id, 'owner')
  app.store.put('projects', { id: 'p4', orgId: 'o4', name: 'P4', createdAt: 1 }, 'o4')
  const description = 'На телефоне кнопка отправки уезжает под клавиатуру. Надо, чтобы её было видно.', first = firstTitle(description)
  const make = (id: string) => app.store.put('tasks', { ...task(id, 1, 'trigger', 'queued', 0), projectId: 'p4', title: first, description }, 'o4')
  const ask = (kind: string) => ann.req('POST', '/api/orgs/o4/assist', { kind, text: 'Проверять выкатку' })
  const name = async (id: string) => { make(id); assert.equal((await ann.req('POST', `/api/tasks/${id}/title`, {})).status, 200); return (app.store.get('tasks', id) as any).title }
  assert.match((await ask('enrich')).body.error, /подключите компьютер или добавьте подписку/)

  const there = placeFor(app, base)
  there.on({ id: 'pc', orgId: 'o4', name: 'Ноутбук', host: 'pc', os: 'linux', root: '/home/user/.sdlc', url: '', engines: [{ engine: 'claude-code', version: '1', login: true }], createdAt: 1 })
  const n = calls().length
  for (const kind of ['enrich', 'cycle', 'skill']) { const r = await ask(kind); assert.equal(r.status, 200, `${kind}: ${r.body.error}`) }
  assert.equal(await name('m1'), 'Кнопка отправки видна над клавиатурой')
  assert.deepEqual(there.sent.map(s => [s.runtimeId, s.env.CLAUDE_CONFIG_DIR]), Array(4).fill(['pc', undefined]))   // its own sign-in, and nothing of ours
  assert.deepEqual(calls().slice(n).map(c => [c.args.includes('--no-session-persistence'), c.args.includes('--allowedTools')]), Array(4).fill([true, false]))

  there.off('pc')   // and no subscription: said at once, the task keeps its first name
  const no = await ask('enrich'); assert.equal(no.status, 409); assert.match(no.body.error, /«Ноутбук» не на связи: включите этот компьютер или добавьте подписку Claude или ChatGPT/)
  assert.equal(await name('m2'), first)
  app.store.put('subscriptions', { id: 's4', orgId: 'o4', name: 'Claude', provider: 'anthropic', kind: 'plan', configDir: '/acct/P', models: ['claude-haiku-5-5'], createdAt: 1 }, 'o4')
  assert.equal((await ask('enrich')).status, 200); assert.equal(calls().at(-1).cfg, '/acct/P'); assert.equal(there.sent.length, 4)
  // the default place decides, as for the manager; one a person chose for the helper comes first
  there.on(app.store.get('runtimes', 'pc') as any); app.store.patch('orgs', 'o4', { runtime: 'pc' })
  assert.equal((await ask('enrich')).status, 200); assert.equal(there.sent.length, 5)
  process.env.FAKE_ASSIST_FAIL = '1'; const bad = await ask('enrich'); delete process.env.FAKE_ASSIST_FAIL
  assert.equal(bad.status, 502); assert.equal(there.sent.length, 6)
  app.store.patch('orgs', 'o4', { assistant: { subscriptionId: 's4' } })
  assert.equal((await ask('enrich')).status, 200); assert.equal(there.sent.length, 6)
})
