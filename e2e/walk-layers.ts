/**
 * What opens lies over the project's manager on a walk-env of its own, wide, laptop, tablet and phone: a new cycle, a task,
 * a new task, a cycle's settings, an account's, menus; closed, the manager is where it was with the typed words. Pressed over an open sheet, the manager comes on top, and what is pressed again under it comes back.
 * Run: node e2e/walk-layers.ts [folder for screenshots] [board | sheets, one half] Both halves at once: `npx vite build`, then each with WALK_BUILT=1.
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], part = process.argv[3]
const WEB = part === 'sheets' ? 5483 : 5481, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1680, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const wrong: string[] = []
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Мой Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Письмо после оплаты', stepId: 'work', state: 'waiting', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })

  const field = page.getByLabel('Сообщение менеджеру'), manager = page.locator('aside', { has: field }).last(), stage = page.locator('.stage')
  const card = stage.locator('.task-row', { hasText: 'Письмо' }), step = (name: string) => stage.locator('.react-flow__node', { hasText: name })
  const task = page.locator('[data-task-pane]'), cycle = page.locator('.scrim', { has: page.locator('[data-new-cycle]') }), form = page.locator('.scrim', { has: page.getByPlaceholder('Что нужно сделать') })
  const menu = page.locator('.popover:not(.exiting)').last()
  const side = page.locator('aside.side'), go = async (to: string) => { await page.goto(`${BASE}/#/${to}`); await page.waitForFunction(() => !location.hash) }
  /** Of the points two things share, how many do not show the lower one (a field's microphone is a layer of its own, so the upper one is not asked for). */
  const over = async (name: string, top: Locator, under: Locator) => {
    await top.waitFor(); await page.waitForTimeout(450); await shot(name)
    const [a, b, el] = [await top.boundingBox(), await under.boundingBox(), await under.elementHandle()]; assert.ok(a && b, name)
    const box = [Math.max(a.x, b.x, 0), Math.max(a.y, b.y, 0), Math.min(a.x + a.width, b.x + b.width, page.viewportSize()!.width), Math.min(a.y + a.height, b.y + b.height, page.viewportSize()!.height)]
    const seen = await page.evaluate(([el, [l, t, r, d]]) => {
      let all = 0, on = 0
      if (r - l > 24 && d - t > 24) for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) { all++; if (!(el as Element).contains(document.elementFromPoint(l + (r - l) * i / 8, t + (d - t) * j / 8))) on++ }
      return { all, on }
    }, [el, box] as const)
    console.log(name, seen); if (seen.on < seen.all || !seen.all) wrong.push(`${name} ${seen.on}/${seen.all}`)
  }
  const kept = async (name: string) => { await field.waitFor(); await page.waitForTimeout(350); if (await field.inputValue() !== 'Начатые слова') wrong.push(`${name}: the words are lost`) }
  const esc = async (what: Locator, name: string) => { await page.keyboard.press('Escape'); await what.waitFor({ state: 'detached' }); await kept(name) }
  const newCycle = async (name: string) => {
    await side.getByRole('button', { name: 'Новый цикл' }).click(); await cycle.waitFor(); await over(name, cycle, manager)
    await cycle.getByTitle('Закрыть').click(); await cycle.waitFor({ state: 'detached' }); await kept(name)
  }

  const full = async () => { const b = stage.getByTitle(/^Развернуть боковую/); if (await b.count()) await b.click() }   // on a laptop and a tablet the sidebar is a rail
  const pm = async () => { await full(); await side.getByRole('button', { name: 'Менеджер проекта' }).click(); await field.waitFor() }
  const shut = async (what: Locator, name: string) => { await what.getByRole('button', { name: 'Закрыть' }).click(); await what.waitFor({ state: 'detached' }); await kept(name) }
  const other = page.locator('.stage aside.sheet:not(.exiting)').filter({ hasNot: page.getByLabel('Сообщение менеджеру') })

  // beside a board the manager is a column, on a tablet a sheet
  if (part !== 'sheets') for (const [size, width, height] of [['wide', 1680, 900], ['laptop', 1366, 768], ['tablet', 800, 900]] as const) {
    await page.setViewportSize({ width, height }); await go('board/f1'); await card.waitFor()
    if (size === 'tablet') await stage.locator('.pm-bar').click()
    await field.fill('Начатые слова')
    await full(); await newCycle(`${size}-new-cycle`)
    await card.click({ position: { x: 20, y: 10 } }); await over(`${size}-task`, task, manager); await esc(task, `${size}-task`)
    if (size === 'tablet') {   // the same task pressed again under the manager
      await manager.getByTitle('Закрыть').click(); await field.waitFor({ state: 'detached' }); await card.locator('[data-row-button]').press('Enter'); await task.waitFor()
      await pm(); await over('tablet-manager-over-task', manager, task)
      await card.locator('[data-row-button]').press('Enter'); await over('tablet-same-task', task, manager); await esc(task, 'tablet-same-task')
    }
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur()); await page.keyboard.press('c'); await over(`${size}-new-task`, form, manager); await esc(form, `${size}-new-task`)
    await manager.locator('button[aria-haspopup]').last().click(); await over(`${size}-menu`, menu, manager); await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' })
  }
  // a cycle's settings and an account's: sheets as wide as the manager's own
  if (part !== 'board') for (const [size, width, height] of [['wide', 1680, 900], ['tablet', 800, 900]] as const) {
    await page.setViewportSize({ width, height }); await go('cycle/f1'); await step('Входящие').waitFor(); if (!await field.count()) await pm(); await field.fill('Начатые слова')
    await step('Входящие').click(); await over(`${size}-step`, other, manager); await shut(other, `${size}-step`)
    await stage.getByTitle('Действия со схемой').press('Enter'); await over(`${size}-scheme-menu`, menu, manager)
    await menu.getByText('Системный промпт').click(); await over(`${size}-cycle-prompt`, other, manager)
    await pm(); await stage.getByTitle('Действия со схемой').press('Enter'); await menu.getByText('Системный промпт').click(); await over(`${size}-same-prompt`, other, manager); await shut(other, `${size}-cycle-prompt`)
    // the manager asked for while a step is open comes over it, and the next step over the manager
    await manager.getByTitle('Закрыть').click(); await field.waitFor({ state: 'detached' }); await step('Входящие').click(); await other.waitFor()
    await pm(); await over(`${size}-manager-over-step`, manager, other)
    // the same step pressed again comes back over the manager, and so does the manager
    await step('Входящие').click({ position: { x: 20, y: 10 } }); await over(`${size}-same-step`, other, manager)
    await pm(); await over(`${size}-manager-again`, manager, other)
    await step('Входящие').press('Enter'); await over(`${size}-same-step-key`, other, manager); await pm()
    // however often the two trade places, a dialog lies over both
    for (let i = 0; i < 25; i++) { await step('Входящие').press('Enter'); await pm() }
    await full(); await newCycle(`${size}-new-cycle-after-repeats`)
    await step('В работе').press('Enter'); await over(`${size}-next-step`, other, manager); await shut(other, `${size}-next-step`)
    await go('open/subs'); await page.locator('.stage-body').getByText('Мой Claude').first().click(); await over(`${size}-account`, other, manager)
    await pm(); await page.locator('.stage-body').getByText('Мой Claude').first().click(); await over(`${size}-same-account`, other, manager); await shut(other, `${size}-account`)
    await stage.getByRole('button', { name: 'Новый пул' }).press('Enter'); const pool = stage.locator('.scrim'); await over(`${size}-pool`, pool, manager); await page.mouse.click(5, 450); await pool.waitFor({ state: 'detached' }); await kept(`${size}-pool`)
    await go('open/runtimes'); const place = page.locator('[data-runtime]').first(); await place.press('Enter'); await over(`${size}-runtime`, other, manager)
    await pm(); await place.press('Enter'); await over(`${size}-same-runtime`, other, manager); await shut(other, `${size}-runtime`)
  }
  // on a phone the manager is the whole screen: what opens from it lies over it
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await kept('phone')
  await manager.locator('button[aria-haspopup]').last().click(); await over('phone-menu', menu, manager); await page.keyboard.press('Escape'); await kept('phone-menu')
  if (wrong.length) throw new Error(wrong.join('\n'))
  console.log('ok')
} catch (e) { await shot(`failed-${part ?? ''}`); console.error(e, wrong); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
