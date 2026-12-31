/**
 * «Назад» in the onboarding, on a walk-env of its own with stub engines, no model is called: to the first task,
 * back to the name with the button and with the browser, and on again: nothing is made twice, what was given is there.
 * Then the ways out: «Выйти из аккаунта» on the first step of the first organization, «Выйти» for who has another one.
 * Run: node e2e/walk-onboarding-back.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5643, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5644', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), SDLC_CODEX_BIN: join(root, 'server/test/fake-codex.mjs') }
delete env.SDLC_SERVER_LOGIN
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 800 }, colorScheme: 'dark' })
const errors: string[] = []
page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const shot = async (name: string) => { if (!shots) return; await page.waitForTimeout(700); await page.screenshot({ path: join(shots, `${name}.png`) }) }
const button = (name: string) => page.getByRole('button', { name, exact: true })
const click = (name: string) => button(name).click()
type Doc = Record<string, unknown> & { id: string }
const TABLES = ['orgs', 'projects', 'flows', 'agents', 'skills', 'subscriptions', 'pools', 'machines']
const all = async (): Promise<Record<string, Doc[]>> => await page.evaluate(async tables => {
  const { db } = await import('/src/db.ts' as string); const o: Record<string, unknown[]> = {}
  for (const t of tables) if (db.tables.some((x: { name: string }) => x.name === t)) o[t] = await db.table(t).toArray(); return o
}, TABLES) as Record<string, Doc[]>
const ids = (d: Record<string, Doc[]>) => Object.fromEntries(Object.entries(d).map(([t, l]) => [t, l.map(x => x.id).sort()]))
const name = page.getByLabel('Название организации'), chat = page.getByLabel('Ответ', { exact: true }), task = page.getByLabel('Задача', { exact: true })
const promo = page.getByRole('region', { name: 'Как работает цикл' }), cloud = page.getByRole('heading', { name: 'Где работают агенты' }), models = page.getByRole('heading', { name: 'Подключите модели' })
const signIn = async (email: string) => { await page.getByLabel('Почта').fill(email); await page.getByLabel('Пароль').fill('e2e-password-1'); await click('Войти') }
const app = page.getByRole('main')
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Аня', password: 'e2e-password-1' })
  // a new person's way in asks who they are once, beside its snapshot, before the feed opens: each round trip more was
  // a blank screen and a blinking logo. React's strict mode walks the way in twice here, so the two are compared.
  const asked = { me: 0, snap: 0 }; let fed = false
  const count = (r: { url(): string; method(): string }) => { if (r.method() !== 'GET') return; const at = new URL(r.url()).pathname; fed ||= at === '/api/events'; if (!fed && at === '/api/me') asked.me++; if (!fed && at === '/api/snapshot') asked.snap++ }
  page.on('request', count); await page.goto(BASE); await name.waitFor(); page.off('request', count); assert.equal(asked.me, asked.snap)
  assert.equal(await button('Выйти').count(), 0); await button('Выйти из аккаунта').waitFor(); await shot('first-org')
  // words not sent yet wait over a reload on every step that has them
  await name.fill('Студия у моря'); await page.reload(); await name.waitFor(); assert.equal(await name.inputValue(), 'Студия у моря')
  await click('Продолжить'); await models.waitFor()
  await button('Войти').first().click(); await page.getByLabel('Код со страницы').fill('good#anya')
  await page.getByRole('dialog').getByRole('button', { name: 'Войти' }).click(); await page.getByText('Аккаунт подключён').waitFor(); await click('Готово')
  await page.getByText('Вход выполнен').first().waitFor(); await shot('first-models')
  await click('Продолжить'); await cloud.waitFor(); await click('Дальше')

  // words not sent yet wait for him too
  await chat.fill('Блог о беге'); await click('Назад'); await cloud.waitFor(); await click('Дальше'); assert.equal(await chat.inputValue(), 'Блог о беге')
  await page.reload(); await chat.waitFor(); assert.equal(await chat.inputValue(), 'Блог о беге')
  // an answer the helper was cut on comes back into the field once, however many reloads
  await page.route('**/assist**', () => {}); const cut = page.waitForRequest('**/assist**'); await chat.press('Enter'); await cut
  for (let i = 0; i < 2; i++) { await page.reload(); await chat.waitFor(); assert.equal(await chat.inputValue(), 'Блог о беге') }
  await page.unroute('**/assist**'); await shot('chat-ask'); await chat.press('Enter')
  await page.getByText('Собрал цикл «Контент»').waitFor(); await shot('chat-built'); await click('Дальше')
  await promo.waitFor(); await shot('promo'); await click('Назад'); await page.getByText('Собрал цикл «Контент»').waitFor()
  await click('Дальше'); await promo.waitFor(); await click('Пропустить'); await task.fill('Первая статья')
  await page.reload(); await task.waitFor(); assert.equal(await task.inputValue(), 'Первая статья'); await shot('task')
  await page.waitForTimeout(1500)   // the agents got the subscription, the names came back from the server
  const before = await all(); assert.deepEqual([before.orgs.length, before.projects.length, before.subscriptions.length], [1, 1, 1])   // one project, no «Пример» beside it

  // back to the very first step: the button, then the browser, after a reload as well
  await click('Назад'); await promo.waitFor(); await click('Назад'); await page.getByText('Блог о беге').waitFor()
  await page.reload(); await page.getByText('Собрал цикл «Контент»').waitFor(); await page.getByText('Блог о беге').waitFor()
  await page.goBack(); await cloud.waitFor(); await page.goBack(); await page.getByText('Вход выполнен').first().waitFor(); await click('Назад')
  await name.waitFor(); assert.equal(await name.inputValue(), before.orgs[0].name)
  assert.equal(await button('Назад').count(), 0)
  await name.fill('Бюро Ани'); await click('Продолжить'); await models.waitFor(); await click('Продолжить'); await cloud.waitFor(); await click('Дальше')
  await page.getByText('Собрал цикл «Контент»').waitFor(); await click('Дальше'); await promo.waitFor(); await click('Пропустить'); await task.waitFor()
  await page.waitForTimeout(500); const after = await all()
  assert.deepEqual(ids(after), ids(before)); assert.equal(after.orgs[0].name, 'Бюро Ани')

  // another answer: his cycle is taken back, and the ready ones are there again, once
  await click('Назад'); await click('Назад'); await click('Изменить ответ'); assert.equal(await chat.inputValue(), 'Блог о беге')
  await click('Взять готовый цикл'); await promo.waitFor(); await page.goBack(); await chat.waitFor(); await click('Взять готовый цикл'); await promo.waitFor()
  const ready = (await all()).flows.map(f => `${f.projectId}:${f.name}`); assert.equal(new Set(ready).size, ready.length, ready.join()); assert.ok(!ready.some(f => f.endsWith(':Контент')))
  assert.deepEqual((await all()).projects.map(p => p.name), ['Мой проект'])

  // a set-up continued in a new tab goes back too
  const url = page.url(); await page.goto('about:blank'); await page.goto(url); await promo.waitFor(); await click('Назад'); await chat.waitFor(); await page.goBack(); await cloud.waitFor()

  // the wrong account: back to the start and out; the set-up waits for the one who began it
  await click('Назад'); await models.waitFor(); await click('Назад'); await name.waitFor(); await click('Выйти из аккаунта'); await page.getByRole('heading', { name: 'Вход' }).waitFor()
  await signIn('e2e@example.com'); await name.waitFor(); assert.equal(await name.inputValue(), 'Бюро Ани')
  for (const next of ['Продолжить', 'Продолжить', 'Дальше', 'Взять готовый цикл', 'Пропустить']) await click(next)
  // Enter gives the first task, as in the chat before it; Shift+Enter is a new line
  await task.fill('Первая статья'); await task.press('Shift+Enter'); await task.pressSequentially('про кроссовки'); assert.equal(await task.inputValue(), 'Первая статья\nпро кроссовки')
  await task.press('Enter'); await app.first().waitFor(); assert.equal(await page.evaluate(() => localStorage.getItem('onboarding')), null)
  assert.ok(await page.evaluate(async () => { const { db } = await import('/src/db.ts' as string); return (await db.tasks.toArray()).some((t: { title: string; description: string }) => t.title === 'Первая статья' && t.description === 'про кроссовки') }))
  const inside = async (org: string, label: RegExp) => {
    await page.getByRole('button', { name: label }).first().waitFor(); await page.waitForTimeout(500)
    assert.equal(await page.locator('.onboard-preview').count(), 0); assert.equal(await page.evaluate(() => localStorage.getItem('orgId')), org)
  }
  // the mark kept from an earlier version, with this one organization only: a project or a page picked in the app says he works there; with neither the set-up goes on
  const only = before.orgs[0].id
  for (const kept of [{ projectId: before.projects[0].id }, { view: 'agents' }, {}] as Record<string, string>[]) {
    await page.evaluate(([orgId, kept]) => {
      for (const k of ['projectId', 'flowId', 'view']) localStorage.removeItem(k)
      for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v)
      localStorage.setItem('onboarding', JSON.stringify({ orgId, step: 'models' }))
    }, [only, kept] as const)
    await page.reload()
    if (Object.keys(kept).length) { await inside(only, /Бюро Ани/); await page.reload(); await inside(only, /Бюро Ани/) } else await models.waitFor()
  }
  await page.evaluate(id => { localStorage.removeItem('onboarding'); localStorage.setItem('projectId', id) }, before.projects[0].id); await page.reload(); await inside(only, /Бюро Ани/)
  console.log('first organization ok')

  // a second organization, thought better of: on the first step nothing is made, later the made one stays
  const create = async () => { await page.getByRole('button', { name: /Бюро Ани/ }).first().click(); await page.getByRole('menuitem', { name: 'Создать организацию' }).click() }
  const home = async () => { await page.getByRole('button', { name: /Бюро Ани/ }).first().waitFor(); assert.equal(await name.count(), 0) }
  await create(); await name.waitFor(); assert.equal(await button('Назад').count(), 0); await shot('other-org')
  await click('Выйти'); await home(); assert.equal((await all()).orgs.length, 1)
  await create(); await name.waitFor(); await page.goBack(); await home()   // the browser's «Назад» leaves the first step the same way
  await create(); await name.fill('Вторая'); await click('Продолжить'); await models.waitFor(); await shot('other-models'); await click('Выйти'); await home()
  await page.reload(); await home()
  await create(); await models.waitFor(); await click('Назад'); assert.equal(await name.inputValue(), 'Вторая'); await click('Продолжить'); await models.waitFor()
  assert.equal((await all()).orgs.length, 2)
  await page.reload(); await models.waitFor(); await click('Выйти'); await home()
  console.log('another organization ok')

  // opened from the switcher, the half-way one is where he works: a reload stays in it, with no runtime and with one, and asks nothing
  const second = (await all()).orgs.find(o => o.name === 'Вторая')!.id, first = before.orgs[0].id
  const pick = async (from: RegExp, to: RegExp) => { await page.getByRole('button', { name: from }).first().click(); await page.getByRole('menuitem', { name: to }).or(page.getByRole('menuitemradio', { name: to })).first().click() }
  const runtimes = async (org: string) => (await page.evaluate(async o => { const { db } = await import('/src/db.ts' as string); return db.runtimes.where('orgId').equals(o).count() }, org)) as number
  await pick(/Бюро Ани/, /Вторая/); await inside(second, /Вторая/); assert.equal(await runtimes(second), 0)
  await page.reload(); await inside(second, /Вторая/); await shot('reload-inside')
  const { code } = await post(`/api/orgs/${second}/runtimes`, {}); await post('/api/runtime/join', { code, root: '/x', url: 'http://h', host: 'box', engines: [], box: false })
  await page.waitForFunction(async o => { const { db } = await import('/src/db.ts' as string); return await db.runtimes.where('orgId').equals(o).count() > 0 }, second)
  await page.reload(); await inside(second, /Вторая/)
  // «Выйти» of a third one leads back to the one he was in, not to the first of the list
  await pick(/Вторая/, /Создать организацию/); await name.fill('Третья'); await click('Продолжить'); await models.waitFor(); await page.reload(); await models.waitFor()
  await click('Выйти'); await inside(second, /Вторая/); await page.reload(); await inside(second, /Вторая/)
  // a browser that kept the mark from before this rule, with no project remembered: it opens where he was, and stays there
  await page.evaluate(([orgId, from]) => { localStorage.removeItem('projectId'); localStorage.setItem('onboarding', JSON.stringify({ orgId, step: 'runtime', from })) }, [second, first])
  await page.reload(); await inside(second, /Вторая/); await page.reload(); await inside(second, /Вторая/)
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'projects', op: 'put', id: 'p2', doc: { id: 'p2', orgId: second, name: 'Дела', key: 'DEL', createdAt: 1 } }] })
  // the page of a task is of the organization he leaves: its address does not bring him back there on a reload
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'flows', op: 'put', id: 'f2', doc: { id: 'f2', projectId: 'p2', name: 'Дела', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [], edges: [] } }] })
  await pick(/Вторая/, /Бюро Ани/); await inside(first, /Бюро Ани/)
  await page.evaluate(async () => { const { db } = await import('/src/db.ts' as string); location.hash = `#/task/${(await db.tasks.toArray())[0].id}` })
  await page.getByRole('button', { name: 'Доска', exact: true }).first().waitFor(); await page.waitForTimeout(500); assert.match(page.url(), /#\/task\//)
  await pick(/Бюро Ани/, /Вторая/); await inside(second, /Вторая/); await page.reload(); await inside(second, /Вторая/)
  await page.evaluate(() => localStorage.removeItem('projectId'))
  console.log('reload inside ok')

  // on a phone, «Выйти» on every step and over the promo
  await page.setViewportSize({ width: 390, height: 844 })
  for (const step of ['team', 'models', 'runtime', 'cycles', 'tour', 'task']) {
    await page.evaluate(([orgId, step, from]) => { localStorage.setItem('orgId', orgId); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId, step, from })) }, [second, step, before.orgs[0].id])
    await page.reload(); await button('Выйти').waitFor(); if (step !== 'team') await button('Назад').waitFor(); if (step === 'tour') await page.waitForTimeout(9000); await shot(`phone-${step}`)
    for (const b of step === 'team' ? ['Выйти'] : ['Выйти', 'Назад']) { const r = (await button(b).boundingBox())!; assert.ok(r.x >= 0 && r.x + r.width <= 390 && r.y >= 0 && r.y + r.height <= 844, `${step} ${b} ${JSON.stringify(r)}`) }
  }
  // another account on this browser, invited and in no organization: not the first one's half-way set-up, but the way back to the invitation
  await post(`/api/orgs/${second}/invites`, { email: 'bob@example.com', role: 'member' })
  await post('/api/auth/logout', {}); await post('/api/auth/signup', { email: 'bob@example.com', name: 'Борис', password: 'e2e-password-1' })
  await post('/api/auth/logout', {}); await page.reload(); await page.getByRole('heading', { name: 'Вход' }).waitFor(); await signIn('bob@example.com')
  await click('Создать организацию'); await name.waitFor(); assert.equal(await name.inputValue(), 'Студия Бориса'); assert.equal(await button('Выйти').count(), 0)
  await click('Назад'); await page.getByText('Вас ждут в организации.').waitFor()
  assert.deepEqual(errors, []); console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
