/**
 * Who answers a message, on a walk-env of its own with the fake engine: the line under the field says it before the
 * message goes, «@имя» and the choice change it, a remark on finished work goes to the doer, not the checker. 1440 and 390.
 * Run: node e2e/walk-whom.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5793), BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SAY: JSON.stringify({ 'STU-1': 'Готово, цикл собран.' }) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); page.setDefaultTimeout(8000)
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
const put = async (table: string, doc: { id: string } & Record<string, unknown>) => { const r = await page.request.post(`${BASE}/api/ops`, { data: { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] }, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), await r.text()) }
type Msg = { id: string; by: string; to?: string; text: string; replyTo?: string }
const task = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables.tasks.find((t: { id: string }) => t.id === 't1') as { stepId: string; agentRun?: unknown; comments?: Msg[] }
const until = async (what: string, ok: () => Promise<boolean>) => { const end = Date.now() + 10_000; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 200)) } }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
try {
  assert.ok((await page.request.post(`${BASE}/api/auth/signup`, { data: { email: 'e2e@example.com', name: 'Анна', password: 'e2e-password-1' }, headers: { 'x-sdlc': '1' } })).ok())
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  const agent = (id: string, name: string, model: string) => put('agents', { id, orgId: 'o1', name, engine: 'claude-code', model, thinking: 'low', skills: [], mcp: [], systemPrompt: '', permissions: 'auto', lifetime: 'task', createdAt: 1 })
  await agent('a1', 'personal-dev', 'claude-opus-5-5'); await agent('a2', 'checker', 'claude-sonnet-5-5')
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Студия', key: 'STU', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Работа', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, edges: [['in', 'work'], ['work', 'check'], ['check', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target })),
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'personal-dev' }), node('check', 600, { kind: 'step', title: 'Проверка', agent: 'checker' }), node('done', 900, { kind: 'end', title: 'Завершено' })] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Собрать цикл', description: 'Цикл для рассылки', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
  await until('the work is done and checked', async () => { const t = await task(); return t.stepId === 'done' && !t.agentRun })
  await page.goto(`${BASE}/#/task/t1`)
  const box = page.getByPlaceholder('Новое сообщение, @имя адресует'), whom = page.locator('[data-whom]').first()
  const says = async (what: RegExp) => { await until(`the line says ${what}: ${await whom.innerText()}`, async () => what.test((await whom.innerText()).replace(/\s+/g, ' '))) }
  const answered = async (text: string, by: string) => until(`«${text}» is answered by ${by}: ${JSON.stringify((await task()).comments)}`, async () => { const c = (await task()).comments ?? [], m = c.find(x => x.text === text); return !!m && c.some(x => x.replyTo === m.id && x.by === by) && !(await task()).agentRun })
  await box.waitFor(); await says(/Ответит .*dev.*Opus 5\.5/); await shot('1-никого-не-назвали')
  await box.fill('@checker почему так?'); await page.keyboard.press('Escape'); await says(/Ответит .*checker.*Sonnet 5\.5/); await shot('2-назвали-проверяющего')
  await whom.getByRole('button').click(); await shot('3-выбор')
  await page.getByRole('option', { name: /dev/ }).click(); assert.equal(await box.inputValue(), '@personal-dev почему так?'); await says(/dev/)
  // chosen with no words yet: it stays, and the message goes there
  await box.fill(''); await says(/dev/); await whom.getByRole('button').click(); await page.getByRole('option', { name: /checker/ }).click(); await says(/checker/)
  await box.fill('Что ты проверил?'); await box.press('Enter'); await answered('Что ты проверил?', 'checker'); await says(/dev/)
  // under the checker's answer the doer takes the next remark, in the feed and in a thread
  await box.fill('Циклы не те'); await box.press('Enter'); await answered('Циклы не те', 'personal-dev')
  const c = (await task()).comments!, answer = c.find(x => x.by === 'checker' && x.replyTo === c.find(m => m.text === 'Что ты проверил?')!.id)!
  await page.locator(`[data-msg="${answer.id}"]`).hover(); await page.locator(`[data-msg="${answer.id}"]`).getByRole('button', { name: /в треде/ }).first().click()
  const side = page.getByPlaceholder('Ответить в треде, @имя адресует'); await side.waitFor()
  assert.match((await page.locator('[data-whom]').last().innerText()).replace(/\s+/g, ' '), /Ответит .*dev/); await shot('4-тред')
  await side.fill('Поправь вход'); await side.press('Enter')
  await until('the thread asks the doer', async () => (await task()).comments!.some(x => x.text === 'Поправь вход' && x.to === 'personal-dev'))
  await page.keyboard.press('Escape'); await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); await box.waitFor(); await says(/dev/); await box.scrollIntoViewIfNeeded(); await shot('5-телефон')
  assert.ok(await whom.getByText('personal-dev', { exact: true }).last().evaluate(e => e.scrollWidth <= e.clientWidth || getComputedStyle(e).overflow === 'visible'), 'the name is whole on a phone')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out on a phone')
  console.log('WHOM OK')
} catch (e) { await shot('ошибка'); throw e } finally { await browser.close(); walk.kill('SIGTERM') }
