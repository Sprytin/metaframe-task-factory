/**
 * A new organization starts with no subscription, on a walk-env of its own with stub engines, no model is called:
 * the onboarding goes from nothing to a sign-in and the agents get it; a reload while the manager makes the first task; the empty screen; a started task leads to connect.
 * Run: node e2e/walk-first-sub.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5443, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5444', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), SDLC_CODEX_BIN: join(root, 'server/test/fake-codex.mjs'), SDLC_AGY_BIN: join(root, 'server/test/fake-google.mjs'),
  SDLC_PASS_ENV: 'FAKE_', FAKE_PM_FILE: '/dev/null', FAKE_PM: JSON.stringify([['sleep', { ms: 6000 }], ['task_create', { title: 'Статья от менеджера', start: true }]]) }
delete env.SDLC_SERVER_LOGIN
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 760 }, colorScheme: 'dark', deviceScaleFactor: 2 })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(8_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
type Doc = Record<string, unknown> & { id: string }
const all = async (): Promise<Record<string, Doc[]>> => await page.evaluate(async () => {
  const { db } = await import('/src/db.ts' as string); const o: Record<string, unknown[]> = {}
  for (const t of ['orgs', 'agents', 'subscriptions', 'pools', 'flows', 'tasks', 'secrets']) o[t] = await db[t].toArray(); return o
}) as Record<string, Doc[]>
/** The engines on offer: the name, what is under it, the buttons. */
const offers = (at: Page | Locator) => at.getByRole('group', { name: /^(Claude|ChatGPT|Google)$/ }).evaluateAll(l => l.map(e => (e as HTMLElement).innerText.split('\n').filter(t => /\p{L}/u.test(t))))
const until = async <T>(fn: () => Promise<T | undefined | false>) => { for (let i = 0; i < 60; i++) { const r = await fn(); if (r) return r; await page.waitForTimeout(200) } throw new Error('timed out') }
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'Аня', password: 'e2e-password-1' })
  await page.goto(BASE)
  // the onboarding: the agents are there, a subscription is not
  await page.getByLabel('Название организации').waitFor(); await page.getByRole('button', { name: 'Продолжить' }).click()
  await page.getByRole('button', { name: 'Войти' }).nth(1).waitFor(); await page.waitForTimeout(600); await shot('onboarding-empty')
  const list = await offers(page)
  assert.deepEqual(list, [['Claude', 'Подписка Pro или Max', 'Ключ', 'Войти'], ['ChatGPT', 'Подписка Plus или Pro', 'Ключ', 'Войти'], ['Google', 'Подписка AI Pro или Ultra', 'Войти']])
  let d = await all(); const org = d.orgs[0].id
  assert.deepEqual([d.subscriptions.length, d.pools.length], [0, 0]); assert.ok(d.agents.length >= 5 && d.agents.every(a => !a.subscriptionId))
  assert.ok(await page.getByRole('button', { name: 'Продолжить' }).isDisabled())
  // a sign-in opened and closed leaves nothing
  await page.getByRole('button', { name: 'Войти' }).first().click(); await page.getByLabel('Код со страницы').waitFor(); await page.keyboard.press('Escape'); assert.equal((await all()).subscriptions.length, 0)
  await page.getByRole('button', { name: 'Войти' }).first().click(); await page.getByLabel('Код со страницы').fill('good#anya')
  await page.getByRole('dialog').getByRole('button', { name: 'Войти' }).click(); await page.getByText('Аккаунт подключён').waitFor(); await page.getByRole('button', { name: 'Готово' }).click()
  await page.getByText('Вход выполнен').first().waitFor(); await shot('onboarding-signed-in')
  d = await until(async () => { const x = await all(); return x.agents.every(a => a.subscriptionId) && x })
  assert.equal(d.subscriptions.length, 1); assert.ok(d.agents.every(a => a.subscriptionId === d.subscriptions[0].id && a.engine === 'claude-code'))
  assert.deepEqual(d.pools.map(p => [p.name, p.members]), [['Основной', [d.subscriptions[0].id]]])
  // Google signs in there too; ChatGPT takes a key, and a changed key replaces it
  const row = (name: string) => page.getByRole('group', { name, exact: true })
  await row('Google').getByRole('button', { name: 'Войти' }).click(); await page.getByLabel('Код со страницы').fill('google-code')
  await page.getByRole('dialog').getByRole('button', { name: 'Войти' }).click(); await page.getByRole('button', { name: 'Готово' }).click()
  await row('Google').getByText('Вход выполнен').waitFor()
  for (const [name, button] of [['ChatGPT', 'Ключ'], ['OpenAI API', 'Сменить ключ']]) {
    await row(name).getByRole('button', { name: button }).click(); await page.getByLabel('Ключ OpenAI API').fill('sk-e2e'); await shot(`onboarding-key-${name}`)
    await page.getByRole('button', { name: 'Подключить' }).click(); await page.getByRole('button', { name: 'Готово' }).click(); await row('OpenAI API').getByText('Работает по ключу').waitFor()
  }
  assert.equal(await page.getByText('Google', { exact: true }).count(), 2)   // its row and the picture of the organization beside it
  await shot('onboarding-all')
  d = await all(); assert.deepEqual(d.subscriptions.map(s => [s.provider, s.kind].join()).sort(), ['anthropic,plan', 'google,plan', 'openai,api']); assert.deepEqual(d.secrets.map(s => s.name), ['OPENAI_API_KEY'])
  await page.getByRole('button', { name: 'Продолжить' }).click(); await page.getByText('Этот компьютер').waitFor()
  // the page is reloaded while the manager makes the first task: the work is seen, nothing is sent twice, its task opens
  for (const name of ['Дальше', 'Взять готовый цикл', 'Пропустить']) await page.getByRole('button', { name, exact: true }).click()
  let asked = 0; page.on('request', r => { if (r.method() === 'POST' && /\/pm$/.test(r.url())) asked++ })
  const field = page.getByLabel('Задача', { exact: true }), making = page.getByRole('status').filter({ hasText: 'Создаю первую задачу…' })
  await field.fill('Первая статья\nпро кроссовки'); await field.press('Enter'); await making.waitFor(); await page.waitForTimeout(1000)
  await page.reload(); await making.waitFor(); await page.getByText('про кроссовки').waitFor(); assert.equal(await field.count(), 0); await page.waitForTimeout(700); await shot('first-task-reload')
  await page.getByRole('dialog').or(page.getByRole('complementary')).getByText('Статья от менеджера').first().waitFor({ timeout: 15_000 }); await shot('first-task-open')
  assert.deepEqual([(await all()).tasks.map(t => t.title), asked, await page.evaluate(() => localStorage.getItem('onboarding'))], [['Статья от менеджера'], 1, null])
  console.log('onboarding ok', org)

  // another organization, left without one: a started task says it and leads to the empty screen
  const at = { createdAt: 1 }
  await put('orgs', { id: 'o2', name: 'Студия Ани', ...at }); await put('projects', { id: 'p2', orgId: 'o2', name: 'Сайт', key: 'SIT', ...at })
  await put('agents', { id: 'a2', orgId: 'o2', name: 'dev', engine: 'claude-code', model: 'claude-opus-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], ...at })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f2', projectId: 'p2', name: 'Разработка', color: '#0a84ff', order: 0, ...at, updatedAt: 1, nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })], edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('tasks', { id: 't2', projectId: 'p2', flowId: 'f2', key: 1, title: 'Собрать страницу с ценами', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, ...at, updatedAt: 1 })
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/onboard/i.test(k)) localStorage.removeItem(k); localStorage.setItem('orgId', 'o2'); localStorage.setItem('projectId', 'p2') })
  await page.goto(`${BASE}/#/cycle/f2`); await page.reload(); await page.getByRole('button', { name: 'Доска' }).click()
  const col = page.locator('[data-drop="work"]'); await col.getByText('Нет подписки').waitFor(); await shot('task-no-subscription')
  await col.getByRole('button', { name: 'Подключить' }).click()
  const main = page.getByRole('main'); await main.getByText('Подписок пока нет').waitFor(); await page.waitForTimeout(500); await shot('subscriptions-empty')
  const go = main.getByRole('button', { name: 'Подключить', exact: true }); assert.equal(await go.filter({ visible: true }).count(), 1)
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await shot('subscriptions-empty-phone'); await page.setViewportSize({ width: 1280, height: 760 })
  await go.filter({ visible: true }).click(); await page.waitForTimeout(500); await shot('connect'); assert.deepEqual(await offers(page.getByRole('dialog')), list)   // the same list as in the onboarding
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await shot('connect-phone'); await page.setViewportSize({ width: 1280, height: 760 })
  await page.keyboard.press('Escape')
  await post('/api/subscriptions/s2/login', { orgId: 'o2', provider: 'anthropic' }); await post('/api/subscriptions/s2/login', { orgId: 'o2', provider: 'anthropic', code: 'good#two' })
  await main.getByText('Аккаунты').waitFor(); await main.getByText('Пулы').waitFor(); await page.waitForTimeout(500); await shot('subscriptions-first')
  await until(async () => (await all()).tasks.find(t => t.id === 't2')?.stepId === 'done')   // the waiting task went on by itself
  // agents that come through a pool count on the card, and disconnecting names who is left without a subscription, or says where they go on
  const pool = { id: 'pool2', orgId: 'o2', name: 'Общий', members: ['s2'], strategy: 'most-left', slots: 2, ...at }, a2 = (await all()).agents.find(a => a.id === 'a2')!
  await put('pools', pool); await put('agents', { ...a2, subscriptionId: 'pool2' }); await put('agents', { ...a2, id: 'a3', name: 'qa', subscriptionId: 'pool2' })
  await until(async () => (await all()).agents.filter(a => a.subscriptionId === 'pool2').length === 2)
  const parting = async (text: string, name: string) => {
    await page.reload(); await main.getByRole('button', { name: s2.name, exact: true }).first().press('Enter')
    await page.getByRole('button', { name: 'Отключить' }).click(); const dialog = page.getByRole('dialog'); await dialog.getByText(text, { exact: true }).waitFor(); await page.waitForTimeout(400); await shot(name)
    await dialog.getByRole('button', { name: 'Отмена' }).click()
  }
  const s2 = (await all()).subscriptions.find(s => s.id === 's2')! as Doc & { name: string }
  await parting('Без подписки останутся агенты: dev, qa. Им нужно будет выбрать другую.', 'disconnect-left')
  assert.equal(await main.getByText('пока без агентов').count(), 0)
  // an API subscription takes the agents over only when its key is stored
  await put('subscriptions', { id: 's4', orgId: 'o2', name: 'Claude API', provider: 'anthropic', kind: 'api', models: [], secretName: 'ANTHROPIC_API_KEY', ...at }); await put('pools', { ...pool, members: ['s2', 's4'] })
  await parting('Без подписки останутся агенты: dev, qa. Им нужно будет выбрать другую.', 'disconnect-no-key')
  await put('secrets', { id: 'k4', orgId: 'o2', name: 'ANTHROPIC_API_KEY', value: 'sk-ant-walk', scope: 'org', ...at })
  await parting('Агенты продолжат на других подписках пула «Общий».', 'disconnect-key')
  await post('/api/subscriptions/s3/login', { orgId: 'o2', provider: 'anthropic' }); await post('/api/subscriptions/s3/login', { orgId: 'o2', provider: 'anthropic', code: 'good#three' })
  await put('pools', { ...pool, members: ['s2', 's3'] })
  await parting('Агенты продолжат на других подписках пула «Общий».', 'disconnect-go-on')
  // the demo organization keeps its show
  await page.evaluate(async () => { const { openDemo } = await import('/src/tasks.ts' as string); await openDemo() })
  d = await all(); const demo = d.orgs.find(o => o.demo)!
  console.log('demo:', d.subscriptions.filter(s => s.orgId === demo.id).map(s => [s.name, s.demo]), d.pools.filter(p => p.orgId === demo.id).map(p => p.name))
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
