/**
 * The first screen of a new person on a slow, far connection: the loading screen of index.html shows at once,
 * before the UI has come; the sign-in and the set-up come in the first file of the UI and the app follows in its own.
 * The promo of the onboarding has its screens by the time it plays.
 * On a reload «Нет цикла» and «Создайте проект» never flash under the loading screen while the database answers.
 * Built UI, as people get it. Run: npm run build && node e2e/walk-first-paint.ts
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname
const entry = readFileSync(join(root, 'dist/index.html'), 'utf8').match(/src="\/(assets\/index-[^"]+\.js)"/)![1]
const kb = Math.round(statSync(join(root, 'dist', entry)).size / 1024)
assert.ok(kb < 800, `the first file of the UI is ${kb} KB: the app went into it again`)   // 1335 KB with the app in it

const WEB = 5653, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_BUILT: '1', WALK_WEB_PORT: String(WEB), SDLC_USAGE: 'off', SDLC_MODELS: 'off' }
delete env.SDLC_SERVER_LOGIN
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
try {
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 800 }, colorScheme: 'dark' })
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  // far away and slow: 400 ms each way, 200 KB/s
  await (await page.context().newCDPSession(page)).send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 200_000, uploadThroughput: 100_000 })
  const t = Date.now(); void page.goto(BASE, { waitUntil: 'commit' })
  // never a bare page: the loading screen of index.html shows before the UI has come, and goes when the set-up is up
  await page.locator('#boot .mark').waitFor({ timeout: 5_000 })
  const before = Date.now() - t
  assert.equal(await page.evaluate(() => document.querySelector('#root')!.childElementCount), 0, 'the UI came before the loading screen showed')
  await page.waitForTimeout(2500)
  await page.screenshot({ path: join(process.env.SDLC_RUN_DIR ?? '/tmp', 'first-paint-boot.png') })
  const boot = page.locator('#boot')
  await page.getByLabel('Имя').waitFor({ timeout: 30_000 })
  await boot.waitFor({ state: 'hidden', timeout: 2_000 })
  console.log(`the loading screen in ${(before / 1000).toFixed(1)} s, the sign-up in ${((Date.now() - t) / 1000).toFixed(1)} s`)
  // the account is made, the page waits for the server again: the form stays or the loading screen, never a bare page
  await page.getByLabel('Имя').fill('Аня'); await page.getByLabel('Почта').fill('e2e@example.com'); await page.getByLabel('Пароль').fill('e2e-password-1')
  await page.evaluate(() => {
    const w = window as unknown as { bare: number }; w.bare = 0
    const look = () => {
      const b = document.getElementById('boot')!
      if (!document.querySelector('#root input') && (b.hidden || b.classList.contains('out'))) w.bare++
      requestAnimationFrame(look)
    }
    look()
  })
  const sent = Date.now(); await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  await page.getByLabel('Название организации').waitFor({ timeout: 30_000 })
  assert.equal(await page.evaluate(() => (window as unknown as { bare: number }).bare), 0, 'a bare page after «Создать аккаунт»')
  await boot.waitFor({ state: 'hidden', timeout: 2_000 })
  assert.equal(await boot.evaluate(e => getComputedStyle(e).display), 'none', 'the loading screen goes on playing under the set-up')
  console.log(`the set-up ${((Date.now() - sent) / 1000).toFixed(1)} s after «Создать аккаунт»`)
  console.log(`first file ${kb} KB`)
  // the set-up takes a while before the promo: its screens come meanwhile, so it never plays with pieces missing
  const shots = await page.evaluate(async () => {
    const n = () => performance.getEntriesByType('resource').filter(e => /\/assets\/[^/]+\.webp$/.test(e.name) && (e as PerformanceResourceTiming).responseEnd > 0).length
    for (const end = performance.now() + 12_000; performance.now() < end && n() < 34;) await new Promise(r => setTimeout(r, 200))
    return n()
  })
  const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
  for (const [table, doc] of [['orgs', { id: 'o1', name: 'Org', createdAt: 1 }], ['projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 }]] as const)
    await post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
  await page.evaluate(() => { localStorage.setItem('orgId', 'o1'); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId: 'o1', projectId: 'p1', step: 'tour' })) })
  await page.reload(); await page.locator('.promo .slab.up').waitFor({ timeout: 30_000 })
  const missing = await page.evaluate(async () => {
    return [...document.querySelectorAll<HTMLImageElement>('.promo img')].filter(i => !i.complete || !i.naturalWidth).map(i => i.src.split('/').pop())
  })
  await page.screenshot({ path: join(process.env.SDLC_RUN_DIR ?? '/tmp', 'first-paint-promo.png') })
  // no round glow behind the mark, on the loading screen and in the promo: its edge showed as a circle
  assert.deepEqual(await page.evaluate(() => ['#boot .mark', '.promo .lockup .mark'].map(q => getComputedStyle(document.querySelector(q)!, '::before').content)), ['none', 'none'])
  assert.deepEqual(missing, [], `the promo plays with ${missing.length} screens not loaded (${shots} came during the set-up)`)
  // a project with no cycle says so; with one, a reload never says it, not for a frame
  await page.evaluate(() => { localStorage.removeItem('onboarding'); localStorage.setItem('projectId', 'p1') })
  await page.reload(); await page.getByText('Создайте проект —').waitFor(); await page.getByText('Нет цикла').waitFor()
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'flows', op: 'put', id: 'f1', doc: { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [], edges: [] } }] })
  const title = page.locator('header').getByText('Разработка'); await title.waitFor()
  await page.addInitScript(() => {
    const w = window as unknown as { flashed: string[] }; w.flashed = []
    new MutationObserver(() => { for (const t of ['Создайте проект —', 'Нет цикла']) if (document.getElementById('root')?.textContent?.includes(t)) w.flashed.push(t) }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  for (let i = 0; i < 3; i++) {
    await page.reload(); await title.waitFor(); await boot.waitFor({ state: 'hidden' })
    assert.deepEqual(await page.evaluate(() => (window as unknown as { flashed: string[] }).flashed), [], 'an empty state flashed under the loading screen')
  }
  assert.deepEqual(errors, [])
  console.log('walk-first-paint: ok')
} finally { await browser.close(); walk.kill('SIGTERM') }
