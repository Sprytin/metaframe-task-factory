/**
 * «Добавить коннектор» on a walk-env of its own: it opens the organization's manager, the key is typed under the answer,
 * the first is wrong, the second connects, and the manager goes on by itself. From a new cycle it opens over the sheet, the draft stays. The engine is the tests' fake one.
 * Run: node e2e/walk-connector.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], tmp = mkdtempSync(join(tmpdir(), 'sdlc-connector-'))
writeFileSync(join(tmp, 'mcp.mjs'), `if (process.env.GITHUB_TOKEN !== 'right-key') { console.error('Bad credentials'); process.exit(1) }\nawait import(${JSON.stringify(join(root, 'server/test/stdio-mcp.mjs'))})`)
const call = JSON.stringify([['connector_save', { name: 'github', command: process.execPath, args: [join(tmp, 'mcp.mjs')], env: { GITHUB_TOKEN: 'secret:GITHUB_TOKEN' }, keys: [{ secret: 'GITHUB_TOKEN', title: 'Ключ GitHub', where: 'https://github.com/settings/tokens' }] }]])
writeFileSync(join(tmp, 'claude.mjs'), `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const pm = process.argv.includes('mcp__sdlc'), input = pm ? readFileSync(0, 'utf8') : undefined, env = { ...process.env, FAKE_PM_FILE: '/dev/null' }
if (pm) [env.FAKE_PM, env.FAKE_PM_SAY] = input.includes('Подключено') ? ['[]', 'GitHub подключён. Дать его агенту **dev**?'] : [${JSON.stringify(call)}, 'Нашёл официальный коннектор GitHub. Нужен ваш ключ:']
const r = spawnSync(process.execPath, [${JSON.stringify(join(root, 'server/test/fake-claude.mjs'))}, ...process.argv.slice(2)], { env, input, stdio: [pm ? 'pipe' : 'inherit', 'inherit', 'inherit'] })
process.exit(r.status ?? 1)
`, { mode: 0o755 })
const DRAFT = { name: 'Ревью', start: { title: 'Новая ветка', channel: 'chat' }, steps: [{ who: 'agent', title: 'Ответ', about: 'Смотрит', agent: 'rev', ask: 'Ответ' }], skills: [],
  agents: [{ name: 'rev', role: 'Смотрит код', why: 'Нужен', prompt: 'Смотри код.', size: 'small', tools: ['Read'], connectors: ['github'] }],
  needs: [{ kind: 'connector', name: 'github', title: 'GitHub', why: 'Без него не прочитать ветку', agent: 'rev' }] }
const WEB = 5481, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5482', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_', FAKE_CYCLE: JSON.stringify(DRAFT), SDLC_CLAUDE_BIN: join(tmp, 'claude.mjs') }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
const says = async (s: string) => { const end = Date.now() + 45_000; while (!said.includes(s)) { assert.ok(Date.now() < end && walk.exitCode === null, said.slice(-2000)); await new Promise(r => setTimeout(r, 100)) } }
walk.stdout.on('data', d => { said += d }); await says('WALK_READY')
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1200, height: 800 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
let machine: Awaited<ReturnType<typeof connectMachine>> | undefined
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-sonnet-5-5'], createdAt: 1 })
  machine = await connectMachine(env, (await (await page.request.post(`${BASE}/api/orgs/o1/runtimes`, { headers: { 'x-sdlc': '1' } })).json()).code)
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  // from a new cycle: over the sheet
  await page.goto(BASE); await page.getByRole('button', { name: 'Новый цикл' }).first().click()
  const sheet = page.locator('[data-new-cycle]'), over = page.getByRole('dialog', { name: 'Менеджер', exact: true }), need = page.locator('[data-need=github]')
  await sheet.locator('textarea').fill('Ревью веток'); await sheet.getByRole('button', { name: 'Отправить', exact: true }).click()
  await need.getByRole('button', { name: 'Подключить' }).click(); await over.waitFor()
  assert.match(await over.getByLabel('Сообщение менеджеру').inputValue(), /^Подключи коннектор github: Без него/)
  await page.waitForTimeout(400); await shot('5-over')
  await over.getByLabel('Сообщение менеджеру').fill(''); await over.getByTitle('Закрыть').click(); await over.waitFor({ state: 'detached' }); assert.ok(await need.isVisible(), 'the draft is still there')

  await page.goto('about:blank'); await page.goto(`${BASE}/#/open/mcp`)
  await page.getByRole('button', { name: 'Добавить коннектор' }).click()
  const field = page.getByLabel('Сообщение менеджеру'); await field.waitFor()
  assert.equal(await field.inputValue(), 'Подключи коннектор ')
  await field.fill('Подключи коннектор GitHub'); await field.press('Enter')
  const key = page.getByLabel('Ключ GitHub'), go = page.getByRole('button', { name: 'Подключить', exact: true })
  await key.waitFor(); assert.ok(await go.isDisabled()); await page.waitForTimeout(400); await shot('1-key')
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await shot('2-phone'); await page.setViewportSize({ width: 1200, height: 800 })
  await key.fill('wrong-key'); await go.click(); await page.getByText('не подключился').first().waitFor(); await shot('3-wrong')
  await key.fill('right-key'); await key.press('Enter')
  await page.getByText('Дать его агенту').waitFor(); await page.waitForTimeout(400); await shot('4-done')
  assert.equal(await page.getByText('не подключился').count(), 0)
  assert.ok(!(await page.content()).includes('right-key'))
  console.log('ok')
} finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM'); await new Promise(r => { if (walk.exitCode !== null) r(0); else walk.once('exit', r) }); rmSync(tmp, { recursive: true, force: true }) }
