/**
 * An executor chosen by an agent, on a walk-env of its own, no model is called: the step that chooses is an ordinary one with
 * the skill `classify`, nothing more in its sheet; the choice and its reason stand on the board's card and in the task, a person changes the level and the agent there.
 * 1440 and 390. Run: node e2e/walk-classify.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5447, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5448', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); context.setDefaultTimeout(8000)
const page = await context.newPage()
// the run of the step that chose: runs are the server's to write, so the page is given one
await context.route('**/api/snapshot', async r => { const res = await r.fetch(), snap = await res.json(); snap.tables.runs = [{ id: 'r1', orgId: 'o1', taskId: 't1', flowId: 'f1', stepId: 'sort', agent: 'ops', step: 'Классификация', status: 'ok', config: {}, entries: [], turns: [], startedAt: 1, endedAt: 2 }]; await r.fulfill({ response: res, json: snap }) })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
type Row = Record<string, any>
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const rows = async (table: string) => (await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables[table] as Row[]
const until = async (what: string, ok: () => Promise<boolean>) => { const end = Date.now() + 8000; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 200)) } }
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(500); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const go = async (p: Page, hash: string) => { await p.evaluate(h => { location.hash = h }, hash); await p.waitForTimeout(600) }
const enter = async (p: Page) => { await p.goto(BASE); await p.locator('[data-org], .stage').first().waitFor(); if (await p.locator('[data-org]').count()) await p.locator('[data-org]').first().click(); await p.locator('.stage').waitFor() }
const step = (id: string, x: number, data: Row) => ({ id, type: 'stage', position: { x, y: 0 }, data })
const WHY = 'Одна строка в src/price.ts, причина названа'
const unfold = async (p = page) => { for (const l of [p.locator('section[data-drop][title]'), p.getByRole('button', { name: /^Ещё \d+$/ })]) while (await l.count()) await l.first().click() }   // «Табло» folds quiet tasks
try {
  await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Белова', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  await put('skills', { id: 's1', orgId: 'o1', name: 'classify', description: 'Выбирает исполнителя', body: 'Выбери.', createdAt: 1 })
  for (const [name, model] of [['dev-opus', 'claude-opus-5-5'], ['dev-sonnet', 'claude-sonnet-5-5'], ['ops', 'claude-haiku-5-5'], ['checker', 'claude-sonnet-5-5']]) await put('agents', { id: name, orgId: 'o1', name, engine: 'claude-code', model, role: '', thinking: 'medium', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'ask', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, updatedAt: 1, edges: [['in', 'sort'], ['sort', 'work'], ['work', 'check'], ['check', 'done']].map(([source, target]) => ({ id: source + target, source, target, type: 'skill', data: {} })),
    nodes: [step('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), step('sort', 300, { kind: 'step', title: 'Классификация', agent: 'ops', skill: 'classify' }), step('work', 600, { kind: 'step', title: 'В работе', agent: 'dev-opus' }), step('check', 900, { kind: 'step', title: 'Проверка', agent: 'checker', pinned: true }), step('done', 1200, { kind: 'end', title: 'Завершено' })] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 7, title: 'Цена на карточке без копеек', stepId: 'work', state: 'stopped', assignee: 'dev-sonnet', priority: 'normal', createdAt: 2, updatedAt: 2, costUsd: 0, log: [], comments: [],
    pick: { agent: 'dev-sonnet', level: 'low', why: WHY, hint: 'смотри round()', by: 'ops', at: 2 } })
  await enter(page)

  // the step's sheet: an agent and a skill, as for any other step
  await go(page, '#/cycle/f1')
  await page.locator('.react-flow__node').filter({ hasText: 'ops' }).locator('.editable').first().click()
  const side = page.locator('aside').filter({ hasText: 'Результат шага' }); await side.getByText('classify').waitFor()
  assert.equal(await side.getByRole('switch').count(), 0, 'no switch of its own'); await shot(page, '1-step')

  // the board's card: who, how hard, why
  await go(page, '#/board/f1'); const card = page.locator('.task-row').filter({ hasText: 'Цена на карточке' })
  await page.locator('[data-drop]').first().waitFor(); await unfold(); await card.getByText('dev-sonnet').waitFor(); await shot(page, '2-board')

  // the task: the same, and both are changed in place
  await go(page, '#/task/t1'); const who = page.getByTestId('who-steps'), task = async () => (await rows('tasks')).find(t => t.id === 't1')!
  await who.getByText(WHY).waitFor(); await who.getByRole('listitem').filter({ hasText: 'Классификация' }).getByText('ops').waitFor(); await shot(page, '3-task')
  await who.getByRole('group', { name: 'Размышления' }).getByRole('button').click(); await shot(page, '4-levels'); await page.getByRole('listbox').getByText('Много', { exact: true }).click()
  await until('the level is stored', async () => (await task()).pick?.level === 'high'); const mine = (await task()).pick
  assert.ok(mine.by !== 'ops' && mine.agent === 'dev-sonnet' && mine.hint === 'смотри round()' && !mine.why, 'the choice is the person\'s now'); assert.equal(await who.getByText(WHY).count(), 0)
  await who.getByRole('group', { name: 'Исполнитель' }).getByRole('button').first().click(); await page.getByRole('listbox').getByText('dev-opus', { exact: true }).click()
  await until('the agent is stored, the old choice is gone', async () => { const t = await task(); return t.assignee === 'dev-opus' && !t.pick })
  await who.getByRole('group', { name: 'Размышления' }).getByText('Средне').waitFor(); await shot(page, '5-changed')

  // the same at 390 px
  await put('tasks', { ...await task(), assignee: 'dev-sonnet', pick: { agent: 'dev-sonnet', level: 'low', why: WHY, by: 'ops', at: 3 } })
  const hand = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: await context.storageState() }); hand.setDefaultTimeout(8000)
  const phone = await hand.newPage(); await enter(phone); await go(phone, '#/board/f1'); await go(phone, '#/task/t1'); await phone.getByTestId('who-steps').getByText(WHY).waitFor()
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'nothing sticks out'); await shot(phone, '6-phone')
  console.log('ok')
} catch (e) { await shot(page, 'failed'); throw e } finally { await browser.close(); walk.kill('SIGTERM') }
