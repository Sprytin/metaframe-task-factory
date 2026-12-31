/**
 * «Админка» › «Состояние» on a server of its own with a made-up Google: the copy and the failures are real files in its
 * folders. All is well, then a failure and a late copy (red, and the mark by the admin's name), then nothing can be read
 * («Неизвестно»); another person sees neither. Dark, light, phone.
 * Run: npm run build && node e2e/walk-admin.ts [folder for screenshots]
 */
import './ru.ts'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { createApp } from '../server/app.ts'

const shots = process.argv[2], PORT = 5591, BASE = `http://127.0.0.1:${PORT}`, H = 3600_000, now = Date.now()
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-walk-admin-')), data = join(tmp, 'data'), backups = join(tmp, 'copies')
mkdirSync(data); writeFileSync(join(data, 'invited.txt'), 'guest@example.com\n')
const google = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c
  const email = new URLSearchParams(body).get('code')
  const claims = { aud: 'cid', iss: 'https://accounts.google.com', email, email_verified: true, name: email!.split('@')[0], exp: Date.now() / 1000 + 600 }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y` }))
})
await new Promise<void>(r => google.listen(PORT + 1, '127.0.0.1', r))
process.env.SDLC_SIGN_IN = '1'   // as on our own servers
const app = createApp({ dataDir: data, backups, port: PORT, host: '127.0.0.1', maxRuns: 0, staticDir: new URL('../dist', import.meta.url).pathname, log: () => {},
  google: { clientId: 'cid', secret: 's', publicUrl: BASE, dataDir: data, admins: ['admin@example.com'], tokenUrl: `http://127.0.0.1:${PORT + 1}/token` } })
await app.listen()
const copy = (at: number) => { rmSync(backups, { recursive: true, force: true }); const f = join(backups, new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')); mkdirSync(f, { recursive: true }); writeFileSync(join(f, 'sdlc.db'), 'db') }
const starts = (...l: string[]) => writeFileSync(join(data, 'starts.log'), `${l.join('\n')}\n`)
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
async function person(email: string, look: { theme: 'dark' | 'light'; width: number }) {
  const page = await (await browser.newContext({ locale: 'ru-RU', viewport: { width: look.width, height: 860 } })).newPage(); page.setDefaultTimeout(5000)
  await page.addInitScript(v => localStorage.setItem('appearance', v), look.theme)
  const to = (await page.request.get(`${BASE}/api/auth/google`, { maxRedirects: 0 })).headers().location!
  await page.request.get(`${BASE}/api/auth/google/callback?code=${encodeURIComponent(email)}&state=${new URL(to).searchParams.get('state')}`, { maxRedirects: 0 })
  return page
}
const ops = (page: Page, table: string, doc: { id: string } & Record<string, unknown>) => page.request.post(`${BASE}/api/ops`, { data: { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] }, headers: { 'x-sdlc': '1' } })
async function open(page: Page, phone = false) {
  await page.goto(BASE); await page.reload()
  if (phone) { await page.locator('.stage button').first().click(); await page.waitForTimeout(400) }   // the panel slides in
  await page.getByRole('button', { name: /^Профиль/ }).click(); await page.getByRole('menuitem', { name: 'Админка' }).click()
  await page.getByText('Ночная копия', { exact: true }).waitFor(); await page.waitForTimeout(300)
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
let last: Page | undefined
try {
  const A = 'a'.repeat(12), B = '9e01113aaaaa'
  const good = () => { copy(now - 5 * H); starts(`${now - 90 * H} start ${A}`, `${now - 80 * H} stop`, `${now - 80 * H + 2000} start ${A}`, `${now - 20 * H} stop`, `${now - 20 * H + 2000} start ${B}`) }
  const trouble = () => { copy(now - 29 * H); writeFileSync(join(backups, 'failed.log'), `${now - 5 * H} space\n`); starts(`${now - 20 * H} start ${A}`, `${now - 19 * H} stop`, `${now - 19 * H + 2000} start ${B}`, `${now - 4 * H} fail oom-kill`, `${now - 4 * H + 6000} start ${B}`) }
  good()
  const admin = last = await person('admin@example.com', { theme: 'dark', width: 1180 })
  await ops(admin, 'orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await open(admin); await shot(admin, 'ok')
  await admin.getByText('Целая').waitFor(); await admin.getByText('Выпуск 9e01113').waitFor(); await admin.getByText('Перезапуск', { exact: true }).waitFor()
  trouble()
  for (const [name, look] of [['bad-dark', { theme: 'dark', width: 1180 }], ['bad-light', { theme: 'light', width: 1180 }], ['bad-phone', { theme: 'light', width: 390 }]] as const) {
    const page = last = await person('admin@example.com', look)
    await open(page, look.width < 640); await shot(page, name)
    await page.getByText('Сбой: не хватило памяти').waitFor(); await page.getByText(/поднялся за 6/).waitFor(); await page.getByText('Ночная копия не сделана').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.getByRole('button', { name: /сбой на сервере/ }).waitFor(); await page.getByText('Устарела').waitFor()
  }
  rmSync(backups, { recursive: true }); rmSync(join(data, 'starts.log'))
  await open(admin); await shot(admin, 'unknown'); assert.equal(await admin.getByText('Неизвестно').count(), 2)
  trouble()
  const guest = last = await person('guest@example.com', { theme: 'dark', width: 1180 })
  await ops(guest, 'orgs', { id: 'o2', name: 'Other', createdAt: 1 })
  await guest.goto(BASE); await guest.getByRole('button', { name: /^Профиль/ }).click(); await guest.getByRole('menuitem', { name: 'Мой аккаунт' }).waitFor()
  assert.equal(await guest.getByRole('menuitem', { name: 'Админка' }).count(), 0); assert.equal(await guest.getByTitle('Сбой на сервере').count(), 0)
  console.log('ok')
} catch (e) { if (last) await shot(last, 'failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); await app.close(true); google.close(); rmSync(tmp, { recursive: true, force: true }) }
