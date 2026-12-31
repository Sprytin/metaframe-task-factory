/**
 * A description edited by hand while a real agent works on it, Claude Code and Codex: typed
 * in the browser in two goes, it reaches the agent in the same run. Prints when the edit was made and when the agent read it.
 * Claude is real (its CLI's own login, less than a cent); Codex is the real CLI with a stand-in model that does what its
 * messages ask for last.
 * Run: node e2e/walk-edit-at-work.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5491, BASE = `http://localhost:${WEB}`
const home = mkdtempSync(join(tmpdir(), 'sdlc-codex-'))
const model = createServer(async (req, res) => {
  let body = ''; for await (const d of req) body += d
  if (!req.url?.endsWith('/responses')) { res.writeHead(404).end(); return }
  const { input, tools } = JSON.parse(body) as { input: Array<{ type: string }>; tools: Array<{ name?: string }> }
  const done = input.filter(x => x.type === 'function_call_output').length, cmd = `sleep 9; echo ${done + 1}`, tool = tools.find(t => /^(exec_command|shell_command|shell)$/.test(t.name ?? ''))?.name
  const item = done < 5 ? { type: 'function_call', id: `f${done}`, call_id: `c${done}`, name: tool, arguments: JSON.stringify(tool === 'exec_command' ? { cmd, yield_time_ms: 30_000 } : tool === 'shell' ? { command: ['bash', '-lc', cmd] } : { command: cmd }) }
    : { type: 'message', id: `m${input.length}`, role: 'assistant', content: [{ type: 'output_text', text: [...JSON.stringify(input).matchAll(/одним словом: ([А-Я]+)/g)].at(-1)![1] }] }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const e of [{ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r', usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } } }]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  res.end()
}).listen(5493, '127.0.0.1')
writeFileSync(join(home, 'config.toml'), 'model_provider = "standin"\n[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:5493/v1"\nwire_api = "responses"\n')
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5492', SDLC_SERVER_LOGIN: '1', CODEX_HOME: home, SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
const put = async (table: string, doc: { id: string } & Record<string, unknown>) => { const r = await page.request.post(`${BASE}/api/ops`, { data: { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] }, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), await r.text()) }
const tables = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables
const until = async <T>(f: () => Promise<T | undefined | false>, what: string, s = 180): Promise<T> => { for (let i = 0; i < s * 2; i++) { const r = await f(); if (r) return r; await new Promise(r => setTimeout(r, 500)) } throw new Error(`no ${what}`) }
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const clock = (at: number) => new Date(at).toLocaleTimeString('ru-RU')
const WORK = 'Выполни по очереди пять отдельных команд Bash, каждую своим вызовом: sleep 9; echo 1, потом sleep 9; echo 2 и так до 5. Когда все пять выполнены, ответь одним словом: '
try {
  const up = await page.request.post(`${BASE}/api/auth/signup`, { data: { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' }, headers: { 'x-sdlc': '1' } }); assert.ok(up.ok())
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  let key = 0
  for (const [engine, model] of [['claude-code', 'claude-haiku-5-5'], ['codex', 'gpt-5.5']]) {
    const id = engine, name = `${engine}-dev`, title = `Цвет, ${engine}`
    await put('agents', { id, orgId: 'o1', name, engine, model, thinking: 'low', skills: [], mcp: [], tools: ['Bash'], systemPrompt: '', permissions: 'auto', createdAt: 1 })
    await put('flows', { id, projectId: 'p1', name: engine, color: '#0a84ff', order: key, createdAt: 1, updatedAt: 1, edges: [{ id: 'e', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }],
      nodes: [['in', 'trigger', 'Входящие'], ['work', 'step', 'В работе'], ['done', 'end', 'Завершено']].map(([n, kind, title], i) => ({ id: n, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title, ...(kind === 'step' ? { agent: name } : {}) } })) })
    await put('tasks', { id, projectId: 'p1', flowId: id, key: ++key, title, description: `${WORK}СИНИЙ.`, stepId: 'work', state: 'queued', priority: 'normal', createdAt: key, updatedAt: key })
    const runs = async () => (await tables()).runs.filter((r: { taskId: string }) => r.taskId === id)
    await until(async () => JSON.stringify((await runs())[0]?.turns ?? '').includes('echo 1'), 'first command')
    await page.goto(`${BASE}/#/cycle/${id}`); await page.getByRole('button', { name: 'Доска' }).click(); await page.locator('.task-row', { hasText: title }).click()
    await page.getByText('Выполни по очереди').first().click()
    const field = page.locator('textarea', { hasText: 'Выполни по очереди' }).first(); await field.press('Control+End')
    for (let i = 0; i < 'СИНИЙ.'.length; i++) await page.keyboard.press('Backspace', { delay: 60 })
    await page.keyboard.type('ЗЕЛ', { delay: 120 }); await page.waitForTimeout(1200)
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace', { delay: 60 })
    await page.keyboard.type('КРАСНЫЙ.', { delay: 120 }); const edited = Date.now()
    await field.blur(); await page.waitForTimeout(800); await shot(`${engine}-edited`)
    assert.equal(await page.getByText(/не прочитано/).count(), 0)
    type Turn = { at: number; input: Array<{ kind: string; body: string }> }
    const told = (r: { turns: Turn[] }) => r.turns.filter(t => t.input.some(b => b.body.startsWith('Пока ты работаешь')))
    const at = await until(async () => { const r = (await runs())[0]; return told(r).length && Date.now() }, 'the changed text')
    await shot(`${engine}-read`)
    const task = await until(async () => (await tables()).tasks.find((t: { id: string; stepId: string }) => t.id === id && t.stepId === 'done'), 'the end')
    const all = await runs(), one = told(all[0])
    console.log(JSON.stringify({ engine, edited: clock(edited), read: clock(at), runs: all.length, messages: one.length, commands: all[0].turns.flatMap((t: { output: Array<{ kind: string }> }) => t.output).filter((b: { kind: string }) => b.kind === 'call').length, usd: all[0].usd, tokens: task.tokens, turnTokens: all[0].turns.reduce((m: number, t: { inTok: number; outTok: number }) => m + t.inTok + t.outTok, 0), answer: task.comments.map((c: { text: string }) => c.text), told: one[0].input.at(-1)!.body }))
    assert.equal(all.length, 1); assert.equal(one.length, 1); assert.match(task.comments[0].text, /КРАСНЫЙ/i)
    await shot(`${engine}-done`)
  }
} finally { await browser.close(); walk.kill('SIGTERM'); model.close(); rmSync(home, { recursive: true, force: true }) }
