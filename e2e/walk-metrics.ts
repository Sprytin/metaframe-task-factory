/**
 * A project's metrics and an agent's, on a walk-env of its own, no model is called: the numbers, the tasks behind a pressed one,
 * a task opened from there, and the same counts in the agent's «Статистика».
 * Run: node e2e/walk-metrics.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5393, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
let data = ''
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) { data = /data=(\S+)/.exec(s)?.[1] ?? ''; ok() } }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const flow = (id: string, name: string, skill?: string) => ({ id, projectId: 'p1', name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('flows', flow('f1', 'Разработка', 'implement')); await put('flows', flow('f2', 'Без кода'))
  const now = Date.now(), log = (...texts: string[]) => texts.map((text, i) => ({ at: now - 3_600_000 + i, text }))
  const start = 'dev начал работу на шаге «В работе»', end = 'Задача ушла на шаг «Завершено»', ask = 'dev ждёт ответа в обсуждении'
  const task = (key: number, title: string, costUsd: number, lines: string[], more = {}) => put('tasks', { id: `t${key}`, projectId: 'p1', flowId: 'f1', key, title, stepId: 'done', state: 'queued', priority: 'normal', costUsd, log: log(...lines), createdAt: 1, updatedAt: now, ...more })
  await task(1, 'Поправить Tab', 1, [start, end]); await task(2, 'Письмо приходит дважды', 3, [start, ask, start, end])
  await task(3, 'Кнопка уезжает под клавиатуру', 5, [start, end, 'переносит на «В работе»', start, end]); await task(4, 'Починить Tab', 2, [start, end], { fixes: 't1' })

  // a run is the server's to write: past it, before the page reads them
  const db = new DatabaseSync(join(data, 'sdlc.db'))
  for (const key of [1, 2, 3]) db.prepare('INSERT INTO docs (tbl, id, org_id, data, updated_at, seq) VALUES (?, ?, ?, ?, ?, (SELECT max(seq) + 1 FROM docs))').run('runs', `r${key}`, 'o1', JSON.stringify({ id: `r${key}`, orgId: 'o1', taskId: `t${key}`, flowId: 'f1', stepId: 'work', agent: 'dev', step: 'В работе', status: 'ok',
    config: { model: 'claude-haiku-5-5', thinking: 'low', permissions: 'auto', environment: 'local', lifetime: 'task', systemPrompt: '', tools: [], mcp: [], skills: [], off: [] }, entries: [], turns: [], startedAt: now - 3_700_000, endedAt: now - 3_600_000, usd: 1 }), now)
  db.close()
  await page.goto(BASE); await page.getByText('Tiny').first().click(); await page.getByText('Метрики · 14 дней').waitFor()
  const tile = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) })
  for (const [name, value] of [['Готово', '4'], ['Без возвратов', '75%'], ['С вопросом к человеку', '25%'], ['Цена готовой задачи', '$2.50'], ['Сломалось после выпуска', '25%']]) assert.match(await tile(name).innerText(), new RegExp(`\\n${value.replace('$', '\\$')}(\\n|$)`), name)
  await shot('home')
  await tile('Сломалось').click(); await page.getByText('чинит TIN-4').waitFor()
  await tile('Без возвратов').click(); await page.getByText('возвратов: 1').waitFor(); await shot('home-open')
  await page.setViewportSize({ width: 390, height: 900 }); await page.waitForTimeout(700); await shot('home-phone'); await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: /Кнопка уезжает/ }).click(); await page.getByTitle('Удалить задачу').waitFor(); await shot('task')
  // the agent's own: the runs say which tasks are its; the same counts
  await page.goto(BASE); await page.getByRole('button', { name: 'Агенты', exact: true }).click(); await page.getByRole('main').getByText('dev', { exact: true }).first().click(); await page.getByRole('button', { name: 'Статистика' }).click()
  const kpi = (name: string) => page.getByText(name, { exact: true }).locator('..').innerText()
  await shot('agent'); assert.match(await kpi('С вопросом к человеку'), /\n33%/); assert.match(await kpi('Сломалось после выпуска'), /\n33%/)
  await shot('agent')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
