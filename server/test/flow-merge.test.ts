import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeShape, same } from '../../src/flow-merge.ts'

const n = (id: string, data: Record<string, unknown> = {}, x = 0) => ({ id, position: { x, y: 0 }, data: { title: id, ...data } })
const e = (source: string, target: string) => ({ id: `${source}-${target}`, source, target })
const base = { nodes: [n('a'), n('b'), n('c')], edges: [e('a', 'b'), e('b', 'c')] }

test('canvas: a step added elsewhere stays when this canvas has no edit, and when it has one', () => {
  const theirs = { nodes: [...base.nodes.slice(0, 2), n('t'), n('c', {}, 300)], edges: [e('a', 'b'), e('b', 't'), e('t', 'c')] }
  assert.ok(same(new Set(mergeShape(base, base, theirs).nodes.map(x => x.id)).size, 4))
  const mine = { ...base, nodes: [n('a', { title: 'мой' }), base.nodes[1], n('c', { agent: 'dev' })] }
  const got = mergeShape<any, any>(base, mine, theirs), by = (id: string) => got.nodes.find(x => x.id === id)
  assert.equal(by('a').data.title, 'мой'); assert.equal(by('c').data.agent, 'dev'); assert.equal(by('c').position.x, 300); assert.ok(by('t'))
  assert.deepEqual(got.edges.map(x => x.id).sort(), ['a-b', 'b-t', 't-c'])
})
test('canvas: what either side deleted is gone, with its arrows; mine wins on one field', () => {
  const mine = { nodes: [base.nodes[0], base.nodes[1]], edges: [e('a', 'b')] }, theirs = { nodes: [n('a', { title: 'их' }), base.nodes[2]], edges: [e('a', 'c')] }
  const got = mergeShape(base, mine, theirs); assert.deepEqual([got.nodes.map(x => x.id), got.edges], [['a'], []]); assert.equal(got.nodes[0].data.title, 'их')
  assert.equal(mergeShape(base, { ...base, nodes: [n('a', { title: 'мой' })] }, theirs).nodes[0].data.title, 'мой')
  assert.ok(same({ a: 1, b: undefined }, { a: 1 })); assert.ok(!same({ a: 1 }, { a: 1, b: 0 }))
})
test('canvas: the arrows of a fork keep their order, the first one is where tasks go by themselves', () => {
  const shape = (...to: string[]) => ({ nodes: base.nodes, edges: to.map(t => e('a', t)) })
  const order = (was: string[], mine: string[], theirs: string[]) => mergeShape(shape(...was), shape(...mine), shape(...theirs)).edges.map(x => x.target).join('')
  assert.equal(order(['c'], ['c'], ['b', 'c']), 'bc', 'theirs put the first one back')
  assert.equal(order(['c'], ['b', 'c'], ['c']), 'bc', 'I put it back')
  assert.equal(order(['b', 'c'], ['b', 'c'], ['c', 'b']), 'cb', 'theirs turned them')
  assert.equal(order(['b', 'c'], ['c', 'b'], ['b', 'c']), 'cb', 'I turned them')
  assert.equal(order(['b'], ['b', 'c'], ['b', 'a']), 'bca', 'both added: the first one stays first')
  assert.equal(order(['b', 'c'], ['b', 'c', 'a'], ['c']), 'ca', 'theirs deleted the first one')
})
