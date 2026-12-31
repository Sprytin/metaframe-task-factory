/**
 * A task's link is its number: copied, opened in a new tab, left by Back; a window copies the same; old links with the id,
 * a key before a rename, one key in two projects, a number nobody has;
 * a cycle's link in another organization and in one closed to the reader. No model is called.
 * Run: node e2e/walk-task-link.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5691, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5692', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark', permissions: ['clipboard-read', 'clipboard-write'] }); ctx.setDefaultTimeout(8000)
await ctx.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('pmDock', 'hidden') })   // the whole sidebar, not its rail
const tab = async () => { const p = await ctx.newPage(); p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); return p }
let page = await tab()
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const hash = (p: Page = page) => decodeURIComponent(new URL(p.url()).hash)
const until = async (f: () => Promise<boolean> | boolean, what: string) => { for (let i = 0; i < 40; i++) { if (await f()) return; await page.waitForTimeout(100) } assert.fail(`${what}: ${page.url()}`) }
/** The address opens this task's own page and then reads so. */
const opens = async (at: string, title: string, reads: string) => {
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/${at}`)
  await page.locator('.task-page').getByText(title, { exact: true }).first().waitFor(); await until(() => hash() === `#/task/${reads}`, `${at} reads ${reads}`); console.log(`ok ${at} → ${title}, ${hash()}`)
}
const copied = async (from: ReturnType<Page['locator']>) => { await page.evaluate(() => navigator.clipboard.writeText('')); await from.getByText('ABC-41', { exact: true }).first().click(); await until(async () => !!await page.evaluate(() => navigator.clipboard.readText()), 'copied'); return page.evaluate(() => navigator.clipboard.readText()) }
const dialog = () => page.getByRole('dialog')
const cycle = (id: string, projectId: string) => put('flows', { id, projectId, name: `Цикл ${projectId}`, color: '#0a84ff', updatedAt: 1, edges: [], nodes: [['plan', 'human', 'План'], ['done', 'end', 'Готово']].map(([n, kind, title], i) => ({ id: n, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title } })) })
const task = (id: string, projectId: string, flowId: string, title: string) => put('tasks', { id, projectId, flowId, key: 41, title, description: '', stepId: 'plan', state: 'waiting', priority: 'normal', createdAt: 1, updatedAt: 1 })
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 }); await put('orgs', { id: 'o2', name: 'Вторая', createdAt: 2 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'abcdef', createdAt: 1 }); await cycle('f1', 'p1'); await task('7be573bd', 'p1', 'f1', 'Первая задача')
  await page.goto(BASE); await page.locator('[data-org], .stage').first().waitFor(); if (await page.locator('[data-org]').count()) await page.locator('[data-org]').first().click()
  await page.locator('.stage').waitFor(); await page.evaluate(() => { location.hash = '#/board/f1' })
  const card = () => page.locator('.task-row', { hasText: 'Первая задача' }), sheet = page.locator('aside.float-pane')
  await card().click(); assert.equal(await copied(sheet), `${BASE}/#/task/ABC-41`)
  await sheet.getByTitle('Открыть страницей').click(); await page.locator('.task-page').waitFor(); assert.equal(hash(), '#/task/ABC-41'); await shot('1-page')
  await page.goBack(); await page.locator('.task-page').waitFor({ state: 'detached' }); await card().waitFor(); assert.equal(hash(), ''); console.log('ok copied, opened, Back to the board')

  const link = await copied(sheet), first = page; page = await tab(); await page.goto(link)
  await page.locator('.task-page').getByText('Первая задача', { exact: true }).first().waitFor(); assert.equal(hash(), '#/task/ABC-41')
  await page.reload(); await page.locator('.task-page').waitFor(); assert.equal(hash(), '#/task/ABC-41')
  await page.locator('.stage').getByRole('button', { name: 'Доска', exact: true }).first().click(); await page.locator('.task-page').waitFor({ state: 'detached' }); await card().waitFor(); assert.equal(hash(), ''); console.log('ok the copied link in a new tab, its Back')
  // followed inside the app, the browser's Back takes it off
  await page.evaluate(() => { location.hash = '#/task/ABC-41' }); await page.locator('.task-page').waitFor(); await page.goBack(); await page.locator('.task-page').waitFor({ state: 'detached' }); await card().waitFor(); await page.close(); page = first

  // torn off the sheet, a window copies the same and docks back
  const b = (await sheet.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + 14); await page.mouse.down(); await page.mouse.move(700, 300, { steps: 8 }); await page.mouse.up()
  const win = page.locator('aside', { has: page.getByTitle('Закрепить справа') }); await win.waitFor(); assert.equal(await copied(win), `${BASE}/#/task/ABC-41`); await shot('2-window')
  await page.getByTitle('Закрепить справа').click(); await win.waitFor({ state: 'detached' }); await sheet.waitFor(); await until(() => hash() === '', 'docked'); assert.equal(await page.locator('.task-page').count(), 0); console.log('ok a window')

  await opens('7be573bd', 'Первая задача', 'ABC-41'); await opens('abc-41', 'Первая задача', 'ABC-41')
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/ABC-99`); await dialog().getByText('Задача ABC-99 не найдена').waitFor(); await shot('3-none')
  await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' }); assert.equal(hash(), '')

  // the last task is deleted on its card and another is made in the same breath: the old link does not open the new one
  await page.locator('.stage').waitFor(); await page.evaluate(() => { location.hash = '#/board/f1' })
  const make = async (title: string) => { await page.getByTitle('Новая задача (C)').click(); await page.getByPlaceholder('Что нужно сделать').fill(title); await page.keyboard.press('Enter'); await page.locator('.task-row', { hasText: title }).waitFor() }
  await card().waitFor(); await make('Удалим'); await page.locator('.task-row', { hasText: 'ABC-42' }).click()
  await sheet.getByTitle('Удалить задачу').click(); await dialog().getByRole('button', { name: 'Удалить' }).click(); await page.locator('.task-row', { hasText: 'Удалим' }).waitFor({ state: 'detached' })
  await make('Другая'); await page.locator('.task-row', { hasText: 'ABC-43' }).waitFor()
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/ABC-42`); await dialog().getByText('Задача ABC-42 не найдена').waitFor(); await page.keyboard.press('Escape'); console.log('ok a deleted number stays empty')

  // deleted by another hand while its page is open, by a link or from the board: the address goes with the page
  for (const way of ['link', 'board']) {
    await put('tasks', { id: `gone-${way}`, projectId: 'p1', flowId: 'f1', key: way === 'link' ? 51 : 52, title: `Уйдёт ${way}`, description: '', stepId: 'plan', state: 'waiting', priority: 'normal', createdAt: 1, updatedAt: 1 })
    if (way === 'link') await opens('ABC-51', 'Уйдёт link', 'ABC-51')
    else { await page.locator('.task-row', { hasText: 'Уйдёт board' }).click(); await sheet.getByTitle('Открыть страницей').click(); await page.locator('.task-page').waitFor(); assert.equal(hash(), '#/task/ABC-52') }
    const other = await tab(); await other.goto(`${BASE}/#/task/ABC-${way === 'link' ? 51 : 52}`); await other.locator('.task-page').getByTitle('Удалить задачу').dispatchEvent('click'); await other.getByRole('dialog').getByRole('button', { name: 'Удалить' }).dispatchEvent('click')
    await page.locator('.task-page').waitFor({ state: 'detached' }); await until(() => hash() === '', 'the address of a deleted task'); await until(() => hash(other) === '', 'the tab that deleted'); await card().waitFor(); await other.close()
    await page.reload(); await card().waitFor(); await page.waitForTimeout(1800); assert.equal(await dialog().count(), 0)
  }
  console.log('ok deleted in another tab, the address is the board')

  // renamed, the old key still leads here; another organization's project takes that key: the bare number asks, the new links do not
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'projects', op: 'patch', id: 'p1', changes: { name: 'Новый' } }] }); await opens('ABC-41', 'Первая задача', 'NOV-41')
  await put('projects', { id: 'p2', orgId: 'o2', name: 'Sasha', createdAt: 2 }); await cycle('f2', 'p2'); await task('t2', 'p2', 'f2', 'Чужая задача'); await page.waitForTimeout(1000)   // the open page hears of it
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/ABC-41`); await dialog().getByText('ABC-41 есть в нескольких проектах').waitFor(); await shot('4-two')
  await dialog().getByText('Чужая задача').click(); await page.locator('.task-page').getByText('Чужая задача', { exact: true }).first().waitFor(); await until(() => hash() === '#/task/ABC-41/t2', 'the id follows')
  // a cycle's link brings its organization too, and a reload stays there
  const inCycle = async (n: number, org: string, mode: string) => {
    await page.locator('.stage').getByText(`Цикл p${n}`, { exact: true }).first().waitFor(); await page.locator('aside.side').getByText(org, { exact: true }).first().waitFor()
    assert.deepEqual(await page.evaluate(() => ['orgId', 'flowId', 'flowMode'].map(k => localStorage.getItem(k))), [`o${n}`, `f${n}`, mode]); assert.equal(hash(), '')
  }
  for (const [at, n, org, mode] of [['cycle/f1', 1, 'Студия', 'scheme'], ['cycle/f2', 2, 'Вторая', 'scheme'], ['board/f1', 1, 'Студия', 'board'], ['board/f2', 2, 'Вторая', 'board']] as const) {
    await page.evaluate(at => { location.hash = `#/${at}` }, at); await inCycle(n, org, mode); await page.reload(); await inCycle(n, org, mode); console.log(`ok ${at} → ${org}`)
  }
  await page.goto('about:blank'); await page.goto(`${BASE}/#/cycle/f1`); await inCycle(1, 'Студия', 'scheme')
  // somebody else's: it says so, and the place stays
  const other = await browser.newContext({ locale: 'ru-RU' }), theirs = async (path: string, data: unknown) => { const r = await other.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
  await post('/api/orgs/o1/invites', { email: 'other@example.com', role: 'member' })   // only to sign up: the invitation is not taken
  await theirs('/api/auth/signup', { email: 'other@example.com', name: 'Other', password: 'e2e-password-2' })
  for (const [table, doc] of [['orgs', { id: 'o9', name: 'Чужая', createdAt: 1 }], ['projects', { id: 'p9', orgId: 'o9', name: 'Чужой', createdAt: 1 }], ['flows', { id: 'f9', projectId: 'p9', name: 'Чужой цикл', color: '#0a84ff', updatedAt: 1, edges: [], nodes: [] }]] as const)
    await theirs('/api/ops', { client: 'other', ops: [{ table, op: 'put', id: doc.id, doc }] })
  await other.close()
  for (const at of ['cycle/f9', 'board/f9']) {
    await page.evaluate(at => { location.hash = `#/${at}` }, at); await dialog().getByText('Цикл не найден или нет доступа').waitFor(); await shot('7-cycle-closed')
    await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' }); await inCycle(1, 'Студия', 'scheme')
  }
  console.log('ok a closed cycle says so')
  await opens('ABC-41/t2', 'Чужая задача', 'ABC-41/t2'); await opens('NOV-41', 'Первая задача', 'NOV-41')
  // its own task deleted, the bare number still does not open the other project's
  await page.locator('.task-page').getByTitle('Удалить задачу').click(); await dialog().getByRole('button', { name: 'Удалить' }).click(); await page.locator('.task-page').waitFor({ state: 'detached' }); await page.waitForTimeout(500)
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/ABC-41`); await dialog().getByText('Одна из задач ABC-41 удалена, есть другая').waitFor(); await shot('5-deleted')
  assert.equal(await page.locator('.task-page').count(), 0); await dialog().getByText('Чужая задача').click(); await page.locator('.task-page').waitFor(); console.log('ok a deleted task is not another project\'s')
  // nor when its whole project is deleted: a third one takes the key of the second, deleted in the sidebar with its tasks
  await put('projects', { id: 'p3', orgId: 'o2', name: 'Sasha', createdAt: 3 }); await cycle('f3', 'p3'); await task('t3', 'p3', 'f3', 'Третья задача')
  const row = page.locator('aside.side [data-row="p2"]').locator('xpath=ancestor-or-self::*[.//*[@title="Действия"]][1]'); await row.hover(); await row.getByTitle('Действия').first().click()
  await page.getByRole('button', { name: 'Удалить проект' }).or(page.getByRole('menuitem', { name: 'Удалить проект' })).click(); await dialog().getByRole('button', { name: 'Удалить' }).click(); await page.locator('[data-row="p2"]').waitFor({ state: 'detached' }); await page.waitForTimeout(500)
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'projects', op: 'delete', id: 'p1' }] }); await page.waitForTimeout(500)
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/ABC-41`); await dialog().getByText('Одна из задач ABC-41 удалена, есть другая').waitFor(); await shot('6-project-deleted')
  assert.equal(await page.locator('.task-page').count(), 0); await opens('ABC-41/t3', 'Третья задача', 'ABC-41/t3'); console.log('ok a deleted project is not the next one with its key')
  console.log('PASS')
} catch (e) { if (shots) await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
