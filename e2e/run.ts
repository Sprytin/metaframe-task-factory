/**
 * End-to-end: the real server, the real UI (Vite dev server with its /api proxy), a real agent (Claude Code, haiku)
 * on a tiny real git repo. Costs a few cents of the CLI's plan. Run: npm run e2e  (E2E_KEEP=1 keeps the temp dir).
 *
 * US1-AS1/2 sign up, data in the server, survives a restart; US2-AS1..3 a task in «В работе» is run by its agent,
 * the audit shows the real turns, the task lands in the next step; US3-AS1 the builtin MCP connector lists its methods.
 */
import './ru.ts'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { reapAfterMe } from './reap.ts'
import assert from 'node:assert/strict'
import '../server/lang.ts'
import { sessionsOf, type RunLike } from '../src/sessions.ts'
import { isPerson } from '../src/people.ts'
import { chromium } from 'playwright'
import { boardCode } from './board-code.ts'

const root = new URL('..', import.meta.url).pathname
const API = Number(process.env.E2E_API_PORT ?? 5282), WEB = Number(process.env.E2E_WEB_PORT ?? 5281)
const BASE = `http://localhost:${WEB}`
const MODEL = process.env.E2E_MODEL ?? 'claude-haiku-5-5'
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-e2e-'))
const data = join(tmp, 'data'), repo = join(tmp, 'repo'), shots = join(tmp, 'shots')
const procs: ChildProcess[] = []
reapAfterMe(data)
let failShot: () => Promise<unknown> = async () => {}
const t0 = Date.now()
const say = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`)

function git(...args: string[]) { return execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd: repo, encoding: 'utf8' }) }
function makeRepo() {
  execFileSync('mkdir', ['-p', repo, shots])
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'add.js'), 'export function add(a, b) {\n  return a - b\n}\n')
  writeFileSync(join(repo, 'README.md'), '# tiny\n\n`add(a, b)` returns the sum of a and b.\n')
  git('add', '-A'); git('commit', '-qm', 'init')
}

async function up(url: string, ms = 30_000) {
  const end = Date.now() + ms
  while (Date.now() < end) { try { if ((await fetch(url)).ok) return } catch { /* not yet */ } await new Promise(r => setTimeout(r, 300)) }
  throw new Error(`${url} did not come up`)
}
let server: ChildProcess | undefined
async function startServer() {
  server = spawn(process.execPath, ['server/main.ts'], { cwd: root, env: { ...process.env, SDLC_SIGN_IN: '1', SDLC_PORT: String(API), SDLC_DATA: data, SDLC_STATIC: '', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  server.stdout!.on('data', d => process.env.E2E_VERBOSE && process.stdout.write(`  server: ${d}`))
  server.stderr!.on('data', d => process.stdout.write(`  server! ${d}`))
  procs.push(server)
  await up(`http://127.0.0.1:${API}/api/health`)
}
async function stopServer() {
  const s = server!; const gone = new Promise(r => s.once('exit', r)); s.kill('SIGTERM'); await gone
}

async function main() {
  makeRepo()
  await startServer()
  const vite = spawn(join(root, 'node_modules/.bin/vite'), ['--port', String(WEB), '--strictPort'], { cwd: root, env: { ...process.env, SDLC_PORT: String(API) }, stdio: 'ignore', detached: true })
  procs.push(vite)
  await up(BASE)
  say('server and vite up')

  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? headlessShell() })
  const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  failShot = () => page.screenshot({ path: join(shots, 'failed.png') })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const api = async <T>(path: string, body?: unknown): Promise<T> => {
    const r = body === undefined ? await page.request.get(BASE + path) : await page.request.post(BASE + path, { data: body, headers: { 'x-sdlc': '1' } })
    assert.ok(r.ok(), `${path} → ${r.status()} ${await r.text()}`)
    return await r.json() as T
  }
  type Snap = { tables: Record<string, Array<Record<string, any>>> }
  const snap = () => api<Snap>('/api/snapshot').then(s => s.tables)

  // US1: sign up; the app opens on its seeded org, project and «Разработка», all kept by the server
  await page.goto(BASE)
  await page.getByPlaceholder('Имя').fill('E2E')
  await page.getByPlaceholder('Почта').fill('e2e@example.com')
  await page.getByPlaceholder(/Пароль/).fill('e2e-password-1')
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  // the account first, then its organization: name, models (the server's own login or none), project, cycles; the first task later
  await page.getByRole('button', { name: 'Создать организацию' }).click()
  await page.getByLabel('Название организации').fill('E2E')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await page.getByRole('heading', { name: 'Подключите модели' }).waitFor()
  await page.getByRole('button', { name: /^Продолжить/ }).click()
  await page.getByLabel('Название проекта').fill('Tiny')
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await page.getByRole('button', { name: 'Взять готовые циклы' }).click()
  await page.getByRole('heading', { name: 'Первая задача' }).waitFor()
  await page.getByRole('button', { name: 'Разработка' }).waitFor()   // the template cycles stay, offered for the first task
  await page.getByRole('button', { name: 'Позже' }).click()
  await page.getByText('Разработка').first().waitFor()
  say('onboarding walked')
  await waitFor(async () => (await snap()).flows?.some(f => f.name === 'Разработка'), 'seeded cycle on the server')
  say('signed up; seed synced')

  // clean start: template cycles, agents and skills; no samples, no placeholders
  let t = await snap()
  assert.equal(t.tasks.length, 0, 'no sample tasks')
  assert.equal(t.secrets.length, 0, 'no placeholder secrets')
  assert.deepEqual(t.flows.map(f => f.name), ['Разработка'])
  // the template team: five agents, dev one session per task, the release in its own, the pm a standing session; every skill a real SKILL.md
  assert.deepEqual(t.agents.map(a => a.name).sort(), ['checker', 'dev', 'ops', 'pm', 'releaser'])
  assert.equal(t.agents.find(a => a.name === 'pm')!.lifetime, 'static'); assert.equal(t.agents.find(a => a.name === 'dev')!.lifetime, 'task')
  assert.ok(t.agents.every(a => a.systemPrompt.length > 100 && !/^#|\*\*|^- /m.test(a.systemPrompt)), 'template agents carry plain prompts')
  assert.deepEqual(t.skills.map(s => s.name).sort(), ['check', 'gc', 'implement', 'ship', 'simplify'])
  assert.ok(t.skills.every(s => s.body.length > 200 && s.body.length < 1300 && !/^#|\*\*|^- /m.test(s.body)), 'template skills are a few plain steps')
  assert.deepEqual(t.flows.find(f => f.name === 'Разработка')!.nodes.map((n: any) => n.data.title), ['Входящие', 'К работе', 'В работе', 'Ревью', 'Тестирование', 'Выпуск', 'Завершено'])
  assert.ok(t.subscriptions.every(s => s.limit5h === undefined || s.usageAt), 'no made-up usage: limits only as read from the account')
  // opening agent pages spends no tokens: no paid probe on create, on open or on click
  await page.getByText('Агенты', { exact: true }).first().click()
  for (const name of ['ops', 'dev', 'checker', 'pm']) await page.getByText(name, { exact: true }).first().click()
  await page.getByRole('button', { name: /Аккаунт/ }).click()
  await page.waitForTimeout(1500)
  t = await snap()
  assert.ok(t.agents.every(a => !('probe' in a)) && t.subscriptions.every(s => !('probe' in s)), 'no probe ran or was written')
  await page.screenshot({ path: join(shots, '1b-agent-account.png') })
  say('agent pages opened and «Аккаунт» re-read without a single engine call')
  await page.getByText('Разработка').first().click()
  await page.getByRole('button', { name: 'Доска' }).click()
  await page.waitForTimeout(800)
  assert.equal((await snap()).tasks.length, 0, 'opening the board seeds nothing')
  say('clean start: no samples')
  await page.getByText('Разработка').first().click()

  // setup through the same API the UI uses: the board's past task is about the tiny repo; the cycle's agents run haiku, cheaply
  t = await snap()
  const project = t.projects[0], flow = t.flows.find(f => f.name === 'Разработка')!
  const ops = t.agents.map(a => ({ table: 'agents', op: 'patch', id: a.id, changes: { model: MODEL, engine: 'claude-code', thinking: 'low', skills: [], mcp: [], maxTurns: 12, budgetUsd: 0.3, timeoutMin: 6 } }))
  const res = await api<{ ok: boolean }>('/api/ops', { client: 'e2e-setup', ops })
  assert.ok(res.ok)
  await boardCode(BASE, api, project.orgId, project.name, flow.name, repo)
  await waitFor(async () => (await page.evaluate(() => new Promise(r => { const q = (globalThis as any).indexedDB.open('metaframe-sdlc'); q.onsuccess = () => { const g = q.result.transaction('tasks').objectStore('tasks').getAll(); g.onsuccess = () => r(g.result.some((p: any) => p.repo)) } }))) === true, 'the feed brings the setup into the browser')
  say('the board\'s code and haiku agents set')

  // input channels: a webhook card gets a real
  // address in the builder, and a call to it from outside lands a task in the step after the trigger
  await page.getByRole('button', { name: 'Схема' }).click()
  const entry = flow.nodes.find((n: any) => n.data.kind === 'trigger')!
  await page.locator(`.react-flow__node[data-id="${entry.id}"]`).click({ position: { x: 40, y: 20 } })
  await page.getByText('Источник', { exact: true }).waitFor()
  await page.locator('section', { hasText: 'Источник' }).getByText('Чат', { exact: true }).click()
  await page.getByText('Webhook', { exact: true }).last().click()
  // the address is made on the server for the saved card: wait until the builder's change got there (a click before it
  // answers «Карточка ещё сохраняется, нажмите через секунду»)
  await waitFor(async () => (await snap()).flows.find(f => f.id === flow.id)?.nodes.find((n: any) => n.id === entry.id)?.data.channel === 'webhook', 'the builder saved the channel')
  await page.getByRole('button', { name: 'Создать адрес' }).click()
  const hookUrl = await waitFor(async () => (await page.getByLabel('Адрес входа').inputValue().catch(() => '')) || undefined, 'the trigger got an address')
  const call = await fetch(hookUrl.replace(/^https?:\/\/[^/]+/, BASE), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Из вебхука', text: 'Проверка входа' }) })
  assert.equal(call.status, 201, `hook → ${call.status}`)
  const hooked = await waitFor(async () => (await snap()).tasks.find(x => x.title === 'Из вебхука'), 'the webhook task on the server')
  assert.equal(hooked.stepId, flow.nodes.find((n: any) => n.data.title === 'К работе')!.id)
  assert.equal(hooked.source?.channel, 'webhook')
  await page.getByText('Последняя задача', { exact: false }).waitFor()
  await page.screenshot({ path: join(shots, '1-webhook.png') })
  await page.keyboard.press('Escape')

  // who works a step is chosen on its card: «Ревью» goes to dev, «Тестирование» to dev with a clean sheet
  const work = flow.nodes.find((n: any) => n.data.title === 'В работе')!
  const check = flow.nodes.find((n: any) => n.data.title === 'Ревью')!
  const trial = flow.nodes.find((n: any) => n.data.title === 'Тестирование')!
  const card = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`)
  const stepData = async (id: string) => (await snap()).flows.find(f => f.id === flow.id)?.nodes.find((n: any) => n.id === id)?.data
  await card(check.id).getByRole('button', { name: 'checker' }).click()
  await page.locator('.popover').getByRole('option', { name: 'dev', exact: true }).waitFor()
  assert.equal(await page.locator('.popover').getByRole('option', { name: /E2E$/ }).count(), 1, 'a person can be chosen as well')
  await page.locator('.popover').getByRole('option', { name: 'dev', exact: true }).click()
  await waitFor(async () => (await stepData(check.id))?.agent === 'dev', 'the builder saved the agent')
  await card(trial.id).getByRole('button', { name: 'dev', exact: true }).click()
  await page.getByRole('switch', { name: /Новая сессия/ }).click()
  await waitFor(async () => (await stepData(trial.id))?.fresh === true, 'the builder saved the clean sheet')
  await page.screenshot({ path: join(shots, '1-agents.png') })
  await page.keyboard.press('Escape')
  say('builder: «Ревью» given to dev on its card, «Тестирование» set to start with a clean sheet')

  await page.getByRole('button', { name: 'Доска' }).click()
  await page.getByText('Из вебхука').first().waitFor()
  await api('/api/ops', { client: 'e2e-setup', ops: [{ table: 'tasks', op: 'delete', id: hooked.id }] })
  say('channels: schedules start off; webhook address made in the builder, a call made a task')

  // US2: a new task in the agent's step «В работе», made in the board UI
  await page.getByRole('button', { name: 'Доска' }).click()
  await page.getByTitle('Новая задача (C)').click()
  await page.getByRole('button', { name: /^\s*(Входящие|К работе)/ }).last().click()      // the new task's step chip
  await page.getByRole('option', { name: 'В работе', exact: true }).click()
  const title = 'Исправить add: должна складывать'
  await page.getByPlaceholder('Что нужно сделать').fill(title)
  await page.getByPlaceholder(/Описание: что сделать/).fill('В add.js функция add(a, b) возвращает a - b, а должна a + b (см. README.md). Исправь одну строку в add.js. Больше ничего не трогай.')
  await page.screenshot({ path: join(shots, '1-new-task.png') })
  await page.getByRole('button', { name: /^Создать задачу/ }).click()
  const task = await waitFor(async () => (await snap()).tasks.find(x => x.title === title), 'task on the server')
  assert.equal(task.stepId, work.id)
  say(`task ${task.key} created in «В работе»`)

  // the step's agent runs, the task moves to «Ревью», whose checker runs in turn; wait until no run is owed
  const settled = await waitFor(async () => { const x = (await snap()).tasks.find(y => y.id === task.id)!; return x.state === 'failed' || (!x.agentRun && x.stepId !== work.id && x.stepId !== check.id) ? x : undefined }, 'the agents finish', 480_000)
  assert.notEqual(settled.state, 'failed', `a run failed: ${JSON.stringify(settled.log?.at(-1))}`)
  t = await snap()
  const runs = t.runs.filter(r => r.taskId === task.id).sort((x, y) => x.startedAt - y.startedAt)
  const run = runs[0]
  // one agent, one session on the task: «Ревью» resumes the session of «В работе» and starts with its context; «Тестирование» has its own
  const ctxOf = (x: any) => x?.inTok ?? 0   // the whole input of the turn, cached part included
  const review = runs.find(r => r.stepId === check.id)!, tested = runs.find(r => r.stepId === trial.id), released = runs.filter(r => r.stepId === flow.nodes.find((n: any) => n.data.title === 'Выпуск')!.id).at(-1)
  assert.equal(run.status, 'ok'); assert.equal(run.stepId, work.id)
  assert.equal(review.sessionId, run.sessionId, 'one session for both steps'); assert.match(review.entries[0].why, /сессия задачи продолжена/)
  const first0 = run.turns[0], first1 = review.turns[0]
  assert.ok(ctxOf(first1) > ctxOf(first0) + 1000, `«Ревью» starts with the context of «В работе»: ${ctxOf(first0)} → ${ctxOf(first1)} tokens`)
  if (tested) assert.notEqual(tested.sessionId, run.sessionId, '«Тестирование» ran with a clean sheet')
  if (released) assert.equal(released.sessionId, run.sessionId, '«Выпуск» went on in the shared session')
  const usd = runs.reduce((s, r) => s + (r.usd ?? 0), 0)
  // the thin layer: the task is in the first message, so no task_get round trip;
  // each step's final reply is its one thread comment
  const tools = runs.flatMap(r => r.turns.flatMap((x: any) => x.output.filter((b: any) => b.kind === 'call').map((b: any) => `${b.tool} ${b.tool.startsWith('mcp__sdlc__') ? JSON.stringify(b) : ''}`)))   // a method goes by `call`, its name is in the input
  assert.ok(!tools.some((x: string) => /task_get|task_comment/.test(x)), `no task_get/task_comment calls: ${tools.join(', ')}`)
  const fresh = await snap()
  const posted = (fresh.tasks.find(y => y.id === task.id)!.comments ?? []).filter((c: any) => !isPerson(c.by))
  const stepsRun = runs.reduce((n, r) => n + r.entries.length, 0)
  assert.equal(posted.length, stepsRun, `one comment per step run: ${posted.map((c: any) => c.by).join(', ')}`)
  // a short handoff, details in files
  say(`handoff comments: ${posted.map((c: any) => `${c.by} ${c.text.length} chars, ${c.text.split('\n').filter((l: string) => l.trim()).length} lines`).join('; ')}`)
  assert.ok(posted.every((c: any) => c.text.length <= 1000), `each step comment is a short handoff: ${posted.map((c: any) => c.text.length).join(', ')}`)
  say(`runs: ${runs.map(r => `${r.step}${r.fresh ? ' (clean sheet)' : ''} ${r.status} ${r.turns.length} turns, turn 1 ${r.turns[0]?.inTok} tokens`).join('; ')}; context on entering «Ревью» ${ctxOf(first0)} → ${ctxOf(first1)} tokens; $${usd.toFixed(4)}; task now at «${flow.nodes.find((n: any) => n.id === settled.stepId)?.data.title ?? settled.stepId}»`)

  // the change is real: in the task's worktree, or in the project's main once «Выпуск» merged it and removed the worktree
  const wt = join(data, 'worktrees', task.id), left = existsSync(wt)
  const fixed = left ? readFileSync(join(wt, 'add.js'), 'utf8') : git('show', 'main:add.js')
  assert.match(fixed, /a \+ b/, left ? 'the fix in the task worktree' : 'no worktree left, so the fix must be in main')
  say(`add.js fixed in ${left ? 'the task worktree' : 'main, merged by «Выпуск»; its worktree is cleaned up'}`)

  // the audit in the UI shows the real run
  await page.getByText(title).first().click()
  await page.getByText('Аудит', { exact: true }).first().click()
  const audit = page.getByRole('list', { name: 'Сессии' })
  for (const s of sessionsOf(runs as RunLike[])) {
    await audit.locator('button', { hasText: s.agent }).filter({ hasText: s.step }).first().waitFor()
  }
  await page.screenshot({ path: join(shots, '2-audit.png') })
  const auditText = await page.locator('body').innerText()
  assert.ok(/В работе/.test(auditText))
  say('audit visible in the task panel')

  // a call: «@агент» in the thread wakes that agent on any state; it answers under the message
  const before = (await snap()).tasks.find(y => y.id === task.id)!
  await page.getByRole('button', { name: /^Обсуждение/ }).first().click()
  const box = page.getByPlaceholder('Новое сообщение, @имя адресует')
  await box.fill('@checker ответь одним словом: ты на связи?')
  await box.press('Enter')
  const asked = await waitFor(async () => ((await snap()).tasks.find(y => y.id === task.id)!.comments ?? []).find((c: any) => isPerson(c.by) && /@checker/.test(c.text)), 'the call is posted')
  const answer = await waitFor(async () => ((await snap()).tasks.find(y => y.id === task.id)!.comments ?? []).find((c: any) => c.by === 'checker' && c.replyTo === asked.id), 'checker answers the call', 180_000)
  const calm = await waitFor(async () => { const x = (await snap()).tasks.find(y => y.id === task.id)!; return x.agentRun ? undefined : x }, 'the call ends')
  assert.equal(calm.stepId, before.stepId, 'a call leaves the task on its step'); assert.equal(calm.state, before.state, 'and in its state')
  await page.getByText(answer.text.slice(0, 20)).first().waitFor()
  await page.screenshot({ path: join(shots, '3-call.png') })
  say(`call: «@checker» on a task at «${flow.nodes.find((n: any) => n.id === calm.stepId)?.data.title ?? calm.stepId}» answered «${answer.text.slice(0, 60)}», task stayed put`)

  // US3: the product's own MCP server shows its real methods, and which ones an agent at work has
  await page.keyboard.press('Escape')
  await page.getByText('Скиллы').first().click()
  await page.getByText('Коннекторы', { exact: true }).first().click()
  await page.getByText('sdlc', { exact: true }).first().click()
  await page.getByText('task_create').first().waitFor({ timeout: 30_000 })
  await page.screenshot({ path: join(shots, '3-mcp.png') })
  const conn = await waitFor(async () => (await snap()).connectors.find(c => c.builtin && c.status === 'connected'), 'the builtin connector connected')
  const names = conn.methods.map((m: any) => m.name)
  for (const m of ['tasks_list', 'task_get', 'task_create', 'task_move', 'task_comment', 'changes_since']) assert.ok(names.includes(m), m)
  assert.deepEqual(conn.agent.map((m: any) => m.name).sort(), ['call', 'methods', 'skill_get'])
  say(`builtin connector connected: ${conn.methods.length} methods`)

  // US1-AS2: the server restarts; after a reload the same data is there
  const kept = (await snap()).runs.filter(r => r.taskId === task.id).length   // the step runs and the call
  await stopServer(); await startServer()
  await page.reload()
  await page.getByText('Разработка').first().waitFor()
  t = await snap()
  assert.ok(t.tasks.some(x => x.id === task.id) && t.runs.filter(r => r.taskId === task.id).length === kept)
  say('data survives a server restart')

  assert.deepEqual(errors, [], 'no page errors')
  await browser.close()
  console.log(JSON.stringify({ ok: true, turns: run.turns.length, runs: runs.length, usd: +usd.toFixed(4), finalStep: settled.stepId, shots }))
}

function headlessShell() {
  const dir = join(homedir(), '.cache/ms-playwright')
  const v = readdirSync(dir).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
  return v ? join(dir, v, 'chrome-headless-shell-linux64/chrome-headless-shell') : undefined
}
async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, ms = 20_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v as T
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await new Promise(r => setTimeout(r, 500))
  }
}

try { await main() }
catch (e) { console.error('E2E FAILED:', e); process.exitCode = 1; await failShot().catch(() => {}) }
finally {
  for (const p of procs) { try { p.pid && process.kill(-p.pid, 'SIGINT') /* its agents too */ } catch { /* not a group */ } try { p.kill('SIGTERM') } catch { /* gone */ } }
  if (!process.env.E2E_KEEP && !process.exitCode) rmSync(tmp, { recursive: true, force: true })
  else console.log('kept', tmp)
  process.exit(process.exitCode ?? 0) // the browser of a failed run must not keep the process alive
}
