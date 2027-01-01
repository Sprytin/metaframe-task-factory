import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewStats } from '../../src/reviews.ts'
import { countReturns, metrics } from '../../src/metrics.ts'
import { ledger, sessionsOf, type Block, type RunLike, type Turn } from '../../src/sessions.ts'

// the audit's records, made out of the run docs the runner writes one per step
const MIN = 60_000
const user = (body: string): Block => ({ kind: 'user', body }), text = (body: string): Block => ({ kind: 'text', body })
const turn = (n: number, at: number, inTok: number, cached: number, usd: number, input: Block[], output: Block[], entry = 0): Turn => ({ n, at, ms: 1000, inTok, cached, outTok: 8, usd, input, output, entry })
const config = { model: 'm', thinking: '', permissions: '', environment: '', lifetime: '', systemPrompt: 'правила', tools: [], mcp: [], skills: [], off: [] }
const run = (id: string, agent: string, step: string, entries: RunLike['entries'], turns: Turn[], extra: Partial<RunLike> = {}): RunLike => ({ id, agent, step, taskId: 't', status: 'ok', config, entries, turns, ...extra })
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a}, expected ${b}`)

/** A real task as it is stored: one session went through planning, an answer, the work after a long wait; the checker has its own. */
const t5 = () => [
  run('r1', 'dev', 'К работе', [{ at: 0, why: 'Задача пришла на шаг «К работе», новая сессия' }, { at: 5 * MIN, why: 'В обсуждении ответили: сессия продолжена' }],
    [turn(1, 0, 9000, 0, 0.2, [{ kind: 'system', body: 'правила' }, user('задача')], [text('вопрос')]), turn(2, 5 * MIN, 9500, 9000, 0.1, [user('ответ')], [text('ясно')], 1)], { sessionId: 'S' }),
  run('r2', 'dev', 'Планирование', [{ at: 10 * MIN, why: 'Задача пришла на шаг «Планирование»: сессия задачи продолжена' }], [turn(1, 10 * MIN, 12000, 9500, 0.3, [user('план?')], [text('план')])], { sessionId: 'S' }),
  run('r3', 'checker', 'Проверка', [{ at: 20 * MIN, why: 'Задача пришла на шаг «Проверка», новая сессия' }], [turn(1, 20 * MIN, 7000, 0, 0.15, [user('проверь')], [text('нет')])], { sessionId: 'C' }),
  run('r4', 'dev', 'В работе', [{ at: 200 * MIN, why: 'Задача пришла на шаг «В работе»: сессия задачи продолжена' }], [turn(1, 200 * MIN, 13000, 0, 0.8, [user('чини')], [text('готово')])], { sessionId: 'S' }),
]

test('session notes keep a return after approval and only mark subsequent sessions of the same agent', () => {
  const [dev, , checker] = t5()
  const sessions = sessionsOf([dev, { ...checker, status: 'returned', summary: 'ВЕРНУТЬ\nИсправить выбор' },
    { ...checker, id: 'ok', entries: [{ at: 25 * MIN, why: 'продолжена' }] },
    { ...dev, id: 'new', sessionId: 'S2', entries: [{ at: 26 * MIN, why: 'новая сессия: перерыв 9 ч' }] }])
  assert.equal(sessions[1].status, 'ok')
  assert.equal(sessions[1].returned, 'Исправить выбор')
  assert.equal(sessions[0].change, undefined)
  assert.equal(sessions[1].change, undefined)
  assert.match(sessions[2].change!, /перерыв 9 ч/)
})

test('a later call cannot change the original step in the audit', () => {
  const doc = run('a', 'dev', 'Посмотреть', [{ at: 1, why: 'Исполнителем выбран dev' }, { at: 3, why: 'dev позвали в обсуждении' }], [])
  const [session] = sessionsOf([doc], [{ at: 2, by: 'dev', text: 'dev начал работу на шаге «В работе»' }])
  assert.deepEqual(session.entries.map(e => e.step), ['В работе', 'Обсуждение'])
})

test('audit distinguishes discussion, a cold handoff and subsequent steps in that session', () => {
  const talk = run('d', 'dev', 'План', [{ at: 1, why: 'dev позвали в обсуждении' }], [], { call: true })
  const work = run('w', 'dev', 'Работа', [{ at: 2, why: 'Запущено вручную, новая сессия: перерыв 9 ч, в прошлой 132 тыс. токенов' }],
    [turn(1, 2, 1000, 0, 0.1, [user('Задача\nВетка test.\nОбсуждение задачи:')], [])], { sessionId: 'S' })
  const [a, b] = sessionsOf([talk, work, ...t5().slice(1, 2)])
  assert.equal(a.entries[0].step, 'Обсуждение')
  assert.match(a.entries[0].reason!, /первый запуск/)
  assert.match(b.entries[0].reason!, /9 ч.*дороже/)
  assert.match(b.entries[0].received!, /описание.*сообщения.*ответы.*ветке/)
  assert.equal(b.entries[1].reason, undefined)
  const legacy = sessionsOf([talk, { ...work, entries: [{ at: 2, why: 'Исполнителем выбран dev' }] }])
  assert.match(legacy[1].entries[0].reason!, /обсуждение шло отдельно/)
})

test('the runs of one session are one record: turns numbered through, an entry per step with its cost', () => {
  const runs = t5(), got = sessionsOf(runs)
  assert.deepEqual(got.map(s => [s.id, s.agent, s.step]), [['S', 'dev', 'К работе, Планирование, В работе'], ['C', 'checker', 'Проверка']])
  const [s, c] = got
  assert.deepEqual(s.turns.map(t => [t.n, t.entry]), [[1, 0], [2, 1], [3, 2], [4, 3]])
  assert.deepEqual(s.entries.map(e => e.label), ['К работе · новая сессия', 'К работе · В обсуждении ответили · сессия продолжена', 'Планирование · сессия продолжена', 'В работе · сессия продолжена'])
  assert.deepEqual(s.entries.map(e => e.usd), [0.2, 0.1, 0.3, 0.8]); assert.deepEqual(s.entries.map(e => e.run), ['r1', 'r1', 'r2', 'r4'])
  near(got.flatMap(x => x.turns).reduce((m, t) => m + t.usd, 0), runs.flatMap(x => x.turns).reduce((m, t) => m + t.usd, 0))
  assert.equal(s.after, undefined); assert.equal(c.after, undefined, 'another agent\'s session replaces nothing')
  assert.deepEqual(runs, t5(), 'the docs stay as they were')
})

test('a session that went at more than one level of thinking says each run its own, and the change', () => {
  const at = (thinking: string) => ({ config: { ...config, thinking }, sessionId: 'S' })
  const step = (n: number, thinking: string) => run(`r${n}`, 'dev', 'Проверка', [{ at: n * MIN, why: 'Запущено вручную' }], [turn(1, n * MIN, 9000, 0, 0.1, [user('проверь')], [text('нет')])], at(thinking))
  const [s] = sessionsOf([step(1, 'Много'), step(2, 'Средне'), step(3, 'Средне')])
  assert.deepEqual(s.entries.map(e => e.thinking), ['Много', 'Средне', 'Средне']); assert.equal(s.config.thinking, 'Много → Средне')
  // one run entered twice: each entry has its own, its config only the last
  const [one] = sessionsOf([run('r', 'dev', 'Ш', [{ at: 0, why: 'Запущено вручную', thinking: 'Мало' }, { at: MIN, why: 'В обсуждении ответили: сессия продолжена', thinking: 'Макс' }], [], at('Макс'))])
  assert.deepEqual(one.entries.map(e => e.thinking), ['Мало', 'Макс']); assert.equal(one.config.thinking, 'Мало → Макс')
})

test('only the resume that found the cache gone is marked cold, with the wait, the tokens and the price', () => {
  assert.deepEqual(sessionsOf(t5())[0].entries.map(e => e.cold), [undefined, undefined, undefined, { tokens: 13000, usd: 0.8, idleMs: 190 * MIN - 1000 }])
})

test('a running step stands in its session before the engine has reported one; a fresh session is a record beside it', () => {
  const live = run('r5', 'dev', 'Выпуск', [{ at: 201 * MIN, why: 'Задача пришла на шаг «Выпуск»: сессия задачи продолжена' }], [], { resumes: 'S', status: 'running' })
  const [s] = sessionsOf([...t5(), live])
  assert.equal(s.status, 'running'); assert.equal(s.entries.length, 5); assert.equal(s.entries[4].status, 'running'); assert.equal(s.entries[3].status, 'ok')
  const anew = run('r6', 'dev', 'Выпуск', [{ at: 201 * MIN, why: 'Задача пришла на шаг «Выпуск», новая сессия: прошлый шаг шёл на другой подписке' }], [], { sessionId: 'N' })
  const got = sessionsOf([...t5(), anew])
  assert.deepEqual(got.map(x => x.id), ['S', 'C', 'N']); assert.equal(got[2].after, 'S')
  assert.equal(got[2].entries[0].label, 'Выпуск · новая сессия: прошлый шаг шёл на другой подписке')
  assert.equal(sessionsOf([...t5(), { ...anew, fresh: true }])[2].after, undefined, 'a session of its own replaces nothing')
})

test('a turn is under way only while its run is: a run cut by a restart of the server keeps the mark in its doc', () => {
  const cut = (status: RunLike['status']) => sessionsOf([run('r', 'dev', 'Ш', [{ at: 0, why: 'Запущено вручную' }], [{ ...turn(1, 0, 0, 0, 0, [user('чини')], []), live: true }], { resumes: 'S', status })])[0].turns[0].live
  assert.equal(cut('running'), true); assert.equal(cut('stopped'), false); assert.equal(cut('failed'), false)
})

const count = (s: string) => s.length
const all = (k: Record<string, number>) => Object.values(k).reduce((a, b) => a + b, 0)
test('the context: every part has its tokens and they add up to the size the model reported', () => {
  const s = sessionsOf(t5())[0], l = ledger(s, count)
  assert.equal(l.exact, true); assert.equal(l.total, 13000); assert.equal(all(l.kinds), 13000)
  assert.deepEqual(l.turns.map(t => [t.size, t.grew]), [[9000, 9000], [9500, 500], [12000, 2500], [13000, 1000]])
  assert.ok(l.system > 0); assert.equal(l.engine, 9000 - l.system - l.turns[0].input[1], 'what is not ours stands under the engine')
  assert.equal(l.turns[0].output[0] + l.turns[0].hidden + l.turns[1].input[0], 500)
})

test('the context after the engine summed it up, and without any measure (Codex)', () => {
  const mk = (sizes: number[]) => sessionsOf([run('r', 'dev', 'Ш', [{ at: 0, why: 'Запущено вручную' }], sizes.map((x, i) => turn(i + 1, i * MIN, x, 0, 0, [user('вопрос')], [text('ответ')])), { sessionId: 'S' })])[0]
  const cut = ledger(mk([9000, 90_000, 20_000]), count)
  assert.deepEqual(cut.turns.map(t => t.from), [undefined, undefined, 90_000]); assert.equal(cut.total, 20_000); assert.equal(all(cut.kinds), 20_000)
  const none = ledger(mk([0, 0]), count)
  assert.equal(none.exact, false); assert.equal(none.total, all(none.kinds)); assert.equal(none.total, 7 + 2 * (6 + 5))
})


const submission = (id: string, agent = 'dev', stepId = 'work') => ({
  id, agent, stepId, step: stepId, taskId: 't', status: 'ok' as const, startedAt: +id, endedAt: +id,
})
const verdict = (id: string) => ({ ...submission(id, 'judge', 'check'), status: 'returned' as const, summary: 'Нет теста' })

test('a return targets the last submission on that step, skipping calls and intervening steps', () => {
  const runs = [submission('1'), submission('2'), { ...submission('3', 'other'), call: true }, submission('4', 'ship', 'release'), verdict('5')]
  const tasks = [{ id: 't', stepId: 'work', log: [{ at: 6, by: 'judge', text: 'Задача ушла на шаг «work» · агент 1 мин' }] }]
  const s = reviewStats(runs, tasks, 'dev', 0)
  assert.deepEqual([...s.byRun.keys()], ['2'])
  assert.equal(s.byRun.get('2')?.reason, 'Нет теста')
  assert.equal(s.returned, 1)
  const judge = reviewStats(runs, tasks, 'judge', 0)
  assert.equal(judge.checked.size, 0)
  assert.equal(judge.returned, 0)
})

test('review decisions are work too: a retry accepts the verdict, a return to review counts against its author', () => {
  const runs = [submission('1'), verdict('2'), submission('3'), submission('4', 'judge', 'check'), submission('5', 'ship', 'release')]
  const accepted = reviewStats(runs, [], 'judge', 0)
  assert.equal(accepted.checked.size, 1)
  assert.equal(accepted.returned, 0)
  assert.equal(accepted.byRun.get('2')?.back, false)
  assert.equal(accepted.byRun.get('4')?.back, false)
  const tasks = [{ id: 't', stepId: 'check', log: [{ at: 6, by: 'u', text: 'переносит на «check»' }] }]
  const revised = reviewStats(runs, tasks, 'judge', 0)
  assert.equal(revised.returned, 1)
  assert.equal(revised.byRun.get('4')?.back, true)
  assert.equal(revised.byRun.get('2')?.back, false)
})

test('human feedback after release overrides acceptance, including a move from Human', () => {
  const runs = [submission('1'), submission('2', 'judge', 'check'), submission('3', 'ship', 'release')]
  for (const text of ['возвращает на доработку', 'переносит на «work»']) {
    const tasks = [{ id: 't', stepId: 'work', log: [{ at: 4, by: 'u', text }], comments: [{ at: 4, by: 'u', text: 'Цвет' }] }]
    const s = reviewStats(runs, tasks, 'dev', 0)
    assert.equal(s.byRun.get('1')?.reason, 'Цвет')
    assert.equal(s.returned, 1)
  }
})

test('one task per author, later acceptance never erases a return and pending work is excluded', () => {
  const runs = [submission('1'), verdict('2'), submission('3'), submission('4', 'judge', 'check'),
    submission('5', 'other'), submission('6', 'judge', 'check'), { ...submission('7'), taskId: 'pending' }]
  const dev = reviewStats(runs, [], 'dev', 0)
  assert.equal(dev.checked.size, 1)
  assert.equal(dev.returned, 1)
  assert.equal(reviewStats(runs, [], 'dev', 3).returned, 1, 'the first return predates this period')
  assert.equal(reviewStats(runs, [], 'dev', 5).checked.size, 0, 'only the other author was reviewed in this period')
  const other = reviewStats(runs, [], 'other', 0)
  assert.equal(other.checked.size, 1)
  assert.equal(other.returned, 0)
})

test('a silent human return does not hide the first recorded reason on a later review', () => {
  const tasks = [{ id: 't', stepId: 'work', log: [{ at: 2, by: 'u', text: 'переносит на «work»' }] }]
  const runs = [submission('1'), submission('3'), verdict('4'), submission('5'), { ...verdict('6'), summary: 'Другая причина' }]
  const s = reviewStats(runs, tasks, 'dev', 0)
  assert.equal(s.returned, 1)
  assert.equal(s.checked.get('t')?.reason, 'Нет теста')
  assert.equal(s.byRun.get('1')?.reason, undefined)
  assert.equal(s.byRun.get('5')?.reason, 'Другая причина')
})

test('a release returning development work leaves the intervening review accepted', () => {
  const runs = [submission('1'), submission('2', 'judge', 'check'), { ...verdict('3'), agent: 'ship', stepId: 'release', step: 'release' }]
  const tasks = [{ id: 't', stepId: 'work', log: [{ at: 4, by: 'ship', text: 'Задача ушла на шаг «work»' }] }]
  assert.equal(reviewStats(runs, tasks, 'judge', 0).checked.get('t')?.back, false)
  assert.equal(reviewStats(runs, tasks, 'dev', 0).returned, 1)
})

test('metrics: finished tasks of the period, sent back by an agent or a person, asked, priced, broken by the mark of a repair', () => {
  const at = (...texts: string[]) => texts.map((text, i) => ({ at: 10 + i, text }))
  const start = 'dev начал работу на шаге «work»', on = 'Задача ушла на шаг «check» · агент 1 мин', end = 'Задача ушла на шаг «Завершено»', ask = 'dev ждёт ответа в обсуждении', carry = 'переносит на «work»'
  const t = (id: string, log: { at: number; text: string }[], more = {}) => ({ id, stepId: 'done', createdAt: 1, updatedAt: 99, costUsd: +id, log, ...more })
  const tasks = [
    t('1', at(start, on, end)),
    t('2', at(start, ask, 'Задача ушла на шаг «Human»', carry, start, on, end)),   // back from a question: nothing was returned
    t('3', at(start, on, carry, start, on, end)),
    t('4', at(start, on, end)), t('5', at(end), { kind: 'epic' }), t('6', at(start), { stepId: 'work' }),
    t('7', [{ at: 3, text: end }]),   // finished before the period, though changed in it
  ]
  const back = countReturns([{ taskId: '4', status: 'returned' }, { taskId: '1', status: 'returned', call: true }, { taskId: '1', status: 'ok' }])
  const m = metrics(tasks, back, 5, 50), ids = (l: { task: { id: string } }[]) => l.map(d => d.task.id).join()
  assert.deepEqual([ids(m.done), ids(m.back), ids(m.asked), m.clean, m.askedShare, m.price], ['1,2,3,4', '3,4', '2', 50, 25, 2.5])
  assert.equal(m.brokenShare, null, 'no repair is marked yet: unknown, not zero')
  const marked = metrics([...tasks, t('8', [], { stepId: 'work', createdAt: 40, fixes: '1' })], back, 5, 50)
  assert.deepEqual([ids(marked.broken), marked.brokenShare, marked.broken[0].fixedBy?.id], ['1', 25, '8'])
  const judge = metrics(tasks, back, 5, 50, { agent: 'judge', tasks: new Set(['2', '3']) })
  assert.deepEqual([ids(judge.done), judge.askedShare], ['2,3', 0], 'an agent answers for its own questions')
  assert.equal(metrics(tasks, back, 50, 90).clean, null)
})
