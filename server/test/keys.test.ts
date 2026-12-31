import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isKey, projectKey, taskId, taskRef, tasksAt } from '../../src/keys.ts'

test('a task number is one for the page, the agents and MCP: the project\'s key, else made from its name', () => {
  assert.equal(taskId({ name: 'abcdef' }, { key: 5 }), 'ABC-5')
  assert.equal(taskId({ name: 'Демо', key: 'DM' }, { key: 5 }), 'DM-5')
  assert.deepEqual(['Разработка', 'Мой первый проект', 'DataFrame', '— ?', ''].map(name => projectKey({ name })), ['RAZ', 'MPP', 'DF', 'TSK', 'TSK'])
  assert.ok(isKey({ name: 'abcdef' }, 'abc') && isKey({ name: 'abcdef' }, 'T'), 'the number agents wrote before still finds the task')
  assert.ok(!isKey({ name: 'abcdef', key: 'DR' }, 'T') && !isKey({ name: 'abcdef' }, 'DR'))
})

test('a task\'s address: its number, the old id, the key before a rename; projects with one key are never mixed up', () => {
  const t = (id: string, projectId: string, key: number) => ({ id, projectId, key }), tasks = [t('a1', 'a', 41), t('b1', 'b', 41), t('c1', 'c', 41), t('b2', 'b', 7)]
  const a = { id: 'a', name: 'abcdef' }, b = { id: 'b', name: 'Другой', key: 'DR' }, c = { id: 'c', name: 'Абцовый' }
  const at = (ref: string, ps: Parameters<typeof taskRef>[1] = [a, b]) => tasksAt(ref, tasks, ps).found.map(x => x.id)
  assert.equal(taskRef(tasks[0], [a, b]), 'ABC-41')
  assert.deepEqual([at('ABC-41'), at('abc-41'), at('a1'), at('ABC-42'), at('ZZ-41'), at('zzz')], [['a1'], ['a1'], ['a1'], [], [], []])
  const now = { ...a, key: 'NEW', pastKeys: ['ABC'] }
  assert.deepEqual([at('ABC-41', [now, b]), at('NEW-41', [now, b])], [['a1'], ['a1']])
  // the key is shared, now or through the past: the bare number means both, the address made from here on only one
  for (const ps of [[a, b, c], [now, b, c]]) {
    assert.deepEqual(at('ABC-41', ps), ['a1', 'c1']); assert.equal(taskRef(tasks[2], ps), 'ABC-41/c1'); assert.deepEqual(at('ABC-41/c1', ps), ['c1'])
  }
  assert.deepEqual(at('ABC-41/gone', [a, b, c]), [], 'a deleted task is not another one with its number')
})

test('an old link never opens the task of another project that took the key, when its own task is deleted', () => {
  const t = (id: string, projectId: string, key: number) => ({ id, projectId, key })
  const was = { id: 'a', name: 'Новый', key: 'NEW', pastKeys: ['ABC'], lastKey: 42 }, now = { id: 'b', name: 'abcdef' }
  const tasks = [t('a1', 'a', 41), t('b1', 'b', 42), t('b2', 'b', 43)], at = (ref: string) => { const r = tasksAt(ref, tasks, [was, now]); return [r.found.map(x => x.id), r.sure] }
  assert.deepEqual(at('ABC-42'), [['b1'], false], 'NEW-42 was ABC-42 and is deleted: a person is asked')
  assert.deepEqual([at('ABC-42/b1'), at('b1'), at('ABC-43')], [[['b1'], true], [['b1'], true], [['b2'], true]], 'an exact link, and a number the other project never had')
  assert.deepEqual(at('ABC-41'), [['a1'], false], 'the one that took the key is past 41 too')
})
