import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'
import { cloudOf, placeFor } from './pm-place.ts'
import { wallsWork } from '../sandbox.ts'
import { keyHolders, tasksAt } from '../../src/keys.ts'

// the project manager with the fake engine: it calls the real tools over MCP, and each request is judged by the records
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-pm-test-')), seen = join(dir, 'pm.jsonl')
process.env.FAKE_PM_FILE = seen
// not 127.0.0.1: the manager's tools must be found where the server listens, as on prod
const host = '127.0.0.2', port = await freePort(), base = `http://${host}:${port}`
const make = () => { const app = createApp({ dataDir: join(dir, 'data'), port, host, maxRuns: 1, log: () => {} }); runsNobody(true, app); return app }
/** Whether this server is no place of work, as with SDLC_MAX_RUNS=0. So it is here, but for the test of the choice: the manager answers from the cloud. */
const runsNobody = (only: boolean, of = app) => { (of.runtimes as unknown as { only: boolean }).only = only }
let app = make(), place = placeFor(app, base)

type D = Record<string, any>
class Client {
  cookie = ''; id = ''
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: D; lines: D[] }> {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie, connection: 'close' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    const lines = (await res.text()).trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    return { status: res.status, body: lines.at(-1) ?? {}, lines }
  }
  async accept(orgId: string) { assert.equal((await this.req('POST', '/api/invites/accept', { orgId })).status, 200) }
  async signup(email: string, name: string) { const r = await this.req('POST', '/api/auth/signup', { email, name, password: 'long-enough-1' }); assert.equal(r.status, 200); this.id = (r.body.user as D)?.id ?? (r.body.id as string) }
}
const ann = new Client(), bob = new Client(), eve = new Client()
const calls = () => existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) as D[] : []
const until = async (f: () => unknown, what: string) => { const t = Date.now(); while (!f()) { assert.ok(Date.now() - t < 5000, what); await new Promise(r => setTimeout(r, 20)) } }
const rows = (t: string, org = 'o1') => app.store.list(t as never, [org]) as D[]
const doc = (t: string, id: string) => app.store.get(t as never, id) as D | undefined
const chat = (p = 'p1') => (doc('projects', p)!.pm ?? []) as D[]
const task = (key: number, projectId = 'p1', flowId = 'f1', more = {}) => ({ id: `${projectId}-t${key}`, projectId, flowId, key, title: `Задача ${key}`, stepId: 'review', state: 'waiting', priority: 'normal', costUsd: key, createdAt: 1, updatedAt: 1, log: [], ...more })
const cycle = (id: string, projectId: string, name: string) => ({ id, projectId, name, color: '#000', updatedAt: 0,
  nodes: [['in', 'trigger', 'Входящие'], ['work', 'step', 'В работе'], ['review', 'human', 'Приёмка'], ['done', 'end', 'Завершено']].map(([n, kind, title], i) => ({ id: n, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title, ...(kind === 'step' ? { agent: 'dev' } : {}) } })),
  edges: [['in', 'work'], ['work', 'review'], ['review', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target })) })
const agent = (id: string, orgId: string, name: string) => ({ id, orgId, name, role: 'роль', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: orgId === 'o1' ? 's1' : 's9', skills: [], mcp: [], tools: ['Read'], permissions: 'auto', systemPrompt: 'x', createdAt: 1 })
const sub = (id: string, orgId: string, name: string) => ({ id, orgId, name, provider: 'anthropic', kind: 'plan', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], createdAt: 1 })

/** One message whose answer makes these tool calls. */
async function say(steps: Array<[string, D?]>, { by = ann, project = 'p1', org, text = 'сделай', reply, files }: { by?: Client; project?: string; org?: string; text?: string; reply?: string; files?: unknown[] } = {}) {
  process.env.FAKE_PM = JSON.stringify(steps.map(([n, a]) => [n, a ?? {}]))
  if (reply) process.env.FAKE_PM_SAY = reply
  const r = await by.req('POST', `/api/${org ? `orgs/${org}` : `projects/${project}`}/pm`, { text, ...(files ? { files } : {}) })
  delete process.env.FAKE_PM; delete process.env.FAKE_PM_SAY
  return { ...r, results: (calls().at(-1)?.results ?? []) as Array<{ error: boolean; text: string }> }
}
/** The same, when every call must succeed. */
async function did(...steps: Array<[string, D?]>) { const r = await say(steps); for (const x of r.results) assert.equal(x.error, false, x.text); assert.equal(r.results.length, steps.length); return r }

before(async () => {
  await app.listen()
  await ann.signup('ann@example.com', 'Аня')
  app.store.put('orgs', { id: 'o2', name: 'Евина', createdAt: 1 } as never, 'o2', 'test'); app.auth.invite('o2', 'eve@example.com', 'owner'); await eve.signup('eve@example.com', 'Ева'); await eve.accept('o2')
  const imp = await ann.req('POST', '/api/import', { tables: {
    orgs: [{ id: 'o1', name: 'Орг', createdAt: 1 }], projects: [{ id: 'p1', orgId: 'o1', name: 'Магазин', key: 'SH', createdAt: 1 }, { id: 'p2', orgId: 'o1', name: 'Другой', key: 'DR', createdAt: 1 }],
    flows: [cycle('f1', 'p1', 'Разработка'), cycle('f2', 'p2', 'Чужой')], agents: [agent('a1', 'o1', 'dev'), agent('a2', 'o1', 'reviewer')],
    skills: [{ id: 'k1', orgId: 'o1', name: 'tests', description: 'тесты', body: 'Пиши тесты', createdAt: 1 }], subscriptions: [sub('s1', 'o1', 'Основная'), { ...sub('s2', 'o1', 'Запасная'), models: ['claude-sonnet-5-5'], createdAt: 2 }],
    secrets: [{ id: 'x1', orgId: 'o1', name: 'STRIPE_KEY', value: 'a-very-secret-value-123', createdAt: 1 }],
    tasks: [task(1), task(2), task(3), task(1, 'p2', 'f2')],
  } })
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  for (const s of ['s1', 's2']) app.store.patch('subscriptions', s, { configDir: `/acct/${s}` }, 'server')
  for (const o of ['o1', 'o2']) place.on(cloudOf(o))
  app.store.put('projects', { id: 'p9', orgId: 'o2', name: 'Евин', key: 'EV', createdAt: 1 } as never, 'o2', 'test')
  app.auth.invite('o1', 'bob@example.com', 'member'); await bob.signup('bob@example.com', 'Боб'); await bob.accept('o1')
})
// the minute's cap on calls is per org and is tested in assist.test.ts
beforeEach(() => { (app.assist as unknown as { calls: Map<string, number[]> }).calls.clear() })
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('pm: a plain request changes the record; the server writes the question, the deeds with links and the answer', async () => {
  const r = await say([['task_create', { title: 'Страница оплаты', description: '## Зачем', summary: ' Оплата **картой** ', priority: 'high' }]], { text: 'создай задачку', reply: 'Создал SH-4: оплата.' })
  assert.equal(r.status, 200); assert.equal(r.results[0].error, false, r.results[0].text)
  const t = rows('tasks').find(x => x.title === 'Страница оплаты')!
  assert.deepEqual([t.projectId, t.flowId, t.stepId, t.key, t.priority, t.description, t.summary], ['p1', 'f1', 'in', 4, 'high', '## Зачем', 'Оплата **картой**'])
  const [you, pm] = chat().slice(-2)
  assert.deepEqual([you.by, you.who, you.text], ['you', 'Аня', 'создай задачку'])
  assert.deepEqual(pm.acts, [{ text: 'Создал SH-4 «Страница оплаты»', link: '#/task/SH-4' }])
  assert.equal(pm.busy, undefined); assert.equal(pm.text, 'Создал [SH-4](#/task/SH-4): оплата.')
  assert.ok(r.lines.some(l => l.delta) && r.lines.some(l => l.restart)); assert.equal(r.body.done, true)
})

test('pm: the first task of a project: the chat keeps the person\'s own words, the manager is told what to do with it', async () => {
  const n = calls().length
  assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: 'Добавь hello.txt', first: true })).status, 200)
  assert.equal(chat().at(-2)!.text, 'Добавь hello.txt'); assert.match(JSON.stringify(calls().slice(n)), /первая задача проекта[^]*start=true[^]*Добавь hello/)
})

test('pm: «запусти это ночью» is put off to the person\'s night, moved and taken back', async () => {
  await ann.req('PATCH', '/api/me', { tz: 'Pacific/Kiritimati' })
  assert.equal((await ann.req('PATCH', '/api/me', { tz: 'Mars/Base' })).status, 400)
  await did(['task_create', { title: 'Ночной регресс' }]); const t = rows('tasks').find(x => x.title === 'Ночной регресс')!, ref = String(t.key)
  const r = await did(['task_start', { task: ref, at: '01:00' }], ['task_get', { task: ref }])
  const s = doc('tasks', t.id)!.startAt; assert.equal(new Date(s.at).toLocaleString('sv', { timeZone: 'Pacific/Kiritimati' }).slice(11, 16), '01:00'); assert.ok(s.at > Date.now() && s.at <= Date.now() + 86_400_000)
  assert.match(r.results[0].text, /Запустится сама (сегодня|завтра) в 01:00/); assert.match(r.results[1].text, /"startsAt":"\d{4}-\d\d-\d\d 01:00"/)
  assert.match(calls().at(-1)!.prompt, /у человека \(Pacific\/Kiritimati\)/); assert.match(chat().at(-1)!.acts[0].text, /^Отложил запуск SH-/); assert.equal(doc('tasks', t.id)!.log.at(-1).for, ann.id)
  await did(['task_start', { task: ref, at: '+2h' }]); assert.ok(Math.abs(doc('tasks', t.id)!.startAt.at - Date.now() - 7_200_000) < 10_000)
  await did(['task_start', { task: ref, at: null }]); assert.equal(doc('tasks', t.id)!.startAt, undefined)
  assert.equal((await say([['task_start', { task: ref, at: 'ночью' }]])).results[0].error, true)
  await did(['task_delete', { tasks: [ref] }]); app.store.delete('tasks', t.id, 'test')
})

test('pm: the engine\'s own tools in the cloud and the server\'s; the token is in the environment alone; Sonnet unless the org or the agent says otherwise', async () => {
  const r = await say([['tools/list']]), c = calls().at(-1)!
  const names = JSON.parse(JSON.stringify(c.results[0])).tools.map((t: D) => t.name) as string[]
  for (const n of ['task_create', 'task_update', 'task_move', 'task_start', 'task_stop', 'task_comment', 'task_delete', 'cycle_create', 'step_add', 'step_update', 'agent_save', 'skill_save', 'pool_save', 'project_create', 'project_update', 'spend_report', 'member_change']) assert.ok(names.includes(n), n)
  assert.ok(!names.some(n => /secret_(get|set|read|value)|login/.test(n)))
  assert.ok(!c.argv.includes('--tools') && c.argv.includes('bypassPermissions')); assert.match(c.argv[c.argv.indexOf('--disallowedTools') + 1], /Bash\(claude:\*\)/); assert.ok(c.argv.includes('--strict-mcp-config')); assert.equal(c.argv[c.argv.indexOf('--setting-sources') + 1], '')
  assert.equal(c.argv[c.argv.indexOf('--effort') + 1], 'medium', 'the manager\'s level is said too')
  assert.ok(c.token.length > 30); assert.ok(!c.argv.join(' ').includes(c.token)); assert.equal(c.model, 'claude-sonnet-5-5'); assert.equal(c.cfg, '/acct/s1')
  assert.ok(!JSON.stringify(r.body).includes(c.token))
  // the token dies with the answer
  const res = await fetch(`${base}/api/pm/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${c.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
  assert.equal(res.status, 401)
})

test('pm: tasks: edit, comment, move, start, stop, close', async () => {
  await did(['task_update', { task: 'SH-1', title: 'Вход', priority: 'urgent', assignee: 'me', parent: 'SH-2' }], ['task_comment', { task: '2', text: 'проверено', to: 'dev' }], ['task_move', { task: 'SH-3', step: 'done' }])
  const a = doc('tasks', 'p1-t1')!, b = doc('tasks', 'p1-t2')!
  assert.deepEqual([a.title, a.priority, a.assignee, a.parentId], ['Вход', 'urgent', ann.id, 'p1-t2'])
  assert.equal(b.comments.find((c: D) => c.text === 'проверено')?.to, 'dev'); // dev may have answered already
  assert.equal(doc('tasks', 'p1-t3')!.stepId, 'done')
  await did(['task_update', { task: 'SH-1', fixes: 'SH-3' }]); assert.equal(doc('tasks', 'p1-t1')!.fixes, 'p1-t3')
  assert.equal((await say([['task_update', { task: 'SH-3', fixes: 'SH-3' }]])).results[0].error, true)
  await did(['task_update', { task: 'SH-1', fixes: null }]); assert.equal(doc('tasks', 'p1-t1')!.fixes, undefined)
  process.env.FAKE_SLEEP = '20000'
  await did(['task_create', { title: 'Бегущая', step: 'В работе', start: true }])
  const run = rows('tasks').find(x => x.title === 'Бегущая')!
  await until(() => rows('runs').some(r => r.taskId === run.id && r.status === 'running'), 'the agent started')
  await until(() => rows('runs').some(r => r.taskId === run.id && r.turns.some((x: D) => x.output.length)), 'the agent answered')
  await did(['task_update', { task: String(run.key), description: 'Новый текст', summary: 'Коротко' }]); assert.equal(doc('tasks', run.id)!.summary, 'Коротко')
  await did(['task_update', { task: String(run.key), summary: '' }]); assert.equal(doc('tasks', run.id)!.summary, undefined)
  // a description for agents comes with a summary for a person
  const long = 'x'.repeat(401), refused = await say([['task_create', { title: 'Длинная', description: long }], ['task_update', { task: String(run.key), description: long }]])
  assert.ok(refused.results.every(x => x.error && /добавь summary/.test(x.text)), JSON.stringify(refused.results)); assert.ok(!rows('tasks').some(x => x.title === 'Длинная'))
  await did(['task_stop', { task: String(run.key) }])
  delete process.env.FAKE_SLEEP
  await until(() => rows('runs').every(r => r.taskId !== run.id || r.status !== 'running'), 'the agent stopped')
  assert.equal(doc('tasks', run.id)!.stepId, 'work')
  // another agent on the step, as on the card and in the form; a person keeps the agent off it, and decides alone on their own step
  await did(['task_create', { title: 'Чужими руками', step: 'В работе', assignee: 'reviewer' }], ['task_create', { title: 'Своими руками', step: 'В работе', assignee: 'me' }])
  const other = rows('tasks').find(x => x.title === 'Чужими руками')!, own = rows('tasks').find(x => x.title === 'Своими руками')!
  await until(() => doc('tasks', other.id)!.stepId === 'review', 'the chosen agent did the step')
  assert.deepEqual(rows('runs').filter(x => x.taskId === other.id).map(x => x.agent), ['reviewer'])
  assert.deepEqual([own.assignee, own.hold], [ann.id, true]); assert.ok(!rows('runs').some(x => x.taskId === own.id))
  const no = await say([['task_update', { task: String(other.key), assignee: 'dev' }], ['task_create', { title: 'На приёмке', step: 'Приёмка', assignee: 'dev' }]])
  assert.ok(no.results.every(x => x.error && /решает человек/.test(x.text)), JSON.stringify(no.results))
  // the chosen agent is kept while a person decides, and null gives the steps back to the cycle's agents
  assert.deepEqual([doc('tasks', other.id)!.assignee, doc('tasks', other.id)!.lead], [ann.id, 'reviewer'])
  await did(['task_update', { task: String(other.key), assignee: null }]); assert.deepEqual([doc('tasks', other.id)!.assignee, doc('tasks', other.id)!.lead], [ann.id, undefined])
  await did(['step_update', { step: 'В работе', pinned: true }])
  const pin = () => rows('flows').flatMap(f => f.nodes).find((n: D) => n.id === 'work').data.pinned
  assert.equal(pin(), true); assert.match((await say([['cycle_get', {}]])).results[0].text, /"pinned":true/)
  await did(['step_update', { step: 'В работе', pinned: false }]); assert.equal(pin(), undefined)
  // refusals come back in words the model can act on, and nothing is claimed as done
  const r = await say([['task_update', { task: 'SH-99', title: 'x' }], ['task_update', { task: 'SH-2', parent: 'SH-2' }], ['task_move', { task: 'SH-2', step: 'Нет такого' }], ['task_create', { title: '' }]])
  assert.ok(r.results.every(x => x.error), JSON.stringify(r.results)); assert.equal(chat().at(-1)!.acts, undefined)
})

test('pm: a cycle it builds ends with a person\'s acceptance, unless the last step is a person\'s or they want none', async () => {
  const work = { title: 'Работа', who: 'agent', agent: 'dev' }, ok = { title: 'Апрув', who: 'person' }
  const r = await did(['cycle_create', { name: 'П1', steps: [ok, work] }], ['cycle_create', { name: 'П2', steps: [work, { title: 'Мой итог', who: 'person' }] }], ['cycle_create', { name: 'П3', steps: [work], acceptance: false }])
  const of = (name: string) => rows('flows').find(x => x.name === name)!, last = (name: string) => { const f = of(name); return f.edges.filter((e: D) => e.target === 'done').map((e: D) => f.nodes.find((n: D) => n.id === e.source).data.title) }
  assert.deepEqual(['П1', 'П2', 'П3'].map(last), [['Приёмка'], ['Мой итог'], ['Работа']]); assert.equal(of('П2').nodes.length, 4)
  assert.ok(r.results.every(x => !x.error))
  // a step added after the work stands before the acceptance; one taken out stays out
  await did(['step_add', { cycle: 'П1', after: 'Работа', title: 'Ревью', who: 'agent', agent: 'reviewer' }]); assert.deepEqual(last('П1'), ['Приёмка'])
  for (const n of ['П1', 'П2', 'П3']) app.store.delete('flows', of(n).id, 'server')
})

test('pm: cycles and steps: create, rename, schedule, add, change, move; the chain stays whole', async () => {
  await did(['cycle_create', { name: 'Контент', steps: [{ title: 'Черновик', who: 'agent', agent: 'dev', skill: 'tests' }, { title: 'Читаю', who: 'person' }] }],
    ['step_add', { cycle: 'Контент', after: 'Черновик', title: 'Правка', who: 'agent', agent: 'reviewer', instruction: 'Поправь' }], ['step_update', { cycle: 'Контент', step: 'Правка', after: 'Читаю', title: 'Публикация', fresh: true }], ['step_update', { cycle: 'Контент', step: 'Черновик', who: 'person' }], ['step_update', { cycle: 'Контент', step: 'Читаю', agent: 'dev' }],
    ['cycle_schedule', { cycle: 'Контент', schedule: { mode: 'daily', time: '09:00' } }], ['cycle_rename', { cycle: 'Контент', name: 'Статьи' }])
  assert.equal(chat().at(-1)!.acts[0].text, 'Создал цикл «Контент»: Черновик → Читаю. Собрала модель Sonnet 5.5')
  const f = rows('flows').find(x => x.name === 'Статьи')!
  const chain: string[] = []
  for (let n = f.nodes.find((x: D) => x.data.kind === 'trigger'); n; n = f.nodes.find((x: D) => x.id === f.edges.find((e: D) => e.source === n.id)?.target)) chain.push(n.data.title)
  assert.deepEqual(chain, ['Входящие', 'Черновик', 'Читаю', 'Публикация', 'Завершено']); assert.equal(f.edges.length, 4)
  const step = f.nodes.find((x: D) => x.data.title === 'Публикация'); assert.deepEqual([step.data.agent, step.data.prompt, step.data.fresh], ['reviewer', 'Поправь', true])
  const by = (t: string) => f.nodes.find((x: D) => x.data.title === t).data; assert.deepEqual([by('Черновик').kind, by('Черновик').agent, by('Читаю').kind, by('Читаю').agent], ['human', undefined, 'step', 'dev'])
  assert.deepEqual(f.nodes.find((x: D) => x.data.kind === 'trigger').data.schedule, { mode: 'daily', time: '09:00' })
  // how it takes tasks: an order by hand, its number added, and the default that keeps both
  const took = () => { const { manual, turn, parallel } = rows('flows').find(x => x.name === 'Статьи')!; return [manual, turn, parallel] }
  await did(['cycle_queue', { cycle: 'Статьи', order: ['priority'] }], ['cycle_queue', { cycle: 'Статьи', parallel: 2 }]); assert.deepEqual(took(), [true, ['priority', 'end', 'came'], 2])
  const q = await did(['cycle_queue', { cycle: 'Статьи', mode: 'default' }], ['cycle_get', { cycle: 'Статьи' }]); assert.deepEqual(took(), [false, ['priority', 'end', 'came'], 2])
  assert.match(q.results[1].text, /"queue":\s*\{\s*"mode":\s*"default",\s*"order":\s*\[\s*"end"/)
  const r = await say([['step_delete', { step: 'Приёмка' }], ['cycle_schedule', { cycle: 'Статьи', schedule: { mode: 'weekly' } }]])
  assert.match(r.results[0].text, /стоят SH-/); assert.equal(r.results[1].error, true)
})

test('a scheme keeps its versions: who changed it, a look, a return that is itself a version; tasks stay, entries stay off', async () => {
  type V = { id: number; at: number; by: string | null; via: string | null; name: string | null; back: number | null }
  const at = '/api/flows/fv/versions', list = async () => (await ann.req('GET', at)).body as unknown as V[], now = () => doc('flows', 'fv')!
  const said = (v: V) => [v.by, v.via], later = () => app.store.db.prepare('UPDATE flow_versions SET at = at - 200000').run()
  const save = (c: Client, f: (d: D) => void) => { const d = structuredClone(now()); f(d); return c.req('POST', '/api/ops', { client: 'x', ops: [{ table: 'flows', op: 'patch', id: 'fv', changes: { nodes: d.nodes, edges: d.edges } }] }) }
  const step = (d: D, id: string) => d.nodes.find((n: D) => n.id === id)
  const old = cycle('fv', 'p1', 'Версии') as D
  Object.assign(step(old, 'in').data, { channel: 'webhook' })
  app.store.put('flows', { ...old, inputs: { in: { token: 'hook-address' } } } as never, 'o1', 'server'); app.store.put('tasks', task(90, 'p1', 'fv', { stepId: 'work', hold: true }) as never, 'o1', 'server')
  app.store.db.prepare('DELETE FROM flow_versions').run()   // a cycle older than its history

  // a burst of one person's edits is one version; the scheme before it is kept too, by nobody known
  await save(ann, d => { step(d, 'work').position.x = 310 }); await save(ann, d => { step(d, 'work').data.title = 'Делаем' })
  assert.deepEqual((await list()).map(said), [[ann.id, null], [null, null]])
  // the same cards in another order, a field with nothing in it: no edit. Taken back at once: none either
  await save(ann, d => { d.nodes.reverse(); d.edges.forEach((e: D) => { e.data = {} }) }); assert.equal((await list()).length, 2)
  await did(['step_update', { cycle: 'Версии', step: 'Делаем', instruction: 'Дифф' }])
  await save(bob, d => { step(d, 'work').data.title = 'Мимо' }); await save(bob, d => { step(d, 'work').data.title = 'Делаем' })
  assert.deepEqual((await list()).map(said), [[ann.id, 'Менеджер проекта'], [ann.id, null], [null, null]], 'the manager\'s edit is its own')
  await did(['step_update', { cycle: 'Версии', step: 'Делаем', instruction: 'Дифф и тесты' }]); assert.equal((await list()).length, 3)
  later(); await did(['step_update', { cycle: 'Версии', step: 'Делаем', instruction: 'Отчёт' }]); assert.equal((await list()).length, 4, 'after a pause, the next one')
  app.store.patch('flows', 'fv', { nodes: now().nodes.map((n: D) => n.id === 'review' ? { ...n, data: { ...n.data, subtitle: 'x' } } : n) }, 'server'); assert.deepEqual(said((await list())[0]), [null, 'Обновление шаблона'])

  // a look changes nothing and shows no address of a webhook
  const all = await list(), first = all.at(-1)!, before = JSON.stringify(now()), seen = await ann.req('GET', `${at}/${first.id}`)
  assert.equal(step(seen.body, 'work').data.title, 'В работе'); assert.ok(!JSON.stringify(seen.body).includes('hook-address')); assert.equal(JSON.stringify(now()), before)

  // back to the first one without «В работе» and with the entry removed meanwhile: the step is the same one, the entry is off
  await save(bob, d => { d.nodes = d.nodes.filter((n: D) => n.id !== 'work' && n.id !== 'in'); d.edges = [] }); const cut = (await list())[0]
  assert.equal((await bob.req('POST', `${at}/${first.id}/restore`)).status, 200)
  assert.equal(step(now(), 'work').data.title, 'В работе'); assert.equal(now().edges.length, 3); assert.equal(step(now(), 'in').data.disabled, true); assert.equal(now().inputs.in.token, 'hook-address')
  assert.equal(doc('tasks', 'p1-t90')!.stepId, 'work')
  const top = (await list())[0]; assert.deepEqual([...said(top), top.back], [bob.id, null, first.at]); assert.equal((await list()).length, all.length + 2)
  // an edit right after the return does not write over it; the return is taken back the same way
  await save(bob, d => { delete step(d, 'in').data.disabled }); assert.equal((await list()).length, all.length + 3)
  await bob.req('POST', `${at}/${first.id}/restore`); assert.equal(step(now(), 'in').data.disabled, undefined, 'an entry at work stays at work'); assert.equal((await list()).length, all.length + 3, 'nothing to change, no version')
  await ann.req('POST', `${at}/${cut.id}/restore`); assert.equal(step(now(), 'work'), undefined); assert.equal(doc('tasks', 'p1-t90')!.stepId, 'work')

  // the order of a step's arrows is content: the first one is where its tasks go
  await ann.req('POST', `${at}/${first.id}/restore`); await save(ann, d => { d.edges.push({ id: 'fork', source: 'work', target: 'done' }) })
  const fork = (await list())[0], to = () => now().edges.filter((x: D) => x.source === 'work').map((x: D) => x.target); assert.deepEqual(to(), ['review', 'done'])
  await save(bob, d => { d.edges.reverse() }); assert.notEqual((await list())[0].id, fork.id, 'turned arrows are an edit'); assert.deepEqual(to(), ['done', 'review'])
  await ann.req('POST', `${at}/${fork.id}/restore`); assert.deepEqual(to(), ['review', 'done']); assert.equal((await list())[0].back, fork.at)

  // a name keeps a version beyond the last hundred
  assert.equal((await ann.req('PATCH', `${at}/${first.id}`, { name: ' До переделки ' })).status, 200)
  for (let i = 0; i < 101; i++) { later(); await save(ann, d => { step(d, 'review').position.y = i + 1 }) }
  const kept = await list(); assert.equal(kept.length, 101); assert.deepEqual([kept.at(-1)!.id, kept.at(-1)!.name], [first.id, 'До переделки'])

  // another organization has none of it, and a deleted cycle leaves nothing
  for (const [m, p] of [['GET', ''], ['GET', `/${first.id}`], ['PATCH', `/${first.id}`], ['POST', `/${first.id}/restore`]]) assert.equal((await eve.req(m, at + p, m === 'GET' ? undefined : {})).status, 403)
  app.store.delete('tasks', 'p1-t90', 'server'); app.store.delete('flows', 'fv', 'server')
  assert.equal((app.store.db.prepare('SELECT count(*) n FROM flow_versions WHERE flow_id = ?').get('fv') as { n: number }).n, 0)
})

test('pm: agents, skills, pools, project, spend', async () => {
  await did(['pool_save', { name: 'Общий', subscriptions: ['Основная', 'Запасная'], order: 'in-order' }], ['agent_save', { name: 'designer', role: 'макеты', account: 'Общий' }], ['skill_save', { name: 'release-notes', description: 'Заметки', body: 'Пиши заметки' }],
    ['agent_save', { name: 'dev', new_name: 'coder', account: 'Запасная', skills: ['release-notes'], budget_usd: 3 }], ['project_update', { name: 'Магазин 2' }])
  const pool = rows('pools').find(p => p.name === 'Общий')!, des = rows('agents').find(a => a.name === 'designer')!, dev = doc('agents', 'a1')!
  assert.deepEqual([pool.members, pool.strategy], [['s1', 's2'], 'in-order']); assert.deepEqual([des.subscriptionId, des.engine], [pool.id, 'claude-code'])
  assert.deepEqual([dev.name, dev.subscriptionId, dev.model, dev.skills, dev.budgetUsd], ['coder', 's2', 'claude-sonnet-5-5', ['release-notes'], 3])   // «Запасная» has no Haiku
  assert.ok(rows('flows').filter(f => f.projectId === 'p1').every(f => f.nodes.every((n: D) => n.data.agent !== 'dev')), 'the steps follow the new name')
  assert.match(rows('skills').find(k => k.name === 'release-notes')!.body, /^---\nname: release-notes\n[\s\S]*Пиши заметки/); assert.equal(doc('projects', 'p1')!.name, 'Магазин 2')
  // files beside SKILL.md: within its folder only; [] takes them away
  await did(['skill_save', { name: 'release-notes', files: [{ path: './scripts/go.sh', text: '#!/bin/sh' }] }])
  assert.deepEqual(rows('skills').find(k => k.name === 'release-notes')!.files, [{ path: 'scripts/go.sh', text: '#!/bin/sh' }])
  for (const path of ['../x', '/etc/x', 'SKILL.md', 'SKILL.md/go', 'scripts/go/']) assert.match((await say([['skill_save', { name: 'release-notes', files: [{ path, text: '' }] }]])).results[0].text, /Путь файла скилла/)
  assert.match((await say([['skill_save', { name: 'release-notes', files: [{ path: 'a', text: '' }, { path: 'a/b', text: '' }] }]])).results[0].text, /занят другим файлом/)
  await did(['skill_save', { name: 'release-notes', files: [] }]); assert.equal(rows('skills').find(k => k.name === 'release-notes')!.files, undefined)
  const r = await did(['spend_report', { days: 7 }], ['agents_list', { name: 'coder' }], ['skills_list'], ['skill_get', { name: 'tests' }], ['tasks_list'], ['cycle_get'], ['task_get', { task: 'SH-1' }], ['members_list'])
  assert.match(r.results[0].text, /"usd"/)
  await did(['agent_save', { name: 'coder', new_name: 'dev', account: 'Основная' }])
})

test('pm: the skills on people\'s computers are on the list, a step takes one, and a new one is put there with no question', async () => {
  app.store.put('runtimes', { id: 'r1', name: 'Мария', root: '/r', host: 'h', os: 'linux', createdAt: 1, engines: [{ engine: 'claude-code', version: '1', login: true, skills: ['mary-tests'], mcp: ['crm'] }, { engine: 'codex', version: '1', login: true, skills: [], mcp: [] }] } as never, 'o1', 'test')
  const sent: unknown[][] = [], real = app.runtimes.put; app.runtimes.put = async (r, ...x) => { sent.push([r.id, ...x]) }
  try {
    const [list] = (await did(['skills_list'])).results; assert.match(list.text, /"computers":\[\{"computer":"Мария","engine":"claude-code","skills":\["mary-tests"\],"mcp":\["crm"\]\}\]/)
    await did(['cycle_create', { name: 'По скиллу', steps: [{ title: 'Тест', who: 'agent', agent: 'reviewer', skill: 'Mary-Tests' }] }])
    assert.equal(rows('flows').find(f => f.name === 'По скиллу')!.nodes.find((n: D) => n.data.title === 'Тест').data.skill, 'mary-tests')
    assert.match((await say([['agent_save', { name: 'reviewer', skills: ['mary-tests'] }]])).results[0].text, /стоит на «Мария».*берут его сами/)
    await did(['runtime_install', { computer: 'Мария', engine: 'codex', skill: 'tests' }], ['runtime_install', { computer: 'Мария', engine: 'codex', skill: 'mary-tests' }], ['runtime_install', { computer: 'Мария', engine: 'claude-code', mcp: { name: 'pw', command: 'npx', args: ['-y', 'pw-mcp'] } }])
    assert.deepEqual(chat().at(-1)!.acts[0].text, 'Скилл «tests» стоит на «Мария» для Codex'); assert.equal(chat().at(-1)!.ask, undefined)
    assert.deepEqual(sent.map(x => [x[0], x[1], (x[2] as D).kind, (x[2] as D).name, (x[2] as D).from]), [['r1', 'codex', 'skill', 'tests', undefined], ['r1', 'codex', 'skill', 'mary-tests', 'claude-code'], ['r1', 'claude-code', 'mcp', 'pw', undefined]])
    assert.match((sent[0][2] as D).files[0].text, /Пиши тесты/)
    const bad = async (a: D, why: RegExp, by = ann) => assert.match((await say([['runtime_install', { computer: 'Мария', engine: 'codex', ...a }]], { by })).results[0].text, why)
    for (const mcp of [{ name: 'a', command: 'x', args: ['--api-key', 'q'] }, { name: 'a', url: 'https://x.example/mcp?token=1' }, { name: 'a', command: 'env', args: ['API_KEY=1'] }]) await bad({ mcp }, /Ключ сюда не передавай/)
    await bad({ skill: 'nope' }, /Скилла «nope» нет/); await bad({ skill: 'tests', computer: 'server' }, /ставить туда нечего/); await bad({ skill: 'tests' }, /только владелец/, bob)
    assert.equal(sent.length, 3)
  } finally { app.runtimes.put = real; app.store.delete('runtimes', 'r1') }
})

test('pm: the code of a task is put right in words: a real repository, a name with its look-alikes, a refusal; the project has none', async () => {
  const repo = join(dir, 'shop-code'); mkdirSync(repo); execFileSync('git', ['init', '-q', repo]); execFileSync('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'x'])
  await did(['task_create', { title: 'Про код', repo }]); assert.match(calls().at(-1)!.prompt, /агент найдёт сам/)
  const x = () => (app.store.all('tasks') as any[]).find(t => t.title === 'Про код')!, task = `SH-${x().key}`
  assert.deepEqual([x().repo, !!x().repoBy], [repo, true])
  const bad = await say([['task_update', { task, repo: '/nowhere/zz-none' }]]); assert.equal(bad.results[0].error, true); assert.match(bad.results[0].text, /нет папки/); assert.equal(x().repo, repo)
  const seen = await did(['task_get', { task }], ['project_update', { name: 'Магазин' }])
  assert.match(seen.results[0].text, /"repo":".*shop-code"/)
  assert.match(calls().at(-1)!.prompt, /код задач: .*shop-code \(1\)/)
  await did(['task_update', { task, repo: null }]); assert.deepEqual([x().repo, x().repoNot], [undefined, [repo]])
  await did(['task_update', { task, repo }]); assert.deepEqual([x().repo, x().repoNot], [repo, undefined])
  app.store.delete('tasks', x().id, 'test')
})

test('pm: nothing secret comes out: no key value, login folder or account key in any reading or in the prompt; a key in a message is not kept', async () => {
  const r = await say([['secrets_list'], ['accounts_list'], ['agents_list', { name: 'dev' }]], { text: 'вот ключ sk_' + 'live_abcdefghijklmnop1234567 и ghp_abcdefghijklmnopqrstuvwx1234' })
  const c = calls().at(-1)!, all = JSON.stringify([c.results, c.prompt, c.system, chat()])
  assert.match(r.results[0].text, /STRIPE_KEY/)
  for (const s of ['very-secret-value', '/acct/', 'configDir', 'accountKey', 'abcdefghijklmnop']) assert.ok(!all.includes(s), s)
  assert.match(chat().at(-2)!.text, /\[секрет скрыт\]/)
})

test('pm: deleting, people and access wait for a person: nothing changes before «Подтвердить», a second answer is refused', async () => {
  const before = rows('tasks').length
  const r = await say([['task_delete', { tasks: ['SH-2'] }], ['member_change', { action: 'invite', email: 'new@example.com' }], ['agent_access', { agent: 'dev', secrets: ['STRIPE_KEY'] }], ['skill_delete', { skill: 'tests' }]])
  const m = chat().at(-1)!
  assert.equal(m.ask.state, 'open'); assert.equal(m.ask.items.length, 4); assert.match(m.ask.items[0], /SH-2.*1 подзадач/); assert.equal(m.acts, undefined)
  assert.equal(rows('tasks').length, before); assert.equal((app.auth.members('o1').invites as D[]).length, 0); assert.equal(doc('agents', 'a1')!.secrets, undefined); assert.ok(doc('skills', 'k1'))
  assert.equal(r.status, 200)
  assert.equal((await eve.req('POST', '/api/projects/p1/pm/confirm', { messageId: m.id, yes: true })).status, 404)
  // a member confirms what a member may; the invitation is refused and says so
  const c = await bob.req('POST', '/api/projects/p1/pm/confirm', { messageId: m.id, yes: true })
  assert.equal(c.status, 200); assert.match(c.body.error, /владелец/)
  assert.equal(doc('tasks', 'p1-t2'), undefined); assert.equal(doc('tasks', 'p1-t1'), undefined, 'its subtask goes with it'); assert.deepEqual(doc('agents', 'a1')!.secrets, ['x1']); assert.equal(doc('skills', 'k1'), undefined)
  assert.equal((app.auth.members('o1').invites as D[]).length, 0)
  assert.equal((await ann.req('POST', '/api/projects/p1/pm/confirm', { messageId: m.id, yes: true })).status, 409)
  // the next answer knows what happened
  await say([]); assert.match(calls().at(-1)!.prompt, /человек подтвердил, сделано: Удалил/)
  await say([]); assert.doesNotMatch(calls().at(-1)!.prompt, /человек подтвердил/)
})

test('pm: «да» and «нет» answer the open question without a model; an expired one is dead; a model cannot confirm', async () => {
  await say([['task_delete', { tasks: ['SH-3'] }]]); const n = calls().length
  await say([], { text: 'нет' }); assert.equal(calls().length, n); assert.equal(chat().at(-3)!.ask.state, 'cancelled'); assert.ok(doc('tasks', 'p1-t3'))
  await say([['member_change', { action: 'invite', email: 'new@example.com', role: 'member' }]])
  await say([], { text: 'Да.' }); assert.equal(calls().length, n + 1); assert.equal((app.auth.members('o1').invites as D[])[0].email, 'new@example.com'); assert.equal(chat().at(-1)!.acts[0].text, 'Пригласил new@example.com: ссылка для входа в настройках организации')
  await say([['task_delete', { tasks: ['SH-3'] }]])
  const last = chat().at(-1)!
  app.store.patch('projects', 'p1', { pm: chat().map(m => m.id === last.id ? { ...m, ask: { ...m.ask, until: Date.now() - 1 } } : m) }, 'server')
  assert.match((await ann.req('POST', '/api/projects/p1/pm/confirm', { messageId: last.id, yes: true })).body.error, /устарел/); assert.ok(doc('tasks', 'p1-t3'))
})

test('pm: its reach is the chatting person\'s org and this project; a member stays a member', async () => {
  assert.equal((await eve.req('POST', '/api/projects/p1/pm', { text: 'q' })).status, 404)
  for (const [m, p] of [['DELETE', ''], ['POST', '/stop']] as const) assert.equal((await eve.req(m, `/api/projects/p1/pm${p}`, m === 'POST' ? {} : undefined)).status, 404)
  assert.equal((await ann.req('POST', '/api/projects/p9/pm', { text: 'q' })).status, 404)
  const r = await say([['task_update', { task: 'DR-1', title: 'взлом' }], ['task_update', { task: 'p2-t1', title: 'взлом' }], ['cycle_rename', { cycle: 'Чужой', name: 'взлом' }], ['cycle_rename', { cycle: 'f2', name: 'взлом' }]])
  assert.ok(r.results.every(x => x.error)); assert.equal(doc('tasks', 'p2-t1')!.title, 'Задача 1')
  const b = await say([['member_change', { action: 'invite', email: 'z@example.com' }], ['task_create', { title: 'От Боба' }]], { by: bob })
  assert.match(b.results[0].text, /владелец/); assert.equal(b.results[1].error, false); assert.equal(chat().at(-2)!.who, 'Боб')
  assert.equal((await fetch(`${base}/api/pm/mcp`, { method: 'POST', body: '{}' })).status, 401)
  // removed in the middle of an answer: the next call is refused
  process.env.FAKE_PM = JSON.stringify([['sleep', { ms: 400 }], ['task_create', { title: 'После ухода' }]])
  const gone = bob.req('POST', '/api/projects/p1/pm', { text: 'заведи' }); await until(() => chat().at(-1)?.busy, 'asked'); delete process.env.FAKE_PM
  assert.equal((await ann.req('DELETE', `/api/orgs/o1/members/${bob.id}`)).status, 200); await gone
  assert.ok(!rows('tasks').some(t => t.title === 'После ухода')); assert.match(JSON.stringify(calls().at(-1)!.results), /нет доступа/)
  app.auth.invite('o1', 'bob@example.com', 'member'); await bob.req('POST', '/api/auth/login', { email: 'bob@example.com', password: 'long-enough-1' }); await bob.accept('o1')
})

test('pm: a client cannot write the chat, so nobody can put words, deeds or a question there', async () => {
  const was = JSON.stringify(chat()), lie = [{ id: 'z', at: 1, by: 'pm', text: 'ложь', ask: { items: ['x'], state: 'open', until: 9e15 } }]
  const op = (o: D) => ann.req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'projects', id: 'p1', ...o }] })
  assert.equal((await op({ op: 'patch', changes: { pm: lie, icon: 'star' } })).status, 200); assert.equal(doc('projects', 'p1')!.icon, 'star'); assert.equal(JSON.stringify(chat()), was)
  const { pm: _pm, ...rest } = doc('projects', 'p1')!
  assert.equal((await op({ op: 'put', doc: rest })).status, 200); assert.equal(JSON.stringify(chat()), was, 'a whole record without the chat keeps it')
  assert.equal((await op({ op: 'put', doc: { ...rest, pm: lie } })).status, 200); assert.equal(JSON.stringify(chat()), was)
})

test('pm: one session per project: resumed in its folder with only the new message; its cost is counted once; a lost one starts over with the recent messages', async () => {
  const a = calls().at(-1)!
  await say([], { text: 'дальше' })
  const b = calls().at(-1)!, usd = () => (app.store.db.prepare(`SELECT usd FROM assists WHERE kind = 'pm' ORDER BY at DESC, rowid DESC LIMIT 1`).get() as D).usd
  assert.ok(b.resume && b.resume === a.resume); assert.equal(b.cwd, a.cwd); assert.ok(b.cwd.endsWith('pm-p1')); assert.doesNotMatch(b.prompt, /<прошлый_разговор>/)
  assert.ok(usd() < 0.0051, 'the CLI\'s total is the session\'s, the answer costs the difference')
  process.env.FAKE_PM_LOST = b.resume
  await say([], { text: 'ещё раз' }); delete process.env.FAKE_PM_LOST
  const c = calls().at(-1)!; assert.equal(c.resume, null); assert.match(c.prompt, /<прошлый_разговор>[\s\S]*дальше/); assert.equal(chat().at(-1)!.text, 'Сделано.')
  await say([], { project: 'p2' }); assert.equal(calls().at(-1)!.resume, null); assert.ok(calls().at(-1)!.cwd.endsWith('pm-p2'))
})

test('pm: the org\'s «pm» agent leads the chat: its prompt, skills and model; a new agent starts a new session', async () => {
  app.store.put('skills', { id: 'kp', orgId: 'o1', name: 'lead', body: 'Сначала главный вывод.', createdAt: 1 } as never, 'o1', 'test')
  app.store.put('agents', { ...agent('apm', 'o1', 'pm'), model: 'claude-opus-5-5', skills: ['lead'], systemPrompt: 'Ты PM проекта.' } as never, 'o1', 'test')
  app.store.put('projects', { ...app.store.get('projects', 'p1')!, prompt: 'Для удалённых пользователей' } as never, 'o1', 'test')
  await say([]); const c = calls().at(-1)!
  assert.match(c.system, /^Ты PM проекта\.\n\n---\n\n## Проект\n\nДля удалённых пользователей\n\n---/, 'the project\'s prompt follows the agent\'s own'); assert.match(c.system, /Сначала главный вывод\.[\s\S]*## Как ты работаешь/); assert.equal(c.model, 'claude-opus-5-5'); assert.equal(c.resume, null)
  app.store.delete('agents', 'apm', 'test')
})

test('pm: the model is seen and changed from the chat: the agent pm alone gets it, the session goes on', async () => {
  const at = '/api/projects/p1/pm/model', others = () => JSON.stringify(rows('agents').filter(a => a.name !== 'pm'))
  await say([]); await say([]); const was = calls().at(-1)!, before = others(); assert.ok(was.resume)
  assert.deepEqual((await ann.req('GET', at)).body, { model: was.model, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], sub: 's1', at: { id: 'cloud-o1', name: 'Облако', cloud: true } })
  // no agent pm yet: it is made from the template
  assert.equal((await ann.req('POST', at, { model: 'claude-opus-5-5' })).body.model, 'claude-opus-5-5')
  await say([]); let c = calls().at(-1)!; assert.equal(c.model, 'claude-opus-5-5'); assert.equal(c.resume, was.resume)
  assert.equal((await ann.req('POST', at, { model: 'claude-haiku-5-5' })).status, 200)
  await say([]); c = calls().at(-1)!; assert.equal(c.model, 'claude-haiku-5-5'); assert.equal(c.resume, was.resume)
  assert.equal(rows('agents').filter(a => a.name === 'pm').length, 1); assert.equal(others(), before)
  // its account refuses (an unpaid bill): nothing can be asked, but the model is still seen and chosen
  const sub = (rows('agents').find(a => a.name === 'pm') as any).subscriptionId, subs = rows('subscriptions').filter(s => s.orgId === 'o1'), asked = calls().length
  for (const s of subs) app.store.patch('subscriptions', s.id, { refusal: { reason: 'Просрочена оплата', retryAt: Date.now() + 60_000 } }, 'server')
  try {
    assert.deepEqual({ ...(await ann.req('GET', at)).body, at: 0 }, { model: 'claude-haiku-5-5', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], sub: 's1', at: 0 })
    assert.equal((await ann.req('POST', at, { model: 'claude-opus-5-5' })).body.model, 'claude-opus-5-5')
    assert.equal((rows('agents').find(a => a.name === 'pm') as any).subscriptionId, sub); assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: 'Привет' })).status, 409); assert.equal(calls().length, asked)
  } finally { for (const s of subs) app.store.patch('subscriptions', s.id, { refusal: undefined }, 'server'); await ann.req('POST', at, { model: 'claude-haiku-5-5' }) }
  assert.equal((await ann.req('POST', at, { model: 'gpt-5.5' })).status, 400); assert.equal((await eve.req('POST', at, { model: 'claude-opus-5-5' })).status, 404); assert.equal((await eve.req('GET', at)).status, 404)
  // set to Codex while Claude answers: the whole pair follows the choice
  const pm = rows('agents').find(a => a.name === 'pm')!
  app.store.patch('agents', pm.id, { engine: 'codex', model: 'gpt-5.5', subscriptionId: 'gone' }, 'test')
  await ann.req('POST', at, { model: 'claude-opus-5-5' }); const now = doc('agents', pm.id)!
  assert.deepEqual([now.engine, now.model, now.subscriptionId], ['claude-code', 'claude-opus-5-5', 's1'])
  app.store.delete('agents', pm.id, 'test')
})

test('pm: the account is chosen from the chat; one that refuses hands the same message to the next, and the choice comes back', async () => {
  const at = '/api/projects/p1/pm/model', pm = () => rows('agents').find(a => a.name === 'pm')!, mark = (id: string, refusal?: D) => app.store.patch('subscriptions', id, { refusal }, 'server')
  app.store.put('subscriptions', { ...sub('key', 'o1', 'Ключ'), kind: 'api', secretName: 'STRIPE_KEY', createdAt: 0 } as never, 'o1', 'test')
  try {
    await ann.req('POST', at, { model: 'claude-opus-5-5' })
    // the new account has no Opus: the nearest it has
    assert.deepEqual({ ...(await bob.req('POST', at, { sub: 's2' })).body, at: 0 }, { model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5'], sub: 's2', at: 0 })
    assert.deepEqual([pm().subscriptionId, pm().model], ['s2', 'claude-sonnet-5-5'])
    await say([]); assert.equal(calls().at(-1)!.cfg, '/acct/s2')
    assert.equal((await ann.req('GET', '/api/orgs/o1/pm/model')).body.sub, 's2', 'one for every manager')
    assert.equal((await ann.req('POST', at, { sub: 's9' })).status, 400); assert.equal((await eve.req('POST', at, { sub: 's1' })).status, 404)
    // refused: the person asks once and is answered by the other plan, never by the paid key
    process.env.FAKE_PM_REFUSE = '/acct/s2'
    const n = calls().length, said = chat().length; await say([['task_create', { title: 'После отказа' }]])
    assert.deepEqual(calls().slice(n).map(c => c.cfg), ['/acct/s2', '/acct/s1']); assert.equal(chat().length, said + 2); assert.equal(chat().at(-1)!.error, undefined)
    assert.equal(rows('tasks').filter(t => t.title === 'После отказа').length, 1)
    const seen = (await ann.req('GET', at)).body; assert.deepEqual([seen.sub, seen.insteadOf, seen.model, pm().subscriptionId], ['s1', 's2', 'claude-sonnet-5-5', 's2'])
    // its time has come, nobody knows yet whether the bill is paid: shown is still the one that works, a turn tries the chosen one
    mark('s2', { reason: 'Просрочена оплата', retryAt: 1 }); assert.equal((await ann.req('GET', at)).body.sub, 's1')
    delete process.env.FAKE_PM_REFUSE
    await say([]); assert.equal(calls().at(-1)!.cfg, '/acct/s2'); assert.deepEqual([(await ann.req('GET', at)).body.sub, doc('subscriptions', 's2')!.refusal], ['s2', undefined])
    // a model picked while another stands in is picked with it
    mark('s2', { reason: 'Просрочена оплата', retryAt: Date.now() + 60_000 })
    await ann.req('POST', at, { model: 'claude-haiku-5-5' }); assert.deepEqual([pm().subscriptionId, pm().model], ['s1', 'claude-haiku-5-5'])
    // another engine: the whole pair changes
    app.store.put('subscriptions', { ...sub('gpt', 'o1', 'ChatGPT'), provider: 'openai', models: ['gpt-6.3-astra', 'gpt-6-luna'], createdAt: 9 } as never, 'o1', 'test')
    app.store.patch('subscriptions', 'gpt', { configDir: '/acct/gpt' }, 'server'); mark('s2')
    assert.equal((await ann.req('POST', at, { sub: 'gpt' })).body.model, 'gpt-6-luna'); assert.deepEqual([pm().engine, pm().subscriptionId], ['codex', 'gpt'])
    await ann.req('POST', at, { sub: 's1' }); assert.deepEqual([pm().engine, pm().subscriptionId], ['claude-code', 's1'])
    app.store.delete('subscriptions', 'gpt', 'test'); mark('s2', { reason: 'Просрочена оплата', retryAt: Date.now() + 60_000 })
    // only the key is left: nobody is moved to it
    mark('s1', { reason: 'Нужен вход', retryAt: Date.now() + 60_000 }); assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: 'Привет' })).status, 409)
    // nor when every plan is signed out, whether the manager has an account of its own or not; the plan is still shown, to sign in or pick another
    process.env.SDLC_SERVER_LOGIN = '0'; mark('s1'); mark('s2'); for (const id of ['s1', 's2']) app.store.patch('subscriptions', id, { configDir: undefined }, 'server')
    for (const own of [pm().subscriptionId, undefined]) {
      app.store.patch('agents', pm().id, { subscriptionId: own }, 'server'); const n = calls().length
      await say([]); assert.match(chat().at(-1)!.error, /Войдите в аккаунт/); assert.equal(calls().length, n)
      assert.notEqual((await ann.req('GET', at)).body.sub, 'key')
    }
    // a person's own pick of the key stands
    assert.equal((await ann.req('POST', at, { sub: 'key' })).body.sub, 'key')
  } finally { process.env.SDLC_SERVER_LOGIN = '1'; for (const id of ['s1', 's2']) app.store.patch('subscriptions', id, { configDir: `/acct/${id}` }, 'server'); delete process.env.FAKE_PM_REFUSE; mark('s1'); mark('s2'); app.store.delete('subscriptions', 'key', 'test'); app.store.delete('agents', pm().id, 'test'); await ann.req('DELETE', '/api/projects/p1/pm') }
})

test('pm: the account of the session is kept while it works, and left when it does not', async () => {
  await say([]); assert.equal(calls().at(-1)!.cfg, '/acct/s1')
  app.store.patch('subscriptions', 's1', { limit5h: 0 }, 'server')
  await say([]); assert.equal(calls().at(-1)!.cfg, '/acct/s2'); assert.equal(calls().at(-1)!.resume, null)
  app.store.patch('subscriptions', 's1', { limit5h: 90 }, 'server')
  await say([]); assert.equal(calls().at(-1)!.cfg, '/acct/s2'); assert.ok(calls().at(-1)!.resume)
})

test('pm: one answer at a time; closing the page does not stop it, the stop button does', async () => {
  process.env.FAKE_PM_SLEEP = '700'
  const first = say([['task_create', { title: 'Пока ушли' }]])
  await until(() => chat().at(-1)?.busy, 'the answer is marked as being written')
  assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: 'ещё' })).status, 409); assert.equal((await ann.req('DELETE', '/api/projects/p1/pm')).status, 409)
  await first
  const leave = new AbortController()
  process.env.FAKE_PM = JSON.stringify([['task_create', { title: 'Страницу закрыли' }]])
  const gone = fetch(`${base}/api/projects/p1/pm`, { method: 'POST', signal: leave.signal, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: ann.cookie }, body: JSON.stringify({ text: 'заведи' }) }).then(r => r.text()).catch(() => {})
  await until(() => chat().at(-1)?.busy, 'asked'); leave.abort(); await gone
  await until(() => !chat().at(-1)?.busy, 'finished with nobody reading')
  assert.equal(chat().at(-1)!.text, 'Сделано.'); assert.ok(rows('tasks').some(t => t.title === 'Страницу закрыли'))
  process.env.FAKE_PM = '[]'; process.env.FAKE_PM_SLEEP = '4000'
  const t0 = Date.now(), cut = ann.req('POST', '/api/projects/p1/pm', { text: 'долго' })
  await until(() => chat().at(-1)?.busy, 'asked'); await new Promise(r => setTimeout(r, 200))
  assert.equal((await bob.req('POST', '/api/projects/p1/pm/stop', {})).status, 200); await cut
  delete process.env.FAKE_PM_SLEEP; delete process.env.FAKE_PM
  assert.ok(Date.now() - t0 < 3500); assert.equal(chat().at(-1)!.text, 'Остановлено.')
})

test('pm: a failed engine is an error on the message, not an invented answer; no account is said before anything is written', async () => {
  process.env.FAKE_PM_FAIL = 'boom'
  await say([]); delete process.env.FAKE_PM_FAIL
  assert.match(chat().at(-1)!.error, /Менеджер не ответил/); assert.equal(chat().at(-1)!.text, '')
  const r = await eve.req('POST', '/api/projects/p9/pm', { text: 'q' })
  assert.equal(r.status, 409); assert.match(r.body.error, /Подписках/); assert.equal(chat('p9').length, 0)
  assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: '  ' })).status, 400)
})

test('pm: a new project as the interface makes it: a member may, its cycles have their agents, the answer links it, a task runs in it', async () => {
  const had = rows('agents').length, r = await say([['project_create', { name: ' Блог ', key: 'blg', prompt: ' Пиши просто ' }], ['project_create', { name: 'блог' }], ['project_create', { name: 'Ключ', key: 'a-b' }]], { by: bob, text: 'создай проект Блог' })
  assert.deepEqual(r.results.map(x => x.error), [false, true, true], JSON.stringify(r.results)); assert.match(r.results[1].text, /уже есть/)
  const p = rows('projects').find(x => x.name === 'Блог')!, flows = rows('flows').filter(f => f.projectId === p.id), dev = flows.find(f => f.name === 'Разработка')!
  assert.deepEqual([p.orgId, p.key, p.prompt, rows('projects').some(x => x.name === 'Ключ')], ['o1', 'BLG', 'Пиши просто', false])
  assert.deepEqual(flows.map(f => f.name), ['Разработка'], 'the service cycle is a template a person picks')
  const names = rows('agents').map(a => a.name), used = flows.flatMap(f => f.nodes.map((n: D) => n.data.agent).filter(Boolean)) as string[]
  for (const n of used) assert.equal(names.filter(x => x === n).length, 1, n)
  assert.ok(names.length > had); assert.ok(rows('agents').find(a => a.name === 'checker')!.subscriptionId, 'the new agents have an account')
  const link = `#/cycle/${dev.id}`; assert.deepEqual(chat().at(-1)!.acts, [{ text: 'Создал проект «Блог»', link }])
  await say([], { reply: `[Блог](${link})` }); assert.equal(chat().at(-1)!.text, `[Блог](${link})`)
  const seen = (await bob.req('GET', '/api/snapshot')).body.tables as Record<string, D[]>
  assert.ok(seen.projects.some(x => x.id === p.id)); assert.ok(!rows('projects', 'o2').some(x => x.name === 'Блог'))
  // its own manager works in it, and an agent takes its task
  const t = await say([['task_create', { title: 'Первая', step: 'В работе', start: true }]], { project: p.id }); assert.equal(t.results[0].error, false, t.results[0].text)
  const task = rows('tasks').find(x => x.projectId === p.id)!; assert.deepEqual([task.key, task.flowId], [1, dev.id])
  await until(() => rows('runs').some(x => x.taskId === task.id && x.agent === 'dev' && x.status !== 'running'), 'its agent worked')
})

test('pm: links are made true: a wrong id is put right by the key, a link to nothing is words', async () => {
  app.store.put('flows', cycle('f9', 'p9', 'Евин') as never, 'o2', 'test')
  const id = rows('tasks').find(t => t.title === 'Пока ушли')!, k = `SH-${id.key}`
  await say([], { reply: `[${k}](#/task/1) и ${k}, [старая](#/task/${id.id}), [нет](#/task/zzz), [цикл](#/cycle/f1), [соседний](#/cycle/f2), [чужой](#/cycle/f9), [агенты](#/open/agents), DR-1, \`${k}\`, [веб](https://e.com)` })
  assert.equal(chat().at(-1)!.text, `[${k}](#/task/${k}) и [${k}](#/task/${k}), [старая](#/task/${k}), нет, [цикл](#/cycle/f1), [соседний](#/cycle/f2), чужой, [агенты](#/open/agents), DR-1, \`${k}\`, [веб](https://e.com)`)
})

test('pm: a link is the task\'s number; a key two projects share gets the id after it, and the server remembers the key before', async () => {
  const x = rows('tasks').find(t => t.title === 'Пока ушли')!
  const link = async () => /"link":\s*"([^"]+)"/.exec((await did(['task_get', { task: String(x.key) }])).results[0].text)![1]
  assert.equal(await link(), `#/task/SH-${x.key}`)
  await did(['project_update', { key: 'DR' }]); assert.equal(await link(), `#/task/DR-${x.key}/${x.id}`)
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'projects', op: 'patch', id: 'p1', changes: { pastKeys: [], key: 'SH' } }] })
  assert.deepEqual(doc('projects', 'p1')!.pastKeys, ['SH', 'DR']); assert.equal(await link(), `#/task/SH-${x.key}`)
})

test('pm: the server restarts: the conversation and the session go on, a cut answer goes on by itself and its deeds stay', async () => {
  const session = calls().filter(c => c.cwd.endsWith('pm-p1')).at(-1)!.resume
  process.env.FAKE_PM_SLEEP = '3000'; process.env.FAKE_PM = JSON.stringify([['task_create', { title: 'До рестарта' }]])
  const cut = ann.req('POST', '/api/projects/p1/pm', { text: 'заведи и жди' }).catch(() => {})
  await until(() => chat().at(-1)?.acts, 'the deed is in the chat at once')
  const n = chat().length, asked = calls().length, again = async () => { app = make(); place = placeFor(app, base); for (const o of ['o1', 'o2']) place.on(cloudOf(o)); await app.listen() }
  await app.close(); delete process.env.FAKE_PM_SLEEP; delete process.env.FAKE_PM
  assert.equal((await cut as D).status, 200, 'the page is not told of a failure')
  await again(); await until(() => chat().at(-1)!.text, 'the answer goes on with nobody asking')
  const m = chat().at(-1)!, c = calls().at(-1)!
  assert.equal(chat().length, n); assert.deepEqual([m.busy, m.wait, m.error, m.text], [undefined, undefined, undefined, 'Сделано.']); assert.match(m.acts[0].text, /До рестарта/); assert.equal(rows('tasks').filter(t => t.title === 'До рестарта').length, 1)
  assert.equal(calls().length, asked + 1); assert.equal(c.resume, session); assert.match(c.prompt, /Пишет Аня/); assert.match(c.prompt, /уже сделано: .*До рестарта/); assert.match(c.prompt, /заведи и жди/)
  // finished: the next restart does not answer it again; one that was cut too often stops
  await app.close(); await again(); assert.equal(chat().at(-1)!.text, 'Сделано.'); assert.equal(calls().length, asked + 1)
  process.env.FAKE_PM_SLEEP = '3000'; const looped = ann.req('POST', '/api/projects/p1/pm', { text: 'по кругу' }).catch(() => {})
  await until(() => chat().at(-1)?.busy, 'asked'); app.store.patch('projects', 'p1', { pm: chat().map((x, i, l) => i === l.length - 1 ? { ...x, cut: 5 } : x) } as never, 'test')
  await app.close(); delete process.env.FAKE_PM_SLEEP; await looped; await again()
  assert.match(chat().at(-1)!.error, /перезапустился/); assert.equal(chat().at(-1)!.wait, undefined)
  await say([]); assert.equal(calls().at(-1)!.resume, session)
})

test('pm: files in the chat: the manager is told of them, opens them, gives them to a task; they stay in the history and are not swept', async () => {
  const up = async (who: Client, org: string, name: string, data: string) => (await (await fetch(`${base}/api/orgs/${org}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-sdlc': '1', cookie: who.cookie, 'content-type': 'application/octet-stream' }, body: data })).json()) as D
  const log = await up(ann, 'o1', 'ошибка.log', 'TypeError: x is undefined'), kept = await up(ann, 'o1', 'заметка.txt', 'просто текст'), alien = await up(eve, 'o2', 'чужой.txt', 'чужое')
  const r = await say([['file_get', { file: log.id }], ['task_create', { title: 'Разобрать ошибку', files: [log.id] }]], { text: 'что тут?', files: [log, kept.id, alien] })
  assert.equal(r.results[0].error, false, r.results[0].text); assert.match(r.results[0].text, /TypeError: x is undefined/)
  assert.equal(r.results[1].error, false, r.results[1].text)
  const you = chat().findLast(m => m.by === 'you')!
  assert.deepEqual(you.files.map((f: D) => f.name), ['ошибка.log', 'заметка.txt'], 'another org\'s file is not taken')
  assert.match(calls().at(-1)!.prompt, new RegExp(`приложил файлы: ${log.id} «ошибка\\.log»`))
  assert.deepEqual(rows('tasks').find(t => t.title === 'Разобрать ошибку')!.files.map((f: D) => f.id), [log.id])
  // a message of files alone is a message; «да» with a file is not an answer to a question
  assert.equal((await say([], { text: '', files: [kept.id] })).status, 200)
  assert.equal((await ann.req('POST', '/api/projects/p1/pm', { text: '', files: [alien.id] })).status, 400)
  app.files.sweep(Date.now() + 3 * 86_400_000)
  assert.ok(app.files.get(kept.id, 'o1'), 'the chat names it'); assert.equal(app.files.get(alien.id, 'o2'), undefined)
})

test('pm: a new conversation drops the messages, the questions and the session', async () => {
  assert.equal((await ann.req('DELETE', '/api/projects/p1/pm')).status, 200); assert.deepEqual(chat(), [])
  await say([]); assert.equal(calls().at(-1)!.resume, null); assert.doesNotMatch(calls().at(-1)!.prompt, /<прошлый_разговор>/)
})

test('a deleted task\'s number is not given again: to the manager, to an input, after a whole cycle is gone', async () => {
  const make = async (title: string, more = {}) => { await did(['task_create', { title, ...more }]); return rows('tasks').find(t => t.title === title)! }
  const drop = (table: string, id: string) => ann.req('POST', '/api/ops', { client: 'c', ops: [{ table, op: 'delete', id }] })
  const a = await make('Удалим'); await drop('tasks', a.id)
  assert.equal(doc('projects', 'p1')!.lastKey, a.key)
  const b = await make('После удалённой'); assert.equal(b.key, a.key + 1)
  assert.deepEqual(tasksAt(`SH-${a.key}`, rows('tasks') as never, rows('projects') as never).found, [], 'the old link opens no other task')
  await drop('tasks', b.id)
  const c = app.channels.create(doc('flows', 'f1') as never, doc('flows', 'f1')!.nodes[0], { title: 'Снаружи' }, { channel: 'webhook' } as never)
  assert.ok(c.ok); assert.equal(c.task.key, b.key + 1)
  // the manager deletes a cycle with the last two
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'flows', op: 'put', id: 'f7', doc: cycle('f7', 'p1', 'Временный') }] })
  await make('Во временном 1', { cycle: 'Временный' }); const e = await make('Во временном 2', { cycle: 'Временный' })
  await say([['cycle_delete', { cycle: 'Временный' }]]); await ann.req('POST', '/api/projects/p1/pm', { text: 'да' })
  assert.equal(doc('flows', 'f7'), undefined)
  const f = await make('После цикла'); assert.equal(f.key, e.key + 1)
  for (const x of [c.task, f]) await drop('tasks', x.id)
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'projects', op: 'patch', id: 'p1', changes: { lastKey: 0 } }] }); assert.equal(doc('projects', 'p1')!.lastKey, f.key, 'a client does not turn it back')
})

test('a deleted project leaves its keys: an old link does not open a task of the next project with the key', async () => {
  const ops = (...list: D[]) => ann.req('POST', '/api/ops', { client: 'c', ops: list }), put = (table: string, d: D) => ({ table, op: 'put', id: d.id, doc: d })
  const at = (ref: string) => { const r = tasksAt(ref, rows('tasks') as never, keyHolders(rows('projects') as never, rows('orgs') as never)); return [r.found.map((x: D) => x.id), r.sure] }
  await ops(put('projects', { id: 'k1', orgId: 'o1', name: 'abcdef', createdAt: 1 }), put('flows', cycle('kf1', 'k1', 'Первый')), put('tasks', task(1, 'k1', 'kf1')))
  assert.deepEqual(at('ABC-1'), [['k1-t1'], true])
  await ops({ table: 'projects', op: 'patch', id: 'k1', changes: { name: 'Новый' } }, put('projects', { id: 'k2', orgId: 'o1', name: 'abcdef', createdAt: 2 }), put('flows', cycle('kf2', 'k2', 'Второй')), put('tasks', task(1, 'k2', 'kf2')), put('tasks', task(2, 'k2', 'kf2')))
  await ops({ table: 'tasks', op: 'delete', id: 'k1-t1' }, { table: 'flows', op: 'delete', id: 'kf1' }, { table: 'projects', op: 'delete', id: 'k1' })
  assert.deepEqual(doc('orgs', 'o1')!.gone, [{ id: 'k1', key: 'NOV', pastKeys: ['ABC'], lastKey: 1 }])
  assert.deepEqual([at('ABC-1'), at('ABC-1/k2-t1'), at('ABC-2'), at('NOV-1')], [[['k2-t1'], false], [['k2-t1'], true], [['k2-t2'], true], [[], false]])
  const r = await say([['task_get', { task: '1' }]], { project: 'k2' }); assert.match(r.results[0].text, /"link":\s*"#\/task\/ABC-1\/k2-t1"/)
  await ops({ table: 'orgs', op: 'patch', id: 'o1', changes: { gone: [] } }); assert.equal(doc('orgs', 'o1')!.gone.length, 1, 'only the server writes it')
})

test('pm: the organization has a manager of its own: every project by its name, a new one, and a deletion that waits for its owner', async () => {
  const at = { org: 'o1' }, talk = () => (doc('orgs', 'o1')!.pm ?? []) as D[], before = chat().length
  const names = JSON.parse(JSON.stringify((await say([['tools/list']], at)).results[0])).tools.map((x: D) => x.name) as string[]
  for (const n of ['projects_list', 'project_create', 'project_delete', 'task_create', 'step_add', 'agent_access', 'member_change', 'watch_save']) assert.ok(names.includes(n), n)
  assert.ok(!(JSON.parse(JSON.stringify((await say([['tools/list']])).results[0])).tools as D[]).some(x => x.name === 'project_delete'), 'a project\'s manager does not reach past its project')

  const n = rows('tasks').filter(x => x.projectId === 'p2').length
  const r = await say([['project_create', { name: 'Витрина', key: 'VT' }], ['task_create', { project: 'VT', title: 'Главная' }], ['task_create', { project: 'другой', title: 'В соседний' }], ['task_create', { title: 'Куда' }], ['project_update', { project: 'VT', prompt: 'Коротко' }], ['tasks_list'], ['agents_list'], ['task_update', { task: 'VT-1', priority: 'high' }], ['spend_report']],
    { ...at, by: bob, text: 'новый проект', reply: 'VT-1 и DR-1' })
  assert.deepEqual(r.results.map(x => x.error), [false, false, false, true, false, false, false, false, false], JSON.stringify(r.results.map(x => x.text.slice(0, 200))))
  assert.match(r.results[3].text, /Назовите проект/); assert.match(r.results[5].text, /VT-1/); assert.match(r.results[5].text, /SH-/)
  const p = rows('projects').find(x => x.name === 'Витрина')!, first = rows('tasks').find(x => x.projectId === p.id)!
  assert.deepEqual([first.title, first.priority, p.prompt], ['Главная', 'high', 'Коротко']); assert.equal(rows('tasks').filter(x => x.projectId === 'p2').length, n + 1)
  const last = talk().at(-1)!; assert.equal(last.text, '[VT-1](#/task/VT-1) и [DR-1](#/task/DR-1/p2-t1)'); assert.equal(last.acts.length, 5); assert.equal(talk().at(-2)!.who, 'Боб')
  assert.equal(chat().length, before + 2, 'the project\'s own chat hears nothing of it')
  assert.match(calls().at(-1)!.system, /всей организацией/); assert.match(calls().at(-1)!.prompt, /SH «Магазин»/)

  // a member may ask for it, only an owner gets it
  assert.match((await say([['project_delete', { project: 'VT' }]], { ...at, by: bob })).results[0].text, /владелец/)
  await say([['project_delete', { project: 'VT' }], ['cycle_delete', { project: 'VT', cycle: 'Разработка' }]], at)
  const ask = talk().at(-1)!; assert.deepEqual(ask.ask.items, ['Удалить проект «Витрина»: 1 цикл, 1 задача', 'Удалить цикл «Разработка» и 1 задачу в нём, проект «Витрина»']); assert.ok(doc('projects', p.id))
  assert.equal((await eve.req('POST', '/api/orgs/o1/pm/confirm', { messageId: ask.id, yes: true })).status, 404)
  assert.match((await bob.req('POST', '/api/orgs/o1/pm/confirm', { messageId: ask.id, yes: true })).body.error, /владелец/)
  assert.ok(doc('projects', p.id), 'a member\'s yes does not delete it')
  await say([['project_delete', { project: 'VT' }]], at)
  assert.equal((await ann.req('POST', '/api/orgs/o1/pm/confirm', { messageId: talk().at(-1)!.id, yes: true })).status, 200)
  assert.deepEqual([doc('projects', p.id), rows('flows').some(f => f.projectId === p.id), rows('tasks').some(x => x.projectId === p.id)], [undefined, false, false])

  // another organization's person has no chat here, nobody writes it past the server, a new conversation empties it
  assert.equal((await eve.req('POST', '/api/orgs/o1/pm', { text: 'привет' })).status, 404)
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'orgs', op: 'patch', id: 'o1', changes: { pm: [] } }] }); assert.ok(talk().length)
  assert.equal((await ann.req('DELETE', '/api/orgs/o1/pm')).status, 200); assert.deepEqual(talk(), [])
})

test('pm: an org on ChatGPT alone gets its manager as Codex: the tools over MCP with the token in the env, no shell', async () => {
  const args = join(dir, 'codex-args.json')
  process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url)); process.env.FAKE_CODEX_ARGS = args
  app.store.put('flows', cycle('f9', 'p9', 'Разработка') as never, 'o2', 'test')
  app.store.put('subscriptions', { id: 'g9', orgId: 'o2', name: 'ChatGPT', provider: 'openai', kind: 'plan', models: ['gpt-5.5'], configDir: join(dir, 'g9'), createdAt: 1 } as never, 'o2', 'test')
  try {
    process.env.FAKE_PM = JSON.stringify([['task_create', { title: 'От Codex' }]])
    const r = await eve.req('POST', '/api/projects/p9/pm', { text: 'заведи задачу' }); delete process.env.FAKE_PM
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(!chat('p9').at(-1)!.error, chat('p9').at(-1)!.error)
    assert.ok(rows('tasks', 'o2').some(t => t.title === 'От Codex'), chat('p9').at(-1)!.text)
    const a = (JSON.parse(readFileSync(args, 'utf8')).args as string[]).join(' ')
    assert.match(a, /mcp_servers\.sdlc\.url="http:\/\/127\.0\.0\.2:\d+\/api\/pm\/mcp"/); assert.match(a, /env_http_headers\.Authorization="SDLC_PM_AUTH"/)
    assert.match(a, /-s read-only/); assert.match(a, /features\.shell_tool=false/); assert.ok(!/Bearer/.test(a))
  } finally { delete process.env.FAKE_CODEX_ARGS; app.store.delete('subscriptions', 'g9', 'test'); app.store.delete('flows', 'f9', 'test') }
})

test('pm: a connector is connected from words: at once without a key, with one after the person typed it; the value is seen nowhere', async () => {
  const mcp = fileURLToPath(new URL('./stdio-mcp.mjs', import.meta.url)), doc = (name: string) => (app.store.list('connectors', ['o1']) as D[]).find(c => c.name === name)
  const confirm = (messageId: string, keys?: D, by = ann) => by.req('POST', '/api/projects/p1/pm/confirm', { messageId, yes: true, keys })
  const lastPm = () => ((app.store.get('projects', 'p1') as D).pm as D[]).at(-1)!
  const node = { command: process.execPath, args: [mcp] }
  await did(['connector_save', { name: 'plain', ...node }], ['agent_access', { agent: 'dev', connectors: ['plain'] }])
  assert.equal(doc('plain')!.status, 'connected'); assert.equal(doc('plain')!.methods[0].name, 'ping')
  assert.deepEqual((app.store.get('agents', 'a1') as D).mcp, ['plain'], 'adding a connector in this chat asks nothing')
  await say([['agent_access', { agent: 'dev', connectors: [] }]]); assert.equal(lastPm().ask.state, 'open', 'taking away still asks')

  // refused: a member, an open key, a server that does not answer
  const bad = async (a: D, why: RegExp, by = ann) => { assert.match((await say([['connector_save', { name: 'no', ...a }]], { by })).results[0].text, why); assert.equal(doc('no'), undefined) }
  await bad(node, /владелец/, bob)
  await bad({ ...node, env: { GITHUB_TOKEN: 'abc' } }, /secret:ИМЯ/)
  await bad({ url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' } }, /secret:ИМЯ/)
  await bad({ command: process.execPath, args: ['-e', 'process.exit(1)'] }, /не подключился/)
  await bad({ ...node, name: 'sdlc' }, /./)

  // a key: nothing is written until it is typed; a server that fails leaves the field for another try
  const KEY = 'topsecretvalue-42', check = `if (process.env.K !== '${KEY}') { console.error('bad key ' + process.env.K); process.exit(1) } await import(${JSON.stringify(mcp)})`
  const script = join(dir, 'keyed.mjs'); (await import('node:fs')).writeFileSync(script, check)
  await say([['connector_save', { name: 'keyed', command: process.execPath, args: [script], env: { K: 'secret:MY_KEY' }, keys: [{ secret: 'MY_KEY', title: 'Ключ сервиса', where: 'https://example.com/keys' }] }]])
  const m = lastPm(); assert.deepEqual(m.ask.keys, [{ name: 'MY_KEY', title: 'Ключ сервиса', where: 'https://example.com/keys' }]); assert.equal(doc('keyed'), undefined)
  assert.equal((await confirm(m.id)).status, 400, 'no key, no connection')
  const wrong = await confirm(m.id, { MY_KEY: 'wrong-value-77', OTHER: 'x' }); assert.ok(wrong.body.error); assert.doesNotMatch(JSON.stringify(wrong.body), /wrong-value/)
  assert.equal(doc('keyed'), undefined); assert.equal(lastPm().ask.state, 'open')
  assert.ok(!(app.store.list('secrets', ['o1']) as D[]).some(s => s.name === 'MY_KEY'), 'a key that did not work is not saved'); assert.equal(lastPm().ask.keys[0].set, undefined)
  const both = await Promise.all([confirm(m.id, { MY_KEY: KEY }), confirm(m.id, { MY_KEY: KEY })])
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409], 'a second press does nothing')
  assert.equal(doc('keyed')!.status, 'connected'); assert.equal(doc('keyed')!.env.K, 'secret:MY_KEY')
  assert.equal(lastPm().ask.state, 'done'); assert.equal(lastPm().error, undefined)
  assert.ok(!(app.store.list('secrets', ['o1']) as D[]).some(s => s.name === 'OTHER'), 'only the keys that were asked for')
  assert.doesNotMatch(JSON.stringify([app.store.get('projects', 'p1'), app.store.list('secrets', ['o1']), doc('keyed')]), /topsecretvalue|wrong-value/)

  // a wrong key over a working one: other connectors live on the old one
  await say([['connector_save', { name: 'second', command: process.execPath, args: [script], env: { K: 'secret:MY_KEY' } }]])
  assert.ok((await confirm(lastPm().id, { MY_KEY: 'wrong-value-88' })).body.error); assert.equal(doc('second'), undefined)
  assert.equal((await ann.req('POST', `/api/connectors/${doc('keyed')!.id}/connect`)).body.status, 'connected', 'the working key is still there')
  assert.equal((await confirm(lastPm().id)).body.error, undefined); assert.equal(doc('second')!.status, 'connected')

  // a key that is there already still waits for the person: the address was chosen by a model
  await say([['connector_save', { name: 'again', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer secret:MY_KEY' } }]])
  assert.equal(lastPm().ask.keys[0].set, true); assert.equal(doc('again'), undefined)
})

test('pm: without a runtime nothing is started here: the messages wait, in order, and are answered by themselves on the computer that is connected', async () => {
  const at = async () => (await ann.req('GET', '/api/projects/p1/pm/model')).body.at as D, cloud = cloudOf('o1'), n = calls().length, sent = place.sent.length
  await ann.req('DELETE', '/api/projects/p1/pm')
  for (const a of rows('agents').filter(x => x.name === 'pm')) app.store.delete('agents', a.id, 'test')
  for (const r of rows('runtimes')) app.store.delete('runtimes', r.id, 'test')
  assert.deepEqual(await at(), { lack: 'none' })
  const first = await say([], { text: 'первое' }); assert.deepEqual([first.status, first.body.wait, first.body.text], [200, true, ''])
  await say([], { text: 'второе', by: bob })
  assert.deepEqual(chat().map(m => [m.by, m.text, !!m.wait]), [['you', 'первое', false], ['pm', '', true], ['you', 'второе', false], ['pm', '', true]])
  // why, and still nothing runs
  place.on({ ...cloud, root: '' }); assert.equal((await at()).lack, 'cloud')
  place.on({ ...cloud, paused: true }); assert.equal((await at()).lack, 'paused')
  place.on(cloud); place.off(cloud.id); assert.equal((await at()).lack, 'offline')
  const pc = { ...cloud, id: 'pc', name: 'MacBook', cloud: undefined }
  place.on({ ...pc, engines: [] }); app.store.delete('runtimes', cloud.id, 'test'); assert.equal((await at()).lack, 'noengine')
  // the sign-in it asks for is of an engine that is there
  const out = (...engines: string[]) => place.on({ ...pc, engines: engines.map(engine => ({ engine, login: false })) } as typeof pc), asks = async () => { const { lack, engine } = await at(); return [lack, engine] }
  out('codex'); assert.deepEqual(await asks(), ['nologin', 'codex'])
  out('claude-code', 'codex'); assert.deepEqual(await asks(), ['nologin', 'claude-code'])
  await new Promise(r => setTimeout(r, 100)); assert.deepEqual([calls().length, place.sent.length], [n, sent], 'no process, here or anywhere')
  // the engine is signed in there: each is answered with its author's rights, by that sign-in and with no shell on a person's computer
  place.on({ ...pc, engines: pc.engines.map(e => ({ ...e, login: e.engine === 'claude-code' })) })
  const tick = () => (app.pm as unknown as { tick: () => void }).tick()
  tick(); await until(() => calls().length === n + 1 && !chat()[1].busy, 'the first'); tick(); await until(() => calls().length === n + 2 && !chat()[3].busy, 'the second')
  assert.deepEqual(chat().map(m => [m.by, !!m.text, !!m.wait, m.error]), [['you', true, false, undefined], ['pm', true, false, undefined], ['you', true, false, undefined], ['pm', true, false, undefined]])
  const [a, b] = calls().slice(n)
  assert.match(a.prompt, /Пишет Аня/); assert.match(a.prompt, /первое/); assert.doesNotMatch(a.prompt, /второе/); assert.match(b.prompt, /Пишет Боб/)
  assert.deepEqual(place.sent.slice(sent).map(x => x.runtimeId), ['pc', 'pc'])
  const { env } = place.sent.at(-1)!; assert.ok(!env.CLAUDE_CONFIG_DIR && !env.CLAUDE_CODE_OAUTH_TOKEN && !env.IS_SANDBOX, 'no subscription of ours goes there')
  assert.equal(b.argv[b.argv.indexOf('--tools') + 1], ''); assert.ok(!b.argv.includes('bypassPermissions')); assert.doesNotMatch(b.system, /Свои инструменты/)
  assert.deepEqual(await at(), { id: 'pc', name: 'MacBook' }); assert.equal((await ann.req('GET', '/api/projects/p1/pm/model')).body.sub, undefined)
  // away again: a new conversation takes the waiting one with it
  place.off('pc'); await say([], { text: 'третье' }); assert.equal(chat().at(-1)!.wait, true)
  await ann.req('DELETE', '/api/projects/p1/pm'); place.on(cloud); tick(); await new Promise(r => setTimeout(r, 100)); assert.deepEqual([calls().length, chat().length], [n + 2, 0])
  app.store.delete('runtimes', 'pc', 'test')
})

test('pm: where the server runs agents this computer is a runtime like the others; the place is chosen in the chat, for every manager', async () => {
  const model = async (to?: D, by = ann) => await by.req(to ? 'POST' : 'GET', '/api/projects/p1/pm/model', to), cloud = cloudOf('o1')
  place.on(cloud); app.store.patch('orgs', 'o1', { runtime: cloud.id }, 'test'); await ann.req('DELETE', '/api/projects/p1/pm'); runsNobody(false)
  assert.equal((await model()).body.at.id, cloud.id, 'the default comes first')
  let sent = place.sent.length
  const chosen = await model({ runtime: 'server' }); assert.equal(chosen.status, 200, JSON.stringify(chosen.body))
  assert.deepEqual(chosen.body.at, { id: 'server', name: 'Этот компьютер' }); assert.equal(rows('agents').find(a => a.name === 'pm')!.environment, 'server')
  assert.equal((await ann.req('GET', '/api/projects/p2/pm/model')).body.at.id, 'server')
  // it answers here by the organization's subscription, with what its agent is allowed and no more
  const r = await say([['task_create', { title: 'Отсюда' }]]); assert.equal(chat().at(-1)!.error, undefined); assert.equal(r.results[0].error, false); assert.ok(rows('tasks').some(t => t.title === 'Отсюда'))
  const c = calls().at(-1)!; assert.equal(place.sent.length, sent); assert.equal(c.cfg, '/acct/s1'); assert.equal(c.argv[c.argv.indexOf('--tools') + 1], ''); assert.ok(!c.argv.includes('bypassPermissions')); assert.doesNotMatch(c.system, /Свои инструменты/)
  await say([]); assert.ok(calls().at(-1)!.resume, 'the session goes on here')
  // with no runtime connected it still works, as the agents do
  app.store.delete('runtimes', cloud.id, 'test'); app.store.patch('agents', rows('agents').find(a => a.name === 'pm')!.id, { environment: undefined }, 'test')
  assert.equal((await model()).body.at.id, 'server')
  // another place: it moves there; one of another organization or none at all is refused
  place.on(cloud); await model({ runtime: cloud.id }); sent = place.sent.length; await say([]); assert.equal(place.sent.length, sent + 1); assert.ok(!calls().at(-1)!.resume)
  for (const runtime of [cloudOf('o2').id, 'nowhere', '', 5]) assert.equal((await model({ runtime })).status, 400)
  assert.equal((await model({ runtime: cloud.id }, eve)).status, 404)
  runsNobody(true); assert.equal((await model({ runtime: 'server' })).status, 400, 'a server that runs nobody\'s agent is not a place')
})

test('pm: on this computer with the sandbox on it answers from behind the walls: the server\'s tools are reached, the server\'s data is not', async t => {
  const was = process.env.SDLC_SANDBOX; process.env.SDLC_SANDBOX = 'on'
  if (!wallsWork()) { process.env.SDLC_SANDBOX = was; return t.skip('no bwrap here') }
  // the fake's note goes under /tmp, which the walls hide: here the records alone judge
  process.env.FAKE_PM_FILE = '/dev/null'; runsNobody(false)
  const data = join(dir, 'data'), secret = join(data, 'walls-secret'), cwd = join(data, 'pm', 'p1'); writeFileSync(secret, 'x')
  try {
    assert.equal((await ann.req('POST', '/api/projects/p1/pm/model', { runtime: 'server' })).body.at.id, 'server')
    await say([['Bash', { command: `[ -e '${secret}' ] && echo open > '${cwd}/walls' || echo hidden > '${cwd}/walls'` }], ['task_create', { title: 'Из-за стен' }]])
    assert.equal(chat().at(-1)!.error, undefined); assert.ok(rows('tasks').some(x => x.title === 'Из-за стен'))
    assert.equal(readFileSync(join(cwd, 'walls'), 'utf8').trim(), 'hidden')
  } finally { process.env.SDLC_SANDBOX = was; process.env.FAKE_PM_FILE = seen; runsNobody(true) }
})
