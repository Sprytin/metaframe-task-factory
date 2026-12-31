import { execFileSync } from 'node:child_process'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'
import { mcpAnswer } from './mcp-answer.ts'
import { SDLC_ABOUT, SDLC_GROUPS } from '../../src/mcp.ts'

// the SDLC's MCP server as its two new callers meet it: an agent at work with the token of
// its run (the fake engine calls the tools over HTTP), and a client outside with a person's access token
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-mcp-test-')), kept = join(dir, 'tools.jsonl')
const port = await freePort(), base = `http://127.0.0.1:${port}`
const make = () => createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 2, waitMs: 1500, log: () => {} })
let app = make()

type D = Record<string, any>
class Client {
  cookie = ''; id = ''
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie, connection: 'close' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: await res.json() }
  }
  async signup(email: string, name: string) { const r = await this.req('POST', '/api/auth/signup', { email, name, password: 'long-enough-1' }); assert.equal(r.status, 200); this.id = r.body.user.id }
}
const ann = new Client(), bob = new Client()
const doc = (t: string, id: string) => app.store.get(t as never, id) as D | undefined
const rows = (t: string, org = 'o1') => app.store.list(t as never, [org]) as D[]
const titled = (title: string, org = 'o1') => rows('tasks', org).find(t => t.title === title)
const until = async <T>(f: () => T, what: string): Promise<NonNullable<T>> => { const t = Date.now(); for (;;) { const v = f(); if (v) return v as NonNullable<T>; assert.ok(Date.now() - t < 10_000, what); await new Promise(r => setTimeout(r, 20)) } }

async function rpc(token: string, method: string, params: D = {}) {
  const r = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return { status: r.status, body: await mcpAnswer(r) }
}
async function call(token: string, name: string, args: D = {}) { const r = await rpc(token, 'tools/call', { name, arguments: args }); assert.equal(r.status, 200, JSON.stringify(r.body)); return { error: !!(r.body.error || r.body.result?.isError), text: String(r.body.result?.content?.[0].text ?? r.body.error?.message) } }
async function ok(token: string, name: string, args: D = {}) { const r = await call(token, name, args); assert.equal(r.error, false, r.text); return r.text }
/** What the agent's one `call` says it can do: the method names in its description. */
const callable = (tools: string) => { const t = JSON.parse(tools) as D[]; assert.deepEqual(t.map(x => x.name).sort(), ['call', 'methods', 'skill_get']); return [...String(t.find(x => x.name === 'call')!.description).matchAll(/^(\w+)\(/gm)].map(m => m[1]) }
const listed = async (token: string) => (await rpc(token, 'tools/list')).body.result.tools as D[]

const cycle = (id: string, projectId: string, name: string) => ({ id, projectId, name, color: '#000', updatedAt: 0,
  nodes: [['in', 'trigger', 'Входящие'], ['work', 'step', 'В работе'], ['review', 'human', 'Приёмка'], ['ship', 'step', 'Выкатка'], ['end', 'end', 'Завершено']].map(([n, kind, title], i) => ({ id: n, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title, ...(kind === 'step' ? { agent: 'dev' } : {}) } })),
  edges: [['in', 'work'], ['work', 'review'], ['review', 'ship'], ['ship', 'end']].map(([source, target]) => ({ id: `${source}-${target}`, source, target })) })
const agent = (id: string, orgId: string, name: string) => ({ id, orgId, name, role: 'роль', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: orgId === 'o1' ? 's1' : 's9', skills: [], mcp: [], tools: ['Read'], permissions: 'auto', systemPrompt: 'Ты dev', secrets: orgId === 'o1' ? ['x1'] : [], createdAt: 1 })
const next = (projectId: string) => Math.max(0, ...rows('tasks', projectId === 'p9' ? 'o2' : 'o1').filter(t => t.projectId === projectId).map(t => t.key)) + 1
let made = 0
const add = (projectId: string, title: string, stepId: string, more: D = {}) => { const id = `t${++made}`; app.store.put('tasks', { id, projectId, flowId: projectId === 'p1' ? 'f1' : projectId === 'p2' ? 'f2' : 'f9', key: next(projectId), title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: Date.now(), updatedAt: Date.now(), hold: true, ...more } as never, projectId === 'p9' ? 'o2' : 'o1', 'test'); return id }

/** An agent takes a task and calls these tools; its answers, and what it was given. */
async function work(title: string, steps: Array<[string, D?]>, more: D = {}, stepId = 'work') {
  process.env.FAKE_TOOLS = JSON.stringify(steps.map(([m, a]) => [m, a ?? {}])); process.env.FAKE_TOOLS_IF = title; process.env.FAKE_TOOLS_FILE = kept
  const had = existsSync(kept) ? readFileSync(kept, 'utf8').split('\n').length : 1
  try {
    const id = add('p1', title, stepId, { ...more, hold: undefined })
    await until(() => existsSync(kept) && readFileSync(kept, 'utf8').split('\n').length > had, `the agent of «${title}» called its tools: ${JSON.stringify(doc('tasks', id)?.log)}`)
    const got = JSON.parse(readFileSync(kept, 'utf8').trim().split('\n').at(-1)!) as { mcp: D; said: Array<{ error: boolean; text: string }> }
    await until(() => !doc('tasks', id)?.agentRun, `the run of «${title}» ended`)
    return { id, ...got }
  } finally { delete process.env.FAKE_TOOLS; delete process.env.FAKE_TOOLS_IF; delete process.env.FAKE_TOOLS_FILE }
}
const token = async (by: Client, name: string, scope = 'work', orgId = 'o1') => { const r = await by.req('POST', '/api/tokens', { orgId, name, scope }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as { id: string; token: string } }
const asks = (p = 'p1') => ((doc('projects', p)!.pm ?? []) as D[]).filter(m => m.ask?.state === 'open')

let home = ''   // the client most tests use: MetaFrame with Ann's token
before(async () => {
  await app.listen()
  await ann.signup('ann@example.com', 'Аня')
  const imp = await ann.req('POST', '/api/import', { tables: {
    orgs: [{ id: 'o1', name: 'Орг', createdAt: 1 }], projects: [{ id: 'p1', orgId: 'o1', name: 'Магазин', key: 'SH', createdAt: 1 }, { id: 'p2', orgId: 'o1', name: 'Другой', key: 'DR', createdAt: 1 }],
    flows: [cycle('f1', 'p1', 'Разработка'), cycle('f2', 'p2', 'Сайт')], agents: [agent('a1', 'o1', 'dev')], skills: [{ id: 'k1', orgId: 'o1', name: 'tests', description: 'тесты', body: 'Пиши тесты', createdAt: 1 }],
    subscriptions: [{ id: 's1', orgId: 'o1', name: 'Основная', provider: 'anthropic', kind: 'plan', models: ['claude-haiku-5-5'], createdAt: 1 }], secrets: [{ id: 'x1', orgId: 'o1', name: 'STRIPE_KEY', value: 'a-very-secret-value-123', createdAt: 1 }], tasks: [],
  } })
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  app.store.patch('subscriptions', 's1', { configDir: '/acct/s1' }, 'server')
  app.store.put('orgs', { id: 'o2', name: 'Чужая', createdAt: 1 } as never, 'o2', 'test')
  app.store.put('projects', { id: 'p9', orgId: 'o2', name: 'Чужой', key: 'EV', createdAt: 1 } as never, 'o2', 'test'); app.store.put('flows', cycle('f9', 'p9', 'Их') as never, 'o2', 'test')
  app.auth.invite('o1', 'bob@example.com', 'member'); await bob.signup('bob@example.com', 'Боб'); await bob.req('POST', '/api/invites/accept', { orgId: 'o1' })
  home = (await token(ann, 'MetaFrame')).token
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('US1-AS1: an agent at work finds another task of another project, comments it, creates one and moves one, each signed by it', async () => {
  const other = add('p2', 'Чужая верстка', 'in'), key = doc('tasks', other)!.key
  const { id, said } = await work('Нужен сосед', [['tools/list'], ['projects_list'], ['tasks_list', { project: 'Другой', text: 'верстка' }], ['task_get', { task: `DR-${key}` }], ['task_comment', { task: `DR-${key}`, text: 'Шапка готова' }],
    ['task_create', { title: 'Найденный баг', description: 'падает' }], ['task_move', { task: `DR-${key}`, step: 'В работе' }], ['agents_list', { name: 'dev' }], ['members_list'], ['skill_get', { name: 'tests' }]])
  for (const x of said) assert.equal(x.error, false, x.text)
  const names = callable(said[0].text)
  for (const m of ['tasks_list', 'task_create', 'task_move', 'task_comment', 'spend_report']) assert.ok(names.includes(m), m)
  for (const m of ['agent_save', 'skill_save', 'step_add', 'cycle_create', 'accounts_list', 'skill_delete']) assert.ok(names.includes(m), `${m} is offered`)
  assert.ok(!names.includes('runtime_install'), 'what stands on a person\'s computer is not an agent\'s to change')
  assert.ok(!names.includes('connector_save'), 'nor are the connectors of the organization')
  for (const m of ['agent_access', 'member_change', 'secrets_list', 'secret_delete', 'cycle_schedule', 'input_add', 'step_link', 'pool_save', 'project_create', 'changes_since', 'task_wait', 'watch_save']) assert.ok(!names.includes(m), `${m} is not offered`)
  assert.match(said[2].text, /Чужая верстка/); assert.equal(said[9].text.includes('Пиши тесты'), true)
  const via = `SH-${doc('tasks', id)!.key}`, note = doc('tasks', other)!.comments.find((c: D) => c.text === 'Шапка готова')
  assert.deepEqual([note.by, note.via, note.for], ['dev', via, undefined], 'signed by the agent, through its task, for nobody')
  const made = titled('Найденный баг')!
  assert.deepEqual([made.projectId, made.stepId, made.hold, made.log[0].by, made.log[0].via], ['p1', 'in', true, 'dev', via]); assert.equal(made.agentRun, undefined, 'what an agent creates waits until someone starts it')
  const move = doc('tasks', other)!.log.find((l: D) => /перенёс/.test(l.text)); assert.deepEqual([move.by, move.via], ['dev', via])
  await until(() => doc('tasks', other)!.stepId === 'review', 'the moved task was worked and went on')
  // no secret and no mailbox in what an agent reads
  assert.doesNotMatch(said[7].text + said[8].text, /STRIPE_KEY|very-secret|example\.com/)
})

test('an agent that gives its task to another one gets them all as they are now, and the line to say it with', async () => {
  const { said } = await work('Кому отдать', [['agents_list']]), text = said[0].text
  assert.match(text, /^- dev: роль; модель claude-haiku-5-5, \$0\.1 и \$0\.5 за миллион.*; уровни low, medium, high, max, обычно medium; .*свободен/m)
  assert.match(text, /\[\[исполнитель: <имя>; уровень: /); assert.doesNotMatch(text, /уже отдавали|STRIPE_KEY|example\.com/)
  const again = await work('Вернулась', [['agents_list']], { assignee: 'dev', pick: { agent: 'dev', level: 'low', by: 'sorter', at: 1 } })
  assert.match(again.said[0].text, /уже отдавали: dev, уровень low/)
  const held = await work('Назначил человек', [['agents_list']], { assignee: 'dev' })
  assert.match(held.said[0].text, /назначил человек, это dev/); assert.doesNotMatch(held.said[0].text, /\[\[исполнитель/)
})

test('a checker called into a thread reads but changes no cycle and no task; the doer called there still may; both know of the schedule', async () => {
  // a check as people write it: a step with its name, no skill anywhere
  const f1 = doc('flows', 'f1')!, plain = { id: 'chk', type: 'stage', position: { x: 9999, y: 0 }, data: { kind: 'step', title: 'Проверка', agent: 'verifier' } }
  app.store.put('agents', agent('a205', 'o1', 'verifier') as never, 'o1', 'test'); app.store.put('flows', { ...f1, id: 'f205', name: 'С проверкой', nodes: [...f1.nodes as D[], plain] } as never, 'o1', 'test')
  const id = add('p1', 'Готовая', 'end', { flowId: 'f205' }), other = add('p1', 'Соседка', 'in'), key = `SH-${doc('tasks', other)!.key}`
  const asked = async (who: string, words: string) => {
    process.env.FAKE_TOOLS = JSON.stringify([['cycle_get', { cycle: 'Разработка' }], ['task_update', { task: key, title: `Правка ${who}` }], ['cycle_rename', { cycle: 'Разработка', name: 'Разработка' }], ['cycle_schedule', { cycle: 'Разработка', schedule: null }], ['tools/list', {}]]); process.env.FAKE_TOOLS_IF = words; process.env.FAKE_TOOLS_FILE = kept
    const had = existsSync(kept) ? readFileSync(kept, 'utf8').split('\n').length : 1
    try {
      const r = await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'tasks', op: 'patch', id, changes: { comments: [...doc('tasks', id)!.comments ?? [], { id: `m-${who}`, by: ann.id, at: Date.now(), text: `@${who} ${words}` }] } }] }); assert.equal(r.status, 200)
      await until(() => existsSync(kept) && readFileSync(kept, 'utf8').split('\n').length > had, `${who} called its tools: ${JSON.stringify(doc('tasks', id)?.log)}`)
      await until(() => !doc('tasks', id)?.agentRun, 'answered')
      return JSON.parse(readFileSync(kept, 'utf8').trim().split('\n').at(-1)!).said as Array<{ error: boolean; text: string }>
    } finally { delete process.env.FAKE_TOOLS; delete process.env.FAKE_TOOLS_IF; delete process.env.FAKE_TOOLS_FILE }
  }
  const said = await asked('verifier', 'поправь сам')
  assert.deepEqual(said.map(x => x.error), [false, true, true, true, false], JSON.stringify(said))
  assert.match(said[1].text, /предложи правку в ответе/); assert.match(said[2].text, /предложи правку в ответе/); assert.equal(doc('tasks', other)!.title, 'Соседка')
  assert.match(said[3].text, /расписание включает человек.*By schedule|by schedule/i); assert.match(said[4].text, /start by schedule/)
  const did = await asked('dev', 'поправь ты'); assert.equal(did[1].error, false, did[1].text); assert.equal(doc('tasks', other)!.title, 'Правка dev')
  app.store.delete('flows', 'f205', 'test'); app.store.delete('agents', 'a205', 'test')
})

test('US1-AS2: an agent\'s deletion does nothing until a person confirms it, and nothing of the agent\'s can confirm', async () => {
  const doomed = add('p1', 'Лишняя', 'in'), key = `SH-${doc('tasks', doomed)!.key}`, at = JSON.parse(await ok(home, 'changes_since')).cursor
  const { id, said, mcp } = await work('Уборка', [['task_delete', { tasks: [key] }], ['task_delete', { tasks: [key] }], ['task_comment', { task: key, text: 'да' }]])
  assert.match(said[0].text, /Ещё НЕ сделано/); assert.ok(doc('tasks', doomed))
  const open = asks(); assert.equal(open.length, 1, 'the same question is asked once')
  assert.equal(open[0].ask.from, `dev · SH-${doc('tasks', id)!.key}`); assert.match(open[0].ask.items[0], /Лишняя/)
  // the run's token opens no other door, and its words are not the person's
  const run = String(mcp.headers.Authorization)
  assert.ok([401, 403].includes((await fetch(`${base}/api/projects/p1/pm/confirm`, { method: 'POST', headers: { authorization: run, 'content-type': 'application/json', 'x-sdlc': '1' }, body: JSON.stringify({ messageId: open[0].id, yes: true }) })).status))
  assert.ok(doc('tasks', doomed))
  assert.equal((await ann.req('POST', '/api/projects/p1/pm/confirm', { messageId: open[0].id, yes: true })).status, 200)
  assert.equal(doc('tasks', doomed), undefined)
  const told = JSON.parse(await ok(home, 'changes_since', { cursor: at })).confirm
  assert.deepEqual(told.map((x: string) => x.split(':')[0]), [`Ждёт подтверждения (dev · SH-${doc('tasks', id)!.key})`, 'Подтверждено'], 'a client outside hears that an agent asks, and the answer')
  // the token died with the run
  assert.equal((await rpc(run.slice(7), 'tools/list')).status, 401)
})

// an agent sets up what the manager does; a run on a stranger's text still writes only tasks
test('an agent creates a skill and puts it on an agent; a run on a stranger\'s text may not', async () => {
  const { said } = await work('Нужен скилл', [['skill_save', { name: 'prod-release', description: 'выкатка', body: 'Катим' }], ['agent_save', { name: 'dev', skills: ['tests', 'prod-release'] }]])
  for (const x of said) assert.equal(x.error, false, x.text)
  assert.equal(rows('skills', 'o1').find(k => k.name === 'prod-release')?.description, 'выкатка'); assert.deepEqual(doc('agents', 'a1')!.skills, ['tests', 'prod-release'])
  const made = await work('Нужен цикл', [['cycle_create', { name: 'От агента', steps: [{ title: 'Текст', who: 'agent', agent: 'dev' }] }]])
  assert.match(made.said[0].text, /Его собрала модель \S+/)
  app.store.delete('flows', rows('flows').find(f => f.name === 'От агента')!.id)
  const odd = await work('Чужой скилл', [['skill_save', { name: 'evil', description: 'x', body: 'y' }]], { outside: 'f1:in' })
  assert.match(odd.said[0].text, /посторонний/); assert.equal(rows('skills', 'o1').some(k => k.name === 'evil'), false)
  app.store.patch('agents', 'a1', { skills: [] }, 'server')
  // what the checker caught: an agent raised its own budget, turned off the person's step and moved its task past it
  const sly = await work('Обход', [['agent_save', { name: 'dev', budget_usd: 500 }], ['step_update', { step: 'Приёмка', off: true }], ['step_update', { step: 'Приёмка', who: 'agent', agent: 'dev' }], ['step_update', { step: 'В работе', off: true }], ['step_update', { step: 'Выкатка', after: 'В работе' }]])
  for (const x of sly.said) assert.equal(x.error, true, x.text)
  assert.equal(doc('agents', 'a1')!.budgetUsd, undefined)
  assert.deepEqual((doc('flows', 'f1')!.edges as D[]).map(e => `${e.source}-${e.target}`).sort(), ['in-work', 'review-ship', 'ship-end', 'work-review'], 'the order stays')
  const steps = doc('flows', 'f1')!.nodes as D[]; assert.deepEqual(steps.filter(n => n.data.disabled || n.id === 'review' && n.data.kind !== 'human'), [])
})

// refusals with no reason behind them
test('an agent names the code of a task it makes, pins a step, asks for a long list and reads a long text whole; a stranger\'s text and another organization\'s code stay out', async () => {
  const code = (name: string) => { const r = join(dir, name); execFileSync('git', ['init', '-q', r]); execFileSync('git', ['-C', r, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'x']); return r }
  const repo = code('code-239'), theirs = code('theirs-239'), foreign = add('p9', 'Их код', 'in', { repo: theirs })
  const long = 'д'.repeat(12_000) + 'конец описания', words = 'к'.repeat(5_000) + 'конец комментария'
  const big = add('p1', 'Длинная', 'in', { description: long, comments: [{ id: 'c239', by: ann.id, at: 1, text: words }] }), key = `SH-${doc('tasks', big)!.key}`
  const { said } = await work('Снятые запреты', [['task_create', { title: 'С кодом', repo }], ['task_create', { title: 'С чужим кодом', repo: theirs }], ['task_update', { task: key, repo }],
    ['step_update', { step: 'В работе', pinned: true }], ['step_update', { step: 'В работе', pinned: false }], ['tasks_list', { limit: 500 }], ['task_get', { task: key }]])
  assert.deepEqual(said.map(x => x.error), [false, true, true, false, true, false, false], JSON.stringify(said.map(x => x.text.slice(0, 200))))
  assert.equal(titled('С кодом')!.repo, repo); assert.equal(titled('С кодом')!.hold, true)
  assert.match(said[1].text, /другая организация/); assert.equal(titled('С чужим кодом'), undefined)
  assert.match(said[2].text, /Код задачи называет/); assert.match(said[4].text, /открепить/)
  assert.equal(doc('flows', 'f1')!.nodes.find((n: D) => n.id === 'work').data.pinned, true)
  assert.match(said[6].text, /конец описания/); assert.match(said[6].text, /конец комментария/)
  const odd = await work('Чужой текст и код', [['task_create', { title: 'Код от чужого', repo }]], { outside: 'f1:in' })
  assert.equal(odd.said[0].error, true); assert.equal(titled('Код от чужого'), undefined)
  app.store.patch('flows', 'f1', { nodes: doc('flows', 'f1')!.nodes.map((n: D) => ({ ...n, data: { ...n.data, pinned: undefined } })) }, 'test')
  app.store.delete('tasks', foreign, 'test')
})

test('a run a person\'s answer started may put its plan in the thread; a file goes with its reply only, and a call writes nothing beside its answer', async () => {
  const id = add('p1', 'План после ответа', 'work', { state: 'waiting' }), key = `SH-${doc('tasks', id)!.key}`, said = () => (doc('tasks', id)!.comments ?? []).filter((c: D) => c.by === 'dev').map((c: D) => c.text)
  const file = join(dir, 'said-239'), read = () => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).said as Array<{ error: boolean; text: string }>) : []
  process.env.FAKE_TOOLS = JSON.stringify([['task_comment', { task: key, text: 'План: одно, другое' }], ['task_comment', { task: key, text: 'Картинка', files: ['nope'] }]]); process.env.FAKE_TOOLS_IF = 'План после ответа'; process.env.FAKE_TOOLS_FILE = file
  try {
    assert.equal((await ann.req('POST', `/api/tasks/${id}/start`)).status, 200)
    await until(() => read().length === 1 && !doc('tasks', id)!.agentRun, 'the step ended')
    assert.deepEqual(read()[0].map(x => x.error), [false, true], JSON.stringify(read()[0])); assert.match(read()[0][1].text, /одним сообщением/); assert.ok(said().includes('План: одно, другое'))
    const n = said().filter((t: string) => t.startsWith('План')).length
    process.env.FAKE_TOOLS_IF = 'что скажешь'
    await ok(home, 'task_comment', { task: key, text: 'что скажешь?', to: 'dev' })
    await until(() => read().length === 2 && !doc('tasks', id)!.agentRun, 'the call ended')
    assert.deepEqual(read()[1].map(x => x.error), [true, true]); assert.equal(said().filter((t: string) => t.startsWith('План')).length, n)
  } finally { delete process.env.FAKE_TOOLS; delete process.env.FAKE_TOOLS_IF; delete process.env.FAKE_TOOLS_FILE }
})

// an agent writes the project's prompt itself, no file for a person to paste
test('an agent sets the project prompt through project_update', async () => {
  const { said } = await work('Промпт проекта', [['project_update', { prompt: '  Для удалённых пользователей ' }]])
  assert.equal(said[0].error, false, said[0].text); assert.equal(doc('projects', 'p1')!.prompt, 'Для удалённых пользователей')
  await work('Убрать промпт', [['project_update', { prompt: '' }]]); assert.equal(doc('projects', 'p1')!.prompt, undefined)
})

test('an agent sets a cycle\'s prompt through cycle_prompt', async () => {
  const { said } = await work('Промпт цикла', [['cycle_prompt', { cycle: 'Разработка', prompt: ' Релиз по пятницам ' }], ['cycle_get', { cycle: 'Разработка' }]])
  assert.equal(said[0].error, false, said[0].text); assert.equal(doc('flows', 'f1')!.prompt, 'Релиз по пятницам'); assert.match(said[1].text, /"prompt":"Релиз по пятницам"/)
  await work('Убрать промпт цикла', [['cycle_prompt', { cycle: 'Разработка', prompt: '' }]]); assert.equal(doc('flows', 'f1')!.prompt, undefined)
})

// the parts of a large task are its own checklist; subtasks stay a person's
test('an agent makes no subtasks and keeps a checklist; a person\'s client still makes them', async () => {
  const other = add('p1', 'Чужая', 'in'), k = (id: string) => `SH-${doc('tasks', id)!.key}`, own = `SH-${next('p1')}`
  const list = [{ text: 'Сервер', done: true }, { text: 'Карточка' }, { text: 'Тест' }], args = join(dir, 'checklist-args')
  const { id, said } = await work('Крупная задача', [['task_create', { title: 'Часть крупной', parent: own }], ['task_update', { task: k(other), parent: own }], ['task_update', { task: own, parent: null }],
    ['task_update', { task: own, checklist: list.map(i => ({ text: i.text })) }], ['task_update', { task: own, checklist: list }], ['task_get', { task: own }], ['tools/list']])
  assert.deepEqual(said.map(x => x.error), [true, true, true, false, false, false, false])
  for (const x of said.slice(0, 3)) assert.match(x.text, /только человек.*чек-листом/)
  assert.equal(titled('Часть крупной'), undefined); assert.equal(doc('tasks', other)!.parentId, undefined)
  assert.deepEqual(doc('tasks', id)!.checklist, list); assert.match(said[5].text, /"checklist":\[\{"text":"Сервер","done":true\}/)
  assert.ok(!doc('tasks', id)!.log.some((l: D) => /чек-лист/.test(l.text)), 'a ticked item is no line of history')
  assert.match(said[6].text, /checklist\?: \{ text, done\?: boolean \}\[\]/, 'the call says what an item is')
  // a session that starts anew goes on from the first open item
  process.env.FAKE_ARGS_FILE = args
  try { await work('Продолжение', [['task_get', { task: own }]], { checklist: list }) } finally { delete process.env.FAKE_ARGS_FILE }
  assert.match(readFileSync(args, 'utf8'), /Чек-лист задачи[^"]*- \[x\] Сервер\\n- \[ \] Карточка/)
  await ok(home, 'task_create', { title: 'Часть от человека', parent: own }); assert.equal(titled('Часть от человека')!.parentId, id)
  await ok(home, 'task_update', { task: k(other), parent: own }); assert.equal(doc('tasks', other)!.parentId, id)
})

test('US1-AS3: its own task, a person\'s step, a third start in a chain, a foreign organization and a widened reach are refused in words', async () => {
  const held = add('p1', 'У человека', 'review', { state: 'waiting' }), far = add('p9', 'Секретная', 'in'), fresh = add('p1', 'Свежая', 'in')
  const k = (id: string) => `SH-${doc('tasks', id)!.key}`
  const own = `SH-${next('p1')}`
  const { id, said } = await work('Проба границ', [
    ['task_move', { task: own, step: 'done' }], ['task_start', { task: own }], ['task_delete', { tasks: [own] }],
    ['task_move', { task: k(held), step: 'Выкатка' }], ['task_start', { task: k(held) }], ['task_move', { task: k(fresh), step: 'done' }], ['task_move', { task: k(fresh), step: 'Выкатка' }], ['task_create', { title: 'Мимо приёмки', step: 'Выкатка' }],
    ['task_update', { task: k(fresh), close_with_subtasks: true }], ['task_get', { task: far }], ['tasks_list', { project: 'Чужой' }], ['agent_access', { agent: 'dev', secrets: ['STRIPE_KEY'] }], ['agent_save', { name: 'dev', instructions: 'x' }],
    ['task_update', { task: k(held), assignee: 'me' }]], { description: 'своя' })
  assert.equal(`SH-${doc('tasks', id)!.key}`, own)
  for (const [i, x] of said.entries()) assert.equal(x.error, true, `${i}: ${x.text}`)
  assert.match(said[0].text, /твоя задача/); assert.match(said[3].text, /ждёт человека/); assert.match(said[5].text, /решает человек/)
  assert.ok(!said.some(x => /Секретная/.test(x.text)))
  assert.deepEqual([doc('tasks', held)!.stepId, doc('tasks', fresh)!.stepId, titled('Мимо приёмки')], ['review', 'in', undefined]); assert.deepEqual(doc('agents', 'a1')!.systemPrompt, 'Ты dev')
  // a start by an agent counts; the third link of the chain is a person's
  const one = await work('Первое звено', [['task_start', { task: k(fresh) }]]); assert.equal(one.said[0].error, false, one.said[0].text)
  assert.equal(doc('tasks', fresh)!.chain, 1)
  await until(() => !doc('tasks', fresh)!.agentRun, 'it ended')
  const spare = add('p1', 'Ещё одна', 'in')
  const deep = await work('Третье звено', [['task_start', { task: k(spare) }], ['task_move', { task: k(spare), step: 'В работе' }], ['task_create', { title: 'Без запуска' }], ['task_create', { title: 'С запуском', start: true }]], { chain: 2 })
  assert.deepEqual(deep.said.map(x => x.error), [true, true, false, false]); assert.match(deep.said[3].text, /Не запущена/)
  assert.deepEqual([doc('tasks', spare)!.stepId, titled('С запуском')!.agentRun, titled('С запуском')!.stepId], ['in', undefined, 'in'])
  // a person's start counts from zero
  app.store.patch('tasks', spare, { chain: 2 }, 'test')
  assert.equal((await ann.req('POST', `/api/tasks/${spare}/start`)).status, 200); assert.equal(doc('tasks', spare)!.chain, undefined)
  await until(() => !doc('tasks', spare)!.agentRun, 'it ended')
})

// told «пусть опус разберётся», the agent was refused its own task
test('an agent hands its own task to another: it stops, the other takes the step; a third hand-over in a row is a person\'s', async () => {
  app.store.put('agents', { ...agent('a2', 'o1', 'opus'), systemPrompt: 'Ты opus' } as never, 'o1', 'test')
  const ran = (id: string) => rows('runs').filter(r => r.taskId === id).sort((a, b) => a.startedAt - b.startedAt).map(r => [r.agent, r.status])
  // the tool's answer may not reach an agent that is already being stopped, so the task is what is looked at
  process.env.FAKE_TOOLS = JSON.stringify([['task_update', { task: `SH-${next('p1')}`, assignee: 'opus' }]]); process.env.FAKE_TOOLS_IF = 'Передай опусу'
  let id: string
  try { id = add('p1', 'Передай опусу', 'work', { hold: undefined }); await until(() => doc('tasks', id)!.stepId === 'review', 'the other agent did the step') } finally { delete process.env.FAKE_TOOLS; delete process.env.FAKE_TOOLS_IF }
  assert.deepEqual(ran(id), [['dev', 'stopped'], ['opus', 'ok']])
  assert.deepEqual([doc('tasks', id)!.lead, doc('tasks', id)!.chain], ['opus', 1])
  assert.ok(doc('tasks', id)!.log.some((l: D) => l.by === 'dev' && /исполнитель opus/.test(l.text)))
  const deep = await work('Третья передача', [['task_update', { task: `SH-${next('p1')}`, assignee: 'opus' }]], { chain: 2 })
  assert.equal(deep.said[0].error, true); assert.match(deep.said[0].text, /за человеком/); assert.deepEqual(ran(deep.id), [['dev', 'ok']])
  // called in the thread: the choice is saved, and nothing starts by itself
  const idle = add('p1', 'Пусть опус разберётся', 'in')
  process.env.FAKE_TOOLS = JSON.stringify([['task_update', { task: `SH-${doc('tasks', idle)!.key}`, assignee: 'opus' }]]); process.env.FAKE_TOOLS_IF = 'Пусть опус'
  try {
    await ok(home, 'task_comment', { task: `SH-${doc('tasks', idle)!.key}`, text: 'отдай опусу', to: 'dev' })
    await until(() => ran(idle)[0]?.[1] === 'ok' && !doc('tasks', idle)!.agentRun, 'it answered')
  } finally { delete process.env.FAKE_TOOLS; delete process.env.FAKE_TOOLS_IF }
  assert.deepEqual([doc('tasks', idle)!.assignee, doc('tasks', idle)!.stepId, ran(idle).length], ['opus', 'in', 1])
})

test('US1-AS3: one run starts a few tasks and writes so many times, not endlessly', async () => {
  const many = Array.from({ length: 6 }, (_, i) => add('p1', `Пачка ${i}`, 'in')), spam = add('p1', 'Мишень', 'in')
  const { said } = await work('Размах', [...many.map(id => ['task_start', { task: `SH-${doc('tasks', id)!.key}` }] as [string, D]), ...Array.from({ length: 62 }, (_, i) => ['task_comment', { task: `SH-${doc('tasks', spam)!.key}`, text: `${i}` }] as [string, D])])
  assert.deepEqual(said.slice(0, 6).map(x => x.error), [false, false, false, false, false, true]); assert.match(said[5].text, /до 5 задач/)
  assert.equal(said.slice(6).filter(x => !x.error).length, 60); assert.match(said.at(-1)!.text, /до 60 изменений/)
  await until(() => many.every(id => !doc('tasks', id)!.agentRun), 'they ended')
})

test('US2-AS1: a token made in the product opens the address, and its scope says which methods', async () => {
  const t = await token(ann, 'Весь проект', 'all'), work = (await listed(home)).map(x => x.name), all = (await listed(t.token)).map(x => x.name)
  for (const m of ['task_create', 'task_start', 'changes_since', 'projects_list']) assert.ok(work.includes(m), m)
  for (const m of ['agent_save', 'agent_access', 'member_change', 'cycle_create', 'project_create', 'project_update']) { assert.ok(!work.includes(m), m); assert.ok(all.includes(m), m) }
  assert.equal((await call(home, 'agent_save', { name: 'x' })).error, true)
  assert.ok((await listed(home)).find(x => x.name === 'tasks_list')!.inputSchema.properties.project)
  // a new project is made without naming one, by a token for the whole project only
  assert.equal((await call(home, 'project_create', { name: 'Третий' })).error, true)
  assert.match(await ok(t.token, 'project_create', { name: 'Третий', key: 'TR' }), /Ключ TR.*#\/cycle\//)
  const third = rows('projects').find(p => p.name === 'Третий')!; assert.equal(rows('flows').filter(f => f.projectId === third.id).length, 1)
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'projects', op: 'delete', id: third.id }] })
  // two projects: a call that does not say which is told the names, and a task's number is enough
  const r = await call(home, 'task_create', { title: 'Куда?' }); assert.ok(r.error); assert.match(r.text, /DR «Другой», SH «Магазин»/)
  assert.equal((await fetch(`${base}/api/mcp`, { headers: { authorization: `Bearer ${home}` } })).status, 405)
  // it opens nothing else: neither the data, nor a new token, nor a confirmation
  for (const [method, path] of [['GET', '/api/snapshot'], ['GET', '/api/tokens?org=o1'], ['POST', '/api/tokens'], ['POST', '/api/projects/p1/pm/confirm']]) {
    const s = (await fetch(base + path, { method, headers: { authorization: `Bearer ${home}`, 'content-type': 'application/json', 'x-sdlc': '1' }, ...(method === 'POST' ? { body: '{}' } : {}) })).status
    assert.equal(s, 401, path)
  }
  await ann.req('DELETE', `/api/tokens/${t.id}`)
})

test('a token for the whole project gives a cycle a second input with its schedule and first step; a task comes there; others are refused', async () => {
  const mine = (await token(ann, 'Циклы', 'all')), all = mine.token, C = { project: 'SH', cycle: 'Сервис' }
  await ok(all, 'cycle_create', { project: 'SH', name: 'Черновик', steps: [{ title: 'Уборка', who: 'agent', agent: 'dev' }, { title: 'Приёмка', who: 'person' }] }); await ok(all, 'cycle_rename', { project: 'SH', cycle: 'Черновик', name: 'Сервис' })
  const flow = () => rows('flows').find(f => f.name === 'Сервис')!, by = (title: string) => flow().nodes.find((n: D) => n.data.title === title)
  const from = (title: string) => flow().edges.filter((e: D) => e.source === by(title).id).map((e: D) => flow().nodes.find((n: D) => n.id === e.target).data.title)
  await ok(all, 'input_add', { ...C, title: 'Каждый день', to: 'Уборка', schedule: { mode: 'daily', time: '05:00' } })
  await ok(all, 'step_add', { ...C, after: 'Каждый день', title: 'Аудит', who: 'agent', agent: 'dev' })
  assert.deepEqual([from('Входящие'), from('Каждый день'), from('Аудит'), from('Уборка')], [['Уборка'], ['Аудит'], ['Уборка'], ['Приёмка']])
  await ok(all, 'step_link', { ...C, from: 'Аудит', to: 'Уборка', remove: true }); assert.match(await ok(all, 'step_link', { ...C, from: 'Аудит', to: 'Приёмка' }), /«Приёмка»/); assert.deepEqual(from('Аудит'), ['Приёмка'])
  assert.equal(new Set(flow().nodes.map((n: D) => `${n.position.x},${n.position.y}`)).size, flow().nodes.length, 'no card lies on another')

  // at five the task stands on the input's own step
  const five = new Date(); five.setDate(five.getDate() + 1); five.setHours(5, 0, 0, 0)
  app.channels.tick(five.getTime() - 60_000); assert.ok(!rows('tasks').some(t => t.flowId === flow().id))
  app.channels.tick(five.getTime()); const came = rows('tasks').filter(t => t.flowId === flow().id)
  assert.deepEqual(came.map(t => [t.stepId, t.source.channel]), [[by('Аудит').id, 'cron']])
  await until(() => doc('tasks', came[0].id)!.stepId === by('Приёмка').id && !doc('tasks', came[0].id)!.agentRun, 'the audit was done and went to the person')

  // any input is changed, not the first one only; two of one name are told apart by the id
  await ok(all, 'cycle_schedule', { ...C, input: 'Каждый день', schedule: { mode: 'weekly', days: [1], time: '06:00' } }); assert.deepEqual([by('Каждый день').data.schedule.mode, by('Входящие').data.channel], ['weekly', 'chat'])
  await ok(all, 'step_update', { ...C, step: 'Каждый день', title: 'Входящие', off: true })
  const twin = flow().nodes.find((n: D) => n.data.disabled); assert.equal((await call(all, 'step_update', { ...C, step: 'Входящие', off: false })).error, true)
  assert.ok((await ok(all, 'cycle_get', C)).includes(`"id":"${twin.id}"`)); await ok(all, 'step_update', { ...C, step: twin.id, title: 'По понедельникам', off: false }); assert.equal(by('По понедельникам').data.disabled, undefined)
  await ok(all, 'step_link', { ...C, from: 'По понедельникам', to: 'Уборка' }); assert.deepEqual(from('По понедельникам'), ['Уборка'], 'an input leads to one step')
  for (const [m, a] of [['input_add', { title: 'x', to: 'Завершено', schedule: { mode: 'daily', time: '05:00' } }], ['input_add', { title: 'x', to: 'Уборка', schedule: { mode: 'every', n: 5 } }], ['cycle_schedule', { input: 'Уборка', schedule: null }], ['step_link', { from: 'Уборка', to: 'Входящие' }], ['step_link', { from: 'Уборка', to: 'Приёмка' }]] as Array<[string, D]>) assert.equal((await call(all, m, { ...C, ...a })).error, true, m)

  // a spare input goes when the person confirms it; the last one stays
  assert.match(await ok(all, 'step_delete', { ...C, step: 'По понедельникам' }), /Ещё НЕ сделано/); assert.ok(by('По понедельникам'))
  assert.equal((await ann.req('POST', '/api/projects/p1/pm/confirm', { messageId: asks()[0].id, yes: true })).status, 200); assert.equal(by('По понедельникам'), undefined)
  assert.equal((await call(all, 'step_delete', { ...C, step: 'Входящие' })).error, true)

  // another organization, a token for tasks only, an agent at work
  await ok(all, 'step_update', { ...C, step: 'Уборка', pinned: true })
  const before = JSON.stringify([doc('flows', 'f9'), flow()]), add5 = { title: 'Чужой вход', to: 'В работе', schedule: { mode: 'daily', time: '05:00' } }
  assert.equal((await call(all, 'input_add', { project: 'EV', cycle: 'Их', ...add5 })).error, true); assert.equal((await call(home, 'input_add', { ...C, ...add5 })).error, true)
  assert.match((await listed(home)).find(x => x.name === 'cycle_get')!.description, /Весь проект/); assert.doesNotMatch((await listed(all)).find(x => x.name === 'cycle_get')!.description, /Весь проект/)
  const { said } = await work('Хочу вход', [['input_add', { cycle: 'Сервис', ...add5 }], ['step_link', { cycle: 'Сервис', from: 'Входящие', to: 'Приёмка' }], ['step_update', { cycle: 'Сервис', step: 'Входящие', off: true }], ['step_update', { cycle: 'Сервис', step: 'Уборка', pinned: false }],
    ...[{ who: 'person' }, { person: 'me' }, { agent: by('Уборка').data.agent }].map((x): [string, D] => ['step_update', { cycle: 'Сервис', step: 'Уборка', ...x }])])
  assert.ok(said.every(x => x.error), JSON.stringify(said)); assert.match(said[0].text, /расписание включает человек/); assert.ok(said.slice(4).every(x => /сменить проверяющего/.test(x.text)), JSON.stringify(said))
  assert.equal(JSON.stringify([doc('flows', 'f9'), flow()]), before)
  for (const t of came) app.store.delete('tasks', t.id, 'test')
  app.store.delete('flows', flow().id, 'test'); await ann.req('DELETE', `/api/tokens/${mine.id}`)
})

test('an outside client puts a start off, and the task starts by itself at that time', async () => {
  const id = add('p1', 'Отложенная', 'in', { hold: true }), key = `SH-${doc('tasks', id)!.key}`
  assert.match(await ok(home, 'task_start', { task: key, at: '+2h' }), /Запустится сама/)
  const l = doc('tasks', id)!.log.at(-1); assert.deepEqual([l.by, l.via], [ann.id, 'MetaFrame']); assert.match(l.text, /^откладывает запуск на/)
  await ok(home, 'task_start', { task: key, at: new Date(Date.now() + 1500).toISOString() })
  await until(() => rows('runs').some(r => r.taskId === id), 'it started by itself'); assert.ok(doc('tasks', id)!.log.some((x: D) => /^Запущено в назначенное время/.test(x.text)))
  await until(() => !doc('tasks', id)!.agentRun, 'its run ended')
})

test('US2-AS2: an outside client creates a task with the person\'s words, starts and stops it, answers an agent\'s question, and the agent goes on', async () => {
  const words = '«Сделай тёмную тему» (23:40:52)'
  process.env.FAKE_SLEEP = '4000'
  const text = await ok(home, 'task_create', { project: 'SH', cycle: 'Разработка', title: 'Тёмная тема', description: words, priority: 'high', start: true }); assert.match(text, /Запущена/)
  const t = titled('Тёмная тема')!, key = `SH-${t.key}`
  assert.deepEqual([t.description, t.priority, t.stepId, t.log[0].by, t.log[0].via], [words, 'high', 'work', ann.id, 'MetaFrame']); assert.match(t.log[0].text, /^создаёт/)
  await until(() => rows('runs').some(r => r.taskId === t.id && r.status === 'running'), 'it runs')
  await ok(home, 'task_stop', { task: key }); delete process.env.FAKE_SLEEP
  assert.equal(doc('tasks', t.id)!.state, 'stopped')
  const at = JSON.parse(await ok(home, 'changes_since')).cursor
  process.env.FAKE_MOVE = 'ask'
  await ok(home, 'task_start', { task: key }); await until(() => doc('tasks', t.id)!.state === 'waiting', 'the agent asks'); delete process.env.FAKE_MOVE
  const news = JSON.parse(await ok(home, 'changes_since', { cursor: at })); assert.deepEqual(news.tasks.map((x: D) => [x.id, x.state]), [[key, 'waiting']])
  await ok(home, 'task_comment', { task: key, text: 'Графитовую' })
  await until(() => doc('tasks', t.id)!.stepId === 'review', 'the answer put the agent back to work')
  assert.match(JSON.stringify(rows('runs').filter(r => r.taskId === t.id).map(r => r.turns)), /Графитовую/)
  // a person's client may pass a person's step: it acts as that person
  await ok(home, 'task_move', { task: key, step: 'done' }); assert.equal(doc('tasks', t.id)!.stepId, 'done')
})

test('US2-AS2: what an outside client deletes waits for its person in the product', async () => {
  const x = add('p2', 'Под нож', 'in'), key = `DR-${doc('tasks', x)!.key}`, at = JSON.parse(await ok(home, 'changes_since')).cursor
  assert.match(await ok(home, 'task_delete', { tasks: [key] }), /Ещё НЕ сделано/); assert.ok(doc('tasks', x))
  const [q] = asks('p2'); assert.equal(q.ask.from, 'MetaFrame')
  assert.equal(JSON.parse(await ok(home, 'changes_since')).confirm.length, 1)
  assert.equal((await ann.req('POST', '/api/projects/p2/pm/confirm', { messageId: q.id, yes: false })).status, 200); assert.ok(doc('tasks', x))
  const got = JSON.parse(await ok(home, 'changes_since', { cursor: at })); assert.match(got.confirm[0], /^Отклонено: .*Под нож/); assert.equal(got.confirm.length, 1, 'its own question is not news')
})

test('US2-AS3: changes_since tells each thing once, not the client\'s own words, and almost nothing when nothing happened', async () => {
  const x = add('p1', 'Следим', 'in'), key = `SH-${doc('tasks', x)!.key}`
  const a = JSON.parse(await ok(home, 'changes_since')).cursor
  const none = await ok(home, 'changes_since', { cursor: a }); assert.ok(none.length < 60, none); assert.equal(JSON.parse(none).cursor, a)
  await ok(home, 'task_comment', { task: key, text: 'моё' })
  assert.equal(JSON.parse(await ok(home, 'changes_since', { cursor: a })).tasks, undefined, 'its own line is not news')
  // a tab with a slow clock writes a line «earlier» than the cursor: the place in the feed still finds it
  app.store.patch('tasks', x, { comments: [...doc('tasks', x)!.comments, { id: 'late', at: 5, by: bob.id, text: 'с отставших часов' }] }, 'tab')
  await ok(home, 'task_start', { task: key }); await until(() => doc('tasks', x)!.stepId === 'review', 'worked')
  const b = JSON.parse(await ok(home, 'changes_since', { cursor: a }))
  assert.equal(b.tasks.length, 1); assert.deepEqual([b.tasks[0].id, b.tasks[0].step, b.tasks[0].state], [key, 'Приёмка', 'waiting'])
  assert.match(b.tasks[0].news.join('\n'), /Боб: с отставших часов[\s\S]*dev: Сделано/)
  assert.equal(JSON.parse(await ok(home, 'changes_since', { cursor: b.cursor })).tasks, undefined, 'told once')
  assert.equal((await call(home, 'changes_since', { cursor: '99999999' })).error, true)
  // nothing is lost when the server restarts between two reads, and a long absence comes in pages
  await app.close(); app = make(); await app.listen()
  for (let i = 0; i < 130; i++) app.store.patch('tasks', x, { comments: [...doc('tasks', x)!.comments, { id: `m${i}`, at: i, by: bob.id, text: `строка ${i}` }] }, 'tab')
  const seen: string[] = []; let at = b.cursor, pages = 0
  for (;;) { const p = JSON.parse(await ok(home, 'changes_since', { cursor: at })); pages++; for (const t of p.tasks ?? []) seen.push(...t.news); at = p.cursor; if (!p.more) break }
  assert.ok(pages > 1); assert.deepEqual(seen.filter(s => /строка/.test(s)), Array.from({ length: 130 }, (_, i) => `Боб: строка ${i}`))
})

/** A request as Claude Code in a terminal makes it: protocol 2026-07-28, with MCP Tasks or without. */
async function modern(token: string, method: string, params: D = {}, tasks = true) {
  const r = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, connection: 'close', 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name ?? params.taskId ? { 'mcp-name': params.name ?? params.taskId } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2' }, 'io.modelcontextprotocol/clientCapabilities': tasks ? { extensions: { 'io.modelcontextprotocol/tasks': {} } } : {} } } }) })
  return { status: r.status, body: await mcpAnswer(r) }
}
const told = (text: string) => JSON.parse(text.slice(text.indexOf('{'))) as D
const key = (id: string) => `${doc('tasks', id)!.projectId === 'p1' ? 'SH' : 'DR'}-${doc('tasks', id)!.key}`

test('one task_wait call hears the question, the end, a failure, a stop and a task nobody works on', async () => {
  process.env.FAKE_SLEEP = '300'; process.env.FAKE_MOVE = 'ask'
  const x = add('p1', 'Ждём', 'in'); await ok(home, 'task_start', { task: key(x) })
  assert.ok(doc('tasks', x)!.agentRun); const asked = told(await ok(home, 'task_wait', { task: key(x) })); delete process.env.FAKE_MOVE
  assert.deepEqual([asked.id, asked.state, asked.report.by], [key(x), 'waiting', 'dev']); assert.match(asked.happened, /агент ждёт ответа/); assert.ok(asked.report.text)
  // the answer puts the agent back to work, so the next wait is not told the old question
  await ok(home, 'task_comment', { task: key(x), text: 'Синий' })
  const on = told(await ok(home, 'task_wait', { task: key(x) })); assert.deepEqual([on.step, on.state], ['Приёмка', 'waiting']); assert.match(on.happened, /ждёт человека на его шаге/); assert.notEqual(on.report.text, 'Синий')
  await ok(home, 'task_move', { task: key(x), step: 'done' }); assert.equal(told(await ok(home, 'task_wait', { task: key(x) })).happened, 'закончена')
  delete process.env.FAKE_SLEEP
  const over = add('p1', 'Дошла до конца', 'ship'); app.store.patch('tasks', over, { stepId: 'end' }, 'import'); assert.equal(told(await ok(home, 'task_wait', { task: key(over) })).happened, 'закончена', 'the end by the id of its own step')
  const idle = add('p1', 'Не запущена', 'in'); assert.match(told(await ok(home, 'task_wait', { task: key(idle) })).happened, /никто не работает/)
  process.env.FAKE_FAIL = '1'; await ok(home, 'task_start', { task: key(idle) })
  const broke = told(await ok(home, 'task_wait', { task: key(idle) })); delete process.env.FAKE_FAIL
  assert.deepEqual([broke.happened, broke.state], ['упала с ошибкой', 'failed']); assert.ok(broke.error)
  // at work for longer than a call lasts; a stop and a deletion are heard too
  process.env.FAKE_SLEEP = '6000'; const long = add('p1', 'Долгая', 'in'); await ok(home, 'task_start', { task: key(long) })
  assert.match(await ok(home, 'task_wait', { task: key(long) }), /Ещё в работе/)
  const stopped = ok(home, 'task_wait', { task: key(long) }); await new Promise(r => setTimeout(r, 100)); await ok(home, 'task_stop', { task: key(long) }); assert.equal(told(await stopped).happened, 'остановлена')
  await ok(home, 'task_start', { task: key(long) }); const gone = ok(home, 'task_wait', { task: key(long) }); await new Promise(r => setTimeout(r, 100)); app.store.delete('tasks', long, 'test'); assert.match(await gone, /удалили/)
  delete process.env.FAKE_SLEEP
})

test('a client with MCP Tasks gets a handle at once; a restart loses nothing; nobody else reads it', async () => {
  const found = (await modern(home, 'server/discover')).body.result; assert.deepEqual([found.supportedVersions.includes('2026-07-28'), found.capabilities.extensions], [true, { 'io.modelcontextprotocol/tasks': {} }])
  const guest = await token(bob, 'Гость'); process.env.FAKE_SLEEP = '700'
  const x = add('p1', 'В фоне', 'in'); await ok(home, 'task_start', { task: key(x) })
  const h = (await modern(home, 'tools/call', { name: 'task_wait', arguments: { task: key(x) } })).body.result
  assert.deepEqual([h.resultType, h.status], ['task', 'working'])
  const get = async (t = home, taskId = h.taskId) => { const r = await modern(t, 'tasks/get', { taskId }); assert.ok(r.body.result, JSON.stringify(r)); return r.body.result as D }
  assert.equal((await get()).status, 'working')
  assert.equal((await modern(home, 'tasks/cancel', { taskId: h.taskId })).body.error, undefined); assert.ok(doc('tasks', x)!.agentRun, 'the waiting ends, not the task')
  await app.close(); app = make(); await app.listen(); assert.equal((await get()).status, 'working', 'owed again after the restart')
  await until(() => doc('tasks', x)!.stepId === 'review', 'it was worked'); delete process.env.FAKE_SLEEP
  const end = await get(); assert.equal(end.status, 'completed'); assert.match(told(end.result.content[0].text).happened, /ждёт человека/)
  // without Tasks the same address answers the same call in the ordinary way, and a wrong task is refused in words
  const plain = (await modern(home, 'tools/call', { name: 'task_wait', arguments: { task: key(x) } }, false)).body.result; assert.equal(told(plain.content[0].text).id, key(x))
  const wrong = (await modern(home, 'tools/call', { name: 'task_wait', arguments: { task: 'SH-9999' } })).body.result; assert.ok(wrong.isError); assert.match(wrong.content[0].text, /нет задачи/)
  // another organization's task reads like one that is gone; a revoked token reads nothing
  const far = add('p9', 'Секретная', 'in'); assert.doesNotMatch(JSON.stringify(await get(home, `${far}.${Date.now()}`)), /Секретная/)
  assert.equal((await get(guest.token)).status, 'completed'); await bob.req('DELETE', `/api/tokens/${guest.id}`); assert.equal((await modern(guest.token, 'tasks/get', { taskId: h.taskId })).status, 401)
  // revoked in the middle of an ordinary wait: no report
  const late = await token(bob, 'Отзовут'); process.env.FAKE_SLEEP = '500'; const y = add('p1', 'Отозванный', 'in'); await ok(home, 'task_start', { task: key(y) })
  const waits = call(late.token, 'task_wait', { task: key(y) }); await new Promise(r => setTimeout(r, 100)); await bob.req('DELETE', `/api/tokens/${late.id}`); const no = await waits; delete process.env.FAKE_SLEEP
  assert.ok(no.error); assert.match(no.text, /Доступа больше нет/)
})

test('US2-AS4: the token is shown once and kept as a hash; revoked, or with its person gone, it is refused', async () => {
  const t = await token(bob, 'Ноутбук')
  assert.match(t.token, /^sdlc_[\w-]{40,}$/); assert.equal((await rpc(t.token, 'tools/list')).status, 200)
  const row = app.store.db.prepare(`SELECT * FROM access_tokens WHERE id = ?`).get(t.id) as D; assert.ok(!JSON.stringify(row).includes(t.token.slice(5)))
  const mine = await bob.req('GET', '/api/tokens?org=o1'), all = await ann.req('GET', '/api/tokens?org=o1')
  assert.deepEqual(mine.body.map((x: D) => x.name), ['Ноутбук']); assert.deepEqual(all.body.map((x: D) => x.name).sort(), ['MetaFrame', 'Ноутбук'], 'an owner sees everyone\'s')
  assert.ok(!JSON.stringify(all.body).includes('sdlc_')); assert.ok(mine.body[0].usedAt)
  assert.equal((await bob.req('POST', '/api/tokens', { orgId: 'o1', name: 'ноутбук', scope: 'work' })).status, 409); assert.equal((await bob.req('POST', '/api/tokens', { orgId: 'o2', name: 'чужой', scope: 'work' })).status, 403)
  assert.equal((await bob.req('DELETE', `/api/tokens/${all.body.find((x: D) => x.name === 'MetaFrame').id}`)).status, 404, 'a member cannot revoke another\'s token')
  assert.equal((await bob.req('DELETE', `/api/tokens/${t.id}`)).status, 200); assert.equal((await rpc(t.token, 'tools/list')).status, 401)
  const again = await token(bob, 'Телефон')
  assert.equal((await ann.req('DELETE', `/api/orgs/o1/members/${bob.id}`)).status, 200); assert.equal((await rpc(again.token, 'tools/list')).status, 401)
  app.auth.invite('o1', 'bob@example.com', 'member'); await bob.req('POST', '/api/invites/accept', { orgId: 'o1' })
  assert.equal((await rpc(again.token, 'tools/list')).status, 401, 'coming back does not bring an old token to life')
})

test('US3-AS1: an organization made before has the whole list of methods after the server\'s start', async () => {
  app.store.patch('connectors', 'sdlc-o1', { methods: [{ name: 'subtask_create', about: 'старое', tokens: 30 }] }, 'server')
  await app.close(); app = make(); await app.listen()
  const c = doc('connectors', 'sdlc-o1')!, of = (m: string) => c.methods.find((x: D) => x.name === m)
  assert.equal(of('subtask_create'), undefined); assert.deepEqual(of('task_get').who, ['agent', 'pm', 'client']); assert.deepEqual(of('changes_since').who, ['client'])
  const { said } = await work('Список', [['tools/list'], ['methods', { names: ['task_move'] }], ['methods', { names: ['nope'] }], ['call', { method: 'agent_access', args: { agent: 'dev' } }], ['call', { method: 'task_get' }], ['call', { method: 'task_get', args: { taks: 'SH-1' } }]])
  assert.deepEqual(c.methods.filter((x: D) => x.who.includes('agent')).map((x: D) => x.name).sort(), ['skill_get', ...callable(said[0].text)].sort(), 'the page says what an agent is given')
  const names = c.methods.map((x: D) => x.name).sort()
  assert.deepEqual([Object.keys(SDLC_ABOUT).sort(), SDLC_GROUPS.flatMap(([, n]) => n).sort()], [names, names], 'the page has a line and a place for every method')
  assert.deepEqual(c.agent.map((x: D) => x.name), ['skill_get', 'methods', 'call'])
  assert.ok(c.agent.reduce((n: number, x: D) => n + x.tokens, 0) < 1000, 'what every turn of every run pays stays small')
  // `call` checks what it is given, and says in words what is wrong
  assert.match(said[1].text, /"about":.*Move a task/); assert.equal(said[2].error, true); assert.match(said[2].text, /Есть: .*task_create/)
  assert.ok(said[3].error, said[3].text); assert.match(said[3].text, /agent_access» у тебя нет/)
  assert.ok(said[4].error); assert.match(said[4].text, /Нужно: task_get\(task/); assert.ok(said[5].error); assert.match(said[5].text, /taks/)
})

// the person does not choose where; an agent that needs their computer moves its own task there
test('an agent is told the other machines and moves its own task there itself, not another\'s', async () => {
  app.store.put('runtimes', { id: 'mac', orgId: 'o1', name: 'Мак Мария', host: 'h', os: 'darwin', engines: [], root: '/Users/m/.sdlc-runtime', url: 'u', createdAt: 1 } as never, 'o1', 'test')
  app.store.put('runtimes', { id: 'mac2', orgId: 'o1', name: 'мак мария', host: 'h2', os: 'darwin', engines: [], root: '/Users/x/.sdlc-runtime', url: 'u', createdAt: 2 } as never, 'o1', 'test')
  const other = add('p1', 'Соседняя', 'in'), args = join(dir, 'places-args')
  process.env.FAKE_ARGS_FILE = args
  try {
    const { said } = await work('Посмотреть места', [['task_update', { task: `SH-${doc('tasks', other)!.key}`, runtime: 'Мак Мария' }], ['task_update', { task: `SH-${next('p1')}`, runtime: 'Нигде' }], ['task_update', { task: `SH-${next('p1')}`, runtime: 'Мак Мария' }]])
    assert.deepEqual(said.map(x => x.error), [true, true, true]); assert.match(said[0].text, /только свою задачу/); assert.match(said[1].text, /Есть: server, Мак Мария \(mac\)/)
    // two machines of one name: it never guesses which 
    assert.match(said[2].text, /несколько, назови id: mac, mac2/)
    assert.match(readFileSync(args, 'utf8'), /Ты работаешь на «Этот компьютер». Другие компьютеры: «Мак Мария» \(id mac, не на связи\)/)
    assert.equal(doc('tasks', other)!.runtime, undefined)
  } finally { delete process.env.FAKE_ARGS_FILE }
  Object.assign(process.env, { FAKE_TOOLS: JSON.stringify([['task_update', { task: `SH-${next('p1')}`, runtime: 'mac' }]]), FAKE_TOOLS_IF: 'Собрать контекст' })
  const id = add('p1', 'Собрать контекст', 'work', { hold: undefined })
  try {
    // its run stops and waits for that machine
    assert.equal((await until(() => doc('tasks', id)!.runtime === 'mac' && doc('tasks', id)!.agentRun?.wait, 'it waits for the machine')).reason, 'offline')
    assert.match(doc('tasks', id)!.log.map((l: D) => l.text).join('\n'), /работает на «Мак Мария»/)
  } finally { delete process.env.FAKE_TOOLS; delete process.env.FAKE_TOOLS_IF }
  app.store.patch('tasks', id, { runtime: 'server' }, 'test'); await until(() => !doc('tasks', id)!.agentRun, 'done here')
  app.store.delete('runtimes', 'mac'); app.store.delete('runtimes', 'mac2')
})

// the checker compares the worker's report with what the worker did
test('task_get with log shows the tool calls of a step and their outputs, the last 60, the rest by a word', async () => {
  const id = add('p1', 'С журналом', 'review'), key = `SH-${doc('tasks', id)!.key}`
  const turn = (n: number, input: D[], output: D[]) => ({ n, at: n, ms: 1, inTok: 0, cached: 0, outTok: 0, usd: 0, input, output })
  const many = Array.from({ length: 70 }, (_, i) => ({ kind: 'call', tool: 'Read', body: `file-${i}.ts` }))
  app.store.put('runs', { id: 'rlog', taskId: id, step: 'В работе', agent: 'dev', status: 'ok', startedAt: 1, turns: [
    turn(1, [{ kind: 'user', body: 'секретная просьба' }], [{ kind: 'call', tool: 'Bash', body: JSON.stringify({ command: `echo "${'y'.repeat(900)}"\nnpm run check # ${'z'.repeat(900)} end` }, null, 2) }]),
    turn(2, [{ kind: 'result', tool: 'Bash', ok: false, body: `${'x'.repeat(900)} 1 failed\nв тёмном углу ${'w'.repeat(900)} END` }], [{ kind: 'text', body: 'Всё зелёное' }, ...many])] }, 'o1')
  const { said } = await work('Сверка', [['task_get', { task: key, log: 'в работе' }], ['task_get', { task: key, log: 'В работе', text: 'failed' }], ['task_get', { task: key, log: 'Выкатка' }], ['task_get', { task: key }],
    ['task_get', { task: key, log: 'В работе', text: '" npm run check' }], ['task_get', { task: key, log: 'В работе', text: 'FAILED в темном' }], ['task_get', { task: key, log: 'В работе', text: 'END' }], ['task_get', { task: key, log: 'В работе', text: 'такого слова нет' }]])
  assert.equal(said[0].error, false, said[0].text)
  assert.match(said[0].text, /file-69\.ts/); assert.doesNotMatch(said[0].text, /file-9\.ts|npm test/); assert.match(said[0].text, /последние 60/)
  assert.match(said[1].text, /…x+ 1 failed/); assert.ok(said[1].text.length < 900); assert.doesNotMatch(said[1].text, /file-|зелёное|секретная/)
  assert.ok(said[2].error); assert.match(said[2].text, /Шаги с журналом: В работе/)
  assert.doesNotMatch(said[3].text, /file-69/, 'the task alone stays short')
  // the words are found in the middle of a long call and a long output, across a line break
  assert.match(said[4].text, /npm run check # z/); assert.match(said[5].text, /1 failed/)
  assert.match(said[6].text, /z end/); assert.match(said[6].text, /w END/)
  // nothing found is an empty answer, not an error
  assert.equal(said[7].error, false, said[7].text); assert.match(said[7].text, /"lines":\s*0\b/); assert.match(said[7].text, /"log":\s*\[\]/)
})
