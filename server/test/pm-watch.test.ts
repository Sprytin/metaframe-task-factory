import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { type Watch, type Watches } from '../pm-watch.ts'
import { freePort } from './port.ts'
import { cloudOf, placeFor } from './pm-place.ts'

// the manager follows an order by itself: nobody writes in the chat between the order and its next step
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
process.env.SDLC_PM_WAKE_MS = '60'
const dir = mkdtempSync(join(tmpdir(), 'sdlc-watch-test-')), seen = join(dir, 'pm.jsonl')
process.env.FAKE_PM_FILE = seen
const port = await freePort(), base = `http://127.0.0.1:${port}`
const make = () => createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 0, log: () => {} })   // no places for runs: a started task stays in the queue
let app = make(), place = placeFor(app, base)

type D = Record<string, any>
class Client {
  cookie = ''
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: D }> {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie, connection: 'close' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: JSON.parse((await res.text()).trim().split('\n').at(-1) || '{}') }
  }
  async signup(email: string, name: string) { assert.equal((await this.req('POST', '/api/auth/signup', { email, name, password: 'long-enough-1' })).status, 200) }
}
const ann = new Client(), bob = new Client(), eve = new Client()
const calls = () => existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) as D[] : []
const until = async (f: () => unknown, what: string) => { const t = Date.now(); while (!f()) { assert.ok(Date.now() - t < 5000, what); await new Promise(r => setTimeout(r, 15)) } }
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
const doc = (t: string, id: string) => app.store.get(t as never, id) as D | undefined
const chat = () => (doc('projects', 'p1')!.pm ?? []) as D[]
const watches = () => (app.pm as unknown as { watches: Watches }).watches
const only = () => { const l = watches().of('p1'); assert.equal(l.length, 1); return l[0] }
const set = (id: string, c: D) => app.store.patch('tasks', `p1-t${id}`, c, 'test')
const finish = (id: string) => set(id, { stepId: 'done', state: 'done' })
/** What the manager's next turns do and say. */
const plan = (steps: Array<[string, D?]>, reply = 'Сделано.') => { process.env.FAKE_PM = JSON.stringify(steps.map(([n, a]) => [n, a ?? {}])); process.env.FAKE_PM_SAY = reply }
/** An order of a person: its answer makes these calls. */
async function order(steps: Array<[string, D?]>, by = ann) {
  plan(steps, 'Слежу.')
  const r = await by.req('POST', '/api/projects/p1/pm', { text: 'проследи' })
  for (const x of calls().at(-1)!.results) assert.equal(x.error, false, x.text)
  plan([])
  return r
}
const follow = (tasks: string[], more: D = {}): [string, D] => ['watch_save', { title: 'Выпуск двух', plan: 'Когда обе завершены, запустить SH-3 и сказать.', tasks, ...more }]

before(async () => {
  await app.listen()
  await ann.signup('ann@example.com', 'Аня')
  app.store.put('orgs', { id: 'o2', name: 'Евина', createdAt: 1 } as never, 'o2', 'test'); app.auth.invite('o2', 'eve@example.com', 'owner'); await eve.signup('eve@example.com', 'Ева')
  const nodes = [['in', 'trigger', 'Входящие'], ['work', 'step', 'В работе'], ['review', 'human', 'Приёмка'], ['done', 'end', 'Завершено']].map(([id, kind, title], i) => ({ id, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title, ...(kind === 'step' ? { agent: 'dev' } : {}) } }))
  const edges = [['in', 'work'], ['work', 'review'], ['review', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target }))
  const sub = (id: string, createdAt: number) => ({ id, orgId: 'o1', name: id, provider: 'anthropic', kind: 'plan', models: ['claude-sonnet-5-5'], createdAt })
  const imp = await ann.req('POST', '/api/import', { tables: {
    orgs: [{ id: 'o1', name: 'Орг', createdAt: 1 }], projects: [{ id: 'p1', orgId: 'o1', name: 'Магазин', key: 'SH', createdAt: 1 }], flows: [{ id: 'f1', projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0, nodes, edges }],
    agents: [{ id: 'a1', orgId: 'o1', name: 'dev', role: 'роль', engine: 'claude-code', model: 'claude-sonnet-5-5', subscriptionId: 's1', skills: [], mcp: [], tools: ['Read'], permissions: 'auto', systemPrompt: 'x', createdAt: 1 }],
    subscriptions: [sub('s1', 1), sub('s2', 2)],
  } })
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  for (const s of ['s1', 's2']) app.store.patch('subscriptions', s, { configDir: `/acct/${s}` }, 'server')
  place.on(cloudOf('o1'))
  app.auth.invite('o1', 'bob@example.com', 'member'); await bob.signup('bob@example.com', 'Боб'); assert.equal((await bob.req('POST', '/api/invites/accept', { orgId: 'o1' })).status, 200)
})
beforeEach(() => {
  (app.assist as unknown as { calls: Map<string, number[]> }).calls.clear()
  for (const w of watches().of('p1')) watches().remove(w)
  for (const k of [1, 2, 3]) app.store.put('tasks', { id: `p1-t${k}`, projectId: 'p1', flowId: 'f1', key: k, title: `Задача ${k}`, stepId: k === 3 ? 'in' : 'review', state: 'waiting', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1, log: [] } as never, 'o1', 'test')
  app.store.patch('projects', 'p1', { pm: [] }, 'server')
  plan([])
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('watch: both tasks finish, the manager starts the third and says so; nobody wrote in between', async () => {
  const r = await order([follow(['SH-1', 'SH-2'])])
  assert.match(r.body.acts[0].text, /Слежу: «Выпуск двух»/)
  assert.deepEqual(doc('projects', 'p1')!.watches.map((w: D) => [w.title, w.tasks, w.who]), [['Выпуск двух', ['p1-t1', 'p1-t2'], 'Аня']])
  assert.equal(doc('tasks', 'p1-t3')!.stepId, 'in')
  const n = chat().length, before = calls().length
  plan([], '[[тихо]]'); finish('1')
  await until(() => only().wakes === 1, 'the first event is a turn')
  assert.equal(chat().length, n, 'nothing to say: nothing in the chat')
  assert.match(calls().at(-1)!.prompt, /разбудило наблюдение[\s\S]*SH-1 «Задача 1»: было «Приёмка», ждёт человека, стало завершена/)
  plan([['task_start', { task: 'SH-3' }]], 'Обе завершены, запустил SH-3.'); finish('2')
  await until(() => chat().length > n, 'it wrote first')
  const m = chat().at(-1)!
  assert.equal(chat().length, n + 1); assert.equal(m.by, 'pm'); assert.equal(m.watch.title, 'Выпуск двух'); assert.match(m.text, /Обе завершены/); assert.equal(m.acts.length, 1)
  assert.deepEqual([doc('tasks', 'p1-t3')!.stepId, doc('tasks', 'p1-t3')!.state], ['work', 'queued']); assert.equal(calls().length, before + 2); assert.equal(calls().at(-1)!.resume, calls().at(-2)!.resume, 'the same session')
  await until(() => !watches().of('p1').length, 'nothing left to follow: the watch is over'); assert.deepEqual(doc('projects', 'p1')!.watches, [])
})

test('watch: the organization\'s manager follows tasks of its projects, also when a project\'s own manager moves them', async () => {
  const mine = () => (doc('orgs', 'o1')!.pm ?? []) as D[]
  const pace = (watches() as unknown as { d: { windowMs: number } }).d, usual = pace.windowMs; pace.windowMs = 1500   // it wakes after the answer that moved the task, not within it
  plan([follow(['SH-1'])], 'Слежу.'); assert.equal((await ann.req('POST', '/api/orgs/o1/pm', { text: 'проследи' })).status, 200); assert.equal(calls().at(-1)!.results[0].error, false, calls().at(-1)!.results[0].text)
  assert.deepEqual(doc('orgs', 'o1')!.watches.map((w: D) => w.title), ['Выпуск двух']); assert.deepEqual(doc('projects', 'p1')!.watches ?? [], [])
  // the wake can start before the mover's turn is over: its words are set at the move itself (that turn has its own already)
  const off = app.store.onChange(c => { if (c.id === 'p1-t1') plan([['task_start', { task: 'SH-3' }]], 'Запустил SH-3.') })
  plan([['task_move', { task: 'SH-1', step: 'done' }]])
  assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: 'закрой SH-1' })).status, 200); off()
  await until(() => mine().at(-1)!.watch, 'it wrote in its own chat')
  assert.equal(mine().at(-1)!.text, 'Запустил [SH-3](#/task/SH-3).'); assert.equal(doc('tasks', 'p1-t3')!.stepId, 'work')
  await until(() => !doc('orgs', 'o1')!.watches.length, 'the watch is over')
  pace.windowMs = usual
})

test('watch: events of one minute are one turn', async () => {
  await order([follow(['SH-1', 'SH-2'])]); const before = calls().length
  finish('1'); finish('2')
  await until(() => !watches().of('p1').length, 'done'); await pause(200)
  assert.equal(calls().length, before + 1); assert.match(calls().at(-1)!.prompt, /SH-1 [^\n]*завершена; SH-2 [^\n]*завершена/)
})

test('watch: it outlives a restart, and what happened while the server was down is news', async () => {
  await order([follow(['SH-1'])])
  await app.close(); app = make(); place = placeFor(app, base); place.on(cloudOf('o1'))
  finish('1'); plan([['task_start', { task: 'SH-3' }]], 'Запустил SH-3.')
  await app.listen()
  await until(() => chat().at(-1)!.watch, 'it wrote after the restart')
  assert.equal(doc('tasks', 'p1-t3')!.state, 'queued'); assert.match(chat().at(-1)!.text, /Запустил/)
})

test('watch: a person cancels it, another org cannot; a cancelled one does not wake', async () => {
  await order([follow(['SH-1'])]); const w = only(), before = calls().length
  assert.equal((await eve.req('DELETE', `/api/projects/p1/pm/watches/${w.id}`)).status, 404); assert.equal(watches().of('p1').length, 1)
  assert.equal((await bob.req('DELETE', `/api/projects/p1/pm/watches/${w.id}`)).status, 200); assert.deepEqual(doc('projects', 'p1')!.watches, [])
  assert.equal((await ann.req('DELETE', `/api/projects/p1/pm/watches/${w.id}`)).status, 404)
  finish('1'); await pause(300); assert.equal(calls().length, before)
  await order([]); assert.match(calls().at(-1)!.prompt, /человек отменил наблюдение «Выпуск двух»/)
  await order([]); assert.doesNotMatch(calls().at(-1)!.prompt, /человек отменил наблюдение/)
})

test('watch: the manager ends its own', async () => {
  await order([follow(['SH-1'])]); const w = only(), n = chat().length
  plan([['watch_end', { id: w.id }]], 'Больше не нужно, закончил.'); set('1', { state: 'failed', error: 'упало' })
  await until(() => !watches().of('p1').length, 'ended'); assert.equal(chat().length, n + 1); assert.equal(chat().at(-1)!.text, 'Больше не нужно, закончил.')
  assert.match(calls().at(-1)!.prompt, /стало «Приёмка», упала: упало/)
})

test('watch: nothing ends it by itself unless the person set a limit', async () => {
  await order([follow(['SH-1', 'SH-2'])]); const w = only()
  assert.deepEqual([w.until, w.maxWakes, w.maxUsd], [undefined, undefined, undefined]); assert.equal('until' in doc('projects', 'p1')!.watches[0], false)
  Object.assign(w, { wakes: 500, usd: 90 }); plan([], '[[тихо]]'); set('1', { state: 'failed' })
  await until(() => w.wakes === 501, 'woken'); await pause(150); assert.equal(only(), w)
  const { argv, prompt } = calls().at(-1)!
  assert.ok(!argv.includes('--max-turns') && !argv.includes('--max-budget-usd')); assert.doesNotMatch(prompt, /Предел от человека/)
})

test('watch: limits of turns, money and term a person has set end it, and the chat says so', async () => {
  for (const [c, why] of [[{ wakes: 39 }, /Больше не слежу за «Выпуск двух»: просыпался уже 40 раз/], [{ usd: 5.01 }, /потратил \$5\.01/], [{ until: 1 }, /вышел срок/]] as Array<[Partial<Watch>, RegExp]>) {
    set('1', { stepId: 'review', state: 'waiting' })
    await order([follow(['SH-1', 'SH-2'], { days: 7, max_wakes: 40, max_usd: 5 })]); assert.ok(doc('projects', 'p1')!.watches[0].until > Date.now()); Object.assign(only(), c); const before = calls().length
    plan([], '[[тихо]]'); if (c.wakes) set('1', { state: 'failed' })
    await until(() => !watches().of('p1').length, String(why))
    assert.match(chat().at(-1)!.text, why); assert.equal(calls().length, before + (c.wakes ? 1 : 0))
    ;(app.assist as unknown as { calls: Map<string, number[]> }).calls.clear()
  }
})

test('watch: what the manager itself does is no event', async () => {
  // in the answer to a person
  await order([follow(['SH-1', 'SH-2', 'SH-3']), ['task_start', { task: 'SH-3' }], ['task_stop', { task: 'SH-3' }]]); const before = calls().length
  await pause(300); assert.equal(calls().length, before)
  // and in a turn a watch started
  plan([['task_move', { task: 'SH-1', step: 'Входящие' }], ['task_update', { task: 'SH-2', priority: 'high' }]], 'Передвинул.'); set('1', { state: 'failed' })
  await until(() => only().wakes === 1, 'woken'); for (const x of calls().at(-1)!.results) assert.equal(x.error, false, x.text)
  assert.equal(doc('tasks', 'p1-t1')!.stepId, 'in')
  await pause(300); assert.equal(calls().length, before + 1); assert.equal(only().news.length, 0)
})

test('watch: a watch renewed in its own turn keeps its limits', async () => {
  await order([follow(['SH-1'], { max_wakes: 9 })]); only().wakes = 7
  plan([['watch_save', { title: 'Ещё раз', plan: 'снова', tasks: ['SH-2'] }]]); set('1', { state: 'failed' })
  await until(() => watches().of('p1').length === 2, 'made'); assert.deepEqual([watches().of('p1')[1].wakes, watches().of('p1')[1].maxWakes], [7, 9])
})

test('watch: a person writes while it works: their answer comes first, the event is not lost', async () => {
  await order([follow(['SH-1'])]); const n = chat().length
  process.env.FAKE_PM_SLEEP = '3000'; plan([['task_start', { task: 'SH-3' }]]); finish('1')
  await until(() => doc('tasks', 'p1-t3')!.state === 'queued', 'at work')
  delete process.env.FAKE_PM_SLEEP; plan([], 'Отвечаю.')
  const t0 = Date.now(), r = await ann.req('POST', '/api/projects/p1/pm', { text: 'как дела?' })
  assert.equal(r.status, 200); assert.equal(r.body.text, 'Отвечаю.'); assert.ok(Date.now() - t0 < 2500, 'it did not wait for the turn')
  await until(() => chat().at(-1)!.watch, 'the event came back')
  assert.deepEqual(chat().slice(n).map(m => m.by), ['you', 'pm', 'pm']); assert.match(calls().at(-1)!.prompt, /Уже сделано тобой в прерванном ответе/)
  assert.ok(chat().at(-1)!.acts.length, 'what the cut turn did is said')
})

test('watch: an event during an answer waits for its end', async () => {
  await order([follow(['SH-1'])])
  process.env.FAKE_PM_SLEEP = '400'; plan([], 'Ответ человеку.')
  const answer = ann.req('POST', '/api/projects/p1/pm', { text: 'расскажи' })
  await until(() => chat().at(-1)?.busy, 'answering'); delete process.env.FAKE_PM_SLEEP; finish('1'); await pause(150)
  assert.equal(chat().at(-1)!.busy, true); assert.equal((await answer).body.text, 'Ответ человеку.')
  await until(() => chat().at(-1)!.watch, 'then the event')
})

test('watch: no plan has limit left: it waits for the refill and goes on', async () => {
  await order([follow(['SH-1'])]); const before = calls().length, back = Date.now() + 900
  for (const s of ['s1', 's2']) app.store.patch('subscriptions', s, { limit5h: 0, reset5hAt: back }, 'server')
  plan([['task_start', { task: 'SH-3' }]], 'Запустил.'); finish('1')
  await pause(400); assert.equal(calls().length, before); assert.equal(only().wakes, 0)
  await until(() => chat().at(-1)!.watch, 'after the refill'); assert.ok(Date.now() >= back); assert.equal(doc('tasks', 'p1-t3')!.state, 'queued')
  for (const s of ['s1', 's2']) app.store.patch('subscriptions', s, { limit5h: undefined, reset5hAt: undefined }, 'server')
})

test('watch: a failing engine keeps the order and tries again later', async () => {
  await order([follow(['SH-1'])]); process.env.FAKE_PM_FAIL = 'boom'; finish('1')
  await until(() => only().fails === 1, 'failed'); delete process.env.FAKE_PM_FAIL
  assert.ok(only().retry! > Date.now() + 60_000); only().retry = 0
  await until(() => chat().at(-1)!.watch, 'went on')
})

test('watch: with no runtime it starts nothing and loses nothing, and goes on once there is one', async () => {
  await order([follow(['SH-1'])]); const before = calls().length, cloud = cloudOf('o1')
  place.off(cloud.id); finish('1'); await pause(400); assert.equal(calls().length, before); assert.equal(only().fails, 0)
  place.on(cloud); await until(() => chat().at(-1)!.watch, 'went on'); assert.equal(calls().length, before + 1); assert.match(calls().at(-1)!.prompt, /SH-1/)
})

test('watch: the time it set comes', async () => {
  await order([['watch_save', { title: 'Через час', plan: 'проверить SH-1', check_in_min: 60 }]]); const before = calls().length
  await pause(150); assert.equal(calls().length, before); only().at = Date.now()
  await until(() => chat().at(-1)!.watch, 'woken'); assert.match(calls().at(-1)!.prompt, /Пришло время проверки/); await until(() => !watches().of('p1').length, 'once')
})

test('watch: deleting still waits for a person, and the answer goes on with the order', async () => {
  await order([follow(['SH-1', 'SH-2'])])
  plan([['task_delete', { tasks: ['SH-3'] }]], 'Удалить SH-3?'); finish('1')
  await until(() => chat().at(-1)!.ask, 'asked'); assert.ok(doc('tasks', 'p1-t3')); await until(() => only().wakes === 1, 'over')
  plan([], 'Удалил, слежу дальше.')
  assert.equal((await ann.req('POST', '/api/projects/p1/pm/confirm', { messageId: chat().at(-1)!.id, yes: true })).status, 200); assert.equal(doc('tasks', 'p1-t3'), undefined)
  await until(() => only().wakes === 2, 'told'); assert.match(calls().at(-1)!.prompt, /человек подтвердил, сделано/)
})

test('watch: it has the rights of whoever ordered it, and goes when they leave the org', async () => {
  await order([follow(['SH-1'])], bob); const before = calls().length
  const id = only().userId
  const r = await ann.req('DELETE', `/api/orgs/o1/members/${id}`); assert.equal(r.status, 200, JSON.stringify(r.body))
  await until(() => !watches().of('p1').length, 'ended'); assert.match(chat().at(-1)!.text, /больше нет в организации/)
  finish('1'); await pause(200); assert.equal(calls().length, before)
})
