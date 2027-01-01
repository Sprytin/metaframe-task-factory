import { forecast, estimated } from '../eta.ts'
import { clocked, replayed } from '../spent.ts'
import { passed, stepLabel, workOf } from '../../src/stepTime.ts'
import { test as each, before, after } from 'node:test'
// two files, run side by side: in one this file set the pace of all the checks. sessions-b.test.ts runs the tests after `secondHalf`
const inB = (globalThis as { sessionsB?: boolean }).sessionsB === true
let secondHalf = false
const test = ((name: string, fn: () => Promise<void> | void) => { if (secondHalf === inB) each(name, fn) }) as typeof each
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { addAccept, addClassify, addLook, dropPicks, addMine, fixFlows, pinChecks, releaseApart, unlinkSteps } from '../flow-fixes.ts'
import { acceptance, accepts, asksStep, boardOrder, byButton, isLook, loose, orderedSteps, workStep } from '../../src/steps.ts'
import { fixCosts, fixStopped, fixCodexPrices, fixLevels, markExcused, wholeManager } from '../cost-fixes.ts'
import { ownShare } from '../engines.ts'
import { freePort } from './port.ts'
import { isFailure, outcome, sessionsOf } from '../../src/sessions.ts'
import { receiptsOf } from '../../src/receipt-state.ts'
import { COLD, takePick, unsaid } from '../../src/cycle.ts'
import { levelOf, levelsOf } from '../../src/models.ts'
import { isJudge, ledBy } from '../../src/people.ts'

process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-sessions-'))
const argsFile = join(dir, 'args.ndjson')
process.env.FAKE_ARGS_FILE = argsFile
const port = await freePort()
const base = `http://127.0.0.1:${port}`
let app: ReturnType<typeof createApp>
let cookie = '', me = ''
const req = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json() as any }
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
const until = async <T>(fn: () => T | undefined, ms = 8000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 50)) }
}
const node = (id: string, kind: string, title: string, extra: { agent?: string; disabled?: boolean; shotWith?: string; fresh?: boolean; pinned?: boolean; prompt?: string; subtitle?: string } = {}): { id: string; data: { kind: string; title: string; agent?: string; shotWith?: string; fresh?: boolean; pinned?: boolean; prompt?: string; subtitle?: string } } => ({ id, data: { kind, title, ...extra } })
const edges = (...pairs: Array<[string, string]>) => pairs.map(([source, target]) => ({ id: `${source}-${target}`, source, target }))

before(async () => {
  app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
  await app.listen()
  const up = await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })
  assert.equal(up.status, 200); me = up.body.user.id
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0 })
  await put('agents', { id: 'a6', orgId: 'o1', name: 'judge', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0 })
  await put('agents', { id: 'a2', orgId: 'o1', name: 'other', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0 })
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

/** Every engine call since line `from` of the fake's log. */
const callsFrom = (from = 0) => existsSync(argsFile) ? readFileSync(argsFile, 'utf8').trim().split('\n').slice(from).map(l => JSON.parse(l)) : []
const near = (a: number, b: number, what?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what ?? 'cost'}: ${a}, expected ${b}`)
const turnsUsd = (r: any) => r.turns.reduce((m: number, x: any) => m + x.usd, 0)
const runsOf = (taskId: string) => (app.store.all('runs') as any[]).filter(r => r.taskId === taskId).sort((a, b) => a.startedAt - b.startedAt)

test('old cycles: merged steps each get the agent that worked them, the link goes; agents lose «Новая на шаг»', () => {
  const ns = [node('t', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'dev' }), node('b', 'step', 'B', { shotWith: 'a', agent: 'other' }), node('h', 'human', 'H'), node('c', 'step', 'C', { shotWith: 'b' }),
    node('d', 'step', 'D', { shotWith: 'a', agent: 'last' }), node('e', 'step', 'E', { shotWith: 'gone', agent: 'other' })]
  const es = edges(['t', 'a'], ['a', 'b'], ['b', 'h'], ['h', 'c'], ['c', 'd'], ['d', 'e'])
  const out = unlinkSteps(ns, es)
  assert.deepEqual(out.filter(n => n.data.kind === 'step').map(n => [n.id, n.data.agent]), [['a', 'dev'], ['b', 'dev'], ['c', 'dev'], ['d', 'last'], ['e', 'other']], 'd has no arrow from a and e\'s source is gone: those links never worked')
  assert.ok(out.every(n => !('shotWith' in n.data))); assert.equal(unlinkSteps(out, es), out)
  const ring = [node('x', 'step', 'X', { shotWith: 'y', agent: 'dev' }), node('y', 'step', 'Y', { shotWith: 'x', agent: 'dev' })]
  assert.deepEqual(unlinkSteps(ring, edges(['x', 'y'], ['y', 'x'])).map(n => n.data), [{ kind: 'step', title: 'X', agent: 'dev' }, { kind: 'step', title: 'Y', agent: 'dev' }])
  app.store.put('flows', { id: 'old', projectId: 'p1', name: 'Старый', nodes: ns, edges: es }, 'o1', 'server')
  app.store.put('agents', { id: 'old-a', orgId: 'o1', name: 'old', lifetime: 'shot' }, 'o1', 'server')
  assert.ok(fixFlows(app.store) >= 2); assert.equal(fixFlows(app.store), 0, 'once')
  assert.equal((app.store.get('flows', 'old') as any).nodes[2].data.agent, 'dev'); assert.equal((app.store.get('agents', 'old-a') as any).lifetime, 'task')
})

test('one agent on several steps, A A B A: one session for A, which hears what B did in between', async () => {
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), node('plan', 'step', 'План', { agent: 'dev', prompt: 'план' }), node('work', 'step', 'Работа', { agent: 'dev', prompt: 'сделать' }),
      node('look', 'step', 'Ревью', { agent: 'judge' }), node('check', 'step', 'Проверка', { agent: 'dev' }), node('done', 'end', 'Завершено')],
    edges: edges(['in', 'plan'], ['plan', 'work'], ['work', 'look'], ['look', 'check'], ['check', 'done']) })
  await put('tasks', { id: 'x1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Починить', stepId: 'plan', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => (app.store.get('tasks', 'x1') as any)?.stepId === 'done' || undefined)
  const calls = callsFrom()
  assert.equal(calls.length, 4)
  const sid = calls[0].sid
  assert.deepEqual(calls.map(c => c.resume), [null, sid, null, sid], 'dev, dev, judge on its own, dev again in the same session')
  assert.match(calls[0].prompt, /Задача APP-1: Починить/)
  assert.match(calls[1].prompt, /перешла на шаг «Работа»/); assert.match(calls[1].prompt, /Сессия та же/); assert.match(calls[1].prompt, /сделать/)
  assert.doesNotMatch(calls[1].prompt, /Починить|Новое в обсуждении/, 'the continued session is told neither the task nor its own reply again')
  assert.match(calls[3].prompt, /Новое в обсуждении задачи:\njudge: Сделано$/, 'what came in between')
  assert.equal(calls[3].system, calls[0].system, 'a resumed session is given the system prompt it started with (the CLI keeps that one)')
  // the thin layer: the task is in the first message, one cycle block, no task_get round trip
  assert.match(calls[0].system, /## Цикл/); assert.match(calls[0].system, /последний ответ попадёт в обсуждение/); assert.match(calls[0].system, /одно-два коротких предложения простым русским/); assert.match(calls[0].system, /одной пачкой/)
  assert.doesNotMatch(calls[0].system + calls[0].prompt + calls[1].prompt, /task_get|task_comment|Рабочая папка/)
  const runs = runsOf('x1')
  assert.deepEqual(runs.map(r => [r.agent, r.stepId]), [['dev', 'plan'], ['dev', 'work'], ['judge', 'look'], ['dev', 'check']])
  assert.equal(new Set(runs.filter(r => r.agent === 'dev').map(r => r.sessionId)).size, 1); assert.equal(runs[3].config.lifetime, 'Одна на задачу')
  assert.match(runs[3].entries[0].why, /сессия задачи продолжена/)
  assert.deepEqual(runs.map(r => r.resumes ?? null), [null, sid, null, sid], 'a run says from its start which session it continues: the audit shows them as one record')
  // the engine reports the session's running total; each step costs its own share, the judge's session is a count apart
  for (const r of runs) { near(r.usd, 0.0123, r.stepId); near(turnsUsd(r), 0.0123, `${r.stepId} turns`) }
  const x1 = app.store.get('tasks', 'x1') as any
  near(x1.costUsd, 4 * 0.0123, 'task'); assert.equal(x1.log.filter((l: any) => / закончил за .*, \$0\.01$/.test(l.text)).length, 4)
  assert.deepEqual(runs[1].turns[0].input.map((b: any) => b.kind), ['user'], 'the resumed step logs no new system block: the model did not get one')
  const said = ((app.store.get('tasks', 'x1') as any).comments ?? []).map((c: any) => `${c.by}: ${c.text}`)
  assert.deepEqual(said, ['dev: Сделано', 'dev: Сделано', 'judge: Сделано', 'dev: Сделано'], 'each step\'s final reply is its one thread comment')
})

test('a task brought back by hand goes on in the agent\'s session too', async () => {
  await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id: 'x1', changes: { stepId: 'check' } }] })
  await until(() => callsFrom().length >= 5 && (app.store.get('tasks', 'x1') as any)?.stepId === 'done' || undefined)
  const calls = callsFrom()
  assert.equal(calls[4].resume, calls[0].sid)
})

test('«Новая сессия», A, A (fresh), A: steps 1 and 3 share a session, step 2 has its own', async () => {
  await put('flows', { id: 'ff', projectId: 'p1', name: 'Чистый', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), node('c1', 'step', 'Раз', { agent: 'dev' }), node('c2', 'step', 'Два', { agent: 'dev', fresh: true }), node('c3', 'step', 'Три', { agent: 'dev' }), node('done', 'end', 'Завершено')],
    edges: edges(['in', 'c1'], ['c1', 'c2'], ['c2', 'c3'], ['c3', 'done']) })
  const from = callsFrom().length
  await put('tasks', { id: 'xf', projectId: 'p1', flowId: 'ff', key: 70, title: 'Свежий взгляд', stepId: 'c1', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => (app.store.get('tasks', 'xf') as any)?.stepId === 'done' || undefined)
  const [a, b, c] = callsFrom(from)
  assert.equal(a.resume, null); assert.equal(b.resume, null); assert.equal(c.resume, a.sid); assert.notEqual(b.sid, a.sid)
  assert.match(b.prompt, /Задача APP-70: Свежий взгляд/); assert.match(b.prompt, /Обсуждение задачи:\ndev: Сделано/, 'the fresh session is given the task and the thread')
  assert.match(c.prompt, /Новое в обсуждении задачи:\ndev: Сделано$/, 'the shared session hears what the fresh one did')
  const runs = runsOf('xf')
  assert.deepEqual(runs.map(r => !!r.fresh), [false, true, false]); assert.equal(runs[1].config.lifetime, 'Новая сессия'); assert.match(runs[1].entries[0].why, /новая сессия$/)
  // every time the task comes back to that step it starts anew
  await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id: 'xf', changes: { stepId: 'c2' } }] })
  await until(() => callsFrom(from).length >= 5 && (app.store.get('tasks', 'xf') as any)?.stepId === 'done' || undefined)
  const again = callsFrom(from).slice(3)
  assert.equal(again[0].resume, null); assert.equal(again[1].resume, a.sid)
})

test('«Новая сессия»: a question asked there is answered in that same session', async () => {
  process.env.FAKE_MOVE = 'c2'
  const from = callsFrom().length
  try {
    await put('tasks', { id: 'xq', projectId: 'p1', flowId: 'ff', key: 71, title: 'Вопрос', stepId: 'c2', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => (app.store.get('tasks', 'xq') as any)?.state === 'waiting' || undefined)
  } finally { delete process.env.FAKE_MOVE }
  const t = app.store.get('tasks', 'xq') as any
  await put('tasks', { ...t, comments: [...t.comments, { id: 'fq', by: me, at: Date.now(), text: 'Да' }] })
  await until(() => (app.store.get('tasks', 'xq') as any).stepId === 'done' || undefined)
  const [ask, go, last] = callsFrom(from)
  assert.equal(go.resume, ask.sid); assert.equal(last.resume, null, 'the next step has no shared session yet: it starts one')
})

test('an answer to a question asked under another skill brings the step\'s present one (planning joined the work)', async () => {
  const flow = (skill: string, title: string) => put('flows', { id: 'fs', projectId: 'p1', name: 'Слитая', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), { id: 's1', data: { kind: 'step', title, agent: 'dev', skill } }, node('end', 'end', 'Завершено')], edges: edges(['in', 's1'], ['s1', 'end']) })
  for (const n of ['old-plan', 'new-work']) await put('skills', { id: n, orgId: 'o1', name: n, description: n, body: `TEXT OF ${n}`, createdAt: 0 })
  await flow('old-plan', 'План')
  process.env.FAKE_MOVE = 's1'
  const from = callsFrom().length
  try {
    await put('tasks', { id: 'xs', projectId: 'p1', flowId: 'fs', key: 72, title: 'Вопрос', stepId: 's1', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => (app.store.get('tasks', 'xs') as any)?.state === 'waiting' || undefined)
  } finally { delete process.env.FAKE_MOVE }
  await flow('new-work', 'Работа')
  const t = app.store.get('tasks', 'xs') as any
  await put('tasks', { ...t, comments: [...t.comments, { id: 'fs1', by: me, at: Date.now(), text: 'Да' }] })
  await until(() => (app.store.get('tasks', 'xs') as any).stepId === 'end' || undefined)
  const [ask, go] = callsFrom(from)
  assert.equal(go.resume, ask.sid); assert.match(go.prompt, /Продолжай шаг «Работа»\.\n\n## Скилл шага: new-work\n\nTEXT OF new-work/)
})

test('one agent through a person\'s step: after the decision it goes on in the same session', async () => {
  await put('flows', { id: 'fh', projectId: 'p1', name: 'Заказ', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), node('ha', 'step', 'Разбор', { agent: 'dev' }), node('hh', 'human', 'Выбор'), node('hb', 'step', 'Проверка', { agent: 'dev' }), node('done', 'end', 'Завершено')],
    edges: edges(['in', 'ha'], ['ha', 'hh'], ['hh', 'hb'], ['hb', 'done']) })
  const n = callsFrom().length
  await put('tasks', { id: 'xh', projectId: 'p1', flowId: 'fh', key: 77, title: 'Заказать', stepId: 'ha', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => ((t: any) => t?.stepId === 'hh' && t.state === 'waiting' || undefined)(app.store.get('tasks', 'xh')))
  await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id: 'xh', changes: { stepId: 'hb', state: 'queued' } }] })
  await until(() => (app.store.get('tasks', 'xh') as any)?.stepId === 'done' || undefined)
  const calls = callsFrom(n)
  assert.equal(calls.length, 2); assert.equal(calls[1].resume, calls[0].sid)
})

test('static agent: a later step resumes its session and is told this step and where it goes next', async () => {
  await put('agents', { id: 'a3', orgId: 'o1', name: 'keeper', engine: 'claude-code', model: 'claude-haiku-5-5', lifetime: 'static', createdAt: 0 })
  await put('flows', { id: 'f2', projectId: 'p1', name: 'Долгий', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), node('s1', 'step', 'Первый', { agent: 'keeper' }), node('s2', 'step', 'Второй', { agent: 'keeper' }), node('end', 'end', 'Завершено')],
    edges: edges(['in', 's1'], ['s1', 's2'], ['s2', 'end']) })
  const from = existsSync(argsFile) ? readFileSync(argsFile, 'utf8').trim().split('\n').length : 0
  await put('tasks', { id: 'x2', projectId: 'p1', flowId: 'f2', key: 2, title: 'Долго', stepId: 's1', state: 'queued', priority: 'normal', createdAt: 2 })
  await until(() => (app.store.get('tasks', 'x2') as any)?.stepId === 'end' || undefined)
  const [first, second] = readFileSync(argsFile, 'utf8').trim().split('\n').slice(from).map(l => JSON.parse(l))
  assert.equal(second.resume, first.sid, 'the static agent continues its session')
  assert.equal(second.system, first.system)
  assert.match(first.prompt, /Шаг «Первый»/); assert.doesNotMatch(first.system, /Первый»\./, 'the system prompt names no step: it stays the same, and cached, across steps')
  assert.match(second.prompt, /перешла на шаг «Второй».*уйдёт на «Завершено»/s, 'the resumed static session learns this step and its next one')
  assert.match(second.prompt, /\[\[шаг: <id шага>\]\].*\[\[жду ответа\]\]/s)
})

test('a call: a person names an agent in the thread, on any state; it answers under that message and the task stays put', async () => {
  // x1 is done (the tests above): «@other» there wakes other, which answers under the message; the task stays done
  const before = readFileSync(argsFile, 'utf8').trim().split('\n').length
  const t = app.store.get('tasks', 'x1') as any
  assert.equal(t.stepId, 'done')
  await put('tasks', { ...t, comments: [...t.comments, { id: 'q1', by: me, at: Date.now(), text: '@other что думаешь?' }] })
  const answered = await until(() => ((app.store.get('tasks', 'x1') as any).comments as any[]).find(c => c.replyTo === 'q1'))
  assert.equal(answered.by, 'other'); assert.equal(answered.text, 'Сделано')
  await until(() => (app.store.get('tasks', 'x1') as any).agentRun === undefined || undefined)
  const after = app.store.get('tasks', 'x1') as any
  assert.equal(after.stepId, 'done'); assert.equal(after.state, t.state, 'the task goes back to its state')
  const calls = readFileSync(argsFile, 'utf8').trim().split('\n').slice(before).map(l => JSON.parse(l))
  assert.equal(calls.length, 1)
  assert.match(calls[0].prompt, /Тебя позвали в обсуждении задачи APP-1/); assert.doesNotMatch(calls[0].system, /## Цикл/, 'a call is no step')
  assert.match(calls[0].prompt, /Тебя спросили:\nA \(человек\): @other что думаешь\?/)
  assert.ok(after.log.some((l: any) => /other позван в обсуждение/.test(l.text)) && after.log.some((l: any) => /other ответил в обсуждении/.test(l.text)))
  const run = (app.store.all('runs') as any[]).find(r => r.taskId === 'x1' && r.call)
  assert.equal(run.agent, 'other'); assert.equal(run.stepId, 'done')
  // replying under other's message calls it again (the reply names it by `to`), and it continues its own session
  await put('tasks', { ...after, comments: [...after.comments, { id: 'q2', by: me, at: Date.now(), to: 'other', replyTo: answered.id, text: 'а подробнее?' }] })
  await until(() => ((app.store.get('tasks', 'x1') as any).comments as any[]).find(c => c.replyTo === 'q2'))
  const again = readFileSync(argsFile, 'utf8').trim().split('\n').slice(before).map(l => JSON.parse(l))
  assert.equal(again.length, 2); assert.equal(again[1].resume, calls[0].sid, 'the called agent continues its session on the task')
  // a name that is no one's is no address: the one who led the task answers
  await until(() => (app.store.get('tasks', 'x1') as any).agentRun === undefined || undefined)
  const quiet = app.store.get('tasks', 'x1') as any
  await put('tasks', { ...quiet, comments: [...quiet.comments, { id: 'q3', by: me, at: Date.now(), text: '@nobody привет, пишите на a@b.c' }] })
  assert.equal((await until(() => ((app.store.get('tasks', 'x1') as any).comments as any[]).find(c => c.replyTo === 'q3'))).by, 'dev')
  // asked in a thread: the agent reads the thread and answers in it
  await until(() => (app.store.get('tasks', 'x1') as any).agentRun === undefined || undefined)
  const side = app.store.get('tasks', 'x1') as any, sideFrom = readFileSync(argsFile, 'utf8').trim().split('\n').length
  await put('tasks', { ...side, comments: [...side.comments, { id: 'q4', by: me, at: Date.now(), to: 'other', thread: 'q1', text: 'в треде: а тесты?' }] })
  const inThread = await until(() => ((app.store.get('tasks', 'x1') as any).comments as any[]).find(c => c.replyTo === 'q4'))
  assert.equal(inThread.by, 'other'); assert.equal(inThread.thread, 'q1', 'the answer stays in the thread')
  const asked = JSON.parse(readFileSync(argsFile, 'utf8').trim().split('\n')[sideFrom])
  assert.match(asked.prompt, /Спросили в треде, ответ уйдёт в него же. Тред:\nA \(человек\): @other что думаешь\?[\s\S]*Тебя спросили:\nA \(человек\): в треде: а тесты\?/)
})

test('a call while the step agent waits for an answer: the called agent answers, the waiting one still waits for its answer', async () => {
  process.env.FAKE_MOVE = 'check'   // dev asks and waits on «Проверка»; a route in the called agent's answer is ignored
  try {
    await put('tasks', { id: 'x3', projectId: 'p1', flowId: 'f1', key: 3, title: 'Спросить', stepId: 'check', state: 'queued', priority: 'normal', createdAt: 3 })
    await until(() => (app.store.get('tasks', 'x3') as any)?.state === 'waiting' || undefined)
    const t = app.store.get('tasks', 'x3') as any
    await put('tasks', { ...t, comments: [...t.comments, { id: 'm1', by: me, at: Date.now(), text: '@other глянь тоже' }] })
    await until(() => ((app.store.get('tasks', 'x3') as any).comments as any[]).find(c => c.replyTo === 'm1' && c.by === 'other'))
    await until(() => (app.store.get('tasks', 'x3') as any).agentRun === undefined || undefined)
    const w = app.store.get('tasks', 'x3') as any
    assert.equal(w.state, 'waiting'); assert.equal(w.stepId, 'check'); assert.equal(w.assignee, me)
  } finally { delete process.env.FAKE_MOVE }
  // the answer without a name goes to dev, which resumes the session it asked in and moves on; answered in the thread
  // of its question, it answers there too
  const w = app.store.get('tasks', 'x3') as any, q = (w.comments as any[]).findLast(c => c.by === 'dev')
  await put('tasks', { ...w, comments: [...w.comments, { id: 'm2', by: me, at: Date.now(), thread: q.id, text: 'Да, так' }] })
  await until(() => (app.store.get('tasks', 'x3') as any).stepId === 'done' || undefined)
  assert.equal(((app.store.get('tasks', 'x3') as any).comments as any[]).find(c => c.replyTo === 'm2')?.thread, q.id, 'the answer stays in the thread')
  const runs = (app.store.all('runs') as any[]).filter(r => r.taskId === 'x3')
  assert.equal(runs.filter(r => !r.call).length, 1, 'dev answered in the run that asked'); assert.match(runs.find(r => !r.call).entries.at(-1).why, /ответили: сессия продолжена/)
  const dev = runs.find(r => !r.call)
  near(dev.usd, 2 * 0.0123, 'a run of two calls'); near(turnsUsd(dev), 2 * 0.0123); near(dev.total.usd, 2 * 0.0123)
  near((app.store.get('tasks', 'x3') as any).costUsd, 3 * 0.0123, 'task with a call')
})

test('Codex that could not start says why, without the CLI\'s own notes before it', async () => {
  await put('agents', { id: 'out', orgId: 'o1', name: 'out', engine: 'codex', model: 'gpt-6.3-astra', createdAt: 0 })
  await put('flows', { id: 'out', projectId: 'p1', name: 'Out', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'out' }), node('done', 'end', 'Done')], edges: edges(['in', 'a'], ['a', 'done']) })
  await put('tasks', { id: 'out', projectId: 'p1', flowId: 'out', key: 128, title: 'Out', description: 'LOGGED_OUT', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  const t = await until(() => { const x = app.store.get('tasks', 'out') as any; return x?.state === 'failed' ? x : undefined })
  assert.equal(t.error, 'Not logged in. Run `codex login` or set CODEX_API_KEY.')
})

test('Claude following Codex preserves the full price of both runs on the card', async () => {
  await put('agents', { id: 'astra', orgId: 'o1', name: 'astra', engine: 'codex', model: 'gpt-6.3-astra', createdAt: 0 })
  await put('flows', { id: 'mixed', projectId: 'p1', name: 'Mixed', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'astra' }), node('b', 'step', 'B', { agent: 'dev' }), node('done', 'end', 'Done')],
    edges: edges(['in', 'a'], ['a', 'b'], ['b', 'done']) })
  await put('tasks', { id: 'mixed', projectId: 'p1', flowId: 'mixed', key: 127, title: 'Mixed', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => (app.store.get('tasks', 'mixed') as any)?.stepId === 'done' || undefined)
  const runs = runsOf('mixed'), task = app.store.get('tasks', 'mixed') as any
  assert.equal(runs.length, 2)
  near(task.costUsd, 0.00696 + 0.0123)
  near(task.costUsd, turnsUsd(runs[0]) + turnsUsd(runs[1]))
})

test('Codex: a resumed session\'s usage is its running total too; cost and tokens are counted once', async () => {
  process.env.FAKE_CODEX_CALLS = join(dir, 'codex-calls'); process.env.FAKE_CODEX_ARGS = join(dir, 'codex-args')
  try {
    await put('agents', { id: 'cx', orgId: 'o1', name: 'coder', engine: 'codex', model: 'gpt-5.5', createdAt: 0 })
    await put('flows', { id: 'fcx', projectId: 'p1', name: 'Codex', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'coder' }), node('b', 'step', 'B', { agent: 'coder' }), node('c', 'step', 'C', { agent: 'coder' })], edges: edges(['in', 'a'], ['a', 'b'], ['b', 'c']) })
    await put('tasks', { id: 'xcx', projectId: 'p1', flowId: 'fcx', key: 90, title: 'Codex', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => (app.store.get('tasks', 'xcx') as any)?.stepId === 'done' || undefined)
  } finally { delete process.env.FAKE_CODEX_CALLS; delete process.env.FAKE_CODEX_ARGS }
  // the product's MCP server: calls that write are not cancelled, and the run's token is not on the command line
  const { args, token } = JSON.parse(readFileSync(join(dir, 'codex-args'), 'utf8')) as { args: string[]; token: string }
  assert.ok(args.includes('mcp_servers.sdlc.default_tools_approval_mode="approve"') && args.includes('mcp_servers.sdlc.env_http_headers.Authorization="SDLC_MCP_TOKEN_SDLC_0"'))
  assert.match(token, /^Bearer ./); assert.ok(!args.join(' ').includes(token.slice(7)))
  assert.ok(args.includes('sandbox_workspace_write.network_access=true'), '«Авто»: its own ports and Chromium')
  // no nested agent out of the audit: the hook refuses a command that starts one and lets the rest by
  const pre = args.find(a => a.startsWith('hooks.PreToolUse='))!, hook = JSON.parse(pre.slice(pre.indexOf('command=') + 8, pre.lastIndexOf('}]}]')))
  const asks = (command: string) => execFileSync('sh', ['-c', hook], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' })
  for (const c of ['command claude -p hi', 'cd ~/.x && X=1 claude -p hi > r.txt', 'bash -lc "codex exec go"', '/usr/bin/claude --version', 'nohup claude -p x &'])
    assert.equal(JSON.parse(asks(c)).hookSpecificOutput.permissionDecision, 'deny', c)
  for (const c of ['grep "codex exec" README.md', 'grep -n "claude" src/a.ts', 'ls ~/.claude', 'npm run check', 'echo claude-code']) assert.equal(asks(c), '', c)
  const runs = runsOf('xcx'), t = app.store.get('tasks', 'xcx') as any
  assert.equal(runs.length, 3); assert.equal(new Set(runs.map(r => r.sessionId)).size, 1)
  assert.ok(runs[0].usd > 0); near(runs[1].usd, runs[0].usd); near(runs[2].usd, runs[0].usd); near(t.costUsd, 3 * runs[0].usd)
  for (const run of runs) {
    assert.equal(run.turns[0].inTok, 1000)
    assert.equal(run.turns[0].cached, 400)
    assert.equal(run.turns[0].outTok, 50)
    near(run.usd, 0.0047)
  }
  assert.equal(t.tokens, 3 * 1050); assert.deepEqual(runs[2].total, { input: 3000, cached: 1200, output: 150 })
})

test('the level chosen for the agent reaches the engine, every one of them, and the run says the one it worked at', async () => {
  const was = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME, SDLC_PASS_ENV: process.env.SDLC_PASS_ENV }
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: join(dir, 'level-claude'), CODEX_HOME: join(dir, 'level-codex'), SDLC_PASS_ENV: 'FAKE_,CLAUDE_CONFIG_DIR,CODEX_HOME', FAKE_LEVEL: 'asked' })
  try {
    let key = 600
    const work = async (engine: string, model: string, thinking?: string) => {
      const id = `lv${++key}`
      await put('agents', { id, orgId: 'o1', name: id, engine, model, thinking, createdAt: 0 })
      await put('flows', { id: `f${id}`, projectId: 'p1', name: id, color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: id }), node('done', 'end', 'Готово')], edges: edges(['in', 'a'], ['a', 'done']) })
      await put('tasks', { id, projectId: 'p1', flowId: `f${id}`, key, title: 'Уровень', stepId: 'a', state: 'queued', priority: 'normal', createdAt: key })
      await until(() => (app.store.get('tasks', id) as any)?.stepId === 'done' || undefined)
      const { thinking: said, command } = runsOf(id)[0].config
      return [said, /--effort (\w+)/.exec(command)?.[1]]
    }
    for (const [level, name] of [['low', 'Мало'], ['medium', 'Средне'], ['high', 'Много'], ['max', 'Макс']]) {
      assert.deepEqual(await work('claude-code', 'claude-opus-5-5', level), [name, level])
      assert.equal((await work('codex', 'gpt-6.3-astra', level))[0], name)
    }
    assert.deepEqual(await work('claude-code', 'claude-sonnet-5-5'), ['Средне', 'medium'], 'none chosen: said all the same, not left to the CLI')
    assert.equal((await work('codex', 'gpt-6.3-astra', 'off'))[0], 'Средне', 'a level there is no more')
    // the level changed between a question and its answer: one run, and each call keeps the one it worked at
    process.env.FAKE_SAY = JSON.stringify({ 'Спроси уровень': 'Запятую?\n\n[[жду ответа]]' })
    await put('agents', { id: 'lvq', orgId: 'o1', name: 'lvq', engine: 'claude-code', model: 'claude-opus-5-5', thinking: 'high', createdAt: 0 })
    await put('flows', { id: 'flvq', projectId: 'p1', name: 'lvq', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'lvq' }), node('done', 'end', 'Готово')], edges: edges(['in', 'a'], ['a', 'done']) })
    await put('tasks', { id: 'lvq', projectId: 'p1', flowId: 'flvq', key: 690, title: 'Спроси уровень', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 690 })
    await until(() => (app.store.get('tasks', 'lvq') as any)?.state === 'waiting' || undefined)
    delete process.env.FAKE_SAY; app.store.patch('agents', 'lvq', { thinking: 'low' }, 'server')
    const asked = app.store.get('tasks', 'lvq') as any
    await put('tasks', { ...asked, comments: [...asked.comments, { id: 'lva', by: me, at: Date.now(), text: 'Да' }] })
    await until(() => (app.store.get('tasks', 'lvq') as any).stepId === 'done' || undefined)
    const [one, ...more] = runsOf('lvq')
    assert.equal(more.length, 0); assert.deepEqual(one.entries.map((e: any) => e.thinking), ['Много', 'Мало']); assert.equal(sessionsOf([one])[0].config.thinking, 'Много → Мало')
    // an engine that takes no notice of the level again does not go unseen: the run says what it did
    process.env.FAKE_LEVEL = 'medium'
    assert.deepEqual(await work('claude-code', 'claude-opus-5-5', 'high'), ['Средне', 'high'])
  } finally { delete process.env.FAKE_LEVEL; delete process.env.FAKE_SAY; for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v }
})

test('levels: only what the model takes; a level it has not becomes the nearest', () => {
  assert.deepEqual(levelsOf('claude-fable-5-2'), ['low', 'medium', 'high', 'max']); assert.deepEqual(levelsOf('claude-haiku-4-5-20251001'), [])
  assert.equal(levelOf('claude-opus-4-5-20251101', 'max'), 'high'); assert.equal(levelOf('gpt-5.5', 'max'), 'high'); assert.equal(levelOf('gpt-5.6-luna', 'max'), 'max')
  assert.equal(levelOf('claude-haiku-4-5-20251001', 'high'), undefined)
})

test('agents from before the level reached Claude stay at the one they worked at, once', () => {
  const agent = (id: string, engine: string, thinking: string) => app.store.put('agents', { id, orgId: 'o1', name: id, engine, model: 'm', thinking }, 'o1', 'server')
  agent('was-high', 'claude-code', 'high'); agent('was-low', 'claude-code', 'low'); agent('cx-high', 'codex', 'high'); agent('cx-max', 'codex', 'max')
  app.store.put('runs', { id: 'r-high', orgId: 'o1', taskId: 'gone', agent: 'was-high', engine: 'claude-code', status: 'ok', config: { model: 'm', thinking: 'Много' } }, 'o1', 'server')
  app.store.db.exec(`DELETE FROM meta WHERE k = 'levels-real'`)
  const said = fixLevels(app.store), level = (id: string) => (app.store.get('agents', id) as any).thinking
  assert.ok(said.includes('was-high high → medium') && said.includes('cx-max max → high'))
  assert.deepEqual(['was-high', 'was-low', 'cx-high', 'cx-max'].map(level), ['medium', 'medium', 'high', 'high'])
  assert.deepEqual((app.store.get('runs', 'r-high') as any).config, { model: 'm', thinking: 'Средне' })
  app.store.patch('agents', 'was-high', { thinking: 'high' }, 'server')
  assert.deepEqual(fixLevels(app.store), [], 'once'); assert.equal(level('was-high'), 'high')
})

test('the template\'s limits leave the project manager once; a person\'s own stay', () => {
  const pm = (id: string, c: object) => app.store.put('agents', { id, orgId: id, name: 'pm', ...c } as never, id, 't'), limits = (id: string) => { const a = app.store.get('agents', id) as any; return [a.maxTurns, a.budgetUsd, a.timeoutMin] }
  pm('pm-old', { maxTurns: 40, budgetUsd: 2, timeoutMin: 15 }); pm('pm-own', { maxTurns: 40, budgetUsd: 9, timeoutMin: 15 })
  app.store.db.exec(`DELETE FROM meta WHERE k = 'whole-manager'`)
  assert.equal(wholeManager(app.store), 1); assert.deepEqual([limits('pm-old'), limits('pm-own')], [[undefined, undefined, undefined], [40, 9, 15]])
  app.store.patch('agents', 'pm-old', { maxTurns: 40, budgetUsd: 2, timeoutMin: 15 }, 't'); assert.equal(wholeManager(app.store), 0, 'once'); assert.deepEqual(limits('pm-old'), [40, 2, 15])
  for (const id of ['pm-old', 'pm-own']) app.store.delete('agents', id, 't')
})

test('a session\'s running total: the difference, a lower total is a new count', () => {
  near(ownShare({ usd: 0.5 }).usd, 0.5); near(ownShare({ usd: 0.5 }, { usd: 0.3 }).usd, 0.2)
  near(ownShare({ usd: 0.2 }, { usd: 0.3 }).usd, 0.2); near(ownShare({ usd: 0.3 }, { usd: 0.3 }).usd, 0)
  assert.deepEqual(ownShare({ input: 900, cached: 800, output: 9 }, { input: 1000, cached: 400, output: 5 }), { input: 900, cached: 800, output: 9 }, 'one part lower: the whole count is new')
})

test('a call cut short leaves the session\'s total standing for the next one', async () => {
  await put('flows', { id: 'fk', projectId: 'p1', name: 'Обрыв', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'dev' }), node('h', 'human', 'H'), node('b', 'step', 'B', { agent: 'dev' })], edges: edges(['in', 'a'], ['a', 'h'], ['h', 'b']) })
  const task = () => app.store.get('tasks', 'xk') as any
  await put('tasks', { id: 'xk', projectId: 'p1', flowId: 'fk', key: 91, title: 'Обрыв', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => task()?.stepId === 'h' && !task().agentRun || undefined)
  process.env.FAKE_FAIL = '1'
  try {
    await put('tasks', { ...task(), stepId: 'b', state: 'queued' })
    await until(() => task().state === 'failed' || undefined)
  } finally { delete process.env.FAKE_FAIL }
  near(task().costUsd, 0.0123, 'the failed call reported nothing')
  assert.equal((await req('POST', '/api/tasks/xk/start')).status, 200)
  await until(() => task().stepId === 'done' || undefined)
  assert.equal(new Set(runsOf('xk').filter(r => r.status === 'ok').map(r => r.sessionId)).size, 1)
  near(task().costUsd, 2 * 0.0123)
})

test('old records: runs that stored the running total get their own cost back, once; what does not add up stays', () => {
  const turn = (entry: number, usd: number) => ({ n: 1, at: 0, ms: 0, inTok: 1, cached: 0, outTok: 1, usd, input: [], output: [], entry })
  const run = (id: string, taskId: string, sessionId: string, usd: number, ats: number[], turns: unknown[], more = {}) =>
    app.store.put('runs', { id, orgId: 'o1', taskId, agent: 'dev', stepId: 'a', step: 'A', engine: 'claude-code', sessionId, status: 'ok', usd, startedAt: ats[0], endedAt: ats.at(-1)! + 5, entries: ats.map(at => ({ at, why: '' })), turns, ...more } as any, 'o1', 'server')
  // a real task: four calls in three runs of one session, totals 0.1179, 0.3793, 0.8326, 1.8095
  app.store.put('tasks', { id: 'old5', projectId: 'p1', flowId: 'f1', key: 95, title: 'T', stepId: 'done', state: 'done', costUsd: 3.1893,
    log: [{ at: 15, by: 'dev', text: 'dev закончил за 1 мин, $0.12' }, { at: 25, by: 'dev', text: 'dev закончил за 1 мин, $0.38' }, { at: 35, by: 'dev', text: 'dev закончил за 1 мин, $0.83' }, { at: 45, by: 'dev', text: 'dev закончил за 9 мин, $1.81' }] } as any, 'o1', 'server')
  run('o5a', 'old5', 's5', 0.4972, [10, 20], [turn(0, 0.0776), turn(0, 0.0403), turn(1, 0.1793), turn(1, 0.2)])
  run('o5b', 'old5', 's5', 0.8326, [30], [turn(0, 0.8326)]); run('o5c', 'old5', 's5', 1.8095, [40], [turn(0, 1), turn(0, 0.8095)])
  run('o5d', 'old5', 'other', 0.05, [50], [turn(0, 0.05)])
  app.store.put('tasks', { id: 'old6', projectId: 'p1', flowId: 'f1', key: 96, title: 'T', stepId: 'done', state: 'done', costUsd: 0.9 } as any, 'o1', 'server')
  run('o6a', 'old6', 's6', 0.3, [10], [turn(0, 0.3)]); run('o6b', 'old6', 's6', 0.6, [20], [turn(0, 0.1)])
  assert.equal(fixCosts(app.store), 3)
  const get = (id: string) => app.store.get('runs', id) as any, t = app.store.get('tasks', 'old5') as any
  near(get('o5a').usd, 0.3793); near(get('o5b').usd, 0.4533); near(get('o5c').usd, 0.9769); near(get('o5d').usd, 0.05)
  near(turnsUsd(get('o5a')), 0.3793); near(turnsUsd(get('o5c')), 0.9769); near(get('o5c').total.usd, 1.8095); near(t.costUsd, 1.8595)
  assert.deepEqual(t.log.map((l: any) => l.text.split('$')[1]), ['0.12', '0.26', '0.45', '0.98'])
  near(get('o6b').usd, 0.6); near((app.store.get('tasks', 'old6') as any).costUsd, 0.9)
  assert.equal(fixCosts(app.store), 0, 'once'); near((app.store.get('tasks', 'old5') as any).costUsd, 1.8595)
})

test('limits: a task carries its runs\' own share of the subscription\'s week, not the account\'s movement', async () => {
  const login = join(dir, 'login5x'); mkdirSync(login)
  writeFileSync(join(login, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'x', rateLimitTier: 'default_claude_max_5x' } }))
  app.store.put('subscriptions', { id: 'S5', orgId: 'o1', name: 'Max', provider: 'anthropic', kind: 'plan', configDir: login, models: [], limit5h: 50, limitWeek: 50, createdAt: 0 } as any, 'o1', 'server')
  await put('agents', { id: 'a5x', orgId: 'o1', name: 'planned', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'S5', createdAt: 0 })
  await put('flows', { id: 'f5x', projectId: 'p1', name: 'Week', nodes: [node('t', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'planned' }), node('b', 'step', 'B', { agent: 'planned' }), node('end', 'end', 'E')], edges: edges(['t', 'a'], ['a', 'b'], ['b', 'end']), createdAt: 0 })
  await put('tasks', { id: 'w1', projectId: 'p1', flowId: 'f5x', key: 51, title: 'W', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => (app.store.get('tasks', 'w1') as any)?.stepId === 'end' || undefined)
  const t = app.store.get('tasks', 'w1') as any, runs = runsOf('w1')
  assert.equal(runs.length, 2); assert.ok(t.costUsd > 0)
  for (const r of runs) { near(r.weekPct, r.usd / 10); assert.ok(Math.abs(r.limitPct - r.usd / 0.87) < 1e-5) }
  near(t.weekPct, t.costUsd / 10); assert.ok(Math.abs(t.limitPct - t.costUsd / 0.87) < 1e-5)
})

/** The price of a segment of a run, its entry. */
const segments = (r: any): number[] => r.entries.map((_: unknown, i: number) => +r.turns.filter((x: any) => x.entry === i).reduce((m: number, x: any) => m + x.usd, 0).toFixed(4))
const addsUp = (id: string, usd: number) => {
  const t = app.store.get('tasks', id) as any, runs = runsOf(id), sum = (f: (r: any) => number) => runs.reduce((m, r) => m + f(r), 0)
  for (const r of runs) assert.ok(Math.abs(turnsUsd(r) - r.usd) < 1e-4, `${r.stepId}: turns ${turnsUsd(r)}, run ${r.usd}`)
  near(sum(r => r.usd), usd, 'runs'); near(t.costUsd, usd, 'task'); near(sum(r => r.weekPct), usd / 10, 'week of the runs'); near(t.weekPct, usd / 10, 'week')
}

test('stopped twice, started twice: every segment has its own price, the task\'s grows at work, all sums agree; a killed one costs its tokens', async () => {
  const task = () => app.store.get('tasks', 'w2') as any, at = (usd: number) => until(() => Math.abs((task()?.costUsd ?? 0) - usd) < 1e-6 && task().state === 'running' || undefined)
  const stop = async () => { assert.equal((await req('POST', '/api/tasks/w2/stop')).status, 200); await until(() => runsOf('w2')[0].status === 'stopped' || undefined) }
  const start = async () => assert.equal((await req('POST', '/api/tasks/w2/start')).status, 200)
  Object.assign(process.env, { FAKE_COST: '1', FAKE_SLEEP: '20000' })
  try {
    await put('tasks', { id: 'w2', projectId: 'p1', flowId: 'f5x', key: 52, title: 'W2', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await at(0.0050105); near(turnsUsd(runsOf('w2')[0]), 0.0050105, 'the card and the audit, while it works')
    await stop(); addsUp('w2', 0.006)
    await start(); await at(0.0110105); await stop(); addsUp('w2', 0.012)
    process.env.FAKE_SLEEP = '50'
    await start(); await until(() => task().stepId === 'end' || undefined)
    const [a, b] = runsOf('w2')
    assert.deepEqual([segments(a), segments(b)], [[0.006, 0.006, 0.0123], [0.0123]]); near(b.total.usd, 0.0366); addsUp('w2', 0.0366)
    assert.deepEqual(task().log.filter((l: any) => /закончил/.test(l.text)).map((l: any) => l.text.split('$')[1]), ['0.01', '0.01'])

    // killed outright: no total is left and the session's next one does not have it
    process.env.FAKE_SLEEP = '20000'
    await put('tasks', { ...task(), stepId: 'b', state: 'queued' }); await at(0.0416105)
    process.kill(-(await until(() => task().agentRun?.pid)), 'SIGKILL')
    await until(() => task().state === 'failed' || undefined); addsUp('w2', 0.0416105)
    process.env.FAKE_SLEEP = '50'
    await start(); await until(() => task().stepId === 'end' || undefined)
    addsUp('w2', 0.0539105); near(runsOf('w2').at(-1).total.usd, 0.0489); assert.equal(new Set(runsOf('w2').map(r => r.sessionId)).size, 1)
  } finally { delete process.env.FAKE_COST; delete process.env.FAKE_SLEEP }
})

test('«Отправить сейчас»: a message the run has not read ends it, and its session goes on at once with the message', async () => {
  const task = () => app.store.get('tasks', 'w9') as any
  Object.assign(process.env, { FAKE_COST: '1', FAKE_SLEEP: '20000' })
  try {
    assert.equal((await req('POST', '/api/tasks/nope/now')).status, 404)
    await put('tasks', { id: 'w9', projectId: 'p1', flowId: 'f5x', key: 59, title: 'W9', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1, comments: [] })
    await until(() => task()?.costUsd > 0 && task().state === 'running' || undefined)
    await put('tasks', { ...task(), comments: [{ id: 'sn1', by: me, at: Date.now(), text: 'и мобильную тоже' }] })
    const later = () => receiptsOf(task().comments, { task: task(), runs: runsOf('w9'), agents: ['planned'], now: Date.now() + 10_000 }).get('sn1')
    assert.deepEqual(later(), [{ phase: 'soon' }])
    process.env.FAKE_SLEEP = '50'
    assert.equal((await req('POST', '/api/tasks/w9/now')).status, 200)
    await until(() => task().stepId === 'end' || undefined)
    const onA = runsOf('w9').filter(r => r.stepId === 'a')
    assert.equal(onA.length, 1, 'the same run goes on'); assert.deepEqual(onA[0].entries[1]?.took, ['sn1'])
    assert.match(onA[0].entries[1].why, /^Новое сообщение в обсуждении: сессия продолжена/)
    assert.equal((await req('POST', '/api/tasks/w9/now')).status, 409, 'nobody at work')

    // «Стоп» right after it wins: nothing starts again
    process.env.FAKE_SLEEP = '20000'
    await put('tasks', { id: 'w10', projectId: 'p1', flowId: 'f5x', key: 60, title: 'W10', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    const w10 = () => app.store.get('tasks', 'w10') as any
    await until(() => w10()?.costUsd > 0 && w10().state === 'running' || undefined)
    assert.equal((await req('POST', '/api/tasks/w10/now')).status, 200)
    assert.equal((await req('POST', '/api/tasks/w10/stop')).status, 200)
    await until(() => runsOf('w10')[0].status === 'stopped' || undefined); await new Promise(r => setTimeout(r, 500))
    assert.equal(w10().state, 'stopped'); assert.equal(w10().agentRun, undefined); assert.equal(runsOf('w10').length, 1); assert.equal(runsOf('w10')[0].entries.length, 1)
  } finally { delete process.env.FAKE_COST; delete process.env.FAKE_SLEEP }
})

test('old records: a stopped call gets the price the next one took, from the transcript, once; a run cut short is priced and closed', () => {
  const at = (s: number) => Date.UTC(2026, 11, 13, 8, 0, s), turn = (entry: number, usd: number) => ({ n: 1, at: 0, ms: 0, inTok: 1000, cached: 900, outTok: 10, usd, input: [], output: [], entry })
  const run = (id: string, stepId: string, usd: number | undefined, ats: number[], turns: unknown[], more = {}) => app.store.put('runs', { id, orgId: 'o1', taskId: 'w3', agent: 'planned', stepId, step: stepId, engine: 'claude-code',
    subscriptionId: 'S5', config: { model: 'claude-haiku-5-5' }, sessionId: 's-w3', status: 'ok', usd, startedAt: at(ats[0]), endedAt: at(ats.at(-1)! + 5), entries: ats.map(s => ({ at: at(s), why: '' })), turns, ...more } as any, 'o1', 'server')
  // the plan stopped once, the work stopped and started again as a run of its own, the last one still «Идёт»
  run('w3a', 'a', 1.36, [10, 20], [turn(0, 0.69), turn(1, 1.36)], { weekPct: 0.136, limitPct: 1.5632 }); run('w3b', 'b', 0, [30], [turn(0, 1.2)], { status: 'stopped' })
  run('w3c', 'b', 3.9, [40], [turn(0, 2), turn(0, 1.9)], { weekPct: 0.39, limitPct: 4.4828 }); run('w3d', 'b', undefined, [50], [turn(0, 0.3)], { status: 'running', sessionId: undefined, resumes: 's-w3', endedAt: undefined })
  app.store.put('tasks', { id: 'w3', projectId: 'p1', flowId: 'f5x', key: 53, title: 'W3', stepId: 'end', state: 'done', costUsd: 5.26, weekPct: 0.526, limitPct: 6.046,
    log: [{ at: at(25), by: 'planned', text: 'planned закончил за 1 мин, $1.36' }, { at: at(45), by: 'planned', text: 'planned закончил за 4 мин, $3.90' }] } as any, 'o1', 'server')
  mkdirSync(join(dir, 'login5x', 'projects', 'old'), { recursive: true })
  writeFileSync(join(dir, 'login5x', 'projects', 'old', 's-w3.jsonl'), [[12, 0.9], [22, 1.36], [33, 4.42], [44, 5.26], [52, 5.5]].map(([s, usd]) => `${JSON.stringify({ type: 'assistant', timestamp: new Date(at(s)).toISOString() })}\n${JSON.stringify({ type: 'cost-state', totalCostUSD: usd })}\n`).join(''))
  assert.equal(fixStopped(app.store), 3, 'the plan\'s own sum was right')
  assert.deepEqual(runsOf('w3').map(segments), [[0.9, 0.46], [3.06], [0.84], [0.24]]); addsUp('w3', 5.5)
  assert.deepEqual((app.store.get('tasks', 'w3') as any).log.map((l: any) => l.text.split('$')[1]), ['0.46', '0.84'])
  near((app.store.get('runs', 'w3d') as any).total.usd, 5.5)
  app.store.patch('runs', 'w3d', { status: 'stopped' }, 'server'); assert.equal(fixStopped(app.store), 0, 'once')
})

test('old records: Codex turns at the Fast price get the Standard one, once; at work, only the latest call', () => {
  const turn = (entry: number, usd: number, inTok = 1000) => ({ n: 1, at: 0, ms: 0, inTok, cached: inTok && 400, outTok: inTok && 50, usd, input: [], output: [], entry })
  const run = (id: string, at: number, turns: any[], more = {}) => app.store.put('runs', { id, orgId: 'o1', taskId: 'w4', agent: 'astra', stepId: 'a', step: 'A', engine: 'codex', config: { model: 'gpt-6.3-astra' }, status: 'ok',
    usd: turns.reduce((m, t) => m + t.usd, 0), entries: [{ at, why: '' }, { at: at + 50, why: '' }], turns, ...more } as any, 'o1', 'server')
  // before 23:27 a turn had no tokens: its price stays
  run('w4a', 100, [turn(0, 0.1, 0), turn(1, 0.01392)]); run('w4b', 200, [turn(0, 0.01392), turn(1, 0.01392)], { status: 'running' }); run('w4c', 300, [turn(0, 0.00696)])
  app.store.put('tasks', { id: 'w4', projectId: 'p1', flowId: 'f5x', key: 54, title: 'W4', stepId: 'end', state: 'done', costUsd: 0.14872, log: [{ at: 120, by: 'astra', text: 'astra закончил за 1 мин, $0.10' }, { at: 160, by: 'astra', text: 'astra закончил за 1 мин, $0.01' }] } as any, 'o1', 'server')
  const sums = (usd: number) => { for (const r of runsOf('w4')) near(turnsUsd(r), r.usd); near(runsOf('w4').reduce((m, r) => m + r.usd, 0), usd); near((app.store.get('tasks', 'w4') as any).costUsd, usd) }
  sums(0.14872)
  assert.equal(fixCodexPrices(app.store, new Set(['w4b'])), 2); sums(0.1348)
  assert.deepEqual(runsOf('w4').map(segments), [[0.1, 0.007], [0.0139, 0.007], [0.007, 0]])
  assert.equal(fixCodexPrices(app.store), 1, 'the rest when it has ended'); sums(0.12784)
  assert.equal(fixCodexPrices(app.store), 0, 'once')
})

test('a loop: a step that keeps sending the task back stops at the limit and asks the person; the answer goes on', async () => {
  await put('flows', { id: 'f9', orgId: 'o1', projectId: 'p1', name: 'Loop', nodes: [node('t', 'trigger', 'In'), node('a', 'step', 'Делать', { agent: 'dev' }), node('b', 'step', 'Выпуск', { agent: 'other' })], edges: edges(['t', 'a'], ['a', 'b']), createdAt: 0 })
  process.env.FAKE_MOVES = JSON.stringify({ 'Ты other.': 'a' })   // the releaser always sends the task back
  try {
    await put('tasks', { id: 'x9', projectId: 'p1', flowId: 'f9', key: 9, title: 'Круг', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 9 })
    await until(() => (app.store.get('tasks', 'x9') as any)?.state === 'waiting' || undefined, 20000)
  } finally { delete process.env.FAKE_MOVES }
  const t = app.store.get('tasks', 'x9') as any
  assert.equal(t.stepId, 'b'); assert.equal(t.assignee, me)
  assert.match(t.log.at(-1).text, /ходит по кругу: other в 4-й раз подряд возвращает её на шаг «Делать»/)
  const runs = (app.store.all('runs') as any[]).filter(r => r.taskId === 'x9')
  assert.equal(runs.filter(r => r.status === 'returned').length, 3); assert.equal(runs.length, 8)
  // the person's answer goes to the releaser in its own session; this time it lets the task through
  await put('tasks', { ...t, comments: [...t.comments, { id: 'l1', by: me, at: Date.now(), text: 'Выпускай как есть' }] })
  await until(() => (app.store.get('tasks', 'x9') as any).stepId === 'done' || undefined)
})

test('task session: one agent session carries a task across its steps, a reviewer step between; each step skill comes once', async () => {
  // lead works В1, В3, В4 in one session; other reviews В2 in its own, fresh one
  const skill = (id: string, name: string, about: string, body: string) => put('skills', { id, orgId: 'o1', name, description: about, body: `---\nname: ${name}\ndescription: ${about}\n---\n\n${body}\n`, createdAt: 0 })
  await skill('k1', 'plan-it', 'Plans the work', 'PLAN BODY'); await skill('k2', 'build-it', 'Builds it', 'BUILD BODY'); await skill('k3', 'extra', 'On demand', 'EXTRA BODY')
  await put('agents', { id: 'a4', orgId: 'o1', name: 'lead', engine: 'claude-code', model: 'claude-haiku-5-5', lifetime: 'task', skills: ['plan-it', 'build-it', 'extra'], maxTurns: 30, budgetUsd: 2, timeoutMin: 20, createdAt: 0 })
  await put('flows', { id: 'f3', projectId: 'p1', name: 'Задачная', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), { id: 'v1', data: { kind: 'step', title: 'В1', agent: 'lead', skill: 'plan-it' } }, node('v2', 'step', 'В2', { agent: 'other' }),
      { id: 'v3', data: { kind: 'step', title: 'В3', agent: 'lead', skill: 'plan-it' } }, { id: 'v4', data: { kind: 'step', title: 'В4', agent: 'lead', skill: 'build-it' } }, node('end', 'end', 'Завершено')],
    edges: edges(['in', 'v1'], ['v1', 'v2'], ['v2', 'v3'], ['v3', 'v4'], ['v4', 'end']) })
  const from = existsSync(argsFile) ? readFileSync(argsFile, 'utf8').trim().split('\n').length : 0
  process.env.FAKE_TOOLS = JSON.stringify([['skill_get', { name: 'extra' }]])
  try {
    await put('tasks', { id: 'x5', projectId: 'p1', flowId: 'f3', key: 5, title: 'Вести', stepId: 'v1', state: 'queued', priority: 'normal', createdAt: 5 })
    await until(() => (app.store.get('tasks', 'x5') as any)?.stepId === 'end' || undefined)
  } finally { delete process.env.FAKE_TOOLS }
  const [c1, c2, c3, c4] = readFileSync(argsFile, 'utf8').trim().split('\n').slice(from).map(l => JSON.parse(l))
  assert.equal(c1.resume, null); assert.equal(c2.resume, null, 'the reviewer starts fresh')
  assert.equal(c3.resume, c1.sid, 'В3 continues the task session past the reviewer'); assert.equal(c4.resume, c1.sid)
  assert.equal(c3.system, c1.system); assert.equal(c4.system, c1.system)
  // the agent's skills are Claude Code's own, laid for each run of the session in the same folder
  assert.deepEqual([c1.skills, c3.skills, c4.skills].map(x => x.sort()), Array(3).fill(['build-it', 'extra', 'plan-it'])); assert.doesNotMatch(c1.system, /BODY|В1»\.|plan-it/)
  assert.match(c1.prompt, /Задача APP-5: Вести/); assert.match(c1.prompt, /## Скилл шага: plan-it\n\nPLAN BODY/); assert.doesNotMatch(c1.prompt, /name: plan-it/)
  assert.match(c1.prompt, /Лимиты этого запуска: 30 ходов, \$2, 20 мин\./)
  assert.match(c3.prompt, /^Задача APP-5 перешла на шаг «В3»\. Сессия та же/); assert.doesNotMatch(c3.prompt, /Вести|PLAN BODY/)
  assert.match(c3.prompt, /Скилл шага: plan-it \(его текст уже был в этой сессии\)/)
  assert.match(c3.prompt, /Новое в обсуждении задачи:\nother: tools:/, 'the reviewer\'s reply reaches the continued session')
  assert.doesNotMatch(c3.prompt, /lead: tools:/, 'its own replies it has already')
  assert.match(c4.prompt, /## Скилл шага: build-it\n\nBUILD BODY/)
  const runs = (app.store.all('runs') as any[]).filter(r => r.taskId === 'x5').sort((a, b) => a.startedAt - b.startedAt)
  assert.deepEqual(runs.map(r => [r.agent, r.stepId]), [['lead', 'v1'], ['other', 'v2'], ['lead', 'v3'], ['lead', 'v4']], 'a run doc per step: status, cost and the loop guard stay per step')
  assert.equal(new Set(runs.filter(r => r.agent === 'lead').map(r => r.sessionId)).size, 1)
  assert.match(runs[2].entries[0].why, /сессия задачи продолжена/); assert.equal(runs[2].config.lifetime, 'Одна на задачу')
  assert.deepEqual(runs[2].turns[0].input.map((b: any) => b.kind), ['user'], 'no new system block: the session keeps its own')
  // skill_get: the agent loads a skill by name, without its frontmatter
  const said = ((app.store.get('tasks', 'x5') as any).comments as any[]).map(c => c.text)
  assert.deepEqual(JSON.parse(said[0].slice(6)), [{ error: false, text: 'EXTRA BODY' }])
})

test('a session that was summed up gets the step\'s skill whole again', async () => {
  const from = callsFrom().length
  process.env.FAKE_COMPACT = '1'
  try {
    await put('tasks', { id: 'x6', projectId: 'p1', flowId: 'f3', key: 6, title: 'Сжали', stepId: 'v1', state: 'queued', priority: 'normal', createdAt: 5 })
    await until(() => (app.store.get('tasks', 'x6') as any)?.stepId === 'end' || undefined)
  } finally { delete process.env.FAKE_COMPACT }
  const [c1, , c3] = callsFrom(from)
  assert.equal(c3.resume, c1.sid); assert.match(c3.prompt, /## Скилл шага: plan-it\n\nPLAN BODY/)
})

/** Who works on a task; the cycle: the entry, a step that is off, dev's step, a step with nobody, judge's step */
const t2 = (id: string) => app.store.get('tasks', id) as any
const set = (id: string, changes: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id, changes }] })
const give = (id: string, key: number, stepId: string, more = {}) => put('tasks', { id, projectId: 'p1', flowId: 'fa', key, title: id, stepId, state: 'queued', priority: 'normal', createdAt: 1, ...more })
const worked = (id: string) => runsOf(id).map(r => `${r.agent}:${r.stepId}:${r.status}`)
const ended = (id: string) => until(() => t2(id)?.stepId === 'done' || undefined)

test('a chosen agent works every step from the one it was chosen on', async () => {
  const off = node('off', 'step', 'Выключен', { agent: 'dev' }); Object.assign(off.data, { disabled: true })
  await put('flows', { id: 'fa', projectId: 'p1', name: 'Выбор', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), off, node('empty', 'step', 'Ничей'), node('a', 'step', 'A', { agent: 'dev' }), node('b', 'step', 'B', { agent: 'judge' }), node('done', 'end', 'End')],
    edges: edges(['in', 'off'], ['off', 'a'], ['a', 'b'], ['b', 'done'], ['empty', 'b']) })
  await give('as1', 201, 'a', { assignee: 'other' }); await ended('as1')
  assert.deepEqual(worked('as1'), ['other:a:ok', 'other:b:ok']); assert.equal(t2('as1').assignee, 'other')
  assert.equal(new Set(runsOf('as1').map(r => r.sessionId)).size, 1)
  // the step's own agent chosen by name is a choice too: it leads on where another one stands
  await give('as7', 207, 'a', { assignee: 'dev' }); await ended('as7')
  assert.deepEqual(worked('as7'), ['dev:a:ok', 'dev:b:ok'])
  // at the entry nobody works: the choice waits for the first step that does, past one that is off
  await give('as2', 202, 'in', { assignee: 'other' }); assert.equal((await req('POST', '/api/tasks/as2/start')).status, 200); await ended('as2')
  assert.deepEqual(worked('as2'), ['other:a:ok', 'other:b:ok'])
  // a step with no agent of its own is worked by the chosen one
  await give('as3', 203, 'empty', { assignee: 'other' }); await ended('as3')
  assert.deepEqual(worked('as3'), ['other:empty:ok', 'other:b:ok'])
  // an agent that is gone is no choice
  await give('as4', 204, 'b', { assignee: 'nobody' }); await ended('as4')
  assert.deepEqual(worked('as4'), ['judge:b:ok'])
})

test('the assignee changed at work: the one working stops, the new one takes the step; a person chosen stops the work', async () => {
  process.env.FAKE_SLEEP = '3000'
  try {
    await give('as5', 205, 'a'); await until(() => t2('as5').state === 'running' || undefined)
    await set('as5', { assignee: 'other' })
    await until(() => runsOf('as5').some(r => r.agent === 'other' && r.status === 'running') || undefined)
    assert.deepEqual(worked('as5'), ['dev:a:stopped', 'other:a:running']); assert.equal(t2('as5').assignee, 'other')
    await set('as5', { assignee: me }); await until(() => t2('as5').state === 'stopped' || undefined)
    await until(() => runsOf('as5').every(r => r.status === 'stopped') || undefined)
    assert.equal(t2('as5').assignee, me); assert.equal(t2('as5').agentRun, undefined)
    // «Стоп» keeps the choice for «Запустить», and nothing starts by the choice alone
    await set('as5', { assignee: 'judge' }); await new Promise(r => setTimeout(r, 200)); assert.equal(t2('as5').agentRun, undefined)
  } finally { delete process.env.FAKE_SLEEP }
  assert.equal((await req('POST', '/api/tasks/as5/start')).status, 200); await ended('as5')
  assert.deepEqual(worked('as5').slice(2), ['judge:a:ok', 'judge:b:ok'])
})

test('a chosen agent that asked a person gets the answer; a call in between changes nothing', async () => {
  process.env.FAKE_MOVE = 'ask'
  try {
    await give('as6', 206, 'a', { assignee: 'other' }); await until(() => t2('as6').state === 'waiting' || undefined)
    assert.equal(t2('as6').assignee, me)
    assert.equal(t2('as6').lead, 'other')
    await set('as6', { comments: [...t2('as6').comments, { id: 'q1', by: me, at: Date.now(), text: '@judge глянь' }] })
    await until(() => t2('as6').comments.some((c: any) => c.replyTo === 'q1') && !t2('as6').agentRun || undefined)
    assert.equal(t2('as6').state, 'waiting'); assert.equal(t2('as6').assignee, me)
  } finally { delete process.env.FAKE_MOVE }
  await set('as6', { comments: [...t2('as6').comments, { id: 'q2', by: me, at: Date.now(), text: 'Да' }] }); await ended('as6')
  const own = runsOf('as6').filter(r => !r.call)
  assert.deepEqual(own.map(r => `${r.agent}:${r.stepId}`), ['other:a', 'other:b']); assert.match(own[0].entries.at(-1).why, /сессия продолжена/)
})

test('the chosen agent leads every step in one session, a pinned step has its own agent; a returned task is its again', async () => {
  await put('agents', { id: 'a9', orgId: 'o1', name: 'astra', engine: 'codex', model: 'gpt-6-sol', createdAt: 0 })
  await put('flows', { id: 'fp', projectId: 'p1', name: 'Булавка', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('plan', 'step', 'План', { agent: 'dev' }), node('work', 'step', 'Работа', { agent: 'dev' }),
    node('check', 'step', 'Проверка', { agent: 'judge', pinned: true }), node('look', 'human', 'Приёмка'), node('ship', 'step', 'Выпуск', { agent: 'dev' }), node('done', 'end', 'End')],
    edges: edges(['in', 'plan'], ['plan', 'work'], ['work', 'check'], ['check', 'look'], ['look', 'ship'], ['ship', 'done']) })
  // judge's first look returns the work; it goes on in its session the second time and lets the task through
  process.env.FAKE_SAY = JSON.stringify({ 'Описание не задано': 'Исправь\n\n[[шаг: work]]' })
  try { await give('ld1', 221, 'plan', { flowId: 'fp', assignee: 'astra' }); await until(() => t2('ld1').state === 'waiting' || undefined) } finally { delete process.env.FAKE_SAY }
  assert.deepEqual(worked('ld1'), ['astra:plan:ok', 'astra:work:ok', 'judge:check:returned', 'astra:work:ok', 'judge:check:ok'])
  assert.deepEqual([t2('ld1').stepId, t2('ld1').assignee, t2('ld1').lead], ['look', me, 'astra'], 'a person decides, the executor is kept')
  await set('ld1', { stepId: 'ship', state: 'queued' }); await ended('ld1')
  const own = runsOf('ld1').filter(r => r.agent === 'astra')
  assert.deepEqual(own.map(r => r.stepId), ['plan', 'work', 'work', 'ship'])
  assert.deepEqual(own.map(r => r.resumes ?? null), [null, 'fake-thread', 'fake-thread', 'fake-thread'])
  assert.deepEqual([t2('ld1').assignee, t2('ld1').lead], ['astra', undefined])
})

test('a message for nobody where no agent has the step: the one who led the task answers in its session, the task stays', async () => {
  const say = (id: string, c: Record<string, unknown>) => set(id, { comments: [...(t2(id).comments ?? []), { by: me, at: Date.now(), ...c }] })
  const reply = async (id: string, to: string) => { const c = await until(() => t2(id).comments.find((x: any) => x.replyTo === to)); await until(() => !t2(id).agentRun || undefined); return c }
  // a person's step, right after the check: not the checker, who was the last to work, but the one whose work it is
  await give('nb1', 261, 'plan', { flowId: 'fp' }); await until(() => t2('nb1').state === 'waiting' || undefined)
  assert.deepEqual(worked('nb1'), ['dev:plan:ok', 'dev:work:ok', 'judge:check:ok'])
  const session = runsOf('nb1')[1].sessionId
  let from = callsFrom().length
  await say('nb1', { id: 'n1', text: 'а итог то какой?' })
  assert.equal(t2('nb1').agentRun.call.agent, 'dev', 'who answers is known at once')
  assert.equal((await reply('nb1', 'n1')).by, 'dev')
  assert.deepEqual([t2('nb1').stepId, t2('nb1').state, t2('nb1').assignee], ['look', 'waiting', me])
  // «Завершено», also after the checker was called there by name
  await set('nb1', { stepId: 'done', state: 'queued' }); await say('nb1', { id: 'n2', text: '@judge точно?' }); assert.equal((await reply('nb1', 'n2')).by, 'judge')
  await say('nb1', { id: 'n3', text: 'и что дальше?' }); assert.equal((await reply('nb1', 'n3')).by, 'dev')
  const calls = callsFrom(from)
  assert.equal(calls.length, 3); assert.deepEqual([calls[0].resume, calls[2].resume], [session, session]); assert.match(calls[2].prompt, /Тебя спросили:\nA \(человек\): и что дальше\?/)
  assert.equal(t2('nb1').stepId, 'done')
  // agents', clients' and the messages for a person call nobody
  from = callsFrom().length
  app.store.patch('tasks', 'nb1', { comments: [...t2('nb1').comments, { id: 'n4', by: 'judge', at: Date.now(), text: 'Принято' }] }, 'user')
  await say('nb1', { id: 'n5', via: 'Claude', text: 'Записал' }); await say('nb1', { id: 'n6', to: me, text: 'Тебе' })
  // nor does one where nobody has worked yet
  await give('nb2', 262, 'in', { flowId: 'fp' }); await say('nb2', { id: 'n7', text: 'Подождём' })
  await new Promise(r => setTimeout(r, 300))
  assert.equal(callsFrom().length, from); assert.equal(t2('nb1').agentRun, undefined); assert.equal(t2('nb2').agentRun, undefined)
  // two at once: the second is told who will answer it
  process.env.FAKE_SLEEP = '600'
  try {
    await say('nb1', { id: 'n8', text: 'Раз' }); await say('nb1', { id: 'n9', text: 'Два' })
    assert.deepEqual(receiptsOf(t2('nb1').comments, { task: t2('nb1'), runs: runsOf('nb1'), agents: ['dev', 'judge'], now: Date.now() }).get('n9'), [{ phase: 'later', agent: 'dev' }])
    await reply('nb1', 'n8'); await reply('nb1', 'n9')
  } finally { delete process.env.FAKE_SLEEP }
})

test('a remark for nobody goes to the one who did the work though the check is a plain step, no pin and no skill; asked to redo it, the task goes back to work and is checked again', async () => {
  const say = (id: string, c: Record<string, unknown>) => set(id, { comments: [...(t2(id).comments ?? []), { by: me, at: Date.now(), ...c }] })
  const reply = async (id: string, to: string) => until(() => t2(id).comments.find((x: any) => x.replyTo === to))
  const began = (step: string) => t2('sr1').log.filter((l: any) => l.text === step).length, dev = 'dev начал работу на шаге «Работа»', check = 'verifier начал работу на шаге «Проверка»'
  const again = (n: number) => until(() => began(check) === n && t2('sr1').stepId === 'done' && !t2('sr1').agentRun || undefined)
  // other calls of the engine may stand in the file too: only the one asked in the thread
  const asked = (from: number) => String(callsFrom(from).find((c: any) => c.prompt?.includes('Тебя спросили:'))?.prompt)
  await put('agents', { id: 'a205', orgId: 'o1', name: 'verifier', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0 })
  await put('flows', { id: 'f205', projectId: 'p1', name: 'Студия', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('plan', 'step', 'План', { agent: 'other' }), node('work', 'step', 'Работа', { agent: 'dev' }), node('check', 'step', 'Проверка', { agent: 'verifier' }), node('done', 'end', 'End')],
    edges: edges(['in', 'plan'], ['plan', 'work'], ['work', 'check'], ['check', 'done']) })
  await give('sr1', 2051, 'work', { flowId: 'f205' }); await until(() => t2('sr1').stepId === 'done' || undefined)
  assert.deepEqual(worked('sr1'), ['dev:work:ok', 'verifier:check:ok'])
  // a question: answered by the doer, the task stays
  let from = callsFrom().length
  await say('sr1', { id: 'r1', text: 'а почему так?' }); assert.equal((await reply('sr1', 'r1')).by, 'dev')
  await until(() => !t2('sr1').agentRun || undefined); assert.equal(t2('sr1').stepId, 'done')
  assert.match(asked(from), /в этом ответе ничего не меняй[\s\S]*\[\[шаг: work\]\]/)
  // a remark: new work of the doer, then the check
  process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Переделаю шапку\n\n[[шаг: work]]' })
  try {
    await say('sr1', { id: 'r2', text: 'переделай шапку' }); const c = await reply('sr1', 'r2'); assert.deepEqual([c.by, c.text], ['dev', 'Переделаю шапку'])
    await again(2)
    // the checker called by name hands it to the doer the same way
    from = callsFrom().length
    await say('sr1', { id: 'r3', text: '@verifier а ты что скажешь' }); assert.equal((await reply('sr1', 'r3')).by, 'verifier')
    await again(3)
    assert.match(asked(from), /Ты здесь проверяющий: циклы, задачи и файлы не меняй/)
    assert.deepEqual([began(dev), began('other начал работу на шаге «План»')], [3, 0])
    // another agent called by name answers as before: a step in its reply moves nothing
    await say('sr1', { id: 'r4', text: '@other а ты что скажешь' }); assert.equal((await reply('sr1', 'r4')).by, 'other')
    await until(() => !t2('sr1').agentRun || undefined); await new Promise(r => setTimeout(r, 200)); assert.equal(t2('sr1').stepId, 'done')
  } finally { delete process.env.FAKE_SAY }
})

test('a person agrees in the thread on their own step: the task goes on as by the button, their words in the history; a question, a late «стой», another writer or a step that lets out money moves nothing', async () => {
  const flow = { id: 'f238', projectId: 'p1', name: 'Запуск', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'Идея'), node('look', 'step', 'Разбор', { agent: 'other' }), node('say', 'human', 'Решение', { subtitle: 'Запускаем ли, кто образец' }), node('build', 'step', 'Сборка', { agent: 'dev' }),
    node('go', 'human', 'Пуск', { subtitle: 'Разрешаете публикацию, приём оплаты и тексты' }), node('ship', 'step', 'Выпуск', { agent: 'dev' }), node('take', 'human', 'Приёмка'), node('done', 'end', 'End')],
    edges: edges(['in', 'look'], ['look', 'say'], ['say', 'build'], ['build', 'go'], ['go', 'ship'], ['ship', 'take'], ['take', 'done']) }
  const placed = { nodes: flow.nodes.map(n => ({ ...n, position: { x: 0, y: 0 } })), edges: flow.edges }
  assert.deepEqual(['say', 'go', 'take'].map(id => byButton(placed, id)), [false, true, false])
  const titled = (title: string) => byButton({ nodes: [{ id: 'h', position: { x: 0, y: 0 }, data: { kind: 'human', title } }], edges: [] }, 'h')
  assert.deepEqual(['Стратегия', 'Запускаем ли', 'Траты на рекламу', 'Публикация'].map(titled), [false, false, true, true])
  // money in the step the consent would start: the button too
  const then = (data: Record<string, unknown>) => byButton({ nodes: [{ id: 'h', position: { x: 0, y: 0 }, data: { kind: 'human', title: 'Решение' } }, { id: 'n', position: { x: 1, y: 0 }, data: { kind: 'step', title: 'Шаг', ...data } }], edges: edges(['h', 'n']) }, 'h')
  assert.deepEqual([{ title: 'Списание средств' }, { prompt: 'Списать деньги с карты' }, { subtitle: 'Удаляет старую базу' }, { title: 'Сборка', prompt: 'Рабочая первая версия по плану' }].map(then), [true, true, true, false])
  const go = { id: 'ship', title: 'Выпуск', button: 'Подтвердить' }
  for (const [text, left] of [['Принято. Передаю на выпуск.', 'Принято.'], ['Принял: решение «готовим», задачу передаю дальше.', 'Принял: решение «готовим».'], ['Тексты и фото готовы, передаю на выпуск.', 'Тексты и фото готовы.'], ['Задачу передал на «Выпуск», цена 40 тысяч.', 'Цена 40 тысяч.'], ['Тексты готовы и передаю дальше', 'Тексты готовы'], ['Задача ушла на «Выпуск».\nТексты готовы.', 'Тексты готовы.'], ['Выпускаем!', ''], ['Принял, задачу передал дальше.', 'Принял.'], ['Готово, передал дальше', 'Готово'], ['Задача передана.', ''], ['Задача уже на выпуске.', '']]) assert.equal(unsaid(text!, go), left)
  for (const text of ['Не передаю на выпуск.', 'Нажмите «Подтвердить», и задача уйдёт на «Выпуск».', 'Передаю на выпуск?', 'Задача перешла на «Пуск» вчера.', 'Задачу передал на «Пуск» dev.', 'Тексты передал юристу.', 'Дальше проверю оплату.', 'К выпуску уже готовы тексты и фотографии.', 'Запустил тесты перед выпуском.', 'Тексты к выпуску передал юристу.', 'Задачу по текстам передал юристу.', 'Неделя ушла на выпуск.', 'Осталось ложное «Передаю на выпуск».', 'Правка на проде, начинаю.', 'Публикуем только с вашего слова.', 'Перед выпуском проверил v1.2, всё готово.']) assert.equal(unsaid(text, go), text)
  await put('flows', flow)
  const say = (c: Record<string, unknown>) => set('ag1', { comments: [...(t2('ag1').comments ?? []), { by: me, at: Date.now(), ...c }] })
  const reply = async (to: string) => { const c = await until(() => t2('ag1').comments.find((x: any) => x.replyTo === to)); await until(() => !t2('ag1').agentRun || undefined); return c }
  const at = (step: string) => until(() => t2('ag1').stepId === step && t2('ag1').state === 'waiting' && !t2('ag1').agentRun || undefined)
  const asked = (from: number) => String(callsFrom(from).find((c: any) => c.prompt?.includes('Тебя спросили:'))?.prompt)
  await give('ag1', 2381, 'look', { flowId: 'f238' }); await at('say')
  let from = callsFrom().length
  await say({ id: 'g1', text: 'а сколько это стоит?' }); await reply('g1')
  assert.equal(t2('ag1').stepId, 'say'); assert.match(asked(from), /\[\[шаг: build\]\], и задача уйдёт на «Сборка»/)
  process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Готовим.\n\n[[шаг: build]]' })
  try {
    // a client in the person's name does not decide for them; the answer says where the task is
    await say({ id: 'g2', text: '@other давай', via: 'Claude' })
    assert.equal((await reply('g2')).text, 'Задача осталась на «Решение». Чтобы она пошла на «Сборка», нажмите «Подтвердить».\n\nГотовим.'); assert.equal(t2('ag1').stepId, 'say')
    // the person changed their mind while the agent was answering
    process.env.FAKE_SLEEP = '700'
    await say({ id: 'g3', text: 'давай' }); await until(() => t2('ag1').agentRun?.status === 'running' || undefined); await new Promise(r => setTimeout(r, 200))
    await say({ id: 'g4', to: me, text: 'стой' }); delete process.env.FAKE_SLEEP
    assert.match((await reply('g3')).text, /Задача осталась на «Решение»/); assert.equal(t2('ag1').stepId, 'say')
    await say({ id: 'g5', text: 'ладно, гуд, подготовим все вокруг этого' })
    await at('go')
    assert.equal(t2('ag1').comments.find((c: any) => c.replyTo === 'g5').text, 'Готовим.')
    assert.ok(t2('ag1').log.some((l: any) => l.by === me && l.text.startsWith('подтверждает словами: «ладно, гуд, подготовим все вокруг этого»')))
    assert.ok(runsOf('ag1').some(r => r.agent === 'dev' && r.stepId === 'build' && !r.call))
    // the agent says «ship» all the same: only the button lets it out
    process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Выпускаем.\n\n[[шаг: ship]]' }); from = callsFrom().length
    await say({ id: 'g6', text: 'да, выпускай' })
    assert.match((await reply('g6')).text, /^Задача осталась на «Пуск»\. Чтобы она пошла на «Выпуск», нажмите «Подтвердить»\./); assert.equal(t2('ag1').stepId, 'go')
    assert.match(asked(from), /пускает только кнопка «Подтвердить»/); assert.doesNotMatch(asked(from), /\[\[шаг: ship\]\]/)
    // says it hands over and names no step: the words go, the truth stands instead
    process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Тексты хорошие. Передаю на выпуск.' })
    await say({ id: 'g8', text: 'супер, пускай' })
    const stayed = 'Задача осталась на «Пуск». Чтобы она пошла на «Выпуск», нажмите «Подтвердить».'
    assert.equal((await reply('g8')).text, 'Задача осталась на «Пуск». Чтобы она пошла на «Выпуск», нажмите «Подтвердить».\n\nТексты хорошие.'); assert.equal(t2('ag1').stepId, 'go')
    process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Принял, задачу передал дальше.' })
    await say({ id: 'g9', text: 'давай' }); assert.equal((await reply('g9')).text, stayed + '\n\nПринял.')
    // words no list knows: the button is named all the same; not to a question, nor twice
    process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Всё, поехало.' })
    await say({ id: 'g10', text: 'пускай' }); assert.equal((await reply('g10')).text, stayed + '\n\nВсё, поехало.')
    await say({ id: 'g11', text: 'а тексты где?' }); assert.equal((await reply('g11')).text, 'Всё, поехало.')
    process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Нажмите «Подтвердить».' })
    await say({ id: 'g12', text: 'пускай' }); assert.equal((await reply('g12')).text, 'Нажмите «Подтвердить».'); assert.equal(t2('ag1').stepId, 'go')
  } finally { delete process.env.FAKE_SAY; delete process.env.FAKE_SLEEP }
  await set('ag1', { stepId: 'ship', state: 'queued' }); await at('take')
  process.env.FAKE_SAY = JSON.stringify({ 'Тебя спросили:': 'Принято.\n\n[[шаг: done]]' })
  try { await say({ id: 'g7', text: 'принимаю' }); await until(() => t2('ag1').stepId === 'done' || undefined) } finally { delete process.env.FAKE_SAY }
  assert.ok(t2('ag1').log.some((l: any) => l.text.startsWith('принимает словами: «принимаю»')))
})

test('who is a checker: by the skill, the name of the step or its instruction; not the one who does the work first', () => {
  const step = (agent: string, title: string, more = {}) => ({ data: { agent, title, ...more } }), agents = [{ name: 'dev' }, { name: 'qa' }, { name: 'ship' }]
  const run = (...names: string[]) => names.map((agent, startedAt) => ({ agent, startedAt })), work = step('dev', 'Работа')
  for (const check of [step('qa', 'Проверка'), step('qa', 'Ревью'), step('qa', 'Контроль', { prompt: 'Проверь готовую работу' }), step('qa', 'Контроль', { skill: 'check' })])
    assert.equal(ledBy({}, run('dev', 'qa'), [work, check], agents), 'dev', JSON.stringify(check))
  // the checker that also releases is still a checker; the doer that checks itself is still the doer
  assert.equal(ledBy({}, run('dev', 'qa'), [work, step('qa', 'Проверка'), step('qa', 'Выпуск')], agents), 'dev')
  assert.equal(isJudge('dev', [work, step('dev', 'Проверка')], agents), false)
  assert.equal(isJudge('ship', [work, step('ship', 'Выпуск', { prompt: 'Выпусти и проверь' })], agents), false)
})

test('a question whose session is gone is answered in a new one, with the handoff; any other failure is not tried again', async () => {
  await put('flows', { id: 'flost', projectId: 'p1', name: 'Утрата', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'dev' }), node('x', 'step', 'X', { agent: 'astra' }), node('done', 'end', 'End')], edges: edges(['in', 'a'], ['a', 'done'], ['x', 'done']) })
  const ask = (id: string, c: string) => set(id, { comments: [...t2(id).comments, { id: c, by: me, at: Date.now(), text: 'а итог то какой?' }] })
  for (const [id, stepId, key] of [['ls1', 'a', 264], ['ls2', 'x', 265]] as const) {
    await give(id, key, stepId, { flowId: 'flost', description: 'Выбрать число' }); await ended(id)
    const [first] = runsOf(id), from = callsFrom().length
    process.env.FAKE_LOST = '1'
    try { await ask(id, 'lq'); await until(() => t2(id).comments.some((c: any) => c.replyTo === 'lq') && !t2(id).agentRun || undefined) } finally { delete process.env.FAKE_LOST }
    const [old, answer] = runsOf(id)
    assert.equal(runsOf(id).length, 2); assert.equal(old.id, first.id); assert.equal(answer.status, 'ok'); assert.equal(answer.resumes, undefined)
    assert.match(answer.entries[0].why, /новая сессия: прежней больше нет/)
    const sent = answer.turns[0].input.at(-1).body
    assert.ok(sent.includes(COLD()), 'the handoff'); assert.match(sent, /Выбрать число/); assert.match(sent, /Тебя спросили:\nA \(человек\): а итог то какой\?/)
    assert.equal(t2(id).stepId, 'done'); assert.equal(t2(id).comments.filter((c: any) => c.replyTo === 'lq').length, 1)
    if (stepId === 'a') assert.equal(callsFrom(from).length, 1, 'the lost one never began')
    // the next question goes on in the new session
    await ask(id, 'lq2'); await until(() => t2(id).comments.some((c: any) => c.replyTo === 'lq2') && !t2(id).agentRun || undefined)
    assert.equal(runsOf(id)[1].resumes, answer.sessionId)
  }
  // a step whose session is gone is worked in a new one too
  await put('flows', { id: 'flost2', projectId: 'p1', name: 'Утрата 2', color: '#000', updatedAt: 0, nodes: [node('a', 'step', 'A', { agent: 'dev' }), node('h', 'human', 'H'), node('b', 'step', 'B', { agent: 'dev' }), node('done', 'end', 'End')], edges: edges(['a', 'h'], ['h', 'b'], ['b', 'done']) })
  await give('ls3', 266, 'a', { flowId: 'flost2' }); await until(() => t2('ls3').state === 'waiting' || undefined)
  process.env.FAKE_LOST = '1'
  try { await set('ls3', { stepId: 'b', state: 'queued' }); await until(() => t2('ls3').stepId === 'done' || t2('ls3').state === 'failed' || undefined) } finally { delete process.env.FAKE_LOST }
  assert.equal(t2('ls3').error, undefined); assert.equal(runsOf('ls3').at(-1).status, 'ok')
  process.env.FAKE_FAIL = '1'
  try { await ask('ls1', 'lq3'); await until(() => t2('ls1').log.some((l: any) => /dev не смог ответить: .*boom/.test(l.text)) || undefined) } finally { delete process.env.FAKE_FAIL }
  assert.equal(t2('ls1').agentRun, undefined); assert.equal(runsOf('ls1').length, 2)
})

test('a call in a pool goes to the account its session lives in, not to the one with most left', async () => {
  for (const [id, left] of [['PA', 80], ['PB', 40]] as const) {
    const login = join(dir, `pool-${id}`); mkdirSync(login); writeFileSync(join(login, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: id } }))
    app.store.put('subscriptions', { id, orgId: 'o1', name: id, provider: 'anthropic', kind: 'plan', configDir: login, models: [], limit5h: left, limitWeek: 90, createdAt: 0 } as any, 'o1', 'server')
  }
  await put('pools', { id: 'PP', orgId: 'o1', name: 'Два', members: ['PA', 'PB'], strategy: 'most-left', slots: 2 })
  await put('agents', { id: 'ap', orgId: 'o1', name: 'pooled', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'PP', createdAt: 0 })
  await put('flows', { id: 'fpool', projectId: 'p1', name: 'Пул', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'A', { agent: 'pooled' }), node('done', 'end', 'End')], edges: edges(['in', 'a'], ['a', 'done']) })
  await give('pl1', 263, 'a', { flowId: 'fpool' }); await ended('pl1')
  const [ran] = runsOf('pl1'), n = callsFrom().length
  assert.equal(ran.subscriptionId, 'PA')
  app.store.patch('subscriptions', 'PA', { limit5h: 20 }, 'server')
  await set('pl1', { comments: [...t2('pl1').comments, { id: 'pq', by: me, at: Date.now(), text: 'Почему так?' }] })
  await until(() => t2('pl1').comments.find((c: any) => c.replyTo === 'pq'))
  assert.equal(callsFrom(n)[0].resume, ran.sessionId)
})

test('a pinned step goes on whoever is chosen meanwhile, waits when its agent is gone; a reset gives the steps back', async () => {
  process.env.FAKE_SLEEP = '600'
  try {
    await give('ld2', 222, 'check', { flowId: 'fp', assignee: 'other' }); await until(() => t2('ld2').state === 'running' || undefined)
    assert.equal(t2('ld2').assignee, 'other', 'the executor stays chosen while a pinned agent works')
    await set('ld2', { assignee: 'dev' }); await until(() => t2('ld2').state === 'waiting' || undefined)
  } finally { delete process.env.FAKE_SLEEP }
  assert.deepEqual(worked('ld2'), ['judge:check:ok']); assert.equal(t2('ld2').lead, 'dev')
  await give('ld3', 223, 'work', { flowId: 'fp', assignee: 'other' }); await until(() => t2('ld3').state === 'waiting' || undefined)
  await set('ld3', { lead: null }); await set('ld3', { stepId: 'ship', state: 'queued' }); await ended('ld3')
  assert.deepEqual(worked('ld3'), ['other:work:ok', 'judge:check:ok', 'dev:ship:ok'])
  const f = app.store.get('flows', 'fp') as any
  await put('flows', { ...f, id: 'fg', nodes: f.nodes.map((n: any) => n.id === 'check' ? { ...n, data: { ...n.data, agent: 'ghost' } } : n) })
  await give('ld4', 224, 'work', { flowId: 'fg', assignee: 'other' }); await until(() => t2('ld4').stepId === 'check' || undefined)
  await new Promise(r => setTimeout(r, 200)); assert.deepEqual(worked('ld4'), ['other:work:ok']); assert.equal(t2('ld4').assignee, 'other')
})

test('checks of cycles made before pins are pinned once; a pin taken off stays off', () => {
  app.store.put('flows', { id: 'op', projectId: 'p1', name: 'Прежний', nodes: [node('w', 'step', 'W', { agent: 'dev' }), { id: 'c', data: { kind: 'step', title: 'C', agent: 'judge', skill: 'check' } }], edges: [] }, 'o1', 'server')
  app.store.db.exec(`DELETE FROM meta WHERE k = 'checks-pinned'`)
  const pins = () => (app.store.get('flows', 'op') as any).nodes.map((n: any) => n.data.pinned)
  assert.equal(pinChecks(app.store), 1); assert.deepEqual(pins(), [undefined, true])
  app.store.patch('flows', 'op', { nodes: (app.store.get('flows', 'op') as any).nodes.map((n: any) => ({ ...n, data: { ...n.data, pinned: undefined } })) }, 'server')
  assert.equal(pinChecks(app.store), 0); assert.deepEqual(pins(), [undefined, undefined])
})

test('the release of cycles people have goes to a releaser on Claude, once; another agent put there later stays', () => {
  const put1 = (table: string, doc: any) => app.store.put(table as any, doc, 'or', 'server')
  put1('orgs', { id: 'or', name: 'R' }); put1('projects', { id: 'pr', orgId: 'or', name: 'R' })
  put1('agents', { id: 'r1', orgId: 'or', name: 'astra', engine: 'codex', model: 'gpt-5.5', subscriptionId: 'gpt' }); put1('agents', { id: 'r2', orgId: 'or', name: 'dev', engine: 'claude-code', model: 'claude-opus-5-5', subscriptionId: 'claude' })
  const ship = (agent?: string) => ({ id: 's', data: { kind: 'step', title: 'Выпуск', agent, skill: 'ship', prompt: 'Мой' } })
  put1('flows', { id: 'fr', projectId: 'pr', name: 'R', nodes: [node('w', 'step', 'W', { agent: 'astra' }), ship('astra')], edges: [] }); put1('flows', { id: 'fr2', projectId: 'pr', name: 'R2', nodes: [ship()], edges: [] })
  const step = (id: string) => (app.store.get('flows', id) as any).nodes.at(-1).data
  app.store.db.exec(`DELETE FROM meta WHERE k = 'release-apart'`); releaseApart(app.store)
  assert.deepEqual(step('fr'), { kind: 'step', title: 'Выпуск', agent: 'releaser', skill: 'ship', prompt: 'Мой', pinned: true, fresh: true }); assert.equal(step('fr2').agent, 'releaser', 'a step with no agent went to whoever led the task')
  const made = (app.store.list('agents', ['or']) as any[]).filter(a => a.name === 'releaser')
  assert.deepEqual(made.map(a => [a.engine, a.model, a.subscriptionId, a.skills, a.why]), [['claude-code', 'claude-sonnet-5-5', 'claude', ['ship'], undefined]])
  put1('flows', { ...app.store.get('flows', 'fr'), nodes: [ship('dev')] }); assert.equal(releaseApart(app.store), 0); assert.equal(step('fr').agent, 'dev')
})

/** The task's runs as if they had ended `min` minutes ago, their last request `size` tokens large. */
const age = (id: string, min: number, size: number) => {
  for (const r of runsOf(id)) {
    const back = (at: number) => at - min * 60_000
    app.store.put('runs', { ...r, startedAt: back(r.startedAt), endedAt: back(r.endedAt), entries: r.entries.map((e: any) => ({ ...e, at: back(e.at) })), turns: r.turns.map((x: any) => ({ ...x, at: back(x.at), inTok: size })) }, 'o1', 'server')
  }
}
const coldFlow = (agent: string, repo?: string) => {
  const p = repo ? 'pg' : 'p1', id = `cold-${agent}-${p}`
  app.store.put('flows', { id, projectId: p, name: id, nodes: [node('in', 'trigger', 'In'), node('a', 'step', 'План', { agent }), node('h', 'human', 'H'), node('b', 'step', 'Работа', { agent }), node('c', 'step', 'Выпуск', { agent }), node('done', 'end', 'Завершено')],
    edges: edges(['in', 'a'], ['a', 'h'], ['h', 'b'], ['b', 'c'], ['c', 'done']) }, 'o1', 'server')
  return { projectId: p, flowId: id }
}
const atPerson = (id: string) => until(() => t2(id)?.stepId === 'h' && !t2(id).agentRun || undefined)

test('discussion → step → discussion keeps the session and supplies cycle rules on entering work', async () => {
  const id = 'discussion', from = callsFrom().length
  await put('tasks', { id, ...coldFlow('dev'), key: 399, title: 'Макет', stepId: 'done', state: 'done', priority: 'normal', createdAt: 1 })
  const ask = async (q: string) => {
    await set(id, { comments: [...(t2(id).comments ?? []), { id: q, by: me, at: Date.now(), text: '@dev макет?' }] })
    await until(() => !t2(id).agentRun?.call && t2(id).comments.some((c: any) => c.replyTo === q) || undefined)
  }
  await ask('before')
  await set(id, { stepId: 'b', state: 'queued' }); await ended(id)
  await ask('after')
  const [talk, work, release, reply] = callsFrom(from)
  assert.equal(work.resume, talk.sid)
  assert.match(work.prompt, /## Цикл/)
  assert.match(talk.system, /Других агентов/, 'a call has no cycle rules, but no agent out of the audit either')
  assert.doesNotMatch(release.prompt, /## Цикл/)
  assert.equal(reply.resume, talk.sid)
})

test('a cold, large session hands over: the task, every word of a person, the reports, the branch; the next step goes on in the new one', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'sdlc-cold-'))
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8' })
  try {
    git(repo, 'init', '-q', '-b', 'main'); writeFileSync(join(repo, 'a.txt'), 'old line\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'init')
    await put('projects', { id: 'pg', orgId: 'o1', name: 'Git', key: 'GIT', createdAt: 0 })
    app.store.put('tasks', { id: 'cg0', projectId: 'pg', flowId: 'none', key: 0, title: 'Прошлая', stepId: 'done', state: 'queued', createdAt: 0, repo }, 'o1', 'server')
    await put('tasks', { id: 'cg', ...coldFlow('dev', repo), key: 1, title: 'Остыла', description: 'Текст задачи', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await atPerson('cg')
    const tree = runsOf('cg')[0].config.environment
    writeFileSync(join(tree, 'spec.md'), 'SPEC TEXT\n'); git(tree, 'add', '-A'); git(tree, 'commit', '-qm', 'The spec', '-m', 'After the release: open the form')
    writeFileSync(join(tree, 'a.txt'), 'uncommitted line\n'); writeFileSync(join(tree, 'note.md'), 'NEW NOTE\n'); writeFileSync(join(tree, '.env'), 'KEY=hidden\n')
    app.store.patch('tasks', 'cg', { comments: [{ id: 'w0', by: me, at: 1, text: 'ПЕРВОЕ СЛОВО' }, ...Array.from({ length: 24 }, (_, i) => ({ id: `w${i + 1}`, by: 'other', at: 2 + i, text: `слово ${i + 1}.` })), ...t2('cg').comments] }, 'server')   // an earlier talk: a client only adds at the end
    age('cg', 194, 121_203)
    const from = callsFrom().length
    await set('cg', { stepId: 'b', state: 'queued' }); await ended('cg')
    const [b, c] = callsFrom(from), runs = runsOf('cg')
    assert.equal(b.resume, null); assert.equal(c.resume, b.sid, 'the next step goes on in the new session'); assert.notEqual(b.sid, runs[0].sessionId)
    for (const part of [/Текст задачи/, /начата новая сессия/, /ПЕРВОЕ СЛОВО/, /dev: Сделано/, /Ветка sdlc\/git-1/, /The spec/, /\+SPEC TEXT/, /\+uncommitted line/, /\+NEW NOTE/, /Шаг «Работа»/]) assert.match(b.prompt, part)
    assert.doesNotMatch(b.prompt, /слово 1\.|hidden/, 'agents: the last 20; a new file that is no text of the task is only named')
    assert.equal(runs[1].entries[0].why, 'Задача пришла на шаг «Работа», новая сессия: перерыв 3 ч, в прошлой 121 тыс. токенов')
    assert.ok(runs[1].entries[0].took.includes('w0')); assert.equal(runs[1].resumes, undefined)

    // a step with a session of its own hears what the work was, not the whole diff
    git(tree, 'checkout', '-q', '--', 'a.txt'); const head = git(tree, 'rev-parse', '--short', 'HEAD').trim(), base = git(repo, 'rev-parse', '--short', 'HEAD').trim()
    app.store.put('flows', { id: 'fb', projectId: 'pg', name: 'fb', nodes: [node('b', 'step', 'Работа', { agent: 'dev' }), node('c', 'step', 'Выпуск', { agent: 'other', fresh: true, pinned: true }), node('done', 'end', 'Завершено')], edges: edges(['b', 'c'], ['c', 'done']) }, 'o1', 'server')
    const at = callsFrom().length; app.store.patch('tasks', 'cg', { flowId: 'fb' }, 'server')
    await set('cg', { stepId: 'c', state: 'queued' }); await until(() => callsFrom(at).length && t2('cg').stepId === 'done' || undefined)
    const brief = callsFrom(at)[0].prompt
    for (const part of ['Работу до этого шага вели в другой сессии', `последний коммит ${head}`, 'The spec', 'After the release: open the form', 'spec.md', 'note.md', `git revert --no-edit $(git rev-list --no-merges ${base}..${head})`, 'dev: Сделано']) assert.ok(brief.includes(part), part)
    assert.doesNotMatch(brief, /SPEC TEXT|Ты уже работал/)
    app.store.patch('tasks', 'cg', { flowId: coldFlow('dev', repo).flowId }, 'server')

    // a long diff: the spec whole, the rest by name
    writeFileSync(join(tree, 'a.txt'), 'long line\n'.repeat(5000)); age('cg', 70, 90_000)
    await set('cg', { stepId: 'c', state: 'queued' }); await until(() => callsFrom(from).length >= 4 && t2('cg').stepId === 'done' || undefined)
    const long = callsFrom(from)[3]
    assert.equal(long.resume, null); assert.match(long.prompt, /\+SPEC TEXT/); assert.match(long.prompt, /a\.txt +\|/); assert.match(long.prompt, /целиком: git diff [0-9a-f]{12}/); assert.ok(long.prompt.length < 30_000)
  } finally { rmSync(repo, { recursive: true, force: true }) }
})

test('a small cold session, a large warm one and a Codex one are continued', async () => {
  await put('agents', { id: 'cx2', orgId: 'o1', name: 'coder2', engine: 'codex', model: 'gpt-5.5', createdAt: 0 })
  for (const [id, key, agent, min, size] of [['cs', 301, 'dev', 194, 40_000], ['cw', 302, 'dev', 50, 121_000], ['cc', 303, 'coder2', 194, 121_000]] as const) {
    await put('tasks', { id, ...coldFlow(agent), key, title: id, stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await atPerson(id); age(id, min, size)
    await set(id, { stepId: 'b', state: 'queued' }); await ended(id)
    const runs = runsOf(id)
    assert.equal(new Set(runs.map(r => r.sessionId)).size, 1, id); assert.match(runs[1].entries[0].why, /сессия задачи продолжена/)
  }
})

/** A session over 100 tokens is summed up this many seconds after its last request. */
const soon = async (seconds: number, work: () => Promise<void>) => {
  Object.assign(process.env, { SDLC_COMPACT_MIN: String(seconds / 60), SDLC_COMPACT_TOKENS: '100', FAKE_ARGV: '1' })
  try { await work() } finally { for (const k of ['SDLC_COMPACT_MIN', 'SDLC_COMPACT_TOKENS', 'FAKE_ARGV', 'FAKE_SUMUP']) delete process.env[k] }
}
const summed = (id: string) => runsOf(id).flatMap(r => r.turns).filter((x: any) => x.compacted)
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

test('a large session at rest is summed up once while warm, and goes on after any break with the task, the rules and the skill anew', () => soon(0.5, async () => {
  const from = callsFrom().length
  app.store.put('skills', { id: 'sk-warm', orgId: 'o1', name: 'warm-skill', description: 'x', body: 'WARM BODY', createdAt: 0 }, 'o1', 'server')
  const place = coldFlow('dev'), flow = app.store.get('flows', place.flowId) as any
  app.store.put('flows', { ...flow, id: 'warm', nodes: flow.nodes.map((n: any) => n.id === 'a' || n.id === 'b' ? { ...n, data: { ...n.data, skill: 'warm-skill' } } : n) }, 'o1', 'server')
  await put('tasks', { id: 'wm', ...place, flowId: 'warm', key: 320, title: 'Тёплая', description: 'Текст задачи', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
  await atPerson('wm'); await until(() => summed('wm').length || undefined); await wait(900)
  const [work, sum, ...more] = callsFrom(from), [run] = runsOf('wm'), [turn] = summed('wm')
  assert.equal(more.length, 0, 'one for a break'); assert.equal(sum.resume, work.sid); assert.match(sum.prompt, /^\/compact .*слова человека дословно/)
  // the cache is kept by these: all but the commands' flag are the same
  const same = (argv: string[]) => argv.filter((x, i) => x !== '--disable-slash-commands' && !/^--(resume|mcp-config|max-turns|max-budget-usd)$/.test(x) && !/^--(resume|mcp-config|max-turns|max-budget-usd)$/.test(argv[i - 1] ?? ''))
  assert.deepEqual(same(sum.argv), same(work.argv)); assert.ok(!sum.argv.includes('--disable-slash-commands'))
  assert.deepEqual([turn.inTok, turn.cached, turn.outTok, turn.compacted, turn.output[0].body], [165, 150, 40, 30, 'Пересказ работы'])
  near(turn.usd, 0.0123); near(run.usd, 0.0246); near(turnsUsd(run), run.usd); near(t2('wm').costUsd, 0.0246, 'the task'); assert.equal(run.status, 'ok'); assert.equal(t2('wm').stepId, 'h')
  process.env.SDLC_COMPACT_MIN = '0'   // the rest of the work is told apart from its own compactions
  for (const r of runsOf('wm')) app.store.put('runs', { ...r, startedAt: r.startedAt - 1e7, endedAt: r.endedAt - 1e7, entries: r.entries.map((e: any) => ({ ...e, at: e.at - 1e7 })), turns: r.turns.map((x: any) => ({ ...x, at: x.at - 1e7 })) }, 'o1', 'server')
  await set('wm', { stepId: 'b', state: 'queued' }); await ended('wm')
  const [, , next, after] = callsFrom(from)
  assert.equal(next.resume, work.sid, 'three hours later it is small, so it goes on')
  for (const part of [/Сессию сжали[\s\S]*Текст задачи/, /## Скилл шага: warm-skill\n\nWARM BODY/]) { assert.match(next.prompt, part); assert.doesNotMatch(after.prompt, part, 'told once') }
  assert.match(next.system, /## Цикл/)
  const runs = runsOf('wm'), [s] = sessionsOf(runs as any)
  near(runs[1].usd, 0.0123, 'the compaction is not paid twice'); near(t2('wm').costUsd, 0.0492, 'the task')
  assert.equal(s.entries[1].cold, undefined); assert.equal(s.entries.length, 3, 'no row of its own')
}))

test('summed up after a discussion: the step\'s rules come with the next run', () => soon(0.3, async () => {
  const id = 'warm-talk', from = callsFrom().length
  await put('tasks', { id, ...coldFlow('dev'), key: 326, title: 'Разговор', stepId: 'h', state: 'waiting', priority: 'normal', createdAt: 1 })
  await set(id, { comments: [{ id: 'q', by: me, at: Date.now(), text: '@dev макет?' }] }); await until(() => summed(id).length || undefined)
  await set(id, { stepId: 'b', state: 'queued' }); await ended(id)
  const [, , work, release] = callsFrom(from)
  assert.match(work.prompt, /## Цикл/); assert.ok(release)
}))

test('not summed up: a finished task, an agent with no step here, little left of the limit, a small session, switched off', () => soon(0.5, async () => {
  const at = (id: string, key: number, agent: string, stepId = 'a') => put('tasks', { id, ...coldFlow(agent), key, title: id, stepId, state: 'queued', priority: 'normal', createdAt: 1 })
  await at('n1', 321, 'dev', 'c'); await ended('n1')
  app.store.put('subscriptions', { id: 'low', orgId: 'o1', name: 'Low', provider: 'anthropic', kind: 'plan', models: [], limit5h: 8, reset5hAt: Date.now() + 1e7, createdAt: 1 }, 'o1', 'server')
  await put('agents', { id: 'lowly', orgId: 'o1', name: 'lowly', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'low', createdAt: 0 })
  process.env.SDLC_SERVER_LOGIN = '1'
  await at('n2', 322, 'lowly'); await atPerson('n2'); assert.equal(runsOf('n2')[0].subscriptionId, 'low')
  await at('n3', 323, 'dev'); await atPerson('n3')
  app.store.patch('flows', 'cold-dev-p1', { nodes: (app.store.get('flows', 'cold-dev-p1') as any).nodes.map((n: any) => ({ ...n, data: { ...n.data, ...(n.data.agent ? { agent: 'other' } : {}) } })) }, 'server')
  await wait(1000)
  process.env.SDLC_COMPACT_TOKENS = '1000'; await at('n4', 324, 'dev'); await atPerson('n4')
  process.env.SDLC_COMPACT_TOKENS = '100'; process.env.SDLC_COMPACT_MIN = '0'; await at('n5', 325, 'dev'); await atPerson('n5'); await wait(1000)
  for (const id of ['n1', 'n2', 'n3', 'n4', 'n5']) assert.deepEqual([runsOf(id).length, summed(id).length], [1, 0], id)
}))

secondHalf = true   // the tests below need none of those above

test('a run that comes while its session is summed up waits for it; a compaction that failed leaves the session as it was', () => soon(0.2, async () => {
  for (const [id, key, how] of [['sw1', 330, '1200'], ['sw2', 331, 'fail']] as const) {
    const from = callsFrom().length; process.env.FAKE_SUMUP = how; process.env.SDLC_COMPACT_MIN = String(0.2 / 60)
    await put('tasks', { id, ...coldFlow('dev'), key, title: id, description: 'Текст задачи', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await atPerson(id); await until(() => callsFrom(from).length === 2 || undefined)
    if (how === 'fail') await until(() => runsOf(id)[0].usd > 0.02 || undefined)
    process.env.SDLC_COMPACT_MIN = '0'
    await set(id, { stepId: 'b', state: 'queued' }); await ended(id)
    const calls = callsFrom(from), runs = runsOf(id)
    assert.deepEqual(calls.map(c => c.sid), Array(4).fill(calls[0].sid)); assert.deepEqual(runs.map(r => r.status), ['ok', 'ok', 'ok'])
    assert.equal(summed(id).length, how === 'fail' ? 0 : 1); assert.equal(/Сессию сжали/.test(calls[2].prompt), how !== 'fail')
    if (how !== 'fail') assert.ok(runs[1].startedAt >= summed(id)[0].at + 1000, 'it waited')
    near(t2(id).costUsd, 0.0492, id)
  }
}))

test('cold: an answer, a stopped step and a call hand over too, each in a run of its own', async () => {
  const from = callsFrom().length
  process.env.FAKE_MOVE = 'b'
  try {
    await put('tasks', { id: 'ca', ...coldFlow('dev'), key: 310, title: 'Ответ', stepId: 'b', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => t2('ca')?.state === 'waiting' || undefined)
  } finally { delete process.env.FAKE_MOVE }
  age('ca', 120, 90_000)
  await set('ca', { comments: [...t2('ca').comments, { id: 'yes', by: me, at: Date.now(), text: 'Да, синий' }] }); await ended('ca')
  const [asked, went] = runsOf('ca'), prompt = callsFrom(from)[1].prompt
  assert.equal(asked.waiting, undefined); assert.equal(asked.entries.length, 1); assert.notEqual(asked.sessionId, went.sessionId)
  assert.match(prompt, /Ты ждал ответа на свой вопрос\. Он в обсуждении/); assert.match(prompt, /A \(человек\): Да, синий/)
  assert.equal(went.entries[0].reply, 'yes'); assert.ok(t2('ca').comments.some((c: any) => c.by === 'dev' && c.replyTo === 'yes'), 'the report still stands under the answer')
  assert.match(went.entries[0].why, /ответили.*, новая сессия: перерыв 2 ч/)

  process.env.FAKE_SLEEP = '3000'
  try {
    await put('tasks', { id: 'ct', ...coldFlow('dev'), key: 311, title: 'Стоп', stepId: 'b', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => runsOf('ct')[0]?.turns.some((x: any) => x.output.length) || undefined)
    assert.equal((await req('POST', '/api/tasks/ct/stop')).status, 200); await until(() => runsOf('ct')[0].status === 'stopped' || undefined)
  } finally { delete process.env.FAKE_SLEEP }
  age('ct', 120, 90_000)
  const n = callsFrom().length
  await req('POST', '/api/tasks/ct/start'); await ended('ct')
  assert.equal(callsFrom(n)[0].resume, null); assert.match(callsFrom(n)[0].prompt, /остановили посреди работы/); assert.match(callsFrom(n)[0].prompt, /Задача APP-311: Стоп/)
  assert.equal(runsOf('ct')[0].status, 'stopped', 'the stopped run stays as it ended')

  age('ct', 120, 90_000)
  const k = callsFrom().length
  await set('ct', { comments: [...t2('ct').comments, { id: 'cq', by: me, at: Date.now(), text: '@dev почему так?' }] })
  await until(() => t2('ct').comments.some((c: any) => c.replyTo === 'cq') || undefined)
  assert.equal(callsFrom(k)[0].resume, null); assert.match(callsFrom(k)[0].prompt, /начата новая сессия[\s\S]*Тебя спросили:\nA \(человек\): @dev почему так\?/)
})

/** A task's text edited while its agent works. */
const NEWS = /^Название или описание задачи изменились\. Новый текст целиком:\n\nЗадача APP-\d+: /
const atWork = async (id: string) => { await until(() => t2(id)?.agentRun?.status === 'running' && runsOf(id).at(-1)?.turns.some((x: any) => x.output.length) || undefined) }

test('a changed description reaches the continued session: after a stop, at the next step, once; unchanged adds nothing', async () => {
  process.env.FAKE_SLEEP = '3000'
  let from = 0
  try {
    await put('tasks', { id: 'nt', ...coldFlow('dev'), key: 400, title: 'Файлы', description: 'Только картинки', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await atWork('nt')
    await set('nt', { description: 'Любые файлы' })
    from = callsFrom().length
  } finally { delete process.env.FAKE_SLEEP }
  // stopped before it had read it; start right after stop, the stopped run still exiting
  await req('POST', '/api/tasks/nt/stop'); assert.equal((await req('POST', '/api/tasks/nt/start')).status, 200); await atPerson('nt')
  await set('nt', { title: 'Вложения', stepId: 'b', state: 'queued' }); await ended('nt')
  const [again, b, c] = callsFrom(from)
  assert.ok(again.resume); assert.match(again.prompt, NEWS); assert.match(again.prompt, /: Файлы\n\nЛюбые файлы\n\n---\n\nТебя остановили/)
  assert.equal(b.resume, again.resume); assert.match(b.prompt, NEWS); assert.match(b.prompt, /: Вложения\n\nЛюбые файлы\n\n---\n\nЗадача APP-400 перешла/, 'the title alone')
  assert.equal(c.resume, again.resume); assert.doesNotMatch(c.prompt, /изменились|Любые файлы/, 'told once')
  const runs = runsOf('nt')
  assert.deepEqual(runs.flatMap(r => r.entries.map((e: any) => !!e.news)), [false, true, true, false])
  assert.deepEqual(sessionsOf(runs)[0].entries.map(e => /новое описание/.test(e.label!)), [false, true, true, false], 'the audit')
})

/** What the agent was told while it worked, as the audit has it. */
const toldAtWork = (id: string) => runsOf(id).flatMap(r => r.turns.flatMap((x: any) => x.input.filter((b: any) => b.kind === 'user' && b.body.startsWith('Пока ты работаешь')).map((b: any) => b.body)))

test('a description changed while the agent works reaches it at the next command: once, the last text, in the same run', async () => {
  await put('agents', { id: 'cxn', orgId: 'o1', name: 'codn', engine: 'codex', model: 'gpt-5.5', createdAt: 0 })
  Object.assign(process.env, { FAKE_SLEEP: '1500', FAKE_CODEX_HOOKS: '1600' })
  try {
    for (const [id, key, agent] of [['nw', 410, 'dev'], ['nx', 411, 'codn']] as const) {
      const from = callsFrom().length
      await put('tasks', { id, ...coldFlow(agent), key, title: 'Цвет', description: 'Синий', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
      await until(() => runsOf(id)[0]?.turns.length || undefined); await new Promise(r => setTimeout(r, 300))
      for (const d of ['К', 'Красный', 'Красный «"\\ и\nзелёный']) await set(id, { description: d })
      await atPerson(id)
      const told = toldAtWork(id)
      assert.equal(told.length, 1, id); assert.match(told[0], /^Пока ты работаешь, задачу изменили\. Новый текст целиком:\n\nЗадача APP-41\d: Цвет\n\nКрасный «"\\ и\nзелёный\n\n---/)
      const [r, ...more] = runsOf(id); assert.equal(more.length, 0, 'no second run'); assert.equal(r.status, 'ok')
      if (agent === 'codn') assert.match(JSON.stringify(r.turns.map((x: any) => x.output)), /PostToolUse: Пока ты работаешь/)
      else { await set(id, { stepId: 'b', state: 'queued' }); await ended(id); assert.doesNotMatch(callsFrom(from)[1].prompt, /изменились|Красный/, 'it knows') }
    }
  } finally { delete process.env.FAKE_SLEEP; delete process.env.FAKE_CODEX_HOOKS }
})

test('what a person writes while the agent works reaches it at the next command, with a changed text in one message; each comes once', async () => {
  Object.assign(process.env, { FAKE_SLEEP: '2200', FAKE_CODEX_HOOKS: '1600' })
  try {
    for (const [id, key, agent] of [['cw', 430, 'dev'], ['cx', 431, 'codn']] as const) {
      const from = callsFrom().length, say = (c: string, text: string, more = {}) => set(id, { ...more, comments: [...t2(id).comments ?? [], { id: `${id}-${c}`, by: me, at: Date.now(), text }] })
      await put('tasks', { id, ...coldFlow(agent), key, title: 'Цвет', description: 'Синий', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
      await until(() => runsOf(id)[0]?.turns.length || undefined); await new Promise(r => setTimeout(r, 300))
      await say('1', 'ок', { description: 'Красный' }); await new Promise(r => setTimeout(r, 600))
      await say('2', 'ок'); await new Promise(r => setTimeout(r, 600)); await say('3', 'ок')
      await atPerson(id)
      const told = toldAtWork(id).join('\n'), [r, ...more] = runsOf(id)
      assert.equal(more.length, 0, 'no second run'); assert.deepEqual([r.status, r.entries.length], ['ok', 1])
      assert.equal(told.split(': ок').length - 1, 3, id); assert.equal(told.split('Красный').length - 1, 1, id)
      assert.match(told, /Новый текст целиком:[\s\S]*Красный\n\n---\n\nПока ты работаешь, в обсуждении написали:\n\n(?:[^\n]*\(человек\): ок\n\n)+---\n\nУчти это/)
      assert.deepEqual(r.entries[0].took, ['1', '2', '3'].map(c => `${id}-${c}`)); assert.equal(Object.keys(r.entries[0].read).length, 3)
      await set(id, { stepId: 'b', state: 'queued' }); await ended(id)
      assert.deepEqual(runsOf(id).at(-1).entries[0].took ?? [], [], id); if (agent === 'dev') assert.doesNotMatch(callsFrom(from)[1].prompt, /: ок/)
    }
  } finally { delete process.env.FAKE_SLEEP; delete process.env.FAKE_CODEX_HOOKS }
})

test('a description still being typed as the agent gives its answer: it goes on with it, and what comes later is told at the next step', async () => {
  Object.assign(process.env, { FAKE_SLEEP: '900', FAKE_CODEX_HOOKS: '500' })
  try {
    for (const [id, key, agent] of [['ny', 412, 'dev'], ['nz', 413, 'codn']] as const) {
      await put('tasks', { id, ...coldFlow(agent), key, title: 'Цвет', description: 'Синий', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
      await until(() => runsOf(id)[0]?.turns.length || undefined)
      for (let i = 0; t2(id).stepId === 'a' && i < 60; i++) { await set(id, { description: 'Красный'.padEnd(8 + i, '!') }); await new Promise(r => setTimeout(r, 60)) }
      await atPerson(id)
      assert.ok(toldAtWork(id).length >= 1, id); assert.equal(runsOf(id).length, 1)
      assert.match(t2(id).comments.at(-1).text, agent === 'dev' ? /^Сделано, учтено$/ : /^(block: Пока ты работаешь|ok)/)
    }
  } finally { delete process.env.FAKE_SLEEP; delete process.env.FAKE_CODEX_HOOKS }
})

test('a subagent of Codex is not told in place of the agent: the next step is', async () => {
  Object.assign(process.env, { FAKE_CODEX_HOOKS: '1600', FAKE_CODEX_SUB: '1' })
  try {
    await put('tasks', { id: 'ns', ...coldFlow('codn'), key: 414, title: 'Цвет', description: 'Синий', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => runsOf('ns')[0]?.turns.length || undefined); await set('ns', { description: 'Красный' }); await atPerson('ns')
    assert.equal(toldAtWork('ns').length, 0)
  } finally { delete process.env.FAKE_CODEX_HOOKS; delete process.env.FAKE_CODEX_SUB }
  await set('ns', { stepId: 'b', state: 'queued' }); await ended('ns')
  assert.equal(runsOf('ns')[1].entries[0].news, true)
})

test('a changed description comes with an answer and with a call; changed back is a change too', async () => {
  const from = callsFrom().length
  process.env.FAKE_MOVE = 'ask'
  try {
    await put('tasks', { id: 'na', ...coldFlow('dev'), key: 401, title: 'Вопрос', description: 'Было', stepId: 'b', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => t2('na')?.state === 'waiting' || undefined)
  } finally { delete process.env.FAKE_MOVE }
  await set('na', { description: 'Стало' })
  await set('na', { comments: [...t2('na').comments, { id: 'ok', by: me, at: Date.now(), text: 'Да' }] }); await ended('na')
  await set('na', { description: 'Было' })
  await set('na', { comments: [...t2('na').comments, { id: 'nq', by: me, at: Date.now(), text: '@dev почему?' }] })
  await until(() => t2('na').comments.some((c: any) => c.replyTo === 'nq') || undefined)
  const [, answer, next, call] = callsFrom(from)
  assert.match(answer.prompt, NEWS); assert.match(answer.prompt, /Стало\n\n---\n\nВ обсуждении задачи APP-401 ответили/)
  assert.doesNotMatch(next.prompt, /изменились/)
  assert.ok(call.resume); assert.match(call.prompt, NEWS); assert.match(call.prompt, /Было\n\n---[\s\S]*Тебя спросили/)
})

test('a session from before the text was marked: its own first message says what it knows', async () => {
  for (const [id, key, changed] of [['no', 402, false], ['np', 403, true]] as const) {
    await put('tasks', { id, ...coldFlow('dev'), key, title: id, description: 'Старое', stepId: 'a', state: 'queued', priority: 'normal', createdAt: 1 })
    await atPerson(id)
    for (const r of runsOf(id)) app.store.put('runs', { ...r, entries: r.entries.map(({ told: _, ...e }: any) => e) }, 'o1', 'server')
    const from = callsFrom().length
    await set(id, { ...(changed ? { description: 'Новое' } : {}), stepId: 'b', state: 'queued' }); await ended(id)
    assert.equal(NEWS.test(callsFrom(from)[0].prompt), changed, id)
  }
})

// finished work a person should see stands on «Посмотреть» with what to look at; the rest is simply done
test('the last agent sends finished work to «Посмотреть» or to the end; given back, it goes on in the same session', async () => {
  const flow = { id: 'see', projectId: 'p1', name: 'Со взглядом', color: '#000', updatedAt: 0,
    nodes: [node('in', 'trigger', 'Входящие'), node('work', 'step', 'В работе', { agent: 'dev' }), node('ship', 'step', 'Выпуск', { agent: 'dev' }), node('look', 'human', 'Посмотреть'), node('done', 'end', 'Завершено')],
    // the arrow to «Посмотреть» comes first: it is still never the default way
    edges: edges(['in', 'work'], ['work', 'ship'], ['ship', 'look'], ['ship', 'done'], ['look', 'done']) }
  await put('flows', flow)
  const t = () => app.store.get('tasks', 'see1') as any, from = callsFrom().length
  process.env.FAKE_SAY = JSON.stringify({ 'APP-90': 'Кнопка на месте.\n\n[[посмотреть: кнопка «Принять» на карточке]]', 'шаг «Выпуск»': 'Кнопка на месте.\n\n[[посмотреть: кнопка «Принять» на карточке]]',
    // handed over with nothing to look at, the agent is sent back once to show it
    'без картинки и без видео': 'Вот она.\n[[файл: $SDLC_RUN_DIR/k.png]]\n\n[[посмотреть: кнопка «Принять» на карточке]]' })
  process.env.FAKE_FILES = JSON.stringify({ 'k.png': 'GIF89a\x02\x00\x02\x00\x00\x00\x00' })   // ascii bytes only: the fake writes text
  try {
    await put('tasks', { id: 'see1', projectId: 'p1', flowId: 'see', key: 90, title: 'Кнопка', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => t()?.stepId === 'look' && t().state === 'waiting' || undefined)
  } finally { delete process.env.FAKE_SAY; delete process.env.FAKE_FILES }
  assert.equal(t().look, 'кнопка «Принять» на карточке'); assert.equal(t().assignee, me)
  assert.ok(t().log.some((l: any) => l.text.startsWith('Задача ушла на шаг «Посмотреть»: кнопка «Принять» на карточке')))
  assert.deepEqual(t().comments.map((c: any) => c.text), ['Кнопка на месте.', 'Кнопка на месте.', 'Вот она.'], 'the line is the system\'s, people do not read it twice')
  assert.deepEqual(t().comments.map((c: any) => c.files?.map((f: any) => f.type)), [undefined, undefined, ['image/gif']])
  assert.equal(t().log.filter((l: any) => l.text.startsWith('Задача ушла на шаг «Посмотреть»')).length, 1, 'the bare hand-off did not move it')
  const [work, ship, shown] = callsFrom(from)
  assert.equal(shown.resume, ship.sid); assert.match(shown.prompt, /Покажи правку/); assert.match(ship.prompt, /Показать нечего/)
  assert.doesNotMatch(work.prompt, /посмотреть:/, 'only the last step decides'); assert.match(ship.prompt, /Потом задача сама уйдёт на «Завершено»/); assert.match(ship.prompt, /\[\[посмотреть: /)
  assert.match(ship.prompt, /только если правка меняет внешний вид, касается денег или данных людей либо её нельзя вернуть/); assert.match(ship.prompt, /Всё остальное завершается само/)   // ABC-223
  assert.match(ship.prompt, /законченную фразу до 20 слов, простыми словами/)   // read alone above «Принять»
  // «Вернуть»: the remark and the move are one write, as the card makes it
  await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id: 'see1', changes: { stepId: workStep({ ...flow, nodes: flow.nodes.map((n, x) => ({ ...n, position: { x, y: 0 } })) }, t().came)!.id, state: 'queued', comments: [{ id: 'wrong', at: Date.now(), by: me, text: 'Кнопка не того цвета' }] } }] })
  await until(() => t().stepId === 'done' || undefined)
  const [again] = callsFrom(from + 3)
  assert.equal(again.resume, work.sid); assert.match(again.prompt, /перешла на шаг «В работе»/); assert.match(again.prompt, /Кнопка не того цвета/)
  assert.equal(t().look, undefined, 'nothing to look at this time: straight to the end')
  // sent there by the step's id, and back with «Показать нечего» and no route: it stands on «Посмотреть» all the same
  process.env.FAKE_SAY = JSON.stringify({ 'APP-92': 'Готово.\n\n[[шаг: look]]', 'без картинки и без видео': 'Показать нечего: правка в сервере.' })
  try {
    await put('tasks', { id: 'see2', projectId: 'p1', flowId: 'see', key: 92, title: 'Сервер', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => (app.store.get('tasks', 'see2') as any)?.stepId !== 'work' && (app.store.get('tasks', 'see2') as any).state === 'waiting' && (app.store.get('tasks', 'see2') as any).comments?.length === 2 || undefined)
  } finally { delete process.env.FAKE_SAY }
  const t2 = app.store.get('tasks', 'see2') as any
  assert.equal(t2.stepId, 'look'); assert.equal(t2.comments.at(-1).text, 'Показать нечего: правка в сервере.')
  assert.equal(t2.log.filter((l: any) => l.text.startsWith('Задача ушла на шаг «Посмотреть»')).length, 1)
  // text is not shown as a picture; «Показать нечего» with no picture goes to «Посмотреть» at once
  assert.doesNotMatch(ship.prompt + shown.prompt, /снимок|журнал, обсуждение/)
  const at = callsFrom().length
  process.env.FAKE_SAY = JSON.stringify({ 'APP-93': 'Показать нечего: проверил тестом.\n\n[[шаг: look]]' })
  try {
    await put('tasks', { id: 'see3', projectId: 'p1', flowId: 'see', key: 93, title: 'Текст', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => (app.store.get('tasks', 'see3') as any)?.stepId === 'look' || undefined)
  } finally { delete process.env.FAKE_SAY }
  assert.equal(callsFrom(at).length, 1, 'not sent back to show it')
})

test('«Посмотреть» comes into the template\'s cycles once and moves no task; returned work goes to whoever did it', () => {
  const at = (n: any, x: number, y = 0) => ({ ...n, type: 'stage', position: { x, y } })
  const service = { id: 'svc', projectId: 'p1', name: 'Сервисный цикл', nodes: [at(node('night', 'trigger', 'Входящие'), 0), at(node('gc', 'step', 'Сборщик мусора', { agent: 'dev' }), 300), at(node('week', 'trigger', 'Входящие'), 0, 220),
    at(node('refactor', 'step', 'Рефакторинг', { agent: 'dev' }), 300, 220), at(node('check', 'step', 'Проверка', { agent: 'judge' }), 620, 110), at(node('done', 'end', 'Завершено'), 920, 139)],
    edges: edges(['night', 'gc'], ['week', 'refactor'], ['gc', 'check'], ['refactor', 'check'], ['check', 'done']) }
  app.store.put('flows', service, 'o1', 'server'); app.store.put('flows', { ...service, id: 'own', name: 'Своё' }, 'o1', 'server')
  app.store.put('tasks', { id: 'svc1', projectId: 'p1', flowId: 'svc', key: 91, title: 'Уборка', stepId: 'done', state: 'queued', sample: true }, 'o1', 'server')
  const was = JSON.stringify(app.store.all('tasks')), flow = () => app.store.get('flows', 'svc') as any
  app.store.db.exec(`DELETE FROM meta WHERE k = 'look-added'`)
  assert.ok(addLook(app.store) >= 1); assert.equal(addLook(app.store), 0, 'once')
  assert.equal(JSON.stringify(app.store.all('tasks')), was)
  assert.deepEqual(orderedSteps(flow()).map((n: any) => n.id), ['night', 'week', 'gc', 'refactor', 'check', 'look', 'done']); assert.ok(isLook(flow(), 'look'))
  assert.equal((app.store.get('flows', 'own') as any).nodes.length, 6, 'a cycle of one\'s own stays as it is')
  assert.equal(workStep(flow(), { refactor: 5, check: 9 })?.id, 'refactor'); assert.equal(workStep(flow())?.id, 'gc')
})

// «Мой помощник» as it stood, its result closed by the checker with no person's word
test('«Приёмка» comes once into the cycles an agent built, with a version of the update; the task at work comes to it, and goes back to the one who worked', async () => {
  const at = (n: any, i: number) => ({ ...n, type: 'stage', position: { x: i * 300, y: 120 } })
  const cycle = (id: string, more: object, nodes: any[]) => app.store.put('flows', { id, projectId: 'p1', name: id, color: '#000', fresh: true, updatedAt: 1, ...more, nodes: nodes.map(at), edges: edges(...nodes.slice(1).map((n, i) => [nodes[i].id, n.id] as [string, string])) }, 'o1', 'server')
  const [ask, plan, ok, work, check, done] = [node('a0', 'trigger', 'Просьба'), node('a1', 'step', 'Разбор', { agent: 'dev' }), node('a2', 'human', 'Апрув'), node('a3', 'step', 'Работа', { agent: 'dev' }), node('a4', 'step', 'Проверка', { agent: 'judge' }), node('done', 'end', 'Завершено')]
  cycle('helper', {}, [ask, plan, ok, work, check, done])
  cycle('result', {}, [ask, work, node('mine', 'human', 'Мой итог'), done]); cycle('off', {}, [ask, work, node('mine', 'human', 'Приёмка', { disabled: true }), done])
  cycle('hand', {}, [{ ...ask, id: 'trigger' }, work, done]); cycle('template', { fresh: undefined }, [ask, work, done]); cycle('serv', { name: 'Сервисный цикл' }, [ask, work, done])
  const flow = (id: string) => app.store.get('flows', id) as any, titles = (id: string) => orderedSteps(flow(id)).map((n: any) => n.data.title)
  app.store.put('tasks', { id: 'help1', projectId: 'p1', flowId: 'helper', key: 961, title: 'help1', stepId: 'a4', state: 'waiting', priority: 'normal', createdAt: 1, came: { a1: 1, a3: 2, a4: 3 } }, 'o1', 'server')
  const was = JSON.stringify(app.store.all('tasks')), others = ['result', 'off', 'hand', 'template', 'serv'].map(id => JSON.stringify(flow(id)))
  app.store.db.exec(`DELETE FROM meta WHERE k = 'accept-added'`)
  assert.equal(addAccept(app.store), 1)
  assert.deepEqual(titles('helper'), ['Просьба', 'Разбор', 'Апрув', 'Работа', 'Проверка', 'Приёмка', 'Завершено']); assert.equal(flow('helper').edges.filter((e: any) => e.target === 'done').length, 1)
  assert.equal(JSON.stringify(app.store.all('tasks')), was); assert.deepEqual(['result', 'off', 'hand', 'template', 'serv'].map(id => JSON.stringify(flow(id))), others)
  assert.equal((await req('GET', '/api/flows/helper/versions')).body[0].via, 'Обновление шаблона')
  const last = flow('helper').nodes.find((n: any) => n.data.title === 'Приёмка')
  assert.ok(accepts(flow('helper'), last.id) && !isLook(flow('helper'), last.id)); assert.ok(!accepts(flow('helper'), 'a2'), 'an approval on the way keeps its own buttons')
  assert.ok(accepts(flow('result'), 'mine')); assert.equal(acceptance(flow('off')), undefined)
  assert.equal(workStep(flow('helper'), { a1: 1, a3: 2, a4: 3 })?.id, 'a3', 'past the approved plan, not to a new one')
  const back = (...titles: string[]) => { const nodes = [...titles, 'Приёмка'].map((x, i) => at(node(`s${i}`, /^(Апрув|Приёмка)$/.test(x) ? 'human' : 'step', x, { agent: 'dev' }), i)); return workStep({ nodes, edges: edges(...nodes.slice(1).map((n, i) => [`s${i}`, n.id] as [string, string])) }, Object.fromEntries(nodes.map((n, i) => [n.id, i + 1])))?.data.title }
  assert.equal(back('Сбор данных', 'План', 'Апрув', 'Исполнение'), 'Исполнение', 'however long the way to the approval'); assert.equal(back('Письмо', 'Проверка', 'Апрув', 'Отправка'), 'Письмо', 'sending it is not the work')
  // the checker is told whose word ends it, and its finished step stands on the acceptance
  const from = callsFrom().length
  await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id: 'help1', changes: { stepId: 'a3', state: 'queued' } }] })
  await until(() => { const t = app.store.get('tasks', 'help1') as any; return t.stepId === last.id && t.state === 'waiting' || undefined })
  assert.match(callsFrom(from).at(-1)!.prompt, /Готовое принимает человек на шаге «Приёмка»/)
  // «done» is no way round it, by either name
  for (const [id, key, say] of [['help2', 962, 'done'], ['help3', 963, 'Завершено']] as const) {
    process.env.FAKE_SAY = JSON.stringify({ [`APP-${key}`]: `Готово.\n\n[[шаг: ${say}]]` })
    try {
      await put('tasks', { id, projectId: 'p1', flowId: 'helper', key, title: id, stepId: 'a4', state: 'queued', priority: 'normal', createdAt: 1 })
      await until(() => { const t = app.store.get('tasks', id) as any; return t && t.stepId !== 'a4' || undefined })
    } finally { delete process.env.FAKE_SAY }
    const t = app.store.get('tasks', id) as any
    assert.deepEqual([t.stepId, t.state], [last.id, 'waiting'])
  }
  app.store.patch('flows', 'helper', { nodes: flow('helper').nodes.filter((n: any) => n.id !== last.id) }, 'server')
  assert.equal(addAccept(app.store), 0, 'taken out, it stays out')
})

// «На мне» holds what waits for a person while the cycle has it
test('a person\'s step with no arrows, «Human»: a question and a task given to a person stand there, an answer returns it to the same session; without the step they wait in place', async () => {
  const ABOUT = 'Из любого статуса если нужна помощь человека'
  const nodes = [node('in', 'trigger', 'Входящие'), node('mine', 'human', 'Human', { subtitle: ABOUT }), node('todo', 'step', 'К работе'), node('work', 'step', 'В работе', { agent: 'dev' }), node('done', 'end', 'Завершено')]
  const flow = { id: 'ask', projectId: 'p1', name: 'С вопросами', color: '#000', updatedAt: 0, nodes, edges: edges(['in', 'todo'], ['todo', 'work'], ['work', 'done']) }
  await put('flows', flow)
  const t = (id: string) => app.store.get('tasks', id) as any, from = callsFrom().length
  const add = (id: string, key: number, stepId: string, more = {}) => put('tasks', { id, projectId: 'p1', flowId: 'ask', key, title: id, stepId, state: 'queued', priority: 'normal', createdAt: key, ...more })
  const patch = (id: string, changes: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', op: 'patch', id, changes }] })
  const answer = (id: string) => patch(id, { comments: [{ id: `re-${id}`, at: Date.now(), by: me, text: 'Запятую' }] })
  const idle = () => new Promise(r => setTimeout(r, 300))
  const SAY = JSON.stringify({ 'APP-95': 'Запятую или точку?\n\n[[жду ответа]]', 'APP-96': 'Запятую или точку?\n\n[[шаг: Human]]', 'APP-97': 'Запятую или точку?\n\n[[жду ответа]]' })
  process.env.FAKE_SAY = SAY
  process.env.FAKE_ETA = '[[ETA: 5]]\n[[ETA: 15]]'
  try {
    await add('ask1', 95, 'work'); await until(() => t('ask1').stepId === 'mine' || undefined)
    assert.deepEqual([t('ask1').state, t('ask1').assignee, t('ask1').back], ['waiting', me, { step: 'work', asks: true }])
    await add('ask2', 96, 'work'); await until(() => t('ask2').stepId === 'mine' || undefined); assert.equal(t('ask2').back.asks, true, 'sent there by its name, it asks')
  } finally { delete process.env.FAKE_SAY; delete process.env.FAKE_ETA }
  const paused = t('ask1').stepTime
  assert.deepEqual([paused.first, paused.eta, paused.active], [5, 15, undefined])
  // it stands on «Human», and the wait is the asking step's
  const asking = t('ask1').spent
  assert.deepEqual([asking.now.whose, asking.now.step, asking.steps.mine], ['person', 'work', undefined])
  app.store.patch('tasks', 'ask1', { spent: { ...asking, now: { ...asking.now, since: asking.now.since - 600_000 } } }, 'runner')
  await answer('ask1'); await until(() => t('ask1').stepId === 'done' || undefined)
  assert.match(t('ask1').log.at(-1).text, / · (агент \d+ с, )?ждала ответа 10 мин/)
  assert.ok(t('ask1').spent.steps.work.person >= 600_000 && (t('ask1').spent.steps.work.agent ?? 0) < 60_000, 'a person\'s time is never an agent\'s')
  assert.equal(t('ask1').spent.now, undefined)
  assert.ok(runsOf('ask1')[0].stepTime.work > paused.work && runsOf('ask1')[0].stepTime.work < 60_000, 'nor is it in the history estimates come from')
  const [asked, , went] = callsFrom(from)
  assert.match(asked.prompt, /\[\[ETA: N\]\]/)
  assert.ok(asked.system.includes(`mine «Human» (${ABOUT}), todo «К работе», `), 'the agent reads what each step is for')
  assert.equal(went.resume, asked.sid); assert.match(went.prompt, /Запятую/); assert.deepEqual([t('ask1').back, t('ask1').assignee], [undefined, undefined])

  // Moving a running task by hand stops work even though the engine's exit arrives later.
  process.env.FAKE_SLEEP = '30000'
  try {
    await add('carried', 195, 'work')
    await until(() => t('carried').stepTime?.active)
    const at = Date.now()
    app.store.patch('tasks', 'carried', { spent: { steps: { work: { queue: 60_000 } }, visit: { step: 'work', queue: 60_000 }, now: { whose: 'agent', step: 'work', since: at - 120_000 } } }, 'runner')
    const move = { at, by: me, text: 'переносит на «Human»' }
    await patch('carried', { stepId: 'mine', state: 'waiting', log: [...t('carried').log, move] })
    await until(() => runsOf('carried')[0]?.endedAt)
    const human = t('carried')
    assert.deepEqual(human.log.at(-1), { ...move, text: 'переносит на «Human» · агент 2 мин, очередь 1 мин' })
    assert.equal(human.stepTime, undefined); assert.deepEqual([human.spent.now.whose, human.spent.now.step, Object.keys(human.spent.steps)], ['person', 'work', ['work']], 'the moment of the move is nobody\'s time on «Human»')
    app.store.patch('tasks', 'carried', { spent: { ...human.spent, now: { ...human.spent.now, since: Date.now() - 900_000 } } }, 'runner')
    await patch('carried', { stepId: 'done', state: 'queued', log: [...human.log, { at: Date.now(), by: me, text: 'завершает задачу' }] })
    assert.equal(t('carried').log.at(-1).text, 'завершает задачу · ждала ответа 15 мин')
    assert.equal(t('carried').stepTime, undefined)
    // by the step alone, as the API may: also nothing on the step it came to
    await add('carried2', 196, 'work'); await until(() => t('carried2').stepTime?.active)
    await patch('carried2', { stepId: 'mine' }); await until(() => runsOf('carried2')[0]?.endedAt)
    assert.deepEqual([t('carried2').spent.now.whose, t('carried2').spent.steps.mine], ['person', undefined])
    // the runner's own move says the time once
    process.env.FAKE_SLEEP = '1200'
    await add('once', 197, 'work'); await until(() => t('once').stepId === 'done' || undefined); await idle()
    assert.match(t('once').log.find((l: any) => l.text.startsWith('Задача ушла')).text, /^Задача ушла на шаг «Завершено» · агент \d+ с$/)
  } finally { delete process.env.FAKE_SLEEP }

  // given to a person it goes there and back to its own step: taking it off the person is no «Запустить»
  await add('give', 98, 'todo'); await patch('give', { assignee: me }); await until(() => t('give').stepId === 'mine' || undefined)
  assert.deepEqual(t('give').back, { step: 'todo' })
  await patch('give', { stepId: 'todo', state: 'queued' }); await until(() => !t('give').assignee || undefined); await idle()
  assert.deepEqual([t('give').stepId, t('give').back, runsOf('give').length], ['todo', undefined, 0])
  await patch('give', { assignee: me }); await until(() => t('give').stepId === 'mine' || undefined)

  // the step is deleted from the scheme: its tasks wait where they came from, nothing starts, and an answer still goes on
  const calls = callsFrom().length
  await put('flows', { ...flow, nodes: nodes.filter(n => n.id !== 'mine') })
  await until(() => t('ask2').stepId === 'work' && t('give').stepId === 'todo' || undefined); await idle()
  assert.deepEqual([t('ask2').state, t('ask2').back, t('give').back, callsFrom().length], ['waiting', undefined, undefined, calls])
  await answer('ask2'); await until(() => t('ask2').stepId === 'done' || undefined)
  process.env.FAKE_SAY = SAY
  try { await add('ask3', 97, 'work'); await until(() => t('ask3').state === 'waiting' || undefined) } finally { delete process.env.FAKE_SAY }
  assert.deepEqual([t('ask3').stepId, t('ask3').back], ['work', undefined], 'no such step: the question waits on its own')
  await answer('ask3'); await until(() => t('ask3').stepId === 'done' || undefined)
})

test('a question stands through talk in the thread: a remark made before it, then the answer, and the work starts; an answer that comes while the agent talks starts it too', async () => {
  await put('flows', { id: 'talk', projectId: 'p1', name: 'Разговор', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'Входящие'), node('mine', 'human', 'Human'), node('work', 'step', 'В работе', { agent: 'dev' }), node('done', 'end', 'Завершено')], edges: edges(['in', 'work'], ['work', 'done']) })
  const say = (id: string, c: Record<string, unknown>) => set(id, { comments: [...(t2(id).comments ?? []), { by: me, at: Date.now(), ...c }] })
  const asks = JSON.stringify({ 'APP-3131': 'Делать?\n\n[[жду ответа]]', 'APP-3132': 'Делать?\n\n[[жду ответа]]', 'Тебя спросили:': 'Понял', 'ответили на твой вопрос': 'Сделал' })
  process.env.FAKE_SAY = asks; process.env.FAKE_SLEEP = '600'
  try {
    for (const [id, key] of [['tk1', 3131], ['tk2', 3132]] as const) {
      await give(id, key, 'work', { flowId: 'talk' }); await until(() => t2(id).agentRun?.status === 'running' || undefined)
      await say(id, { id: `${id}-a`, to: 'dev', text: 'уточню: метрики' })
      const talks = () => t2(id).agentRun?.call && t2(id).agentRun.status === 'running' || undefined
      await until(talks)
      if (id === 'tk1') {
        await until(() => !t2(id).agentRun || undefined)
        assert.deepEqual([t2(id).stepId, t2(id).state, t2(id).back], ['mine', 'waiting', { step: 'work', asks: true }], 'the remark is no answer')
      }
      await say(id, { id: `${id}-b`, to: 'dev', text: 'да' })
      await until(() => t2(id).stepId === 'done' || undefined)
      const run = runsOf(id)[0]
      assert.deepEqual([runsOf(id).length, run.stepId, run.waiting, run.askedAt], [1, 'work', undefined, undefined])
      assert.equal(t2(id).comments.at(-1).text, 'Сделал'); assert.equal(t2(id).calls, undefined)
    }
  } finally { delete process.env.FAKE_SAY; delete process.env.FAKE_SLEEP }
})

test('«На мне» comes into «Разработка» once and moves no task; the service cycle goes without', () => {
  const at = (n: any, x: number, y = 120) => ({ ...n, type: 'stage', position: { x, y } })
  const dev = { id: 'dev-live', projectId: 'p1', name: 'Разработка', nodes: [at(node('in', 'trigger', 'Входящие'), 0), at(node('work', 'step', 'В работе', { agent: 'dev' }), 300), at(node('done', 'end', 'Завершено'), 600)], edges: edges(['in', 'work'], ['work', 'done']) }
  app.store.put('flows', dev, 'o1', 'server'); app.store.put('flows', { ...dev, id: 'svc-live', name: 'Сервисный цикл' }, 'o1', 'server')
  app.store.put('flows', { ...dev, id: 'own-live', nodes: [...dev.nodes, at(node('5422ced0', 'human', 'Human'), 430, -61)] }, 'o1', 'server')
  app.store.put('tasks', { id: 'live1', projectId: 'p1', flowId: 'dev-live', key: 99, title: 'Живая', stepId: 'work', state: 'waiting', sample: true }, 'o1', 'server')
  const was = JSON.stringify(app.store.all('tasks')), flow = (id: string) => app.store.get('flows', id) as any
  app.store.db.exec(`DELETE FROM meta WHERE k = 'mine-added'`)
  assert.ok(addMine(app.store) >= 1); assert.equal(addMine(app.store), 0, 'once')
  assert.equal(JSON.stringify(app.store.all('tasks')), was)
  assert.deepEqual(orderedSteps(flow('dev-live')).map((n: any) => n.id), ['in', 'mine', 'work', 'done']); assert.equal(asksStep(flow('dev-live'))?.id, 'mine'); assert.ok(loose(flow('dev-live'), 'mine'))
  assert.equal(flow('svc-live').nodes.length, 3)
  assert.deepEqual(orderedSteps(flow('own-live')).map((n: any) => n.data.title), ['Входящие', 'Human', 'В работе', 'Завершено'], 'a step somebody put there is the one, as it is named')
})

test('board columns: as a person set them, a new step after its neighbour in the scheme, a deleted one gone', () => {
  const cols = (...ids: string[]) => ids.map(id => ({ id })), order = (c: string[], o?: string[]) => boardOrder(cols(...c), o).map(x => x.id).join(' ')
  assert.equal(order(['in', 'work', 'look', 'done']), 'in work look done')
  assert.equal(order(['in', 'work', 'look', 'done'], ['look', 'in', 'work', 'done']), 'look in work done')
  assert.equal(order(['first', 'in', 'work', 'check', 'look', 'done'], ['look', 'in', 'work', 'done']), 'first look in work check done')
  assert.equal(order(['in', 'work', 'done'], ['look', 'in', 'in', 'work', 'done']), 'in work done')
  assert.equal(order(['in', 'work', 'done'], ['gone']), 'in work done')
})

test('the estimate shown is the agent\'s own from its first line; before it, what such steps took, which the agent is told too', async () => {
  const time = { step: 'work', since: 0, work: 60_000, active: 660_000 }
  assert.equal(workOf(time, 720_000), 120_000)
  assert.equal(stepLabel(120_000, 15), '2 из ≈15 мин')
  assert.equal(stepLabel(1020_000, 15), '17 мин, дольше обычного')
  assert.equal(forecast(app.store, 'o1', 'eta', 'work'), undefined)
  for (const n of [3, 5, 60]) app.store.put('runs', { id: 'eta' + n, taskId: 'old', agent: 'dev', flowId: 'eta', stepId: 'work', entries: [], turns: [], status: 'ok', endedAt: n, stepTime: { first: 90, typical: 4, work: n * 60_000 } }, 'o1', 'runner')
  assert.deepEqual(forecast(app.store, 'o1', 'eta', 'work'), { typical: 5, low: 3, high: 60 })
  assert.equal(estimated({ ...time, typical: 5, eta: 5 }, [8]).eta, 8)
  assert.deepEqual(estimated({ ...time, first: 8 }, [8, 15]), { ...time, first: 8, eta: 15 })
  await put('flows', { id: 'eta', projectId: 'p1', name: 'Со сроком', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('work', 'step', 'Работа', { agent: 'dev' }), node('done', 'end', 'End')], edges: edges(['in', 'work'], ['work', 'done']) })
  const from = callsFrom().length
  await give('eta1', 401, 'work', { flowId: 'eta' }); await ended('eta1')
  assert.match(callsFrom(from)[0].prompt, /\[\[ETA: N\]\]\. Обычно он занимает около 5 мин \(от 3 до 60\)\./)
})

test('agents\' time, a person\'s and the queue are three, and a task\'s history gives the same as the server counts', () => {
  const MIN = 60_000, log: Array<{ at: number; text: string; by?: string }> = [], say = (m: number, text: string) => { log.push({ at: m * MIN, text }) }
  const flow: any = { nodes: [node('in', 'trigger', 'Входящие'), node('mine', 'human', 'Human'), node('work', 'step', 'В работе', { agent: 'dev' }), node('look', 'human', 'Посмотреть'), node('done', 'end', 'Завершено')], edges: edges(['in', 'work'], ['work', 'look'], ['look', 'done']) }
  let t: any = { id: 'x', stepId: 'work', state: 'queued', agentRun: { status: 'queued' }, log: [{ at: 0, text: 'создаёт задачу' }] }
  t = clocked(t, undefined, 0)
  const step = (m: number, text: string, more: object) => { say(m, text); t = clocked({ ...t, ...more, log }, t, m * MIN) }
  step(0, 'переносит на «В работе»', {})
  step(3, 'dev начал работу на шаге «В работе»', { state: 'running', agentRun: { status: 'running' } })
  step(10, 'dev ждёт ответа в обсуждении', { state: 'waiting', agentRun: undefined, stepId: 'mine', back: { step: 'work', asks: true } })
  step(50, 'Задача вернулась на шаг «В работе»', { state: 'queued', agentRun: { status: 'queued' }, stepId: 'work', back: undefined })
  step(51, 'dev начал работу на шаге «В работе»', { state: 'running', agentRun: { status: 'running' } })
  step(56, 'Задача ушла на шаг «Посмотреть»: что вышло · агент 12 мин', { state: 'waiting', agentRun: undefined, stepId: 'look' })
  step(60, 'dev отвечает в обсуждении', { state: 'running', agentRun: { status: 'running', call: {} } })
  step(62, 'dev ответил в обсуждении за 2 мин, $0.10', { state: 'waiting', agentRun: undefined })
  const want = { work: { queue: 4 * MIN, agent: 12 * MIN, person: 40 * MIN }, look: { person: 18 * MIN, agent: 2 * MIN } }
  assert.deepEqual(passed(t.spent, 76 * MIN).steps, want)
  assert.deepEqual(passed(replayed({ ...t, spent: undefined }, flow)!, 76 * MIN).steps, want)
  t = clocked({ ...t, stepId: 'done', state: 'queued' }, t, 76 * MIN)
  assert.deepEqual([t.spent.steps, t.spent.now], [want, undefined])
})

test('an agent gives its task to another one: for this task only, chosen again after a return, never over a person\'s word', async () => {
  assert.deepEqual(takePick('Правка в одну строку.\n\n[[исполнитель: «dev»; уровень: Low; подсказка: смотри a.ts; там [1] лишняя]]'), { text: 'Правка в одну строку.', named: { agent: 'dev', why: undefined, level: 'low', hint: 'смотри a.ts; там [1] лишняя' } })
  assert.deepEqual(takePick('[[исполнитель: dev; почему: мелочь; подсказка: раз]]'), { text: '', named: { agent: 'dev', why: 'мелочь', level: undefined, hint: 'раз' } }); assert.deepEqual(takePick('Не знаю'), { text: 'Не знаю' })
  // in a code block it is an example: it names nobody and stays in the text
  const eg = '[[исполнитель: ghost; уровень: max]]', real = '[[исполнитель: dev; уровень: low]]'
  for (const code of [`\`\`\`\n${eg}\n\`\`\``, `~~~text\n${eg}\n~~~`, `\`\`\`\`md\n\`\`\`\n${eg}\n\`\`\`\n${eg}\n\`\`\`\``, `\`\`\`js\nconst a = '\`\`\`'\n${eg}\n\`\`\``, `- \`\`\`\n  ${eg}\n  \`\`\``, `> \`\`\`\n> ${eg}\n> \`\`\``, `\`\`\`${eg}\`\`\``, `    ${eg}`]) {
    assert.deepEqual(takePick(`Пример:\n\n${code}\n\nВсё`), { text: `Пример:\n\n${code}\n\nВсё` }, code)
    for (const said of [`${real}\n\n${code}`, `${code}\n\n${real}`]) assert.deepEqual(takePick(said), { text: code.trim(), named: { agent: 'dev', why: undefined, level: 'low', hint: undefined } }, said)
  }
  assert.equal(takePick(`Пример:\n\`\`\`\n${eg}`).named, undefined, 'a block left open'); assert.equal(takePick(`\`${real}\``).named?.agent, 'dev', 'a line of its own in backticks is said, as for the other lines')
  await put('agents', { id: 'a11', orgId: 'o1', name: 'sorter', role: 'Решает, кому что', engine: 'claude-code', model: 'claude-haiku-5-5', thinking: 'low', createdAt: 0 })
  // the steps in the order they were added to the scheme: the choosing one last
  await put('flows', { id: 'fc', projectId: 'p1', name: 'С выбором', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), node('work', 'step', 'Работа', { agent: 'dev' }), node('check', 'step', 'Сверка', { agent: 'judge', pinned: true }), node('done', 'end', 'End'),
    node('pick', 'step', 'Выбор', { agent: 'sorter' })], edges: edges(['in', 'pick'], ['pick', 'work'], ['work', 'check'], ['check', 'done']) })
  const say = (o: Record<string, string>) => { process.env.FAKE_SAY = JSON.stringify(o) }, levels = (id: string) => runsOf(id).map(r => `${r.agent}:${r.config.thinking}`), asked = (r: any) => r.turns[0].input.at(-1).body as string
  const back = { 'Шаг «Сверка»': 'Не то\n\n[[шаг: work]]' }
  try {
    say({ ...back, 'Шаг «Выбор»': '[[исполнитель: other; уровень: low; почему: Мелочь; подсказка: смотри a.ts]]', 'на шаг «Выбор»': '[[исполнитель: dev; уровень: high; почему: Не справился]]' })
    await give('ch1', 301, 'pick', { flowId: 'fc' }); await ended('ch1')
    assert.deepEqual(worked('ch1'), ['sorter:pick:ok', 'other:work:ok', 'judge:check:returned', 'sorter:pick:ok', 'dev:work:ok', 'judge:check:ok'], 'returned work is looked at by the one who chose')
    assert.deepEqual(levels('ch1').filter(l => !l.startsWith('judge')), ['sorter:Мало', 'other:Мало', 'sorter:Мало', 'dev:Много'])
    const [first, work, , again] = runsOf('ch1')
    assert.doesNotMatch(asked(first) + first.turns[0].input[0].body, /claude-haiku|\[\[исполнитель/, 'nobody pays for the list who did not ask for it')
    assert.match(asked(work), /Подсказка к задаче от sorter: смотри a\.ts/); assert.match(asked(again), /judge: Не то/); assert.match(asked(again), /Потом задача сама уйдёт на «Работа»/)
    const { at: _, ...choice } = t2('ch1').pick
    assert.deepEqual(choice, { agent: 'dev', level: 'high', why: 'Не справился', by: 'sorter' }); assert.equal(t2('ch1').assignee, 'dev')
    assert.ok(!t2('ch1').comments.some((c: any) => c.by === 'sorter'), 'the choice is on the task, not in the thread'); assert.ok(t2('ch1').log.some((l: any) => l.text === 'выбирает исполнителя other, размышления «Мало». Мелочь'))
    assert.deepEqual([(app.store.get('agents', 'a1') as any).thinking, (app.store.get('agents', 'a2') as any).thinking], [undefined, undefined], 'the agents stay as they are')

    // a person's executor stays whoever names another, and returned work goes straight back to it
    say({ ...back, 'Шаг «Выбор»': '[[исполнитель: dev; уровень: low]]' })
    await give('ch2', 302, 'pick', { flowId: 'fc', assignee: 'other' }); await ended('ch2')
    assert.deepEqual(worked('ch2'), ['other:pick:ok', 'other:work:ok', 'judge:check:returned', 'other:work:ok', 'judge:check:ok']); assert.deepEqual([t2('ch2').assignee, t2('ch2').pick], ['other', undefined])
    assert.ok(t2('ch2').log.some((l: any) => l.text === 'Исполнитель не выбран: исполнителя уже назначил человек, это other'))

    // a person changes the level while the agent works: it goes on in its session at the new one, and the choice is the person's
    say({ ...back, 'Шаг «Выбор»': '[[исполнитель: other; уровень: low]]' }); process.env.FAKE_SLEEP = '3000'
    await give('ch3', 303, 'pick', { flowId: 'fc' }); await until(() => t2('ch3').stepId === 'work' && t2('ch3').state === 'running' && runsOf('ch3').at(-1).turns.length || undefined)
    await set('ch3', { pick: { ...t2('ch3').pick, level: 'max', why: undefined, by: me } }); await until(() => runsOf('ch3').length === 3 || undefined)
    delete process.env.FAKE_SLEEP; await ended('ch3')
    assert.deepEqual(worked('ch3').slice(0, 2), ['sorter:pick:ok', 'other:work:stopped']); assert.equal(worked('ch3').filter(w => w.startsWith('sorter')).length, 1)
    assert.deepEqual([...new Set(levels('ch3').filter(l => l.startsWith('other')).slice(1))], ['other:Макс'])

    // nobody of that name: the step's own agent goes on and the reason is told
    say({ 'Шаг «Выбор»': 'Вот он\n\n[[исполнитель: ghost]]' })
    await give('ch4', 304, 'pick', { flowId: 'fc' }); await ended('ch4')
    assert.deepEqual(worked('ch4'), ['sorter:pick:ok', 'dev:work:ok', 'judge:check:ok']); assert.ok(t2('ch4').log.some((l: any) => l.text === 'Исполнитель не выбран: агента «ghost» нет'))
    // an example in a code block is the reader's: the step's own agent goes on at its own level, the thread has it whole
    say({ 'Шаг «Выбор»': 'Так это пишут:\n\n```\n[[исполнитель: other; уровень: max]]\n```' })
    await give('ch9', 309, 'pick', { flowId: 'fc' }); await ended('ch9')
    assert.deepEqual(worked('ch9'), ['sorter:pick:ok', 'dev:work:ok', 'judge:check:ok']); assert.equal(t2('ch9').pick, undefined)
    assert.equal(t2('ch9').comments.find((c: any) => c.by === 'sorter').text, 'Так это пишут:\n\n```\n[[исполнитель: other; уровень: max]]\n```')
    // the same after a return: the choice before it is gone too, the agent and its level
    say({ ...back, 'Шаг «Выбор»': '[[исполнитель: other; уровень: low; почему: мелочь]]', 'на шаг «Выбор»': '[[исполнитель: ghost; почему: он сильнее]]' })
    await give('ch5', 305, 'pick', { flowId: 'fc' }); await ended('ch5')
    assert.deepEqual(worked('ch5'), ['sorter:pick:ok', 'other:work:ok', 'judge:check:returned', 'sorter:pick:ok', 'dev:work:ok', 'judge:check:ok'])
    assert.deepEqual([t2('ch5').assignee, t2('ch5').pick], [undefined, undefined])

    // steps between the choice and the work: returned work is chosen for again and goes straight back where it was sent, the plan is not made anew
    const long = app.store.get('flows', 'fc') as any
    await put('flows', { ...long, id: 'fl', name: 'С планом', nodes: [...long.nodes, node('plan', 'step', 'План', { agent: 'dev' })], edges: edges(['in', 'pick'], ['pick', 'plan'], ['plan', 'work'], ['work', 'check'], ['check', 'done']) })
    say({ ...back, 'Шаг «Выбор»': '[[исполнитель: other; уровень: low]]', 'на шаг «Выбор»': '[[исполнитель: dev; уровень: high]]' })
    await give('ch6', 306, 'pick', { flowId: 'fl' }); await ended('ch6')
    assert.deepEqual(worked('ch6'), ['sorter:pick:ok', 'other:plan:ok', 'other:work:ok', 'judge:check:returned', 'sorter:pick:ok', 'dev:work:ok', 'judge:check:ok'])
    assert.equal(t2('ch6').returnTo, undefined, 'used once')
    await set('ch6', { stepId: 'pick', state: 'queued' }); await until(() => runsOf('ch6').length === 11 || undefined); await ended('ch6')
    assert.deepEqual(worked('ch6').slice(7), ['dev:pick:ok', 'dev:plan:ok', 'dev:work:ok', 'judge:check:ok'], 'started anew by a person it goes the whole way, and the step is an ordinary one: not pinned, the executor works it')

    // any step may do it: the check returns the work to one it names itself, so the step that chose first is not asked
    say({ 'Шаг «Выбор»': '[[исполнитель: other; уровень: low]]', 'Шаг «Сверка»': 'Нужен другой\n\n[[исполнитель: dev; уровень: max]]\n[[шаг: work]]' })
    await give('ch7', 307, 'pick', { flowId: 'fc' }); await ended('ch7')
    assert.deepEqual(worked('ch7'), ['sorter:pick:ok', 'other:work:ok', 'judge:check:returned', 'dev:work:ok', 'judge:check:ok']); assert.equal(levels('ch7')[3], 'dev:Макс')
    assert.ok(t2('ch7').comments.some((c: any) => c.by === 'judge' && c.text === 'Нужен другой'), 'the rest of the answer is in the thread')
  } finally { delete process.env.FAKE_SAY; delete process.env.FAKE_SLEEP }
  // the skill comes to the organizations once; one taken out stays out
  app.store.db.exec(`DELETE FROM meta WHERE k = 'classify-added'`); addClassify(app.store)
  const skill = (app.store.list('skills', ['o1']) as any[]).filter(s => s.name === 'classify'); assert.equal(skill.length, 1)
  app.store.delete('skills', skill[0].id, 'server'); assert.equal(addClassify(app.store), 0)
  // a step that had the switch is an ordinary one: its agent, pin and skill stay, its tasks know where they were given
  await put('flows', { id: 'fs', projectId: 'p1', name: 'С переключателем', color: '#000', updatedAt: 0, nodes: [node('in', 'trigger', 'In'), { id: 'pick', data: { kind: 'step', title: 'Выбор', agent: 'sorter', pinned: true, skill: 'own', picks: true } }, { id: 'bare', data: { kind: 'step', title: 'Ещё', agent: 'sorter', picks: true } }], edges: [] })
  app.store.put('tasks', { id: 'ch8', projectId: 'p1', flowId: 'fs', key: 308, title: 'Отдана', stepId: 'done', state: 'queued', assignee: 'dev', pick: { agent: 'dev', by: 'sorter', at: 1 } } as any, 'o1', 'server')
  assert.equal(dropPicks(app.store), 1); assert.equal(dropPicks(app.store), 0)
  assert.deepEqual((app.store.get('flows', 'fs') as any).nodes.slice(1).map((n: any) => n.data), [{ kind: 'step', title: 'Выбор', agent: 'sorter', pinned: true, skill: 'own' }, { kind: 'step', title: 'Ещё', agent: 'sorter', skill: 'classify' }])
  assert.equal(t2('ch8').chosenAt, 'pick')
})

test('old records: a refused plan, a spent one and a moved task are no failures of an agent, once', () => {
  const at = Date.UTC(2026, 11, 17, 8), run = (id: string, i: number, error: string) => app.store.put('runs', { id, orgId: 'o1', taskId: 'x1', agent: 'planned', stepId: 'a', step: 'a', status: 'failed', error, startedAt: at + i * 60_000 - 3000, endedAt: at + i * 60_000, entries: [], turns: [] } as any, 'o1', 'server')
  app.store.put('tasks', { id: 'x1', projectId: 'p1', flowId: 'f5x', key: 97, title: 'X1', stepId: 'end', state: 'done', log: [
    { at: at + 60_010, text: 'Подписка «A» — Просрочена оплата. Ищем другую в пуле' }, { at: at + 120_010, text: 'Подписка «A» исчерпала лимит до 18 дек., 02:10; задача ждёт другую подписку или это время' }] } as any, 'o1', 'server')
  run('x1a', 1, 'payment is past due'); run('x1b', 2, "You've hit your 5-hour limit"); run('x1c', 3, 'Остановлено: задачу перенесли или удалили'); run('x1d', 4, 'Агент 12 мин ничего не выводил, работа остановлена')
  const mark = `DELETE FROM meta WHERE k = 'runs-excused'`; app.store.db.prepare(mark).run()
  markExcused(app.store)
  assert.deepEqual(['x1a', 'x1b', 'x1c', 'x1d'].map(id => (app.store.get('runs', id) as any).excused), ['refused', 'limit', 'moved', undefined])
  assert.deepEqual((app.store.all('runs') as any[]).filter(r => r.taskId === 'x1' && isFailure(r)).map(r => r.id), ['x1d'])
  const shown = sessionsOf(['x1a', 'x1b', 'x1c', 'x1d'].map(id => ({ config: { skills: [] }, ...app.store.get('runs', id) as any, entries: [{ at, why: 'Задача пришла' }] })))
  assert.deepEqual(shown.map(s => [outcome(s), outcome(s.entries[0] as any)]), ['refused', 'limit', 'moved', 'failed'].map(x => [x, x]), 'the lists of runs say the same as the count')
  assert.equal(markExcused(app.store), 0, 'once')
})
