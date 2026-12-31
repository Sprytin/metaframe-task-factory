/**
 * «Рантаймы» of an organization with no machine, on a server for people from outside (SDLC_MAX_RUNS=0, as prod), opened at
 * an address of the network as people open it: the page comes once, straight with the frame «Подключите свой первый
 * рантайм», never with «Этот компьютер» or «Создайте проект» on the way; the frame opens the window of onboarding.
 * Run: node e2e/walk-runtimes-empty.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], WEB = 5493, API = 5494, BASE = `http://127.0.0.2:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(API), SDLC_MAX_RUNS: '0', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
await new Promise<void>((ok, no) => { walk.stdout.on('data', d => { said += d; if (said.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(said))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
try {
  for (const [name, viewport] of [['pc', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    const ctx = await browser.newContext({ locale: 'ru-RU', viewport, colorScheme: 'dark' }), page = await ctx.newPage()
    page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
    // asked from the page, at its own address
    await page.goto(BASE)
    const post = (path: string, body: unknown) => page.evaluate(([p, b]) => fetch(p, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json', 'x-sdlc': '1' } }).then(async r => r.ok || await r.text()), [path, body] as const)
    if (name === 'pc') {
      assert.equal(await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' }), true)
      assert.equal(await post('/api/ops', { client: 'e2e', ops: [{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Org', createdAt: 1 } }] }), true)
    } else assert.equal(await post('/api/auth/login', { email: 'e2e@example.com', password: 'e2e-password-1' }), true)
    await page.evaluate(() => localStorage.setItem('view', 'runtimes'))
    // everything the page shows from the reload on, until the frame stands
    const seen = new Set<string>(), frame = page.getByRole('button', { name: /Подключите свой первый рантайм/ })
    await page.reload()
    for (let i = 0; i < 400 && !await frame.count(); i++) { seen.add(await page.evaluate(() => document.body.innerText)); await page.waitForTimeout(20) }
    await frame.waitFor(); await page.waitForTimeout(1500); seen.add(await page.evaluate(() => document.body.innerText))
    for (const text of seen) for (const wrong of ['Этот компьютер', 'Создайте проект', 'Подключите компьютер, и']) assert.ok(!text.includes(wrong), `${name}: «${wrong}» on the way`)
    if (shots) await page.screenshot({ path: join(shots, `empty-${name}.png`) })
    // the window is the one of onboarding: another computer and its system, no container
    await frame.click(); const dialog = page.getByRole('dialog', { name: 'Подключить' })
    await dialog.getByText('Подключить компьютер').waitFor(); await dialog.getByRole('tablist', { name: 'Система' }).waitFor()
    assert.equal(await dialog.getByText('Контейнер здесь').count(), 0)
    await dialog.locator('[data-command]').filter({ hasText: 'curl' }).waitFor(); assert.doesNotMatch(await dialog.locator('[data-command]').innerText(), /\/box/)
    if (shots) await page.screenshot({ path: join(shots, `connect-${name}.png`) })
    await ctx.close()
  }
  console.log('WALK_OK')
} finally { await browser.close(); walk.kill('SIGTERM') }
