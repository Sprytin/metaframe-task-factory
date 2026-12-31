/**
 * The MCP sign-in as a person meets it, with the real Claude Code and Codex in clean profiles and no paid call: the line
 * from the connectors page, our page in a browser, the methods, a task made in the person's name, a renewal, «Отключить».
 * The models are stand-ins on this computer: they ask for one tool call and say what came back.
 * Run: node e2e/mcp-sign-in.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5393, BASE = `http://localhost:${WEB}`, MODEL = 5395
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-sign-in-')), opened = join(tmp, 'opened')
for (const d of ['home', 'claude', 'codex']) mkdirSync(join(tmp, d))
writeFileSync(join(tmp, 'browser'), `#!/bin/sh\nprintf '%s\\n' "$1" >> ${opened}\n`); chmodSync(join(tmp, 'browser'), 0o755)

// --- the stand-in models: one call of `want`, then the answer of the tool as the reply ---
let want: { tool: string; args: object } = { tool: '', args: {} }
const asked: string[] = []
const model = createServer((req, res) => { let b = ''; req.on('data', d => { b += d }).on('end', () => {
  const body = b ? JSON.parse(b) : {}, names = (body.tools ?? []).flatMap((t: { name?: string; tools?: Array<{ name: string }> }) => t.tools ? t.tools.map(x => `${t.name}|${x.name}`) : [t.name ?? '']) as string[]
  asked.push(`${req.method} ${req.url} tools: ${names.join(' ')}`)
  const send = (events: object[]) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const e of events) res.write(`event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`); res.end() }
  const tool = names.find(n => n.endsWith(want.tool))
  if (req.url?.startsWith('/v1/messages') && !req.url.includes('count_tokens')) {
    const last = JSON.stringify(body.messages?.at(-1) ?? ''), done = last.includes('tool_result'), use = !done && tool
    return send([{ type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: use ? { type: 'tool_use', id: `tu${asked.length}`, name: tool, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: use ? { type: 'input_json_delta', partial_json: JSON.stringify(want.args) } : { type: 'text_delta', text: done ? `TOOL ${last}` : `NO TOOL ${names.filter(n => n.startsWith('mcp')).join(' ')}` } },
      { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: use ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } }, { type: 'message_stop' }])
  }
  if (req.url?.startsWith('/v1/responses')) {
    const out = (body.input ?? []).filter((x: { type: string }) => x.type === 'function_call_output').at(-1), [ns, name] = tool?.includes('|') ? tool.split('|') : [undefined, tool]
    const item = out || !tool ? { type: 'message', id: 'i1', role: 'assistant', content: [{ type: 'output_text', text: out ? `TOOL ${JSON.stringify(out.output)}` : 'NO TOOL' }] }
      : { type: 'function_call', id: 'f1', call_id: `c${asked.length}`, name, ...(ns ? { namespace: ns } : {}), arguments: JSON.stringify(want.args) }
    return send([{ type: 'response.created', response: { id: 'r1' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }])
  }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1}')
}) })
await new Promise<void>(r => model.listen(MODEL, '127.0.0.1', r))

// nothing of this machine's own profiles or keys reaches the clients
const env = { PATH: process.env.PATH!, HOME: join(tmp, 'home'), TERM: 'xterm', BROWSER: join(tmp, 'browser'), CLAUDE_CONFIG_DIR: join(tmp, 'claude'), CODEX_HOME: join(tmp, 'codex'),
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${MODEL}`, ANTHROPIC_API_KEY: 'stand-in', STAND_IN_KEY: 'stand-in', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ENABLE_TOOL_SEARCH: 'false' }
/** A command as a person runs it; signing in needs a terminal of its own. */
function run(line: string, tty = false) {
  const p = spawn('timeout', ['60', ...(tty ? ['script', '-qec', line, '/dev/null'] : ['sh', '-c', line])], { cwd: env.HOME, env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''
  p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { out += d })
  return new Promise<string>(r => p.once('exit', () => r(out)))
}
const until = async <T>(f: () => T, what: string): Promise<NonNullable<T>> => { const end = Date.now() + 30_000; for (;;) { const v = f(); if (v) return v as NonNullable<T>; assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 200)) } }

const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
await new Promise<void>((ok, no) => { walk.stdout.on('data', d => { said += d; if (said.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(said))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1280, height: 860 }, colorScheme: 'dark' }), page = await context.newPage()
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string, p = page) => { if (shots) { await p.waitForTimeout(500); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const step = (s: string) => console.log(`ok  ${s}`)
const db = () => new DatabaseSync(join(/data=(\S+)/.exec(said)![1], 'sdlc.db'))
const tasks = async () => ((await (await page.request.get(`${BASE}/api/snapshot`)).json()) as { tables: { tasks: Array<{ title: string; log: Array<{ by: string; via?: string }> }> } }).tables.tasks
const me = async () => ((await (await page.request.get(`${BASE}/api/me`)).json()) as { user: { id: string } }).user.id
/** The address the program opened in the person's browser. */
const link = async (n: number) => until(() => existsSync(opened) ? readFileSync(opened, 'utf8').split('\n').filter(Boolean)[n] : undefined, 'the browser was opened')
const connectors = async () => { await page.goto(`${BASE}/#/open/mcp`); await page.reload(); await page.getByText('sdlc', { exact: true }).first().click(); await page.getByText('Доступ снаружи').waitFor() }

try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Аня', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Помощник', createdAt: 1 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [{ id: 'in', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'trigger', title: 'Входящие', channel: 'chat' } }, { id: 'done', type: 'stage', position: { x: 300, y: 0 }, data: { kind: 'end', title: 'Завершено' } }], edges: [{ id: 'e', source: 'in', target: 'done' }] })
  const person = await me()
  await connectors(); await shot('page-empty')
  const line = async (word: string) => (await page.getByRole('main').locator('code', { hasText: word }).innerText()).trim()
  const claudeLine = await line('claude mcp add'), codexLine = await line('codex mcp add')

  // Claude Code: the line from the page; the person is signed out in the browser
  await context.clearCookies()
  const login = run(claudeLine, true); await page.goto(await link(0))
  await page.getByPlaceholder('Почта').fill('e2e@example.com'); await page.getByPlaceholder('Пароль').fill('e2e-password-1'); await shot('signed-out')
  await page.getByRole('button', { name: 'Войти' }).click(); await page.getByText('Claude Code просит доступ').waitFor(); await shot('consent')
  await page.getByRole('button', { name: 'Разрешить' }).click()
  assert.match(await login, /Authenticated with/); await shot('after-allow'); step('Claude Code signed in with the line from the page')
  assert.match(await run('claude mcp list'), /sdlc.*Connected/)
  const claude = (tool: string, args: object) => { want = { tool, args }; return run(`claude -p "go" --model claude-haiku-5-5 --allowedTools "mcp__sdlc" "ToolSearch"`) }
  let out = await claude('task_create', { title: 'Из Claude Code', project: 'TIN' })
  const t = (await tasks()).find(x => x.title === 'Из Claude Code'); assert.ok(t, `${out}\n${asked.join('\n')}`); assert.deepEqual([t.log[0].by, t.log[0].via], [person, 'Claude Code'])
  step(`Claude Code was offered ${new Set(asked.at(-1)!.match(/mcp__sdlc__\w+/g)).size} methods and made a task signed by the person`)

  // the hour is over: the server refuses the old access, the program renews it by itself
  const before = db().prepare(`SELECT count(*) n FROM oauth_tokens WHERE kind = 'refresh'`).get() as { n: number }
  db().exec(`UPDATE oauth_tokens SET expires_at = 1 WHERE kind = 'access'`)
  const file = join(tmp, 'claude/.credentials.json'), saved = JSON.parse(readFileSync(file, 'utf8')); for (const x of Object.values(saved.mcpOAuth) as Array<{ expiresAt: number }>) x.expiresAt = Date.now() - 1000
  writeFileSync(file, JSON.stringify(saved))
  out = await claude('task_create', { title: 'Через час', project: 'TIN' }); assert.ok((await tasks()).some(x => x.title === 'Через час'), out)
  assert.ok((db().prepare(`SELECT count(*) n FROM oauth_tokens WHERE kind = 'refresh'`).get() as { n: number }).n > before.n); step('Claude Code renewed its access and went on')

  // Codex: its line signs in by itself
  const n = readFileSync(opened, 'utf8').split('\n').filter(Boolean).length, codexLogin = run(codexLine, true); await page.goto(await link(n))
  await page.getByText('Codex просит доступ').waitFor(); await page.getByText('Весь проект').click(); await shot('consent-codex'); await page.getByRole('button', { name: 'Разрешить' }).click()
  assert.match(await codexLogin, /Successfully logged in/); assert.match(await run('codex mcp list'), /sdlc.*OAuth/); step('Codex signed in with the line from the page')
  const conf = `-c model_provider=s -c 'model_providers.s={name="s",base_url="http://127.0.0.1:${MODEL}/v1",env_key="STAND_IN_KEY",wire_api="responses"}'`
  const codex = (tool: string, args: object) => { want = { tool, args }; return run(`codex exec --skip-git-repo-check ${conf} -m gpt-5 go`) }
  out = await codex('projects_list', {}); assert.match(out, /Tiny/, `${out}\n${asked.slice(-3).join('\n')}`); step('Codex called a method')
  db().exec(`UPDATE oauth_tokens SET expires_at = 1 WHERE kind = 'access'`)
  const cf = join(tmp, 'codex/.credentials.json'), cs = JSON.parse(readFileSync(cf, 'utf8')); for (const x of Object.values(cs) as Array<Record<string, unknown>>) if ('expires_at' in x) x.expires_at = Date.now() - 1000
  writeFileSync(cf, JSON.stringify(cs))
  out = await codex('projects_list', {}); assert.match(out, /Tiny/, out); step('Codex renewed its access and went on')

  // «Отключить»
  await connectors(); await page.getByText('весь проект · работал').waitFor(); await shot('page-connected')
  for (const name of ['Codex', 'Claude Code']) {
    await page.getByRole('main').locator('.group', { hasText: name }).getByRole('button', { name: 'Отключить' }).click(); if (name === 'Codex') await shot('disconnect')
    await page.getByRole('dialog').getByRole('button', { name: 'Отключить' }).click(); await page.getByRole('main').locator('.group', { hasText: name }).waitFor({ state: 'detached' })
  }
  assert.match(await run('claude mcp list'), /Needs authentication/); out = await claude('task_create', { title: 'После отключения', project: 'TIN' }); assert.match(out, /NO TOOL/, out)
  out = await codex('projects_list', {}); assert.doesNotMatch(out, /Tiny/, out); assert.ok(!(await tasks()).some(x => x.title === 'После отключения')); step('both are refused after «Отключить»')

  // the same line again, with the address already there, and the person says no
  const k = readFileSync(opened, 'utf8').split('\n').filter(Boolean).length, again = run(claudeLine, true), url = await link(k)
  await put('orgs', { id: 'o2', name: 'Вторая', createdAt: 2 })
  for (const [name, w, h, scheme] of [['phone', 390, 844, 'dark'], ['light', 1280, 860, 'light']] as const) { await page.setViewportSize({ width: w, height: h }); await page.emulateMedia({ colorScheme: scheme }); await page.goto(url); await page.getByText('просит доступ').waitFor(); await shot(`consent-${name}`) }
  await page.getByRole('button', { name: 'Отказать' }).click(); assert.doesNotMatch(await again, /Authenticated with/); step('refused: not signed in')
  await page.goto(url.replace(/client_id=[^&]+/, 'client_id=x')); await page.getByText('Не получилось подключить').waitFor(); await shot('broken')
  await page.emulateMedia({ colorScheme: 'dark' }); await page.setViewportSize({ width: 390, height: 844 }); await connectors().catch(() => {}); await shot('page-phone')
} catch (e) { await shot('failed'); console.error(e); console.error('the page:', page.url().replace(/\?.*/, '')); process.exitCode = 1 }
finally { await browser.close(); model.close(); model.closeAllConnections(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)); rmSync(tmp, { recursive: true, force: true }) }
