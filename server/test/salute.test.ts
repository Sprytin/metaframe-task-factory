import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KINDS, mix, nextKind } from '../../src/salute.ts'

test('«Принять» bursts with the agents\' emoji mixed into the festive set', () => {
  const l = mix(['👁️', '💩'], 9, () => '🎉')
  assert.deepEqual(l, ['👁️', '🎉', '🎉', '💩', '🎉', '🎉', '👁️', '🎉', '🎉'])
  assert.deepEqual(mix([], 3, () => '✨'), ['✨', '✨', '✨'])
})

test('the kinds of burst go round, none twice in a row', () => {
  const seen = Array.from({ length: KINDS.length * 2 }, nextKind)
  assert.equal(new Set(seen).size, KINDS.length)
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1])
})
