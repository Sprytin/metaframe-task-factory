/**
 * A walk on a walk-env of its own, no model is called: a skill made
 * from both pickers of a step, the fields of the new-task form, and the form dragged off the middle into a window. What
 * the page says is checked against what the server holds.
 * Run: node e2e/walk-step-skill.ts [folder for screenshots]
 * WALK_MODEL=1: the helper model writes the skills, on the server's own Claude login (three paid calls).
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], model = process.env.WALK_MODEL === '1'
const WEB = 5393, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off', ...(model ? { SDLC_SERVER_LOGIN: '1' } : {}) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
let page: Page = await ctx.newPage()
const errors: string[] = []
const watch = (p: Page) => { p.on('pageerror', e => errors.push(e.message)); p.setDefaultTimeout(10_000) }
watch(page)
type Doc = { id: string } & Record<string, any>
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r }
const put = (table: string, doc: Doc) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
/** What the server holds. */
const rows = async (table: string): Promise<Doc[]> => (await (await ctx.request.get(`${BASE}/api/snapshot`)).json()).tables[table]
const until = async <T>(what: string, f: () => Promise<T | undefined | false>): Promise<T> => { for (let i = 0; i < 50; i++) { const x = await f(); if (x) return x; await new Promise(r => setTimeout(r, 150)) } throw new Error(`never: ${what}`) }
const taskNamed = (title: string) => until(`task ${title}`, async () => (await rows('tasks')).find(t => t.title === title))
const skillOf = async (step: string) => (await rows('flows')).find(f => f.id === 'f1')!.nodes.find((n: Doc) => n.id === step).data.skill as string | undefined
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const pass = (id: string) => console.log(`pass ${id}`)
const scheme = async () => { await page.goto(`${BASE}/#/cycle/f1`); await page.locator('.react-flow__node[data-id="work"]').waitFor(); await page.waitForTimeout(500) }
const card = () => page.locator('.react-flow__node[data-id="work"]')
const panelSkill = () => page.locator('aside', { has: page.getByText('Результат шага') }).locator('button[aria-haspopup="listbox"]').nth(1)
const newSkill = () => page.getByRole('option', { name: 'Новый скилл' })
const draft = () => page.getByPlaceholder('Что должен уметь агент? Своими словами')
const makeSkill = async (name: string) => {
  await page.getByPlaceholder('Название', { exact: true }).fill(name); await draft().fill('Проверь верстку на телефоне и приложи снимки')
  await page.getByRole('button', { name: 'Собрать' }).click()
  const save = page.getByRole('button', { name: 'Сохранить' }); await save.waitFor({ timeout: 100_000 }); await until('review', () => save.isEnabled()); assert.equal(await page.getByText('по шаблону').count(), model ? 0 : 1); await shot(`skill-${name}`)
  // the star of every other field (e2e/walk-helper.ts walks it): Esc closes its window only
  const star = page.locator('.scrim [data-star]'), ask = page.locator('[data-star-window]:not(.exiting)').getByLabel('Просьба помощнику')
  await star.click(); await ask.fill('только iPhone'); await shot(`skill-${name}-star`); await ask.press('Escape'); await ask.waitFor({ state: 'detached' }); assert.ok(await save.isVisible())
  await save.click(); await draft().waitFor({ state: 'detached' })
}
const form = () => page.locator('[data-new-task]'), title = () => page.getByPlaceholder('Что нужно сделать')
const chip = (n: number) => form().locator('button[aria-haspopup="listbox"]').nth(n)   // step, assignee, priority, parent
const choose = async (n: number, name: string | RegExp) => { await chip(n).click(); await page.getByRole('option', { name }).first().click() }
const drag = async (dx: number, dy: number) => {
  const b = (await form().boundingBox())!, x = b.x + 60, y = b.y + 20
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 20, y + 5, { steps: 3 }); await page.mouse.move(x + dx, y + dy, { steps: 12 }); await page.mouse.up()
}
const scrim = () => page.locator('.scrim').count()
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('skills', { id: 'k1', orgId: 'o1', name: 'implement', description: '', body: '# implement', createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const flow = (id: string, name: string) => ({ id, projectId: 'p1', name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement', prompt: 'Дифф и тесты' }), node('ok', 600, { kind: 'human', title: 'Приёмка' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'ok' }, { id: 'e3', source: 'ok', target: 'done' }] })
  await put('flows', flow('f1', 'Разработка')); await put('flows', flow('f2', 'Другой цикл'))
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Старая задача', stepId: 'in', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })

  // ---- US1: a skill from the step ----
  await scheme()
  await card().locator('button[aria-haspopup="listbox"]').nth(1).click(); await shot('picker-card')
  await newSkill().click(); await draft().waitFor(); await shot('skill-ask')
  await page.keyboard.press('Escape'); await draft().waitFor({ state: 'detached' })
  assert.equal(await skillOf('work'), 'implement'); assert.equal((await rows('skills')).length, 1)
  await card().locator('button[aria-haspopup="listbox"]').nth(1).click(); await newSkill().click(); await makeSkill('mobile-check')
  await card().getByText('mobile-check').waitFor(); await until('saved', async () => await skillOf('work') === 'mobile-check'); pass('US1-AS1')
  // from the panel: cancelled by each way out, then saved under a taken name, by the keyboard
  await card().getByText('В работе').click(); await panelSkill().waitFor()
  for (const out of [() => page.keyboard.press('Escape'), () => page.mouse.click(20, 880), () => page.locator('.scrim button:has(.lucide-x)').click()]) {
    await panelSkill().click(); await newSkill().click(); await draft().fill('текст'); await out(); await draft().waitFor({ state: 'detached' })
    await panelSkill().waitFor(); assert.match(await panelSkill().innerText(), /mobile-check/)
  }
  // Backspace on a button of the popup must not delete the step chosen under it
  await panelSkill().click(); await newSkill().click(); await page.getByRole('button', { name: 'Пустой скилл' }).focus(); await page.keyboard.press('Backspace'); await page.keyboard.press('Escape')
  assert.equal(await card().count(), 1); assert.equal((await rows('skills')).length, 2); assert.equal(await skillOf('work'), 'mobile-check'); pass('US1-AS3')
  await panelSkill().click(); await page.waitForTimeout(200); for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp'); await shot('picker-panel')
  for (let i = 0; i < 8 && !await page.locator('button[data-hot]', { hasText: 'Новый скилл' }).count(); i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter'); await draft().waitFor(); pass('US1-AS5')
  await makeSkill('mobile-check'); await until('numbered', async () => await skillOf('work') === 'mobile-check-2')
  assert.match((await rows('skills')).find(s => s.name === 'mobile-check-2')!.body, /^---\nname: mobile-check-2\n[\s\S]*\n---\n\n\S/)
  assert.match(await panelSkill().innerText(), /mobile-check-2/); await shot('panel-after'); pass('US1-AS2'); pass('US1-AS4')

  // ---- US2: the fields ----
  const board = async () => { await page.getByRole('button', { name: 'Доска' }).click(); await page.getByTitle('Новая задача (C)').waitFor() }
  const open = async () => { await page.getByTitle('Новая задача (C)').click(); await title().waitFor() }
  await board(); await open(); await shot('form-middle')
  await title().fill('Быстрая'); await page.keyboard.press('Enter'); await title().waitFor({ state: 'detached' })
  const quick = await taskNamed('Быстрая'); assert.equal(quick.stepId, 'in'); assert.equal(quick.assignee, undefined); assert.equal(quick.hold, undefined); assert.equal(quick.agentRun, undefined); pass('US2-AS1')
  const me = (await rows('people'))[0].userId as string
  await open(); await title().fill('Сама сделаю'); await choose(0, 'В работе'); assert.match(await chip(1).innerText(), /Как в цикле/)
  await chip(1).click(); await shot('form-who'); await page.getByRole('option', { name: /Анна/ }).click()
  await form().getByTitle('Ещё', { exact: true }).click(); assert.equal(await form().getByText('Запустить сразу').count(), 0)
  await form().getByText('Добавить подзадачу').click(); await page.keyboard.type('Её часть')
  await form().getByText('Завершить, когда все подзадачи готовы').click(); await shot('form-more')
  await page.keyboard.press('Control+Enter'); await form().getByRole('button', { name: /^Создать/ }).click({ timeout: 2000 }).catch(() => {})
  const mine = await taskNamed('Сама сделаю'), part = await taskNamed('Её часть'); await page.waitForTimeout(800)
  for (const t of await rows('tasks').then(l => l.filter(t => [mine.id, part.id].includes(t.id)))) { assert.equal(t.stepId, 'work'); assert.equal(t.assignee, me); assert.equal(t.agentRun, undefined); assert.equal(t.hold, true) }
  assert.equal((await rows('tasks')).filter(t => t.title === 'Сама сделаю').length, 1); assert.equal(part.parentId, mine.id); pass('US2-AS2')
  assert.equal(mine.autoClose, true); assert.equal(part.autoClose, undefined); pass('US2-AS4')
  await open(); await title().fill('Подождёт'); await choose(0, 'В работе'); await form().getByTitle('Ещё', { exact: true }).click(); await form().getByText('Запустить сразу').click(); await page.getByRole('button', { name: /^Создать задачу/ }).click()
  const held = await taskNamed('Подождёт'); await page.waitForTimeout(600); assert.equal(held.hold, true); assert.equal((await taskNamed('Подождёт')).agentRun, undefined)
  await open(); await title().fill('Сразу в дело'); await form().getByTitle('Ещё', { exact: true }).click(); await form().getByText('Запустить сразу').click(); await page.getByRole('button', { name: /^Создать задачу/ }).click()
  const ran = await until('started', async () => { const t = await taskNamed('Сразу в дело'); return t.agentRun && t }); assert.equal(ran.stepId, 'work'); pass('US2-AS3')

  // ---- US3: the window ----
  await open(); await title().fill('Из окна'); assert.equal(await scrim(), 1)
  await drag(420, 160); assert.equal(await form().getAttribute('data-new-task'), 'window'); assert.equal(await scrim(), 0); await shot('form-window')
  const left = (await form().boundingBox())!
  await page.locator('[data-key="end:in"][title]').press('Enter'); await page.locator('.task-row', { hasText: 'Старая задача' }).click(); await page.getByTitle('Удалить задачу').waitFor(); assert.equal(await title().inputValue(), 'Из окна'); await shot('form-over-task')
  await page.getByTitle(/^Закрыть \(Esc\)/).click()
  await title().focus(); await page.keyboard.press('Escape'); assert.equal(await title().inputValue(), 'Из окна')
  await page.getByRole('button', { name: 'Скиллы' }).click(); await page.getByText('Инструкция для агента').first().waitFor(); assert.equal(await title().inputValue(), 'Из окна')
  await page.getByRole('button', { name: 'Другой цикл' }).first().click(); await page.waitForTimeout(400); assert.equal(await title().inputValue(), 'Из окна'); pass('US3-AS1')
  await page.reload(); await title().waitFor(); assert.equal(await title().inputValue(), 'Из окна'); assert.deepEqual(await form().boundingBox().then(b => [b!.x, b!.y]), [left.x, left.y]); await shot('form-after-reload'); pass('US3-AS4')
  // pressed again with something written: the same form, the focus in it
  await board(); await page.getByTitle('Новая задача (C)').click(); assert.equal(await title().count(), 1); assert.equal(await title().inputValue(), 'Из окна'); assert.ok(await title().evaluate(e => e.matches(':focus')))
  await drag(-300, 100)
  await title().focus(); await page.keyboard.press('Enter'); await title().waitFor({ state: 'detached' })
  assert.equal((await taskNamed('Из окна')).flowId, 'f1'); pass('US3-AS2')
  await page.reload(); await page.getByTitle('Новая задача (C)').waitFor(); assert.equal(await title().count(), 0)
  await open(); const again = (await form().boundingBox())!; assert.equal(await form().getAttribute('data-new-task'), 'window'); assert.equal(Math.round(again.x), Math.round(left.x - 300))
  // dragged to the bottom it still shows its button as it grows
  await drag(0, 900); for (let i = 0; i < 6; i++) { await form().getByText('Добавить подзадачу').click(); await page.keyboard.type(`часть ${i}`) }
  await page.waitForTimeout(200); const low = (await form().boundingBox())!; assert.ok(low.y >= 8 && low.y + low.height <= 893, `${low.y}+${low.height}`)
  await form().getByTitle('Вернуть в середину').click(); assert.equal(await scrim(), 1); await page.keyboard.press('Escape')
  if (await title().count()) await page.mouse.click(5, 895)
  await title().waitFor({ state: 'detached' }); await open(); assert.equal(await form().getAttribute('data-new-task'), 'middle'); await page.keyboard.press('Escape'); pass('US3-AS3')

  // ---- 390 px ----
  await page.close(); page = await ctx.newPage(); watch(page); await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/#/cycle/f1`); await page.waitForTimeout(900); await page.getByRole('button', { name: 'Доска' }).click(); await page.getByTitle('Новая задача (C)').click(); await title().waitFor()
  assert.equal(await form().getByTitle(/окно|середину/).count(), 0); await drag(100, 120); assert.equal(await form().getAttribute('data-new-task'), 'middle'); assert.equal(await scrim(), 1)
  await form().getByTitle('Ещё', { exact: true }).click(); await shot('phone-form'); const b = (await form().boundingBox())!; assert.ok(b.x >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844)
  assert.ok(await form().evaluate(e => [...e.querySelectorAll('button')].every(x => x.getBoundingClientRect().right <= 390)))
  await title().fill('С телефона'); await page.keyboard.press('Enter'); await taskNamed('С телефона'); pass('US3-AS5')
  await page.getByRole('button', { name: 'Схема' }).click(); await card().waitFor(); await page.waitForTimeout(600)
  // the card's picker, then the panel's, on the phone
  await card().locator('button[aria-haspopup="listbox"]').nth(1).click(); await newSkill().click(); await draft().waitFor(); await shot('phone-skill'); await page.keyboard.press('Escape'); await draft().waitFor({ state: 'detached' })
  assert.equal(await skillOf('work'), 'mobile-check-2')
  await card().getByText('В работе').click(); await panelSkill().click(); await shot('phone-picker'); await newSkill().click(); await makeSkill('phone-skill'); await until('phone skill', async () => await skillOf('work') === 'phone-skill'); await shot('phone-panel'); pass('US1 at 390')
  await page.goto(`${BASE}/#/cycle/f1`); await page.reload(); await page.waitForTimeout(600)
  const add = page.getByRole('button', { name: 'Новый цикл' }); if (!await add.isVisible().catch(() => false)) await page.locator('header button').first().click()
  await add.click(); const cycle = page.locator('[data-new-cycle]'); await cycle.waitFor(); await shot('phone-cycle'); const c = (await cycle.boundingBox())!
  assert.ok(c.x >= 0 && c.x + c.width <= 390 && c.y + c.height <= 844); pass('new cycle at 390')
  assert.deepEqual(errors, [])
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e, errors); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
