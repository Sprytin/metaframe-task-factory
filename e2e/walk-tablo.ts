/**
 * «Табло», with the fake engine, so it costs nothing: who works and for how long, who is next and why said once, what waits
 * for me; the view is kept over a reload, a task is opened, stopped, started and carried, a strip opens, a column is
 * carried; on a phone the steps stand one under another, a quick finger scrolls and a held one carries.
 * Run: node e2e/walk-tablo.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 6191, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '6192', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '600000' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
const watch = (p: Page) => { p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); p.setDefaultTimeout(10_000); return p }
const page = watch(await ctx.newPage())
type Row = Record<string, any>
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const task = async (id: string) => ((await (await ctx.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables.tasks as Row[]).find(t => t.id === id)!
const until = async (what: string, ok: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 150)) } }
const shot = async (name: string, p = page) => { if (shots) { await p.waitForTimeout(500); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const column = (id: string, p = page) => p.locator(`[data-key="end:${id}"]`), line = (id: string, t: string, p = page) => column(id, p).locator(`[data-task="${t}"]`)
const width = async (id: string) => Math.round((await column(id).boundingBox())!.width)
const sheet = (p = page) => p.locator('aside', { has: p.getByTitle('Удалить задачу') })
const tab = (name: string, p = page) => p.locator('header').getByRole('button', { name, exact: true }).click()
try {
  const me = (await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  for (const [id, name] of [['a1', 'dev-opus'], ['a2', 'checker-codex'], ['a3', 'dev-codex']]) await put('agents', { id, orgId: 'o1', name, engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, y: number, data: Row) => ({ id, type: 'stage', position: { x, y }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1, manual: true, parallel: 3,
    nodes: [node('in', 0, 120, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('mine', 150, -80, { kind: 'human', title: 'Human' }), node('work', 300, 120, { kind: 'step', title: 'В работе', agent: 'dev-opus' }), node('check', 450, 120, { kind: 'step', title: 'Проверка', agent: 'checker-codex' }), node('ship', 600, 120, { kind: 'step', title: 'Выпуск', agent: 'dev-opus' }),
      node('look', 900, 270, { kind: 'human', title: 'Посмотреть', icon: 'eye' }), node('done', 1200, 149, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'work'], ['work', 'check'], ['check', 'ship'], ['ship', 'done'], ['ship', 'look'], ['look', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const HOUR = 3600_000, add = (id: string, key: number, title: string, stepId: string, more: Row = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: Date.now(), log: [{ at: Date.now(), by: me, text: 'создаёт задачу' }], ...more })
  const said = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, at: Date.now(), by: me, text: 'Готово' }))
  await add('i1', 1, 'Договориться о домене', 'in', { priority: 'high' }); await add('i2', 2, 'Выбрать шрифт', 'in'); for (let i = 0; i < 12; i++) await add(`d${i}`, 40 + i, `Готовая работа ${i + 1}`, 'done')
  await add('m1', 3, 'Пул агентов: подхватывают задачу друг за другом', 'mine', { state: 'waiting', assignee: me, log: [{ at: Date.now() - 24 * 60_000, text: 'ждёт' }] })
  await add('l1', 4, 'Ссылка на задачу: ABC-41 вместо внутреннего id', 'look', { state: 'waiting', look: 'Адрес открытой задачи', log: [{ at: Date.now() - 50 * HOUR, text: 'ждёт' }] })
  await add('w1', 5, 'Схема цикла: рука и выделение, копирование карточек между схемами, импорт и экспорт', 'work', { parentId: 'i1', priority: 'urgent', costUsd: 1.87, weekPct: 0.7, comments: said(3), checklist: [{ text: 'а', done: true }, { text: 'б' }] })
  await until('the first works', async () => (await task('w1')).agentRun?.status === 'running')
  await add('w2', 6, 'Правая колонка карточки задачи: придумать заново', 'work', { assignee: 'dev-codex' }); await until('the second works', async () => (await task('w2')).agentRun?.status === 'running')
  await add('c1', 7, 'Расход на карточке доски: значки вместо текста', 'check'); await until('the third works', async () => (await task('c1')).agentRun?.status === 'running')
  await add('w3', 8, 'Аудит: цена запусков Codex завышена вдвое', 'work', { priority: 'high', costUsd: 128.4, weekPct: 12.3, comments: said(24), checklist: Array.from({ length: 12 }, (_, i) => ({ text: `${i}`, done: i < 10 })) }); await add('w4', 9, 'Codex: восстановить доступ к Git рабочей ветки', 'work', { priority: 'low' })
  await until('two wait', async () => (await task('w3')).agentRun?.wait?.place === 1 && (await task('w4')).agentRun?.wait?.place === 2)

  // «Доска» is «Табло» alone: no cards, and «Вид» only once the columns are moved
  await page.goto(`${BASE}/#/cycle/f1`); await tab('Доска'); await line('work', 'w1').waitFor(); assert.equal(await page.locator('.task-card').count(), 0); assert.equal(await page.getByTitle('Группировка и сортировка').count(), 0)
  await page.reload(); await line('work', 'w1').waitFor(); await tab('Список'); await page.locator('.page-list').waitFor(); await tab('Доска'); await line('work', 'w1').waitFor()
  // the cycle's money is of all time, so no share of a week stands by it
  assert.match(await page.getByTitle('Потрачено на задачи цикла').innerText(), /^Потрачено всего \$[\d.]+$/)
  // the whole of it at a glance: no scrolling either way, quiet steps are strips, the reason is said once
  const fits = (p = page) => p.locator('.sub-bar-scroll').evaluate(e => [e.scrollWidth <= e.clientWidth, e.scrollHeight <= e.clientHeight])
  await shot('1440-1'); await page.emulateMedia({ colorScheme: 'light' }); await shot('1440-1-light'); await page.emulateMedia({ colorScheme: 'dark' }); assert.deepEqual(await fits(), [true, true])
  assert.deepEqual(await Promise.all(['in', 'ship', 'done'].map(width)), [44, 44, 44])
  assert.equal(await page.getByText('В цикле уже 3 из 3').count(), 1); assert.match(await column('work').locator('[data-queue]').innerText(), /Очередь 2[\s\S]*SIT-8[\s\S]*Аудит[\s\S]*Следующая[\s\S]*SIT-9[\s\S]*Codex[\s\S]*№ 2/)
  assert.match(await line('mine', 'm1').innerText(), /Ждёт вас · 24\s+мин/); assert.match(await line('look', 'l1').innerText(), /Ждёт вас · 2\s+дн/); await line('look', 'l1').getByTitle('Адрес открытой задачи').waitFor()
  assert.match(await line('work', 'w1').innerText(), /[01]\s+(из ≈\d+\s+)?мин[\s\S]*1\/2[\s\S]*1\.87/); await page.getByTitle('В очереди', { exact: true }).getByText('2').waitFor()

  // the newest made is on top, whatever its priority and time at work; the queue stands by its turn
  const tasks = (id: string) => column(id).locator('[data-task]').evaluateAll(l => l.map(e => (e as HTMLElement).dataset.task).join(' '))
  assert.equal(await tasks('work'), 'w2 w1 w3 w4')

  // the same marks as on the card of the same task
  const marks = (l: Locator) => l.locator('[data-marks]').evaluateAll(els => els.flatMap(m => [...m.querySelectorAll('[title]:not(.truncate, [data-run], [data-time]), title')].map(e => `${e.getAttribute('title') ?? e.textContent} ${e.getAttribute('title')?.match(/^(Исполнитель|Подзадача)/) ? '' : e.textContent!.replace(' из ', '/')}`)).sort())
  const surface = (l: Locator) => l.evaluate(e => getComputedStyle(e).backgroundImage)
  const glass = await Promise.all([line('work', 'w1'), line('work', 'w3'), line('mine', 'm1')].map(surface))
  assert.equal(new Set(glass).size, 3)
  assert.ok(glass.every(g => g.includes('radial-gradient')))
  assert.match(await line('work', 'w1').innerText(), /^SIT-5[\s\S]*Схема цикла/)
  const inTablo = await Promise.all(['w1', 'w2', 'w3', 'm1'].map(async id => marks(page.locator(`[data-task="${id}"]`))))
  for (const want of ['Срочно', 'Чек-лист', 'Сообщений в обсуждении', 'Доля недельного лимита подписки, оценка', 'Исполнитель: dev-opus']) assert.ok(inTablo[0].some(m => m.startsWith(want)), `${want}: ${inTablo[0]}`)
  // the head says whose the step is by default, each task who works it
  assert.match(await column('work').locator('[data-head]').innerText(), /dev-opus\s+по умолчанию/); assert.match(await line('work', 'w2').innerText(), /dev-codex\s+·\s+[<01]/); assert.match(await line('work', 'w1').innerText(), /dev-opus\s+·\s+[<01]/)

  // open, stop, start
  await line('work', 'w1').click(); await sheet().getByText('Схема цикла').first().waitFor(); await page.keyboard.press('Escape'); await sheet().waitFor({ state: 'detached' })
  await line('work', 'w1').hover(); await line('work', 'w1').locator('[data-run=stop]').click(); await until('stopped', async () => (await task('w1')).state === 'stopped')
  await until('the next one took the place', async () => (await task('w3')).agentRun?.status === 'running'); await line('work', 'w1').getByText('Остановлена').waitFor(); await shot('1440-2-stopped')
  await line('work', 'w1').hover(); await line('work', 'w1').locator('[data-run=start]').click(); await until('in the queue', async () => (await task('w1')).agentRun?.status === 'queued')

  // a strip opens by a press and closes by its button; a task carried out of it
  await column('in').click(); await line('in', 'i1').waitFor(); assert.ok(await width('in') >= 200); assert.equal(await tasks('in'), 'i2 i1')
  // the columns are at their narrowest now: nothing of a task sticks out of it
  assert.deepEqual(await page.locator('.task-row').evaluateAll(l => l.filter(r => [...r.querySelectorAll('*')].some(x => x.getBoundingClientRect().right > r.getBoundingClientRect().right + 0.5 && !x.closest('.truncate, .line-clamp-2'))).map(r => (r as HTMLElement).dataset.task)), [])
  const carry = async (a: { x: number; y: number }, to: string, name?: string) => {
    const b = (await column(to).boundingBox())!
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 15, a.y + 6, { steps: 3 }); await page.mouse.move(b.x + b.width / 2, b.y + 60, { steps: 10 }); if (name) await shot(name); await page.mouse.up()
  }
  const at = async (id: string, t: string) => { const b = (await line(id, t).boundingBox())!; return { x: b.x + 20, y: b.y + b.height / 2 } }
  const log = (await task('i1')).log.length
  await carry(await at('in', 'i1'), 'in'); await page.waitForTimeout(400); assert.equal((await task('i1')).log.length, log); assert.equal(await sheet().count(), 0)
  await carry(await at('in', 'i1'), 'ship', '1440-3-carrying'); await line('ship', 'i1').waitFor(); await until('owed to the agent', async () => (await task('i1')).stepId === 'ship' && !!(await task('i1')).agentRun)
  await column('in').getByTitle('Свернуть').click(); await until('a strip again', async () => await width('in') === 44)

  await page.getByLabel('Менеджер проекта', { exact: true }).getByTitle('Свернуть').click(); await page.waitForTimeout(400)   // five wide columns want the whole stage
  // the column goes by its head, a strip too and without opening; the order is the board's
  const order = () => page.locator('[data-head]').evaluateAll(l => l.map(e => (e as HTMLElement).dataset.head).join(' '))
  const b = (await column('done').boundingBox())!; await carry({ x: b.x + 22, y: b.y + 120 }, 'in'); await until('first', async () => await order() === 'done in mine work check ship look'); assert.equal(await width('done'), 44)
  await page.getByTitle('Группировка и сортировка').click(); await page.getByRole('button', { name: 'Столбцы как в схеме' }).click()
  await until('as in the scheme', async () => await order() === 'in mine work check ship look done'); await shot('1440-4'); await page.emulateMedia({ colorScheme: 'light' }); await shot('1440-5-light'); await page.emulateMedia({ colorScheme: 'dark' })

  // a phone
  const pctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: await ctx.storageState() })
  const phone = watch(await pctx.newPage()); await phone.goto(`${BASE}/#/cycle/f1`); await phone.getByText('Студия').click(); await phone.waitForTimeout(800); await phone.goto('about:blank'); await phone.goto(`${BASE}/#/cycle/f1`); await tab('Доска', phone); await line('work', 'w2', phone).waitFor(); await shot('390-1', phone); await phone.emulateMedia({ colorScheme: 'light' }); await shot('390-1-light', phone); await phone.emulateMedia({ colorScheme: 'dark' }); assert.equal((await fits(phone))[0], true)
  const past = await phone.locator('header button').evaluateAll(l => l.filter(e => e.getBoundingClientRect().right > innerWidth).length); assert.equal(past, 0, 'the toolbar fits'); const pill = (await phone.getByRole('button', { name: /Ждут/ }).boundingBox())!; assert.ok(pill.x + pill.width < 384, 'what waits for me is in sight')
  const cdp = await pctx.newCDPSession(phone), top = () => phone.locator('.sub-bar-scroll').evaluate(e => e.scrollTop)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  let q = (await line('work', 'w2', phone).boundingBox())!
  await touch('touchStart', q.x + 20, q.y + 20); for (let i = 1; i <= 10; i++) await touch('touchMove', q.x + 20, q.y + 20 - i * 12); await touch('touchEnd')
  await phone.waitForTimeout(600); assert.ok(await top() > 40, 'the page scrolled'); assert.equal((await task('w2')).stepId, 'work'); await phone.locator('.sub-bar-scroll').evaluate(e => { e.scrollTop = 0 })
  await line('work', 'w2', phone).locator('[data-run=stop]').tap(); await until('stopped on a phone', async () => (await task('w2')).state === 'stopped'); await line('work', 'w2', phone).locator('[data-run=start]').tap(); await until('started on a phone', async () => !!(await task('w2')).agentRun)
  await line('mine', 'm1', phone).tap(); await sheet(phone).waitFor(); await sheet(phone).getByTitle(/^Закрыть/).tap(); await sheet(phone).waitFor({ state: 'detached' })
  q = (await line('mine', 'm1', phone).boundingBox())!; const to = (await column('in', phone).boundingBox())!
  await touch('touchStart', q.x + 20, q.y + 40); await phone.waitForTimeout(600); for (let i = 1; i <= 10; i++) { await touch('touchMove', q.x + 20, q.y + 40 + (to.y + 20 - q.y - 40) * i / 10); await phone.waitForTimeout(16) }
  await shot('390-2-carrying', phone); await touch('touchEnd'); await until('carried by a finger', async () => (await task('m1')).stepId === 'in')
  console.log('pass')
} catch (e) { for (const c of browser.contexts()) for (const p of c.pages()) await shot(`failed-${p.viewportSize()!.width}`, p); throw e
} finally { await browser.close(); walk.kill('SIGTERM') }
