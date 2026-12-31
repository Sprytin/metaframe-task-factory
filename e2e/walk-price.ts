/**
 * The price on the card, in the audit and in Claude Code's own total, on a walk-env of its own with the REAL engine (a few
 * cents of Sonnet on the login the shell has): the agent is stopped twice in the middle of work and started again.
 * Run: node e2e/walk-price.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { costStates, transcript } from '../server/cost-state.ts'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5395, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5396', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const sum = (l: number[]) => l.reduce((m, x) => m + x, 0)
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-sonnet-5-5', subscriptionId: 's1', role: '', thinking: 'low', skills: [], mcp: [], tools: ['Bash'], systemPrompt: 'Ты dev. Делай ровно то, что просят.', lifetime: 'task', permissions: 'bypass', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Шесть пауз', description: 'Шесть раз по очереди, каждый раз отдельным вызовом Bash и не в фоне: `sleep 8`. После каждого напиши одно предложение о море. Потом ответь «Готово».', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
  await page.goto(`${BASE}/#/cycle/f1`); await page.getByRole('button', { name: 'Доска' }).click()

  const state = async () => { const b = await (await page.request.get(`${BASE}/api/snapshot`)).json(); return { task: b.tables.tasks.find((t: any) => t.id === 't1'), runs: b.tables.runs.filter((r: any) => r.taskId === 't1').sort((a: any, z: any) => a.startedAt - z.startedAt) } }
  const until = async (ok: (s: any) => boolean, ms = 120_000) => { const end = Date.now() + ms; for (;;) { const s = await state(); if (ok(s)) return s; if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(s.task)}`); await new Promise(r => setTimeout(r, 300)) } }
  const turns = (s: any) => s.runs.flatMap((r: any) => r.turns), cost = (s: any) => sum(turns(s).map((t: any) => t.usd))
  const total = (s: any) => costStates(transcript(process.env.CLAUDE_CONFIG_DIR, s.runs[0].sessionId)).at(-1)!.usd
  const agree = (s: any, what: string) => {
    const runs = sum(s.runs.map((r: any) => r.usd))
    console.log(`${what}: task $${s.task.costUsd}, runs $${runs.toFixed(4)}, turns $${cost(s).toFixed(4)}${s.runs[0].sessionId && s.task.state !== 'running' ? `, Claude Code $${total(s).toFixed(4)}` : ''}, segments ${s.runs.map((r: any) => r.entries.map((_: any, i: number) => sum(r.turns.filter((t: any) => t.entry === i).map((t: any) => t.usd)).toFixed(4)).join(' + ')).join(' | ')}`)
    assert.ok(Math.abs(s.task.costUsd - runs) < 2e-4 && Math.abs(runs - cost(s)) < 2e-4, what)
    if (s.task.state !== 'running') assert.ok(Math.abs(s.task.costUsd - total(s)) < 2e-4, `${what}: not what Claude Code counted`)
  }
  const replies = (s: any) => turns(s).filter((t: any) => t.output.length).length
  const card = page.locator('.task-row', { hasText: 'Шесть пауз' })

  let n = 0
  for (const round of [1, 2]) {
    const s = await until(x => x.task.state === 'running' && replies(x) >= n + 2)
    agree(s, `working ${round}`); n = replies(s)
    await card.getByTestId('spent').getByText(s.task.costUsd.toFixed(2)).waitFor()
    if (round === 1) {
      await shot('board'); await card.getByText('Шесть пауз').click()
      const sheet = page.locator('aside', { has: page.getByTitle('Удалить задачу') }); await sheet.waitFor(); await shot('task'); await page.keyboard.press('Escape')
    }
    await post('/api/tasks/t1/stop', {})
    agree(await until(x => x.task.state === 'stopped' && x.runs.every((r: any) => r.status === 'stopped')), `stopped ${round}`)
    await post('/api/tasks/t1/start', {})
  }
  const last = await until(x => replies(x) > n + 1 && x.task.state === 'running'); agree(last, 'before the end')
  const end = await until(x => x.task.stepId === 'done' && !x.task.agentRun); agree(end, 'done')
  await page.locator('[data-key="end:done"][title]').click()   // «Табло» folds what is done
  await card.getByTestId('spent').getByText(end.task.costUsd.toFixed(2)).waitFor(); await card.getByText('Шесть пауз').click()
  await page.getByText('В работе', { exact: false }).last().waitFor(); await shot('task-done')
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
