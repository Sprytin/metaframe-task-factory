/**
 * Every name a person gave is edited where it stands (src/Editable.tsx), no model is called: two presses on a big screen
 * (the first still opens what it opened), a held finger at 390 px; another person sees the new name, a reload keeps it.
 * Run: node e2e/walk-rename.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Browser, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5591, BASE = `http://localhost:${WEB}`, PW = 'e2e-password-1'
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5592', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser: Browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const newPage = async (phone = false) => {
  const c = await browser.newContext({ locale: 'ru-RU', viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: phone, isMobile: phone, colorScheme: 'dark' }); c.setDefaultTimeout(8000)
  const p = await c.newPage(); p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); return p
}
const post = async (p: Page, path: string, data: unknown) => { const r = await p.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const ann = await newPage(), bob = await newPage()
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post(ann, '/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
let n = 0
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) }) } }
const name = (at: Locator, text: string) => at.locator('.editable:visible').filter({ hasText: new RegExp(`^${text}$`) }).first()
const editing = (p: Page) => p.locator('[data-on]')
const same = (a: { x: number; y: number; width: number; height: number } | null, b: typeof a) => a && b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.height - b.height) < 1
/** Two real presses in one place, 120 ms apart; the name may be under a sheet by the second. */
const twice = async (p: Page, l: Locator) => { const b = (await l.boundingBox())!, x = b.x + Math.min(12, b.width / 2), y = b.y + b.height / 2; await p.mouse.click(x, y); await p.waitForTimeout(120); await p.mouse.click(x, y); await editing(p).waitFor() }
const type = async (p: Page, to: string) => { await p.keyboard.type(to); await p.keyboard.press('Enter'); await editing(p).waitFor({ state: 'detached' }) }
const stage = ann.locator('.stage'), side = ann.locator('aside.side'), head = ann.locator('.stage > header')
/** Opens the name by two presses; nothing moves; the new name stands. */
const rename = async (at: Locator, from: string, to: string, shotName?: string, stays = true) => {
  const l = name(at, from); await l.hover(); await ann.waitForTimeout(350); const box = await l.boundingBox(); await twice(ann, l); await ann.waitForTimeout(350)   // a card rises under the pointer by itself
  if (stays) assert.ok(same(box, await editing(ann).boundingBox()), `${from}: the layout jumps ${JSON.stringify([box, await editing(ann).boundingBox()])}`)
  if (shotName) await shot(ann, shotName)
  await type(ann, to); await name(at, to).waitFor(); console.log(`ok ${from} → ${to}`)
}
const go = async (hash: string) => { await ann.evaluate(h => { location.hash = h }, hash); await ann.waitForTimeout(500) }
const step = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
const unfold = async (p: Page) => { for (const l of [p.locator('section[data-drop][title]'), p.getByRole('button', { name: /^Ещё \d+$/ })]) while (await l.count()) await l.first().click() }   // «Табло» folds quiet tasks
try {
  await post(ann, '/api/auth/signup', { email: 'ann@example.com', name: 'Анна', password: PW })
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude Max', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 })
  await put('skills', { id: 'sk1', orgId: 'o1', name: 'implement', description: 'Делает задачу', body: 'Текст', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: 'Пишет код', thinking: 'low', skills: ['implement'], mcp: [], tools: ['Read'], systemPrompt: '', lifetime: 'task', createdAt: 1 })
  await put('agents', { id: 'a2', orgId: 'o1', name: 'lead', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', thinking: 'low', skills: [], mcp: [], tools: ['Read'], systemPrompt: '', lifetime: 'task', createdAt: 2 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', updatedAt: 1, edges: [], nodes: [step('plan', 0, { kind: 'human', title: 'План' }), step('work', 300, { kind: 'step', title: 'Работа', agent: 'dev', skill: 'implement', disabled: true }), step('look', 600, { kind: 'human', title: 'Осмотр' }), step('more', 900, { kind: 'human', title: 'Показ' }), step('done', 1200, { kind: 'end', title: 'Готово' })] })
  const task = (id: string, key: number, title: string, stepId: string, more = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, description: 'Первая строка', stepId, state: 'waiting', priority: 'normal', createdAt: key, updatedAt: key, ...more })
  await task('t1', 1, 'Левая задача', 'plan'); await task('t2', 2, 'Правая задача', 'done'); await task('t3', 3, 'Внутри', 'plan', { parentId: 't1', assignee: 'dev' })
  const { invites } = await post(ann, '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' })
  await post(bob, '/api/auth/signup', { email: 'bob@example.com', name: 'Борис', password: PW }); await post(bob, '/api/invites/accept', { token: invites[0].token })
  await ann.goto(BASE); await bob.goto(BASE)
  for (const p of [ann, bob]) { await p.locator('[data-org], .stage').first().waitFor(); if (await p.locator('[data-org]').count()) await p.locator('[data-org]').first().click(); await p.locator('.stage').waitFor() }
  await go('#/cycle/f1')

  // the header: Enter saves and the other person sees it at once; Esc and an empty name change nothing; a press elsewhere saves
  await name(head, 'Разработка').hover(); await shot(ann, 'header-hover')
  await rename(head, 'Разработка', 'Выпуск сайта', 'header-edit'); await name(side, 'Выпуск сайта').waitFor(); await name(bob.locator('aside.side'), 'Выпуск сайта').waitFor()
  await twice(ann, name(head, 'Выпуск сайта')); await ann.keyboard.type('Не то'); await ann.keyboard.press('Escape'); await name(head, 'Выпуск сайта').waitFor()
  await twice(ann, name(head, 'Выпуск сайта')); await ann.keyboard.press('Backspace'); await ann.keyboard.press('Enter'); await name(head, 'Выпуск сайта').waitFor()
  await twice(ann, name(head, 'Выпуск сайта')); await ann.keyboard.type('Выпуск'); await ann.locator('.canvas-dots').click({ position: { x: 30, y: 500 } }); await name(side, 'Выпуск').waitFor()
  await rename(head, 'Сайт', 'Мой сайт'); await name(side, 'Мой сайт').waitFor()
  // a space in a sidebar row types a space, it does not press the row
  await rename(side, 'Выпуск', 'Выпуск два слова', 'sidebar-edit'); await name(head, 'Выпуск два слова').waitFor()
  await rename(side, 'Мой сайт', 'Наш сайт'); await ann.getByText('Открыто', { exact: true }).waitFor()   // the first press opened the project
  await rename(head, 'Наш сайт', 'Сайт'); await shot(ann, 'project')
  await twice(ann, name(stage.locator('.page-dash'), 'Выпуск два слова')); await type(ann, 'Разработка'); await name(head, 'Разработка').waitFor(); console.log('ok the home card: its cycle opened, the name in the header')
  await side.getByTitle('Действия').last().click(); await ann.getByRole('button', { name: 'Переименовать' }).click(); await editing(ann).waitFor(); await type(ann, 'Разработка 2'); await name(head, 'Разработка 2').waitFor()

  // the scheme: the card in the open, the card the step's sheet covers, the sheet itself
  const canvas = ann.locator('.canvas-dots'), sheet = ann.locator('aside.float-pane')
  await rename(canvas, 'План', 'Замысел', 'step-edit'); await name(sheet, 'Замысел').waitFor()
  await sheet.getByTitle('Закрыть').click(); await twice(ann, name(canvas, 'Готово')); assert.equal(await sheet.locator('[data-on]').count(), 1, 'a covered step is edited in the sheet'); await type(ann, 'Сделано'); await name(canvas, 'Сделано').waitFor()
  await name(sheet, 'Сделано').click(); await ann.keyboard.press('End'); await ann.keyboard.type(' точно'); await ann.keyboard.press('Enter'); await name(canvas, 'Сделано точно').waitFor()
  await ann.getByText('Сохранено', { exact: true }).waitFor(); await ann.waitForTimeout(600)

  // the board: a column, a card beside the sheet and one under it, the sheet, a subtask, the description
  await go('#/board/f1'); await rename(stage, 'Замысел', 'Идея', 'column-edit')
  await rename(stage.locator('.task-row'), 'Левая задача', 'Первая задача', 'card-edit'); await name(sheet, 'Первая задача').waitFor()
  await name(sheet, 'Первая задача').click(); await editing(ann).waitFor(); await ann.keyboard.press('End'); await ann.keyboard.type(' дня'); await shot(ann, 'task-title'); await ann.keyboard.press('Enter'); await name(stage.locator('.task-row'), 'Первая задача дня').waitFor()
  await twice(ann, name(sheet, 'Внутри')); await type(ann, 'Вложенная'); await name(stage.locator('.task-row'), 'Вложенная').waitFor()
  const text = sheet.locator('textarea').first()
  await sheet.getByText('Первая строка').click(); await text.waitFor(); await ann.keyboard.press('Enter'); await ann.waitForTimeout(100); await ann.keyboard.type('Вторая', { delay: 80 }); await ann.waitForTimeout(200); assert.equal(await text.inputValue(), 'Первая строка\nВторая')
  await name(sheet, 'Вложенная').click(); await sheet.getByText('Вторая').waitFor(); await ann.keyboard.press('Escape')
  await sheet.locator('.md').first().click(); await text.waitFor(); await ann.keyboard.type('лишнее', { delay: 80 }); await ann.keyboard.press('Escape'); await ann.waitForTimeout(300); assert.equal(await sheet.getByText('лишнее').count(), 0, 'Esc takes the description back')
  await sheet.getByTitle('Закрыть (Esc)').click(); await stage.locator('.sub-bar-scroll').evaluate(e => { e.scrollLeft = 1e4 })
  await unfold(ann); await twice(ann, name(stage.locator('.task-row'), 'Правая задача')); await ann.waitForTimeout(400); assert.equal(await sheet.locator('[data-on]').count(), 1, 'a covered card is edited in the sheet'); await shot(ann, 'card-under-sheet'); await type(ann, 'Последняя задача'); await name(stage.locator('.task-row'), 'Последняя задача').waitFor()
  await sheet.getByTitle('Закрыть (Esc)').click(); await ann.getByRole('button', { name: 'Список', exact: true }).click()
  await rename(stage, 'Идея', 'План', 'list-step'); await rename(stage.locator('.task-row'), 'Вложенная', 'Внутри'); await sheet.getByTitle('Закрыть (Esc)').click()

  // the organization's pages; steps, tasks and agents follow a new name of an agent and of a skill
  await ann.getByRole('button', { name: 'Агенты', exact: true }).click()
  await rename(stage, 'dev', 'Разработчик', 'agent-edit'); await name(stage.locator('.page-read'), 'Разработчик').click(); await ann.keyboard.press('End'); await ann.keyboard.type(' сайта'); await ann.keyboard.press('Enter'); await stage.getByText('Разработчик сайта').nth(1).waitFor()
  await twice(ann, name(stage, 'lead')); await ann.keyboard.type('разработчик САЙТА'); await ann.keyboard.press('Enter'); await name(stage, 'разработчик САЙТА 2').waitFor()   // taken, whatever the case: the next one
  // a double click makes one, the next one gets the next name
  const add = ann.getByRole('button', { name: 'Новый агент', exact: true }).first(), named = async (table: string) => (await (await ann.request.get(`${BASE}/api/snapshot`)).json()).tables[table].map((d: { name: string }) => d.name).sort()
  await add.dblclick(); await name(stage, 'Новый агент').waitFor(); await ann.waitForTimeout(700); await add.click(); await name(stage, 'Новый агент 2').waitFor(); await ann.waitForTimeout(500); await shot(ann, 'agents-twice')
  assert.deepEqual(await named('agents'), ['Новый агент', 'Новый агент 2', 'Разработчик сайта', 'разработчик САЙТА 2'])
  await ann.getByRole('button', { name: 'Секреты', exact: true }).click(); const secret = ann.getByRole('button', { name: 'Новый секрет' })
  await secret.dblclick(); await name(stage, 'NEW_SECRET').waitFor(); await ann.waitForTimeout(700); await name(stage, 'NEW_SECRET').click(); await ann.keyboard.press('Control+A'); await type(ann, 'api token'); await name(stage, 'API_TOKEN').waitFor()
  await secret.click(); await name(stage, 'NEW_SECRET').click(); await ann.keyboard.press('Control+A'); await type(ann, 'API_TOKEN'); await name(stage, 'API_TOKEN_2').waitFor(); await ann.waitForTimeout(500); await shot(ann, 'secrets-twice')
  assert.deepEqual(await named('secrets'), ['API_TOKEN', 'API_TOKEN_2']); console.log('ok one from a double click, no twins')
  await ann.getByRole('button', { name: 'Скиллы', exact: true }).first().click(); await rename(stage, 'implement', 'do-work')
  const docs = async () => (await (await ann.request.get(`${BASE}/api/snapshot`)).json())
  await ann.waitForTimeout(500); const all = JSON.stringify(await docs());
  assert.ok(!all.includes('"agent":"dev"') && !all.includes('"assignee":"dev"') && !all.includes('"implement"'), 'a step, a task or an agent holds the old name'); assert.ok(all.includes('"agent":"Разработчик сайта"') && all.includes('"skill":"do-work"'))
  await ann.getByRole('button', { name: 'Подписки', exact: true }).click(); await rename(stage, 'Основной', 'Общий', 'pool-edit'); assert.equal(await ann.getByText('Какие подписки объединить').count(), 0, 'the pool window the first press opened is gone')
  await rename(stage, 'Claude Max', 'Claude рабочая'); await sheet.getByTitle('Закрыть').click()

  // the organization: its owner renames it, a member's two presses only open and close the menu
  await rename(side, 'Студия', 'Мастерская', 'org-edit'); await bob.locator('aside.side').getByText('Мастерская').waitFor()
  const theirs = bob.locator('aside.side').getByText('Мастерская'); assert.equal(await theirs.evaluate(e => e.classList.contains('editable')), false); await theirs.dblclick(); await bob.waitForTimeout(700); assert.equal(await editing(bob).count(), 0)

  await ann.reload(); await go('#/cycle/f1'); await name(head, 'Разработка 2').waitFor(); await name(side, 'Мастерская').waitFor(); await name(ann.locator('.canvas-dots'), 'План').waitFor(); console.log('ok after a reload')

  // a phone: a tap still opens, a held finger edits, nothing zooms
  const phone = await newPage(true), cdp = await phone.context().newCDPSession(phone)
  await post(phone, '/api/auth/login', { email: 'ann@example.com', password: PW }); await phone.goto(BASE); await phone.locator('[data-org], .stage').first().waitFor()
  if (await phone.locator('[data-org]').count()) await phone.locator('[data-org]').first().tap(); await phone.locator('.stage').waitFor()
  const hold = async (l: Locator, to: string, shotName: string) => {
    await l.waitFor(); await phone.waitForTimeout(300); const b = (await l.boundingBox())!, touchPoints = [{ x: b.x + Math.min(12, b.width / 2), y: b.y + b.height / 2 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints }); await phone.waitForTimeout(600); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await editing(phone).waitFor(); assert.equal(await phone.evaluate('document.activeElement?.hasAttribute("data-on")'), true); assert.ok(same(b, await editing(phone).boundingBox()), `${to}: jumps`); await shot(phone, `phone-${shotName}`)
    await type(phone, to); assert.equal(await phone.evaluate('visualViewport.scale'), 1); assert.ok(await phone.evaluate<number>('document.documentElement.scrollWidth') <= 390); console.log(`ok phone ${to}`)
  }
  const go2 = (h: string) => phone.evaluate(x => { location.hash = x }, h)
  const there = phone.locator('.stage'), rail = phone.locator('aside.side')
  // the cycle's own name has no room in the header at this width: there it is renamed in the side panel
  await go2('#/open/project'); await hold(name(phone.locator('.stage > header'), 'Сайт'), 'Сайт 1', 'header'); await go2('#/cycle/f1')
  await hold(name(phone.locator('.canvas-dots'), 'Осмотр'), 'Смотр', 'step'); await phone.waitForTimeout(700)
  await phone.locator('.stage button').first().tap(); await hold(name(rail, 'Разработка 2'), 'Разработка', 'sidebar'); await hold(name(rail, 'Сайт 1'), 'Сайт 2', 'sidebar-project'); await hold(name(rail, 'Мастерская'), 'Студия', 'org')
  await phone.touchscreen.tap(370, 600); await phone.locator('aside.over').waitFor({ state: 'detached' })
  await go2('#/board/f1'); await hold(name(there.locator('.task-row'), 'Первая задача дня'), 'Задача с телефона', 'card'); assert.equal(await phone.locator('aside.float-pane').count(), 0, 'a held finger does not open the task')
  await hold(name(there, 'План'), 'Замысел', 'column')
  await name(there.locator('.task-row'), 'Задача с телефона').tap(); await name(phone.locator('aside.float-pane'), 'Задача с телефона').tap(); await editing(phone).waitFor(); await shot(phone, 'phone-task'); await phone.keyboard.press('Escape')
  await phone.locator('aside.float-pane').getByTitle('Закрыть (Esc)').tap()
  await go2('#/open/agents'); await hold(name(there, 'разработчик САЙТА 2'), 'Старший', 'agent')
  await go2('#/open/skills'); await hold(name(there, 'do-work'), 'implement', 'skill')
  await go2('#/open/subs'); await hold(name(there, 'Общий'), 'Основной', 'pool')
  console.log('PASS')
} catch (e) { for (const [i, c] of browser.contexts().entries()) if (shots) await c.pages()[0]?.screenshot({ path: join(shots, `failed-${i}.png`) }).catch(() => {}); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
