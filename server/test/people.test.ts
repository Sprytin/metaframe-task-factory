// People by name: a person is stored by their id,
// and everyone in the organization reads the same name and photo for it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { GONE, isPerson, mentions, nowDoes, personFor, present, refName, stepPerson, withoutYou, type Person } from '../../src/people.ts'
import { freePort } from './port.ts'

type D = Record<string, any>
const dir = mkdtempSync(join(tmpdir(), 'sdlc-people-test-'))
const port = await freePort(), base = `http://127.0.0.1:${port}`
const make = () => createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
let app = make()
const PHOTO = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='

class Client {
  cookie = ''; id = ''; tab = Math.random().toString(36).slice(2)
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: D }> {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie, connection: 'close' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: await res.json() as D }
  }
  async signup(email: string, name: string) { const r = await this.req('POST', '/api/auth/signup', { email, name, password: 'long-enough-1' }); assert.equal(r.status, 200); this.id = r.body.user.id }
  async op(table: string, op: 'put' | 'patch', id: string, x: D) { return (await this.req('POST', '/api/ops', { client: this.tab, ops: [{ table, op, id, ...(op === 'put' ? { doc: { ...x, id } } : { changes: x }) }] })).body }
  async people(): Promise<Person[]> { return (await this.req('GET', '/api/snapshot')).body.tables.people }
}
const ann = new Client(), bob = new Client(), eve = new Client()
const task = (id: string) => app.store.get('tasks', id) as D

before(async () => {
  await app.listen()
  await ann.signup('ann@example.com', 'Анна Белова')
  await ann.op('orgs', 'put', 'o1', { name: 'Студия', createdAt: 1 })
  await ann.req('POST', '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' })
  await bob.signup('bob@example.com', 'Борис Ким'); assert.equal((await bob.req('POST', '/api/invites/accept', { orgId: 'o1' })).status, 200)
  app.store.put('orgs', { id: 'o2', name: 'Евина', createdAt: 1 } as never, 'o2', 'test'); app.auth.invite('o2', 'eve@example.com', 'owner')
  await eve.signup('eve@example.com', 'Ева Чужая'); assert.equal((await eve.req('POST', '/api/invites/accept', { orgId: 'o2' })).status, 200)
  await ann.op('projects', 'put', 'p1', { orgId: 'o1', name: 'Сайт', createdAt: 1 })
  await ann.op('flows', 'put', 'f1', { projectId: 'p1', name: 'Цикл', color: '#000', updatedAt: 0, edges: [{ source: 'in', target: 'look' }, { source: 'look', target: 'sign' }, { source: 'sign', target: 'done' }],
    nodes: [{ id: 'in', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'look', data: { kind: 'human', title: 'Решение' } }, { id: 'sign', data: { kind: 'human', title: 'Подпись', person: bob.id } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }] })
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })
const newTask = (by: Client, id: string, more: D = {}) => by.op('tasks', 'put', id, { projectId: 'p1', flowId: 'f1', key: 1, title: 'Задача', stepId: 'in', state: 'queued', priority: 'normal', createdAt: 1, updatedAt: 1, ...more })

test('people: two members read the same names; nobody outside the organization does; a client cannot write them', async () => {
  const a = await ann.people(), b = await bob.people()
  assert.deepEqual(a, b); assert.deepEqual(a.map(p => [p.userId, p.name, p.role]).sort(), [[ann.id, 'Анна Белова', 'owner'], [bob.id, 'Борис Ким', 'member']].sort())
  assert.ok(!JSON.stringify(a).includes('@'), 'the cards carry no email')
  assert.deepEqual((await eve.people()).map(p => p.name), ['Ева Чужая'])
  await bob.op('people', 'patch', `o1:${ann.id}`, { name: 'Не Анна' })
  assert.equal(refName(await ann.people(), ann.id), 'Анна Белова')
})

test('people: a new name and photo show to everyone at once', async () => {
  assert.equal((await bob.req('PATCH', '/api/me', { name: 'Борис Ли', photo: PHOTO })).status, 200)
  const card = (await ann.people()).find(p => p.userId === bob.id)!
  assert.equal(card.name, 'Борис Ли'); assert.equal(card.photo, PHOTO)
})

test('tasks: a line is signed by the one who writes it, whoever it claims to be from; old lines keep their author', async () => {
  await newTask(ann, 't1', { log: [{ at: 1, by: ann.id, text: 'создаёт задачу' }], comments: [{ id: 'c1', at: 1, by: ann.id, text: 'Начинаем' }] })
  const t = task('t1')
  await bob.op('tasks', 'patch', 't1', { comments: [{ ...t.comments[0], by: bob.id }, { id: 'c2', at: 2, by: ann.id, to: ann.id, text: 'от имени Анны' }], log: [...t.log, { at: 2, by: ann.id, text: 'переносит на «Решение»' }] })
  assert.deepEqual(task('t1').comments.map((c: D) => [c.id, c.by, c.to]), [['c1', ann.id, undefined], ['c2', bob.id, ann.id]])
  assert.deepEqual(task('t1').log.map((l: D) => l.by), [ann.id, bob.id])
  // a tab opened before the change still says «Вы»: it is the person of that tab
  await bob.op('tasks', 'patch', 't1', { assignee: 'Вы', comments: [...task('t1').comments, { id: 'c3', at: 3, by: 'Вы', text: 'из старой вкладки' }] })
  assert.equal(task('t1').assignee, bob.id); assert.equal(task('t1').comments.at(-1).by, bob.id)
})

test('tasks: a human step waits for the person it names, else for whoever leads the task', async () => {
  await newTask(bob, 't2', { log: [{ at: 5, by: bob.id, text: 'создаёт задачу' }] })
  const at = async (step: string) => { await ann.op('tasks', 'patch', 't2', { stepId: step, state: 'waiting' }); const end = Date.now() + 4000; while (!isPerson(task('t2').assignee)) { assert.ok(Date.now() < end, 'assigned'); await new Promise(r => setTimeout(r, 30)) } return task('t2').assignee }
  assert.equal(await at('look'), bob.id, 'Boris created it, he leads it')
  await ann.op('tasks', 'patch', 't2', { assignee: ann.id })
  assert.equal(task('t2').assignee, ann.id, 'handed to Anna by name')
  await ann.op('tasks', 'patch', 't2', { stepId: 'sign', state: 'waiting' })
  const end = Date.now() + 4000; while (task('t2').assignee !== bob.id) { assert.ok(Date.now() < end, 'the named person of the step'); await new Promise(r => setTimeout(r, 30)) }
})

test('people: someone who leaves keeps their name on what they did, and work is no longer offered to them', async () => {
  assert.equal((await ann.req('DELETE', `/api/orgs/o1/members/${bob.id}`)).status, 200)
  const people = await ann.people(), card = people.find(p => p.userId === bob.id)!
  assert.equal(card.left, true); assert.equal(refName(people, bob.id), 'Борис Ли')
  assert.deepEqual(present(people).map(p => p.userId), [ann.id])
  assert.equal(personFor({ assignee: bob.id }, { data: { person: bob.id } }, people), ann.id)
  await ann.req('POST', '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' }); await bob.req('POST', '/api/invites/accept', { orgId: 'o1' })
  assert.equal((await ann.people()).find(p => p.userId === bob.id)!.left, undefined)
})

test('start: tasks written for «Вы» name the owner, and everybody has a card', async () => {
  for (const p of app.store.all('people')) app.store.delete('people', p.id, 'test')
  // a finished task: the runner leaves it alone, so only the start changes it
  app.store.put('tasks', { id: 'old', projectId: 'p1', flowId: 'f1', key: 9, title: 'Старая', stepId: 'done', state: 'queued', assignee: 'Вы', createdAt: 1, updatedAt: 1,
    log: [{ at: 1, by: 'Вы', text: 'перенесли на «Решение»' }, { at: 2, by: 'dev', text: 'начал работу' }, { at: 3, by: 'Вы', text: 'подтвердили' }], comments: [{ id: 'a', at: 1, by: 'dev', to: 'Вы', text: 'Вы согласны?' }, { id: 'b', at: 2, by: 'Вы', to: 'dev', text: 'Да' }] } as never, 'o1', 'test')
  await app.close(); app = make(); await app.listen()
  const t = task('old')
  assert.equal(t.assignee, ann.id); assert.equal(t.updatedAt, 1)
  assert.deepEqual(t.log.map((l: D) => [l.by, l.text]), [[ann.id, 'переносит на «Решение»'], ['dev', 'начал работу'], [ann.id, 'подтверждает']])
  assert.deepEqual(t.comments.map((c: D) => [c.by, c.to, c.text]), [['dev', ann.id, 'Вы согласны?'], [ann.id, 'dev', 'Да']])
  assert.deepEqual((await ann.people()).map(p => p.name).sort(), ['Анна Белова', 'Борис Ли'])
})

test('«@имя»: a full name with a space, a first name alone while it is one person, agents, no emails', () => {
  const who = [{ ref: 'A', name: 'Анна Белова' }, { ref: 'B', name: 'Анна Орлова' }, { ref: 'C', name: 'Борис Ким' }, { ref: 'dev', name: 'dev' }, { ref: 'dev-2', name: 'dev-2' }]
  const refs = (s: string) => mentions(s, who).map(m => m.ref)
  assert.deepEqual(refs('@Анна Орлова, глянь; @борис тоже'), ['B', 'C'])
  assert.deepEqual(refs('@Анна, привет'), [], 'two of them: nobody is guessed')
  assert.deepEqual(refs('@dev-2 и @dev.'), ['dev-2', 'dev']); assert.deepEqual(refs('a@dev.ru, @devops, @nobody'), [])
  assert.deepEqual(mentions('см. @Борис Ким!', who), [{ ref: 'C', at: 4, end: 14 }])
})

test('names: who is first, who a step is for, words of the history', () => {
  const p = (userId: string, name: string, more: Partial<Person> = {}): Person => ({ id: `o:${userId}`, orgId: 'o', userId, name, role: 'member', ...more })
  const [x, y, z] = ['1', '2', '3'].map(n => `0000000${n}-0000-4000-8000-000000000000`)
  const people = [p(x, 'Юля'), p(y, 'Борис', { role: 'owner' }), p(z, 'Анна', { left: true })]
  assert.deepEqual(present(people).map(q => q.name), ['Борис', 'Юля']); assert.deepEqual(present(people, x).map(q => q.name), ['Юля', 'Борис'])
  assert.equal(refName(people, z), 'Анна'); assert.equal(refName([], z), GONE()); assert.equal(refName(people, 'dev'), 'dev')
  assert.equal(personFor({}, undefined, people), y); assert.equal(personFor({ log: [{ at: 1, by: 'Менеджер', for: x }] }, undefined, people), x)
  assert.equal(stepPerson({ data: {} }, people), undefined); assert.equal(stepPerson({ data: {} }, people.slice(0, 1))!.userId, x)
  assert.equal(nowDoes('вернули на доработку'), 'возвращает на доработку'); assert.equal(withoutYou({ assignee: 'dev' }, x), undefined)
})

test('threads: what a person read is theirs alone and the same on every device; an answer that arrives late is new', async () => {
  const read = async (who: Client) => { const { reads, readFrom } = (await who.req('GET', '/api/me')).body; return { reads: [...reads].sort(), readFrom } }
  const at = Date.now() + 1000, answer = (id: string, at: number) => ({ id, at, by: 'dev', thread: 'r1', text: id })
  await newTask(ann, 'tr', { comments: [{ id: 'r1', at: 1, by: 'dev', text: 'Готово' }, answer('r2', at), answer('r3', at + 5)] })
  const before = await read(bob)
  assert.deepEqual(before.reads, []); assert.ok(before.readFrom > 1 && before.readFrom < at, 'what was there before the person counts as read')
  assert.equal((await bob.req('POST', '/api/me/read', { task: 'tr', answers: ['r2', 'r3', 'r1', 'late'] })).status, 200)
  const phone = new Client(); assert.equal((await phone.req('POST', '/api/auth/login', { email: 'bob@example.com', password: 'long-enough-1' })).status, 200)
  assert.deepEqual((await read(phone)).reads, ['r2', 'r3'], 'the answers there are, on his other device too')
  await ann.op('tasks', 'patch', 'tr', { comments: [answer('late', at + 1)] })
  assert.deepEqual((await read(bob)).reads, ['r2', 'r3'], 'sent before the last one he saw, arrived after: not seen')
  assert.equal((await phone.req('POST', '/api/me/read', { task: 'tr', answers: ['late'] })).status, 200); assert.deepEqual((await read(bob)).reads, ['late', 'r2', 'r3'])
  assert.deepEqual((await read(ann)).reads, [], 'Anna has not opened it')
  assert.equal((await bob.req('POST', '/api/me/read', { task: 'tr', answers: ['nope'] })).status, 404)
  assert.ok((await eve.req('POST', '/api/me/read', { task: 'tr', answers: ['r2'] })).status >= 400, 'another organization')
})
