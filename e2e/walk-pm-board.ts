/**
 * The project's manager beside its board on a walk-env of its own: a word in the column makes a card and moves it before
 * one's eyes; an opened task lies over the column, which never blinks, and closed it leaves the talk where it was, the typed words too; folded stays
 * folded after a reload; a laptop's board keeps its room; a phone has a bar under the board. The engine is the tests' fake one.
 * Run: node e2e/walk-pm-board.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], tmp = mkdtempSync(join(tmpdir(), 'sdlc-pm-board-'))
const long = Array.from({ length: 30 }, (_, i) => `Строка ${i + 1} ответа`).join('\n\n')
writeFileSync(join(tmp, 'claude.mjs'), `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const pm = process.argv.includes('mcp__sdlc'), input = pm ? readFileSync(0, 'utf8') : undefined, env = { ...process.env, FAKE_PM_FILE: '/dev/null' }
if (pm) [env.FAKE_PM, env.FAKE_PM_SAY] = input.includes('подробно') ? ['[]', ${JSON.stringify(long)}] : input.includes('приёмку') ? ['[["task_move",{"task":"TIN-2","step":"Приёмка"}]]', 'Перенёс TIN-2 **на приёмку**.']
  : ['[["task_create",{"title":"Меню на английском"}]]', 'Завёл задачу.']
const r = spawnSync(process.execPath, [${JSON.stringify(join(root, 'server/test/fake-claude.mjs'))}, ...process.argv.slice(2)], { env, input, stdio: [pm ? 'pipe' : 'inherit', 'inherit', 'inherit'] })
process.exit(r.status ?? 1)
`, { mode: 0o755 })
const WEB = 5471, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5472', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_', SDLC_CLAUDE_BIN: join(tmp, 'claude.mjs') }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
const says = async (s: string) => { const end = Date.now() + 45_000; while (!said.includes(s)) { assert.ok(Date.now() < end && walk.exitCode === null, said.slice(-2000)); await new Promise(r => setTimeout(r, 100)) } }
walk.stdout.on('data', d => { said += d }); await says('WALK_READY')
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1680, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
let machine: Awaited<ReturnType<typeof connectMachine>> | undefined
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-sonnet-5-5'], createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-sonnet-5-5', subscriptionId: 's1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  machine = await connectMachine(env, (await (await page.request.post(`${BASE}/api/orgs/o1/runtimes`, { headers: { 'x-sdlc': '1' } })).json()).code)
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('look', 600, { kind: 'human', title: 'Приёмка' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'look' }, { id: 'e3', source: 'look', target: 'done' }] })
  const task = (key: number, title: string, stepId: string) => ({ id: `t${key}`, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'waiting', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
  await put('tasks', task(1, 'Письмо после оплаты', 'look'))
  const dock = page.getByRole('complementary', { name: 'Менеджер проекта' }), field = page.getByLabel('Сообщение менеджеру'), stage = page.locator('.stage'), talk = dock.getByLabel('Переписка')
  const card = (name: string) => stage.locator('.task-row', { hasText: name }), wide = async () => (await stage.boundingBox())!.width
  const say = async (text: string, answer: string) => { await field.fill(text); await field.press('Enter'); await page.getByLabel('Переписка').getByText(answer).waitFor(); await page.getByTitle('Новый разговор').waitFor() }
  const board = async () => { await page.goto(`${BASE}/#/board/f1`); await page.waitForFunction(() => !location.hash); await card('Письмо').waitFor() }

  // a big screen: beside the board, and the board shows at once what the manager does
  await board(); await dock.waitFor(); await shot('1-empty')
  await say('Заведи меню на английском', 'Завёл задачу'); await card('Меню на английском').waitFor({ timeout: 3000 })
  const x = async () => (await card('Меню на английском').boundingBox())!.x, was = await x()
  await say('Отправь на приёмку', 'Перенёс TIN-2'); await page.waitForTimeout(600); assert.ok(await x() > was + 100, 'the card has moved')
  await say('Расскажи подробно', 'Строка 30 ответа'); await shot('2-board')

  // a task lies over the column; the talk and the typed words wait under it
  await field.fill('А ещё пусть'); await talk.evaluate(e => { e.scrollTop = 200 }); const at = await talk.evaluate(e => e.scrollTop); assert.ok(at > 100)
  // every frame from the click to the closed task: the column is there, and where the open sheet has reached it, the sheet is on top
  await page.evaluate(() => {
    const seen = { frames: 0, hidden: 0, reached: 0, under: 0 }; Object.assign(window, { seen })
    const frame = () => {
      const dock = document.querySelector('.pm-dock'); if (!dock) { seen.hidden++; return }
      const d = dock.getBoundingClientRect(), x = d.right - 40, y = d.top + d.height / 2, sheet = document.querySelector('[data-task-pane]')
      seen.frames++; if (getComputedStyle(dock).visibility !== 'visible') seen.hidden++
      if (sheet && !sheet.closest('[inert]') && getComputedStyle(sheet).pointerEvents !== 'none' && sheet.getBoundingClientRect().left < x) { seen.reached++; if (dock.contains(document.elementFromPoint(x, y))) seen.under++ }
      requestAnimationFrame(frame)
    }
    frame()
  })
  await card('Письмо').click(); const task1 = page.locator('[data-task-pane]'); await task1.waitFor(); await page.waitForTimeout(500); await shot('3-task')
  await page.keyboard.press('Escape'); await task1.waitFor({ state: 'detached' }); await dock.waitFor()
  const seen = await page.evaluate(() => (window as unknown as { seen: Record<string, number> }).seen); console.log(seen)
  assert.ok(seen.reached > 5, 'the sheet came over the column'); assert.equal(seen.hidden, 0, 'the column never blinks'); assert.equal(seen.under, 0, 'the task covers the manager')
  assert.equal(await field.inputValue(), 'А ещё пусть'); assert.equal(await talk.evaluate(e => e.scrollTop), at, 'the talk is where it was')
  await stage.getByRole('button', { name: 'Список' }).click(); await dock.waitFor(); await shot('4-list')
  await stage.getByRole('button', { name: 'Схема' }).click(); await dock.waitFor({ state: 'detached' }); await stage.getByRole('button', { name: 'Доска' }).click()

  // its left edge pulls it wider, to half the window at most; the board's columns keep their width and scroll sideways; the width is remembered and never squeezes a laptop's board; a double click brings the usual one back
  const edge = dock.getByRole('separator'), size = async () => Math.round((await dock.boundingBox())!.width)
  const pull = async (to: number) => { const b = (await edge.boundingBox())!; await page.mouse.move(b.x + 4, 450); await page.mouse.down(); await page.mouse.move(to + 40, 450); await page.mouse.move(to, 450); await page.mouse.up() }
  const cols = () => stage.locator('[data-cols] > section').evaluateAll(l => l.map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.top)] }))
  const over = () => stage.locator('.sub-bar-scroll').evaluate(e => e.scrollWidth - e.clientWidth), open3 = async () => { for (const n of ['Входящие', 'В работе']) await stage.locator(`section[title="${n}"]`).click() }
  await open3(); await page.waitForTimeout(400); const usual = await cols(); assert.ok(usual.filter(c => c[0] > 200).length === 3 && await over() <= 0, `${usual}`)
  assert.equal(await size(), 360); await pull(1108); const pulled = await size(); assert.ok(Math.abs(pulled - 560) < 3, `${pulled}`); await page.waitForTimeout(300); await shot('4-wide'); assert.deepEqual(await cols(), usual, 'pulling squeezes no column'); assert.ok(await over() > 150, `${await over()}`)
  await page.reload(); await dock.waitFor(); assert.equal(await size(), pulled, 'the width is remembered'); assert.equal(await field.inputValue(), 'А ещё пусть')
  await open3(); await pull(300); assert.equal(await size(), 840); await page.waitForTimeout(300); assert.deepEqual(await cols(), usual, 'nor to the half'); await shot('4-half')
  await stage.locator('.sub-bar-scroll').evaluate(e => { e.scrollLeft = 9999 }); const [end, side1] = await Promise.all([stage.locator('[data-cols] > section').last().boundingBox(), dock.boundingBox()]); assert.ok(end!.x + end!.width < side1!.x, 'the last column is reached'); await shot('4-half-scrolled'); await stage.locator('.sub-bar-scroll').evaluate(e => { e.scrollLeft = 0 })
  await card('Письмо').click(); await task1.waitFor(); await page.waitForTimeout(500); await shot('4-wide-task'); await page.keyboard.press('Escape'); await task1.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1366, height: 768 }); await page.waitForTimeout(400); assert.ok(await wide() >= 600, `${await wide()}`); await shot('4-wide-laptop'); const lap = await cols(); assert.ok(await over() > 100, `${await over()}`); await edge.dblclick(); await page.waitForTimeout(300); assert.deepEqual(await cols(), lap, 'a laptop too'); await page.evaluate(() => localStorage.setItem('pmWidth', '840')); await page.reload(); await dock.waitFor(); await open3()
  await page.setViewportSize({ width: 1024, height: 768 }); await page.waitForTimeout(400); assert.ok(await wide() >= 600, `${await wide()}`); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot('4-wide-1024')
  await page.setViewportSize({ width: 1680, height: 900 }); await pull(1600); assert.equal(await size(), 320); await edge.dblclick(); assert.equal(await size(), 360); await page.reload(); await dock.waitFor(); assert.equal(await size(), 360)

  // folded is remembered; the same chat, never two
  const room = await wide(); await dock.getByTitle('Свернуть').click(); await dock.waitFor({ state: 'detached' }); assert.ok(await wide() > room + 300)
  await page.reload(); await card('Письмо').waitFor(); assert.equal(await dock.count(), 0, 'stays folded'); await shot('5-folded')
  await stage.getByTitle('Менеджер проекта').click(); await dock.waitFor(); assert.equal(await field.inputValue(), 'А ещё пусть')
  await page.goto(`${BASE}/#/open/project`); await stage.getByTitle('Менеджер проекта').click(); await page.getByText('Строка 30 ответа').waitFor(); assert.equal(await field.inputValue(), 'А ещё пусть')
  await board(); await dock.waitFor(); await page.waitForFunction(() => document.querySelectorAll('[aria-label="Сообщение менеджеру"]').length === 1, undefined, { timeout: 2000 })   // the sheet slides away, one chat stays

  // another project: its board shows its own manager, a chat left open from the first one neither covers it nor the task's close button
  await put('projects', { id: 'p2', orgId: 'o1', name: 'Other', key: 'OTH', createdAt: 2 })
  await put('flows', { id: 'f2', projectId: 'p2', name: 'Заказы', color: '#30d158', order: 0, createdAt: 1, updatedAt: 1, nodes: [node('in2', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('look2', 300, { kind: 'human', title: 'Приёмка' })], edges: [{ id: 'e4', source: 'in2', target: 'look2' }] })
  await put('tasks', { ...task(1, 'Сверить заказ', 'look2'), id: 'o-t1', projectId: 'p2', flowId: 'f2' })
  await page.evaluate(() => localStorage.setItem('openProjects', 'p1,p2')); await page.reload(); await dock.waitFor()
  const side = (i: number) => page.locator('aside').getByRole('button', { name: 'Менеджер проекта' }).nth(i), one = () => page.waitForFunction(() => document.querySelectorAll('[aria-label="Сообщение менеджеру"]').length === 1, undefined, { timeout: 3000 })
  await page.goto(`${BASE}/#/open/project`); await stage.getByTitle('Менеджер проекта').click(); await page.getByText('Строка 30 ответа').waitFor()
  await page.locator('[data-row="f2"]').click(); await card('Сверить заказ').waitFor(); await dock.waitFor(); await one(); await page.waitForTimeout(500); await shot('5-other-project')
  assert.equal(await field.inputValue(), '', 'the other project has its own chat'); assert.equal(await page.getByText('Строка 30 ответа').count(), 0)
  await card('Сверить заказ').click(); await task1.waitFor(); await page.waitForTimeout(500); await task1.getByTitle(/^Закрыть/).first().click(); await task1.waitFor({ state: 'detached' })
  // from a board, the other project's manager comes with its board, even when the column was folded
  await dock.getByTitle('Свернуть').click(); await side(0).click(); await card('Письмо').waitFor(); await dock.waitFor(); await one(); assert.equal(await field.inputValue(), 'А ещё пусть')
  // the same on a small tablet, where the chat is a sheet
  await page.setViewportSize({ width: 800, height: 900 }); await stage.locator('.pm-bar').click(); await field.waitFor(); await page.evaluate(() => { location.hash = '#/board/f2' }); await card('Сверить заказ').waitFor(); await field.waitFor({ state: 'detached' })
  await side(0).click(); await card('Письмо').waitFor(); await field.waitFor(); assert.equal(await field.inputValue(), 'А ещё пусть'); await page.getByTitle('Закрыть').click(); await field.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1680, height: 900 }); await dock.waitFor()

  // a laptop: the sidebar is a rail, the board keeps its room, and the full sidebar is a press away
  await page.setViewportSize({ width: 1366, height: 768 }); await page.waitForTimeout(400); assert.ok(await wide() > 950, `${await wide()}`); await shot('6-laptop')
  await stage.getByTitle(/^Развернуть боковую/).click(); await page.locator('aside.over').waitFor(); await page.waitForTimeout(400); await shot('7-laptop-sidebar'); await page.mouse.click(700, 600); await page.locator('aside.over').waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1024, height: 768 }); await stage.getByRole('button', { name: 'Список' }).click(); await page.waitForTimeout(400); await shot('8-1024'); assert.ok(await stage.locator('.task-row .editable').first().evaluate(e => e.scrollWidth <= e.clientWidth + 1), 'a name is cut in the list')
  await dock.getByTitle('Свернуть').click(); await page.waitForTimeout(400); await shot('9-1024-folded'); await stage.getByTitle('Менеджер проекта').click(); await stage.getByRole('button', { name: 'Доска' }).click()
  await page.setViewportSize({ width: 800, height: 900 }); await stage.locator('.pm-bar').waitFor(); assert.equal(await dock.count(), 0); await page.waitForTimeout(400); await shot('10-tablet')

  // a phone: a bar under the board, the chat on the whole screen
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await shot('11-phone')
  await stage.locator('.pm-bar').click(); await field.waitFor(); await page.waitForTimeout(500); await shot('12-phone-chat')
  assert.ok((await page.getByLabel('Переписка').boundingBox())!.width > 380); assert.equal(await field.inputValue(), 'А ещё пусть')
  await page.getByTitle('Закрыть').click(); await field.waitFor({ state: 'detached' })
  await page.evaluate(() => localStorage.setItem('appearance', 'light')); await page.setViewportSize({ width: 1680, height: 900 }); await page.reload(); await dock.waitFor(); await page.waitForTimeout(600); await shot('13-light')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); console.error(said.slice(-1500)); process.exitCode = 1 }
finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)); rmSync(tmp, { recursive: true, force: true }) }
