import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newOpus, ownedBy, wholeAgents } from '../agent-fixes.ts'
import { Auth } from '../auth.ts'
import { Store } from '../store.ts'

test('agents become whole once: what the product had put on them goes, what a person set stays', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-fixes-')), store = new Store(dir)
  const put = (id: string, o: object) => store.put('agents', { id, orgId: 'o1', name: id, createdAt: 0, ...o } as any, 'server')
  const limits = { maxTurns: 120, budgetUsd: 8, timeoutMin: 90 }, list = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob'], get = (id: string) => store.get('agents', id) as any
  try {
    put('dev', { tools: list, ...limits, limitsOn: true }); put('own', { tools: ['Read', 'WebSearch'], maxTurns: 7, budgetUsd: 1, timeoutMin: 5 })
    put('half', { tools: list, ...limits, budgetUsd: 3 }); put('pm', { tools: list, ...limits }); put('look', { tools: list, permissions: 'readonly' })
    assert.deepEqual(wholeAgents(store).sort(), ['dev', 'half', 'look'])
    for (const k of ['tools', 'maxTurns', 'budgetUsd', 'timeoutMin']) assert.equal(get('dev')[k], undefined, k)
    assert.deepEqual([get('own').tools, get('own').maxTurns, get('own').timeoutMin], [['Read', 'WebSearch'], 7, 5])
    assert.deepEqual([get('half').tools, get('half').budgetUsd], [undefined, 3], 'a changed limit is a person’s')
    assert.deepEqual([get('pm').tools, get('look').permissions], [list, 'readonly'])
    put('late', { tools: list }); assert.deepEqual(wholeAgents(store), []); assert.deepEqual(get('late').tools, list, 'a list chosen later is a person’s')
  } finally { store.db.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('Opus 5.5 becomes 5.6 once, in the orgs the admins own only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-fixes-')), store = new Store(dir)
  const put = (id: string, orgId: string, model: string) => store.put('agents', { id, orgId, name: id, model, createdAt: 0 } as any, 'server')
  const model = (id: string) => (store.get('agents', id) as any).model
  try {
    const auth = new Auth(store), admin = auth.addUser('admin@x.io', 'A'), mary = auth.addUser('mary@x.io', 'M')
    auth.addMember('mine', admin.id, 'owner'); auth.addMember('hers', mary.id, 'owner'); auth.addMember('hers', admin.id, 'member')
    put('dev', 'mine', 'claude-opus-5-5'); put('ops', 'mine', 'claude-haiku-5-5'); put('mary', 'hers', 'claude-opus-5-5')
    assert.deepEqual([...ownedBy(auth, ['admin@x.io', 'nobody@x.io'])], ['mine'], 'an org the admin is only a member of is not theirs')
    assert.deepEqual(newOpus(store, ownedBy(auth, ['admin@x.io'])), ['dev'])
    assert.deepEqual([model('dev'), model('ops'), model('mary')], ['claude-opus-5-6', 'claude-haiku-5-5', 'claude-opus-5-5'])
    put('back', 'mine', 'claude-opus-5-5'); assert.deepEqual(newOpus(store), []); assert.equal(model('back'), 'claude-opus-5-5', 'chosen later, stays')
  } finally { store.db.close(); rmSync(dir, { recursive: true, force: true }) }
})
