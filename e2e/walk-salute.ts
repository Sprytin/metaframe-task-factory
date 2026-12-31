/**
 * «Принять» bursts with emoji, the agents' own among them, a new kind each time. Four tasks accepted one after another.
 * Run: node e2e/walk-salute.ts [folder for screenshots and the video]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const root = new URL('..', import.meta.url).pathname, out = process.argv[2]
const WEB = 5895, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5896', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx0 = await browser.newContext({ locale: 'ru-RU' })
const post = async (path: string, data: unknown) => { const r = await ctx0.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: any) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
try {
  const me = (await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  const agent = (id: string, name: string, icon?: string) => put('agents', { id, orgId: 'o1', name, icon, engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await agent('a1', 'dev-opus', '👁️'); await agent('a2', 'dev-codex', '💩'); await agent('a3', 'checker')
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, data: any) => ({ id, type: 'stage', position: { x, y: 120 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('ship', 200, { kind: 'step', title: 'Выпуск', agent: 'dev-opus' }), node('look', 400, { kind: 'human', title: 'Посмотреть', icon: 'eye' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'ship'], ['ship', 'done'], ['ship', 'look'], ['look', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  for (let k = 1; k <= 4; k++) await put('tasks', { id: 't' + k, projectId: 'p1', flowId: 'f1', key: k, title: 'Задача ' + k, stepId: 'look', state: 'waiting', priority: 'normal', costUsd: 0, createdAt: k, updatedAt: Date.now(), log: [{ at: 1, by: me, text: 'создаёт задачу' }] })
  const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1280, height: 760 }, colorScheme: 'dark', storageState: await ctx0.storageState(), recordVideo: out ? { dir: out, size: { width: 1280, height: 760 } } : undefined })
  const page = await ctx.newPage(); page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
  for (let k = 1; k <= 4; k++) {
    await page.goto(`${BASE}/#/board/f1`); await page.locator('.task-row', { hasText: 'Задача ' + k }).click()
    const yes = page.getByRole('button', { name: 'Принять' }); await yes.waitFor(); await page.waitForTimeout(500); 
    await yes.click(); await page.locator('body > span[aria-hidden]', { hasText: /👁️|💩|🕵️/ }).first().waitFor({ state: 'attached' })
    await page.waitForTimeout(300); if (out) await page.screenshot({ path: join(out, `shot-${k}.png`) })
    await page.waitForTimeout(1700); await page.keyboard.press('Escape')
  }
  await ctx.close(); console.log('pass')
} finally { await browser.close(); walk.kill('SIGTERM') }
