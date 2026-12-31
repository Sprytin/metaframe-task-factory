/**
 * A server where sign-in is Google's, Google itself played here, no model is called: an invitation link leads to Google
 * and back into the organization, a refusal is said on the same page, and neither the account nor handing over asks for a password.
 * Run: npm run build && node e2e/walk-google.ts [folder for screenshots]
 */
import './ru.ts'
import { createServer } from 'node:http'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { createApp } from '../server/app.ts'
import { freePort } from '../server/test/port.ts'

const shots = process.argv[2], dir = mkdtempSync(join(tmpdir(), 'sdlc-walk-google-'))
const port = await freePort(), tokens = await freePort(), BASE = `http://localhost:${port}`
const google = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c
  const email = new URLSearchParams(body).get('code')!
  const claims = { aud: 'cid', iss: 'https://accounts.google.com', email, email_verified: true, name: email.startsWith('ann') ? 'Анна' : 'Борис', exp: Date.now() / 1000 + 600 }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y` }))
})
await new Promise<void>(r => google.listen(tokens, '127.0.0.1', r))
process.env.SDLC_SIGN_IN = '1'   // as on our own servers
const app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 0, staticDir: new URL('../dist', import.meta.url).pathname, log: () => {},
  google: { clientId: 'cid', secret: 's', publicUrl: BASE, dataDir: dir, admins: ['ann@example.com'], tokenUrl: `http://127.0.0.1:${tokens}/token` } })
await app.listen()
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
/** A browser whose Google signs in as `who.email`, whoever that is at the moment. */
const person = async (email: string, phone = false) => {
  const who = { email }, c = await browser.newContext({ locale: 'ru-RU', viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, colorScheme: 'dark' }); c.setDefaultTimeout(10_000)
  // a redirect is not routed, so the button's own request is: the server's answer, with Google's page passed at once
  await c.route('**/api/auth/google', async r => {
    const go = await r.fetch({ maxRedirects: 0 }), q = new URL(go.headers().location!).searchParams
    await r.fulfill({ status: 302, headers: { ...go.headers(), location: `${q.get('redirect_uri')}?code=${encodeURIComponent(who.email)}&state=${q.get('state')}` } })
  })
  const p = await c.newPage(); p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); return { p, who }
}
const post = async (p: Page, path: string, data: unknown) => { const r = await p.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(500); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const signIn = (p: Page) => p.getByRole('link', { name: 'Войти через Google' })
const passwords = (p: Page) => p.locator('input[type=password]').count()
const view = async (p: Page, name: string) => { await p.evaluate(n => localStorage.setItem('view', n), name); await p.reload(); await p.locator('.page-read').waitFor() }
try {
  const { p: ann } = await person('ann@example.com')
  await ann.goto(BASE); await signIn(ann).click(); await signIn(ann).waitFor({ state: 'detached' }); await ann.locator('h1').first().waitFor()
  await post(ann, '/api/ops', { client: 'e2e', ops: [{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Студия Мария', createdAt: 1 } }, { table: 'projects', op: 'put', id: 'p1', doc: { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 } }] })
  const { invites } = await post(ann, '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' }) as { invites: { token: string }[] }

  const { p: bob, who } = await person('stranger@example.com', true)
  await bob.goto(`${BASE}/#/invite/${invites[0]!.token}`)
  await bob.getByRole('heading', { name: 'Вступить в «Студия Мария»?' }).waitFor(); assert.equal(await bob.locator('input').count(), 0)
  await shot(bob, '1-invite')
  await signIn(bob).click(); await bob.getByRole('alert').filter({ hasText: 'нет в приглашениях' }).waitFor()   // the wrong address: still the invitation
  await bob.getByRole('heading', { name: 'Вступить в «Студия Мария»?' }).waitFor(); await shot(bob, '2-refused')
  who.email = 'bob@example.com'
  await signIn(bob).click(); await bob.locator('.stage').waitFor()
  assert.equal(await bob.evaluate(() => localStorage.getItem('orgId')), 'o1'); assert.equal(new URL(bob.url()).search, ''); assert.doesNotMatch(bob.url(), /invite/)

  await ann.goto(BASE); await ann.locator('[data-org], .stage').first().waitFor(); if (await ann.locator('[data-org]').count()) await ann.locator('[data-org]').first().click()
  await ann.locator('.stage').waitFor()
  await view(ann, 'account'); await ann.getByText('ann@example.com').first().waitFor()
  assert.equal(await ann.getByText('Пароль', { exact: true }).count(), 0); assert.equal(await ann.getByRole('button', { name: 'Изменить' }).count(), 0); await shot(ann, '3-account')
  await view(ann, 'settings'); await ann.getByRole('button', { name: 'Передать…' }).click()
  const give = ann.getByRole('button', { name: 'Передать', exact: true })
  await give.waitFor(); assert.equal(await passwords(ann), 0); assert.ok(await give.isDisabled())
  await ann.getByLabel('Введите «Студия Мария», чтобы подтвердить').fill('Студия Мария'); await shot(ann, '4-transfer'); await give.click()
  await ann.getByRole('button', { name: 'Передать…' }).waitFor({ state: 'detached' })
  console.log('ok')
} finally { await browser.close(); await app.close(true); google.close(); rmSync(dir, { recursive: true, force: true }) }
