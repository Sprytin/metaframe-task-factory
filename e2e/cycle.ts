/**
 * One real task through the whole template cycle «Разработка» (Разбор → … → Выпуск → Завершено) on a fresh onboarding,
 * with the template's own agents and skills, all on one cheap model, and the bill: turns, summed input tokens (the
 * cached part included) and $, per run and in total. It measures the harness, so run it on two checkouts to compare
 * them on the same task (task sdlc-one-session-skills-template-20261211).
 *
 * Run: node e2e/cycle.ts   (E2E_MODEL, default haiku; E2E_KEEP=1 keeps the temp dir; CYCLE_OUT=<file> writes the JSON)
 * A question an agent asks the person is answered «решай сам», so the cycle never waits on a human.
 */
import './ru.ts'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { reapAfterMe } from './reap.ts'
import assert from 'node:assert/strict'
import '../server/lang.ts'
import { isPerson } from '../src/people.ts'
import { chromium } from 'playwright'
import { boardCode } from './board-code.ts'

const root = new URL('..', import.meta.url).pathname
const API = Number(process.env.E2E_API_PORT ?? 5292), WEB = Number(process.env.E2E_WEB_PORT ?? 5291)
const BASE = `http://localhost:${WEB}`
const MODEL = process.env.E2E_MODEL ?? 'claude-haiku-5-5'
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-cycle-'))
const data = join(tmp, 'data'), repo = join(tmp, 'repo')
const procs: ChildProcess[] = []
reapAfterMe(data)
const t0 = Date.now()
const say = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`)

/** The same task for every checkout: a small bug with a test to add, in a repo with a test command. */
const TITLE = 'add складывает неправильно'
const DESCRIPTION = 'В add.js функция add(a, b) возвращает a - b, а по README.md должна возвращать сумму. Исправь и добавь тест ' +
  'в add.test.js (node --test). Готово, когда `node --test` зелёный и ветка слита в main. Других изменений не нужно.'

function git(...args: string[]) { return execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd: repo, encoding: 'utf8' }) }
function makeRepo() {
  execFileSync('mkdir', ['-p', repo])
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'add.js'), 'export function add(a, b) {\n  return a - b\n}\n')
  writeFileSync(join(repo, 'package.json'), '{ "name": "tiny", "type": "module", "scripts": { "test": "node --test" } }\n')
  writeFileSync(join(repo, 'README.md'), '# tiny\n\n`add(a, b)` returns the sum of a and b. Tests: `npm test`.\n')
  git('add', '-A'); git('commit', '-qm', 'init')
}

async function up(url: string, ms = 30_000) {
  const end = Date.now() + ms
  while (Date.now() < end) { try { if ((await fetch(url)).ok) return } catch { /* not yet */ } await new Promise(r => setTimeout(r, 300)) }
  throw new Error(`${url} did not come up`)
}

async function main() {
  makeRepo()
  const server = spawn(process.execPath, ['server/main.ts'], { cwd: root, env: { ...process.env, SDLC_SIGN_IN: '1', SDLC_PORT: String(API), SDLC_DATA: data, SDLC_STATIC: '', SDLC_AUTO_PROBE: 'off', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  server.stderr!.on('data', d => process.stdout.write(`  server! ${d}`))
  procs.push(server)
  await up(`http://127.0.0.1:${API}/api/health`)
  const vite = spawn(join(root, 'node_modules/.bin/vite'), ['--port', String(WEB), '--strictPort'], { cwd: root, env: { ...process.env, SDLC_PORT: String(API) }, stdio: 'ignore', detached: true })
  procs.push(vite)
  await up(BASE)

  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? headlessShell() })
  const page = await (await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 } })).newPage()
  const api = async <T>(path: string, body?: unknown): Promise<T> => {
    const r = body === undefined ? await page.request.get(BASE + path) : await page.request.post(BASE + path, { data: body, headers: { 'x-sdlc': '1' } })
    assert.ok(r.ok(), `${path} → ${r.status()} ${await r.text()}`)
    return await r.json() as T
  }
  const snap = () => api<{ tables: Record<string, Array<Record<string, any>>> }>('/api/snapshot').then(s => s.tables)

  // a fresh onboarding: the template the checkout ships
  await page.goto(BASE)
  await page.getByPlaceholder('Имя').fill('Cycle')
  await page.getByPlaceholder('Почта').fill('cycle@example.com')
  await page.getByPlaceholder(/Пароль/).fill('cycle-password-1')
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  await page.getByRole('button', { name: 'Создать организацию' }).click()
  await page.getByLabel('Название организации').fill('Cycle')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await page.getByRole('heading', { name: 'Подключите модели' }).waitFor()
  await page.getByRole('button', { name: /^Продолжить/ }).click()
  await page.getByLabel('Название проекта').fill('Tiny')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await page.getByRole('button', { name: 'Взять готовые циклы' }).click()
  await page.getByRole('heading', { name: 'Первая задача' }).waitFor()
  await page.getByRole('button', { name: 'Позже' }).click()
  const flow = await waitFor(async () => (await snap()).flows?.find(f => f.name === 'Разработка'), 'the template cycle on the server')
  let t = await snap()
  say(`onboarded: agents ${t.agents.map(a => a.name).join(', ')}; skills ${t.skills.length}`)

  // every agent on the one model, the rest of the template as it is
  const ops: any[] = []
  for (const a of t.agents) ops.push({ table: 'agents', op: 'patch', id: a.id, changes: { model: MODEL, engine: 'claude-code', thinking: 'low', maxTurns: 40, budgetUsd: 1, timeoutMin: 10 } })
  await api('/api/ops', { client: 'cycle', ops })
  await boardCode(BASE, api, t.projects[0].orgId, t.projects[0].name, flow.name, repo)
  await new Promise(r => setTimeout(r, 1500))

  const first = flow.nodes.find((n: any) => n.data.kind === 'step' && n.data.agent)!
  const now = Date.now()
  const id = `cycle${now.toString(36)}`
  await api('/api/ops', { client: 'cycle', ops: [{ table: 'tasks', op: 'put', id, doc: { id, projectId: t.projects[0].id, flowId: flow.id, key: 2, title: TITLE, description: DESCRIPTION,
    stepId: first.id, state: 'queued', priority: 'normal', costUsd: 0, createdAt: now, updatedAt: now, log: [] } }] })
  say(`task in «${first.data.title}»`)

  let answered = 0
  const end = await waitFor(async () => {
    const x = (await snap()).tasks.find(y => y.id === id)
    if (!x) return undefined
    if (x.state === 'failed' || x.stepId === 'done') return x
    const node = flow.nodes.find((n: any) => n.id === x.stepId)
    if (x.state === 'waiting' && node?.data.agent && answered < 3) {
      answered++
      say(`the agent asks at «${node.data.title}»: answered «решай сам»`)
      await api('/api/ops', { client: 'cycle', ops: [{ table: 'tasks', op: 'patch', id, changes: { comments: [...(x.comments ?? []), { id: `a${answered}${Date.now()}`, at: Date.now(), by: t.people[0].userId, text: 'Решай сам, как считаешь правильным, и продолжай.' }] } }] })
    }
    return undefined
  }, 'the task leaves the cycle', 40 * 60_000, 3000)

  t = await snap()
  const runs = t.runs.filter(r => r.taskId === id).sort((a, b) => a.startedAt - b.startedAt)
  const sum = (xs: any[], f: (x: any) => number) => xs.reduce((s, x) => s + (f(x) || 0), 0)
  const rows = runs.map(r => ({ agent: r.agent, steps: r.entries.length, last: r.step, status: r.status, session: r.sessionId?.slice(0, 8),
    turns: r.turns.length, inTok: sum(r.turns, x => x.inTok), outTok: sum(r.turns, x => x.outTok), usd: +(r.usd ?? 0).toFixed(4) }))
  const total = { finalStep: end.stepId, state: end.state, runs: runs.length, sessions: new Set(runs.map(r => r.sessionId)).size,
    turns: sum(rows, r => r.turns), inTok: sum(rows, r => r.inTok), outTok: sum(rows, r => r.outTok), usd: +sum(rows, r => r.usd).toFixed(4), answered,
    comments: (end.comments ?? []).filter((c: any) => !isPerson(c.by)).map((c: any) => `${c.by}: ${c.text.length}`),
    merged: /a \+ b/.test(execFileSync('git', ['-C', repo, 'show', 'main:add.js'], { encoding: 'utf8' })), minutes: +((Date.now() - now) / 60_000).toFixed(1) }
  for (const r of rows) say(`${r.agent} ×${r.steps} → ${r.last} ${r.status}: ${r.turns} turns, ${r.inTok} in, ${r.outTok} out, $${r.usd} (session ${r.session})`)
  say(`total ${JSON.stringify(total)}`)
  if (process.env.CYCLE_OUT) writeFileSync(process.env.CYCLE_OUT, JSON.stringify({ model: MODEL, total, rows, log: end.log }, null, 2))
  await browser.close()
}

function headlessShell() {
  const dir = join(homedir(), '.cache/ms-playwright')
  const v = readdirSync(dir).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
  return v ? join(dir, v, 'chrome-headless-shell-linux64/chrome-headless-shell') : undefined
}
async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, ms = 20_000, every = 500): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v as T
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await new Promise(r => setTimeout(r, every))
  }
}

try { await main() }
catch (e) { console.error('CYCLE FAILED:', e); process.exitCode = 1 }
finally {
  for (const p of procs) { try { p.pid && process.kill(-p.pid, 'SIGINT') /* its agents too */ } catch { /* not a group */ } try { p.kill('SIGTERM') } catch { /* gone */ } }
  if (!process.env.E2E_KEEP && !process.exitCode) rmSync(tmp, { recursive: true, force: true })
  else console.log('kept', tmp)
  process.exit(process.exitCode ?? 0)
}
