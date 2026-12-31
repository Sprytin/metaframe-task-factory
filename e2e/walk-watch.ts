/**
 * The manager follows an order on a walk-env of its own: «проследи за двумя задачами и после выпуска запусти
 * третью» is written in the chat, the two tasks finish, and the third starts with nobody writing again. The engine is
 * the tests' fake one told what to call, so no model is asked; everything else is the product.
 * Run: node e2e/walk-watch.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], tmp = mkdtempSync(join(tmpdir(), 'sdlc-watch-'))
// what a model would decide: an order is a watch, the first of two says nothing, the last starts the third
writeFileSync(join(tmp, 'claude.mjs'), `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
const pm = process.argv.includes('mcp__sdlc'), input = pm ? (await import('node:fs')).readFileSync(0, 'utf8') : undefined, env = { ...process.env, FAKE_PM_FILE: '/dev/null' }
const woken = input?.includes('<события>'), both = woken && /TIN-1 [^;\\n]*: завершена; TIN-2 [^;\\n]*: завершена/.test(input)
if (pm) [env.FAKE_PM, env.FAKE_PM_SAY] = both ? ['[["task_start",{"task":"TIN-3"}]]', 'TIN-1 и TIN-2 выпущены, запустил TIN-3.'] : woken ? ['[]', '[[тихо]]']
  : [JSON.stringify([['watch_save', { title: 'TIN-3 после выпуска двух', plan: 'Когда TIN-1 и TIN-2 завершены, запустить TIN-3 и сказать.', tasks: ['TIN-1', 'TIN-2'] }]]), 'Слежу за TIN-1 и TIN-2. Как выпустят обе, запущу TIN-3.']
const r = spawnSync(process.execPath, [${JSON.stringify(join(root, 'server/test/fake-claude.mjs'))}, ...process.argv.slice(2)], { env, input, stdio: [pm ? 'pipe' : 'inherit', 'inherit', 'inherit'] })
process.exit(r.status ?? 1)
`, { mode: 0o755 })
const WEB = 5393, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_', SDLC_PM_WAKE_MS: '1500', SDLC_CLAUDE_BIN: join(tmp, 'claude.mjs') }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
const says = async (s: string) => { const end = Date.now() + 45_000; while (!said.includes(s)) { assert.ok(Date.now() < end && walk.exitCode === null, said.slice(-2000)); await new Promise(r => setTimeout(r, 100)) } }
walk.stdout.on('data', d => { said += d }); await says('WALK_READY')
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1100, height: 760 }, colorScheme: 'dark' })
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
  const one = task(1, 'Письмо после оплаты', 'look'), two = task(2, 'Чек в письме', 'look')
  await put('tasks', one); await put('tasks', two); await put('tasks', task(3, 'Рассылка покупателям', 'in'))

  await page.goto(BASE); await page.getByRole('button', { name: 'Менеджер проекта' }).first().click()
  await page.getByLabel('Сообщение менеджеру').fill('Проследи за TIN-1 и TIN-2, после выпуска запусти TIN-3'); await page.keyboard.press('Enter')
  await page.getByText('Как выпустят обе, запущу').waitFor(); await page.waitForTimeout(500)
  const row = page.getByRole('list', { name: 'Наблюдения' }).getByRole('listitem'); await row.filter({ hasText: 'TIN-3 после выпуска двух' }).waitFor(); await shot('watch-1-order')
  await page.getByRole('button', { name: 'Не следить' }).click(); await row.waitFor({ state: 'detached' })   // a person cancels it, and orders it again
  await page.getByLabel('Сообщение менеджеру').fill('Всё-таки проследи'); await page.keyboard.press('Enter'); await row.waitFor(); await page.getByTitle('Новый разговор').waitFor()
  await put('tasks', { ...one, stepId: 'done', state: 'done' }); await page.waitForTimeout(4000)
  assert.equal(await page.getByText('запустил TIN-3').count(), 0, 'one of two: nothing to say yet')
  walk.kill('SIGUSR2'); await says('WALK_SERVER_RESTARTED')   // the order outlives the server
  await put('tasks', { ...two, stepId: 'done', state: 'done' })
  await page.getByText(/выпущены, запустил/).waitFor(); await row.waitFor({ state: 'detached' }); await page.getByText('TIN-3 после выпуска двух', { exact: true }).waitFor(); await page.waitForTimeout(500); await shot('watch-2-went-on')
  await page.goto(`${BASE}/#/task/TIN-3`); await page.getByText('Рассылка покупателям').first().waitFor(); await page.getByText('Сделано').first().waitFor()   // its agent has worked
  await shot('watch-3-third')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); console.error(said.slice(-1500)); process.exitCode = 1 }
finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)); rmSync(tmp, { recursive: true, force: true }) }
