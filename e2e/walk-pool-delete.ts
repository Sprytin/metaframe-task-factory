/**
 * A pool deleted while tasks wait on it, with the fake engine: the window says beforehand where its agents go and who stays
 * with nothing; the tasks start by themselves; who is left shows no account as chosen, and «Выбрать» of its task opens that very agent.
 * Run: node e2e/walk-pool-delete.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 6213, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '6214', SDLC_VOICE: 'off', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CODEX_BIN: 'false', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '600000' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(10_000)
type Row = Record<string, any>
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }), out = await r.json(); assert.ok(r.ok() && !out.failed?.length, `${path} ${JSON.stringify(out)}`) }
const put = (table: string, doc: { id: string } & Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const rows = async (table: string) => (await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables[table] as Row[]
const until = async (what: string, ok: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await ok().catch(() => false)) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 100)) } }
const working = async () => (await rows('tasks')).filter(t => t.agentRun?.status === 'running').map(t => t.id).sort().join(' ')
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
try {
  await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'KEY', value: 'sk-test', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'api', secretName: 'KEY', models: ['claude-haiku-5-5'], slots: 9, createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 1, createdAt: 1 })
  // the first of the list is on the subscription itself: its page is what the general list opens with
  for (const [id, name, subscriptionId, engine, model] of [['a1', 'reader', 's1', 'claude-code', 'claude-haiku-5-5'], ['a2', 'dev', 'pool1', 'claude-code', 'claude-haiku-5-5'], ['a3', 'codex-dev', 'pool1', 'codex', 'gpt-5.5']])
    await put('agents', { id, orgId: 'o1', name, subscriptionId, engine, model, role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: Number(id[1]), order: Number(id[1]) })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, data: Row) => ({ id, type: 'stage', position: { x, y: 120 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('check', 450, { kind: 'step', title: 'Проверка', agent: 'codex-dev' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [['work', 'check'], ['check', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const add = (id: string, key: number, title: string, stepId = 'work') => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: Date.now(), log: [] })
  await add('w1', 1, 'Схема цикла'); await until('w1', async () => await working() === 'w1')
  await add('w2', 2, 'Правая колонка'); await add('w3', 3, 'Поиск по задачам'); await add('c1', 4, 'Проверить экспорт', 'check')
  const board = async () => { await page.goto(`${BASE}/#/board/f1`); await page.locator('[data-task="w3"]').waitFor() }
  await board(); await shot('1-queue')

  await page.goto(`${BASE}/#/open/subs`)
  await page.getByText('Основной').first().click(); await page.getByRole('button', { name: 'Удалить', exact: true }).click()
  await page.getByText('Без подписки останется агент: codex-dev. Ему нужно будет выбрать другую. Агенты перейдут на подписку «Claude». Аккаунты останутся, удалится только пул.').waitFor(); await shot('2-confirm')
  await page.getByRole('button', { name: 'Удалить', exact: true }).click()
  await until('the waiting tasks went on by themselves', async () => await working() === 'w1 w2 w3')
  await board(); await page.getByText('Не выбрана подписка').waitFor(); await shot('3-after')

  await page.getByRole('button', { name: 'Выбрать' }).click()
  await page.getByText('Не выбран', { exact: true }).waitFor(); await shot('4-choose')
  assert.equal(await page.locator('.page-read').getByText('codex-dev').count(), 1, 'the page of the agent that waits')
  console.log('walk-pool-delete: ok')
} finally { await browser.close(); walk.kill() }
