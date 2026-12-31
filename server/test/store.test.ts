// The document store: changes reach listeners only once they are committed; finds by a field stay inside an org.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, type Change } from '../store.ts'

const withStore = (fn: (s: Store) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-store-'))
  try { fn(new Store(dir)) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('store: a transaction tells its changes after COMMIT, a rolled-back one tells nothing', () => withStore(s => {
  const heard: Change[] = []
  s.onChange(c => heard.push(c))
  s.tx(() => {
    s.put('tasks', { id: 't1', title: 'a' }, 'o1')
    s.tx(() => s.put('tasks', { id: 't2', title: 'b' }, 'o1'))   // a nested one joins the outer
    assert.equal(heard.length, 0, 'nothing is told before the commit')
  })
  assert.deepEqual(heard.map(c => c.id), ['t1', 't2'])
  heard.length = 0
  assert.throws(() => s.tx(() => { s.put('tasks', { id: 't3', title: 'c' }, 'o1'); s.delete('tasks', 't1'); throw new Error('boom') }), /boom/)
  assert.equal(heard.length, 0, 'a rolled-back write reaches no listener')
  assert.equal(s.get('tasks', 't3'), undefined); assert.ok(s.get('tasks', 't1'))
  s.put('tasks', { id: 't4', title: 'd' }, 'o1')
  assert.deepEqual((heard as Change[]).map(c => c.id), ['t4'], 'outside a transaction a write is told at once')
}))

test('store: find by a field (dotted too), within one org only, newest first', () => withStore(s => {
  s.put('tasks', { id: 'a', parentId: 'p', source: { ref: 'r1' } }, 'o1')
  s.put('tasks', { id: 'b', parentId: 'p' }, 'o1')
  s.put('tasks', { id: 'c', parentId: 'p' }, 'o2')
  assert.deepEqual(s.find('tasks', 'parentId', 'p', 'o1').map(d => d.id), ['b', 'a'])
  assert.deepEqual(s.find('tasks', 'parentId', 'p', undefined), [], 'no org, no documents: never all orgs')
  assert.deepEqual(s.find('tasks', 'parentId', undefined, 'o1'), [])
  assert.deepEqual(s.find('tasks', 'source.ref', 'r1', 'o1').map(d => d.id), ['a'])
  assert.match(String((s.db.prepare(`EXPLAIN QUERY PLAN SELECT data FROM docs WHERE tbl = 'runs' AND org_id = 'o1' AND json_extract(data, '$.taskId') = 'x'`).all() as any[])[0].detail), /docs_task/)
  assert.throws(() => s.find('tasks', "x') OR 1=1 --", 'p', 'o1'))
}))
