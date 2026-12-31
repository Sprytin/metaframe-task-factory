/**
 * The organization's pages on a phone, 390x844, no model is called: agents, connectors, subscriptions and secrets.
 * One thing at a time with a way back, every tab opens, nothing goes past the screen's edge. First a cycle, a project and a step
 * with long names, both themes: each ends inside its place and says itself whole in its tooltip.
 * Run: node e2e/walk-phone.ts [folder for screenshots]   (WALK_WIDTH=1440 takes the same screenshots on a big screen)
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5491), BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const width = Number(process.env.WALK_WIDTH ?? 390), phone = width < 640
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width, height: 844 }, colorScheme: 'dark' })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(8000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
/** A screenshot; nothing on the page goes past the stage's right edge, except inside a row that scrolls sideways by itself. */
const look = async (name: string) => {
  await page.waitForTimeout(500); if (shots) await page.screenshot({ path: join(shots, `${name}.png`) })
  const out = await page.locator('.stage-body :is(button, input, h1, h2, span, p, code)').evaluateAll(els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > e.closest('.stage-body')!.getBoundingClientRect().right + 1 && !e.closest('.overflow-x-auto') }).map(e => `${e.tagName} ${e.textContent?.slice(0, 30)}`))
  assert.deepEqual(out, [], `${name}: past the edge`)
}
const nav = async (name: string) => { await page.locator('button', { hasText: name }).or(page.getByTitle(name)).first().click() }
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'ANTHROPIC_API_KEY_PRODUCTION', value: 'sk-test-111111111111', scope: 'org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude Max рабочая', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('subscriptions', { id: 's2', orgId: 'o1', name: 'ChatGPT', provider: 'openai', kind: 'api', secretName: 'OPENAI', models: ['gpt-5.5'], createdAt: 2 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1', 's2'], strategy: 'most-left', slots: 2 })
  await put('skills', { id: 'sk1', orgId: 'o1', name: 'implement', description: 'Делает задачу', body: 'Текст', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: 'Пишет код', thinking: 'low', skills: ['implement'], mcp: ['github'], tools: ['Read', 'Edit'], systemPrompt: 'Ты разработчик', lifetime: 'task', secrets: ['k1'], createdAt: 1 })
  await put('connectors', { id: 'github', orgId: 'o1', name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], status: 'connected', createdAt: 1, methods: [{ name: 'create_pull_request_review', about: 'Создаёт обзор запроса на слияние', tokens: 420, args: 'owner, repo, number, body', writes: true }, { name: 'get_issue', about: 'Читает задачу', tokens: 120, args: 'owner, repo', writes: false }] })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  // long names: the board, the list, the project's page and its manager
  const long = (what: string) => `${what}: очень длинное название, которое вставили целиком вместе с пояснением и не стали сокращать`
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('projects', { id: 'p2', orgId: 'o1', name: long('Проект'), key: 'LNG', createdAt: 2 })
  await put('flows', { id: 'f2', projectId: 'p2', name: long('Цикл'), color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }],
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'human', title: long('Шаг') }), node('done', 600, { kind: 'end', title: 'Завершено' })] })
  await put('tasks', { id: 't1', projectId: 'p2', flowId: 'f2', key: 1, title: long('Задача'), stepId: 'work', state: 'waiting', priority: 'normal', costUsd: 12.5, createdAt: 1, updatedAt: 1 })
  const go = async (hash: string) => { await page.goto(`${BASE}/#/${hash}`); await page.waitForFunction(() => !location.hash) }
  const box = async (l: Locator) => (await l.boundingBox())!, right = async (l: Locator) => { const b = await box(l); return b.x + b.width }
  const whole = async (l: Locator, what: string) => { await l.hover(); assert.equal(await l.getAttribute('title'), long(what), `${what}: the tooltip`) }
  for (const theme of ['dark', 'light'] as const) {
    await page.goto(BASE); await page.evaluate(t => localStorage.setItem('appearance', t), theme); await page.reload()
    await go('board/f2'); await page.getByText('LNG-1').waitFor(); await look(`long-board-${theme}`)
    const head = page.locator('.stage > header'), name = head.locator('.editable').first()
    assert.ok(await right(name) <= (await box(head.locator('[data-seg]').first())).x, 'the cycle goes under the switch')
    await whole(name, 'Цикл'); await whole(page.locator('[data-head="work"] .editable'), 'Шаг')
    await head.getByRole('button', { name: 'Список' }).click(); await page.waitForTimeout(400); if (shots) await page.screenshot({ path: join(shots, `long-list-${theme}.png`) })
    assert.ok(await right(page.locator('.sub-bar-strip button', { hasText: 'Ждут' })) <= await right(page.locator('.stage')), '«Ждут» in the list')
    await go('open/project'); await look(`long-project-${theme}`); await whole(page.locator('.page-dash .editable'), 'Цикл')
    assert.deepEqual(await page.locator('.page-dash .truncate:not(.editable)').evaluateAll(l => l.filter(e => e.scrollWidth > e.clientWidth).map(e => e.textContent)), [], 'a tile\'s label is cut')
    const pm = head.getByTitle('Менеджер проекта'); assert.ok((await pm.locator('span').first().boundingBox())!.height < 24, '«Менеджер» in two lines')
    await pm.click(); const said = page.getByLabel('Переписка').getByText(long('Проект')); await whole(said, 'Проект'); await look(`long-manager-${theme}`)
    assert.ok(await right(said) <= width); await page.getByTitle('Закрыть').first().click()
  }
  await page.evaluate(() => localStorage.removeItem('appearance'))
  await page.goto(BASE); await nav('Агенты'); await look('agents-list')
  // a task fills a phone's screen: no button to detach it and its head does not pull it off
  if (phone) {
    await go('board/f2'); await page.locator('.task-row').first().click(); const pane = page.locator('[data-task-pane]'); await pane.waitFor(); await look('task')
    assert.equal(await page.getByTitle('Открепить в окно').count(), 0)
    await page.mouse.move(150, 22); await page.mouse.down(); await page.mouse.move(130, 120, { steps: 5 }); await page.mouse.up()
    assert.equal(await page.locator('.task-window').count(), 0); assert.ok(await pane.isVisible()); await page.getByTitle('Закрыть (Esc)').click(); await nav('Агенты')
  }
  // the open side panel lies over the page and closes once a page is chosen
  if (phone) { await page.locator('.stage button').first().click(); await page.waitForTimeout(400); await look('sidebar'); await page.locator('aside.over button', { hasText: 'Секреты' }).click(); await page.locator('aside.over').waitFor({ state: 'detached' }); await nav('Агенты') }
  await page.getByText('dev', { exact: true }).first().click(); await look('agent')
  const tabs = page.locator('.page-read .overflow-x-auto').first()
  for (const t of ['Обзор', 'Промпт', 'Контекст', 'Возможности', 'Доступ', 'Статистика']) {
    await tabs.getByRole('button', { name: t, exact: true }).click(); await look(`agent-${t}`)
    if (t === 'Контекст') { await page.getByText('Инструменты', { exact: true }).last().click(); await look('agent-Контекст-open') }
    await page.locator('.stage-body .overflow-y-auto:visible').last().evaluate(e => { e.scrollTop = 1e5 }); await look(`agent-${t}-end`)
  }
  if (phone) { await page.getByRole('button', { name: 'Агенты', exact: true }).last().click(); await page.getByText('Новый агент').waitFor() }
  await nav('Подписки'); await look('subscriptions'); await nav('Секреты'); await look('secrets')
  if (phone) { const bin = page.getByTitle('Удалить секрет').first(); assert.equal(await bin.evaluate(e => e.ownerDocument.defaultView!.getComputedStyle(e).opacity), '1'); await bin.click(); await page.getByRole('dialog').waitFor(); await look('secret-delete'); await page.keyboard.press('Escape') }
  await nav('Скиллы'); await look('skills'); await page.getByText('Коннекторы', { exact: true }).click(); await look('connectors')
  if (phone) assert.equal(await page.locator('.stage-body h1:visible').count(), 0, 'only the list')
  const stage = page.locator('.stage-body')
  for (const c of ['Встроенные', 'sdlc', 'github']) {
    await stage.locator('button', { hasText: new RegExp(`^${c}`) }).click(); await stage.locator('h1', { hasText: c }).waitFor(); await look(`connector-${c}`)
    if (phone) { await stage.getByRole('button', { name: 'Коннекторы', exact: true }).click(); await stage.getByRole('button', { name: 'Добавить коннектор' }).waitFor() }
  }
  console.log('ok')
} catch (e) { if (shots) await page.screenshot({ path: join(shots, 'failed.png') }); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
