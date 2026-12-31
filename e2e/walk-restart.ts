/**
 * A restart of the server as a person meets it, on a walk-env of its own with the tests' fake engine: a page open,
 * reloaded or opened meanwhile comes back by itself, what is pressed or sent meanwhile happens once, nobody sees a 502.
 * Run: node e2e/walk-restart.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5397), BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: process.env.WALK_API_PORT ?? '5398', WALK_DOWN_MS: '4000', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_PASS_ENV: 'FAKE_', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '20000', FAKE_PM_FILE: '/dev/null', FAKE_PM_SAY: 'Ответ менеджера' }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let out = ''
walk.stdout.on('data', d => { out += d }); walk.setMaxListeners(0)
const said = (w: string, from = 0) => new Promise<void>((ok, no) => { const t = setInterval(() => { if (out.includes(w, from)) { clearInterval(t); ok() } }, 20); walk.once('exit', () => { clearInterval(t); no(new Error(out)) }) })
await said('WALK_READY')
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
ctx.setDefaultTimeout(15_000)
const errors: string[] = []
ctx.on('response', r => { if (r.url().includes('/api/') && r.status() >= 500) errors.push(`${r.status()} ${new URL(r.url()).pathname}`) })
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const tables = async () => (await (await ctx.request.get(`${BASE}/api/snapshot`)).json()).tables
const until = async (why: string, f: () => Promise<boolean>) => { const end = Date.now() + 15_000; while (!await f()) { assert.ok(Date.now() < end, why); await new Promise(r => setTimeout(r, 100)) } }
const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}.png`) }) }
/** Does `f` while the server is down, then waits until it is back. */
const down = async (f: () => Promise<unknown>) => { const from = out.length; process.kill(walk.pid!, 'SIGUSR2'); await said('WALK_SERVER_DOWN', from); await f(); assert.ok(!out.includes('WALK_SERVER_RESTARTED', from), 'it was still down'); await said('WALK_SERVER_RESTARTED', from) }
const card = (p: Page, title: string) => p.locator('.task-row', { hasText: title })
const shown = async (p: Page, title: string) => { const c = p.locator('[data-key="end:in"]'); await c.waitFor({ timeout: 15_000 }); if (await c.getAttribute('title')) await c.press('Enter'); await card(p, title).waitFor() }   // «Табло» folds quiet tasks
let bad = 0
const it = async (name: string, f: (p: Page) => Promise<void>, url = '/#/board/f1') => {
  const p = await ctx.newPage(); errors.length = 0
  try { await p.goto(BASE + url); await p.waitForTimeout(1200); await p.locator('[data-key="end:in"][title]').press('Enter').catch(() => {}); await f(p); assert.deepEqual(errors, []); console.log(`ok    ${name}`) }
  catch (e) { bad++; await shot(p, `failed-${bad}`); console.log(`FAIL  ${name}: ${(e as Error).message.split('\n').slice(0, 6).join(' ')} ${errors.join(', ')}`) }
  finally { await p.close() }
}

let machine: Awaited<ReturnType<typeof connectMachine>> | undefined
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'KEY', value: 'not-a-key', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude API', provider: 'anthropic', kind: 'api', secretName: 'KEY', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', permissions: 'auto', createdAt: 1 })
  machine = await connectMachine(env, (await (await ctx.request.post(`${BASE}/api/orgs/o1/runtimes`, { headers: { 'x-sdlc': '1' } })).json()).code)
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  const task = (id: string, key: number, title: string) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId: 'in', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
  await task('t1', 1, 'Поправить Tab'); await task('t2', 2, 'Запустить')

  await it('a page that stays open', async p => { await down(async () => {}); await p.getByText('Нет связи с сервером').waitFor({ state: 'detached' }); await shown(p, 'Поправить Tab') })
  await it('a page reloaded meanwhile', async p => {
    await down(async () => { await p.reload(); await p.waitForTimeout(700); await shot(p, 'reloaded-meanwhile') })
    await shown(p, 'Поправить Tab')
  })
  await it('a page opened meanwhile', async p => { await p.goto('about:blank'); await down(() => p.goto(`${BASE}/#/board/f1`)); await shown(p, 'Поправить Tab') })
  await it('a message to a task is there once', async p => {
    await card(p, 'Поправить Tab').click()
    const box = p.getByPlaceholder('Новое сообщение, @имя адресует')
    await down(async () => { await box.fill('Во время перезапуска'); await box.press('Enter') })
    const times = async () => ((await tables()).tasks.find((t: { id: string }) => t.id === 't1').comments ?? []).filter((c: { text: string }) => c.text === 'Во время перезапуска').length
    await until('not on the server', async () => await times() > 0); await p.waitForTimeout(1500)
    assert.equal(await times(), 1); assert.equal(await p.locator('aside li[data-msg]', { hasText: 'Во время перезапуска' }).count(), 1)
  })
  await it('«Запустить» starts one run', async p => {
    const c = card(p, 'Запустить'); await c.hover()
    assert.equal(await c.locator('[data-run=start]').getAttribute('aria-label'), 'Запустить')
    await down(() => c.locator('[data-run=start]').click())
    await until('no run', async () => (await tables()).runs.length > 0); await p.waitForTimeout(1500)
    assert.equal((await tables()).runs.length, 1)
  })
  await it('«Стоп» stops, the restart does not start it again', async p => {
    const c = card(p, 'Запустить'); await c.hover()
    await down(() => c.locator('[data-run=stop]').click())
    const t = async () => (await tables()).tasks.find((x: { id: string }) => x.id === 't2').state
    await until('not stopped', async () => await t() === 'stopped'); await p.waitForTimeout(1500); assert.equal(await t(), 'stopped')
  })
  await it('a message to the manager is asked once', async p => {
    await p.getByRole('button', { name: 'Менеджер проекта' }).first().click()
    const box = p.getByLabel('Сообщение менеджеру'); await box.waitFor()
    await down(async () => { await box.fill('Что нового?'); await box.press('Enter') })
    await p.getByText('Ответ менеджера').waitFor()
    assert.equal((await tables()).projects[0].pm.filter((m: { text: string }) => m.text === 'Что нового?').length, 1)
  }, '/#/open/project')
  // longer than the proxy waits: the loading screen without words, then the page says so, and still comes back by itself
  await it('a long outage', async p => {
    await p.clock.install(); await p.route('**/api/**', r => r.fulfill({ status: 502 }))
    const asked = p.waitForResponse(r => r.status() === 502); await p.reload(); await asked; await p.clock.runFor(5000)
    await p.locator('#boot').waitFor(); assert.equal((await p.locator('#root').innerText()).trim(), ''); await shot(p, 'waiting')
    assert.equal(await p.getByRole('button', { name: 'Повторить' }).count(), 0)
    await p.clock.runFor(40_000); await p.getByRole('button', { name: 'Повторить' }).waitFor(); await p.getByText('Сервер не отвечает').waitFor(); await p.locator('#boot').waitFor({ state: 'hidden' }); await shot(p, 'no-answer')
    assert.ok(!/502/.test(await p.locator('body').innerText()))
    errors.length = 0; await p.unrouteAll(); await p.clock.runFor(3000); await shown(p, 'Поправить Tab'); errors.length = 0
  })
} catch (e) { bad++; console.error(e) }
finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
process.exitCode = bad ? 1 : 0
