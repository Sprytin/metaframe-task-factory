import test from 'node:test'
import assert from 'node:assert/strict'
import { feedOf } from '../../src/feed.ts'

const MIN = 60_000
const run = (at: number, min: number, status = 'ok', agent = 'dev') => ({ id: `r${at}`, agent, status, entries: [{ at }], turns: [{ at, ms: 1000 }], endedAt: status === 'running' ? undefined : at + min * MIN })
const look = (items: ReturnType<typeof feedOf<string, ReturnType<typeof run>>>) => items.map(x => x.kind === 'branch' ? x.branch : x.kind === 'run' ? x.run.id : x.rows.map(r => r.text + (r.times > 1 ? ` ×${r.times}` : '')))

test('one feed: the freshest first, a run in place of its two log lines, neighbours in one group', () => {
  const log = [
    { at: 0, by: 'u1', text: 'создаёт задачу' },
    { at: 10 * MIN, by: 'dev', text: 'dev начал работу на шаге «В работе»' },
    { at: 30 * MIN, by: 'dev', text: 'dev закончил за 20 мин, $2.12' },
    { at: 30 * MIN + 5, by: 'dev', text: 'Задача ушла на шаг «Проверка»' },
    { at: 31 * MIN, text: 'Лимиты исчерпаны' }, { at: 32 * MIN, text: 'Лимиты исчерпаны' },
  ]
  assert.deepEqual(look(feedOf([{ at: 29 * MIN, branch: 'm1' }, { at: 40 * MIN, branch: 'm2' }], log, [run(10 * MIN, 20)])),
    ['m2', ['Лимиты исчерпаны ×2', 'Задача ушла на шаг «Проверка»'], `r${10 * MIN}`, 'm1', ['создаёт задачу']])
})

test('a log line without its run stays, and another agent\'s run does not hide it', () => {
  const log = [{ at: 10 * MIN, by: 'dev', text: 'dev начал работу на шаге «В работе»' }]
  assert.deepEqual(look(feedOf([], log, [])), [['начал работу на шаге «В работе»']])
  assert.equal(feedOf([], log, [run(10 * MIN, 1, 'ok', 'checker')]).length, 2)
})

test('a message whose clock ran behind stays above the one written before it; a run at work stands where it began', () => {
  assert.deepEqual(look(feedOf([{ at: 50, branch: 'old' }, { at: 20, branch: 'new' }], [], [])), ['new', 'old'])
  assert.deepEqual(look(feedOf([{ at: 20 * MIN, branch: 'm' }], [], [run(10 * MIN, 0, 'running')])), ['m', `r${10 * MIN}`])
})
