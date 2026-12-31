import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../store.ts'
import { addShare, fixShares, planShare } from '../plan-share.ts'
import type { Sub } from '../accounts.ts'

delete process.env.SDLC_SERVER_LOGIN   // the tests' own logins only, not this computer's
const dir = mkdtempSync(join(tmpdir(), 'sdlc-share-'))
const login = (name: string, tier?: string) => {
  mkdirSync(join(dir, name)); writeFileSync(join(dir, name, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'x', ...(tier ? { rateLimitTier: tier } : {}) } }))
  return { id: name, orgId: 'o1', name, provider: 'anthropic', kind: 'plan', configDir: join(dir, name) } as Sub
}
test.after(() => rmSync(dir, { recursive: true, force: true }))

test('a run\'s share of the week and the 5-hour limit is its own usage over what the plan holds', () => {
  const max5 = login('max5', 'default_claude_max_5x')
  assert.deepEqual(planShare(max5, 8.7), { limitPct: 10, weekPct: 0.87 })
  assert.deepEqual(addShare({ limitPct: 1, weekPct: 0.1 }, { limitPct: 2, weekPct: 0.2 }), { limitPct: 3, weekPct: 0.3 })
  assert.equal(planShare(login('pro', 'default_claude_pro'), 8.7), undefined, 'nobody measured it')
  assert.equal(planShare(login('old'), 8.7), undefined)
  assert.equal(planShare({ ...max5, kind: 'api' }, 8.7), undefined, 'a key has no week')
  assert.equal(planShare({ ...max5, provider: 'openai' }, 8.7), undefined)
  assert.equal(planShare({ ...max5, configDir: undefined }, 8.7), undefined)
  assert.equal(planShare(undefined, 8.7), undefined)
})

test('old tasks: the account\'s own movement gives way to the sum of their runs\' shares, once', () => {
  const store = new Store(join(dir, 'data'))
  const put = (t: string, id: string, d: object) => store.put(t as any, { id, ...d } as any, 'o1', 'server')
  put('subscriptions', 'S', login('S', 'default_claude_max_5x')); put('subscriptions', 'K', { orgId: 'o1', name: 'K', provider: 'anthropic', kind: 'api', secretName: 'A' })
  const task = (id: string, d: object) => put('tasks', id, { projectId: 'p1', flowId: 'f1', key: 1, title: id, stepId: 'done', state: 'done', ...d })
  const run = (id: string, taskId: string, usd: number, subscriptionId: string) => put('runs', id, { orgId: 'o1', taskId, agent: 'dev', status: 'ok', usd, subscriptionId, turns: [], entries: [], startedAt: 1 })
  task('t5', { costUsd: 2.74, limitPct: 9 }); run('a', 't5', 0.87, 'S'); run('b', 't5', 0.87, 'S'); run('c', 't5', 1, 'K')   // t5's 9% were the account's
  task('gone', { costUsd: 1, limitPct: 4 }); run('d', 'gone', 1, 'deleted')
  task('key', { costUsd: 1 }); run('e', 'key', 1, 'K')
  assert.equal(fixShares(store), 2)
  const get = (id: string) => store.get('tasks', id) as any
  assert.deepEqual([get('t5').limitPct, get('t5').weekPct], [2, 0.174]); assert.equal((store.get('runs', 'a') as any).weekPct, 0.087); assert.equal((store.get('runs', 'c') as any).weekPct, undefined)
  assert.deepEqual([get('gone').limitPct, get('gone').weekPct, get('key').weekPct], [undefined, undefined, undefined])
  assert.equal(fixShares(store), 0, 'once')
})
