/**
 * How smoothly things slide out, on the screen of a MacBook (1512×982 at two pixels a point) with a slowed processor: the task
 * sheet, the sidebar over the board and beside it, a dialog. Each is opened and closed several times, and the time between
 * the frames of the way is measured. A way whose usual frame is late fails the walk (let the computer be idle). No model is called.
 * Run: npm run build && node e2e/walk-motion.ts [folder for screenshots]
 * MOTION_BROWSER=webkit Safari's engine; MOTION_SLOW=4 a processor that many times slower (Chromium only); MOTION_TIMES=3 passes;
 * MOTION_ONLY=sheet,dialog only these;
 * MOTION_SCALE=5 more pixels, as for a weaker graphics card;
 * MOTION_CSS='…' styles to try on top; MOTION_ARGS the browser's flags (a graphics card under WSL: MOTION_ARGS='--use-angle=gl-egl
 * --ignore-gpu-blocklist --enable-gpu' GALLIUM_DRIVER=d3d12 LD_LIBRARY_PATH=/usr/lib/wsl/lib); MOTION_LOOSE=1 only measures.
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, webkit, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5853), BASE = `http://localhost:${WEB}`
const SLOW = Number(process.env.MOTION_SLOW ?? 4), TIMES = Number(process.env.MOTION_TIMES ?? 3), safari = process.env.MOTION_BROWSER === 'webkit'
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, LD_LIBRARY_PATH: '', WALK_BUILT: '1', WALK_WEB_PORT: String(WEB), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = safari ? await webkit.launch() : await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell'), args: process.env.MOTION_ARGS?.split(/\s+/) })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1512, height: 982 }, deviceScaleFactor: Number(process.env.MOTION_SCALE ?? 2), colorScheme: 'dark', bypassCSP: true })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(8_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
type Doc = [string, { id: string } & Record<string, unknown>]
const put = (...list: Doc[]) => post('/api/ops', { client: 'e2e', ops: list.map(([table, doc]) => ({ table, op: 'put', id: doc.id, doc })) })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `motion-${name}.png`) }) }
const rows: { way: string; frames: number; p50: number; p95: number; worst: number; late: number }[] = []
/** The frames from the press until the way is over; `first` is what the press itself costs, before anything moves. */
const way = async (press: () => Promise<unknown>, ms: number) => {
  await page.evaluate(ms => { const w = window as unknown as { way: Promise<number[]> }
    w.way = new Promise(ok => { const at: number[] = []
      const go = () => { const t0 = performance.now(); const f = (t: number) => { at.push(t); performance.now() - t0 < ms + 220 ? requestAnimationFrame(f) : ok(at) }; requestAnimationFrame(f) }
      addEventListener('click', go, { once: true, capture: true }) }) }, ms)
  await press()
  const at = await page.evaluate(() => (window as unknown as { way: Promise<number[]> }).way)
  const all = at.slice(1).map((t, i) => ({ d: t - at[i], moving: t - at[0] <= ms }))
  return [all.filter(x => x.moving).map(x => x.d), all.filter(x => !x.moving).map(x => x.d)]
}
const only = process.env.MOTION_ONLY?.split(',')
async function both(name: string, open: () => Promise<unknown>, close: () => Promise<unknown>, ms: [number, number]) {
  if (only && !only.includes(name)) return
  const ways: [string, number[]][] = [[`${name}: open`, []], [`${name}: close`, []], [`${name}: glass comes`, []]]
  for (let i = 0; i <= TIMES; i++) for (const [j, press] of [open, close].entries()) {
    const [d, rest] = await way(press, ms[j]); if (i) { ways[j][1].push(...d); if (!j) ways[2][1].push(...rest) }   // the first pass warms the code and the shaders up
    await page.waitForTimeout(i ? 300 : 600); if (!i) await shot(`${name}-${j ? 'closed' : 'open'}`)
  }
  for (const [w, d] of ways) { const s = d.slice().sort((a, b) => a - b), at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))] * 10) / 10
    const row = { way: w, frames: s.length, p50: at(.5), p95: at(.95), worst: at(1), late: Math.round(s.filter(x => x > 20).length / s.length * 100) }; rows.push(row); console.log(JSON.stringify(row)) }
}
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Аня', password: 'e2e-password-1' })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const task = (i: number, more: Record<string, unknown>): Doc => ['tasks', { id: `t${i}`, projectId: 'p1', flowId: 'f1', key: i, title: `Задача ${i}`, description: 'Кнопка уезжает под клавиатуру. '.repeat(12), priority: 'normal', costUsd: 0, hold: true, createdAt: Date.now(), updatedAt: Date.now(), ...more }]
  await put(['orgs', { id: 'o1', name: 'Org', createdAt: 1 }], ['subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 }],
    ['pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 }],
    ['agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'none', memory: 'none', secrets: [], createdAt: 1 }],
    ['projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 }],
    ['flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
      nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
      edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] }],
    ...Array.from({ length: 60 }, (_, i) => i < 3 ? task(i + 1, { stepId: 'work', state: 'running' }) : task(i + 1, { stepId: i % 2 ? 'in' : 'done', state: i % 2 ? 'queued' : 'done' })))
  await page.goto(BASE); await page.evaluate(() => { localStorage.removeItem('onboarding'); for (const [k, v] of Object.entries({ orgId: 'o1', projectId: 'p1', flowId: 'f1', view: 'flow', openProjects: 'p1' })) localStorage.setItem(k, v) })
  await page.goto(`${BASE}/#/cycle/f1`); await page.reload()
  await page.getByRole('button', { name: 'Доска', exact: true }).first().click(); await page.locator('.run-edge').nth(2).waitFor(); await page.waitForTimeout(1500)
  // drawn by the processor, the app drops its glass by itself (gpu.ts): here it is measured as it is with a graphics card
  await page.evaluate(() => document.documentElement.removeAttribute('data-no-gpu'))
  if (process.env.MOTION_CSS) await page.addStyleTag({ content: process.env.MOTION_CSS })
  if (SLOW > 1 && !safari) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: SLOW })
  const js = (sel: string) => page.evaluate(sel => document.querySelector<HTMLElement>(sel)!.click(), sel)
  const say = (title: string) => `[title^="${title}"]`
  await both('sheet', () => page.locator('.task-row', { hasText: /Задача 2(?!\d)/ }).first().click({ position: { x: 60, y: 30 } }), () => js(`.sheet ${say('Закрыть')}`), [500, 300])
  await both('sidebar over', () => js(say('Развернуть панель')), () => js(`header ${say('Свернуть боковую панель')}`), [260, 260])
  await both('dialog', () => js(say('Новая задача')), () => page.evaluate(() => { document.body.click(); document.querySelector('.scrim')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) }), [260, 170])
  await js(`.pm-dock ${say('Свернуть')}`); await page.waitForTimeout(400); await js(`header ${say('Свернуть')}`); await page.waitForTimeout(400)
  await both('sidebar beside', () => js(`header ${say('Развернуть')}`), () => js(`header ${say('Свернуть')}`), [260, 260])
  console.table(rows)
  // the glass that comes at the end stands still: it is only measured. Before, with no graphics card, every way here but the sidebar beside the board took 33-66 ms a frame
  if (!process.env.MOTION_LOOSE) for (const r of rows) if (!r.way.endsWith('glass comes')) assert.ok(r.p50 < 20, `${r.way}: ${r.p50} ms a frame`)
} catch (e) { console.error(e); await shot('failed'); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGINT'); await new Promise(r => walk.once('exit', r)) }
