/**
 * Runtimes with a container as the other machine, no model is called: the real install command
 * from the window, a sign-in that is missing, the machine's card, a task done there by an agent chosen in the interface,
 * a lost connection, a task that waits and is taken here, and the disconnecting.
 * Run: node e2e/walk-runtimes.ts <folder for screenshots>   (WALK_IMAGE: an image with node, git and curl)
 */
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], IMAGE = process.env.WALK_IMAGE ?? 'metaframe/agent-tools:alpha', BOX = `sdlc-walk-runtime-${process.pid}`
const WEB = 5391, API = 5392, BASE = `http://127.0.0.1:${WEB}`
const box = (...a: string[]) => execFileSync('docker', ['exec', BOX, ...a], { encoding: 'utf8' })
// a stand-in for the engine: what it does is seen in the task's folder here afterwards
const bin = mkdtempSync(join(tmpdir(), 'sdlc-walk-bin-')); chmodSync(bin, 0o755)
for (const f of ['fake-claude.mjs', 'mcp-answer.ts']) cpSync(join(root, 'server/test', f), join(bin, f))
writeFileSync(join(bin, 'claude'), `#!/bin/sh
case $1 in --version) echo '2.1.346 (Claude Code)'; exit;; auth) [ "$2" = login ] && { echo 'visit: https://claude.ai/oauth/authorize?code=true&client_id=fake'; read c; case $c in good#*) touch /tmp/login; exit;; esac; echo 'Invalid code'; exit 1; }; [ -e /tmp/login ] && echo '{"loggedIn": true, "subscriptionType": "max"}' || { echo '{"loggedIn": false}'; exit 1; }; exit;; esac
while [ -e /tmp/hold ]; do sleep .1; done
hostname >where.txt; sed -i 's/a - b/a + b/' add.js; git commit -qam 'add() adds'; echo 'not committed' >draft.txt
export FAKE_SAY='{"Задача":"Сделано в контейнере"}'; exec node /their-bin/fake-claude.mjs "$@"
`); chmodSync(join(bin, 'claude'), 0o755)
writeFileSync(join(bin, 'codex'), `#!/bin/sh\n[ "$1" = --version ] && echo 'codex-cli 0.177.4' || { [ -e /tmp/login-codex ] && echo 'Logged in using ChatGPT' || { echo 'Not logged in'; exit 1; }; }\n`); chmodSync(join(bin, 'codex'), 0o755)
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(API), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_RUNTIME_SILENT_MS: '4000' }, stdio: ['ignore', 'pipe', 'inherit'] })
let said = ''
await new Promise<void>((ok, no) => { walk.stdout.on('data', d => { said += d; if (said.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(said))) })
const repo = /repo=(\S+)/.exec(said)![1], data = /data=(\S+)/.exec(said)![1]
execFileSync('docker', ['run', '-d', '--rm', '--name', BOX, '--hostname', 'second-machine', '--network', 'host', '-v', `${bin}:/their-bin:ro`, '-e', 'PATH=/their-bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', '-e', 'SDLC_PASS_ENV=FAKE_', '--entrypoint', 'sleep', IMAGE, 'infinity'])
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, body: unknown) => { const r = await page.request.post(BASE + path, { data: body, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = async (table: string, doc: { id: string } & Record<string, unknown>) => { const r = await post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] }); assert.ok(r.ok, JSON.stringify(r)) }
const snap = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables
const task = async (id: string) => (await snap()).tasks.find((t: { id: string }) => t.id === id)
const until = async (f: () => Promise<unknown>, what: string) => { for (let i = 0; i < 150; i++) { if (await f()) return; await page.waitForTimeout(200) } throw new Error(`timed out: ${what}\n${box('sh', '-c', 'cat ~/.sdlc-runtime/log || true')}`) }
const shot = async (name: string) => { await page.waitForTimeout(400); if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const start = () => execFileSync('docker', ['exec', '-d', BOX, 'sh', '-c', 'sh ~/.sdlc-runtime/run.sh >>~/.sdlc-runtime/log 2>&1'])
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: ['Read', 'Edit', 'Bash'], systemPrompt: '', lifetime: 'task', permissions: 'auto', createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, d: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data: d })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })], edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('agents', { id: 'a2', orgId: 'o1', name: 'checker', engine: 'codex', model: 'gpt-5.5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', createdAt: 2 })
  // the page: this computer is there at once; the window gives the command, the container runs it and comes by itself
  await page.goto(BASE); await page.evaluate(() => localStorage.setItem('view', 'runtimes')); await page.reload()
  await page.locator('[data-runtime="Этот компьютер"]').getByText('Claude Code').waitFor(); await shot('1-this-computer')
  const kind = (name: string) => page.getByRole('dialog').getByRole('radio', { name })   // at localhost the container is chosen first
  assert.equal(await page.getByText('Подключите свой первый').count(), 0, 'this computer is connected')
  await page.getByRole('button', { name: 'Подключить', exact: true }).click(); assert.equal(await kind('Контейнер здесь').getAttribute('aria-checked'), 'true')
  await kind('Другой компьютер').click(); await page.getByText('Дайте доске адрес в сети').waitFor(); await shot('2-only-here'); await kind('Контейнер здесь').click()
  await page.locator('[data-command]').filter({ hasText: 'curl' }).waitFor(); const command = await page.locator('[data-command]').innerText(); await shot('2-command')
  assert.match(command, /\/box \| sh$/); console.log(box('sh', '-c', command.replace('/box |', ' |')))   // this container is made already: only the machine's own part
  // the sign-in from the same window: a wrong code, then the right one; with one engine signed in only its agents can be put here
  const signIn = page.getByRole('dialog', { name: /^Вход на/ }), enter = page.locator('[data-tool="claude-code"]').getByRole('button', { name: 'Войти' })
  await enter.click(); await signIn.getByLabel('Код со страницы').fill('bad#123456'); await signIn.getByRole('button', { name: 'Войти' }).click(); await signIn.getByText('Код не подошёл').waitFor(); await shot('3-wrong-code')
  await signIn.getByRole('button', { name: 'Начать заново' }).click(); await signIn.getByLabel('Код со страницы').fill('good#123456'); await signIn.getByRole('button', { name: 'Войти' }).click(); await signIn.waitFor({ state: 'detached' })
  await page.getByText('✓ готов').waitFor(); await shot('3-one-signed-in'); await page.getByRole('button', { name: 'Дальше' }).click()
  await page.getByText('нет входа в Codex').waitFor(); assert.equal(await page.getByRole('switch', { name: 'checker' }).count(), 0); assert.equal(await page.getByRole('switch', { name: 'dev' }).count(), 1); await shot('3-ready')
  await page.getByRole('button', { name: 'Готово' }).click()
  const rt = (await snap()).runtimes[0]; assert.equal(rt.box, true)
  // made the default with one engine signed in, it takes that engine's agents only; the other stays here, and its page says so
  const card = page.locator('[data-card="Контейнер"]').locator('xpath=..'), byDefault = page.getByRole('switch', { name: 'По умолчанию для агентов' }), codexIn = async () => (await snap()).runtimes[0].engines[1].login
  await page.locator('[data-runtime="Контейнер"]').click(); await byDefault.click(); await card.getByLabel('Убрать dev').waitFor(); assert.equal(await card.getByLabel('Убрать checker').count(), 0); await shot('3-default')
  const placeFact = (name: string, place: string) => page.getByText(name, { exact: true }).first().click().then(() => page.getByRole('button', { name: `Где работает ${place}` }).waitFor())
  await page.evaluate(() => localStorage.setItem('view', 'agents')); await page.reload(); await placeFact('dev', 'Контейнер'); await placeFact('checker', 'Этот компьютер'); await shot('3-default-checker')
  box('touch', '/tmp/login-codex'); await until(codexIn, 'signed in to Codex too'); await placeFact('checker', 'Контейнер')
  await page.evaluate(() => localStorage.setItem('view', 'runtimes')); await page.reload(); await page.locator('[data-runtime="Контейнер"]').click(); await byDefault.click(); await until(async () => !(await snap()).orgs[0].runtime, 'no default'); await page.keyboard.press('Escape')
  // its card: another name, a pause and back
  const runtime = async () => (await snap()).runtimes[0]
  await page.locator('[data-runtime="Контейнер"]').click(); await page.getByRole('button', { name: 'Пауза' }).click(); await page.locator('[data-runtime="Контейнер"]').getByText('на паузе').waitFor(); assert.equal((await runtime()).paused, true); await shot('3-paused')
  await page.getByRole('button', { name: 'Продолжить' }).click(); await until(async () => !(await runtime()).paused, 'goes on')
  const menu = (item: string) => page.locator('[data-card]').getByTitle('Действия').first().click().then(() => page.getByText(item, { exact: true }).last().click())
  await menu('Переименовать'); await page.getByLabel('Название').last().fill('second-machine'); await page.getByRole('button', { name: 'Сохранить' }).click(); await page.locator('[data-card="second-machine"]').waitFor(); await shot('3-card')
  // the agent's runtime is chosen on its page
  await page.evaluate(() => localStorage.setItem('view', 'agents')); await page.reload(); await page.getByText('dev', { exact: true }).first().click()
  // its engines and models are that machine's: this organization has no subscription at all, and both can be taken
  const row = (label: string) => page.getByText(label, { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"mx-3")][1]').getByRole('button').first()
  const pick = async (label: string, option: string) => { await row(label).click(); await page.waitForTimeout(200); await shot(`4-pick-${label}-${option}`); await page.getByText(option, { exact: true }).last().click() }
  const agent = async () => (await snap()).agents.find((a: { id: string }) => a.id === 'a1')
  await pick('Где работает', 'second-machine'); await until(async () => (await agent()).environment === rt.id, 'the choice is saved'); await shot('4-agent')
  await pick('Движок', 'Codex'); await until(async () => (await agent()).engine === 'codex' && /^gpt/.test((await agent()).model), 'Codex with a model of its own')
  await pick('Модель', 'gpt-5.6-luna'); await until(async () => (await agent()).model === 'gpt-5.6-luna', 'another model'); await shot('4-codex')
  assert.equal(await page.getByText('Добавить подписку').count(), 0)
  // back on this computer: the account here has another model only, so the agent gets that one
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'OPENAI_KEY', value: 'sk-walk', scope: 'org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Здешняя', provider: 'openai', kind: 'api', secretName: 'OPENAI_KEY', models: ['gpt-5.5'], createdAt: 1 }); await page.waitForTimeout(500)
  await pick('Где работает', 'Этот компьютер'); await until(async () => { const a = await agent(); return a.environment === 'server' && a.subscriptionId === 's1' && a.model === 'gpt-5.5' }, 'the account here and its model'); await shot('4-back')
  await row('Модель').click(); assert.equal(await page.getByText('Нет в подписке').count(), 0); await page.keyboard.press('Escape')
  await pick('Где работает', 'second-machine'); await pick('Модель', 'gpt-5.6-luna'); await until(async () => (await agent()).model === 'gpt-5.6-luna', 'there again')
  await pick('Где работает', 'Этот компьютер'); await until(async () => (await agent()).model === 'gpt-5.5', 'the model changes also when the account is chosen already')
  await pick('Где работает', 'second-machine'); await until(async () => (await agent()).environment === rt.id, 'there')
  await pick('Движок', 'Claude Code'); await until(async () => (await agent()).engine === 'claude-code' && /^claude/.test((await agent()).model), 'Claude Code again')
  // a task, cut in the middle: the network of the other machine's program goes, its engine stays at work
  const add = async (id: string, key: number, title: string) => { await post('/api/ops', { client: 'e2e', ops: [{ table: 'tasks', op: 'put', id, doc: { id, projectId: 'p1', flowId: 'f1', key, title, hold: true, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key } }] }) }
  await add('t0', 1, `Код ${repo}`)
  box('touch', '/tmp/hold')
  await add('t1', 2, 'Починить add()')
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(join(data, 'sdlc.db')); db.exec('PRAGMA busy_timeout=5000')
  db.prepare(`UPDATE docs SET data = json_set(data, '$.repo', ?) WHERE tbl = 'tasks' AND id = 't1'`).run(repo); db.close()   // only an agent or a chat names a new repository
  await post('/api/tasks/t1/start', {})
  await until(async () => box('sh', '-c', 'ls ~/.sdlc-runtime/live/*/pid 2>/dev/null || true').trim(), 'at work there')
  await page.evaluate(() => localStorage.setItem('view', 'runtimes')); await page.reload(); await page.locator('[data-runtime="second-machine"]').getByText('Починить add()').waitFor(); await page.locator('[data-runtime="second-machine"]').click(); await shot('5-at-work'); await page.keyboard.press('Escape')
  box('sh', '-c', 'for p in /proc/[0-9]*; do c=$(tr "\\0" " " <$p/cmdline 2>/dev/null) || continue; case $c in *run.sh*|*"runtime-agent.ts run"*) [ ${p#/proc/} = $$ ] || kill -9 ${p#/proc/} 2>/dev/null;; esac; done; true')
  await page.locator('[data-runtime="second-machine"]').getByText('Нет связи').waitFor(); await shot('6-connection-lost'); assert.equal((await task('t1')).state, 'running')
  await add('t2', 3, 'Задача, пока связи нет'); await post('/api/tasks/t2/start', {})
  await until(async () => (await task('t2')).agentRun?.wait?.reason === 'offline', 'it waits')
  await page.goto(`${BASE}/#/cycle/f1`); await page.getByRole('button', { name: 'Доска' }).click(); await page.getByText('Ждёт: second-machine не на связи').first().waitFor(); await page.locator('[data-lost]').first().waitFor()
  await page.locator('.lost-edge').getByTitle('Нет связи').waitFor(); await page.locator('.wait-edge').getByTitle('Ждёт рантайм').waitFor(); await shot('7-waits')
  await page.evaluate(() => { location.hash = '#/task/TIN-2' }); await page.getByRole('button', { name: 'Выполнить здесь' }).first().waitFor(); await shot('7-lost-task')
  // the task that waits goes here by one press, and back to its agent's machine from its route
  await page.evaluate(() => { location.hash = '#/task/TIN-3' }); await page.locator('[data-testid="now"]').getByText('Ждёт: second-machine не на связи').waitFor(); await shot('7-waits-task')
  await page.locator('[data-testid="now"]').getByRole('button', { name: 'Выполнить здесь' }).click(); await until(async () => { const t = await task('t2'); return t.runtime === 'server' && t.agentRun?.wait?.reason !== 'offline' }, 'taken here')
  const where = page.getByRole('group', { name: 'Где работает' }).getByRole('button').first(); await where.click(); await shot('7-where'); await page.getByText('Как у агента: second-machine').click()
  await until(async () => { const t = await task('t2'); return !t.runtime && t.agentRun?.wait?.reason === 'offline' }, 'back to its agent\'s machine')
  box('rm', '/tmp/hold'); await until(async () => box('sh', '-c', 'cat ~/.sdlc-runtime/live/*/out').includes('"type":"result"'), 'the engine answered with nobody there')
  assert.equal((await task('t1')).state, 'running')
  start()
  await until(async () => (await task('t1')).stepId === 'done' && (await task('t2')).stepId === 'done', 'both done')
  const wt = join(data, 'worktrees', 't1'), t1 = await task('t1'), runs = (await snap()).runs.filter((r: { taskId: string }) => r.taskId === 't1')
  assert.deepEqual([runs.length, runs[0].status, t1.comments.length, t1.comments[0].text], [1, 'ok', 1, 'Сделано в контейнере'])
  assert.match(readFileSync(join(wt, 'add.js'), 'utf8'), /a \+ b/); assert.equal(readFileSync(join(wt, 'draft.txt'), 'utf8'), 'not committed\n'); assert.equal(readFileSync(join(wt, 'where.txt'), 'utf8'), 'second-machine\n')
  assert.equal(execFileSync('git', ['-C', wt, 'log', '-1', '--format=%s'], { encoding: 'utf8' }), 'add() adds\n')
  await page.evaluate(() => { location.hash = '#/task/TIN-2' }); await page.getByText('Сделано в контейнере').first().waitFor(); await shot('8-done')
  await page.evaluate(() => { localStorage.setItem('view', 'runtimes'); location.hash = '' }); await page.reload(); await page.setViewportSize({ width: 390, height: 844 }); await page.locator('[data-runtime="second-machine"]').waitFor(); await shot('9-phone')
  await page.locator('[data-runtime="second-machine"]').click(); await shot('9-phone-card'); await menu('Отключить'); await page.getByText('Агенты: 1').waitFor(); await shot('9-disconnect')
  await page.getByRole('dialog').getByRole('button', { name: 'Отключить' }).click(); await until(async () => !(await snap()).runtimes.length && (await agent()).environment === 'server', 'the machine is gone, its agent is here'); await shot('9-gone')
  console.log('WALK_OK')
} catch (e) { await shot('error'); throw e } finally {
  await browser.close(); execFileSync('docker', ['rm', '-f', BOX], { stdio: 'ignore' })
  const gone = new Promise(r => walk.once('exit', r)); walk.kill('SIGTERM'); await gone; rmSync(bin, { recursive: true, force: true })
}
