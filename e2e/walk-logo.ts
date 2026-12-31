/**
 * The mark in the top-left corner counts the agents working right now: nothing at 0, the number up to 99,
 * then 1h…9h and 1k; the mark hops, quicker the more agents work. Tasks are put running and held, so no runner or model touches them.
 * Run: node e2e/walk-logo.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5393, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1200, height: 700 }, colorScheme: 'dark', deviceScaleFactor: 2 })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const ops = async (list: { table: string; doc: { id: string } & Record<string, unknown> }[]) => {
  const r = await page.request.post(BASE + '/api/ops', { data: { client: 'e2e', ops: list.map(o => ({ table: o.table, op: 'put', id: o.doc.id, doc: o.doc })) }, headers: { 'x-sdlc': '1' } })
  assert.ok(r.ok(), await r.text())
}
let made = 0
const running = (n: number) => ops(Array.from({ length: n - made }, () => ++made).map(i => ({ table: 'tasks', doc: { id: `t${i}`, projectId: 'p1', flowId: 'f1', key: i, title: `Задача ${i}`, stepId: 'work', hold: true, state: 'running', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 } })))
const corner = page.locator('div:has(> .wordmark) > svg')
try {
  const r = await page.request.post(BASE + '/api/auth/signup', { data: { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' }, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok())
  await ops([{ table: 'orgs', doc: { id: 'o1', name: 'Org', createdAt: 1 } }, { table: 'projects', doc: { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 } },
    { table: 'flows', doc: { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [], edges: [] } }])
  await page.goto(BASE); await page.locator('.wordmark').waitFor()
  assert.equal(await corner.locator('text').count(), 0, 'no number while nobody works')
  if (shots) await page.screenshot({ path: join(shots, 'logo-0.png'), clip: { x: 0, y: 0, width: 240, height: 64 } })
  for (const [n, shown, hop] of [[3, '3', '1.05'], [42, '42', '0.52'], [150, '1h', '0.45'], [1200, '1k', '0.45']] as const) {
    await running(n)
    await corner.locator('text', { hasText: shown }).waitFor({ timeout: 30_000 })
    assert.match(await corner.getAttribute('class') ?? '', /logo-hop/, 'the mark hops while agents work')
    assert.match(await corner.getAttribute('style') ?? '', new RegExp(`--hop: ${hop}s`), `${n} agents hop every ${hop}s`)
    // the count moves as the front frame does, at every moment of a hop, and keeps a field to the frame's edge
    const off = await corner.evaluate(svg => {
      const text = svg.querySelector('text')!, front = svg.querySelector('rect[fill]')!, layers = [front.parentElement!, text.parentElement!]
      const hops = svg.getAnimations({ subtree: true }).filter(a => (a as CSSAnimation).animationName === 'logo-hop'), d = Number(hops[0].effect!.getTiming().duration)
      const ys = [.14, .2, .212, .25, .3, .9].map(k => { hops.forEach(a => { a.pause(); a.currentTime = k * d }); return layers.map(l => new DOMMatrix(getComputedStyle(l).transform).f) })
      hops.forEach(a => a.play())
      return { ys, width: text.getBBox().width }
    })
    assert.ok(off.ys.some(([f]) => f < -2), 'the front frame hops'); for (const [f, t] of off.ys) assert.equal(t, f, 'the count hops with the front frame')
    assert.ok(off.width < 14, `${shown} is ${off.width} of the frame's 18`)
    if (shots) await page.screenshot({ path: join(shots, `logo-${n}.png`), clip: { x: 0, y: 0, width: 240, height: 64 } })
  }
  // folded, the mark stays inside its button
  await page.keyboard.press('Control+Backslash')
  const fold = page.locator('button[title^="Развернуть панель"]'); await fold.waitFor(); await page.waitForTimeout(400); await fold.hover()
  const [b, m] = [await fold.boundingBox(), await fold.locator('svg').boundingBox()]
  assert.ok(b && m && m.x >= b.x && m.y >= b.y && m.x + m.width <= b.x + b.width && m.y + m.height <= b.y + b.height, 'the mark fits its button')
  if (shots) await page.screenshot({ path: join(shots, 'logo-folded.png'), clip: { x: 0, y: 0, width: 60, height: 64 } })
  console.log('WALK_OK')
} finally { await browser.close(); walk.kill('SIGINT') }
