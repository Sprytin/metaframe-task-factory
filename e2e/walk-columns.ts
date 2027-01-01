/**
 * The board's columns carried by their heads, with the fake engine, so it costs nothing: «Посмотреть» goes left and stays there
 * after a reload and on a second tab, the tasks still go by the arrows, cards are carried as before, a name is still
 * renamed, the keyboard moves a column, «Вид» brings the scheme's order back; on a tablet a held finger carries, a quick one scrolls (a phone stacks the columns).
 * Run: node e2e/walk-columns.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5891, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5892', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '300', FAKE_SAY: JSON.stringify({ 'SIT-1': 'Сделано.', 'Задача SIT-1 перешла на шаг «Выпуск»': 'Выпущено.\n\n[[посмотреть: цвет кнопки]]' }) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
const watch = (p: Page) => { p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); p.setDefaultTimeout(10_000); return p }
const page = watch(await ctx.newPage())
type Row = Record<string, any>
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const row = async (table: string, id: string) => ((await (await ctx.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables[table] as Row[]).find(t => t.id === id)!
const until = async (what: string, ok: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 150)) } }
const shot = async (name: string, p = page) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const order = (p = page) => p.locator('[data-head]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.head!).join(' '))
const stands = (want: string, p = page) => until(want, async () => await order(p) === want, 5000).catch(async () => assert.equal(await order(p), want))
// at rest every cell of a column stands under its head
const straight = async (p = page) => { await p.waitForTimeout(350); assert.ok(await p.locator('[data-cols]').evaluateAll(rows => rows.every(r => [...r.children].every((c, i) => !(c as HTMLElement).style.transform && !c.classList.contains('col-carried') && c.getBoundingClientRect().left === rows[0].children[i].getBoundingClientRect().left)))) }
const head = (id: string, p = page) => p.locator(`[data-head="${id}"]`), column = (id: string, p = page) => p.locator(`[data-key="end:${id}"]`)
const card = (id: string, title: string) => column(id).locator('.task-row', { hasText: title })
const open = async (id: string, p = page) => { const c = column(id, p), more = c.getByRole('button', { name: /^Ещё \d+$/ }); if (await c.getAttribute('title')) await c.click(); else if (await more.count()) await more.click() }   // «Табло» folds quiet tasks
const scroll = (x: number, p = page) => p.locator('.sub-bar-scroll').evaluate((el, x) => { el.scrollLeft = x }, x)
const SCHEME = 'in todo work ship look done', MOVED = 'in look todo work ship done'
try {
  const me = (await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, y: number, data: Row) => ({ id, type: 'stage', position: { x, y }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, 120, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('todo', 150, 120, { kind: 'step', title: 'К работе' }), node('work', 300, 120, { kind: 'step', title: 'В работе', agent: 'dev' }), node('ship', 600, 120, { kind: 'step', title: 'Выпуск', agent: 'dev' }),
      node('look', 900, 270, { kind: 'human', title: 'Посмотреть', icon: 'eye' }), node('done', 1200, 149, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'todo'], ['todo', 'work'], ['work', 'ship'], ['ship', 'done'], ['ship', 'look'], ['look', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const add = (id: string, key: number, title: string, stepId: string, more: Row = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: Date.now(), log: [{ at: 1, by: me, text: 'создаёт задачу' }], ...more })
  await add('t2', 2, 'Договориться о домене', 'in'); await add('t3', 3, 'Выбрать шрифт', 'todo'); await add('t4', 4, 'Описать тарифы', 'todo'); await add('t5', 5, 'Форма заявки', 'look', { state: 'waiting' }); await add('t6', 6, 'Карта проезда', 'done')
  await page.goto(`${BASE}/#/board/f1`); await column('in').waitFor(); await open('in'); await open('todo'); await card('in', 'Договориться').waitFor()
  await stands(SCHEME); await shot('1440-1-before')
  const { nodes, edges } = await row('flows', 'f1')

  // a plain mouse wheel goes sideways while the board has nothing below, and down once it has
  const at = () => page.locator('.sub-bar-scroll').evaluate(el => [el.scrollLeft, el.scrollTop, el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])
  const wheel = async (y: number) => { const b = (await page.locator('.sub-bar-scroll').boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.wheel(0, y); await page.waitForTimeout(400); return at() }
  await page.setViewportSize({ width: 1100, height: 900 }); await page.waitForTimeout(400); const [, , wide, tall] = await at(); assert.ok(wide > 40 && tall <= 1, `${wide} ${tall}`)
  assert.ok((await wheel(120))[0] > 0, 'the wheel goes right'); assert.equal((await wheel(-120))[0], 0, 'and back')
  await page.setViewportSize({ width: 1100, height: 330 }); await page.waitForTimeout(400); const low = await wheel(60); assert.ok(low[0] === 0 && low[1] > 0, `down: ${low}`)
  await wheel(-900); await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(400)

  // a press that does not move is no carrying, a carried column put back where it was changes nothing
  const grip = async (id: string) => { const b = (await head(id).boundingBox())!; return [b.x + b.width / 2, b.y + b.height - 12] as const }
  const carry = async (id: string, to: string, name?: string) => {
    const [x, y] = await grip(id), me = (await head(id).boundingBox())!, b = (await head(to).boundingBox())!
    // the carried edge, not the pointer, passes the middle of a neighbour: a wide column under the pointer at a narrow one is over the next one already
    const mid = b.x + b.width / 2, end = id === to ? x : x + (b.x < me.x ? mid - me.x - 6 : mid - me.x - me.width + 6)
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 12, y + 2, { steps: 2 }); if (name) { await page.mouse.move(b.x + b.width / 2 + 90, y + 6, { steps: 12 }); await shot(name) }
    await page.mouse.move(end, y + 6, { steps: 12 })
    await page.mouse.up()
  }
  await carry('todo', 'todo'); await straight(); await stands(SCHEME); assert.equal((await row('flows', 'f1')).columns, undefined)

  // «Посмотреть» is carried left: kept over a reload, live on a second tab, the scheme untouched
  const second = watch(await ctx.newPage()); await second.goto(`${BASE}/#/board/f1`); await stands(SCHEME, second)
  await scroll(9999); await carry('look', 'ship'); await stands('in todo work look ship done'); await straight()
  await scroll(0); await carry('look', 'todo', '1440-2-carrying'); await stands(MOVED); await straight(); await shot('1440-3-after')
  await stands(MOVED, second); await second.close(); await page.goto('about:blank'); await page.goto(`${BASE}/#/board/f1`); await card('look', 'Форма').waitFor(); await stands(MOVED)
  const now = await row('flows', 'f1'); assert.deepEqual([now.nodes, now.edges], [nodes, edges], 'the scheme is as it was')

  // the work still goes by the arrows: work, ship, then «Посмотреть», and «Принять» ends it
  await add('t1', 1, 'Кнопка «Оплатить»', 'work'); await until('came to look', async () => (await row('tasks', 't1')).stepId === 'look')
  const went = ((await row('tasks', 't1')).log as Row[]).map(l => /ушла на шаг «(.+)»/.exec(l.text)?.[1]).filter(Boolean); assert.deepEqual(went, ['Выпуск', 'Посмотреть'])
  await card('look', 'Кнопка').click(); await page.getByRole('button', { name: 'Принять' }).click(); await until('accepted', async () => (await row('tasks', 't1')).stepId === 'done')
  await page.locator('aside', { has: page.getByTitle('Удалить задачу') }).getByTitle(/^Закрыть/).click()

  // cards are carried as before, into a narrow empty column too
  const drag = async (id: string, title: string, to: string) => {
    const a = (await card(id, title).boundingBox())!, b = (await column(to).boundingBox())!
    await page.mouse.move(a.x + 60, a.y + a.height - 6); await page.mouse.down(); await page.mouse.move(a.x + 80, a.y + a.height, { steps: 3 }); await page.mouse.move(b.x + b.width / 2, b.y + 20, { steps: 8 }); await page.mouse.up()
  }
  await open('in'); await open('todo'); await drag('in', 'Договориться', 'todo'); await card('todo', 'Договориться').waitFor(); await add('t5', 5, 'Форма заявки', 'done'); await until('narrow', async () => (await head('look').boundingBox())?.width === 44)
  await carry('look', 'in'); await stands('look in todo work ship done'); await straight()   // the narrow one itself is carried
  await drag('todo', 'Описать', 'look'); await card('look', 'Описать').waitFor(); await until('wide', async () => ((await head('look').boundingBox())?.width ?? 0) > 44)
  await carry('look', 'in'); await stands('in look todo work ship done')

  // the name: two presses rename it, a carrying by the name does not
  const n = head('todo').getByText('К работе'); await n.click(); await page.waitForTimeout(120); await n.click(); await page.locator('[data-on]').waitFor(); await page.keyboard.type('Очередь'); await page.keyboard.press('Enter'); await until('renamed', async () => (await row('flows', 'f1')).nodes[1].data.title === 'Очередь'); await stands(MOVED)

  // the keyboard, and back to the scheme's order
  const spotOf = (id: string) => page.locator('[data-head]').evaluateAll((els, id) => els.findIndex(e => (e as HTMLElement).dataset.head === id), id), was = await spotOf('look')
  await head('look').focus()
  for (const n of [1, 2]) { await page.keyboard.press('Shift+ArrowRight'); await until(`${n} to the right`, async () => await spotOf('look') === was + n); assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.head), 'look') }
  await page.getByTitle('Группировка и сортировка').click(); await shot('1440-4-menu'); await page.getByRole('button', { name: 'Столбцы как в схеме' }).click(); await stands(SCHEME)
  await until('no order kept', async () => !(await row('flows', 'f1')).columns)
  await until('nothing to reset, no menu', async () => await page.getByTitle('Группировка и сортировка').count() === 0)

  // a tablet: a quick finger scrolls the board, a held one carries the column
  const tctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: await ctx.storageState() })
  await tctx.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('pmDock', 'hidden') })   // beside the manager this width stacks the columns; folded, they scroll sideways
  const tablet = watch(await tctx.newPage()); await tablet.goto(`${BASE}/#/board/f1`); await tablet.getByText('Студия').click(); await tablet.waitForTimeout(800); await tablet.goto('about:blank'); await tablet.goto(`${BASE}/#/board/f1`); await column('look', tablet).locator('.task-row').waitFor(); await stands(SCHEME, tablet)
  for (const id of ['in', 'todo', 'work', 'ship', 'done']) await open(id, tablet)   // all wide, so the board scrolls
  const cdp = await tctx.newCDPSession(tablet), left = () => tablet.locator('.sub-bar-scroll').evaluate(e => e.scrollLeft)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const spot = async (id: string) => { const b = (await head(id, tablet).boundingBox())!; return [b.x + b.width / 2, b.y + b.height - 10] as const }
  let [x, y] = await spot('in')
  await touch('touchStart', x, y); for (let i = 1; i <= 10; i++) await touch('touchMove', x - i * 14, y); await touch('touchEnd')
  await tablet.waitForTimeout(600); assert.ok(await left() > 60, 'the board scrolled'); await stands(SCHEME, tablet)
  // the name held and let go is renamed, as everywhere; nothing is carried
  await head('work', tablet).evaluate(e => e.scrollIntoView({ inline: 'center', block: 'nearest' }))
  const name = (await head('work', tablet).getByText('В работе').boundingBox())!
  await touch('touchStart', name.x + 12, name.y + 8); await tablet.waitForTimeout(600); await touch('touchEnd'); await tablet.locator('[data-on]').waitFor(); await tablet.keyboard.press('Escape'); await straight(tablet); await stands(SCHEME, tablet)
  await head('look', tablet).evaluate(e => e.scrollIntoView({ inline: 'center', block: 'nearest' })); await shot('1024-1-before', tablet)
  ;[x, y] = await spot('look'); const before = await left()
  await touch('touchStart', x, y); await tablet.waitForTimeout(600); for (let i = 1; i <= 8; i++) { await touch('touchMove', x - i * 8, y); await tablet.waitForTimeout(16) }
  for (let i = 0; x - 64 - i * 8 > 40; i++) await touch('touchMove', x - 64 - i * 8, y)
  await until('it runs left by itself', async () => await left() < before - 250); await touch('touchMove', (await tablet.locator('.sub-bar-scroll').boundingBox())!.x + 150, y); await shot('1024-2-carrying', tablet)
  await touch('touchEnd'); await until('carried left', async () => (await order(tablet)).indexOf('look') < SCHEME.indexOf('look')); await straight(tablet); await shot('1024-3-after', tablet)
  await stands(await order(tablet))
  console.log('pass', await order(tablet))
} catch (e) { for (const c of browser.contexts()) for (const p of c.pages()) await shot(`failed-${p.viewportSize()!.width}`, p); throw e
} finally { await browser.close(); walk.kill('SIGTERM') }
