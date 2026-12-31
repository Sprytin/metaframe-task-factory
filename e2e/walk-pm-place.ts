/**
 * Where the manager works on a walk-env of its own: with one runtime a quiet line over the field says it, with several
 * a list after the model chooses. It answers on this computer and, once chosen, on the connected one. The engine is the tests' fake one.
 * Run: node e2e/walk-pm-place.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], tmp = mkdtempSync(join(tmpdir(), 'sdlc-pm-place-')), seen = join(tmp, 'pm.jsonl')
writeFileSync(join(tmp, 'claude.mjs'), `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
const r = spawnSync(process.execPath, [${JSON.stringify(join(root, 'server/test/fake-claude.mjs'))}, ...process.argv.slice(2)], { env: { ...process.env, FAKE_PM_FILE: ${JSON.stringify(seen)}, FAKE_PM: '[]', FAKE_PM_SAY: 'Готово.' }, stdio: 'inherit' })
process.exit(r.status ?? 1)
`, { mode: 0o755 })
const WEB = 5491, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5492', SDLC_MAX_RUNS: '4', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_', SDLC_CLAUDE_BIN: join(tmp, 'claude.mjs') }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
const says = async (s: string) => { const end = Date.now() + 45_000; while (!said.includes(s)) { assert.ok(Date.now() < end && walk.exitCode === null, said.slice(-2000)); await new Promise(r => setTimeout(r, 100)) } }
walk.stdout.on('data', d => { said += d }); await says('WALK_READY')
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1680, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, data?: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const calls = () => readFileSync(seen, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { cwd: string })
let machine: Awaited<ReturnType<typeof connectMachine>> | undefined, bare: typeof machine
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-sonnet-5-5'], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [{ id: 'in', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'trigger', title: 'Входящие', channel: 'chat' } }, { id: 'done', type: 'stage', position: { x: 300, y: 0 }, data: { kind: 'end', title: 'Завершено' } }], edges: [{ id: 'e1', source: 'in', target: 'done' }] })
  const dock = page.getByRole('complementary', { name: 'Менеджер проекта' }), field = page.getByLabel('Сообщение менеджеру'), place = dock.getByLabel('Рантайм менеджера')
  const say = async (n: number) => { await field.fill('Как дела?'); await field.press('Enter'); await page.waitForFunction(k => document.querySelector('[aria-label="Переписка"]')!.textContent!.split('Готово.').length === k + 1, n); await page.getByTitle('Новый разговор').waitFor() }
  await page.goto(`${BASE}/#/board/f1`); await dock.waitFor()

  // one runtime: nothing to choose
  await place.getByText('Работает на «Этот компьютер»').waitFor(); assert.equal(await place.getByRole('button').count(), 0)
  await say(1); await shot('1-one'); assert.equal(calls().length, 1)

  // two: the line is gone, the list stands after the model
  machine = await connectMachine(env, (await post('/api/orgs/o1/runtimes') as { code: string }).code)
  const pick = place.getByRole('button').first(); await pick.waitFor(); assert.equal(await dock.getByText('Работает на').count(), 0)
  await page.waitForTimeout(500); await shot('2-several')
  const model = (await dock.getByRole('button', { name: /Sonnet/ }).first().boundingBox())!, its = (await pick.boundingBox())!; assert.ok(its.x >= model.x + model.width - 1 && Math.abs(its.y - model.y) < 6, 'after the model, in its row')
  await pick.click(); await page.waitForTimeout(400); await shot('3-list')
  const other = page.getByRole('option').filter({ hasNotText: 'Этот компьютер' }).first(), name = (await other.innerText()).split('\n')[0]; await other.click()
  await place.getByText(name).waitFor(); await say(2); await shot('4-chosen'); assert.equal(calls().length, 2); assert.notEqual(calls()[1].cwd.split('/work/')[0], calls()[0].cwd.split('/work/')[0], 'it moved')
  console.log(calls().map(c => c.cwd))
  // a computer with Codex alone and no sign-in: the list says what it needs, not that Claude Code is missing
  bare = await connectMachine(env, (await post('/api/orgs/o1/runtimes') as { code: string }).code, true)
  await pick.click(); const codex = page.getByRole('option').filter({ hasText: 'Codex' }); await codex.waitFor(); assert.match(await codex.innerText(), /нет входа в Codex/); await page.waitForTimeout(400); await shot('5-codex'); await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1366, height: 768 }); await page.waitForTimeout(400); await shot('6-laptop')
  const row = await dock.evaluate(e => e.scrollWidth <= e.clientWidth); assert.ok(row, 'the row fits a narrow column')
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator('.pm-bar').click(); await field.waitFor(); await page.waitForTimeout(500); await shot('7-phone')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); console.error(said.slice(-1500)); process.exitCode = 1 }
finally { await browser.close(); await machine?.stop(); await bare?.stop(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)); rmSync(tmp, { recursive: true, force: true }) }
