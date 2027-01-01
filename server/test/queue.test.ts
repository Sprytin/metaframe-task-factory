import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'
import { tomorrow, whenOf, whenWords } from '../../src/start-at.ts'
import { agentsOn, inTurn, placesOf, planStop, spentUntil, type Taking } from '../../src/queue.ts'

// how many agents work at once and who goes first.
// A run here lasts until it is stopped, so who works and who waits stands still while it is looked at
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-queue-'))
const port = await freePort(), base = `http://127.0.0.1:${port}`
const open = () => createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 6, log: () => {} })
let app = open()
let cookie = ''
const req = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  const out = await res.json() as any
  assert.ok(res.ok && !out.failed?.length, JSON.stringify(out)); return out
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
const patch = (table: string, id: string, changes: Record<string, unknown>, unset: string[] = []) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'patch', id, changes, unset }] })
const task = (id: string) => app.store.get('tasks', id) as any
const until = async (fn: () => unknown, what: string, ms = 8000) => { for (const end = Date.now() + ms; !fn();) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 15)) } }
const working = () => (app.store.all('tasks') as any[]).filter(t => t.agentRun?.status === 'running').map(t => t.id).sort()
const works = (...ids: string[]) => until(() => working().join() === [...ids].sort().join(), `${ids} work, now ${working()}`)
const settle = () => new Promise(r => setTimeout(r, 150))
/** What a waiting card says: why, how many of how many, its turn. */
const waits = (id: string) => { const w = task(id).agentRun?.wait; return w && [w.reason, w.busy, w.of, w.place] }
const says = (id: string, ...w: unknown[]) => until(() => JSON.stringify(waits(id)) === JSON.stringify(w), `${id}: ${w}`).catch(() => assert.deepEqual(waits(id), w))
const stop = (id: string) => req('POST', `/api/tasks/${id}/stop`)
let key = 0
const add = (id: string, stepId = 'work', over: Record<string, unknown> = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f', key: ++key, title: id, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key, ...over })
const step = (id: string, title: string, agent = 'dev') => ({ id, data: { kind: 'step', title, agent } })
const ids = ['in', 'plan', 'work', 'check', 'done']
const flow = (id: string, agent: string) => ({ id, projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0, nodes: [{ id: 'in', data: { kind: 'trigger', title: 'Входящие' } },
  step('plan', 'Планирование', agent), step('work', 'В работе', agent), step('check', 'Проверка', agent), { id: 'done', data: { kind: 'end', title: 'Завершено' } }], edges: ids.slice(1).map((target, i) => ({ source: ids[i], target })) })

before(async () => {
  process.env.FAKE_SLEEP = '60000'
  await app.listen()
  await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  for (const s of ['s1', 's2']) app.store.put('subscriptions', { id: s, orgId: 'o1', name: s, provider: 'anthropic', kind: 'plan', models: [], configDir: `/acct/${s}`, createdAt: 1 }, 'o1', 'test')
  for (const [name, subscriptionId] of [['dev', 'pool'], ['solo', 's2']]) await put('agents', { id: name, orgId: 'o1', name, engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId, createdAt: 0 })
})
beforeEach(async () => {
  for (const t of app.store.all('tasks')) app.store.delete('tasks', t.id, 'test')
  await until(() => app.runner.idle, 'the runs of the test before ended')
  await put('pools', { id: 'pool', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 4, createdAt: 0 })
  await put('flows', flow('f', 'dev')); await put('flows', flow('f-solo', 'solo'))
})
after(async () => { delete process.env.FAKE_SLEEP; await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('a pool of 4 and five tasks: four work, the fifth says why; both numbers count at once, and the lower one wins', async () => {
  for (const id of ['a', 'b', 'c', 'd', 'e']) await add(id)
  await works('a', 'b', 'c', 'd'); await says('e', 'slots', 4, 4, 1)
  assert.match(task('e').agentRun.wait.note, /«Основной».* 4 из 4/)
  assert.ok(!task('e').log?.some((l: any) => /Основной/.test(l.text)), 'a turn in the queue is no history')
  // the cycle's own number: nobody is stopped, new ones wait for it
  await patch('flows', 'f', { parallel: 2 }); await says('e', 'cycle', 4, 2, 1)
  await stop('a'); await stop('b'); await says('e', 'cycle', 2, 2, 1); assert.deepEqual(working(), ['c', 'd'])
  await add('g'); await says('g', 'cycle', 2, 2, 2)
  await patch('flows', 'f', { parallel: 3 }); await works('c', 'd', 'e'); await says('g', 'cycle', 3, 3, 1)
  await patch('flows', 'f', {}, ['parallel']); await works('c', 'd', 'e', 'g')
  // and the pool's
  await add('h'); await says('h', 'slots', 4, 4, 1)
  await patch('pools', 'pool', { slots: 5 }); await works('c', 'd', 'e', 'g', 'h')
})

test('one place: the task closest to the end goes first, whoever came before', async () => {
  await patch('pools', 'pool', { slots: 1 })
  await add('now'); await works('now')
  await add('p', 'plan', { priority: 'urgent' }); await add('w', 'work'); await add('c', 'check')
  await says('c', 'slots', 1, 1, 1); await says('w', 'slots', 1, 1, 2); await says('p', 'slots', 1, 1, 3)
  await stop('now'); await works('c'); await stop('c'); await works('w'); await stop('w'); await works('p')
})

test('on one step: the more important first, then the one that came first; carried away and back it keeps its turn', async () => {
  await patch('pools', 'pool', { slots: 1 })
  await add('now'); await works('now')
  await add('first'); await add('second'); await says('second', 'slots', 1, 1, 2)
  await patch('tasks', 'first', { stepId: 'in' }); await says('second', 'slots', 1, 1, 1)
  await add('third')
  await patch('tasks', 'first', { stepId: 'work' }); await says('first', 'slots', 1, 1, 1); await says('second', 'slots', 1, 1, 2); await says('third', 'slots', 1, 1, 3)
  const before = task('second').updatedAt
  await patch('tasks', 'third', { priority: 'urgent' }); await says('third', 'slots', 1, 1, 1); await says('second', 'slots', 1, 1, 3)
  assert.equal(task('second').updatedAt, before, 'another turn is no change of the task')
  // the turn is the server's: nobody writes himself to the front
  await patch('tasks', 'second', { came: { work: 1 } }); assert.notEqual(task('second').came.work, 1)
  await stop('now'); await works('third')
})

test('by hand the cycle has its own order; by default it is right to left again, and what was set by hand is kept', async () => {
  await patch('pools', 'pool', { slots: 1 })
  await add('now'); await works('now')
  await add('c', 'check'); await add('p', 'plan', { priority: 'urgent' }); await add('w', 'work')
  await says('c', 'slots', 1, 1, 1); await says('w', 'slots', 1, 1, 2); await says('p', 'slots', 1, 1, 3)
  // the waiting ones change places at once
  await patch('flows', 'f', { manual: true, turn: ['priority', 'end', 'came'], parallel: 1 })
  await says('p', 'cycle', 1, 1, 1); await says('c', 'cycle', 1, 1, 2); await says('w', 'cycle', 1, 1, 3)
  await patch('flows', 'f', { manual: false }); await says('c', 'slots', 1, 1, 1); await says('p', 'slots', 1, 1, 3)
  await patch('flows', 'f', { manual: true }); await says('p', 'cycle', 1, 1, 1)
  await stop('now'); await works('p')
  await add('p2', 'plan', { priority: 'urgent' }); await says('p2', 'cycle', 1, 1, 1)
  await patch('flows', 'f', { manual: false }); await says('p2', 'slots', 1, 1, 3); await stop('p'); await works('c')
})

test('a card put in its turn by hand: next to start, by its neighbours, kept over a restart; nobody at work is stopped', async () => {
  const turn = (id: string, at = {}) => req('POST', `/api/tasks/${id}/turn`, at)
  await patch('pools', 'pool', { slots: 1 })
  await add('now'); await works('now')
  await add('c', 'check'); await add('u', 'work', { priority: 'urgent' }); await add('w'); await add('x', 'in')
  await says('c', 'slots', 1, 1, 1); await says('w', 'slots', 1, 1, 3)
  const before = task('w').updatedAt
  await turn('w'); await says('w', 'slots', 1, 1, 1); await says('c', 'slots', 1, 1, 2); await says('u', 'slots', 1, 1, 3)
  assert.equal(task('w').updatedAt, before); assert.deepEqual(working(), ['now'])
  await turn('c', { after: 'u' }); await says('c', 'slots', 1, 1, 3); await turn('c', { before: 'u' }); await says('c', 'slots', 1, 1, 2)
  // an urgent one that comes later stands after those put by hand
  await add('late', 'check', { priority: 'urgent' }); await says('late', 'slots', 1, 1, 4); await says('u', 'slots', 1, 1, 3)
  // the turn is the server's: a client does not write it
  await patch('tasks', 'u', { agentRun: { ...task('u').agentRun, turn: -1 } }); await settle(); await says('u', 'slots', 1, 1, 3)
  // one nobody was to work is started by the same: no place, so it is the next; the answer says why beforehand
  assert.equal((await req('GET', '/api/tasks/u/turn')).wait.reason, 'slots')
  await patch('tasks', 'x', { stepId: 'work' }); await says('x', 'slots', 1, 1, 5); await stop('x')
  await turn('x'); await says('x', 'slots', 1, 1, 1); await says('w', 'slots', 1, 1, 2)
  await app.close(); app = open(); await app.listen(); await fetch(`${base}/api/health`).catch(() => {})   // the connection to the old one
  await works('now'); await says('x', 'slots', 1, 1, 1); await says('w', 'slots', 1, 1, 2); await says('c', 'slots', 1, 1, 3)
  assert.match(app.runner.turnTask('now').error!, /уже в работе/)
  await stop('now'); await works('x'); assert.equal(task('x').agentRun.turn, undefined, 'used up'); await stop('x'); await works('w')
  // a free place: it starts at once, and no more work than there are places
  await stop('c'); await patch('pools', 'pool', { slots: 4 }); await works('w', 'u', 'late')
  assert.equal((await req('GET', '/api/tasks/c/turn')).wait, undefined)
  await turn('c'); await works('w', 'u', 'late', 'c')
})

test('an order set by hand moves only the tasks of its cycle', () => {
  const t = (id: string, flowId: string, stepId: string, priority = 'normal') => ({ id, flowId, stepId, priority, createdAt: 0 })
  const tasks = [t('a-plan', 'a', 'plan', 'urgent'), t('b-plan', 'b', 'plan', 'urgent'), t('b-work', 'b', 'work'), t('a-check', 'a', 'check')]
  const order = (a?: Taking) => inTurn(tasks, x => ({ plan: 2, work: 1, check: 0 })[x.stepId]!, id => id === 'a' ? a : undefined).map(x => x.id)
  assert.deepEqual(order(), ['a-check', 'b-work', 'a-plan', 'b-plan'])
  assert.deepEqual(order({ manual: true, turn: ['priority'] }), ['a-plan', 'b-work', 'a-check', 'b-plan'])
})

test('a subscription without a pool has a number too, the server has its own, and a full pool holds back only its tasks', async () => {
  await patch('pools', 'pool', { slots: 1 }); await patch('subscriptions', 's2', { slots: 2 })
  await add('a', 'check'); await add('b', 'check')
  for (const id of ['x', 'y', 'z']) await add(id, 'plan', { flowId: 'f-solo' })
  await works('a', 'x', 'y'); await says('b', 'slots', 1, 1, 1); await says('z', 'sub', 2, 2, 1)
  await patch('pools', 'pool', { slots: 9 }); await patch('subscriptions', 's2', { slots: 9 })
  for (const id of ['k', 'l']) await add(id)
  await until(() => working().length === 6, 'six work'); await settle()
  assert.deepEqual(waits('l'), ['server', 6, 6, 1])
})

test('a run that goes on to the next step keeps the count right', async () => {
  process.env.FAKE_SLEEP = '50'
  await patch('pools', 'pool', { slots: 2 })
  let most = 0
  const look = setInterval(() => { most = Math.max(most, working().length) }, 3)
  try {
    for (const id of ['a', 'b', 'c', 'd', 'e']) await add(id, 'plan')
    await until(() => ['a', 'b', 'c', 'd', 'e'].every(id => task(id).stepId === 'done'), 'all done', 20_000)
  } finally { clearInterval(look); process.env.FAKE_SLEEP = '60000' }   // left on, it would keep a failed check from ever ending
  assert.equal(most, 2)
})

test('a restart holds nobody: the two working go on, each once, and keep their places; the rest go in their turn', async () => {
  process.env.FAKE_SLEEP = '1500'
  await patch('pools', 'pool', { slots: 2 })
  const since = Date.now()
  await add('a', 'plan'); await add('b', 'check'); await works('a', 'b')
  await add('c', 'plan'); await add('d'); await says('d', 'slots', 2, 2, 1)
  await app.close(); app = open(); await app.listen()
  assert.deepEqual(working().sort(), ['a', 'b'], 'their places are taken'); await says('d', 'slots', 2, 2, 1)
  await until(() => ['a', 'b', 'c', 'd'].every(id => task(id).stepId === 'done'), 'all done', 20_000)
  const runs = (app.store.all('runs') as any[]).filter(r => ['a', 'b', 'c', 'd'].includes(r.taskId) && r.startedAt >= since)
  assert.ok(runs.every(r => r.status === 'ok'), 'no run was cut off')
  assert.equal(runs.filter(r => r.taskId === 'b').length, 1)
  process.env.FAKE_SLEEP = '60000'
})

test('a person interrupts a task at work in a full pool: it goes on in its own place, before the whole queue, and is never shown as queued', async () => {
  await patch('agents', 'dev', { model: 'claude-opus-5-5' })   // one with levels of thinking
  await patch('pools', 'pool', { slots: 2 })
  await add('cut', 'plan'); await add('mate', 'plan'); await works('cut', 'mate'); await until(() => task('cut').costUsd > 0, 'it has a session')
  await add('urgent', 'check', { priority: 'urgent' }); await says('urgent', 'slots', 2, 2, 1)
  const runs = () => (app.store.all('runs') as any[]).filter(r => r.taskId === 'cut'), seen: string[] = []
  let most = 0
  const off = app.store.onChange(() => {
    const r = task('cut')?.agentRun
    most = Math.max(most, working().length)
    seen.push(!r ? 'nobody' : r.status === 'running' || r.first && !r.wait ? 'at work' : 'queued', `${task('cut')?.spent?.now?.whose}'s time`, `state ${task('cut')?.state}`)
  })
  const same = async (what: string, n: number) => {
    await until(() => runs()[0].entries.length === n && task('cut').agentRun?.status === 'running', `${what}: goes on`)
    await settle()
    assert.deepEqual([...new Set(seen)].sort(), ["agent's time", 'at work', 'state running'], what)
    assert.deepEqual(working(), ['cut', 'mate'], what); assert.equal(runs().length, 1, `${what}: the same session`); assert.equal(task('cut').agentRun.first, undefined)
  }
  try {
    await patch('tasks', 'cut', { comments: [{ id: 'm1', by: 'someone', at: Date.now(), text: 'и мобильную тоже' }] })
    await req('POST', '/api/tasks/cut/now'); await same('«Отправить сейчас»', 2)
    assert.deepEqual(runs()[0].entries[1].took, ['m1'])
    // another level of thinking interrupts it too
    await until(() => runs()[0].turns.some((t: any) => t.entry === 1 && t.output.length), 'it works again')
    await patch('tasks', 'cut', { assignee: 'dev', pick: { agent: 'dev', level: 'high' } }); await same('another level', 3)
    assert.equal(most, 2)
    // it cannot go on at once: the reason is on the task, and the place goes to the next one
    app.store.patch('subscriptions', 's1', { limit5h: 0, reset5hAt: Date.now() + 3_600_000 }, 'test')
    await req('POST', '/api/tasks/cut/now'); await until(() => task('cut').agentRun?.wait?.reason === 'limit', 'the limit is named')
    assert.equal(task('cut').agentRun.status, 'queued'); assert.equal(task('cut').state, 'queued')
  } finally { off(); await patch('agents', 'dev', { model: 'claude-haiku-5-5' }); app.store.patch('subscriptions', 's1', { limit5h: 100 }, 'test') }
})

test('a start put off: moved, taken back, by itself at its time, after a server that was down, into the queue when there is no limit', async () => {
  const later = (id: string, at: number | null) => fetch(`${base}/api/tasks/${id}/later`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: JSON.stringify({ at }) }).then(async r => [r.status, (await r.json()).error])
  const said = (id: string) => task(id).log.map((l: any) => l.text).join('\n'), hour = 3_600_000, soon = () => Date.now() + 700
  await req('PATCH', '/api/me', { tz: 'Asia/Jakarta' }); assert.equal((await req('GET', '/api/me')).user.tz, 'Asia/Jakarta')
  for (const t of app.store.all('tasks') as any[]) if (t.agentRun) await stop(t.id)
  await patch('pools', 'pool', { slots: 6 })
  for (const id of ['l1', 'l2', 'l3', 'l4', 'l5']) await add(id, 'in')
  // put off, moved, taken back
  const at = Date.UTC(new Date().getUTCFullYear() + 1, 0, 9, 18, 0)
  const far = at - Date.now() < 360 * 86_400_000 ? at : Date.now() + 30 * 86_400_000
  assert.deepEqual(await later('l1', far), [200, undefined]); assert.deepEqual([task('l1').startAt.at, task('l1').startAt.tz], [far, 'Asia/Jakarta'])
  if (far === at) assert.match(said('l1'), /откладывает запуск на 10 янв\.? в 01:00/)
  await later('l1', far + hour); assert.equal(task('l1').startAt.at, far + hour); assert.match(said('l1'), /переносит запуск на/)
  await later('l1', null); assert.equal(task('l1').startAt, undefined); assert.match(said('l1'), /отменяет отложенный запуск/)
  assert.deepEqual(await later('l1', null), [409, 'Запуск не отложен']); assert.deepEqual(await later('l1', Date.now() - 1), [409, 'Это время уже прошло'])
  // a client does not write it
  await patch('tasks', 'l1', { startAt: { at: soon() } }); assert.equal(task('l1').startAt, undefined)
  // started by hand or moved to an agent earlier: the time is gone; one started now cannot be put off
  await later('l2', far); await req('POST', '/api/tasks/l2/start'); await works('l2'); await until(() => !task('l2').startAt, 'no time left'); assert.deepEqual(await later('l2', far), [409, 'Задача уже в работе'])
  await later('l5', far); await patch('tasks', 'l5', { stepId: 'work' }); await works('l2', 'l5'); await until(() => !task('l5').startAt, 'no time left after a move'); await stop('l5')
  // by itself, on time
  await later('l1', soon()); await works('l1', 'l2'); assert.match(said('l1'), /Запущено в назначенное время/); assert.equal(task('l1').startAt, undefined)
  // the server was down at the time, if only for a moment
  await later('l3', far); await app.close(); const down = Date.now(); await new Promise(r => setTimeout(r, 5))
  app = open(); app.store.patch('tasks', 'l3', { startAt: { ...task('l3').startAt, at: down } }, 'test'); await app.listen(); await fetch(`${base}/api/health`).catch(() => {})
  await works('l1', 'l2', 'l3'); assert.match(said('l3'), /Запущено с опозданием: .* сервер не работал/)
  // no limit left: it stands in the queue and says why
  for (const s of ['s1', 's2']) app.store.patch('subscriptions', s, { limit5h: 0, reset5hAt: Date.now() + hour }, 'test')
  try { await later('l4', soon()); await until(() => task('l4').agentRun?.wait?.reason === 'limit', 'the limit is named'); assert.equal(task('l4').state, 'queued') }
  finally { for (const s of ['s1', 's2']) app.store.patch('subscriptions', s, { limit5h: 100 }, 'test') }
  await works('l1', 'l2', 'l3', 'l4')
})

test('when a person says «01:00»: the nearest, on their clock', () => {
  const now = Date.parse('2026-12-23T10:00:00Z'), tz = 'Asia/Jakarta', iso = (s: string, zone = tz) => { const at = whenOf(s, now, zone); return at && new Date(at).toISOString().slice(0, 16) }
  assert.deepEqual(['01:00', '17:30', '9:00', '2026-12-25 14:30', '+90m', '+2h', '2026-12-24T01:00:00+09:00'].map(s => iso(s)),
    ['2026-12-23T18:00', '2026-12-23T10:30', '2026-12-24T02:00', '2026-12-25T07:30', '2026-12-23T11:30', '2026-12-23T12:00', '2026-12-23T16:00'])
  for (const s of ['ночью', '25:00', '2026-02-31 10:00', '']) assert.equal(iso(s), undefined, s)
  // «Завтра утром» is tomorrow before nine too: 05:22 and 00:10 there
  for (const s of ['2026-12-22T22:22:00Z', '2026-12-22T17:10:00Z', '2026-12-23T10:00:00Z']) assert.equal(new Date(tomorrow('09:00', Date.parse(s), tz)).toISOString(), '2026-12-24T02:00:00.000Z', s)
  // the day the clocks change
  assert.equal(iso('2027-03-28 09:00', 'Europe/Berlin'), '2027-03-28T07:00'); assert.equal(iso('2027-03-27 09:00', 'Europe/Berlin'), '2027-03-27T08:00')
  const at = (s: string) => whenWords(Date.parse(s), now, tz)
  assert.deepEqual([at('2026-12-23T10:45:00Z'), at('2026-12-23T18:00:00Z')], ['сегодня в 17:45', 'завтра в 01:00']); assert.match(at('2026-12-25T07:30:00Z'), /^25 дек\.? в 14:30$/)
})

test('this computer: its number is set above what the memory gives and below, holds nobody back at work and outlives a restart', async () => {
  const here = () => req('GET', '/api/runtimes/here?org=o1'), set = (slots: number) => req('PATCH', '/api/runtimes/here?org=o1', { slots })
  await patch('pools', 'pool', { slots: 20 })
  for (const id of ['a', 'b', 'c', 'd', 'e', 'g', 'h']) await add(id)
  await works('a', 'b', 'c', 'd', 'e', 'g'); await says('h', 'server', 6, 6, 1)
  await set(7); await works('a', 'b', 'c', 'd', 'e', 'g', 'h')
  await set(2); await add('i'); await says('i', 'server', 7, 2, 1); assert.equal(working().length, 7)
  for (const slots of [0, 100, 1.5]) await assert.rejects(set(slots), /от 1 до 99/)
  await assert.rejects(req('PATCH', '/api/runtimes/here?org=other', { slots: 50 }), 'only an owner')
  for (const t of app.store.all('tasks')) app.store.delete('tasks', t.id, 'test')
  await until(() => app.runner.idle, 'all ended')
  await app.close(true); app = open(); await app.listen()
  const { maxRuns, fits } = await here(); assert.deepEqual([maxRuns, fits], [2, 6])
  await set(6); assert.equal((await here()).maxRuns, 6)
})

test('the places of a cycle: its agents\' pools and subscriptions, each once; a step switched off gives none', () => {
  const f = flow('f', 'dev'); f.nodes.push(step('x', 'Ещё', 'solo'), { id: 'off', data: { kind: 'step', title: 'Выключен', agent: 'other', disabled: true } as any })
  const agents = [{ name: 'dev', subscriptionId: 'pool' }, { name: 'solo', subscriptionId: 's2' }, { name: 'other', subscriptionId: 's1' }]
  assert.deepEqual(placesOf(f, agents, [{ id: 'pool', name: 'Основной', slots: 3 }], [{ id: 's1', name: 'S1' }, { id: 's2', name: 'S2' }]).map(p => [p.name, p.pool, p.slots]), [['Основной', true, 3], ['S2', false, 4]])
})

// what one broken task, cycle or pool may do to the rest
const fail = (id: string) => until(() => task(id).state === 'failed', `${id} failed, now ${task(id).state}`)
// deleted from any tab: the server moves the agents, and what waited goes on by itself
test('a deleted pool: its agents go on with its first subscription for their engine, or wait when it has none', async () => {
  const on = () => app.store.get('agents', 'dev')!.subscriptionId, del = (table: string, id: string) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'delete', id }] })
  const again = async (members: string[]) => { await put('pools', { id: 'pool', orgId: 'o1', name: 'Основной', members, strategy: 'most-left', slots: 1, createdAt: 0 }); await patch('agents', 'dev', { subscriptionId: 'pool' }) }
  const plan = (id: string, provider = 'anthropic', more = {}) => app.store.put('subscriptions', { id, orgId: 'o1', name: id, provider, kind: 'plan', models: [], configDir: `/acct/${id}`, createdAt: 2, ...more }, 'o1', 'test')
  try {
    plan('gpt', 'openai'); plan('out', 'anthropic', { status: 'expired' })
    // one
    await again(['gpt', 's1']); await add('a'); await works('a'); await add('b'); await says('b', 'slots', 1, 1, 1)
    await del('pools', 'pool'); await works('a', 'b'); assert.equal(on(), 's1')
    // several: in the pool's order, a signed-out one after those that can work
    await again(['out', 's2', 's1']); await del('pools', 'pool'); assert.equal(on(), 's2')
    // none, and several elsewhere: nobody chooses for the person
    await again(['gpt']); await del('pools', 'pool'); assert.equal(on(), 'pool')
    // a subscription: out of its pools, and its own agents go on only with the one that is left
    await again(['s1', 's2']); await del('subscriptions', 's1'); assert.deepEqual(app.store.get('pools', 'pool')!.members, ['s2']); assert.equal(on(), 'pool')
    plan('s1'); await patch('agents', 'dev', { subscriptionId: 's1' }); await del('subscriptions', 's1'); assert.equal(on(), 's2')
  } finally { await patch('agents', 'dev', { subscriptionId: 'pool' }); for (const id of ['gpt', 'out']) app.store.delete('subscriptions', id, 'test'); plan('s1', 'anthropic', { createdAt: 1 }) }
})

test('an agent still on a pool deleted long ago works on the only subscription that fits; with two its task says to choose', async () => {
  const server = process.env.SDLC_SERVER_LOGIN; delete process.env.SDLC_SERVER_LOGIN   // with it an agent on nothing has the server's own sign-in
  try {
    app.store.delete('pools', 'pool', 'test')
    await add('a'); await until(() => task('a').agentRun?.wait?.reason === 'unset', 'two fit'); assert.equal(task('a').agentRun.wait.agent, 'dev')
    const s1 = app.store.get('subscriptions', 's1')!; app.store.delete('subscriptions', 's1', 'test')
    await works('a'); assert.equal((app.store.find('runs', 'taskId', 'a', 'o1')[0] as any).subscriptionId, 's2')
    app.store.put('subscriptions', s1, 'o1', 'test')
  } finally { if (server !== undefined) process.env.SDLC_SERVER_LOGIN = server }
})

test('a malformed pool fails the task that needs it; the server and the others in the queue go on', async () => {
  app.store.put('pools', { id: 'pool', orgId: 'o1', name: 'Без списка' }, 'o1', 'test')
  await add('bad'); await add('good', 'work', { flowId: 'f-solo' })
  await fail('bad'); assert.match(task('bad').error, /Сбой запуска/); await works('good')
})

test('steps that are off are passed in one move; a ring of them fails the task instead of hanging the server', async () => {
  const off = (...ids: string[]) => { const f = flow('f', 'dev'); for (const n of f.nodes) if (ids.includes(n.id)) Object.assign(n.data, { disabled: true }); return f }
  await put('flows', off('plan', 'work')); await add('a', 'plan'); await until(() => task('a').stepId === 'check', 'a passed both')
  assert.equal(task('a').log.filter((l: any) => /«Планирование», «В работе» выключены/.test(l.text)).length, 1)
  const ring = off('plan', 'work'); ring.edges = [{ source: 'plan', target: 'work' }, { source: 'work', target: 'plan' }]
  await put('flows', ring); await add('b', 'plan'); await fail('b'); assert.match(task('b').error, /выключены/); assert.equal(task('b').stepId, 'plan')
})

test('a start that fails: not the failure of a task that has moved on, and a question gives the step back', async () => {
  const runner = app.runner as any, real = runner.workspace
  let fall = () => {}
  runner.workspace = () => new Promise((_, no) => { fall = () => no(new Error('git')) })
  try {
    await add('a'); await until(() => runner.starting.has('a'), 'a starts')
    await patch('tasks', 'a', { stepId: 'in' }); fall(); await until(() => !runner.starting.has('a'), 'a let go')
    assert.deepEqual([task('a').state, task('a').error, task('a').stepId], ['queued', undefined, 'in'])
    fall = () => {}; await add('b'); await until(() => runner.starting.has('b'), 'b starts'); fall(); await fail('b'); assert.match(task('b').error, /git/)
    await add('c', 'in', { comments: [] }); runner.addCalls('c', [{ agent: 'dev', comment: 'x' }])
    await until(() => runner.starting.has('c'), 'c is asked'); fall(); await until(() => !task('c').agentRun, 'c is given back')
    assert.deepEqual([task('c').state, task('c').error], ['queued', undefined]); assert.match(task('c').log.at(-1).text, /dev не смог ответить: .*git/)
  } finally { runner.workspace = real }
})

test('said while the folder is being made: in the first message of the run', async () => {
  const runner = app.runner as any, real = runner.workspace
  let go = () => {}; const gate = new Promise<void>(ok => { go = ok })
  runner.workspace = async (...a: unknown[]) => { await gate; return real.apply(runner, a) }
  try {
    await add('a'); await until(() => runner.starting.has('a'), 'a starts')
    await patch('tasks', 'a', { comments: [{ id: 'late', by: 'user', at: Date.now(), text: 'возьми синий' }] }); go(); await works('a')
    const run = app.store.get('runs', task('a').agentRun.runId) as any
    assert.match(run.turns[0].input.at(-1).body, /возьми синий/)
  } finally { runner.workspace = real }
})

test('connectors whose names an engine reads alike are all given, and none takes the place of the task server', () => {
  const of = (name: string) => ({ name, transport: 'http', url: `https://${encodeURIComponent(name)}.example` })
  const { mcp } = (app.runner as any).mcpOf('t', [of('Почта'), of('Диски'), of('sdlc')])
  assert.deepEqual(Object.keys(mcp), ['sdlc', '_____', '______2', 'sdlc_2']); assert.match(mcp.sdlc.url, /\/api\/mcp$/)
})

// «Подписки» said «Готова» on a plan the runner would not use; both now ask this one rule
test('a plan is spent while a window at 2% or less has not refilled, until the later of its spent refills', () => {
  const now = 1_000_000, h = 3_600_000
  assert.equal(spentUntil({ limit5h: 77, reset5hAt: now + h, limitWeek: 14, resetWeekAt: now + 9 * h }, now), undefined)
  assert.equal(spentUntil({ limit5h: 1, reset5hAt: now + h, limitWeek: 14, resetWeekAt: now + 9 * h }, now), now + h)
  assert.equal(spentUntil({ limit5h: 100, reset5hAt: now + h, limitWeek: 2, resetWeekAt: now + 90 * h }, now), now + 90 * h)
  assert.equal(spentUntil({ limit5h: 0, reset5hAt: now + h, limitWeek: 0, resetWeekAt: now + 90 * h }, now), now + 90 * h)
  assert.equal(spentUntil({ limit5h: 0, reset5hAt: now - 1 }, now), undefined, 'a refilled window is not spent')
  assert.equal(spentUntil({ limit5h: 3, reset5hAt: now + h }, now), undefined)
})

test('the limits widget says what stops a plan: an unpaid bill over its percent, then a spent window', () => {
  const now = 1_000_000, at = (t: number) => String(t)
  assert.deepEqual(planStop({ limit5h: 33, refusal: { reason: 'Просрочена оплата' } }, at, now), { text: 'Просрочена оплата', warn: false })
  assert.deepEqual(planStop({ refusal: { reason: 'Нужен вход' } }, at, now), { text: 'Нужен вход', warn: true })
  assert.deepEqual(planStop({ limit5h: 0, reset5hAt: now + 5 }, at, now), { text: `Исчерпан до ${now + 5}`, warn: false })
  assert.equal(planStop({ limit5h: 33, limitWeek: 50 }, at, now), undefined)
})

test('who works on a subscription: through a pool too, and who is left without one when it goes', () => {
  const sub = (id: string, provider = 'anthropic') => ({ id, provider }), agent = (name: string, subscriptionId?: string, engine = 'claude-code') => ({ name, subscriptionId, engine })
  const agents = [agent('direct', 's1'), agent('pooled', 'p1'), agent('codex', 'p1', 'codex'), agent('other', 's2'), agent('none')]
  const on = (members: string[], ready: Array<ReturnType<typeof sub>>) => { const r = agentsOn(sub('s1'), agents, [{ id: 'p1', members }], ready); return [r.all, r.left].map(l => l.map(a => a.name)) }
  assert.deepEqual(on(['s1'], [sub('s1'), sub('s2')]), [['direct', 'pooled'], ['direct', 'pooled']])
  assert.deepEqual(on(['s1', 's2'], [sub('s1'), sub('s2')]), [['direct', 'pooled'], ['direct']])
  // neither ChatGPT nor an account nobody is signed in to takes over a Claude agent
  assert.deepEqual(on(['s1', 'gpt'], [sub('s1'), sub('gpt', 'openai')]), [['direct', 'pooled'], ['direct', 'pooled']])
  assert.deepEqual(on(['s1', 's2'], [sub('s1')]), [['direct', 'pooled'], ['direct', 'pooled']])
  assert.deepEqual(on(['s2'], [sub('s1'), sub('s2')]), [['direct'], ['direct']])
})
