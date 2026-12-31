/**
 * How many agents work at once, on a walk-env of its own, no model is called (a stand-in engine that works until stopped):
 * the number over the board, what a waiting card says, and the way from it to the number.
 * Run: node e2e/walk-agents-at-once.ts [folder for screenshots]   (WALK_WIDTH=1440 for a big screen)
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5691), BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_PASS_ENV: 'FAKE_',
  SDLC_MAX_RUNS: '6', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '600000' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const width = Number(process.env.WALK_WIDTH ?? 390)
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width, height: 844 }, colorScheme: 'dark' })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(8000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}-${width}.png`) }) } }
const strip = page.getByRole('button', { name: /^Работают агенты/ }), pop = page.getByRole('dialog', { name: 'Как цикл берёт задачи' })
const card = (t: string) => page.locator('.task-row', { hasText: t })
const queue = (t: string) => page.locator('[data-queue]', { has: card(t) })   // «Табло» says the reason once over its queue
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  // API keys, so the accounts are ready without a sign-in
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'ANTHROPIC_API_KEY', value: 'sk-test-0000', scope: 'org', createdAt: 1 })
  for (const [id, name] of [['s1', 'Claude'], ['s2', 'Личная']]) await put('subscriptions', { id, orgId: 'o1', name, provider: 'anthropic', kind: 'api', secretName: 'ANTHROPIC_API_KEY', models: [], slots: id === 's2' ? 1 : undefined, createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 3, createdAt: 1 })
  const agent = (id: string, name: string, subscriptionId: string) => put('agents', { id, orgId: 'o1', name, engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId, role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'bypass', createdAt: 1 })
  await agent('a1', 'dev', 'pool1'); await agent('a2', 'checker', 's2')
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const flow = { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('work', 0, { kind: 'step', title: 'В работе', agent: 'dev' }), node('check', 300, { kind: 'step', title: 'Проверка', agent: 'checker' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'work', target: 'check' }, { id: 'e2', source: 'check', target: 'done' }] }
  await put('flows', flow)
  const task = (key: number, title: string, stepId = 'work') => put('tasks', { id: `t${key}`, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: 1 })
  for (const [i, t] of ['Вход по почте', 'Тёмная тема', 'Выгрузка в CSV', 'Поиск по задачам', 'Печать отчёта'].entries()) await task(i + 1, t)
  await task(6, 'Быстрый старт', 'check'); await task(7, 'Новый логотип', 'check')

  await page.goto(`${BASE}/#/board/f1`)
  await page.getByText('Работают агенты: 4 из 4').waitFor()
  await queue('Поиск по задачам').getByText('Занято 3 из 3 мест пула «Основной»').waitFor()
  await card('Поиск по задачам').getByText('Следующая').waitFor(); await card('Печать отчёта').getByText('№ 2', { exact: true }).waitFor(); await shot('board')
  // the cycle's number, pressed and changed where it is seen
  await strip.click(); await pop.getByText('Пул «Основной»').waitFor(); await pop.getByText('Сначала те, что ближе к концу').waitFor(); await shot('default')
  await pop.getByRole('button', { name: 'Вручную' }).click(); await shot('number')
  for (const n of [3, 2]) { await pop.getByRole('button', { name: 'Меньше' }).click(); await page.getByText(`Работают агенты: 4 из ${n}`).waitFor() }
  await queue('Поиск по задачам').getByText('В цикле уже 4 из 2').waitFor(); await page.keyboard.press('Escape'); await shot('cycle')
  // by hand: importance first, kept while the cycle is back on the default, gone when reset
  await strip.click(); await pop.locator('[data-turn=priority]').getByTitle('Выше').click()
  const rules = async (want: string) => { for (const [i, r] of want.split(',').entries()) await pop.locator(`[data-turn]:nth-child(${i + 1} of [data-turn])[data-turn=${r}]`).waitFor() }
  await rules('priority,end,came'); await shot('order')
  await pop.getByRole('button', { name: 'По умолчанию' }).click(); await page.getByText('Работают агенты: 4 из 4').waitFor()
  await queue('Поиск по задачам').getByText('Занято 3 из 3').waitFor()
  await pop.getByRole('button', { name: 'Вручную' }).click(); await page.getByText('Работают агенты: 4 из 2').waitFor(); await rules('priority,end,came')
  await pop.getByRole('button', { name: 'Сбросить' }).click(); await page.getByText('Работают агенты: 4 из 4').waitFor(); await rules('end,priority,came')
  for (const n of [3, 2]) { await pop.getByRole('button', { name: 'Меньше' }).click(); await page.getByText(`Работают агенты: 4 из ${n}`).waitFor() }
  await queue('Поиск по задачам').getByText('В цикле уже 4 из 2').waitFor(); await page.keyboard.press('Escape')
  if (width > 640) {   // and from the cycle's own menu
    if (width < 1600) await page.getByTitle(/^Развернуть панель/).click()   // beside the manager's chat the menu is a rail until opened
    const row = page.locator('aside.side button[data-row]', { hasText: 'Разработка' }).locator('..'); await row.hover(); await row.getByTitle('Действия').click()
    await page.getByText('Как брать задачи').click(); await pop.waitFor(); await shot('menu'); await page.keyboard.press('Escape')
    if (width < 1600) { await pop.waitFor({ state: 'hidden' }); await page.locator('.scrim').click({ position: { x: width - 20, y: 400 } }) }
  }
  // a card leads to the number that holds it
  await queue('Поиск по задачам').getByTitle('Изменить', { exact: true }).click(); await pop.waitFor()
  for (const n of [3, 4]) { await pop.getByRole('button', { name: 'Больше' }).click(); await page.getByText(`Работают агенты: 4 из ${n}`).waitFor() }
  await page.keyboard.press('Escape')
  await queue('Поиск по задачам').getByText('Занято 3 из 3').waitFor()
  // the same from the task's page, and back to the number on the board
  await card('Поиск по задачам').getByText('Поиск по задачам').click(); await page.locator('aside').getByText('Занято 3 из 3').waitFor(); await shot('task')
  await page.locator('aside').getByTitle('Изменить', { exact: true }).first().click()
  await page.getByText('Сколько агентов параллельно').waitFor(); await shot('pool')
  await page.getByRole('button', { name: 'Больше' }).click(); await page.getByRole('button', { name: 'Сохранить' }).click(); await shot('subs')
  await page.goto(`${BASE}/#/board/f1`); await page.reload()
  await page.getByText('Работают агенты: 5 из 5').waitFor()
  await queue('Печать отчёта').getByText('Занято 4 из 4').waitFor()
  await queue('Новый логотип').getByText('Занято 1 из 1 мест подписки «Личная»').scrollIntoViewIfNeeded(); await shot('check')
  await queue('Новый логотип').getByTitle('Изменить', { exact: true }).click()
  const row = page.getByText('Агентов параллельно'); await row.scrollIntoViewIfNeeded(); await shot('subscription')
  await page.getByRole('button', { name: 'Больше' }).click(); await page.waitForTimeout(400)   // a reload drops a change that has not been sent
  await page.goto(`${BASE}/#/board/f1`); await page.reload(); await page.getByText('Работают агенты: 6 из 6').waitFor(); await shot('end')
  // a restart of the server holds nobody: the six are still at work after it
  let up = false; walk.stdout!.on('data', d => { up ||= String(d).includes('WALK_SERVER_RESTARTED') }); walk.kill('SIGUSR2')
  while (!up) await page.waitForTimeout(100)
  await page.reload(); await page.getByText('Работают агенты: 6 из 6').waitFor(); await shot('restart')
  // this computer's own number goes over what its memory gives, says so, and is there after a reload
  await page.evaluate(() => { localStorage.setItem('view', 'runtimes'); location.hash = '' }); await page.reload()
  const slots = page.locator('[data-card="Этот компьютер"]').locator('xpath=..')
  await page.locator('[data-runtime="Этот компьютер"]').click(); await slots.getByText('Задач сразу').waitFor(); assert.equal(await slots.getByText(/Памяти хватает/).count(), 0)
  for (let i = 0; i < 2; i++) await slots.getByRole('button', { name: 'Больше' }).click()
  await slots.getByText('Памяти хватает на 6').waitFor(); await page.locator('[data-runtime="Этот компьютер"]').getByText('6 из 8').waitFor({ state: 'attached' }); await shot('here')
  await page.waitForTimeout(400); await page.reload(); await page.locator('[data-runtime="Этот компьютер"]').getByText(/ из 8$/).waitFor({ state: 'attached' })
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
