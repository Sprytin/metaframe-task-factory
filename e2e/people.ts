/**
 * People by name and face, not «Вы»: two people in one organization walk a task in real browsers on a scratch server; no
 * agent runs and nothing is spent. Run: node e2e/people.ts  (E2E_SHOTS=<dir> keeps the screenshots).
 * the Исполнитель field searches people and agents.
 */
import './ru.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Browser, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname
const API = Number(process.env.E2E_API_PORT ?? 5492), WEB = Number(process.env.E2E_WEB_PORT ?? 5491)
const BASE = `http://localhost:${WEB}`
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-e2e-people-'))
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

  // two people in one organization, and a task between them
  const ann = await person(browser, 'ann')
  await ann.goto(BASE); await h1(ann, 'Создайте аккаунт'); await signUp(ann, 'Анна Белова', 'ann@example.com')
  await h1(ann, /Здравствуйте, Анна/); await btn(ann, 'Создать организацию').click()
  await ann.getByLabel('Название организации').fill('Студия'); await btn(ann, 'Продолжить').click()
  await h1(ann, 'Подключите модели'); await btn(ann, 'Ключ').first().click(); await ann.getByLabel('Ключ Claude API').fill('sk-ant-e2e-key'); await btn(ann, 'Подключить').click(); await btn(ann, 'Готово').click(); await btn(ann, /^Продолжить/).click()
  await ann.getByLabel('Название проекта').fill('Сайт'); await btn(ann, 'Продолжить').click()
  await btn(ann, 'Взять готовые циклы').click()
  await h1(ann, 'Первая задача'); await ann.getByLabel('Задача', { exact: true }).fill('Проверить имена'); await btn(ann, /^(Отдать агенту|Создать)$/).click()
  await orgBtn(ann).getByText('Студия').waitFor()
  const link = await (async () => { await orgBtn(ann).click(); await ann.getByRole('menuitem', { name: 'Пригласить людей' }).click(); return invite(ann, 'boris@example.com') })()
  const bob = await person(browser, 'boris')
  await bob.goto(link); await h1(bob, 'Создайте аккаунт'); await signUp(bob, 'Борис Ким'); await orgBtn(bob).getByText('Студия').waitFor()
  assert.notEqual((await me(ann)).user.id, (await me(bob)).user.id)
  say('two people in «Студия», a task «Проверить имена»')

  const open = async (p: Page) => {
    await p.getByText('Разработка', { exact: true }).first().click()
    const board = p.getByRole('radio', { name: 'Доска' }).or(p.getByRole('button', { name: 'Доска', exact: true }))
    await p.waitForTimeout(400); if (await board.count()) await board.first().click()
    await p.getByText('Проверить имена').first().click(); await p.getByRole('group', { name: 'Исполнитель' }).waitFor()
  }
  const picker = (p: Page) => p.getByRole('group', { name: 'Исполнитель' }).getByRole('button').first()
  await open(ann); await open(bob)

  // the picker: a search box, the one looking first, then the other person, then agents; the keyboard picks
  await picker(ann).click(); await ann.getByRole('combobox').waitFor(); await shot(ann, 'picker-open')
  const opts = (await ann.getByRole('listbox').getByRole('option').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim()).filter(t => t !== 'Как в цикле')
  say(`  options: ${opts.join(' | ')}`)
  assert.match(opts[0], /Анна Белова$/); assert.match(opts[1], /Борис Ким$/); assert.ok(opts.slice(2).every(o => !/Анна|Борис/.test(o)))
  assert.ok(await ann.getByRole('listbox').getByText('Люди').count() && await ann.getByRole('listbox').getByText('Агенты').count(), 'group headings')
  await ann.keyboard.type('бор'); await shot(ann, 'picker-search')
  assert.deepEqual((await ann.getByRole('listbox').getByRole('option').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim()), ['БК Борис Ким'])
  await ann.keyboard.press('Enter'); await ann.getByRole('listbox').waitFor({ state: 'detached' })
  assert.equal(await ann.evaluate('document.activeElement?.getAttribute("aria-haspopup")'), 'listbox', 'focus back on the picker')
  await picker(ann).getByText('Борис Ким').waitFor(); await picker(bob).getByText('Борис Ким').waitFor()
  say('picker: search, keyboard, me first, people then agents; both see «Борис Ким»')

  // a message by «@Имя Фамилия»: the popup offers the name, the other side sees the writer by name
  const box = ann.getByPlaceholder(/Новое сообщение/)
  await box.click(); await box.pressSequentially('@Бор'); await ann.getByRole('listbox', { name: 'Кому' }).waitFor(); await shot(ann, 'mention-popup')
  await ann.keyboard.press('Enter'); assert.equal(await box.inputValue(), '@Борис Ким ')
  await box.pressSequentially('посмотри, пожалуйста'); await ann.keyboard.press('Enter')
  const msg = bob.locator('li', { hasText: 'посмотри, пожалуйста' }).first()
  await msg.waitFor(); await msg.getByText('Анна Белова', { exact: true }).first().waitFor(); await msg.getByText('Борис Ким', { exact: true }).first().waitFor()
  await shot(bob, 'thread-bob')
  say('mention: @Борис Ким is addressed; Борис sees «Анна Белова → Борис Ким»')

  // history: who did it, and whom, by the name as it is now
  await btn(bob, 'История').first().click()
  await bob.getByText(/назначает исполнителя/).waitFor(); await shot(bob, 'history-bob')

  // a new name reaches the other person's open page
  await btn(bob, /^Профиль/).click(); await bob.getByRole('menuitem', { name: 'Мой аккаунт' }).click()
  await bob.getByLabel('Имя').fill('Борис Кимов'); await bob.keyboard.press('Enter'); await btn(bob, 'Профиль: Борис Кимов').waitFor()
  await picker(ann).getByText('Борис Кимов').waitFor()
  await btn(ann, 'История').first().click()
  await ann.getByText('назначает исполнителя: Борис Кимов').waitFor(); await shot(ann, 'history-renamed')
  say('rename: Анна sees «Борис Кимов» in the picker and in the history at once')

  // nowhere a bare «Вы» for a person
  for (const p of [ann, bob]) assert.equal(await p.locator('aside').getByText('Вы', { exact: true }).count(), 0)

  // the board and the list: the assignee's face and name; the filter of what waits on me
  await ann.keyboard.press('Escape'); await shot(ann, 'board')

  // phone
  const phone = await person(browser, 'phone', { width: 390, height: 844 })
  await phone.goto(BASE); await h1(phone, 'Вход'); await phone.getByLabel('Почта').fill('ann@example.com'); await phone.getByLabel('Пароль').fill(PW); await btn(phone, 'Войти').click()
  await h1(phone, 'Ваши организации'); await phone.locator('[data-org]').filter({ hasText: 'Студия' }).click(); await orgBtn(phone).waitFor()
  await phone.getByTitle(/Развернуть панель/).click().catch(() => {}); await phone.getByText('Разработка', { exact: true }).first().click()
  const pb = phone.getByRole('radio', { name: 'Доска' }).or(phone.getByRole('button', { name: 'Доска', exact: true }))
  await phone.waitForTimeout(400); if (await pb.count()) await pb.first().click()
  await shot(phone, 'phone-board'); await phone.getByText('Проверить имена').first().click(); await phone.getByRole('group', { name: 'Исполнитель' }).waitFor()
  await picker(phone).click(); await phone.getByRole('combobox').waitFor(); await shot(phone, 'phone-picker'); await phone.keyboard.press('Escape')
  await shot(phone, 'phone')
  const wide = await phone.evaluate<number>('document.documentElement.scrollWidth'); assert.ok(wide <= 390, `no sideways scroll at 390 px, got ${wide}`)
  say('phone 390 px')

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
