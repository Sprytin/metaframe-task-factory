/**
 * A clean system as the other machine: no Git, no Node, no engines. One command, then only the
 * buttons of the window, with the real downloads, up to the page of the real sign-in; nobody signs in.
 * Run: node e2e/walk-runtime-clean.ts <folder for screenshots> [user]   (`user`: not root there, so Git is a command for a person)
 */
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], user = process.argv[3] === 'user', BOX = `sdlc-walk-clean-${process.pid}`, WEB = 5393, API = 5394, BASE = `http://127.0.0.1:${WEB}`
const box = (as: string, cmd: string) => execFileSync('docker', ['exec', '-u', as, BOX, 'sh', '-c', cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const walk = spawn('node', ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(API) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let said = ''; walk.stdout.on('data', d => { said += d; if (said.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(said))) })
// curl is what the command itself is run with
execFileSync('docker', ['run', '-d', '--rm', '--name', BOX, '--hostname', BOX, '--network', 'host', 'debian:bookworm-slim', 'sh', '-c', 'apt-get update -qq && apt-get install -y -qq --no-install-recommends curl ca-certificates >/dev/null 2>&1; useradd -m ann; touch /ready; exec sleep infinity'], { stdio: 'ignore' })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 860 }, colorScheme: 'dark' }); page.setDefaultTimeout(15_000); page.on('pageerror', e => console.error('page:', e.message))
const post = async (path: string, body: unknown) => { const r = await page.request.post(BASE + path, { data: body, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const shot = async (name: string) => { await page.waitForTimeout(350); if (shots) await page.screenshot({ path: join(shots, `${user ? 'user' : 'root'}-${name}.png`) }) }
const tool = (x: string) => page.locator(`[data-tool="${x}"]`), me = user ? 'ann' : 'root'
try {
  for (let i = 0; ; i++) try { box('root', 'test -e /ready'); break } catch (e) { if (i > 90) throw e; await page.waitForTimeout(1000) }
  assert.throws(() => box(me, 'git --version || node --version || claude --version || codex --version'))
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Org', createdAt: 1 } }] })
  for (const [id, name, engine] of [['a1', 'dev', 'claude-code'], ['a2', 'checker', 'codex']]) await post('/api/ops', { client: 'e2e', ops: [{ table: 'agents', op: 'put', id, doc: { id, orgId: 'o1', name, engine, model: engine === 'codex' ? 'gpt-5.5' : 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', createdAt: 1 } }] })
  await page.goto(BASE); await page.evaluate(() => localStorage.setItem('view', 'runtimes')); await page.reload()
  await page.getByRole('button', { name: 'Подключить', exact: true }).click(); await page.getByRole('radio', { name: 'Контейнер здесь' }).click()
  await page.locator('[data-command]').filter({ hasText: 'curl' }).waitFor()
  // the one command; the container is made already, so only the machine's own part of it
  const command = (await page.locator('[data-command]').innerText()).replace('/box |', ' |'), began = Date.now()
  const ran = new Promise<string>(ok => { const c = spawn('docker', ['exec', '-u', me, BOX, 'sh', '-c', `cd; ${command}`]); let out = ''; c.stdout.on('data', d => { out += d }); c.stderr.on('data', d => { out += d }); c.on('close', code => ok(`${out}exit ${code}`)) })
  await page.getByText('Ставим Node').waitFor({ timeout: 20_000 }).then(() => shot('1-node'), () => console.log('Node came faster than the window looked'))
  console.log(await ran)
  await tool('git').waitFor({ timeout: 60_000 }); console.log(`connected in ${Math.round((Date.now() - began) / 1000)} s`); await shot('2-lacks')
  if (user) {
    const cmd = await tool('git').locator('[data-command]').innerText(); console.log('for a person:', cmd)
    assert.match(cmd, /^docker exec -u root \S+ sh -c 'apt-get update && apt-get install -y git'$/)
    execFileSync('sh', ['-c', cmd], { stdio: 'ignore' })
  }
  // No agents are assigned yet. Only Git is needed, other engines are installed individually.
  if (!user) await page.getByRole('button', { name: 'Установить недостающее' }).click()
  for (const e of ['claude-code', 'codex', 'antigravity']) await tool(e).getByRole('button', { name: 'Установить' }).click()
  await page.locator('[data-progress]').first().waitFor(); await shot('3-installing')
  for (const e of ['claude-code', 'codex', 'antigravity']) await tool(e).getByRole('button', { name: 'Войти' }).waitFor({ timeout: 300_000 })
  await tool('git').locator('.text-emerald-300').waitFor({ timeout: 30_000 }); console.log(`installed at ${Math.round((Date.now() - began) / 1000)} s`); await shot('4-sign-in')
  console.log(box(me, 'ls ~/.sdlc-runtime ~/.sdlc-runtime/engines/bin; id -un'))
  await tool('antigravity').getByRole('button', { name: 'Войти' }).click()
  const google = await page.getByRole('link', { name: 'Открыть Google' }).getAttribute('href', { timeout: 45_000 })
  assert.equal(new URL(google!).origin, 'https://accounts.google.com')
  await page.getByRole('dialog', { name: /^Вход на/ }).getByRole('button', { name: 'Закрыть' }).click()
  await tool('claude-code').getByRole('button', { name: 'Войти' }).click(); const url = await page.getByRole('link', { name: 'Открыть Claude' }).getAttribute('href', { timeout: 45_000 })
  console.log('Claude:', new URL(url!).origin + new URL(url!).pathname); await shot('5-claude')
  await page.getByRole('dialog', { name: /^Вход на/ }).getByRole('button', { name: 'Закрыть' }).click()
  await tool('codex').getByRole('button', { name: 'Войти' }).click(); const gpt = await page.getByRole('link', { name: 'Открыть ChatGPT' }).getAttribute('href', { timeout: 45_000 })
  console.log('ChatGPT:', gpt); await shot('6-chatgpt'); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Позже' }).click()
  await page.locator('[data-runtime="Контейнер"]').click(); await page.locator('[data-card]').waitFor(); await page.getByText('Аудит', { exact: true }).waitFor(); await shot('7-card')
  assert.equal(await tool('codex').getByRole('button', { name: 'Обновить' }).count(), 0, 'just installed the latest version')
  await tool('codex').locator('[data-progress]').waitFor({ state: 'detached', timeout: 120_000 }); assert.equal(await tool('codex').getByRole('alert').count(), 0)
  await page.setViewportSize({ width: 390, height: 844 }); await shot('9-phone')
  console.log('WALK_OK')
} catch (e) { await shot('error'); try { console.log(box(me, 'tail -30 ~/.sdlc-runtime/log')) } catch { /* it did not get so far */ } throw e } finally {
  await browser.close(); execFileSync('docker', ['rm', '-f', BOX], { stdio: 'ignore' })
  const gone = new Promise(r => walk.once('exit', r)); walk.kill('SIGTERM'); await gone
}
