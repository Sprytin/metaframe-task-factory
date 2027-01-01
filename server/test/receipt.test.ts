import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'
import { doingNow, receiptsOf } from '../../src/receipt-state.ts'
import { isPerson } from '../../src/people.ts'

// what a person sees under a message of theirs, read from the server's real records
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-receipt-')), argsFile = join(dir, 'args.ndjson')
const port = await freePort(), base = `http://127.0.0.1:${port}`
let app: ReturnType<typeof createApp>, cookie = ''
const req = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json() as any }
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
const until = async <T>(fn: () => T | undefined | false, ms = 8000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 10)) }
}
const task = (id: string) => app.store.get('tasks', id) as any
const runs = (id: string) => (app.store.all('runs') as any[]).filter(r => r.taskId === id).sort((a, b) => a.startedAt - b.startedAt)
/** The lines as the page would draw them now: message id → phases. */
const lines = (id: string) => Object.fromEntries([...receiptsOf(task(id).comments ?? [], { task: task(id), runs: runs(id), agents: ['dev', 'judge'], stepAgent: task(id).stepId === 'a' ? 'dev' : task(id).stepId === 'b' ? 'judge' : undefined, now: Date.now() + 10_000 })]
  .map(([k, v]) => [k, v.map(r => `${r.agent ?? '-'} ${r.phase}`).join(', ')]))
const say = (id: string, c: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id, changes: { comments: [...(task(id).comments ?? []), { by: 'Вы', at: Date.now(), ...c }] } }] })
const calls = () => existsSync(argsFile) ? readFileSync(argsFile, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []
const step = (id: string, title: string, agent: string) => ({ id, data: { kind: 'step', title, agent } })

before(async () => {
  process.env.FAKE_ARGS_FILE = argsFile; process.env.FAKE_SLEEP = '1200'   // longer than the runs' publishing rhythm
  app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 2, log: () => {} })
  await app.listen()
  await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  for (const name of ['dev', 'judge']) await put('agents', { id: name, orgId: 'o1', name, engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0 })
  await put('flows', { id: 'f', projectId: 'p1', name: 'Цикл', color: '#000', updatedAt: 0, nodes: [step('a', 'Работа', 'dev'), step('b', 'Ревью', 'judge'), { id: 'done', data: { kind: 'end', title: 'Завершено' } }],
    edges: [{ id: 'ab', source: 'a', target: 'b' }, { id: 'bd', source: 'b', target: 'done' }] })
})
after(async () => { for (const k of ['FAKE_ARGS_FILE', 'FAKE_SLEEP', 'FAKE_MOVE', 'FAKE_END']) delete process.env[k]; await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('an answer to a waiting agent: received, at work, then its answer under the same message', async () => {
  process.env.FAKE_MOVE = 'ask'
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f', key: 1, title: 'T', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => task('t1')?.state === 'waiting')
  const q = task('t1').comments[0]
  delete process.env.FAKE_MOVE
  // its answer is one message under the person's, no picture apart from it
  process.env.FAKE_TOOLS = JSON.stringify([['task_comment', { task: 'APP-1', text: 'картинка отдельно', files: ['pic'] }]]); process.env.FAKE_TOOLS_IF = 'Да, можно'; process.env.FAKE_TOOLS_FILE = join(dir, 'tools-t1.ndjson')
  await say('t1', { id: 'm1', replyTo: q.id, to: 'dev', text: 'Да, можно' })
  await until(() => /dev (got|works)/.test(lines('t1').m1 ?? ''))
  assert.deepEqual(runs('t1')[0].entries[1].took, ['m1'], 'the run names the message its prompt carried')
  await until(() => lines('t1').m1 === 'dev works')
  const answer = await until(() => task('t1').comments.find((c: any) => c.replyTo === 'm1'))
  assert.equal(answer.by, 'dev')
  for (const k of ['FAKE_TOOLS', 'FAKE_TOOLS_IF', 'FAKE_TOOLS_FILE']) delete process.env[k]
  assert.match(readFileSync(join(dir, 'tools-t1.ndjson'), 'utf8'), /"error":true.*одним сообщением/)
  assert.ok(!task('t1').comments.some((c: any) => c.text === 'картинка отдельно'))
  await until(() => task('t1').stepId !== 'a'); assert.equal(lines('t1').m1, undefined, 'answered: the line is gone')
  await until(() => task('t1').stepId === 'done')
  assert.equal(lines('t1').m1, undefined, 'another agent reading the whole thread later is no answer to it')
})

test('an answer whose run fails still lands under the message after «Повторить»; the next step reports on its own', async () => {
  process.env.FAKE_MOVE = 'ask'
  await put('tasks', { id: 't5', projectId: 'p1', flowId: 'f', key: 5, title: 'T', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => task('t5')?.state === 'waiting')
  delete process.env.FAKE_MOVE; process.env.FAKE_END = 'error_max_turns'
  await say('t5', { id: 'm6', text: 'Синий' })
  await until(() => lines('t5').m6 === 'dev failed')
  delete process.env.FAKE_END
  await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id: 't5', changes: { state: 'queued' }, unset: ['error'] }] })
  await until(() => task('t5').stepId === 'done')
  assert.deepEqual(task('t5').comments.map((c: any) => [isPerson(c.by) ? 'person' : c.by, c.replyTo]), [['dev', undefined], ['person', undefined], ['dev', 'm6'], ['judge', undefined]])
})

const f2 = () => put('flows', { id: 'f2', projectId: 'p1', name: 'Один', color: '#000', updatedAt: 0, nodes: [step('a', 'Работа', 'dev'), step('c', 'Проверка', 'dev'), { id: 'done', data: { kind: 'end', title: 'Завершено' } }],
  edges: [{ id: 'ac', source: 'a', target: 'c' }, { id: 'cd', source: 'c', target: 'done' }] })
test('a message written while the agent works: «soon», then it has it, in the same run; the next step does not hear it again', async () => {
  await f2()
  const n = calls().length
  await put('tasks', { id: 't2', projectId: 'p1', flowId: 'f2', key: 2, title: 'T', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => task('t2')?.state === 'running' && calls().length > n)
  await say('t2', { id: 'm2', text: 'И ещё поправь цвет' })
  assert.equal(lines('t2').m2, '- soon')
  await until(() => task('t2').stepId === 'done')
  const [a, c] = runs('t2'), [e] = a.entries
  assert.deepEqual([a.entries.length, e.took], [1, ['m2']], 'no second call of the step'); assert.ok(e.read.m2 > e.at)
  assert.equal(calls().length, n + 2); assert.doesNotMatch(calls()[n + 1].prompt, /поправь цвет/); assert.equal(c.entries[0].took, undefined)
})

test('a message that comes when the agent has said its last word: its session answers it before the task moves on', async () => {
  await f2()
  const n = calls().length, input = () => { const at = join(dir, 'live'); return existsSync(at) ? readdirSync(at).flatMap(d => readdirSync(join(at, d)).filter(f => /^in\.\d+$/.test(f)).map(f => readFileSync(join(at, d, f), 'utf8'))) : [] }
  process.env.FAKE_DEAF = '1'
  try {
    await put('tasks', { id: 't7', projectId: 'p1', flowId: 'f2', key: 7, title: 'T', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => calls().length > n && input().includes(''))
  } finally { delete process.env.FAKE_DEAF }
  await say('t7', { id: 'm7', text: 'И ещё поправь цвет' })
  await until(() => task('t7').stepId === 'done', 20_000)
  assert.match(calls()[n + 1].prompt, /\(человек\): И ещё поправь цвет/); assert.deepEqual(runs('t7')[0].entries[1].took, ['m7'], 'the same run, on its step')
  assert.equal(calls().length, n + 3); assert.equal(runs('t7')[0].entries[0].took, undefined)
})

test('one that came at work is «got» until the model says something after it; an engine that takes nothing at work says «later»', () => {
  const m = { id: 'm', at: 50, by: 'u', text: 'x' }, t = { stepId: 'a', state: 'running', agentRun: { status: 'running', runId: 'r' }, comments: [m] }
  const phase = (run: object) => receiptsOf([m], { task: t, runs: [{ id: 'r', agent: 'dev', stepId: 'a', status: 'running', ...run }] as any, agents: ['dev'], stepAgent: 'dev', now: 10_000 }).get('m')?.[0]
  const turn = (at: number) => ({ entry: 0, at, ms: 10, output: [{ kind: 'text' }] }), read = [{ at: 10, took: ['m'], read: { m: 60 } }]
  assert.deepEqual([phase({ entries: read, turns: [turn(20)] })?.phase, phase({ entries: read, turns: [turn(20), turn(65)] })?.phase], ['got', 'works'])
  assert.equal(phase({ entries: read, turns: [] })?.since, 60)
  assert.deepEqual(['claude-code', 'codex', 'antigravity'].map(engine => phase({ engine, entries: [{ at: 10 }], turns: [] })?.phase), ['soon', 'soon', 'later'])
})

test('a called agent: its failure stands under the message with the reason, and asking again works', async () => {
  await put('tasks', { id: 't3', projectId: 'p1', flowId: 'f', key: 3, title: 'T', stepId: 'done', state: 'queued', priority: 'normal', createdAt: 1 })
  process.env.FAKE_END = 'error_max_turns'   // it fails with a session, so the next try goes on in the same run record
  await say('t3', { id: 'm3', text: '@judge почему так?' })
  await until(() => lines('t3').m3 === 'judge failed')
  delete process.env.FAKE_END
  assert.equal((await req('POST', '/api/tasks/t3/ask', { comment: 'm3', agent: 'judge' })).status, 200)
  await until(() => /judge (got|works)/.test(lines('t3').m3 ?? ''))
  await until(() => task('t3').comments.some((c: any) => c.replyTo === 'm3' && c.by === 'judge') && !task('t3').agentRun)
  assert.equal(lines('t3').m3, undefined)
  await say('t3', { id: 'm4', text: 'Спасибо' })
  assert.equal(lines('t3').m4, '- nobody', 'nobody is named and no run comes')
  assert.equal((await req('POST', '/api/tasks/t3/ask', { comment: 'm4', agent: 'ghost' })).status, 409)
  assert.equal((await req('POST', '/api/tasks/t3/ask', { comment: 'nope', agent: 'dev' })).status, 409)
})

test('two messages in a row to an agent that waits its turn: one run, one answer with its picture under the last of them', async () => {
  const png = Buffer.alloc(33); png.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(2, 16); png.writeUInt32BE(2, 20)
  await put('tasks', { id: 't6', projectId: 'p1', flowId: 'f', key: 6, title: 'T', stepId: 'done', state: 'queued', priority: 'normal', createdAt: 1 })
  const n = calls().length
  await say('t6', { id: 'q0', text: '@judge посмотри' }); await until(() => calls().length === n + 1)   // judge is at work: the two below wait
  process.env.FAKE_FILES = JSON.stringify({ 'karta.png': png.toString('latin1') })
  process.env.FAKE_SAY = JSON.stringify({ 'и по гайдам': 'Карточка готова.\n[[файл: $SDLC_RUN_DIR/karta.png]]' })
  process.env.FAKE_TOOLS = JSON.stringify([['task_comment', { task: 'APP-6', text: 'картинка отдельно', files: ['pic'] }]]); process.env.FAKE_TOOLS_IF = 'и по гайдам'; process.env.FAKE_TOOLS_FILE = join(dir, 'tools.ndjson')
  try {
    await say('t6', { id: 'q1', text: '@dev нарисуй карточку' }); await say('t6', { id: 'q2', text: '@dev и по гайдам' }); await say('t6', { id: 'q3', text: '@judge а ты проверь' })
    await until(() => !task('t6').agentRun && !task('t6').calls && task('t6').comments.some((c: any) => c.replyTo === 'q3'))
  } finally { for (const k of ['FAKE_FILES', 'FAKE_SAY', 'FAKE_TOOLS', 'FAKE_TOOLS_IF', 'FAKE_TOOLS_FILE']) delete process.env[k] }
  const said = task('t6').comments.filter((c: any) => c.by === 'dev')
  assert.deepEqual(said.map((c: any) => [c.replyTo, c.text, c.files?.length]), [['q2', 'Карточка готова.', 1]])
  assert.equal(runs('t6').filter(r => r.agent === 'dev').flatMap(r => r.entries).length, 1, 'the second message starts no run of its own')
  const prompt = calls().find(c => /и по гайдам/.test(c.prompt)).prompt
  assert.match(prompt, /Тебя спросили:\n[^\n]*нарисуй карточку\n\n[^\n]*и по гайдам$/); assert.match(prompt, /одним-двумя короткими предложениями/); assert.match(prompt, /\[\[файл: /)
  assert.match(readFileSync(join(dir, 'tools.ndjson'), 'utf8'), /"error":true.*одним сообщением/)
  assert.deepEqual([lines('t6').q1, lines('t6').q2], [undefined, undefined], 'both are answered')
})

test('no sign-in, a spent limit: the waiting run says which and about which subscription', async () => {
  delete process.env.SDLC_SERVER_LOGIN
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', kind: 'plan', provider: 'anthropic', createdAt: 0 })
  await put('pools', { id: 'pool', orgId: 'o1', name: 'Основной', members: ['s1'], slots: 1, strategy: 'most-left', createdAt: 0 })
  await put('agents', { id: 'dev', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool', createdAt: 0 })
  await put('tasks', { id: 't4', projectId: 'p1', flowId: 'f', key: 4, title: 'T', stepId: 'done', state: 'queued', priority: 'normal', createdAt: 1 })
  await say('t4', { id: 'm5', text: '@dev ты тут?' })
  const w = await until(() => task('t4').agentRun?.wait)
  assert.deepEqual([w.reason, w.subId, w.agent], ['login', 's1', 'dev']); assert.equal(lines('t4').m5, 'dev wait')
  process.env.SDLC_SERVER_LOGIN = '1'
  const soon = Date.now() + 3600_000
  app.store.put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', kind: 'plan', provider: 'anthropic', limit5h: 0, reset5hAt: soon, createdAt: 0 }, 'o1', 'server')
  const l = await until(() => task('t4').agentRun?.wait?.reason === 'limit' && task('t4').agentRun.wait)
  assert.deepEqual([l.subId, l.until], ['s1', soon])
  app.store.put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', kind: 'plan', provider: 'anthropic', limit5h: 90, reset5hAt: soon, createdAt: 0 }, 'o1', 'server')
  await until(() => task('t4').comments.some((c: any) => c.replyTo === 'm5'))
})

test('what the run does now is its last tool call', () => {
  const turn = (output: unknown[], live?: boolean) => ({ turns: [{ output, live }] }) as any
  assert.equal(doingNow(turn([{ kind: 'call', tool: 'Edit', body: '' }])), 'правит файлы')
  assert.equal(doingNow(turn([{ kind: 'text', body: 'x' }, { kind: 'call', tool: 'Bash', body: '' }])), 'выполняет команду')
  assert.equal(doingNow(turn([], true)), 'думает'); assert.equal(doingNow({ turns: [] }), 'думает')
})

test('two tabs and an agent write from old copies of the thread: every message stays, one sent twice stands once and calls its agent once', async () => {
  const at = (id: string, by: string, more = {}) => ({ id, at: Date.now(), by, text: id, ...more })
  const patch = (comments: unknown[]) => req('POST', '/api/ops', { client: 'c2', ops: [{ table: 'tasks', op: 'patch', id: 't9', changes: { comments } }] })
  await put('tasks', { id: 't9', projectId: 'p1', flowId: 'f', key: 9, title: 'T9', stepId: 'done', state: 'done', priority: 'normal', createdAt: 1, comments: [at('root', 'dev')] })
  const old = task('t9')
  app.store.patch('tasks', 't9', { comments: [...old.comments, at('agent', 'dev')] }, 'agent')
  await patch([...old.comments, at('tab1', 'Вы')]); await patch([at('tab2', 'Вы', { to: 'dev' })]); await patch([at('tab2', 'Вы', { to: 'dev' })])
  await put('tasks', { ...old, description: 'старая вкладка' })
  assert.deepEqual(task('t9').comments.map((c: any) => c.id).slice(0, 4), ['root', 'agent', 'tab1', 'tab2'])
  await until(() => task('t9').comments.some((c: any) => c.replyTo === 'tab2') && !task('t9').agentRun)
  await patch([at('tab2', 'Вы', { to: 'dev' })]); await new Promise(r => setTimeout(r, 200))
  assert.equal(runs('t9').length, 1); assert.equal(task('t9').comments.filter((c: any) => c.id === 'tab2').length, 1)
})
