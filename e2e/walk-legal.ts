/**
 * «Правила» and «Приватность» of a server that names its keeper: open without signing in, with the keeper's name and «Черновик»; linked from
 * both sign-in screens and the profile, whose menu and page name the live version. Dark and light, desktop and phone: nothing sticks out sideways, the last line is reached.
 * Then the same server without a keeper: no pages, no links, the sign-in with Google as it was.
 * Run: node e2e/walk-legal.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5395, BASE = `http://localhost:${WEB}`
const KEEPER = { SDLC_LEGAL_NAME: 'Ann Lee', SDLC_LEGAL_COUNTRY: 'Латвия', SDLC_LEGAL_EMAIL: 'ann@example.com' }
const up = async (keeper: Record<string, string>) => {
  const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, ...keeper, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5396', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
  return walk
}
const down = async () => { const gone = new Promise(r => walk.once('exit', r)); walk.kill('SIGTERM'); await gone }
let walk = await up(KEEPER)
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
/** Both links are there and lead to their pages, in a tab of their own. */
async function linked(page: Page, names: [string, string]) {
  for (const [i, title] of ['Правила', 'Приватность'].entries()) {
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: names[i] }).nth(names[0] === names[1] ? i : 0).click()])
    await tab.getByRole('heading', { name: title }).waitFor(); await tab.close()
  }
}
try {
  const anyone = await browser.newContext({ locale: 'ru-RU' }), api = anyone.request, headers = { 'x-sdlc': '1' }
  assert.ok((await api.post(`${BASE}/api/auth/signup`, { data: { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' }, headers })).ok())
  assert.ok((await api.post(`${BASE}/api/ops`, { data: { client: 'e2e', ops: [{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Org', createdAt: 1 } }] }, headers })).ok())
  const signedIn = await anyone.storageState()
  await Promise.all((['dark', 'light'] as const).flatMap(theme => ([['pc', 1120, 840], ['phone', 390, 844]] as const).map(async ([size, width, height]) => {
    const open = async (storageState?: typeof signedIn) => {
      const c = await browser.newContext({ locale: 'ru-RU', viewport: { width, height }, reducedMotion: 'reduce', storageState }); c.setDefaultTimeout(10_000)
      await c.addInitScript(t => localStorage.setItem('appearance', t), theme)
      const page = await c.newPage(); page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); return page
    }
    const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${size}-${theme}-${name}.png`) }) }
    const page = await open()
    for (const [path, title, last] of [['terms', 'Правила', 'Споры'], ['privacy', 'Приватность', 'Удаление']] as const) {
      await page.goto(`${BASE}/${path}`); await page.getByRole('heading', { name: title }).waitFor()
      await page.getByText('Черновик').waitFor()
      await page.getByText(/Ann Lee, Латвия.*ann@example\.com/).first().waitFor()
      assert.equal(await page.evaluate(() => document.querySelector('main')!.parentElement!.scrollWidth - innerWidth) <= 0, true, 'nothing sticks out')
      const toggle = (await page.getByRole('button', { name: 'Приватность' }).boundingBox())!
      assert.ok(toggle.x + toggle.width <= width - 20, 'the switch keeps the page margin')
      await shot(page, path)
      await page.getByText(last, { exact: true }).scrollIntoViewIfNeeded(); assert.ok(await page.getByText(last, { exact: true }).isVisible())
      await shot(page, `${path}-end`)
    }
    await page.getByRole('button', { name: 'Правила' }).click(); await page.getByRole('heading', { name: 'Правила' }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/terms')

    await page.goto(BASE); await page.getByRole('heading', { name: 'Вход' }).waitFor(); await shot(page, 'login-password'); await linked(page, ['Правила', 'Приватность'])
    await page.route('**/api/auth/status', r => r.fulfill({ json: { users: true, google: true, legal: { name: 'Ann Lee', country: 'Латвия', email: 'ann@example.com' } } }))   // prod's only way in
    await page.reload(); await page.getByText('Войти через Google').waitFor(); await page.waitForTimeout(1200); await shot(page, 'login'); await linked(page, ['Правила', 'Приватность'])
    await page.context().close()

    const mine = await open(signedIn)
    await mine.addInitScript(() => localStorage.setItem('orgId', 'o1'))
    await mine.goto(BASE); await mine.getByTitle(/E2E/).or(mine.getByText('E2E', { exact: true })).last().click()
    await mine.getByRole('menu', { name: 'Профиль' }).getByText(/^Версия \d/).waitFor(); assert.ok(await mine.getByText(/^Версия \d/).evaluate(e => e.scrollWidth <= e.clientWidth), 'the version is not cut'); await mine.waitForTimeout(300); await shot(mine, 'menu')   // the live version, ABC-220
    const menu = (await mine.getByRole('menu', { name: 'Профиль' }).boundingBox())!, person = (await mine.getByRole('button', { name: /^Профиль/ }).boundingBox())!
    assert.ok(menu.y >= 0 && menu.y + menu.height <= person.y, `the menu stands over the person, also once the version has come: ${menu.y + menu.height} > ${person.y}`)
    await mine.getByRole('menuitem', { name: 'Мой аккаунт' }).click(); await mine.getByText('Выйти из аккаунта').waitFor(); await mine.getByText('Версия', { exact: true }).waitFor()
    await shot(mine, 'profile'); await linked(mine, ['Открыть', 'Открыть'])
    await mine.context().close()
  })))
  await down(); walk = await up({ SDLC_LEGAL_NAME: 'Ann Lee', SDLC_LEGAL_COUNTRY: '', SDLC_LEGAL_EMAIL: '' })   // not all three: none
  const c = await browser.newContext({ locale: 'ru-RU' }), page = await c.newPage(), links = page.locator('a[href="/terms"], a[href="/privacy"]')
  assert.ok((await c.request.post(`${BASE}/api/auth/signup`, { data: { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' }, headers })).ok()); await c.clearCookies()
  for (const path of ['terms', 'privacy']) { await page.goto(`${BASE}/${path}`); await page.waitForURL(`${BASE}/`); await page.getByRole('heading', { name: 'Вход' }).waitFor() }
  await page.waitForLoadState('networkidle'); assert.equal(await links.count(), 0); if (shots) await page.screenshot({ path: join(shots, 'own-login-password.png') })
  await page.route('**/api/auth/status', r => r.fulfill({ json: { users: true, google: true } }))
  await page.reload(); await page.getByRole('link', { name: 'Войти через Google' }).waitFor(); await page.waitForTimeout(1500); assert.equal(await links.count(), 0)
  if (shots) await page.screenshot({ path: join(shots, 'own-login.png') })
  console.log('WALK_OK')
} catch (e) { console.error(e); process.exitCode = 1 }
finally { await browser.close(); await down() }
