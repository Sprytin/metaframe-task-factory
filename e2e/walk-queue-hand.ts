/**
 * The queue by hand on «Табло», with the fake engine: a card carried up to those at work is the next to start, and
 * starts at once when there is room; cards change places in the queue by mouse, finger, menu and keyboard; the order outlives
 * a reload and a restart of the server; never more at work than the cycle's places; what cannot start says why.
 * Run: node e2e/walk-queue-hand.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 6193, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '6194', SDLC_VOICE: 'off', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CODEX_BIN: 'false', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '600000' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1280, height: 900 }, colorScheme: 'dark' })
const watch = (p: Page) => { p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); p.setDefaultTimeout(10_000); return p }
const page = watch(await ctx.newPage())
type Row = Record<string, any>
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const tasks = async () => ((await (await ctx.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables.tasks as Row[])
const until = async (what: string, ok: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await ok().catch(() => false)) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 100)) } }
const shot = async (name: string, p = page) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const line = (t: string, p = page) => p.locator(`[data-task="${t}"]`), slot = (p = page) => p.locator('[data-opened]')
const shown = (p = page) => p.locator('[data-key="end:work"] [data-queue] [data-task]').evaluateAll(l => l.map(e => (e as HTMLElement).dataset.task).join(' '))
const working = async () => (await tasks()).filter(t => t.agentRun?.status === 'running').map(t => t.id).sort().join(' ')
/** The same order on the screen and by the server's places, and the same at work. */
const is = async (order: string, work: string, p = page) => {
  await until(`queue ${order}`, async () => await shown(p) === order).catch(async e => { throw new Error(`${e.message}, shown ${await shown(p)}`) })
  await until(`places ${order}`, async () => (await tasks()).filter(t => t.stepId === 'work' && t.agentRun?.wait?.place).sort((a, b) => a.agentRun.wait.place - b.agentRun.wait.place).map(t => t.id).join(' ') === order)
  assert.equal(await working(), work)
}
try {
  await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Без ключа', provider: 'anthropic', kind: 'api', secretName: 'NONE', models: [], createdAt: 1 })
  for (const [id, name, subscriptionId] of [['a1', 'dev-opus'], ['a2', 'checker', 's1']]) await put('agents', { id, orgId: 'o1', name, subscriptionId, engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, data: Row) => ({ id, type: 'stage', position: { x, y: 120 }, data })
  const flow = { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1, manual: true, parallel: 2,
    nodes: [node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev-opus' }), node('check', 450, { kind: 'step', title: 'Проверка', agent: 'checker' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [['work', 'check'], ['check', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) }
  await put('flows', flow)
  const add = (id: string, key: number, title: string, stepId = 'work', more: Row = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: Date.now(), log: [], ...more })
  await add('w1', 1, 'Схема цикла: рука и выделение'); await until('w1', async () => await working() === 'w1')
  await add('w2', 2, 'Правая колонка карточки задачи'); await until('w2', async () => await working() === 'w1 w2')
  for (const [id, key, title] of [['q1', 3, 'Аудит: цена запусков завышена вдвое'], ['q2', 4, 'Восстановить доступ к Git'], ['q3', 5, 'Ссылка на задачу вместо id'], ['q4', 6, 'Пул агентов: общий лимит']] as const) await add(id, key, title)
  await add('n1', 7, 'Проверить экспорт', 'check'); await add('s1', 8, 'Выбрать шрифт'); for (const t of ['n1', 's1']) await post(`/api/tasks/${t}/stop`, {})
  await page.goto(`${BASE}/#/cycle/f1`); await page.locator('header').getByRole('button', { name: 'Доска', exact: true }).click(); await line('q4').waitFor(); await is('q1 q2 q3 q4', 'w1 w2')

  const mid = async (t: string, p = page) => { const b = (await line(t, p).boundingBox())!; return { x: b.x + 30, y: b.y + b.height / 2, h: b.height } }
  const hold = async (t: string, dy: (y: number) => Promise<number> | number) => { const a = await mid(t); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 8, a.y + 3, { steps: 3 }); await page.mouse.move(a.x + 8, await dy(a.y), { steps: 10 }) }
  // up to those at work, and no place is free
  await hold('q3', async () => (await mid('w1')).y); await slot().getByText('Запустится следующей').waitFor(); await shot('1-next'); await page.mouse.up()
  await is('q3 q1 q2 q4', 'w1 w2'); await line('q3').getByText('Следующая').waitFor(); await shot('2-next-dropped')
  // within the queue, up and down
  await hold('q4', async () => { const q = await mid('q1'); return q.y - q.h / 4 }); await slot().getByText('№ 2').waitFor(); await shot('3-second'); await page.mouse.up(); await is('q3 q4 q1 q2', 'w1 w2')
  await hold('q3', async () => { const q = await mid('q2'); return q.y + q.h / 4 }); await slot().getByText('№ 4').waitFor(); await page.mouse.up(); await is('q4 q1 q2 q3', 'w1 w2')
  // a slip of the hand changes nothing, and opens nothing
  await hold('q2', y => y - 10); assert.equal(await slot().count(), 0); await page.mouse.up(); await page.waitForTimeout(400); await is('q4 q1 q2 q3', 'w1 w2')
  // the keyboard, the card keeping the focus, and the menu
  await line('q3').locator('[data-row-button]').focus(); await page.keyboard.press('Shift+ArrowUp'); await is('q4 q1 q3 q2', 'w1 w2'); assert.equal(await page.evaluate(() => document.activeElement!.matches('[data-row-button]') && (document.activeElement!.parentElement as HTMLElement).dataset.task), 'q3')
  await page.keyboard.press('Enter'); await page.locator('[data-task-pane]').waitFor(); await page.keyboard.press('Escape'); await page.locator('[data-task-pane]').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => (document.activeElement!.parentElement as HTMLElement).dataset.task), 'q3')
  await page.keyboard.press('Shift+ArrowDown'); await is('q4 q1 q2 q3', 'w1 w2')
  const menu = async (t: string, item: string, p = page) => { await line(t, p).hover(); await line(t, p).locator('[title="Действия"]').click(); if (t === 'q2') await shot('4-menu', p); await p.getByText(item, { exact: true }).click() }
  await menu('q2', 'Запустить следующей'); await is('q2 q4 q1 q3', 'w1 w2'); await menu('q1', 'Ниже'); await is('q2 q4 q3 q1', 'w1 w2')
  // a reload, then a restart of the server
  await page.reload(); await line('q4').waitFor(); await is('q2 q4 q3 q1', 'w1 w2')
  walk.kill('SIGUSR2'); await page.waitForTimeout(1500); await until('the server is back', async () => (await tasks()).length > 0); await is('q2 q4 q3 q1', await working()); await until('both at work again', async () => await working() === 'w1 w2', 30_000)

  // a phone: a held finger, and the menu
  const pctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: await ctx.storageState() })
  const phone = watch(await pctx.newPage()); await phone.goto(`${BASE}/#/cycle/f1`); await phone.getByText('Студия').or(phone.locator('header').getByRole('button', { name: 'Доска', exact: true })).first().click(); await phone.waitForTimeout(800); await phone.goto('about:blank'); await phone.goto(`${BASE}/#/cycle/f1`); await phone.locator('header').getByRole('button', { name: 'Доска', exact: true }).click(); await line('q3', phone).waitFor()
  const cdp = await pctx.newCDPSession(phone), touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const a = await mid('q3', phone), b = await mid('w2', phone)
  await touch('touchStart', a.x, a.y); await phone.waitForTimeout(600); for (let i = 1; i <= 10; i++) { await touch('touchMove', a.x, a.y + (b.y - a.y) * i / 10); await phone.waitForTimeout(16) }
  await slot(phone).getByText('Запустится следующей').waitFor(); await shot('5-phone', phone); await touch('touchEnd'); await is('q3 q2 q4 q1', 'w1 w2', phone); await menu('q1', 'Выше', phone); await is('q3 q2 q1 q4', 'w1 w2', phone); await pctx.close()

  // the place freed goes to the first; a stopped card joins the queue where it is put
  await post('/api/tasks/w1/stop', {}); await until('q3 took the place', async () => await working() === 'q3 w2'); await is('q2 q1 q4', 'q3 w2')
  await hold('s1', async () => (await mid('q3')).y); await slot().getByText('Запустится следующей').waitFor(); await page.mouse.up(); await is('s1 q2 q1 q4', 'q3 w2')
  // room: it starts at once, the queue aside
  for (const t of ['s1', 'q2', 'q1', 'q4', 'w2']) await post(`/api/tasks/${t}/stop`, {}); await until('one at work', async () => await working() === 'q3'); await line('q1').getByText('Остановлена').waitFor()
  await hold('q1', async () => (await mid('q3')).y); await slot().getByText('Запустится сейчас').waitFor(); await shot('6-now'); await page.mouse.up(); await until('q1 works', async () => await working() === 'q1 q3'); await line('q1').locator('[data-run=stop]').waitFor({ state: 'attached' })
  // nobody can work it: said over the place and on the card
  await post('/api/tasks/q1/stop', {}); await until('a place is free', async () => await working() === 'q3')
  await hold('n1', async () => { const s = (await page.locator('[data-key="end:check"]').boundingBox())!; return s.y + 30 }); await page.waitForTimeout(600); await shot('7-why'); const why = await slot().innerText(); await page.mouse.up()
  await until('the card says why', async () => (await page.locator('[data-key="end:check"]').innerText()).includes(why)); await shot('8-why-dropped'); assert.match(why, /Нет ключа/); assert.equal(await working(), 'q3')
  console.log('pass')
} catch (e) { for (const c of browser.contexts()) for (const p of c.pages()) await shot(`failed-${p.viewportSize()!.width}`, p); throw e
} finally { await browser.close(); walk.kill('SIGTERM') }
