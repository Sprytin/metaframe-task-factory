/**
 * The settings of an agent on a walk-env of its own with stub engines, no model is called: a new agent has every tool and no limits;
 * a list and limits a person sets stay after a reload, a look at «Все» and back does not lose the list.
 * Run: node e2e/walk-agent-settings.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], WEB = 5493, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5494', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs') }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 1100 }, colorScheme: 'dark' }); page.setDefaultTimeout(10_000)
const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const agents = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables.agents as any[]
const until = async (f: () => Promise<unknown>, what: string) => { for (const end = Date.now() + 10_000; !(await f());) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 200)) } }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(600); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const tab = (name: string) => page.getByRole('tab', { name }).or(page.getByRole('button', { name, exact: true })).first().click()
const choose = (name: string) => page.getByRole('radio', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click()
const dev = async () => (await agents()).find(a => a.id === 'dev')
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await put('agents', { id: 'dev', orgId: 'o1', name: 'Разработчик', engine: 'claude-code', model: 'claude-haiku-5-5', thinking: 'low', skills: [], mcp: [], systemPrompt: 'Ты разработчик.', permissions: 'auto', isolation: 'worktree', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [{ id: 'work', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'step', title: 'В работе', agent: 'Разработчик' } }], edges: [] })
  await page.goto(BASE); await page.getByRole('button', { name: 'Агенты', exact: true }).click(); await page.getByRole('main').getByText('Разработчик').first().click()
  if (process.env.WALK_LOOK) console.log(await page.locator('body').ariaSnapshot())
  await tab('Возможности'); await page.getByText('Что доступно').waitFor(); await shot('tools-all')
  await choose('Свой список'); await until(async () => (await dev()).tools?.length, 'a list of its own'); await shot('tools-own')
  const full = (await dev()).tools.length
  await page.getByRole('button', { name: 'Убрать', exact: true }).nth(6).click(); await until(async () => (await dev()).tools.length === full - 1, 'one less')
  const own = (await dev()).tools
  await choose('Все'); await until(async () => !(await dev()).tools, 'all again')
  await choose('Свой список'); await until(async () => (await dev()).tools, 'the list is back'); assert.deepEqual((await dev()).tools, own)

  await tab('Доступ'); const limits = page.getByRole('button', { name: 'Удалить агента' }).locator('xpath=preceding::button[1]'), n = page.getByPlaceholder('Нет')
  assert.equal(await n.count(), 0, 'no limits shown'); await shot('limits-off')
  await limits.click(); await n.first().waitFor(); assert.equal(await n.count(), 3); await n.first().fill('2'); await n.first().blur()
  await until(async () => { const a = await dev(); return a.limitsOn && a.budgetUsd === 2 && !a.maxTurns && !a.timeoutMin }, 'a budget and nothing else'); await shot('limits-on')
  await page.reload(); await tab('Доступ'); await n.first().waitFor(); assert.equal(await n.first().inputValue(), '2')
  await tab('Контекст'); await shot('context')
  assert.deepEqual(errors, []); console.log('ok')
} catch (e) { if (shots) await page.screenshot({ path: join(shots, 'failed.png') }); console.log(await page.locator('body').ariaSnapshot()); throw e }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
