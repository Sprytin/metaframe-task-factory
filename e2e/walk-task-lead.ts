/**
 * The agent chosen on a task leads its every step in one session, a pinned step keeps its own: the
 * pin is put in the step's sheet, the agent is chosen on the card, then real engines work the task: Codex leads, Claude checks.
 * Runs on the logins of whoever runs it and costs a few cents. WALK_LEAD=claude: the one who leads is on Claude too,
 * for when Codex is out of limit. Run: node e2e/walk-task-lead.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5691, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5692', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); context.setDefaultTimeout(8000)
const page = await context.newPage()
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
type Row = Record<string, any>
const rows = async (table: string) => (await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables[table] as Row[]
const task = async () => (await rows('tasks')).find(t => t.id === 't1')!
const until = async (what: string, ok: () => Promise<boolean>, ms = 8000) => { const end = Date.now() + ms; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 300)) } }
let n = 0
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(500); await p.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) }) } }
const go = async (p: Page, hash: string) => { await p.evaluate(h => { location.hash = h }, hash); await p.waitForTimeout(600) }
const enter = async (p: Page) => { await p.goto(BASE); await p.locator('[data-org], .stage').first().waitFor(); if (await p.locator('[data-org]').count()) await p.locator('[data-org]').first().click(); await p.locator('.stage').waitFor() }
const step = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
try {
  await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  const onClaude = process.env.WALK_LEAD === 'claude'
  const agent = (id: string, name: string, engine: string, model: string, more = {}) => put('agents', { id, orgId: 'o1', name, engine, model, thinking: 'low', skills: [], mcp: [], tools: ['Read', 'Edit', 'Bash'], systemPrompt: 'Отвечай одной строкой, делай только то, что просит шаг.', permissions: 'auto', lifetime: 'task', maxTurns: 15, budgetUsd: 1, timeoutMin: 5, createdAt: 1, ...more })
  await agent('a1', 'dev', 'claude-code', 'claude-haiku-5-5'); await agent('a2', 'checker', 'claude-code', 'claude-haiku-5-5', { tools: ['Read'] }); await agent('a3', 'dev-codex', onClaude ? 'claude-code' : 'codex', onClaude ? 'claude-haiku-5-5' : 'gpt-6-luna')
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', updatedAt: 1, edges: [['in', 'plan'], ['plan', 'work'], ['work', 'check'], ['check', 'ship'], ['ship', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target })),
    nodes: [step('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), step('plan', 300, { kind: 'step', title: 'Планирование', agent: 'dev', prompt: 'Назови одной строкой, что сделаешь. Файлы не меняй.' }), step('work', 600, { kind: 'step', title: 'В работе', agent: 'dev', prompt: 'Создай файл.' }),
      step('check', 900, { kind: 'step', title: 'Проверка', agent: 'checker', prompt: 'Прочитай add.js и скажи, верно ли складывает. Верно: последней строкой [[шаг: ship]].' }), step('ship', 1200, { kind: 'step', title: 'Выпуск', agent: 'dev', prompt: 'Скажи одной строкой, что сделано. Файлы не меняй.' }), step('done', 1500, { kind: 'end', title: 'Завершено' })] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Функция сложения', description: 'Нужен файл add.js в рабочей папке: export const add = (a, b) => a + b. Репозиторий не нужен.', stepId: 'in', state: 'queued', priority: 'normal', createdAt: 1, updatedAt: 1, costUsd: 0 })
  await enter(page)

  // the step's sheet: the agent by default, then pinned
  await go(page, '#/cycle/f1')
  const card = page.locator('.react-flow__node').filter({ hasText: 'Проверка' }), side = page.locator('aside').filter({ hasText: 'Результат шага' })
  const pin = (at: Locator, on: boolean) => at.getByRole('button', { name: 'Закрепить агента', pressed: on })
  const stored = (on: boolean) => until(`the pin is stored: ${on}`, async () => !!(await rows('flows')).find(f => f.id === 'f1')!.nodes.find((x: Row) => x.id === 'check').data.pinned === on)
  await pin(card, false).waitFor()
  await card.locator('.editable').first().click(); await side.getByText('Агент по умолчанию: выберешь в задаче другого, шаг поведёт он').waitFor(); await shot(page, 'step-default')
  await pin(side, false).click()
  await side.getByText('Закреплён: этот шаг всегда ведёт checker, даже если в задаче выбран другой').waitFor(); await pin(card, true).waitFor(); await stored(true); await shot(page, 'step-pinned')
  // the card's own pin, by the mouse and by the keyboard
  await pin(card, true).click(); await pin(side, false).waitFor(); await stored(false)
  await pin(card, false).focus(); await page.keyboard.press('Enter'); await pin(side, true).waitFor(); await stored(true)

  // the card: who does which step, the choice, the way back, the choice again
  await go(page, '#/board/f1'); await go(page, '#/task/t1')
  const who = page.getByTestId('who-steps'), pick = async (name: string) => { await who.getByRole('group', { name: 'Исполнитель' }).getByRole('button').first().click(); await page.getByRole('listbox').getByText(name, { exact: true }).click() }
  await who.waitFor()
  const lines = (await who.locator(':scope > li').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim())
  assert.deepEqual(lines, ['Планирование dev', 'В работе dev', 'Проверка checker', 'Выпуск dev', 'Завершено'])
  await shot(page, 'task-cycle')
  await pick('dev-codex'); await who.getByText('dev-codex').first().waitFor(); await until('the choice is stored', async () => (await task()).assignee === 'dev-codex'); await shot(page, 'task-lead')
  await pick('Как в цикле'); await until('the reset is stored', async () => !(await task()).assignee); assert.equal(await who.getByText('dev-codex').count(), 0)
  await pick('dev-codex'); await until('chosen again', async () => (await task()).assignee === 'dev-codex')

  await post('/api/tasks/t1/start', {})
  await until('checker at work', async () => { const t = await task(); assert.notEqual(t.state, 'failed', t.error); return t.stepId === 'check' && t.state === 'running' || t.stepId === 'ship' || t.stepId === 'done' }, 240_000)
  await shot(page, 'task-check')
  await until('the task is done', async () => { const t = await task(); assert.ok(!['failed', 'waiting'].includes(t.state), `${t.stepId} ${t.state} ${t.error ?? ''} ${t.comments?.at(-1)?.text}`); return t.stepId === 'done' }, 240_000)
  const runs = (await rows('runs')).filter(r => r.taskId === 't1').sort((a, b) => a.startedAt - b.startedAt)
  for (const r of runs) console.log(r.step, r.agent, r.engine, r.sessionId, r.status, `$${r.usd}`)
  // what each agent really said last: a small model may close the task by itself with «[[шаг: done]]»
  assert.deepEqual(runs.map(r => r.stepId), ['plan', 'work', 'check', 'ship'], runs.map(r => JSON.stringify(r.turns.at(-1).output)).join('\n'))
  assert.ok(runs.every(r => r.agent === (r.stepId === 'check' ? 'checker' : 'dev-codex')))
  assert.equal(new Set(runs.filter(r => r.agent === 'dev-codex').map(r => r.sessionId)).size, 1, 'one session of the one who leads'); await shot(page, 'task-done')

  // the same at 390 px
  await put('tasks', { id: 't2', projectId: 'p1', flowId: 'f1', key: 2, title: 'Вторая', stepId: 'check', state: 'stopped', assignee: 'dev-codex', priority: 'normal', createdAt: 2, updatedAt: 2, costUsd: 0 })
  const hand = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: await context.storageState() }); hand.setDefaultTimeout(8000)
  const phone = await hand.newPage(), tip = (p: Page) => p.getByRole('tooltip').getByText('Закреплён: этот шаг всегда ведёт checker'); await enter(phone)
  await go(phone, '#/board/f1'); await go(phone, '#/task/t2'); await phone.getByTestId('who-steps').getByRole('button', { name: 'Агент закреплён за шагом' }).tap(); await tip(phone).waitFor(); await shot(phone, 'phone-task')
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'nothing sticks out')
  await go(phone, '#/cycle/f1'); await phone.locator('.react-flow__node').filter({ hasText: 'Проверка' }).locator('.editable').first().click(); const sheet = phone.locator('aside').filter({ hasText: 'Результат шага' })
  await pin(sheet, true).tap(); await stored(false); await pin(sheet, false).tap(); await stored(true); await shot(phone, 'phone-step')

  // the new-task form: the step's own agent can be chosen for the whole cycle too
  await page.goto('about:blank'); await enter(page); await go(page, '#/board/f1'); await page.getByTitle('Новая задача (C)').click()
  await page.getByPlaceholder('Что нужно сделать').fill('Третья'); const form = page.locator('[data-new-task]')
  await form.getByRole('button', { name: 'Как в цикле' }).click(); await shot(page, 'form'); await page.getByRole('option', { name: 'dev', exact: false }).filter({ hasNotText: 'astra' }).click()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await until('the form stores the choice', async () => (await rows('tasks')).some(t => t.title === 'Третья' && t.assignee === 'dev'))
  console.log('ok')
} catch (e) { await shot(page, 'failed'); throw e } finally { await browser.close(); walk.kill('SIGTERM') }
