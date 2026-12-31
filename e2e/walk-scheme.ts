/**
 * A walk on a walk-env of its own, no model is called: the scheme as an editor. The hand and the selection, a box around
 * three steps, copy into the same cycle and another, cut with a task on the step, a file out and in, undo, an agent the
 * other organization does not have, «История» with the project manager's edit (the fake engine), 390 px. What the page shows is checked against what the server holds.
 * Run: node e2e/walk-scheme.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5395, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5396', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_PM_FILE: join(tmpdir(), `walk-scheme-pm-${process.pid}.jsonl`), FAKE_PM: JSON.stringify([['step_update', { cycle: 'С историей', step: 'Делаем', title: 'Делает менеджер', skill: 'check' }]]) }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark', acceptDownloads: true })
let page: Page = await ctx.newPage()
const errors: string[] = []
const watch = (p: Page) => { p.on('pageerror', e => errors.push(e.message)); p.setDefaultTimeout(10_000) }
watch(page)
type Doc = { id: string } & Record<string, any>
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: Doc) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const rows = async (table: string): Promise<Doc[]> => (await (await ctx.request.get(`${BASE}/api/snapshot`)).json()).tables[table]
const flow = async (id: string) => (await rows('flows')).find(f => f.id === id)!
/** The cycle on the server, once it has this many steps. */
const steps = async (id: string, n: number) => { let f: Doc | undefined; for (let i = 0; i < 40; i++) { f = await flow(id); if (f.nodes.length === n) return f; await new Promise(r => setTimeout(r, 150)) } throw new Error(`${id}: ${f?.nodes.length} steps, not ${n}`) }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const pass = (id: string) => console.log(`pass ${id}`)
const open = async (id: string) => { await page.goto(`${BASE}/#/cycle/${id}`); await page.locator('.react-flow__pane').waitFor(); await page.waitForTimeout(900) }
const card = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
const picked = () => page.locator('.react-flow__node.selected').count()
const view = () => page.locator('.react-flow__viewport').getAttribute('style')
const menu = async (name: string) => { await page.getByTitle('Действия со схемой').click(); await page.getByRole('menuitem', { name }).click() }
const drag = async (from: [number, number], to: [number, number]) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await page.mouse.move(...to, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(150) }
/** A box from the empty place over the first card to the empty place under the last. */
const around = async (a: string, b: string) => { const p = (await card(a).boundingBox())!, q = (await card(b).boundingBox())!; await drag([p.x - 8, p.y - 30], [q.x + q.width / 2, q.y + q.height + 30]) }
/** A cycle just made through the API is on the page: before that its address leads nowhere, and the page stays where it was. */
const listed = (name: string) => page.locator('aside').getByText(name, { exact: true }).waitFor()
const blank = () => page.mouse.click(700, 760)

let machine: Awaited<ReturnType<typeof connectMachine>> | undefined
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })
  for (const o of ['o1', 'o2']) await put('orgs', { id: o, name: o === 'o1' ? 'Наша' : 'Другая', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  for (const [i, name] of ['implement', 'check'].entries()) await put('skills', { id: `k${i}`, orgId: 'o1', name, description: '', body: `# ${name}`, createdAt: 1 })
  machine = await connectMachine(env, (await (await ctx.request.post(`${BASE}/api/orgs/o1/runtimes`, { headers: { 'x-sdlc': '1' } })).json()).code)
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Первый', key: 'ONE', createdAt: 1 }); await put('projects', { id: 'p2', orgId: 'o2', name: 'Чужой', key: 'TWO', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const cycle = (id: string, projectId: string, name: string, nodes: Doc[], edges: Array<[string, string]>) => put('flows', { id, projectId, name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, fresh: true, nodes, edges: edges.map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  await cycle('f1', 'p1', 'Разработка', [node('in', 0, { kind: 'trigger', title: 'По ночам', channel: 'cron', schedule: { mode: 'daily', time: '04:00' } }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement', prompt: 'Дифф и тесты' }), node('check', 600, { kind: 'step', title: 'Проверка', agent: 'dev', skill: 'check', pinned: true, fresh: true }), node('end', 900, { kind: 'end', title: 'Завершено' })], [['in', 'work'], ['work', 'check'], ['check', 'end']])
  await cycle('f2', 'p1', 'Сервисный цикл', [node('s-in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('s-end', 300, { kind: 'end', title: 'Готово' })], [['s-in', 's-end']])
  await cycle('f3', 'p2', 'Чужой цикл', [node('x-in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' })], [])
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'На проверке', stepId: 'check', state: 'queued', priority: 'normal', costUsd: 0, hold: true, createdAt: 1, updatedAt: 1 })

  // ---- the cycle's own prompt ----
  await open('f1'); await card('work').getByText('В работе').click(); await page.getByTitle('Закрыть').click(); await menu('Системный промпт')
  const own = page.getByRole('textbox', { name: 'Системный промпт цикла' }); await own.fill('Релиз по пятницам'); await shot('0-prompt')
  for (let i = 0; i < 40 && (await flow('f1')).prompt !== 'Релиз по пятницам'; i++) await page.waitForTimeout(100)
  assert.equal((await flow('f1')).prompt, 'Релиз по пятницам')
  await card('in').getByText('По ночам').click(); await own.waitFor({ state: 'detached' }); await page.getByTitle('Закрыть').click(); assert.equal(await own.count(), 0, 'a step takes its place for good')
  await page.reload(); await page.locator('.react-flow__pane').waitFor(); await menu('Системный промпт'); assert.equal(await own.inputValue(), 'Релиз по пятницам'); await page.getByTitle('Закрыть').click(); pass('prompt')

  // ---- the two modes ----
  await open('f1'); await page.keyboard.press('h')
  let was = await view(); await drag([700, 720], [760, 760]); assert.notEqual(await view(), was, 'the hand moves the canvas'); assert.equal(await picked(), 0); await shot('1-hand')
  await page.evaluate(() => { for (const t of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(t, { key: 'м', code: 'KeyV', bubbles: true })) }); assert.equal(await page.getByRole('button', { name: /Выделение/ }).getAttribute('aria-pressed'), 'true')
  was = await view()
  const p = (await card('in').boundingBox())!, q = (await card('check').boundingBox())!
  await page.mouse.move(p.x - 8, p.y - 30); await page.mouse.down(); await page.mouse.move(q.x + 60, q.y + q.height + 30, { steps: 10 }); await shot('2-select'); await page.mouse.up()
  assert.equal(await view(), was, 'the selection does not move it'); assert.equal(await picked(), 3); pass('modes')
  await page.keyboard.down('Space'); await page.waitForTimeout(100); await drag([600, 700], [640, 660]); await page.keyboard.up('Space'); assert.notEqual(await view(), was, 'Space is the hand for a while'); assert.equal(await picked(), 3); pass('space')
  await blank(); assert.equal(await picked(), 0)
  await card('in').getByText('По ночам').click(); await page.keyboard.down('Shift'); await card('work').getByText('В работе').click(); await page.keyboard.up('Shift'); assert.equal(await picked(), 2, 'Shift and a click add a card')
  await page.keyboard.down('Shift'); await around('check', 'check'); await page.keyboard.up('Shift'); assert.equal(await picked(), 3, 'Shift and a box add too')
  await page.keyboard.press('h'); await blank(); await page.keyboard.down('Shift'); await card('in').getByText('По ночам').click(); await card('work').getByText('В работе').click(); await page.keyboard.up('Shift'); assert.equal(await picked(), 2, 'with the hand too'); await page.keyboard.press('v'); pass('shift')

  // ---- the same scheme: doubles with their arrows ----
  await blank(); await around('in', 'check'); assert.equal(await picked(), 3)
  await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v')
  let f = await steps('f1', 7); const doubles = f.nodes.slice(4), ids = doubles.map((n: Doc) => n.id)
  assert.deepEqual(doubles.map((n: Doc) => n.data.title), ['По ночам', 'В работе', 'Проверка']); assert.equal(await picked(), 3)
  assert.equal(f.edges.filter((e: Doc) => ids.includes(e.source) && ids.includes(e.target)).length, 2); assert.equal(f.edges.length, 5)
  assert.deepEqual(doubles[2].data, f.nodes[2].data); assert.equal(doubles[0].data.disabled, true); assert.equal(f.nodes[0].data.disabled, undefined); await shot('3-doubles'); pass('same scheme')
  await page.keyboard.press('Control+z'); f = await steps('f1', 4); assert.equal(f.edges.length, 3); await page.keyboard.press('Control+Shift+z'); await steps('f1', 7); await page.keyboard.press('Control+z'); await steps('f1', 4); pass('undo')

  // ---- another scheme, at once after the copy: the same names and settings ----
  await around('in', 'check'); await page.keyboard.press('Control+c'); await open('f2'); await page.keyboard.press('Control+v')
  f = await steps('f2', 5); assert.deepEqual(f.nodes.slice(2).map((n: Doc) => n.data.title), ['По ночам', 'В работе', 'Проверка']); assert.equal(f.nodes[3].data.prompt, 'Дифф и тесты'); assert.equal((await flow('f1')).nodes.length, 4, 'the originals stay')
  assert.equal(await page.locator('[data-lost]').count(), 0); await shot('4-other-scheme'); pass('other scheme')

  // ---- text in a field is text ----
  await blank(); await card('s-in').getByText('Входящие').click(); const about = page.getByPlaceholder('Добавить описание'); await about.fill('vh dv'); await about.press('Control+a'); await about.press('Control+x'); await about.press('Control+v'); await about.press('Delete'); await page.waitForTimeout(700)
  assert.equal(await about.inputValue(), 'vh dv'); assert.equal((await flow('f2')).nodes.length, 5); pass('fields')

  // ---- a file out and in, then one undo ----
  await open('f1'); await around('in', 'check')
  const [down] = await Promise.all([page.waitForEvent('download'), menu('Экспорт выделенного')]); const path = join(tmpdir(), `walk-scheme-${process.pid}.json`); await down.saveAs(path)
  assert.equal(down.suggestedFilename(), 'Разработка.json'); assert.equal(JSON.parse(readFileSync(path, 'utf8')).nodes.length, 3)
  await page.getByLabel('Файл схемы').setInputFiles(path); f = await steps('f1', 7); assert.equal(f.edges.length, 5); assert.equal(await picked(), 3); await shot('5-imported')
  await page.keyboard.press('Control+z'); await steps('f1', 4)
  await page.getByLabel('Файл схемы').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') }); await page.getByText('В файле нет схемы').waitFor(); pass('file')

  // ---- a deleted agent: its step says what the window promised, a namesake or nobody ----
  for (const id of ['a2', 'a3']) await put('agents', { ...(await rows('agents')).find(a => a.id === 'a1')!, id, name: 'checker' })
  await cycle('f5', 'p1', 'С проверяющим', [node('c5', 0, { kind: 'step', title: 'Проверка', agent: 'checker' })], [])
  await listed('С проверяющим')
  const its = page.locator('.group', { has: page.getByText('checker', { exact: true }) }).first()
  const remove = async (left: string, shotName: string) => {
    await page.locator('aside').getByText('Агенты', { exact: true }).click(); await its.hover(); await its.getByTitle('Действия').click(); await page.getByText('Удалить агента', { exact: true }).last().click()
    await page.getByText(`Там останется ${left}.`).waitFor(); await shot(shotName); await page.getByRole('button', { name: 'Удалить', exact: true }).click(); await page.getByText('Там останется').waitFor({ state: 'detached' })
  }
  await remove('другой «checker»', '7-namesake'); await open('f5'); await card('c5').getByText('checker', { exact: true }).waitFor(); assert.equal(await card('c5').getByText('Нет агента').count(), 0)
  await remove('«Без агента»', '7-last')
  await open('f5'); await card('c5').getByText('Без агента', { exact: true }).waitFor(); assert.equal(await card('c5').getByText('checker').count(), 0); await shot('7-agent-gone'); pass('deleted agent'); await open('f1')

  // ---- cut: the task finds its step again when it comes back, and is on the board while it is away ----
  await blank(); await card('check').getByText('Проверка').click({ button: 'right' }); await shot('6-menu'); await page.getByRole('menuitem', { name: 'Вырезать' }).click(); await steps('f1', 3)
  await page.getByRole('button', { name: 'Доска' }).click(); await page.getByText('На проверке').waitFor(); await page.getByRole('button', { name: 'Схема' }).click(); await page.waitForTimeout(900)
  await page.mouse.click(700, 700, { button: 'right' }); await page.getByRole('menuitem', { name: 'Вставить' }).click(); f = await steps('f1', 4)
  assert.ok(f.nodes.some((n: Doc) => n.id === 'check')); await card('check').getByText('1 в очереди').waitFor(); pass('cut')
  await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await steps('f1', 0); await page.keyboard.press('Control+z'); await steps('f1', 4); pass('delete and undo')
  await blank(); await card('work').getByText('В работе').click(); await page.keyboard.press('Control+d'); await steps('f1', 5); pass('double')
  await page.keyboard.press('Control+c')

  // ---- «История»: a person's edit and the manager's, a look that saves nothing, a return and back; the task stays on its step ----
  await cycle('fh', 'p1', 'С историей', [node('h-in', 0, { kind: 'trigger', title: 'По ночам', channel: 'cron', schedule: { mode: 'daily', time: '04:00' } }), node('h-work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement' }), node('h-end', 600, { kind: 'end', title: 'Завершено' })], [['h-in', 'h-work'], ['h-work', 'h-end']])
  await put('tasks', { id: 'th', projectId: 'p1', flowId: 'fh', key: 2, title: 'На своём шаге', stepId: 'h-work', state: 'queued', priority: 'normal', costUsd: 0, hold: true, createdAt: 1, updatedAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-sonnet-5-5'], createdAt: 1 })
  const versions = async () => await (await ctx.request.get(`${BASE}/api/flows/fh/versions`)).json() as Doc[], history = page.getByRole('list', { name: 'Версии' }), row = (i: number) => history.getByRole('listitem').nth(i)
  const until = async (what: string, ok: () => Promise<boolean>) => { for (let i = 0; i < 60; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 150)) } throw new Error(what) }
  const picture = (id: string) => page.locator(`[data-version="${id}"]`), titled = async () => (await flow('fh')).nodes.find((n: Doc) => n.id === 'h-work')?.data.title
  await versions(); await put('flows', { ...await flow('fh'), icon: 'eye' }); assert.equal((await versions()).length, 1, 'an icon is not the scheme')
  await page.request.fetch(`${BASE}/api/flows/fh/versions/${(await versions())[0].id}`, { method: 'PATCH', data: { name: 'Как было' }, headers: { 'x-sdlc': '1' } })
  await open('fh'); await card('h-in').getByTitle('Шаг включён').click(); await card('h-work').getByText('В работе').click(); await page.getByRole('textbox', { name: 'Название шага' }).click(); await page.keyboard.press('Control+a'); await page.keyboard.type('Делаем'); await page.keyboard.press('Enter'); await until('renamed', async () => await titled() === 'Делаем')
  const asked = await ctx.request.post(`${BASE}/api/projects/p1/pm`, { data: { text: 'поменяй скилл' }, headers: { 'x-sdlc': '1' } }); assert.ok(asked.ok(), await asked.text()); await card('h-work').getByText('Делает менеджер').waitFor()
  await blank(); await menu('История'); await row(2).waitFor(); assert.equal(await row(0).filter({ hasText: 'Анна Петрова' }).getByText('Менеджер проекта').count(), 1); assert.equal(await row(1).getByText('Анна Петрова').count(), 1); assert.equal(await row(1).getByText('Менеджер').count(), 0); await page.locator('[data-version]').getByText('Делает менеджер').waitFor(); await shot('11-history')
  const held = await versions(), saw = JSON.stringify(await flow('fh'))
  await row(2).getByRole('button').click(); const look = picture(held[2].id); await look.getByText('В работе', { exact: true }).waitFor(); await shot('12-history-look')
  await look.getByText('В работе', { exact: true }).click({ force: true }); await page.keyboard.press('Delete'); await page.keyboard.press('Control+a'); await page.keyboard.press('Backspace'); await page.keyboard.press('Control+z'); await page.evaluate(() => getSelection()?.removeAllRanges()); await page.waitForTimeout(900)
  assert.equal(JSON.stringify(await flow('fh')), saw, 'a look saves nothing'); assert.equal((await versions()).length, 3); pass('history: look')
  await page.getByRole('button', { name: 'Вернуть', exact: true }).click(); await row(3).waitFor(); await row(0).getByText('Возврат к «Как было»').waitFor(); assert.equal(await titled(), 'В работе'); assert.equal((await flow('fh')).nodes[0].data.disabled, true, 'the schedule stays off'); await shot('13-history-returned')
  assert.equal((await rows('tasks')).find(t => t.id === 'th')!.stepId, 'h-work')
  await row(1).getByRole('button').click(); await page.getByRole('button', { name: 'Вернуть', exact: true }).click(); await row(4).waitFor(); assert.equal(await titled(), 'Делает менеджер'); assert.equal((await rows('tasks')).find(t => t.id === 'th')!.stepId, 'h-work'); pass('history: return and back')
  await row(0).getByRole('textbox', { name: 'Имя версии' }).click(); await page.keyboard.type('Для выпуска'); await page.keyboard.press('Enter'); await until('named', async () => (await versions())[0].name === 'Для выпуска'); await shot('14-history-named')
  await page.getByTitle('Закрыть').click(); await card('h-work').getByText('Делает менеджер').waitFor(); await card('h-work').getByText('1 в очереди').waitFor(); await page.waitForTimeout(900); assert.equal((await versions()).length, 5, 'closed, nothing new'); await shot('15-history-closed'); pass('history')

  // ---- a fork: its first arrow is deleted on the canvas and comes back by «Вернуть», first again ----
  await cycle('fk', 'p1', 'Развилка', [node('k', 0, { kind: 'step', title: 'Откуда' }), node('ka', 300, { kind: 'step', title: 'А' }), { ...node('kb', 300, { kind: 'step', title: 'Б' }), position: { x: 300, y: 250 } }], [['k', 'ka'], ['k', 'kb']])
  const ways = async () => (await flow('fk')).edges.map((e: Doc) => e.target).join(' ')
  const [whole] = await (await ctx.request.get(`${BASE}/api/flows/fk/versions`)).json()
  await page.request.fetch(`${BASE}/api/flows/fk/versions/${whole.id}`, { method: 'PATCH', data: { name: 'Обе стрелки' }, headers: { 'x-sdlc': '1' } })
  await listed('Развилка'); await open('fk'); const at = await page.locator('.react-flow__edge[data-id="k-ka"] .react-flow__edge-path').evaluate(el => { const p = el as unknown as SVGPathElement, q = p.getPointAtLength(p.getTotalLength() * 0.8).matrixTransform(p.getScreenCTM()!); return { x: q.x, y: q.y } }); await page.mouse.click(at.x, at.y);   // its middle is the «+», its start is under the other one
  await page.keyboard.press('Delete'); await until('arrow deleted', async () => await ways() === 'kb')
  await blank(); await menu('История'); await row(1).getByRole('button').click(); await page.getByRole('button', { name: 'Вернуть', exact: true }).click(); await row(2).waitFor(); await page.waitForTimeout(900); assert.equal(await ways(), 'ka kb', 'the first arrow is the first again')
  await page.getByTitle('Закрыть').click(); await card('k').waitFor(); await page.waitForTimeout(900); assert.equal(await ways(), 'ka kb'); await shot('17-fork-returned'); pass('history: fork')

  // ---- a scheme of 201 steps with a long text: cut and back, a file out and in, all of it ----
  const long = 'я'.repeat(25_000)
  await cycle('f4', 'p1', 'Большой', Array.from({ length: 201 }, (_, i) => node(`b${i}`, (i % 20) * 300, { kind: 'step', title: `Шаг ${i}`, ...(i ? {} : { prompt: long }) })).map((n, i) => ({ ...n, position: { x: n.position.x, y: Math.floor(i / 20) * 200 } })), [])
  await listed('Большой'); await open('f4'); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+x'); await steps('f4', 0); await page.keyboard.press('Control+v')
  f = await steps('f4', 201); assert.equal(f.nodes.find((n: Doc) => n.id === 'b0').data.prompt, long)
  const [big] = await Promise.all([page.waitForEvent('download'), menu('Экспорт выделенного')]); await big.saveAs(path); await page.keyboard.press('Delete'); await steps('f4', 0)
  await page.getByLabel('Файл схемы').setInputFiles(path); f = await steps('f4', 201); assert.ok(f.nodes.some((n: Doc) => n.data.prompt === long)); pass('large')
  await open('f1'); await card('work').getByText('В работе').click(); await page.keyboard.press('Control+c')

  // ---- another organization: no such agent or skill ----
  await page.locator('aside').getByText('Наша').first().click(); await page.getByText('Другая').last().click(); await page.getByText('Чужой цикл').first().click(); await card('x-in').waitFor(); await page.waitForTimeout(600); await page.keyboard.press('Control+v')
  f = await steps('f3', 2); assert.equal(f.nodes[1].data.agent, 'dev'); await card(f.nodes[1].id).getByText('Нет агента dev').waitFor(); await card(f.nodes[1].id).getByText('Нет скилла implement').waitFor(); await shot('7-other-org'); pass('what is missing')

  // ---- 390 px ----
  const phone = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: await ctx.storageState() })
  page = await phone.newPage(); watch(page); await page.goto(BASE); await page.getByText('Наша').first().tap(); await page.waitForTimeout(800); await open('f2')
  const finger = await phone.newCDPSession(page), swipe = async (from: [number, number], to: [number, number]) => {
    const at = (k: number) => [{ x: from[0] + (to[0] - from[0]) * k, y: from[1] + (to[1] - from[1]) * k }]
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
    for (let k = 1; k <= 8; k++) { await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(k / 8) }); await page.waitForTimeout(30) }
    await page.waitForTimeout(300)   // the finger rests: after a fling Chrome takes the next tap for a stop
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(200)
  }
  await page.getByRole('button', { name: /Рука/ }).tap(); was = await view(); await swipe([200, 700], [240, 640]); assert.notEqual(await view(), was)
  await page.getByRole('button', { name: /Выделение/ }).tap(); was = await view(); await swipe([110, 120], [320, 740]); assert.equal(await view(), was); assert.ok(await picked() > 1, 'a finger draws the box'); await shot('8-phone')
  const b = (await page.getByTitle('Действия со схемой').boundingBox())!; assert.ok(b.x >= 0 && b.x + b.width <= 390, JSON.stringify(b)); const plus = (await page.getByTitle('Добавить шаг').first().boundingBox())!; assert.ok(plus.x + plus.width <= 383, JSON.stringify(plus)); await page.getByTitle('Действия со схемой').tap(); await shot('9-phone-menu')
  await page.getByRole('menuitem', { name: 'Дублировать' }).tap(); await page.waitForTimeout(900); assert.ok((await flow('f2')).nodes.length > 6); pass('390')

  await open('fh'); await page.getByTitle('Действия со схемой').tap(); await page.getByRole('menuitem', { name: 'История' }).tap(); await page.getByRole('list', { name: 'Версии' }).getByRole('listitem').nth(3).getByRole('button').tap(); await page.locator('[data-version]').getByText('Делаем', { exact: false }).first().waitFor(); await shot('16-phone-history')

  // ---- the copied steps are one person's: another account at this browser is not offered them, signing out removes them ----
  page = await ctx.newPage(); watch(page); const paste = () => page.getByRole('menuitem', { name: 'Вставить' })
  await open('f1'); await page.getByTitle('Действия со схемой').click(); assert.ok(await paste().isEnabled()); await page.keyboard.press('Escape')
  const kept = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sdlc-steps')).length)
  assert.equal(await kept(), 1); await post('/api/orgs/o1/invites', { email: 'e2e-2@example.com', role: 'member' }); await post('/api/auth/logout', {}); await post('/api/auth/signup', { email: 'e2e-2@example.com', name: 'Борис', password: 'e2e-password-2' })
  await put('orgs', { id: 'o9', name: 'Борисова', createdAt: 1 }); await put('projects', { id: 'p9', orgId: 'o9', name: 'Его', key: 'HIS', createdAt: 1 }); await cycle('f9', 'p9', 'Его цикл', [node('z', 0, { kind: 'step', title: 'Шаг' })], [])
  await page.goto(BASE); await page.reload(); await page.waitForTimeout(1000); if (await page.getByText('Выберите, куда войти').count()) await page.getByText('Борисова').first().click()
  await page.waitForTimeout(500); await open('f9'); await page.getByTitle('Действия со схемой').click(); assert.ok(await paste().isDisabled()); await shot('10-other-account'); await page.keyboard.press('Escape')
  await card('z').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Копировать' }).click(); assert.equal(await kept(), 2)
  await page.getByText('Борис', { exact: true }).last().click(); await page.getByRole('menuitem', { name: 'Выйти' }).click(); await page.getByLabel('Пароль').waitFor(); assert.equal(await kept(), 1, 'his own are gone'); pass('accounts')
  assert.deepEqual(errors, [])
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e, errors); process.exitCode = 1 }
finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
