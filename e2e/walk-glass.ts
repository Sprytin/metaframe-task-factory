/**
 * the main action of a page in the window toolbar is Liquid Glass. On the board «Задача» draws as glass in the
 * dark and the light theme, opens a new task by a click and by C, and is only a plus on a narrow screen.
 * Run: node e2e/walk-glass.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5393, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
// WebGL2 in a headless browser comes from SwiftShader
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell'), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  for (const scheme of ['dark', 'light'] as const) {
    const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: scheme })
    await page.addInitScript(t => localStorage.setItem('appearance', t), scheme)
    page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
    const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
    const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
    const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `glass-${scheme}-${name}.png`), clip: { x: 900, y: 0, width: 540, height: 60 } }) }
    if (scheme === 'dark') {
      await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
      await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
      await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
      const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
      await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
        nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
        edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
    } else await post('/api/auth/login', { email: 'e2e@example.com', password: 'e2e-password-1' })
    await page.goto(`${BASE}/#/cycle/f1`); await page.getByRole('button', { name: 'Доска' }).click()
    const add = page.getByTitle('Новая задача (C)')
    await add.and(page.locator('[data-glass-host]')).waitFor()   // the glass button, not its plain stand-in
    await page.locator('[data-glass-host][data-glass-ready]').waitFor()   // its first glass frame is drawn
    // as tall as btnPrimary (h-7) beside it was
    assert.ok(await add.evaluate(e => getComputedStyle(e).height === `${parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.75}px`))
    await add.hover(); await page.waitForTimeout(400); await shot('hover')
    await add.click(); await page.getByPlaceholder('Что нужно сделать').waitFor()
    await page.keyboard.press('Escape'); await page.getByPlaceholder('Что нужно сделать').waitFor({ state: 'detached' })
    await page.mouse.move(10, 500); await page.locator('body').click({ position: { x: 700, y: 600 } }); await page.waitForTimeout(400); await shot('rest')
    await page.keyboard.press('c'); await page.getByPlaceholder('Что нужно сделать').waitFor()
    await page.keyboard.press('Escape')
    // the scheme's «Шаг» is glass too and opens its palette right under itself
    await page.getByRole('button', { name: 'Схема' }).click()
    const step = page.getByTitle('Добавить шаг').and(page.locator('[data-glass-host]'))
    await step.waitFor(); await step.click()
    const menu = page.getByText('Откуда приходят задачи'); await menu.waitFor()
    const s = (await step.boundingBox())!, m = (await menu.boundingBox())!
    assert.ok(m.y > s.y + s.height && m.y < s.y + s.height + 60, `palette at ${m.y}, button ends at ${s.y + s.height}`)
    if (shots) await page.screenshot({ path: join(shots, `glass-${scheme}-step.png`), clip: { x: 1040, y: 0, width: 400, height: 260 } })
    await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Доска' }).click()
    if (scheme === 'dark') {
      await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(300)
      assert.ok(!(await add.getByText('Задача').isVisible()))
      const b = (await add.boundingBox())!; assert.ok(b.width < 40, `narrow: ${b.width}`)
      if (shots) await page.screenshot({ path: join(shots, 'glass-narrow.png'), clip: { x: 190, y: 0, width: 200, height: 60 } })
    }
    await page.close()
  }
  console.log('ok')
} catch (e) { console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
