import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LIFT, setFavicon, STEP, upLayer, VIEW } from '../../src/favicon.ts'

test('the tab icon lifts its layers in turn, back first, a pose Chrome has time to show, and rests less as more agents work', () => {
  const run = (n: number, steps: number) => Array.from({ length: steps }, (_, i) => upLayer((i + .5) * STEP, n))
  assert.deepEqual(run(1, 7), [0, 1, 2, -1, -1, -1, 0])
  assert.deepEqual(run(3, 5), [0, 1, 2, -1, 0])
  assert.deepEqual(run(12, 4), [0, 1, 2, 0])
})

test('every pose of the tab icon leaves the outer pixels of its square clear, the lifted back layer too, and the still icon has the same view', () => {
  const svg = readFileSync(new URL('../../public/favicon.svg', import.meta.url), 'utf8')
  assert.ok(svg.includes(`viewBox="${VIEW.join(' ')} ${VIEW[2]}"`))
  const a = -Math.PI / 18, px = VIEW[2] / 32, [vx, vy, vs] = [VIEW[0] + px, VIEW[1] + px, VIEW[2] - 2 * px]
  // rect x, y, 18×18, radius 5, half the stroke: a rounded rect is its inner rect grown by a disc
  for (const [x, y, half] of [[3, 3, 1], [6, 6, 1], [9, 9, 0]]) for (const lift of [0, LIFT]) {
    const pts = [[x + 5, y + 5 + lift], [x + 13, y + 5 + lift], [x + 5, y + 13 + lift], [x + 13, y + 13 + lift]]
      .map(([px, py]) => [16 + (px - 16) * Math.cos(a) - (py - 16) * Math.sin(a), 16 + (px - 16) * Math.sin(a) + (py - 16) * Math.cos(a)])
    const g = 5 + half
    assert.ok(Math.min(...pts.map(p => p[1])) - g >= vy && Math.min(...pts.map(p => p[0])) - g >= vx, `rect ${x} lift ${lift} top/left`)
    assert.ok(Math.max(...pts.map(p => p[1])) + g <= vy + vs && Math.max(...pts.map(p => p[0])) + g <= vx + vs, `rect ${x} lift ${lift} bottom/right`)
  }
})

// a canvas on the GPU is read back only after all the page draws: the whole page stood still at every pose
test('the tab icon is drawn off the GPU', () => {
  const page = globalThis as { document?: unknown }, had = page.document
  let asked: unknown
  page.document = { querySelector: () => ({ href: '/favicon.svg' }), createElement: () => ({ getContext: (_: string, how: unknown) => { asked = how; return null } }) }
  try { setFavicon(1) } finally { page.document = had }
  assert.deepEqual(asked, { willReadFrequently: true })
})
