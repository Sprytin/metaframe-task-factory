/**
 * A live run of a whole agent on a walk-env of its own: it searches the web, starts a subagent, sets a monitor, waits for a file
 * and goes on; then the same small question to an agent with the six tools of before and to a whole one, for the tokens of a turn.
 * Costs about $0.2 on Haiku; uses the login of whoever runs it. Run: node e2e/walk-whole-agent.ts <folder for screenshots>
 */
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], WEB = 5491, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5492', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
const repo = await new Promise<string>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; const m = /WALK_READY.* repo=(\S+)/.exec(s); if (m) ok(m[1]) }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 1400 }, colorScheme: 'dark' }); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const snap = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables
const runOf = async (id: string) => (await snap()).runs.find((r: any) => r.taskId === id)
const until = async <T>(f: () => Promise<T>, what: string, ms: number): Promise<T> => { const end = Date.now() + ms; for (;;) { const r = await f(); if (r) return r; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 500)) } }
const flag = join(tmpdir(), `sdlc-whole-${process.pid}`)
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 }); await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', repo, createdAt: 1 })
  const agent = (id: string, o: object) => put('agents', { id, orgId: 'o1', name: id, engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', thinking: 'low', skills: [], mcp: [], systemPrompt: '', permissions: 'auto', isolation: 'worktree', createdAt: 1, ...o })
  // a ceiling for the purse of this walk, a person's own setting; the whole set of tools stays
  await agent('whole', { limitsOn: true, budgetUsd: 0.3 }); await agent('six', { tools: ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob'], limitsOn: true, budgetUsd: 0.1 })
  const flow = (id: string, name: string) => put('flows', { id, projectId: 'p1', name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [{ id: 'work', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'step', title: 'В работе', agent: name } }, { id: 'done', type: 'stage', position: { x: 300, y: 0 }, data: { kind: 'end', title: 'Завершено' } }], edges: [{ id: 'e', source: 'work', target: 'done' }] })
  await flow('f1', 'whole'); await flow('f2', 'six')
  let key = 0
  const task = (id: string, flowId: string, title: string, description = '') => put('tasks', { id, projectId: 'p1', flowId, key: ++key, title, description, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key })
  await task('small-whole', 'f1', 'Ответь одним словом: готово. Инструменты не нужны.'); await task('small-six', 'f2', 'Ответь одним словом: готово. Инструменты не нужны.')
  await task('big', 'f1', 'Проверка инструментов', `Сделай по порядку, каждое один раз:
1. Найди в интернете (WebSearch) последнюю LTS-версию Node.js.
2. Запусти встроенного субагента (Agent, description «читает README»): пусть прочитает README.md, сам поставит свой монитор (Monitor, description «монитор субагента») на команду: sleep 3; echo груша
   дождётся его события, потом запустит своего субагента (Agent, description «внук», не в фоне), который выполнит в Bash: echo слива
   и ответит этим словом; пусть вернёт одну строку README и оба слова.
3. Поставь монитор (Monitor, description «ждёт файл») на команду: until [ -e ${flag} ]; do sleep 1; done; cat ${flag}
   и закончи ход, ничего больше не делая: монитор сам тебя разбудит.
4. Когда придёт событие, ответь: версия Node, строка субагента и слово из файла.`)
  // it rests on the monitor for a while, then the event comes
  await until(async () => { const r = await runOf('big'); if (r && r.status !== 'running') throw new Error(`ended early: ${r.status} ${r.error ?? ''}`); return (r?.turns ?? []).some((t: any) => t.output.some((b: any) => b.tool === 'Monitor' && b.body.includes('ждёт файл'))) }, 'the monitor is set', 150_000)
  await new Promise(r => setTimeout(r, 12_000)); assert.equal((await runOf('big')).status, 'running', 'it waits')
  writeFileSync(flag, 'ананас\n')
  const t = await until(async () => { const t = (await snap()).tasks.find((t: any) => t.id === 'big'); return t.stepId === 'done' && t }, 'it went on', 90_000)
  const r = await runOf('big'), tools = r.turns.flatMap((t: any) => [...t.input, ...t.output].filter((b: any) => b.kind === 'call').map((b: any) => b.tool))
  console.log('tools:', tools.join(' '), '| turns', r.turns.length, '| usd', r.usd); console.log('answer:', t.comments.at(-1).text)
  console.log('marks:', [...JSON.stringify(r.turns).matchAll(/(Субагент «[^»]*»|Фон «[^»]*»[^"]{0,80})/g)].map(m => m[1]).join(' | '))
  for (const id of ['small-six', 'small-whole']) { const x = await until(async () => { const x = await runOf(id); return x?.status !== 'running' && x }, id, 60_000); console.log(id, x.status, 'first turn, tokens:', x.turns[0].inTok, 'cached', x.turns[0].cached, 'usd', x.usd) }
  for (const x of ['WebSearch', 'Agent', 'Monitor']) assert.ok(tools.includes(x), x)
  assert.match(t.comments.at(-1).text, /ананас/); assert.match(JSON.stringify(r.turns), /Фон «[^»]*», событие: ананас/, 'what the monitor said is in the audit'); assert.match(JSON.stringify(r.turns), /Фон «[^»]*», событие: груша/, 'and what the monitor of its subagent said')
  // what its subagent's own subagent did, not only that it was started
  const ran = r.turns.flatMap((t: any) => t.output).filter((b: any) => b.tool === 'Bash').map((b: any) => b.body).join()
  assert.match(ran, /echo слива/, 'a subagent of a subagent')
  if (shots) {
    await page.goto(`${BASE}/#/task/TIN-3`); await page.locator('.task-page').waitFor(); await page.waitForTimeout(800); await page.screenshot({ path: join(shots, 'task.png') })
    const audit = page.getByRole('button', { name: /Аудит|Прогон/ }).first(); if (await audit.count()) { await audit.click(); await page.getByText('whole · В работе').or(page.getByText(/13? ходов|ход(а|ов) ·/)).first().click(); await page.waitForTimeout(1500); await page.screenshot({ path: join(shots, 'audit.png'), fullPage: true }); console.log('audit:', (await page.locator('body').innerText()).slice(-2500)) }
  }
} finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
