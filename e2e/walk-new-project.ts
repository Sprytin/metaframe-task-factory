/**
 * The manager makes a project, on a walk-env with the fake engine: the chat shows the deed with a link, the
 * project stands in the list by itself, the link opens its cycle. «Новый проект» in the list makes one with the same cycle; the service cycle is added from its template.
 * The organization's manager, «Менеджер» in the sidebar, does the same and deletes a project after «Подтвердить».
 * Run: node e2e/walk-new-project.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], WEB = 5393, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_PM: JSON.stringify([['project_create', { name: 'Блог' }], ['project_delete', { project: 'Руками' }]]), FAKE_PM_SAY: 'Готово: проект «Блог» создан.', FAKE_PM_FILE: '/dev/null' }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); page.setDefaultTimeout(10_000)
const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const tables = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables as Record<string, Array<Record<string, any>>>
const cycles = async (name: string) => { const t = await tables(), p = t.projects.find(x => x.name === name); return t.flows.filter(f => f.projectId === p?.id).map(f => `${f.name}: ${f.nodes.map((n: any) => `${n.data.title} ${n.data.agent ?? ''}`).join(', ')}`).sort() }
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
let machine: Awaited<ReturnType<typeof connectMachine>> | undefined
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', role: '', thinking: 'low', skills: [], mcp: [], systemPrompt: '', createdAt: 1 })
  machine = await connectMachine(env, (await (await page.request.post(`${BASE}/api/orgs/o1/runtimes`, { headers: { 'x-sdlc': '1' } })).json()).code)
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Первый цикл', color: '#0a84ff', updatedAt: 1, nodes: [{ id: 'in', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'trigger', title: 'Входящие', channel: 'chat' } }], edges: [] })
  await page.goto(`${BASE}/#/cycle/f1`)
  const manager = page.getByRole('button', { name: 'Менеджер проекта' }).first()
  if (!await manager.isVisible().catch(() => false)) await page.getByText('Tiny').first().click()
  await manager.click(); await page.locator('textarea').last().fill('создай проект Блог'); await page.keyboard.press('Enter')
  await page.getByText('Создал проект «Блог»', { exact: true }).first().waitFor()
  await page.getByText('Готово: проект «Блог» создан.', { exact: true }).waitFor()
  await page.locator('nav').getByText('Блог', { exact: true }).waitFor(); await shot('chat')
  await page.getByText('Создал проект «Блог»', { exact: true }).first().click()
  await page.locator('main').getByText('Тестирование').first().waitFor(); await shot('opened')
  await page.getByRole('button', { name: 'Новый проект' }).click(); await page.keyboard.type('Руками'); await page.keyboard.press('Enter')
  await page.locator('nav').getByText('Руками', { exact: true }).waitFor(); await page.waitForTimeout(1000)
  assert.equal((await cycles('Блог')).length, 1); assert.deepEqual(await cycles('Руками'), await cycles('Блог'))
  // the service cycle comes only when a person picks its template: schedules off, what it changed is released
  await page.getByRole('button', { name: 'Новый цикл' }).last().click(); await shot('new-cycle'); await page.locator('[data-template="Сервисный цикл"]').click(); await page.getByRole('button', { name: 'Создать цикл' }).click()
  await page.locator('nav').getByText('Сервисный цикл', { exact: true }).waitFor(); await page.waitForTimeout(1000); await shot('service')
  const service = (await tables()).flows.find(f => f.name === 'Сервисный цикл')!, id = (title: string) => service.nodes.find((n: any) => n.data.title === title).id
  assert.ok(service.nodes.filter((n: any) => n.data.kind === 'trigger').every((n: any) => n.data.disabled), 'template schedules start off')
  assert.deepEqual(service.edges.filter((x: any) => x.source === id('Проверка')).map((x: any) => x.target), [id('Выпуск')])
  const names = (await tables()).agents.map(a => a.name); assert.equal(new Set(names).size, names.length, 'no agent twice')
  // the same words to the organization's manager; a project's manager has no project_delete, so only here it asks
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'projects', op: 'delete', id: (await tables()).projects.find(p => p.name === 'Блог')!.id }] })
  await page.locator('nav').getByText('Блог', { exact: true }).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Менеджер', exact: true }).click(); await shot('org-empty')
  await page.locator('textarea').last().fill('Создай проект «Блог», а «Руками» удали'); await page.keyboard.press('Enter')
  await page.locator('nav').getByText('Блог', { exact: true }).waitFor()
  const yes = page.getByRole('button', { name: 'Подтвердить' }); await yes.waitFor(); await shot('org-chat')
  assert.ok((await tables()).projects.some(p => p.name === 'Руками'), 'nothing is deleted before the answer')
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await shot('org-phone'); await page.setViewportSize({ width: 1440, height: 900 })
  await yes.click(); await page.locator('nav').getByText('Руками', { exact: true }).waitFor({ state: 'detached' }); await page.waitForTimeout(500); await shot('org-done')
  assert.deepEqual(errors, []); console.log('ok')
} catch (e) { await shot('failed'); throw e } finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM') }
