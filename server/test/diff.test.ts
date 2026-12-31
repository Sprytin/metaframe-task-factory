import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineDiff } from '../../src/diff.ts'

test('lineDiff: both texts can be read back from it; only what changed is marked', () => {
  assert.deepEqual(lineDiff('а\nб\nв\n', 'а\nБ\nв\nг'), [['same', 'а'], ['del', 'б'], ['add', 'Б'], ['same', 'в'], ['add', 'г']])
  assert.deepEqual(lineDiff('', 'а'), [['add', 'а']])
  assert.deepEqual(lineDiff('а\n', 'а'), [['same', 'а']])
  for (const [a, b] of [['1\n2\n3\n4', '2\n4\n5'], ['x\n\ny', '\nx\ny\n\nz'], ['один', 'два\nтри']]) {
    const d = lineDiff(a, b)
    assert.equal(d.filter(l => l[0] !== 'add').map(l => l[1]).join('\n'), a); assert.equal(d.filter(l => l[0] !== 'del').map(l => l[1]).join('\n'), b)
  }
})
