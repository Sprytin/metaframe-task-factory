/**
 * The person's two steps, «Human» with no arrows and «Посмотреть», with the fake engine, so it costs nothing: a question goes to «Human» and an answer returns
 * the task to its step; finished work comes to «Посмотреть» with what to look at, goes back with a remark and is accepted;
 * a plain fix goes straight to «Завершено»; a card is carried into «Human» and out of it;
 * with the step deleted from the scheme there is no such column and a question waits on its own step.
 * The sidebar counts what waits for the one looking, the same as the board, a folded project for all its cycles.
 * Run: node e2e/walk-mine.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5791, BASE = `http://localhost:${WEB}`
// what the fake agent answers, by words of the message it gets; a later match wins
const ASK = 'Какой разделитель взять: запятую или точку с запятой?\n\n[[жду ответа]]'
const SAY = { 'SIT-1': 'Сборка снова зелёная, причина была в старом кэше.', 'SIT-2': 'Выгрузка работает.', 'SIT-2:': ASK,
  'SIT-3': 'Кнопка «Оплатить» стоит на карточке заказа.', 'Задача SIT-3 перешла на шаг «Выпуск»': 'Выпущено: кнопка «Оплатить» на карточке заказа.\n\n[[посмотреть: цвет и место кнопки «Оплатить» на карточке заказа]]', 'SIT-7:': ASK }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5792', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '700', FAKE_SAY: JSON.stringify(SAY) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
await page.addInitScript(() => localStorage.setItem('pmDock', 'hidden'))   // beside the manager the sidebar is a rail, without the project's row
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
type Row = Record<string, any>
const task = async (id: string) => ((await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables.tasks as Row[]).find(t => t.id === id)!
const until = async (what: string, ok: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 200)) } }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const column = (id: string) => page.locator(`[data-key="end:${id}"]`), card = (id: string, title: string) => column(id).locator('.task-row', { hasText: title })
const open = async (id: string) => { const c = column(id); const more = c.getByRole('button', { name: /^Ещё \d+$/ }); if (await c.getAttribute('title')) await c.click(); else if (await more.count()) await more.click() }   // «Табло» folds quiet tasks
const pane = page.locator('aside', { has: page.getByTitle('Удалить задачу') }), shut = () => pane.getByTitle(/^Закрыть/).click()
const scroll = (x: number) => page.locator('.sub-bar-scroll').evaluate((el, x) => { el.scrollLeft = x }, x)
const drag = async (id: string, title: string, to: string) => {
  await scroll(0)
  const a = (await card(id, title).boundingBox())!, b = (await column(to).boundingBox())!
  await page.mouse.move(a.x + 60, a.y + a.height - 6); await page.mouse.down(); await page.mouse.move(a.x + 80, a.y + a.height, { steps: 3 })
  await page.mouse.move(b.x + b.width / 2, b.y + 20, { steps: 8 }); await page.mouse.up()
}
try {
  const me = (await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  for (const [id, name] of [['a1', 'dev'], ['a2', 'checker']]) await put('agents', { id, orgId: 'o1', name, engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, y: number, data: Row) => ({ id, type: 'stage', position: { x, y }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, 120, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('mine', 150, -80, { kind: 'human', title: 'Human', subtitle: 'Из любого статуса если нужна помощь человека' }), node('todo', 300, 120, { kind: 'step', title: 'К работе' }), node('work', 600, 120, { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement' }), node('ship', 900, 120, { kind: 'step', title: 'Выпуск', agent: 'dev', skill: 'ship' }),
      node('look', 1200, 270, { kind: 'human', title: 'Посмотреть', subtitle: 'Готово, но вам стоит взглянуть', icon: 'eye' }), node('done', 1500, 149, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'todo'], ['todo', 'work'], ['work', 'ship'], ['ship', 'done'], ['ship', 'look'], ['look', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const add = (id: string, key: number, title: string, stepId: string, more: Row = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: Date.now(), log: [{ at: 1, by: me, text: 'создаёт задачу' }], ...more })
  await add('t4', 4, 'Договориться о домене', 'in')
  await page.goto(`${BASE}/#/cycle/f1`); await page.getByRole('button', { name: 'Доска' }).click()
  await column('in').waitFor(); await open('in'); await open('done'); await card('in', 'Договориться').waitFor()
  const wide = async (id: string) => (await column(id).boundingBox())!.width
  assert.deepEqual([await wide('mine'), await wide('look')], [44, 44], 'empty columns of a person are narrow'); await shot('empty')

  // given to me by hand: carried into the strip, which opens and remembers where it came from
  await drag('in', 'Договориться', 'mine'); await card('mine', 'Договориться').getByTitle('С шага «Входящие»').waitFor()
  await until('it is mine', async () => (await task('t4')).assignee === me); assert.deepEqual([(await task('t4')).stepId, (await task('t4')).back], ['mine', { step: 'in' }]); assert.ok(await wide('mine') > 44)

  // the sidebar's count is the board's, for this person alone, and goes with the task at once
  const row = (id: string) => page.locator(`[data-row="${id}"] [data-wait-count]`), fold = () => page.locator('[data-row="p1"] > span').first().click()
  const counts = async (id: string, n: number) => { if (n) await row(id).getByText(String(n), { exact: true }).waitFor(); else await row(id).waitFor({ state: 'detached' }) }
  await put('flows', { id: 'f2', projectId: 'p1', name: 'Тексты и переводы на все языки', color: '#30d158', order: 1, createdAt: 1, updatedAt: 1, nodes: [node('in', 0, 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('done', 300, 0, { kind: 'end', title: 'Завершено' })], edges: [{ id: 'e', source: 'in', target: 'done' }] })
  const other = { projectId: 'p1', flowId: 'f2', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1, state: 'waiting', assignee: me }
  await put('tasks', { ...other, id: 'w1', key: 21, title: 'Проверить перевод', stepId: 'in' })
  await put('tasks', { ...other, id: 'w2', key: 22, title: 'Шаг удалён', stepId: 'gone' })
  await put('tasks', { ...other, id: 'w3', key: 23, title: 'Готова', stepId: 'done' })
  await put('tasks', { ...other, id: 'w4', key: 24, title: 'У агента', stepId: 'in', state: 'queued' })
  await counts('f1', 1); await counts('f2', 2); await counts('p1', 0); await page.getByText('Ждут решения: 1').waitFor()
  await page.locator('[data-row="f1"]').hover(); await shot('count-1440')
  const pill = (await row('f1').boundingBox())!, dots = (await page.locator('[data-row="f1"] + button').boundingBox())!; assert.ok(pill.x + pill.width <= dots.x, 'left of «⋯»')
  await fold(); await counts('p1', 3); await shot('count-folded'); await fold()
  await page.setViewportSize({ width: 390, height: 844 }); await page.getByTitle('Сайт · Разработка').locator('[data-wait-count]').getByText('1', { exact: true }).waitFor(); await shot('count-390')
  await page.getByTitle(/^Развернуть панель/).click(); await counts('f2', 2); await shot('count-390-open'); await page.setViewportSize({ width: 1440, height: 900 })
  await put('tasks', { ...other, id: 'w1', key: 21, title: 'Проверить перевод', stepId: 'in', state: 'queued' }); await counts('f2', 1)

  // a plain fix goes past «Посмотреть»; a question goes to «Human»; a visible change comes to «Посмотреть»
  await add('t1', 1, 'Починить сборку', 'work'); await add('t2', 2, 'Экспорт в CSV', 'work'); await add('t3', 3, 'Кнопка «Оплатить»', 'work')
  await card('done', 'Починить сборку').waitFor()
  await card('mine', 'Экспорт').getByTitle('«В работе» ждёт ответа').waitFor(); assert.equal((await task('t2')).stepId, 'mine')
  await card('look', 'Кнопка').getByTitle(/цвет и место кнопки «Оплатить»/).waitFor(); await shot('board-1440'); await scroll(9999); await shot('board-1440-look'); await scroll(0)
  await page.setViewportSize({ width: 390, height: 844 }); await shot('board-390')
  await scroll(284); await shot('board-390-mine'); await scroll(1419); await shot('board-390-look'); await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Список' }).click(); await page.locator('section', { hasText: 'Human' }).getByText('Экспорт в CSV').waitFor(); await shot('list'); await page.getByRole('button', { name: 'Доска' }).click(); await column('in').waitFor(); await open('in'); await open('done')

  // the answer returns it to the same step and session
  await card('mine', 'Экспорт').click(); await pane.getByTestId('now').getByText('Какой разделитель взять').waitFor(); await shot('question')
  assert.equal(await pane.getByRole('button', { name: 'Подтвердить' }).count(), 0, 'no way on past the step it came from')
  await pane.getByPlaceholder(/./).last().fill('Запятую'); await page.keyboard.press('Control+Enter')
  await until('it works again', async () => (await task('t2')).state === 'running' && (await task('t2')).stepId === 'work'); await shut()
  await card('done', 'Экспорт').waitFor(); await until('mine no more', async () => await column('mine').locator('.task-row').count() === 1)

  // «Доработать» asks what is wrong, then the one who did it goes on; «Принять» ends it
  await card('look', 'Кнопка').click(); await pane.getByRole('button', { name: 'Принять' }).waitFor(); await pane.getByRole('button', { name: 'Доработать' }).click()
  assert.ok(await pane.getByTitle('Отправить ответ').isDisabled(), 'not without a remark')
  await pane.getByPlaceholder('Что исправить').fill('Нужна зелёная, как остальные'); await shot('give-back'); await pane.getByTitle('Отправить ответ').click()
  await until('back in work', async () => (await task('t3')).stepId === 'work'); assert.equal((await task('t3')).comments.at(-1).text, 'Нужна зелёная, как остальные')
  await pane.getByRole('button', { name: 'Принять' }).click({ timeout: 20_000 }); await shut(); await card('done', 'Кнопка').waitFor()

  // out of «Human»: dropped on its own step it is the agents' again, dropped on work it starts
  await drag('mine', 'Договориться', 'in'); await card('in', 'Договориться').waitFor(); await until('not mine', async () => !(await task('t4')).assignee); await counts('f1', 0)
  // a step nobody works keeps it too: taking it off me is no «Запустить»
  await add('t5', 5, 'Выбрать шрифт', 'todo'); await card('todo', 'Выбрать шрифт').waitFor(); await drag('todo', 'Выбрать шрифт', 'mine'); await card('mine', 'Выбрать шрифт').getByTitle('С шага «К работе»').waitFor()
  await drag('mine', 'Выбрать шрифт', 'todo'); await until('not mine', async () => !(await task('t5')).assignee); await page.waitForTimeout(1500)
  assert.deepEqual([(await task('t5')).stepId, (await task('t5')).state, (await task('t5')).comments], ['todo', 'queued', undefined], 'it stands in «К работе», no agent took it')
  // a new task made on the step is mine at once
  await drag('in', 'Договориться', 'mine'); await card('mine', 'Договориться').waitFor()
  await page.locator('[title="Новая задача на этом шаге"]').nth(1).click(); await page.getByPlaceholder('Что нужно сделать').fill('Купить лампу'); await shot('new-mine'); await page.keyboard.press('Control+Enter')
  await card('mine', 'Купить лампу').waitFor(); await page.locator('[data-new-task]').waitFor({ state: 'detached' })
  await drag('mine', 'Договориться', 'work'); await card('done', 'Договориться').waitFor(); await shot('end')
  // renamed in the scheme it is the same step; deleted there it leaves the board, and what stood on it waits where it came from
  const flow = async () => ((await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables.flows as Row[]).find(f => f.id === 'f1')!
  await add('t6', 7, 'Экспорт в XML', 'work')
  await card('mine', 'Экспорт в XML').waitFor()
  await page.getByRole('button', { name: 'Схема' }).click(); await page.locator('.react-flow__node', { hasText: 'Human' }).waitFor(); await shot('scheme')
  await page.locator('.react-flow__node', { hasText: 'Human' }).click(); await page.keyboard.press('Delete')
  await until('gone from the scheme', async () => !(await flow()).nodes.some((n: Row) => n.id === 'mine'))
  await page.getByRole('button', { name: 'Доска' }).click(); await card('work', 'Экспорт в XML').waitFor(); await scroll(0)
  assert.equal(await column('mine').count(), 0, 'no step, no column'); assert.equal(await page.getByText('Human', { exact: true }).count(), 0)
  assert.deepEqual([(await task('t6')).stepId, (await task('t6')).state], ['work', 'waiting']); await shot('without-1440')
  await page.setViewportSize({ width: 390, height: 844 }); await scroll(560); await shot('without-390'); await page.setViewportSize({ width: 1440, height: 900 })
  await card('work', 'Экспорт в XML').click(); await pane.getByTestId('now').getByText('Какой разделитель взять').waitFor(); await shot('without-question')
} catch (e) { await shot('failed'); throw e
} finally { await browser.close(); walk.kill('SIGTERM') }
