/**
 * The limits over the person in the sidebar: a chip a plan, its name over its tighter window or what stops it; a press opens the full
 * meters upward in the usual menu, folded too. No model is called.
 * Run: node e2e/walk-limits.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5433, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5434', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 760 }, colorScheme: 'dark', deviceScaleFactor: 2 })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), clip: { x: 0, y: 300, width: 560, height: 460 } }) }
const H = 3_600_000, now = Date.now()
const plan = (id: string, name: string, provider: string, l5: number, lw: number, order: number) => put('subscriptions', { id, orgId: 'o1', name, provider, kind: 'plan', models: [], demo: true,
  limit5h: l5, limitWeek: lw, reset5hAt: now + H / 2, resetWeekAt: now + 50 * H, usageAt: now, order, createdAt: order })
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', demo: true, createdAt: 1 })   // only a demo organization's accounts take limits from a client
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await plan('s1', 'Claude Мария', 'anthropic', 20, 64, 1); await plan('s2', 'Claude мой', 'anthropic', 88, 41, 2); await plan('s3', 'ChatGPT', 'openai', 0, 7, 3); await plan('s4', 'ChatGPT рабочий', 'openai', 60, 70, 4)
  await page.goto(BASE)
  const chips = page.getByRole('button', { name: 'Остатки лимитов' }), menu = page.getByRole('menu', { name: 'Остатки лимитов' })
  await chips.getByText('60%', { exact: true }).waitFor()   // at rest: the roomiest plan that can run, not the exhausted one
  assert.equal(await menu.count(), 0, 'nothing hangs open')
  // a plan nobody signed in to is a dot on the ring, never a «0%» over the others
  await put('subscriptions', { id: 's5', orgId: 'o1', name: 'Claude без входа', provider: 'anthropic', kind: 'plan', models: [], order: 5, createdAt: 5 })
  await chips.locator('[data-stopped]').waitFor()
  assert.match(await chips.getAttribute('title') ?? '', /^ChatGPT рабочий: 60%\nClaude без входа: Нет входа$/)   // the figure is the best plan's, the one without sign-in apart
  await page.mouse.move(900, 400); await shot('limits')
  await chips.hover(); await menu.getByText(/^Исчерпан до /).waitFor()   // a hover slides the plans out
  for (const n of ['Claude Мария', 'Claude мой', 'ChatGPT', 'ChatGPT рабочий']) { const el = menu.getByText(n, { exact: true }); assert.ok(await el.evaluate(e => e.scrollWidth <= e.clientWidth), `${n} whole`) }
  const box = await menu.boundingBox(), at = await chips.boundingBox()
  assert.ok(box && at && box.y + box.height <= at.y, 'the menu opens upward')
  await shot('limits-menu')
  await page.mouse.move(900, 400); await menu.waitFor({ state: 'detached' })   // and goes when the pointer leaves
  await chips.click(); await page.mouse.move(900, 400); await page.waitForTimeout(400); await menu.waitFor()   // a press keeps it
  // folded, the same button and menu
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+\\')
  await chips.click(); await menu.getByText('Claude Мария').waitFor(); await shot('limits-rail')
  await menu.getByRole('menuitem', { name: 'Подписки' }).click()
  await page.getByText('Пример').first().waitFor()   // the page of the accounts
  console.log('walk-limits: ok')
} finally { await browser.close(); walk.kill() }
