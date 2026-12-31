/**
 * The helper beside every text written for an agent, on a walk-env of its own with the
 * fake engine, so no model is called: at 1440 and 390 px, in every place, an error, a refusal, an accepted proposal and
 * its return, checked against what the server holds.
 * Run: node e2e/walk-helper.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5395, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5396', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SERVER_LOGIN: '1', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs') }, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
walk.stdout.on('data', d => { said += d })
const heard = async (word: string) => { for (let i = 0; i < 300; i++) { if (said.includes(word)) return; if (walk.exitCode !== null) break; await new Promise(r => setTimeout(r, 150)) } throw new Error(said) }
await heard('WALK_READY')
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
const rows = async (table: string): Promise<Doc[]> => (await (await ctx.request.get(`${BASE}/api/snapshot`)).json()).tables[table]
const one = async (table: string, id: string) => (await rows(table)).find(d => d.id === id)!
const step = async () => (await one('flows', 'f1')).nodes.find((n: Doc) => n.id === 'work').data
const until = async (what: string, f: () => Promise<unknown>) => { for (let i = 0; i < 50; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 150)) } throw new Error(`never: ${what}`) }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const pass = (id: string) => console.log(`pass ${id}`)

// `:visible`: the app keeps hidden copies of its pages warm
const row = (f: string) => page.locator(`[data-helper="${f}"]:visible`), offer = (f: string) => page.locator(`[data-offer="${f}"]:visible`)
const star = (f: string) => row(f).locator('[data-star]'), win = () => page.locator('[data-star-window]:not(.exiting)'), words = () => win().getByLabel('Просьба помощнику'), btn = (f: string, name: string) => row(f).getByRole('button', { name, exact: true })
// the server takes twenty presses a minute from one organization: a restart forgets them (and shows that a page outlives one)
let presses = 0
const press = async (f: string, word = '') => {
  if (++presses > 18) { said = ''; walk.kill('SIGUSR2'); await heard('WALK_SERVER_RESTARTED'); presses = 1 }
  if (!await win().count()) { await star(f).scrollIntoViewIfNeeded(); await page.waitForTimeout(150); await star(f).click() }   // a scroll closes the window, as every other list
  await words().fill(word)
  if (word) await words().press('Enter'); else await win().getByRole('button', { name: 'Улучшить', exact: true }).click()
}
const inside = async (l: Locator, what: string) => {
  const w = page.viewportSize()!.width, b = (await l.boundingBox())!; assert.ok(b.x >= 0 && b.x + b.width <= w, `${what}: ${b.x}+${b.width} in ${w}`)
  assert.ok(await l.evaluate(e => [...e.querySelectorAll('button, input')].every(x => { const r = x.getBoundingClientRect(), p = e.getBoundingClientRect(); return r.left >= p.left - 1 && r.right <= p.right + 1 })), `${what}: a control sticks out`)
}

/** The one star: the same size, colour and icon everywhere, the last thing in its row, its window over it and inside the screen. */
let look = ''
const same = async (f: string, what: string) => {
  const is = await star(f).evaluate(e => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return [r.width, r.height, c.borderRadius, c.color, c.backgroundColor, e.querySelector('svg')!.getBoundingClientRect().width, e.parentElement!.lastElementChild === e].join(' ') })
  look ||= is; assert.equal(is, look, `${what}: another star`); assert.equal(await page.getByPlaceholder('Что поправить?').count(), 0, what)
  await star(f).click(); await words().waitFor(); await until(`${what}: the words take the cursor`, () => words().evaluate(e => e === document.activeElement)); await page.waitForTimeout(350)
  const s = (await star(f).boundingBox())!, w = (await win().boundingBox())!; assert.ok(w.y + w.height <= s.y, `${what}: the window is not over the star`); await inside(win(), what)
  await shot(`${what}-1-window`); await words().press('Escape'); await win().waitFor({ state: 'detached' }); await star(f).hover({ trial: true }); await page.mouse.move(0, 0)
}

interface Place { name: string; field: string; open: () => Promise<unknown>; read: () => Promise<string> }
/** AS1-AS4 in one place. */
async function place(size: string, p: Place) {
  await p.open(); const f = p.field, id = `${p.name}-${size}`
  await row(f).waitFor(); await row(f).scrollIntoViewIfNeeded(); const before = await p.read(); await inside(row(f), id); await shot(`${id}-1-row`); await same(f, id)
  await press(f, 'сбой'); await win().getByRole('alert').waitFor(); assert.match(await win().getByRole('alert').innerText(), /Помощник не ответил/); await inside(win(), id)
  if (size === '390') await shot(`${id}-2-error`)
  assert.equal(await p.read(), before)
  await press(f); await offer(f).waitFor(); assert.match(await offer(f).innerText(), /Готово, когда тесты зелёные/); await inside(offer(f), id); await offer(f).scrollIntoViewIfNeeded(); await shot(`${id}-3-offer`)
  await btn(f, 'Не надо').click(); await offer(f).waitFor({ state: 'detached' }); assert.equal(await p.read(), before)
  await press(f, 'назови срок'); await offer(f).waitFor(); await btn(f, 'Принять').click(); await offer(f).waitFor({ state: 'detached' })
  await until(`${id} taken`, async () => (await p.read()).includes('По просьбе: назови срок.')); assert.ok((await p.read()).startsWith(before.trim())); await row(f).scrollIntoViewIfNeeded(); await shot(`${id}-4-taken`)
  await btn(f, 'Вернуть').click(); await until(`${id} given back`, async () => await p.read() === before); assert.equal(await btn(f, 'Вернуть').count(), 0)
  pass(id)
}

const PROMPT = 'Ты разработчик.\nПишешь код так, чтобы его читали люди.', SKILL = '---\nname: implement\ndescription: Когда пора писать код\n---\n\nПочини причину, а не след.\nПрогони тесты.\n'
const go = async (hash: string) => { await page.goto('about:blank'); await page.goto(`${BASE}/${hash}`) }
const nav = async (name: string) => { await go('#/cycle/f1'); await page.waitForTimeout(600); const b = page.getByRole('button', { name, exact: true }).first(); if (!await b.isVisible().catch(() => false)) await page.getByTitle(/Меню|панель/).first().click(); await b.click() }
const list = async (tab: string, name: string) => { await nav(tab); await page.locator('button:visible', { has: page.getByText(name, { exact: true }) }).first().click() }
const inspector = async () => { await go('#/cycle/f1'); await page.getByRole('button', { name: 'Схема' }).click(); const c = page.locator('.react-flow__node[data-id="work"]'); await c.waitFor(); await page.waitForTimeout(600); await c.getByText('В работе').click(); await page.getByText('Результат шага').waitFor() }
const form = async () => { await go('#/cycle/f1'); await page.getByRole('button', { name: 'Доска' }).click(); await page.getByTitle('Новая задача (C)').click(); await page.getByPlaceholder('Что нужно сделать').fill('Выгрузка в PDF') }
const desc = () => page.getByPlaceholder('Описание: что сделать и как понять, что готово')
const drafted = () => page.locator('.scrim textarea')
const places: Place[] = [
  { name: 'new-task', field: 'task', open: async () => { await form(); await desc().fill('Отчёт одним файлом') }, read: () => desc().inputValue() },
  { name: 'subtask', field: 'task', open: async () => {
    await form(); await page.getByText('Добавить подзадачу').click(); await page.keyboard.type('Шрифты'); await page.getByTitle('Добавить описание').click()
    await page.getByPlaceholder('Описание подзадачи для агента').fill('Кириллица')
    await page.locator('[data-helper]').first().evaluate(e => e.removeAttribute('data-helper'))   // the new task's own row: this place is about the second one
  }, read: () => page.getByPlaceholder('Описание подзадачи для агента').inputValue() },
  { name: 'task', field: 'task', open: async () => { await go('#/task/t1'); await page.getByText('Комментарий').first().waitFor().catch(() => {}) }, read: async () => (await one('tasks', 't1')).description },
  { name: 'skill', field: 'skill', open: async () => { await list('Скиллы', 'implement'); await until('the instruction in full height', () => page.locator('textarea:visible').last().evaluate(e => e.clientHeight > 300 && e.scrollHeight <= e.clientHeight)) }, read: async () => (await one('skills', 'k1')).body },
  { name: 'new-skill', field: 'skill', open: async () => {
    await nav('Скиллы'); await page.getByRole('button', { name: 'Новый скилл' }).waitFor(); await page.waitForTimeout(300)
    await page.locator('[data-helper]').evaluateAll(l => l.forEach(e => e.removeAttribute('data-helper')))   // the skill under the sheet has its own
    await page.getByRole('button', { name: 'Новый скилл' }).click(); await page.getByPlaceholder('Что должен уметь агент? Своими словами').fill('Проверять выкатку'); await page.getByRole('button', { name: 'Собрать' }).click()
    await page.getByRole('button', { name: 'Править' }).click(); await drafted().fill('Открой адрес после выкатки.\nМоя строка руками.\n')
  }, read: () => drafted().inputValue() },
  { name: 'skill-when', field: 'skill_when', open: () => list('Скиллы', 'implement'), read: async () => (await one('skills', 'k1')).description },
  { name: 'role', field: 'role', open: () => list('Агенты', 'dev'), read: async () => (await one('agents', 'a1')).role },
  { name: 'prompt', field: 'prompt', open: async () => { await list('Агенты', 'dev'); await page.getByRole('button', { name: 'Промпт', exact: true }).click() }, read: async () => (await one('agents', 'a1')).systemPrompt },
  { name: 'step', field: 'step', open: inspector, read: async () => (await step()).prompt },
  { name: 'step-about', field: 'step_about', open: inspector, read: async () => (await step()).subtitle },
  { name: 'first-task', field: 'task', open: async () => {
    await page.evaluate(() => { localStorage.setItem('orgId', 'o1'); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId: 'o1', projectId: 'p1', step: 'task' })) }); await go('')
    await page.getByLabel('Задача', { exact: true }).fill('Вход через Google\nКнопка на входе')
  }, read: () => page.getByLabel('Задача', { exact: true }).inputValue() },
]
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-haiku-5-5'], createdAt: 1 })
  const agent = { orgId: 'o1', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', thinking: 'low', skills: ['implement'], mcp: [], tools: [], lifetime: 'task', permissions: 'auto', isolation: 'worktree', secrets: [] }
  await put('agents', { ...agent, id: 'a1', name: 'dev', role: 'Пишет код', systemPrompt: PROMPT, createdAt: 1, order: 0 }); await put('agents', { ...agent, id: 'a2', name: 'qa', role: 'Проверяет', systemPrompt: 'Ты проверяешь.', createdAt: 2, order: 1 })
  await put('skills', { id: 'k1', orgId: 'o1', name: 'implement', description: 'Когда пора писать код', body: SKILL, createdAt: 1, order: 0 }); await put('skills', { id: 'k2', orgId: 'o1', name: 'check', description: 'Проверка', body: 'Сверь с задачей.\n', createdAt: 2, order: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement', subtitle: 'Пишет код', prompt: 'Дифф и тесты' }), node('ok', 600, { kind: 'human', title: 'Приёмка' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'ok' }, { id: 'e3', source: 'ok', target: 'done' }] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Старая задача', description: 'Отчёт не открывается на телефоне', stepId: 'in', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
  await post('/api/ops', { client: 'e2e', ops: [] }); await page.goto(BASE); await page.waitForTimeout(800)

  const only = (process.env.ONLY || undefined)?.split(',')
  for (const size of ['1440', '390']) {
    if (size === '390') { await page.close(); page = await ctx.newPage(); watch(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto(BASE); await page.evaluate(() => localStorage.removeItem('onboarding')) }
    for (const p of places) if (!only || only.includes(p.name)) await place(size, p)
    await page.evaluate(() => localStorage.removeItem('onboarding'))
  }
  await page.close(); page = await ctx.newPage(); watch(page)

  // a new skill's draft, read and not edited: the taken text is shown whole, and it is what gets saved
  if (!only || only.includes('new-skill')) {
    await places.find(p => p.name === 'new-skill')!.open(); await page.getByRole('button', { name: 'Готово' }).click(); await page.locator('.scrim').getByText('Моя строка руками.').waitFor()
    await press('skill', 'назови срок'); await offer('skill').waitFor(); await btn('skill', 'Принять').click(); await page.locator('.scrim').getByText('По просьбе: назови срок.').waitFor(); await shot('new-skill-read')
    await page.getByRole('button', { name: 'Сохранить' }).click(); await until('the draft saved', async () => (await rows('skills')).some(s => s.body.endsWith('Моя строка руками.\nПо просьбе: назови срок.\n')))
    await go('#/cycle/f1'); pass('new-skill')
  }
  // AS5, AS8, AS9, AS11 at the skill; words over a proposal change the proposal, the difference stays with his text
  await nav('Скиллы'); await press('skill', 'назови срок'); await offer('skill').waitFor(); assert.ok(!(await offer('skill').innerText()).includes('\nname: implement\nПо просьбе'))
  await press('skill', 'короче'); await offer('skill').getByText('По просьбе: короче.').waitFor(); assert.equal(await offer('skill').locator('ins').count(), 2); assert.equal(await offer('skill').locator('del').count(), 0)
  await shot('second-word'); await btn('skill', 'Не надо').click(); assert.equal((await one('skills', 'k1')).body, SKILL); pass('AS5')
  await press('skill', 'как есть'); await win().getByText('Менять нечего').waitFor(); assert.equal(await offer('skill').count(), 0); await shot('unchanged')
  const body = () => page.locator('textarea:visible').last(), long = 'я'.repeat(16_001)
  await body().fill(long); await until('long saved', async () => (await one('skills', 'k1')).body === long); await press('skill'); await win().getByText('Текст слишком длинный').waitFor()
  await body().fill(SKILL); await until('back', async () => (await one('skills', 'k1')).body === SKILL); pass('AS8')

  // AS6: he types on while it writes; AS7: another skill is opened before the answer
  await press('skill', 'не спеши'); await btn('skill', 'Пишет…').waitFor(); await shot('writing'); await body().fill(SKILL + 'Моя строка.\n')
  await offer('skill').waitFor(); assert.match(await offer('skill').locator('del').allInnerTexts().then(l => l.join()), /Моя строка/); await shot('typed-on'); await btn('skill', 'Не надо').click(); assert.ok((await body().inputValue()).endsWith('Моя строка.\n')); await body().fill(SKILL); pass('AS6')
  await press('skill', 'не спеши'); await btn('skill', 'Пишет…').waitFor(); await page.locator('button:visible', { hasText: 'Проверка' }).click(); await btn('skill', 'Улучшить').waitFor(); await star('skill').click(); assert.equal(await words().inputValue(), ''); await words().press('Escape')
  await page.waitForTimeout(2600); assert.equal(await offer('skill').count(), 0); assert.equal((await one('skills', 'k2')).body, 'Сверь с задачей.\n'); assert.equal((await one('skills', 'k1')).body, SKILL)
  const used = await (await ctx.request.get(`${BASE}/api/orgs/o1/assists`)).json(); assert.ok(used.failed >= 1); pass('AS7')

  // AS10: subtasks with the first text, gone with «Вернуть», except one he touched
  const subs = () => page.locator('[data-new-task] li input:not([aria-label])')
  await form(); await press('task'); await offer('task').getByText('Шаг А').waitFor(); assert.equal(await subs().count(), 0); await shot('subtasks'); await btn('task', 'Принять').click(); assert.equal(await subs().count(), 2); await shot('subtasks-taken')
  await subs().nth(1).fill('Моя подзадача'); await btn('task', 'Вернуть').click(); await until('one left', async () => await subs().count() === 1); assert.equal(await subs().first().inputValue(), 'Моя подзадача'); assert.equal(await desc().inputValue(), '')
  await press('task'); await offer('task').waitFor(); assert.equal(await offer('task').getByText('Шаг А').count(), 0); await btn('task', 'Не надо').click()
  // AS11: Esc in the words leaves them only
  await desc().click(); await star('task').click(); await words().fill('слово'); await words().press('Escape'); await win().waitFor({ state: 'detached' }); assert.ok(await desc().evaluate(e => e === document.activeElement))
  await star('task').click(); assert.equal(await words().inputValue(), 'слово'); await words().press('Escape'); assert.equal(await page.locator('[data-new-task]').count(), 1); pass('AS10')
  await inspector(); await star('step').click(); await words().fill('сло'); for (let i = 0; i < 5; i++) await words().press('Backspace')
  await words().press('Enter'); await offer('step').waitFor();   // an empty Enter is a press too
  await star('step').click(); await words().press('Enter'); await btn('step', 'Ещё раз').waitFor(); await offer('step').waitFor(); await btn('step', 'Не надо').focus(); await page.keyboard.press('Backspace'); await page.keyboard.press('Delete'); await page.waitForTimeout(300)
  assert.equal((await one('flows', 'f1')).nodes.length, 4); assert.equal(await page.locator('.react-flow__node[data-id="work"]').count(), 1)
  await btn('step', 'Не надо').focus(); await page.keyboard.press('Enter'); await offer('step').waitFor({ state: 'detached' }); pass('AS11')
  // a task's description being edited: the window does not end the editing, and Esc brings the cursor back to the text
  await go('#/task/t1'); await page.getByText('Отчёт не открывается').first().click(); const edit = page.getByPlaceholder('Что сделать и как понять, что готово'); await edit.waitFor()
  await star('task').click(); await words().fill('с'); assert.equal(await edit.count(), 1); await shot('task-edit'); await words().press('Escape'); assert.ok(await edit.evaluate(e => e === document.activeElement)); pass('editing')
  await inspector()
  // a person's step, and an entry, have none
  await page.locator('.react-flow__node[data-id="ok"]').getByText('Приёмка').click(); await page.waitForTimeout(200); assert.equal(await page.locator('[data-helper]:visible').count(), 0)

  // AS4: no subscription
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'subscriptions', op: 'delete', id: 's1' }] })
  await nav('Скиллы'); await press('skill'); await win().getByRole('alert').waitFor(); console.log(await win().getByRole('alert').innerText()); await shot('no-subscription'); assert.equal((await one('skills', 'k1')).body, SKILL); pass('AS4')
  assert.deepEqual(errors, [])
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e, errors); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
