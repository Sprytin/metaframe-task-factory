/**
 * Shoots the screens of the onboarding promo (src/Promo.tsx) from the real interface, on a walk-env of its own with demo
 * data: the scheme growing step by step, the new-task window, one task going over the board, many at work. Run it again when those
 * screens change, and look at the promo after.
 * Run: node e2e/shoot-promo.ts [en|ru] [folder]   both by default, into src/promo/<language> (needs ffmpeg)
 */
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator } from 'playwright'

const root = new URL('..', import.meta.url).pathname, args = process.argv.slice(2), folder = args.find(a => a !== 'en' && a !== 'ru')
const WORDS = {
  en: {
    me: 'Anna', org: 'Studio', pool: 'Main', project: 'Coffee app', flow: 'Development', steps: ['Inbox', 'In progress', 'Review', 'Release', 'Done'],
    others: ['Dark theme for the menu', 'Tenth coffee is free', 'Pay by card', 'Order screen on iPad'],
    task: 'The order fails above 9 cups', about: 'Customers are complaining. Repeat it, find the cause, fix it.',
    many: ['Sign in by phone', 'Receipt by email', 'Map of cafes nearby', 'Tell me when it is ready', 'Cancel within a minute', 'Tips for the barista', 'Choice of milk', 'Gift cards', 'Order history', 'Search the menu', 'Weekly report', 'Holiday hours'],
  },
  ru: {
    me: 'Аня', org: 'Студия', pool: 'Основной', project: 'Приложение кофейни', flow: 'Разработка', steps: ['Входящие', 'В работе', 'Проверка', 'Выпуск', 'Готово'],
    others: ['Тёмная тема меню', 'Бонусы за десятый кофе', 'Оплата картой', 'Экран заказа на iPad'],
    task: 'Заказ падает, если чашек больше 9', about: 'Клиенты жалуются с утра. Повтори, найди причину, почини.',
    many: ['Вход по номеру телефона', 'Чек на почту', 'Карта кофеен рядом', 'Пуш, когда заказ готов', 'Отмена заказа за минуту', 'Чаевые бариста', 'Молоко на выбор', 'Подарочные карты', 'История заказов', 'Поиск по меню', 'Отчёт за неделю', 'Время работы в праздники'],
  },
}
for (const lang of ['en', 'ru'] as const) if (args.includes(lang) || !args.includes('en') && !args.includes('ru')) await shoot(lang)

async function shoot(lang: keyof typeof WORDS) {
const w = WORDS[lang], to = join(folder ?? join(root, 'src/promo'), lang), out = mkdtempSync(join(tmpdir(), 'shoot-promo-')), ui = JSON.parse(readFileSync(join(root, `locales/${lang}/ui.json`), 'utf8')) as Record<string, string>
// out of src/ till the end: a new file there makes vite load the page anew in the middle of the shoot
const WEB = 5611, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, SDLC_LANG: lang, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5612', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page = await browser.newPage({ locale: lang, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' })
page.setDefaultTimeout(10_000)
await page.addInitScript(() => localStorage.setItem('pmDock', 'hidden'))   // the manager's chat is not part of the story
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
// the copy is signed in to no model: its “Not signed in” is not part of the story
const clean = () => page.evaluate(no => { for (const el of document.querySelectorAll('body *')) if (el.children.length === 0 && el.textContent!.trim().startsWith(no)) (el.closest<HTMLElement>('button,a,div') ?? el as HTMLElement).style.visibility = 'hidden' }, ui['ui.waiting.not_signed_in_to'].replace('{s}', ''))
const shot = async (n: string, clip?: { x: number; y: number; width: number; height: number }) => {
  await clean(); const png = join(out, `${n}.png`); await page.screenshot({ path: png, clip })
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', png, '-quality', '86', join(out, `${n}.webp`)]); rmSync(png)
}
const boxes: Record<string, unknown> = {}
let k = 1   // from the page's pixels to the stage's, 1440 wide
const at = async (loc: Locator) => { const b = (await loc.boundingBox())!, r = (v: number) => Math.round(v * k * 100) / 100; return { x: r(b.x), y: r(b.y), width: r(b.width), height: r(b.height) } }
const box = async (n: string, loc: Locator) => { boxes[n] = await at(loc) }
try {
  await post('/api/auth/signup', { email: 'demo@example.com', name: w.me, password: 'demo-password-1' })
  await put('orgs', { id: 'o1', name: w.org, createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: w.pool, members: ['s1'], strategy: 'most-left', slots: 4 })
  for (const [id, name] of [['a1', 'dev'], ['a2', 'check']]) await put('agents', { id, orgId: 'o1', name, engine: 'claude-code', model: 'claude-opus-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  for (const [id, name] of [['k1', 'implement'], ['k2', 'review']]) await put('skills', { id, orgId: 'o1', name, description: '', body: '', createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: w.project, key: 'CAF', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const all = [node('in', 0, { kind: 'trigger', title: w.steps[0], channel: 'chat' }), node('work', 300, { kind: 'step', title: w.steps[1], agent: 'dev', skill: 'implement' }), node('check', 600, { kind: 'step', title: w.steps[2], agent: 'check', skill: 'review', fresh: true }), node('release', 900, { kind: 'human', title: w.steps[3], icon: 'eye' }), node('done', 1200, { kind: 'end', title: w.steps[4] })]
  const links = [['in', 'work'], ['work', 'check'], ['check', 'release'], ['release', 'done']]
  const flow = (k: number) => put('flows', { id: 'f1', projectId: 'p1', name: w.flow, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: k,
    nodes: all.slice(0, k), edges: links.slice(0, k - 1).map(([s, t], i) => ({ id: 'e' + i, source: s, target: t })) })
  // the scheme: one viewport for every frame, so only the new step changes between them
  await flow(5)
  await page.goto(`${BASE}/#/cycle/f1`); await page.locator('.react-flow__node').first().waitFor(); await page.waitForTimeout(1500)
  const vp = await page.locator('.react-flow__viewport').getAttribute('style')
  await shot('s5')
  for (const n of await page.locator('.react-flow__node').all()) await box('node-' + await n.getAttribute('data-id'), n)
  for (let n = 1; n <= 4; n++) {
    await flow(n); await page.reload(); await page.locator('.react-flow__node').first().waitFor(); await page.waitForTimeout(1200)
    await page.locator('.react-flow__viewport').evaluate((el, s) => el.setAttribute('style', s!), vp); await page.waitForTimeout(200)
    await shot('s' + n)
  }
  await flow(5); await page.reload(); await page.locator('.react-flow__node').first().waitFor(); await page.waitForTimeout(1200)
  await page.locator('.react-flow__viewport').evaluate((el, s) => el.setAttribute('style', s!), vp)
  await page.locator('.react-flow__node[data-id="work"]').click(); await page.waitForTimeout(900)
  await shot('s-edit')

  // the board is shot wider, so that every step is open from the first frame to the last and nothing moves but the task
  k = 1440 / 1600; await page.setViewportSize({ width: 1600, height: 1000 })
  // no agent really works here: the tasks are written to the page alone, its server does not hear of them
  await page.route('**/api/ops', r => r.fulfill({ json: { failed: [] } }))
  const task = (id: string, key: number, title: string, stepId: string, min = 2, priority = 'normal') => page.evaluate(async ([id, key, title, stepId, min, priority]) => {
    const { db } = await import('/src/db.ts' as string), now = Date.now(), since = now - (min as number) * 60e3 - 5e3, works = stepId === 'work' || stepId === 'check'
    await db.tasks.put({ id, projectId: 'p1', flowId: 'f1', key, title, stepId, priority, costUsd: 0.12 + (min as number) * 0.07, createdAt: key, updatedAt: since,
      state: works ? 'running' : stepId === 'release' ? 'waiting' : 'queued', ...(works ? { agentRun: { step: stepId, status: 'running' }, stepTime: { step: stepId, since, work: 0, active: since } } : {}) })
  }, [id, key, title, stepId, min, priority] as const)
  await page.getByRole('button', { name: ui['ui.app.board'] }).click(); await page.waitForTimeout(900)
  for (const name of w.steps.slice(1)) await page.locator(`section[title="${name}"]`).click()
  // one task on each step that stays first there: the new one always comes under it, so no card is pushed and the camera goes level
  await task('t2', 2, w.others[0], 'done', 31, 'high'); await task('t3', 3, w.others[1], 'release', 9)
  await task('t4', 4, w.others[2], 'check', 7); await task('t5', 5, w.others[3], 'work', 6)
  await page.mouse.move(800, 960); await page.waitForTimeout(900)

  // the new-task window, field by field: the promo uncovers the text letter by letter, `letters` are the letters' right edges
  const T = w.task, D = w.about
  await page.getByRole('button', { name: ui['ui.agent_trace.task'] }).first().click()
  const title = page.locator('#shoot-title'), about = page.getByPlaceholder(ui['ui.new_task.description_what_to_do_and'])
  // its placeholder is another one once there is a description
  await page.getByPlaceholder(ui['ui.new_task.what_needs_to_be_done']).evaluate(el => { el.id = 'shoot-title' }); await page.waitForTimeout(500); await shot('task-0')
  const bare = await page.addStyleTag({ content: '::placeholder { color: transparent !important }' })
  const letters = async (n: string, loc: Locator, text: string) => { boxes[n] = { ...await at(loc), letters: await loc.evaluate((el, text) => {
    const c = getComputedStyle(el), m = document.createElement('canvas').getContext('2d')!; m.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; m.letterSpacing = c.letterSpacing
    return [...text].map((_, i) => el.getBoundingClientRect().x + parseFloat(c.paddingLeft) + m.measureText(text.slice(0, i + 1)).width)
  }, text).then(l => l.map(x => Math.round(x * k))) } }
  await shot('task-1'); await title.fill(T); await about.focus(); await page.waitForTimeout(300); await shot('task-3')
  await bare.evaluate(el => (el as HTMLElement).remove()); await page.waitForTimeout(200); await shot('task-2')
  await about.fill(D); await page.waitForTimeout(500); await shot('task-4')
  await letters('title', title, T); await letters('about', about, D)
  const dialog = title.locator('xpath=ancestor::*[contains(@class,"rounded")][last()]')
  await box('dialog', dialog); await box('create', page.getByRole('button', { name: { en: /^Create task/, ru: /^Создать задачу/ }[lang] })); await shot('card-new', (await dialog.boundingBox())!)
  await dialog.evaluate(el => { el.style.visibility = 'hidden' }); await page.waitForTimeout(200); await shot('task-5')
  await dialog.evaluate(el => { el.style.visibility = '' }); await title.press('Escape')
  await title.waitFor({ state: 'hidden' }); await page.waitForTimeout(500)

  for (const step of ['work', 'check', 'release', 'done']) {
    await task('t9', 9, T, step, { work: 1, check: 3, release: 5, done: 6 }[step]); await page.mouse.move(800, 960); await page.waitForTimeout(1000)
    const card = page.locator('.task-row', { hasText: T }).first(), b = (await card.boundingBox())!
    await box('card-' + step, card); if (step === 'work') await shot('board')
    // the card goes over the board by itself, so each board is shot with an empty place for it
    await shot('card-' + step, b); await card.evaluate(el => { el.style.visibility = 'hidden' }); await shot('board-' + step)
    await card.evaluate(el => { el.style.visibility = '' })
  }
  // the many tasks of the end
  for (const [i, t] of w.many.entries()) await task('m' + i, 11 + i, t, i % 3 ? 'work' : 'check', 1 + i * 5 % 9)
  await page.waitForTimeout(900)
  for (const [i, t] of w.many.entries()) { const c = page.locator('.task-row', { hasText: t }).first(); await c.scrollIntoViewIfNeeded(); await shot('many-' + i, (await c.boundingBox())!) }
  writeFileSync(join(out, 'boxes.json'), JSON.stringify(boxes, null, 1) + '\n'); cpSync(out, to, { recursive: true }); console.log(`ok: ${to}`)
} catch (e) { console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); rmSync(out, { recursive: true, force: true }) }
}
