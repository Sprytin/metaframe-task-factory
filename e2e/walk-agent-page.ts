/**
 * A quick walk on a walk-env of its own, no model is called, at 1440 and 390 px: what can be taken in an agent (engine,
 * account, model), who has a connector, every way out of a task's page, and the demo organization beside a clean one.
 * Run: node e2e/walk-agent-page.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5391, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5392', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
let page: Page, width = 0
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${width}-${name}.png`) }) }
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = async (table: string, doc: { id: string } & Record<string, unknown>) => { const r = await post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] }); assert.deepEqual(r.failed ?? [], [], `${table} ${doc.id}`) }
const tables = async () => (await (await page.request.get(BASE + '/api/snapshot')).json()).tables
const agent = async (id: string) => (await tables()).agents.find((a: { id: string }) => a.id === id)
const until = async (f: () => Promise<boolean>, what: string) => { for (let i = 0; i < 40; i++) { if (await f()) return; await page.waitForTimeout(150) } assert.fail(what) }

async function agents() {
  await page.goto('about:blank'); await page.goto(BASE); await page.locator('button', { hasText: 'Агенты' }).or(page.getByTitle('Агенты')).first().click()
  const row = async (label: string) => page.locator('div.mx-3', { has: page.getByText(label, { exact: true }) }).locator('button[aria-haspopup=listbox]').first().click()
  const option = (name: string | RegExp) => page.getByRole('option', { name })
  await page.getByText('dev', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Промпт', exact: true }).click(); await page.getByText('Задайте роль и инструкции агенту.', { exact: true }).waitFor()
  assert.equal(await page.getByText('Пишите, кто агент').count(), 0); await shot('prompt')
  await page.getByRole('button', { name: 'Обзор', exact: true }).click()
  // Codex has no signed-in account: grey, with the reason, and a click takes nothing
  await row('Движок')
  assert.equal(await option(/Codex/).getAttribute('aria-disabled'), 'true'); await option(/Codex.*Сначала добавьте подписку/).waitFor(); await shot('engine')
  await option(/Codex/).click({ force: true }); assert.equal((await agent('a1')).engine, 'claude-code')
  await page.keyboard.press('Escape')
  // the pool's OpenAI models are not in Claude Code's list
  await row('Модель'); await option(/Opus/).first().waitFor()
  assert.equal(await option(/gpt/i).count(), 0); await shot('model'); await option(/Opus/).first().click()
  await until(async () => /opus/.test((await agent('a1')).model), 'the model is saved')
  await row('Движок'); await page.getByRole('button', { name: 'Добавить подписку' }).click()
  await page.getByText('ChatGPT', { exact: true }).first().waitFor(); await shot('subs')
  // with a key for OpenAI, Codex opens, and the model goes over with it in one write
  await put('secrets', { id: 'k2', orgId: 'o1', name: 'OPENAI', value: 'sk-test-000000000000', scope: 'org', createdAt: 1 })
  await page.locator('button', { hasText: 'Агенты' }).or(page.getByTitle('Агенты')).first().click(); await page.getByText('dev', { exact: true }).first().click()
  await row('Движок'); await until(async () => await option(/Codex/).getAttribute('aria-disabled') === null, 'Codex opens'); await option(/Codex/).click()
  await until(async () => { const a = await agent('a1'); return a.engine === 'codex' && /^gpt/.test(a.model) }, 'engine and model change together'); await shot('codex')
  if (width < 640) { await page.getByText('Рассуждение').scrollIntoViewIfNeeded(); await page.mouse.move(200, 600); await page.mouse.wheel(0, 400); await page.waitForTimeout(400); await shot('codex-2') }
  // The two runtimes have no engine in common. Only a complete pair is selectable in either direction.
  const connect = async (host: string, engine: string, login = true) => {
    const { code } = await post('/api/orgs/o1/runtimes', {})
    return post('/api/runtime/join', { code, host, root: '/tmp/runtime', url: BASE, engines: [{ engine, version: '1.0', login }] })
  }
  const agy = await connect('Google', 'antigravity'), codex = await connect('Worker', 'codex'), out = await connect('SignedOut', 'codex', false)
  await row('Движок'); await option(/Antigravity.*Google/).click()
  await until(async () => (await agent('a1')).environment === agy.id, 'Antigravity on Google')
  await row('Движок'); await option(/Codex.*Worker/).waitFor()
  assert.equal(await option(/Codex.*SignedOut/).count(), 0)
  await option(/Codex.*Worker/).click()
  await until(async () => { const a = await agent('a1'); return a.environment === codex.id && a.engine === 'codex' && /^gpt/.test(a.model) }, 'back to Codex on Worker')
  await row('Движок'); await option(/Claude Code.*Этот компьютер/).click()
  await until(async () => { const a = await agent('a1'); return a.environment === 'server' && a.engine === 'claude-code' && /^claude/.test(a.model) }, 'back to the local account')
  for (const r of [agy, codex, out]) assert.ok((await page.request.delete(BASE + '/api/runtimes/' + r.id, { data: {}, headers: { 'x-sdlc': '1' } })).ok())
  await post('/api/ops', { client: 'e2e', ops: [{ table: 'agents', op: 'patch', id: 'a1', changes: { engine: 'claude-code', model: 'claude-haiku-5-5' }, unset: ['environment'] }, { table: 'secrets', op: 'delete', id: 'k2' }] })
}

/** An agent saved with an impossible pair says so and keeps it until a working model is taken. */
async function oldAgent() {
  await page.goto(BASE); await page.getByTitle('Агенты').or(page.locator('button', { hasText: 'Агенты' })).first().click(); await page.getByText('old', { exact: true }).first().click()
  await page.getByText(/не работает с Claude Code: выберите другую модель/).waitFor(); await page.waitForTimeout(300); await shot('old')
  if (width < 640) { await page.getByRole('button', { name: 'Агенты', exact: true }).last().click(); await page.getByText('Новый агент').first().waitFor() }
  assert.equal((await agent('a0')).model, 'gpt-5.5')
}

/** A connector's page names who has it: the builtin one is every agent's, another only of those who took it. */
async function connectors() {
  await page.goto(BASE); await page.locator('button', { hasText: 'Скиллы' }).first().click(); await page.getByText('Коннекторы', { exact: true }).click()
  const stage = page.locator('.stage-body')   // App keeps hidden copies of the pages beside it
  const used = stage.locator('h2', { hasText: 'Подключён у агентов' }).locator('xpath=following-sibling::*[1]')
  for (const [name, who] of [['sdlc', null], ['github', ['dev']], ['idle', []]] as const) {
    await stage.locator('button', { hasText: new RegExp(`^${name}`) }).click(); await stage.locator('h1', { hasText: name }).waitFor(); await shot(`connector-${name}`)
    if (!who) assert.equal(await used.count(), 0, 'the built-in connector has no per-agent list')
    else if (who.length) assert.deepEqual((await used.locator('> span').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').replace(/^\W+/, '')).sort(), who.map(a => `${a} все методы`), name)
    else assert.equal(await used.innerText(), 'Ни у кого')
  }
}

async function taskPage() {
  const seg = (name: string) => page.locator('button:not([title])', { hasText: new RegExp(`^${name}$`) }).first()
  const card = page.locator('.task-row', { hasText: 'Поправить Tab' }), full = page.locator('.task-page')
  const open = async () => {
    await page.goto('about:blank'); await page.goto(`${BASE}/#/cycle/f1`); await seg('Доска').click(); await card.click()
    await page.getByTitle(/страниц/i).first().click(); await full.waitFor(); assert.match(page.url(), /#\/task\/TIN-1$/)
  }
  const board = async (how: string) => { await card.waitFor().catch(() => assert.fail(`${how}: no board`)); assert.equal(await full.count(), 0, how); assert.doesNotMatch(page.url(), /#\/task\//, how) }
  const back = page.getByTitle('Вернуться (Esc)')
  await open(); await page.getByTitle('Удалить задачу').click({ trial: true }); await shot('page'); await back.click(); await board('the button'); await shot('board')
  await open(); await page.keyboard.press('Escape'); await board('Esc')
  await open(); await page.goBack(); await board('Back')
  await open(); await seg('Доска').click(); await board('the switch')
  await open(); await seg('Схема').click(); await full.waitFor({ state: 'detached' }); await seg('Доска').click(); await board('through the scheme')
  await open(); await seg('Список').click(); await full.waitFor({ state: 'detached' }); await page.getByText('Поправить Tab').first().waitFor(); await seg('Доска').click(); await board('through the list')
  await open(); await full.locator('textarea, [contenteditable=true]').last().click(); await page.keyboard.press('Escape'); assert.equal(await full.count(), 1, 'the first Esc only leaves the field')
  await page.keyboard.press('Escape'); await board('Esc from a field')
  await open(); await page.getByTitle('Удалить задачу').click(); await page.getByRole('dialog').waitFor(); await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' }); assert.equal(await full.count(), 1, 'Esc closes the alert alone')
  if (width > 640) for (const name of ['Разработка', 'Без кода']) {
    await open(); await page.locator('button[data-row]', { hasText: name }).click(); await full.waitFor({ state: 'detached' })
    await page.locator('button[data-row]', { hasText: 'Разработка' }).click(); await board(`the sidebar, ${name}`)
  }
  await open(); await page.reload(); await full.waitFor(); await back.click(); await board('after a reload')
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/t1`); await full.waitFor(); await back.click(); await board('a direct link')
}

async function demo() {
  const menu = async (item: string | RegExp) => { await page.getByRole('button', { name: /^Организация:/ }).click(); await page.getByRole('menuitem', { name: item }).click() }
  await page.goto('about:blank'); await page.goto(BASE)
  await menu('Настройки организации'); await page.waitForTimeout(400); assert.equal(await page.getByText(/демо/i).count(), 0, 'no demo rows in the settings'); await shot('settings')
  await page.goto(BASE); await page.getByRole('button', { name: /^Организация:/ }).click(); await page.getByRole('menuitem', { name: /Демо-организация/ }).waitFor(); await shot('switcher'); await page.keyboard.press('Escape')
  const before = await tables()
  await menu(/Демо-организация/)
  await until(async () => (await tables()).tasks.filter((t: { sample?: boolean }) => t.sample).length > 5, 'sample tasks')
  await page.waitForTimeout(1200); assert.equal(await page.getByText('Владение и выход').count(), 0, 'it opens on its work'); await shot('demo-open')
  await page.locator('button[data-row]', { hasText: 'Разработка' }).click(); await page.locator('button', { hasText: /^Доска$/ }).first().click(); await page.locator('.task-row').first().waitFor(); await page.waitForTimeout(500); await shot('demo')
  const t = await tables(), org = t.orgs.filter((o: { demo?: boolean }) => o.demo)
  assert.equal(org.length, 1)
  for (const k of ['projects', 'agents', 'subscriptions', 'secrets', 'skills']) assert.deepEqual(t[k].filter((d: { orgId: string }) => d.orgId === 'o1').map((d: { id: string }) => d.id), before[k].map((d: { id: string }) => d.id), `${k} of the other organization`)
  assert.equal(t.subscriptions.filter((s: { orgId: string }) => s.orgId === org[0].id).every((s: { demo?: boolean; limit5h?: number }) => s.demo && s.limit5h), true)
  await page.locator('button', { hasText: 'Подписки' }).or(page.getByTitle('Подписки')).first().click(); await page.getByText('Пример').first().waitFor(); await shot('demo-subs')
  await page.reload(); await page.waitForTimeout(800); await page.getByRole('button', { name: /^Организация:/ }).click()
  assert.equal(await page.getByRole('menuitem', { name: /Демо-организация/ }).count(), 0, 'one demo organization, now in the list'); await shot('switcher-2')
}

try {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    width = w; page = await browser.newPage({ locale: 'ru-RU', viewport: { width: w, height: h }, colorScheme: 'dark' })
    page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(8000)
    if (w === 1440) {
      await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
      await put('orgs', { id: 'o1', name: 'Моя', createdAt: 1 })
      await put('secrets', { id: 'k1', orgId: 'o1', name: 'ANTHROPIC', value: 'sk-test-111111111111', scope: 'org', createdAt: 1 })
      await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'api', secretName: 'ANTHROPIC', models: ['claude-opus-5-5', 'claude-haiku-5-5'], createdAt: 1 })
      await put('subscriptions', { id: 's2', orgId: 'o1', name: 'ChatGPT', provider: 'openai', kind: 'api', secretName: 'OPENAI', models: ['gpt-5.5'], createdAt: 2 })
      await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1', 's2'], strategy: 'most-left', slots: 2 })
      await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: ['github'], tools: [], systemPrompt: '', lifetime: 'task', createdAt: 1 })
      await put('agents', { id: 'a0', orgId: 'o1', name: 'old', model: 'gpt-5.5', subscriptionId: 's1', skills: [], mcp: [], tools: [], createdAt: 2 })   // saved before the rule
      for (const name of ['github', 'idle']) await put('connectors', { id: name, orgId: 'o1', name, transport: 'stdio', command: 'true', createdAt: 1 })
      await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
      const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
      for (const [id, name] of [['f1', 'Разработка'], ['f2', 'Без кода']]) await put('flows', { id, projectId: 'p1', name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
        nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
        edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
      await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Поправить Tab', stepId: 'work', state: 'queued', sample: true /* no agent runs it */, priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
    } else await post('/api/auth/login', { email: 'e2e@example.com', password: 'e2e-password-1' })
    if (w === 1440) await connectors()
    await agents(); await oldAgent(); await taskPage()
    if (w === 1440) await demo()
    else {
      await page.goto(BASE); await page.getByRole('button', { name: /^Организация:/ }).click(); await shot('switcher'); await page.getByRole('menuitemradio', { name: /Демо/ }).click()
      await page.getByTitle('Подписки').first().click(); await page.getByText('Пример').first().waitFor(); await shot('demo-subs')
      await page.getByTitle(/Разработка$/).first().click(); await page.locator('button', { hasText: /^Доска$/ }).first().click(); await page.locator('.task-row').first().waitFor(); await page.waitForTimeout(500); await shot('demo')
    }
    assert.equal((await tables()).runs.filter((r: { orgId: string }) => r.orgId === 'o1').length, 0, 'nothing ran')
    console.log(w, 'ok'); await page.close()
  }
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
