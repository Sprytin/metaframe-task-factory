/**
 * What an open tab costs, as a new person meets it: the Google sign-in, the onboarding with its promo, then the board, the
 * scheme, a task with an agent at work and the manager's chat. Each screen is left alone and measured: the processor of every process of
 * the browser (% of one core), the memory, the DOM, the requests. A screen that takes too much fails the walk. No model is called.
 * Run: npm run build && node e2e/walk-idle.ts [folder for screenshots]
 * IDLE_MS each screen's measure (8000), IDLE_ONLY=signin,board only these (parts can run at once, a WALK_WEB_PORT each), IDLE_LONG=600000 walks between the pages that long and says how
 * the memory went, IDLE_SLOW=4 a processor that many times slower, IDLE_CHROME a browser of one's own, IDLE_ARGS its flags.
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5843), BASE = `http://localhost:${WEB}`
const MS = Number(process.env.IDLE_MS ?? 8000), LONG = Number(process.env.IDLE_LONG ?? 0), SLOW = Number(process.env.IDLE_SLOW ?? 1), only = process.env.IDLE_ONLY?.split(',')
const env: NodeJS.ProcessEnv = { ...process.env, WALK_BUILT: '1', WALK_WEB_PORT: String(WEB), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_VOICE: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_', FAKE_SLEEP: '3600000',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), SDLC_CODEX_BIN: join(root, 'server/test/fake-codex.mjs') }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: process.env.IDLE_CHROME ?? (v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell')), args: process.env.IDLE_ARGS?.split(' ') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(20_000)
const want = (s: string) => !only || only.includes(s)
let asked = 0; page.on('request', () => { asked++ })
const whole = await browser.newBrowserCDPSession(), tab = await page.context().newCDPSession(page)
await tab.send('Performance.enable'); await tab.send('HeapProfiler.enable')
if (SLOW > 1) await tab.send('Emulation.setCPUThrottlingRate', { rate: SLOW })
type Proc = { type: string; id: number; cpuTime: number }
const procs = async () => (await whole.send('SystemInfo.getProcessInfo')).processInfo as Proc[]
const pss = (id: number) => { try { return Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${id}/smaps_rollup`, 'utf8'))![1]) / 1024 } catch { return 0 } }
const counts = async () => { await tab.send('HeapProfiler.collectGarbage'); return Object.fromEntries((await tab.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value])) }
type Row = { screen: string; cpu: number; renderer: number; gpu: number; mb: number; heap: number; nodes: number; listeners: number; requests: number; layouts: number }
const rows: Row[] = []
async function measure(screen: string, ms = MS): Promise<Row | undefined> {
  if (!want(screen) && screen !== 'promo-end') return
  await page.mouse.move(2, 2); await page.waitForTimeout(1500)
  if (shots) await page.screenshot({ path: join(shots, `idle-${screen}.png`) })
  const m0 = await counts(), p0 = await procs(), t0 = performance.now(), a0 = asked
  await page.waitForTimeout(ms)
  const p1 = await procs(), dt = (performance.now() - t0) / 1000, a1 = asked, m1 = await counts()
  const of = (type?: string) => Math.round(p1.filter(p => !type || p.type === type).reduce((s, p) => s + p.cpuTime - (p0.find(q => q.id === p.id)?.cpuTime ?? 0), 0) / dt * 1000) / 10
  const row = { screen, cpu: of(), renderer: of('renderer'), gpu: of('GPU'), mb: Math.round(p1.reduce((s, p) => s + pss(p.id), 0)), heap: Math.round(m1.JSHeapUsedSize / 1e5) / 10, nodes: m1.Nodes, listeners: m1.JSEventListeners, requests: a1 - a0, layouts: m1.LayoutCount - m0.LayoutCount }
  rows.push(row); console.log(JSON.stringify(row)); return row
}
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (...list: [string, { id: string } & Record<string, unknown>][]) => post('/api/ops', { client: 'e2e', ops: list.map(([table, doc]) => ({ table, op: 'put', id: doc.id, doc })) })
const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
try {
  if (want('signin')) {
    // the sign-in of a server for people from outside; Google itself is not asked
    await page.route('**/api/auth/status', r => r.fulfill({ json: { users: true, google: true } }))
    await page.goto(BASE); await page.getByText('Войти через Google').waitFor(); await page.waitForTimeout(2500); await measure('signin')
    await page.unroute('**/api/auth/status')
  }

  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Аня', password: 'e2e-password-1' })
  if (want('team')) { await page.goto(BASE); await page.getByLabel('Название организации').waitFor(); await measure('team') }
  // the later steps are opened by the mark the onboarding keeps for a reload
  await put(['orgs', { id: 'o0', name: 'Аня', createdAt: 1 }], ['projects', { id: 'p0', orgId: 'o0', name: 'Мой проект', key: 'MY', createdAt: 1 }])
  const step = async (s: string) => { await page.goto(BASE); await page.evaluate(s => { localStorage.setItem('orgId', 'o0'); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId: 'o0', projectId: 'p0', step: s })) }, s); await page.reload() }
  for (const s of ['models', 'runtime', 'cycles', 'task']) if (want(s)) { await step(s); await page.locator('.onboard').waitFor(); await measure(s) }
  if (want('promo')) {
    await step('tour'); await page.locator('.promo').waitFor(); await measure('promo', 25_000)
    await page.locator('.promo[data-at=turn] .cta.go').waitFor({ timeout: 120_000 }); await measure('promo-end')
  }
  if (!only || only.some(s => ['board', 'board-work', 'task-work', 'scheme', 'manager'].includes(s)) || LONG) await work()

  async function work() {
    // an organization at work: 60 tasks, three of them with an agent, one of the three really runs (the fake engine)
    await put(['orgs', { id: 'o1', name: 'Org', createdAt: 1 }], ['subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 }],
      ['pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 }],
      ['agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'none', memory: 'none', secrets: [], createdAt: 1 }],
      ['projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 }])
    const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
    await put(['flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
      nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
      edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] }])
    const task = (i: number, more: Record<string, unknown>): [string, { id: string } & Record<string, unknown>] => ['tasks', { id: `t${i}`, projectId: 'p1', flowId: 'f1', key: i, title: `Задача ${i}`, priority: 'normal', costUsd: 0, createdAt: Date.now(), updatedAt: Date.now(), ...more }]
    await put(...Array.from({ length: 57 }, (_, i) => task(i + 4, { stepId: i % 2 ? 'in' : 'done', state: i % 2 ? 'queued' : 'done', hold: true })))
    await page.goto(BASE); await page.evaluate(() => { localStorage.removeItem('onboarding'); for (const [k, v] of Object.entries({ orgId: 'o1', projectId: 'p1', flowId: 'f1', view: 'flow', openProjects: 'p1' })) localStorage.setItem(k, v) })
    await page.goto(`${BASE}/#/cycle/f1`); await page.reload()
    const board = async () => { await click('Доска'); await page.locator('[data-drop]').first().waitFor() }
    await board(); await measure('board')
    await put(task(1, { stepId: 'work', state: 'queued' }), task(2, { stepId: 'work', state: 'running', hold: true }), task(3, { stepId: 'work', state: 'running', hold: true }))
    await page.locator('.run-edge').nth(2).waitFor(); await measure('board-work')
    const open = async () => { await page.locator('.task-row', { hasText: /Задача 1(?!\d)/ }).first().click(); await page.getByTitle('Удалить задачу').waitFor() }
    await open(); await measure('task-work'); await page.keyboard.press('Escape')
    await click('Схема'); await page.locator('.react-flow__node').first().waitFor(); await measure('scheme')
    await board(); await page.getByPlaceholder('Написать менеджеру').click(); await measure('manager')

    if (LONG) {
      const end = Date.now() + LONG, half = Date.now() + LONG / 2
      for (let i = 0, next = 0; Date.now() < end; i++) {
        if (Date.now() < half) { await board(); await open(); await page.waitForTimeout(500); await page.keyboard.press('Escape'); await click('Список'); await click('Схема'); await page.waitForTimeout(500) } else await page.waitForTimeout(1000)
        if (Date.now() > next) { next = Date.now() + LONG / 10; const m = await counts(); console.log(JSON.stringify({ left: Math.round((end - Date.now()) / 1000), walks: i, heap: Math.round(m.JSHeapUsedSize / 1e5) / 10, nodes: m.Nodes, listeners: m.JSEventListeners, mb: Math.round((await procs()).reduce((s, p) => s + pss(p.id), 0)), requests: asked })) }
      }
    }
  }
  console.table(rows)
  // before the glass was made cheap, with no graphics card: signin 91, cycles 16, board-work 92, task-work 108; a slowed or a busy computer is only measured
  const most: Record<string, number> = { signin: 45, cycles: 8, task: 8, board: 8, 'board-work': 60, 'task-work': 55 }
  if (SLOW === 1) for (const r of rows) assert.ok(r.cpu <= (most[r.screen] ?? 100), `${r.screen} left alone takes ${r.cpu}% of a processor core`)
} catch (e) { console.error(e); if (shots) await page.screenshot({ path: join(shots, 'idle-failed.png') }); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGINT'); await new Promise(r => walk.once('exit', r)) }
