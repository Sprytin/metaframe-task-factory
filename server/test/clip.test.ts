import test from 'node:test'
import assert from 'node:assert/strict'
import { land, read, take, write, writeFile, type ClipNode } from '../../src/clip.ts'

const n = (id: string, x: number, data: Record<string, unknown>): ClipNode => ({ id, type: 'stage', position: { x, y: 0 }, data: { kind: 'step', title: id, ...data } })
const nodes = [
  n('in', 0, { kind: 'trigger', channel: 'telegram', secret: 'BOT', allow: '12345', schedule: { mode: 'daily', time: '03:00' } }),
  n('work', 300, { agent: 'dev', skill: 'implement', pinned: true, fresh: true, prompt: 'Дифф' }),
  n('ok', 600, { kind: 'human', person: 'u1' }), n('end', 900, { kind: 'end' }),
]
const edges = [{ source: 'in', target: 'work' }, { source: 'work', target: 'ok' }, { source: 'ok', target: 'end' }]
let k = 0
const id = () => `new${k++}`, mid = { x: 5000, y: 5000 }

test('steps: a copy keeps the settings and the arrows between them, the double stands on free ground in its own cycle', () => {
  const clip = read(write(take({ nodes, edges }, new Set(['in', 'work', 'ok']), 'f1')))!
  const got = land(clip, nodes, 'f1', mid, id), [a, b, c] = got.nodes
  assert.deepEqual(got.nodes.map(x => x.data.title), ['in', 'work', 'ok'], 'no «copy» in the name')
  assert.deepEqual(got.edges, [{ source: a.id, target: b.id }, { source: b.id, target: c.id }])
  assert.deepEqual(b.data, nodes[1].data); assert.equal(c.data.person, 'u1'); assert.equal(a.data.secret, 'BOT')
  assert.ok(got.nodes.every(x => !nodes.some(y => y.id === x.id) && x.position.y >= 100)); assert.equal(b.position.x - a.position.x, 300)
  assert.equal(a.data.disabled, true, 'an entry that brings tasks by itself comes switched off')
  assert.equal(land(clip, [...nodes, ...got.nodes], 'f1', mid, id).nodes[0].position.y, 2 * a.position.y, 'the next double is not on the first one')
})
test('steps: cut and pasted back they are the same steps, in another cycle or once restored they are new', () => {
  const clip = take({ nodes, edges }, new Set(['work']), 'f1', true), rest = nodes.filter(x => x.id !== 'work')
  const back = land(clip, rest, 'f1', mid, id).nodes[0]; assert.equal(back.id, 'work'); assert.deepEqual(back.position, nodes[1].position)
  assert.notEqual(land(clip, nodes, 'f1', mid, id).nodes[0].id, 'work')
  const there = land(clip, [], 'f2', mid, id).nodes[0]; assert.notEqual(there.id, 'work'); assert.ok(Math.abs(there.position.x - 5000) < 200)
})
test('steps: a file has nobody\'s person, secret or chats; a wrong one is refused, unknown fields are dropped', () => {
  const text = writeFile(take({ nodes, edges }, new Set(nodes.map(x => x.id)), 'f1'))
  assert.doesNotMatch(text, /BOT|12345|u1|"f1"/); assert.equal(read(text)!.nodes[1].data.agent, 'dev')
  for (const bad of ['', 'текст', '{}', '{"sdlc":"steps","nodes":[],"edges":[]}', '{"sdlc":"steps","nodes":[{"id":"a"}],"edges":[]}']) assert.equal(read(bad), undefined, bad)
  const odd = read(JSON.stringify({ sdlc: 'steps', nodes: [{ id: 'a', position: { x: 0, y: 0 }, data: { kind: 'weird', title: 5, agent: {}, schedule: { mode: 'x' }, evil: 1 } }], edges: [null, { source: 'a', target: 'gone' }] }))!
  assert.deepEqual(odd.nodes[0].data, { kind: 'step', title: 'Шаг' }); assert.deepEqual(odd.edges, [])
})
test('steps: a large scheme and a long text come back whole, from the clipboard and from a file; so does a half-typed schedule', () => {
  const many = [n('in', -300, { kind: 'trigger', channel: 'cron', schedule: { mode: 'cron', expr: '0 3 *' } }), ...Array.from({ length: 300 }, (_, i) => n(`s${i}`, i * 300, { prompt: 'я'.repeat(30_000) + i }))]
  const clip = take({ nodes: many, edges: [] }, new Set(many.map(x => x.id)), 'f1', true)
  for (const text of [write(clip), writeFile(clip)]) assert.deepEqual(read(text)!.nodes.map(x => x.data), many.map(x => x.data))
})
