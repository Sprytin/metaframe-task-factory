/**
 * A quick walk on a walk-env of its own, no model is called: a task whose account is not signed in says so on its step
 * and at its top with «Войти», and in the new-task window Tab goes from the title into the description;
 * a task is opened and closed without a mouse on the board and in the list; a task is made from a description alone; the list of a cycle stays a column on a wide screen. The pattern for looking at a UI change.
 * Run: node e2e/walk-new-task.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5391, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5392', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const board = async (flow: string) => { await page.goto(`${BASE}/#/cycle/${flow}`); await page.getByRole('button', { name: 'Доска' }).click() }   // a cycle's link opens its scheme
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const flow = (id: string, name: string, skill?: string) => ({ id, projectId: 'p1', name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('flows', flow('f1', 'Разработка', 'implement')); await put('flows', flow('f2', 'Без кода'))
  const task = (id: string, flowId: string, key: number, title: string) => put('tasks', { id, projectId: 'p1', flowId, key, title, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, ...(id === 't1' ? { priceUnknown: true, tokens: 1050 } : {}), createdAt: 1, updatedAt: 1 })
  await task('t1', 'f1', 1, 'Поправить Tab'); await task('t2', 'f2', 2, 'Найти кофейню')

  await board('f1')
  await page.getByTitle('Потрачено на задачи цикла').getByText('Цена неизвестна').waitFor()
  // «Табло» says it over the step's tasks; «Войти» signs in right there: the task does not open under the dialog
  const card = page.locator('.task-row', { hasText: 'Поправить Tab' }), col = page.locator('[data-drop="work"]')
  await col.getByText('Нет входа в «Claude»').waitFor(); await shot('card')
  await col.getByRole('button', { name: 'Войти' }).click()
  await page.getByText('Вход в «Claude»').waitFor(); await shot('card-login')
  assert.equal(await page.getByTitle('Удалить задачу').count(), 0)
  await page.keyboard.press('Escape'); await page.getByText('Вход в «Claude»').waitFor({ state: 'detached' })
  // the same at the top of the task
  await card.getByText('Поправить Tab').click()
  const pane = page.locator('aside', { has: page.getByTitle('Удалить задачу') })
  await pane.getByText('Нет входа в «Claude»').waitFor(); await pane.getByRole('button', { name: 'Войти' }).waitFor(); await shot('task')
  await pane.getByTitle(/^Закрыть/).click()
  // without a mouse: Tab reaches a task and rings it, Enter opens it, Esc closes it and the ring is on it again; a click draws no ring
  const ringed = () => page.evaluate(() => { const e = document.activeElement!; return e.matches('[data-row-button]') && getComputedStyle(e).outlineStyle === 'solid' ? e.getAttribute('aria-label') : null })
  for (const tab of ['Доска', 'Список']) {
    await page.reload(); await page.getByRole('button', { name: tab }).click(); await card.waitFor()
    for (let i = 0; i < 60 && !await ringed(); i++) await page.keyboard.press('Tab')
    assert.equal(await ringed(), 'TIN-1 Поправить Tab', tab); await shot(`keys-${tab}`)
    await page.keyboard.press('Enter'); await pane.waitFor(); assert.ok(await pane.evaluate(e => e.contains(document.activeElement)), tab); await shot(`keys-open-${tab}`)
    await page.keyboard.press('Escape'); await pane.waitFor({ state: 'detached' }); assert.equal(await ringed(), 'TIN-1 Поправить Tab', tab)
    await page.reload(); await card.getByText('Поправить Tab').click(); await pane.waitFor(); await page.mouse.move(0, 0); assert.equal(await page.locator('[data-row-button]:focus-visible').count(), 0, tab)
    await pane.getByTitle(/^Закрыть/).click(); await pane.waitFor({ state: 'detached' }); assert.equal(await page.locator(':focus-visible').count(), 0, tab)
  }
  await page.getByRole('button', { name: 'Доска' }).click()
  // the new-task window: Tab goes from the title straight into the description
  await page.getByRole('button', { name: 'Задача' }).first().click()
  await page.getByPlaceholder('Что нужно сделать').fill('Название'); await page.keyboard.press('Tab'); await page.keyboard.type('Описание')
  assert.equal(await page.getByPlaceholder(/^Описание/).inputValue(), 'Описание'); await shot('new-task')
  // a description alone is enough: the task is there at once, and with no account to ask it keeps the name taken from it; the same on a phone
  await page.getByPlaceholder(/^Описание/).fill(''); await page.getByPlaceholder('Что нужно сделать').fill('')
  const create = page.getByRole('button', { name: /Создать задачу/ }); assert.ok(await create.isDisabled())
  for (const [width, text] of [[1440, 'Кнопка уезжает под клавиатуру'], [390, 'Письмо приходит дважды']] as const) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 390) await page.getByTitle('Новая задача (C)').click()
    await page.getByPlaceholder(/^Описание/).fill(`${text}. Надо поправить.`)
    await page.getByPlaceholder('Название появится само').waitFor(); await shot(`no-title-${width}`)
    const asked = page.waitForResponse(r => r.url().endsWith('/title')); await create.click(); assert.deepEqual(await (await asked).json(), { title: text })
    const quiet = page.locator('section[data-drop="in"][title]'); if (await quiet.count()) await quiet.click()   // the board folds a quiet step
    await page.locator('.task-row', { hasText: text }).waitFor(); await shot(`named-${width}`)
  }
  // on a wide screen the list is a centred column, and the status line starts at its edge; the board keeps the full width
  await page.setViewportSize({ width: 2560, height: 1200 })
  await page.getByRole('button', { name: 'Список' }).click()
  assert.equal(await page.getByTitle('Потрачено на задачи шага').innerText(), 'Цена неизвестна')
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
  const scroll = await box('.sub-bar-scroll'), list = await box('.page-list'), agents = await box('.sub-bar-strip > button')
  assert.equal(Math.round(list.width), 1200); assert.ok(Math.abs(list.x + list.width / 2 - scroll.x - scroll.width / 2) < 8)
  assert.ok(agents.x > list.x && agents.x < list.x + 32); await shot('list-wide')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
