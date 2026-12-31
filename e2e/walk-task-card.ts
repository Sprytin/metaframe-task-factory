/**
 * The task's card on a walk-env of its own, no model is called: a pane over the board, the agent at work, a question or a
 * failure right under the title, a long text folded, a short summary over the description, the properties in a column on the right (under the title where it is
 * narrow), the tabs «Обсуждение», «Аудит», «История» one press away, a run's course opened from «Аудит».
 * 1440, 390, 3440, a detached window and the task's own page. Run: node e2e/walk-task-card.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5437, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5438', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
const data = await new Promise<string>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; const m = s.match(/WALK_READY.* data=(\S+)/); if (m) ok(m[1]) }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(10_000)
type Row = { id: string } & Record<string, unknown>
const post = async (path: string, body: unknown) => { const r = await page.request.post(BASE + path, { data: body, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const MIN = 60_000, now = Date.now(), ago = (min: number) => now - min * MIN
const unfold = async (p = page) => { for (const l of [p.locator('section[data-drop][title]'), p.getByRole('button', { name: /^Ещё \d+$/ })]) while (await l.count()) await l.first().click() }   // «Табло» folds quiet tasks
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Анна Белова', password: 'e2e-password-1' })
  const me = (await (await page.request.get(`${BASE}/api/me`)).json()).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 })
  for (const name of ['dev', 'checker']) await put('agents', { id: name, orgId: 'o1', name, engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, n: number, d: Row | Record<string, unknown>) => ({ id, type: 'stage', position: { x: n * 300, y: 0 }, data: d })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 1, { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement' }), node('check', 2, { kind: 'step', title: 'Проверка', agent: 'checker', pinned: true, skill: 'check' }),
      node('ship', 3, { kind: 'step', title: 'Выпуск', agent: 'dev', skill: 'ship' }), node('done', 4, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'work'], ['work', 'check'], ['check', 'ship'], ['ship', 'done']].map(([source, target]) => ({ id: source + target, source, target })) })

  // the state of a task is written past the server, or it would start its agents
  const db = new DatabaseSync(join(data, 'sdlc.db')), store = (tbl: string, doc: Row) => db.prepare('INSERT INTO docs (tbl, id, org_id, data, updated_at, seq) VALUES (?, ?, ?, ?, ?, (SELECT max(seq) + 1 FROM docs))').run(tbl, doc.id, 'o1', JSON.stringify(doc), now)
  const turn = (at: number, entry: number, said: string, live = false) => ({ n: 1, at, ms: 8 * MIN, inTok: 42_000, cached: 30_000, outTok: 900, usd: 0.5, entry, live, input: [], output: [{ kind: 'text', body: said }, { kind: 'call', tool: 'Bash', body: 'npm test' }] })
  const run = (id: string, task: string, agent: string, step: string, stepId: string, from: number, min: number, more: Record<string, unknown> = {}) => store('runs', { id, orgId: 'o1', taskId: task, flowId: 'f1', stepId, agent, step, status: 'ok', sessionId: `${task}-${agent}`, subscriptionId: 's1',
    config: { model: 'claude-haiku-5-5', thinking: 'low', permissions: 'auto', environment: 'local', lifetime: 'task', systemPrompt: '', tools: [], mcp: [], skills: [], off: [] },
    entries: [{ at: ago(from), why: `Задача пришла на шаг «${step}»` }], turns: [turn(ago(from), 0, 'Сделано')], startedAt: ago(from), endedAt: ago(from - min), usd: 0.5, ...more })
  const log = [
    { at: ago(180), by: me, text: 'создаёт задачу', via: 'Помощник' }, { at: ago(178), by: me, text: 'назначает исполнителя', whom: 'dev' }, { at: ago(177), text: 'Запущено вручную: шаг «В работе»' }, { at: ago(176), text: 'Рабочая ветка sdlc/sit-26' },
    { at: ago(175), by: me, text: 'меняет: описание' }, { at: ago(150), by: 'dev', text: 'dev начал работу на шаге «В работе»' }, { at: ago(130), by: 'dev', text: 'dev закончил за 20 мин, $0.50' }, { at: ago(130), by: 'dev', text: 'Задача ушла на шаг «Проверка»' },
    { at: ago(60), by: 'checker', text: 'checker начал работу на шаге «Проверка»' }, { at: ago(50), by: 'checker', text: 'checker закончил за 10 мин, $0.50' }, { at: ago(50), by: 'checker', text: 'Задача ушла на шаг «Выпуск»' }, { at: ago(8), by: 'dev', text: 'dev начал работу на шаге «Выпуск»' }]
  const comments = [...Array.from({ length: 12 }, (_, n) => ({ id: `c${n}`, at: ago(128 - n * 5), by: n % 3 ? 'dev' : me, text: `Сообщение ${n}. Черновик хранится, пока сообщение не дошло до сервера, и возвращается в поле при отказе.` })),
    { id: 'r1', at: ago(70), by: 'dev', replyTo: 'c3', to: me, text: 'Да, причину отказа тоже показываю.' },
    { id: 'last', at: ago(50) - 5000, by: 'checker', to: 'dev', text: 'Принято: написанное больше не теряется. Все **27 случаев** прошли.' }]
  const task = (id: string, key: number, title: string, more: Record<string, unknown>) => store('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, description: 'Страница обновилась во время выпуска, и набранный текст стёрся. Черновик должен переживать обновление, закрытие карточки и переход на другую задачу.',
    priority: 'urgent', costUsd: 5.45, workMin: 46, weekPct: 0.6, limitPct: 3, tokens: 1_200_000, createdAt: ago(180), updatedAt: now, log, comments, stepId: 'ship', state: 'running', ...more })
  const checklist = [{ text: 'Черновик хранится, пока сообщение не дошло', done: true }, { text: 'Отказ возвращает текст и говорит причину', done: true }, { text: 'Две вкладки не затирают друг друга' }]
  const long = `Страница обновилась во время выпуска, и набранный текст стёрся. Черновик должен переживать обновление, закрытие карточки и переход на другую задачу.

**Что сделать**
- Хранить набранное, пока сервер не подтвердил, что сообщение дошло.
- При отказе вернуть текст в поле и сказать причину одной строкой.
- Файлы, приложенные к сообщению, живут вместе с черновиком.
- Две открытые вкладки не затирают друг друга: побеждает та, где писали последней.

**Чего не делаем**
- Не храним черновики на сервере и не показываем их другим людям.
- Не меняем порядок сообщений и вид обсуждения.

**Готово, когда** текст остаётся на месте после обновления страницы, закрытия карточки и перезапуска сервера, а отправленное сообщение не появляется дважды. Проверить на телефоне и на широком экране.`
  const spent = (steps: Row | Record<string, unknown>, whose: string) => ({ spent: { steps, visit: { step: 'ship' }, now: { whose, step: 'ship', since: ago(whose === 'agent' ? 8 : 125) } } })
  const before = { work: { agent: 20 * MIN, person: 15 * MIN, queue: 26 * MIN }, check: { agent: 10 * MIN, queue: 70 * MIN } }
  task('live', 26, 'Написанное сообщение не пропадает из обсуждения', { checklist, description: long, ...spent(before, 'agent'), stepTime: { step: 'ship', since: ago(8), active: ago(8), work: 0, eta: 15, first: 15 } })
  run('a1', 'live', 'dev', 'В работе', 'work', 150, 20); run('a2', 'live', 'checker', 'Проверка', 'check', 60, 10)
  run('a3', 'live', 'dev', 'Выпуск', 'ship', 8, 0, { status: 'running', endedAt: undefined, turns: [turn(ago(8), 0, 'Нашёл дырку перед выпуском: старая вкладка стирает очередь новой. Чиню и прогоняю проверки.')] })
  task('asks', 27, 'Оплата картой', { state: 'waiting', ...spent({ ...before, ship: { agent: 8 * MIN } }, 'person'), comments: [...comments, { id: 'q', at: ago(2), by: 'dev', to: me, text: 'Какую комиссию показывать до оплаты: нашу или банка?' }] })
  task('fell', 28, 'Выгрузка отчёта', { state: 'failed', error: 'dev: движок закрылся с кодом 1', comments: [], summary: 'Текст **не теряется** при обновлении страницы.' })
  task('idle', 29, 'Пустая задача', { stepId: 'in', state: 'queued', description: '', comments: [], log: [], costUsd: 0, tokens: 0 })
  task('jumped', 32, 'Сумма в корзине', { stepId: 'done', state: 'queued', comments: [], spent: { steps: { work: before.work } } })
  run('j1', 'jumped', 'dev', 'В работе', 'work', 150, 20)
  store('tasks', { id: 'kid', projectId: 'p1', flowId: 'f1', key: 30, title: 'Вид чека', parentId: 'asks', stepId: 'done', state: 'queued', priority: 'normal', createdAt: 1, updatedAt: 1, costUsd: 0 })
  store('tasks', { id: 'kid2', projectId: 'p1', flowId: 'f1', key: 31, title: 'Письмо с чеком', parentId: 'asks', stepId: 'in', state: 'queued', priority: 'normal', createdAt: 2, updatedAt: 2, costUsd: 0 })
  db.close()

  const pane = page.locator('aside:has([data-testid="props"])'), box = page.getByPlaceholder('Новое сообщение, @имя адресует'), card = pane.getByTestId('now')
  const open = async (title: string) => { await page.goto(BASE); await page.goto(`${BASE}/#/cycle/f1`); await page.reload(); await page.getByRole('button', { name: 'Доска' }).click(); await page.locator('[data-drop]').first().waitFor(); await unfold(); await page.locator('.task-row', { has: page.locator('.line-clamp-2', { hasText: title }) }).click(); await box.waitFor(); await page.waitForTimeout(800) }
  const tab = (name: string) => pane.locator('[data-seg]', { hasText: name }), show = (name: string) => tab(name).click()
  const fits = async (why: string) => assert.equal(await pane.evaluate(e => [...e.querySelectorAll('.overflow-y-auto')].some(x => x.scrollWidth > x.clientWidth)), false, `${why}: nothing sticks out`)
  for (const [at, width, height] of [['1440', 1440, 900], ['390', 390, 844], ['3440', 3440, 1440]] as const) {
    await page.setViewportSize({ width, height })
    await open('Написанное сообщение'); await shot(`${at}-live`); await fits(at)
    const b = (await pane.boundingBox())!
    assert.equal(Math.round(b.x + b.width), width, 'it stands at the right edge')
    if (width === 390) assert.equal(b.width, 390); else assert.ok(b.x > 400, `the board is seen on the left: ${b.x}`)
    // the agent right under the title and on the screen at once; the text, the parts and the tabs after it
    const y = async (l: ReturnType<typeof page.locator>) => (await l.first().boundingBox())!.y
    const props = pane.getByTestId('props'), title = pane.getByText('Написанное сообщение'), text = pane.getByText('Страница обновилась')
    const order = [await y(title), await y(card), await y(text), await y(pane.getByText('2 из 3')), await y(tab('Аудит')), await y(box)]
    assert.deepEqual(order, [...order].sort((a, c) => a - c)); assert.ok(order[1] < 200, 'the agent is seen without scrolling')
    const at0 = (await props.boundingBox())!, main = (await card.boundingBox())!
    if (width === 390) assert.ok(at0.y > order[1] && at0.y < order[2], 'the properties stand under the title'); else { assert.ok(at0.x > main.x + main.width, 'the properties stand on the right'); assert.ok(at0.y < 80) }
    assert.match(await card.innerText(), /dev[\s\S]*\$0\.50[\s\S]*\d+ из ≈15 мин[\s\S]*Нашёл дырку[\s\S]*Сейчас выполняет команду/)
    // a long text is folded
    const high = (await text.locator('xpath=ancestor::div[@title]').boundingBox())!.height; await pane.getByRole('button', { name: 'Показать полностью' }).click()
    assert.ok((await text.locator('xpath=ancestor::div[@title]').boundingBox())!.height > high + 60); await pane.getByRole('button', { name: 'Свернуть', exact: true }).click()
    // the freshest message is below the screen: the line at the bottom leads to it
    const line = pane.locator('button.popover'); if (await line.count()) { await line.click(); await line.waitFor({ state: 'detached' }); await page.waitForTimeout(900) }
    // the route: the open step with who has it, the rest in lines, folded where it is narrow; no step, agent or sum is said twice
    const way = pane.getByTestId('who-steps'), words = (x: string) => x.replace(/[^\p{L}\p{N},.]+/gu, ' ').trim(), texts = async () => (await way.locator('li:visible').allInnerTexts()).map(words)
    if (width === 390) { assert.match((await texts()).join('|'), /^Выпуск dev \d+ мин$/); await pane.getByRole('button', { name: 'Путь' }).click(); await shot(`${at}-way`) }
    assert.match((await texts()).join('|'), /^В работе dev 20 мин 15 мин\|Проверка checker 10 мин\|Выпуск dev \d+ мин\|Завершено$/)
    assert.equal((await props.innerText()).split('Выпуск').length, 2); assert.doesNotMatch(await card.innerText(), /Выпуск/); assert.doesNotMatch(await props.innerText(), /ток|Сесси/i)
    assert.deepEqual((await pane.getByTestId('spent').locator('> span').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim()), ['5.45', '0,6'])
    // what the agents worked and what it waited for a person are two numbers; the queue's 96 minutes are in neither
    assert.match(words(await pane.getByTestId('totals').innerText()), /^агенты (3[89]|4\d) мин ждала вас 15 мин$/)
    // «Аудит» and «История» take one press each, and the thread comes back as it was
    await show('Аудит'); await page.waitForTimeout(400)
    const audit = pane.getByRole('list', { name: 'Сессии' }), rows = audit.locator('button')
    assert.equal(await rows.count(), 2); assert.equal(await pane.locator('[data-msg]').count(), 0)
    assert.match(await rows.first().innerText(), /dev · В работе, Выпуск/)
    assert.match(await rows.last().innerText(), /1 ход · 8 мин · 43 тыс\. токенов · \$0\.50 · Кэш 71% · Claude/)
    await shot(`${at}-audit`)
    await rows.last().click()
    const sessions = page.locator('aside').filter({ has: page.getByTitle('К задаче (Esc)') }).last().locator('button[aria-expanded]')
    await sessions.nth(1).press('Enter')
    assert.equal(await sessions.nth(1).getAttribute('aria-expanded'), 'false')
    await sessions.nth(1).press('Space')
    assert.equal(await sessions.nth(1).getAttribute('aria-expanded'), 'true')
    await page.getByTitle('К задаче (Esc)').waitFor(); await page.waitForTimeout(500); await shot(`${at}-run`); await page.keyboard.press('Escape'); await page.waitForTimeout(400)
    await show('История'); await pane.getByText('создаёт задачу').waitFor(); await page.waitForTimeout(400); assert.equal(await pane.getByText('начал работу', { exact: true }).count(), 3); await shot(`${at}-history`); await fits(at)
    await pane.getByRole('button', { name: /^Обсуждение/ }).first().click(); assert.ok(await pane.locator('ol > li[data-msg]').count() > 10)
    await open('Оплата картой'); await shot(`${at}-asks`); await fits(at)
    assert.equal(await card.getAttribute('data-now'), 'ask'); assert.match(await card.innerText(), /Какую комиссию/); await card.getByRole('button', { name: 'Реши сам' }).waitFor(); await pane.getByText('1 из 2').waitFor(); assert.match(await pane.getByTestId('totals').innerText(), /агенты 38\sмин[\s\S]*ждала вас 2\sч 2\d\sмин/); assert.match(await pane.getByTestId('who-steps').locator('[aria-current]').innerText(), /Выпуск[\s\S]*Анна Белова\s+ждём ответа/)
    await open('Выгрузка отчёта'); await shot(`${at}-fell`); assert.match(await card.innerText(), /Сбой[\s\S]*Повторить[\s\S]*кодом 1/)
    // a summary for a person stands in place of the description, which is one press away
    await pane.locator('strong', { hasText: 'не теряется' }).waitFor(); assert.equal(await pane.getByText('Страница обновилась во время выпуска').count(), 0)
    await pane.getByRole('button', { name: 'Показать полное описание' }).click(); await pane.getByText('Страница обновилась во время выпуска').waitFor(); await shot(`${at}-whole`)
    await pane.getByRole('button', { name: 'Скрыть полное описание' }).click(); assert.equal(await pane.getByText('Страница обновилась во время выпуска').count(), 0)
    await open('Пустая задача'); await shot(`${at}-idle`); assert.equal(await card.count(), 0); await fits(at)
    console.log(at)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await open('Написанное сообщение'); await pane.getByTitle('Открыть страницей').click(); await page.waitForTimeout(700); await shot('page'); await fits('page')
  await page.getByTitle('Свернуть в панель').click(); await pane.getByTitle('Открепить в окно').click(); await page.waitForTimeout(700); await shot('window'); await fits('window'); await pane.getByTitle('Закрыть окно').click()
  // what the column changes: the agent pinned to the step and let go, who has the task, its priority, its step
  await open('Пустая задача'); const group = (name: string) => pane.getByRole('group', { name, exact: true }).getByRole('button').first(), option = (name: string) => page.getByRole('option').filter({ hasText: new RegExp(`${name}$`) })
  const stored = async (table: string, id: string) => (await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables[table].find((r: Row) => r.id === id)
  const until = async (why: string, ok: () => Promise<boolean>) => { for (let n = 0; n < 40; n++) { if (await ok()) return; await page.waitForTimeout(100) } assert.fail(why) }
  await group('Исполнитель').click(); await option('dev').click(); await until('dev leads', async () => (await stored('tasks', 'idle')).assignee === 'dev')
  await group('Приоритет').click(); await option('Низкий').click(); await until('low', async () => (await stored('tasks', 'idle')).priority === 'low')
  // a step nobody worked has no tick
  await open('Сумма в корзине'); await shot('skipped')
  assert.deepEqual(await pane.getByTestId('who-steps').locator('li').evaluateAll(l => l.map(e => [e.hasAttribute('data-skipped'), !!e.querySelector('.bg-violet-500')])), [[false, true], [true, false], [true, false], [false, false]])
  await open('Выгрузка отчёта'); const pinned = async () => !!(await stored('flows', 'f1')).nodes.find((n: Row) => n.id === 'ship').data.pinned, pin = page.getByRole('switch', { name: 'Закрепить dev' })
  await group('Исполнитель').click(); await pin.click(); await until('pinned', pinned); await shot('pin'); await page.keyboard.press('Escape')
  await pane.getByRole('button', { name: 'Агент закреплён за шагом' }).hover(); await page.getByRole('tooltip').getByText('всегда ведёт dev').waitFor(); await page.mouse.move(0, 0)
  await group('Исполнитель').click(); await pin.click(); await until('let go', async () => !await pinned()); await page.keyboard.press('Escape')
  await group('Шаг').click(); await option('Завершено').click(); await until('done', async () => (await stored('tasks', 'fell')).stepId === 'done'); await page.waitForTimeout(400); await shot('done')
  assert.equal(await pane.getByRole('group', { name: 'Исполнитель' }).count(), 0, 'nobody has a finished task')
  // the step is taken out of the cycle under a detached card: the card says so and moves the task to a step that is there
  await open('Оплата картой'); await pane.getByTitle('Открепить в окно').click(); await page.waitForTimeout(700); const flow = await stored('flows', 'f1')
  await put('flows', { ...flow, nodes: flow.nodes.filter((n: Row) => n.id !== 'ship'), edges: flow.edges.filter((e: Row) => e.source !== 'ship' && e.target !== 'ship'), updatedAt: Date.now() })
  await group('Шаг').getByText('Шаг удалён').waitFor(); await group('Исполнитель').waitFor(); await shot('step-gone')
  await group('Шаг').click(); await option('Входящие').click(); await until('moved to a step that is there', async () => (await stored('tasks', 'asks')).stepId === 'in')
  assert.match(await pane.getByTestId('who-steps').locator('[aria-current]').innerText(), /Входящие/); await put('flows', { ...flow, updatedAt: Date.now() }); await pane.getByTitle('Закрыть окно').click()
  await page.emulateMedia({ colorScheme: 'light' }); await open('Оплата картой'); await shot('light')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
