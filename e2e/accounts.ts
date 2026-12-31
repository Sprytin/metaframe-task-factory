/**
 * Accounts and organizations, walked by two people and a third in real browsers on a scratch server; no agent runs and
 * nothing is spent. Run: npm run e2e:accounts  (E2E_SHOTS=<dir> keeps the screenshots).
 * Scenarios: specs/sdlc-account-org-slack-model-20261212 (US1 account first, US2 invitations, US3 sidebar, US4 the
 * account and the organization apart, US5 an owner is always kept).
 */
import './ru.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Browser, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname
const API = Number(process.env.E2E_API_PORT ?? 5482), WEB = Number(process.env.E2E_WEB_PORT ?? 5481)
const BASE = `http://localhost:${WEB}`
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-e2e-acc-'))
const shots = process.env.E2E_SHOTS ?? join(tmp, 'shots')
const procs: ChildProcess[] = []
const errors: string[] = []
const say = (s: string) => console.log(s)
const PW = 'e2e-password-1'

function headlessShell() {
  const dir = join(homedir(), '.cache/ms-playwright')
  for (const d of existsSync(dir) ? readdirSync(dir).filter(x => x.startsWith('chromium_headless_shell')).sort().reverse() : [])
    for (const p of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) if (existsSync(join(dir, d, p))) return join(dir, d, p)
  return undefined
}
async function up(url: string, ms = 40_000) {
  const end = Date.now() + ms
  while (Date.now() < end) { try { if ((await fetch(url)).ok) return } catch { /* not yet */ } await new Promise(r => setTimeout(r, 300)) }
  throw new Error(`${url} did not come up`)
}
const pages: Array<{ who: string; page: Page }> = []
async function person(browser: Browser, who: string, size = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ locale: 'ru-RU', viewport: size, colorScheme: 'dark' })
  ctx.setDefaultTimeout(15_000)
  const page = await ctx.newPage()
  page.on('pageerror', e => errors.push(`${who}: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error' && !/401|403|404|400|409/.test(m.text())) errors.push(`${who} console: ${m.text().slice(0, 300)}`) })
  pages.push({ who, page })
  return page
}
let n = 0
const shot = async (p: Page, name: string) => { await p.waitForTimeout(450); await p.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) }) }
const btn = (p: Page, name: string | RegExp) => p.getByRole('button', { name, exact: typeof name === 'string' })
const h1 = (p: Page, name: string | RegExp) => p.getByRole('heading', { name }).waitFor()
const orgBtn = (p: Page) => btn(p, /^Организация:/)
const me = (p: Page) => p.request.get(`${BASE}/api/me`).then(r => r.json()) as Promise<{ user: { id: string; name: string; email: string; photo?: string }; orgs: Array<{ id: string; role: string }>; invites: unknown[] }>
async function signUp(p: Page, name: string, email?: string) {
  await p.getByLabel('Имя').fill(name); if (email) await p.getByLabel('Почта').fill(email)
  await p.getByLabel('Пароль').fill(PW); await btn(p, 'Создать аккаунт').click()
}
/** From «Новая организация» to the app, with nothing optional. */
async function setUpOrg(p: Page, name: string, project: string) {
  await p.getByLabel('Название организации').fill(name); await btn(p, 'Продолжить').click()
  await h1(p, 'Подключите модели'); await btn(p, 'Ключ').first().click(); await p.getByLabel('Ключ Claude API').fill('sk-ant-e2e-key'); await btn(p, 'Подключить').click(); await btn(p, 'Готово').click(); await btn(p, /^Продолжить/).click()
  await p.getByLabel('Название проекта').fill(project); await btn(p, 'Продолжить').click()
  await btn(p, 'Взять готовые циклы').click()
  await h1(p, 'Первая задача'); await btn(p, 'Позже').click()
  await orgBtn(p).getByText(name).waitFor()
}
async function orgPage(p: Page) { await orgBtn(p).click(); await p.getByRole('menuitem', { name: 'Настройки организации' }).click(); await p.getByText('Участники', { exact: true }).waitFor() }
async function invite(p: Page, email: string, role?: 'Владелец') {
  await p.getByLabel('Почта для приглашения').fill(email)
  if (role) { await p.locator('form').getByRole('button', { name: 'Участник' }).click(); await p.locator('.popover').getByRole('option', { name: role }).click() }
  await btn(p, 'Пригласить').click()
  const row = p.locator(`[data-link]`).last(); await p.getByText(email).waitFor(); await row.waitFor()
  return (await row.getAttribute('data-link'))!
}

async function main() {
  mkdirSync(shots, { recursive: true })
  procs.push(spawn(process.execPath, ['server/main.ts'], { cwd: root, env: { ...process.env, SDLC_SIGN_IN: '1', SDLC_PORT: String(API), SDLC_DATA: join(tmp, 'data'), SDLC_STATIC: '', SDLC_MODELS: 'off', SDLC_USAGE: 'off' }, stdio: ['ignore', 'ignore', 'inherit'] }))
  await up(`http://127.0.0.1:${API}/api/health`)
  procs.push(spawn(join(root, 'node_modules/.bin/vite'), ['--port', String(WEB), '--strictPort'], { cwd: root, env: { ...process.env, SDLC_PORT: String(API) }, stdio: 'ignore', detached: true }))
  await up(BASE)
  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? headlessShell() })

  // US1: the account alone, then organizations
  const ann = await person(browser, 'ann')
  await ann.goto(BASE); await h1(ann, 'Создайте аккаунт'); await shot(ann, 'signup-first')
  await signUp(ann, 'Анна Белова', 'ann@example.com')
  await h1(ann, /Здравствуйте, Анна/); await shot(ann, 'no-orgs')
  assert.deepEqual((await me(ann)).orgs, [])
  await btn(ann, 'Создать организацию').click(); await h1(ann, 'Новая организация'); await shot(ann, 'new-org')
  await btn(ann, 'Назад').click(); await h1(ann, /Здравствуйте/)
  await btn(ann, 'Создать организацию').click(); await setUpOrg(ann, 'Студия Анны', 'Сайт')
  await shot(ann, 'app-expanded')
  say('US1-AS1/2 account first, then the organization')

  // a second organization from the switcher
  await orgBtn(ann).click(); await shot(ann, 'org-menu-one')
  await ann.getByRole('menuitem', { name: 'Создать организацию' }).click(); await setUpOrg(ann, 'Лаборатория', 'Опыты')
  await orgBtn(ann).click(); await shot(ann, 'org-menu-two')
  await ann.getByRole('menuitemradio', { name: /Студия Анны/ }).click(); await orgBtn(ann).getByText('Студия Анны').waitFor()
  await ann.getByText('Сайт', { exact: true }).first().waitFor(); assert.equal(await ann.getByText('Опыты', { exact: true }).count(), 0)
  say('US3-AS1 switch shows the other organization\'s own projects')

  // US2-AS3: a new person by the link
  await orgBtn(ann).click(); await ann.getByRole('menuitem', { name: 'Пригласить людей' }).click()
  await ann.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Почта для приглашения'`)
  const link = await invite(ann, 'boris@example.com'); await shot(ann, 'org-settings-invite')
  const bob = await person(browser, 'boris')
  await bob.goto(BASE); await h1(bob, 'Вход'); await shot(bob, 'login')
  await bob.goto(link); await h1(bob, 'Создайте аккаунт'); await bob.getByText('Студия Анны').waitFor(); await shot(bob, 'invite-new-person')
  assert.equal(await bob.getByLabel('Почта').inputValue(), 'boris@example.com')
  await signUp(bob, 'Борис'); await orgBtn(bob).getByText('Студия Анны').waitFor(); await bob.getByText('Сайт', { exact: true }).first().waitFor()
  assert.equal(new URL(bob.url()).hash, ''); assert.deepEqual((await me(bob)).orgs.map(o => o.role), ['member'])
  await ann.getByText('Борис', { exact: true }).waitFor()   // her open page hears of it
  say('US2-AS3 a new person signs up by the link and lands there as a member')

  // his own organization, where he is the owner; he invites Anna, who already has an account
  await orgBtn(bob).click(); assert.equal(await bob.getByRole('menuitem', { name: 'Пригласить людей' }).count(), 0)
  await bob.getByRole('menuitem', { name: 'Создать организацию' }).click(); await setUpOrg(bob, 'Мастерская Бориса', 'Стол')
  await orgPage(bob); await invite(bob, 'ann@example.com')
  await orgBtn(ann).click(); await ann.locator('[data-invite]').getByText('Мастерская Бориса').waitFor(); await shot(ann, 'org-menu-invitation')
  assert.equal((await me(ann)).orgs.length, 2, 'invited is not yet a member')
  await ann.locator('[data-invite]').getByRole('button', { name: 'Вступить' }).click()
  await orgBtn(ann).getByText('Мастерская Бориса').waitFor(); await ann.getByText('Стол', { exact: true }).first().waitFor()
  await orgBtn(ann).click(); await shot(ann, 'org-menu-three-roles')
  const roles = await ann.getByRole('menuitemradio').allInnerTexts(); say(`  roles: ${roles.map(r => r.replace(/\s+/g, ' ')).join(' | ')}`)
  assert.ok(roles.some(r => /Мастерская/.test(r) && /Участник/.test(r)) && roles.some(r => /Студия/.test(r) && /Владелец/.test(r)))
  await ann.keyboard.press('Escape')
  await orgPage(ann); await shot(ann, 'org-settings-member')
  assert.equal(await ann.getByLabel('Почта для приглашения').count(), 0); assert.equal(await btn(ann, 'Удалить…').count(), 0)
  say('US2-AS1/2, US4-AS3 an existing account sees and accepts the invitation; a member sees no owner controls')

  // leave
  await btn(ann, 'Выйти…').click(); await shot(ann, 'leave-confirm'); await btn(ann, 'Выйти').last().click()
  await ann.waitForFunction(`!document.querySelector('[aria-label="Организация: Мастерская Бориса"]')`)
  assert.equal((await me(ann)).orgs.length, 2)
  await bob.getByText('Анна Белова', { exact: false }).waitFor({ state: 'detached' })
  say('US5 leaving: gone from her list and from the owner\'s page')

  // US2-AS4: somebody else's link
  await orgBtn(ann).click(); await ann.getByRole('menuitemradio', { name: /Студия Анны/ }).click(); await orgPage(ann)
  const vera = await invite(ann, 'vera@example.com', 'Владелец')
  await bob.goto(vera); await h1(bob, 'Приглашение для другого аккаунта'); await shot(bob, 'invite-other-account')
  await btn(bob, 'Остаться здесь').click(); await orgBtn(bob).waitFor()
  await btn(ann, 'Отозвать: vera@example.com').click(); await ann.getByText('vera@example.com').waitFor({ state: 'detached' })
  const phone = await person(browser, 'phone', { width: 390, height: 844 })
  await phone.goto(vera); await h1(phone, 'Приглашение не открылось'); await shot(phone, 'invite-dead-phone')
  say('US2-AS4/5 another person\'s link and a revoked one say so')

  // US4: my account
  await btn(bob, /^Профиль/).click(); await shot(bob, 'person-menu'); await bob.getByRole('menuitem', { name: 'Мой аккаунт' }).click()
  await bob.getByLabel('Имя').fill('Борис Ким'); await bob.keyboard.press('Enter'); await btn(bob, 'Профиль: Борис Ким').waitFor()
  const png = join(tmp, 'photo.png'); writeFileSync(png, await bob.screenshot({ clip: { x: 0, y: 0, width: 700, height: 400 } }))
  await bob.getByLabel('Фото').setInputFiles(png); await btn(bob, 'Сменить фото').waitFor()
  assert.match((await me(bob)).user.photo ?? '', /^data:image\/webp/); await shot(bob, 'my-account')
  await btn(bob, 'Изменить').last().click(); await bob.getByLabel('Текущий пароль').fill('wrong'); await bob.getByLabel(/Новый пароль/).fill('e2e-password-2'); await shot(bob, 'password-dialog')
  await btn(bob, 'Изменить').last().click(); await bob.getByText('Неверный пароль').waitFor()
  await bob.getByLabel('Текущий пароль').fill(PW); await btn(bob, 'Изменить').last().click(); await bob.getByText(/Пароль изменён/).waitFor()
  await btn(bob, /^Профиль/).click(); await bob.getByRole('menuitem', { name: 'Оформление' }).click(); await bob.getByText('Тёмное').waitFor(); await shot(bob, 'appearance')
  say('US4-AS1/2 name, photo, password')

  // sign out and in again: the chooser
  await btn(bob, /^Профиль/).click(); await bob.getByRole('menuitem', { name: 'Выйти' }).click(); await h1(bob, 'Вход')
  await bob.getByLabel('Почта').fill('boris@example.com'); await bob.getByLabel('Пароль').fill('e2e-password-2'); await btn(bob, 'Войти').click()
  await h1(bob, 'Ваши организации'); await shot(bob, 'chooser')
  await bob.locator('[data-org]').filter({ hasText: 'Студия Анны' }).click(); await orgBtn(bob).getByText('Студия Анны').waitFor()
  await bob.reload(); await orgBtn(bob).getByText('Студия Анны').waitFor()
  say('US1-AS3 sign-in shows the organizations; a reload stays in the open one')

  // the feed still lives after signing in again in the same tab; US5 transfer
  await orgPage(ann); assert.ok(await btn(ann, 'Выйти…').isDisabled()); await shot(ann, 'org-settings-owner')
  await btn(ann, 'Передать…').click(); await ann.getByLabel('Ваш пароль').fill(PW); await shot(ann, 'transfer-dialog'); await btn(ann, 'Передать').click()
  await ann.getByRole('dialog').waitFor({ state: 'detached' })
  await orgPage(bob); await bob.getByLabel('Почта для приглашения').waitFor()
  assert.deepEqual((await me(bob)).orgs.map(o => o.role), ['owner', 'owner'])
  await btn(ann, 'Выйти…').click(); await btn(ann, 'Выйти').last().click(); await orgBtn(ann).getByText('Лаборатория').waitFor()
  say('US5 the only owner hands over, then leaves')

  // delete the last one: the chooser, not an empty app
  await orgPage(ann); await btn(ann, 'Удалить…').click(); assert.ok(await btn(ann, 'Удалить').isDisabled())
  await ann.getByRole('dialog').getByRole('textbox').fill('Лаборатория'); await shot(ann, 'delete-dialog'); await btn(ann, 'Удалить').click()
  await h1(ann, /Здравствуйте, Анна/); assert.deepEqual((await me(ann)).orgs, [])
  say('US5 with no organization left the account is still there')

  // US3-AS3: the rail, the phone, the light theme
  await orgPage(bob); await bob.keyboard.press('Control+\\'); await shot(bob, 'rail')
  await orgBtn(bob).click(); await shot(bob, 'rail-org-menu'); await bob.keyboard.press('Escape'); await btn(bob, /^Профиль/).click(); await shot(bob, 'rail-person-menu'); await bob.keyboard.press('Escape')
  await bob.keyboard.press('Control+\\')
  await bob.evaluate(() => localStorage.setItem('appearance', 'light')); await bob.reload(); await orgBtn(bob).click(); await shot(bob, 'light-org-menu'); await bob.keyboard.press('Escape')
  await bob.evaluate(() => localStorage.setItem('appearance', 'dark'))
  await phone.goto(BASE); await h1(phone, 'Вход'); await shot(phone, 'phone-login')
  await phone.getByLabel('Почта').fill('boris@example.com'); await phone.getByLabel('Пароль').fill('e2e-password-2'); await btn(phone, 'Войти').click()
  await h1(phone, 'Ваши организации'); await shot(phone, 'phone-chooser')
  await phone.locator('[data-org]').filter({ hasText: 'Студия Анны' }).click(); await orgBtn(phone).waitFor(); await shot(phone, 'phone-app')
  await orgBtn(phone).click(); await shot(phone, 'phone-org-menu'); await phone.getByRole('menuitem', { name: 'Настройки организации' }).click(); await shot(phone, 'phone-org-settings')
  await btn(phone, /^Профиль/).click(); await phone.getByRole('menuitem', { name: 'Мой аккаунт' }).click(); await shot(phone, 'phone-account')
  await phone.getByTitle(/Развернуть панель/).click(); await shot(phone, 'phone-panel')
  const wide = await phone.evaluate<number>('document.documentElement.scrollWidth'); assert.ok(wide <= 390, `no sideways scroll at 390 px, got ${wide}`)
  say('US3 rail, light theme and 390 px')

  await browser.close()
  assert.deepEqual(errors, [])
  say(`PASS · ${n} screenshots in ${shots}`)
}

let code = 0
try { await main() }
catch (e) { code = 1; console.error(e); console.error('page errors:', errors); for (const { who, page } of pages) await page.screenshot({ path: join(shots, `failed-${who}.png`) }).catch(() => {}) }
for (const p of procs) { try { if (p.pid) process.kill(p === procs[1] ? -p.pid : p.pid, 'SIGTERM') } catch { /* gone */ } }
if (!process.env.E2E_SHOTS && code === 0) rmSync(tmp, { recursive: true, force: true })
process.exit(code)
