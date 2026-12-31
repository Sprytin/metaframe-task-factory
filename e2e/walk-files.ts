/// <reference lib="dom" />
/**
 * Files on a task and its messages, on a walk-env of its own: pasted, dropped and chosen, played,
 * opened and taken off. WALK_LIVE=1 also puts a real Claude Code agent (Haiku, this machine's login, a few cents) on what is
 * only in the files: in a new task, in a message of the same session, and in a task made from outside through MCP.
 * Run: node e2e/walk-files.ts [folder for screenshots]   (WALK_WIDTH=390 is a phone)
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { mcpAnswer } from '../server/test/mcp-answer.ts'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], live = !!process.env.WALK_LIVE
const WEB = 5591, BASE = `http://localhost:${WEB}`, tmp = mkdtempSync(join(tmpdir(), 'walk-files-'))
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5592', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SERVER_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const width = Number(process.env.WALK_WIDTH ?? 1440), phone = width < 640
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width, height: 844 }, colorScheme: 'dark', hasTouch: phone, isMobile: phone })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(30_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const tasks = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables.tasks as Array<Record<string, any>>
const look = async (name: string) => {
  await page.waitForTimeout(400); if (shots) await page.screenshot({ path: join(shots, `${name}-${width}.png`) })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: past the edge`)
}
/** A screenshot of nothing but a number. */
const number = async (n: string) => { const p = await browser.newPage({ locale: 'ru-RU', viewport: { width: 500, height: 200 } }); await p.setContent(`<h1 style="font:bold 90px sans-serif">${n}</h1>`); const b = await p.screenshot(); await p.close(); return b }
/** The task's own message field: the manager's chat beside it is an aside with a field too. */
const field = 'textarea[placeholder^="Новое сообщение"]'
/** Files as the clipboard or a drag brings them. */
const bring = async (selector: string, how: 'paste' | 'drop', files: Array<{ name: string; type: string; data: Buffer }>) =>
  page.locator(selector).last().evaluate((el, { how, files }) => {
    const d = new DataTransfer(); for (const f of files) d.items.add(new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name, { type: f.type }))
    el.dispatchEvent(how === 'paste' ? new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }))
  }, { how, files: files.map(f => ({ ...f, data: f.data.toString('base64') })) })
const answered = async (title: string, n: number, words: RegExp) => {
  for (const end = Date.now() + 150_000; ;) {
    const t = (await tasks()).find(x => x.title === title), said = (t?.comments ?? []).filter((c: any) => c.by === 'dev')
    if (said.length >= n && !t!.agentRun) { const c = said.at(-1); console.log(`${title}: ${c.text.replace(/\s+/g, ' ')} ${c.files ? `[${c.files.map((f: any) => f.name)}]` : ''}`); assert.match(c.text, words); return c }
    assert.ok(Date.now() < end && !t?.error, `${title}: ${t?.error ?? JSON.stringify(t?.log?.slice(-3))}`); await new Promise(r => setTimeout(r, 500))
  }
}
const unfold = async (p = page) => { for (const l of [p.locator('section[data-drop][title]'), p.getByRole('button', { name: /^Ещё \d+$/ })]) while (await l.count()) await l.first().click() }   // «Табло» folds quiet tasks
try {
  const film = (name: string, ...a: string[]) => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:size=320x200:rate=10:duration=2', '-f', 'lavfi', '-i', 'color=blue:size=320x200:rate=10:duration=2', '-filter_complex', '[0][1]concat=n=2', ...a, join(tmp, name)]); return readFileSync(join(tmp, name)) }
  const webm = film('клип.webm', '-c:v', 'libvpx'), gif = film('anim.gif')
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: ['Read', 'Write', 'Bash'], systemPrompt: 'Отвечай коротко, только на вопрос.', lifetime: 'task', permissions: 'auto', budgetUsd: 0.3, secrets: [], createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [['in', 'trigger', 'Входящие'], ['work', 'step', 'В работе'], ['done', 'end', 'Завершено']].map(([id, kind, title], i) => ({ id, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title, ...(kind === 'step' ? { agent: 'dev' } : {}) } })), edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })

  // a new task: a pasted screenshot, a dropped log and GIF, a chosen video
  await page.goto(`${BASE}/#/cycle/f1`); await page.getByRole('button', { name: 'Доска' }).click(); await page.getByRole('button', { name: 'Задача' }).first().click()
  const title = 'Что в файлах', form = page.locator('[data-new-task]')
  await page.getByPlaceholder('Что нужно сделать').fill(title)
  await page.getByPlaceholder(/^Описание/).fill('Напиши число со снимка, код ошибки из лога и цвета видео по порядку.')
  await bring('[data-new-task] textarea', 'paste', [{ name: 'image.png', type: 'image/png', data: await number('7419') }])
  await bring('[data-new-task]', 'drop', [{ name: 'server.log', type: 'text/plain', data: Buffer.from('старт\nошибка E-5823\n') }, { name: 'anim.gif', type: 'image/gif', data: gif }])
  await form.locator('input[type=file]').setInputFiles({ name: 'клип.webm', mimeType: 'video/webm', buffer: webm })
  await form.getByText('Агент видит 6 кадров, без звука').waitFor(); assert.equal(await form.locator('img').count(), 2); assert.equal(await form.locator('[role=progressbar]').count(), 0); await look('new-task')
  await form.locator('div', { has: page.getByTitle('Скачать server.log') }).last().getByTitle('Убрать').click()   // the log goes, and comes again
  assert.equal(await form.getByText('server.log').count(), 0)
  await form.locator('input[type=file]').setInputFiles({ name: 'server.log', mimeType: 'text/plain', buffer: Buffer.from('старт\nошибка E-5823\n') }); await form.getByText('server.log').waitFor()
  await page.getByRole('button', { name: /^Создать задачу/ }).click(); await form.waitFor({ state: 'detached' })
  await page.locator('[data-drop]').first().waitFor(); await unfold(); await page.locator('.task-row', { hasText: title }).click()
  const pane = page.locator('aside', { has: page.getByTitle('Удалить задачу') })
  await pane.locator('video').waitFor(); assert.ok(await pane.locator('video').evaluate((v: HTMLVideoElement) => new Promise<boolean>(r => { v.muted = true; v.ontimeupdate = () => r(v.currentTime > 0); void v.play() })), 'the video plays')
  await look('task')
  // a picture opens whole, and Escape closes it alone
  await pane.getByTitle('image.png').click(); await page.getByRole('dialog', { name: 'image.png' }).waitFor(); await look('whole'); await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' }); assert.ok(await pane.isVisible())
  // the one open is taken off in another window: the one left is shown, alone
  await pane.getByTitle('anim.gif').click(); await page.getByRole('dialog', { name: 'anim.gif' }).getByText('2 из 2').waitFor()
  const doc = (await tasks()).find(t => t.title === title)!; await put('tasks', { ...doc, id: doc.id as string, files: doc.files.filter((f: { name: string }) => f.name !== 'anim.gif') })
  await page.getByRole('dialog', { name: 'image.png' }).waitFor(); assert.equal(await page.getByLabel('Следующая').count(), 0); await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  // a large one is read: a click makes it larger at that place, the wheel with Ctrl and a pinch too; it is dragged and scrolled
  const big = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1900, height: 3012 } }); await big.setContent('<body style="margin:0;background:linear-gradient(red,blue)">')
  await pane.locator('input[type=file]').last().setInputFiles([{ name: 'second.png', mimeType: 'image/png', buffer: await number('3') }, { name: 'big.png', mimeType: 'image/png', buffer: await big.screenshot() }]); await big.close()
  await pane.getByTitle('big.png').click(); const box = page.getByRole('dialog', { name: 'big.png' }), pic = box.getByRole('img')
  // the pictures beside it are paged through: the arrows, the keys, a swipe on a phone
  await box.getByText('2 из 2').waitFor(); await look('paged')   // after second.png beside it
  if (phone) {
    const cdp = await page.context().newCDPSession(page), swipe = async (d: number) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 400 }] }); for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200 + d * i * 30, y: 400 }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) }
    await swipe(-1); await page.getByRole('dialog', { name: 'second.png' }).getByText('1 из 2').waitFor(); await swipe(1)
  } else {
    await page.keyboard.press('ArrowLeft'); await page.getByRole('dialog', { name: 'second.png' }).getByText('1 из 2').waitFor(); await page.keyboard.press('ArrowRight')
    await box.waitFor(); await page.getByLabel('Следующая').click(); await page.getByRole('dialog', { name: 'second.png' }).waitFor(); await page.getByLabel('Предыдущая').click()
  }
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('[role=dialog] img[alt="big.png"]')?.naturalWidth)
  const at = async () => (await pic.boundingBox())!, small = await at(), part = phone ? 0.75 : 0.6, x = small.x + small.width * part, y = small.y + small.height / 4
  const same = async (why: string) => { const b = await at(); assert.ok(Math.abs((x - b.x) / b.width - part) < 0.02 && Math.abs((y - b.y) / b.height - 0.25) < 0.02, `${why}: the place under the pointer stays`) }
  assert.ok(small.height < 800); assert.equal(await pic.evaluate(i => getComputedStyle(i).cursor), 'zoom-in')
  if (phone) {
    const cdp = await page.context().newCDPSession(page), touch = (type: string, ...p: number[][]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: p.map(([x, y], id) => ({ x, y, id })) })
    await page.touchscreen.tap(x, y); await page.waitForTimeout(500); assert.equal((await at()).width, small.width, 'one tap does nothing')
    await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y); assert.equal((await at()).width, 1900); await same('a double tap'); await look('larger')
    const b = await at(); await touch('touchStart', [200, 500]); for (let i = 1; i <= 10; i++) await touch('touchMove', [200 - i * 8, 500 - i * 10]); await touch('touchEnd'); await page.waitForTimeout(300)
    assert.ok((await at()).y < b.y - 50, 'a finger moves it')
    await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y); assert.equal((await at()).width, small.width)
    await touch('touchStart', [x - 20, y], [x + 20, y]); for (let i = 1; i <= 10; i++) await touch('touchMove', [x - 20 - i * 4, y], [x + 20 + i * 4, y]); await touch('touchEnd')
    assert.ok(Math.abs((await at()).width / small.width - 3) < 0.1, 'a pinch'); await same('a pinch'); assert.equal(await page.evaluate(() => visualViewport!.scale), 1, 'the page itself is not zoomed')
    await box.getByLabel('Закрыть').click()
  } else {
    await page.mouse.click(x, y); assert.equal((await at()).width, 1900); await same('a click'); await look('larger')
    const b = await at(); await page.mouse.move(700, 400); await page.mouse.down(); await page.mouse.move(600, 300, { steps: 5 }); await page.mouse.up()
    let n = await at(); assert.deepEqual([n.x, n.y, n.width], [b.x - 100, b.y - 100, 1900], 'dragged, and not taken for a click')
    await page.mouse.wheel(0, 200); await page.waitForTimeout(300); n = await at(); assert.equal(n.y, b.y - 300, 'scrolled')
    await page.mouse.click(700, 400); assert.equal((await at()).width, small.width, 'the second click: whole again')
    await page.mouse.move(x, y); await page.keyboard.down('Control'); for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100); await page.waitForTimeout(300)
    assert.ok((await at()).width > small.width * 3); for (let i = 0; i < 9; i++) await page.mouse.wheel(0, 100); await page.keyboard.up('Control'); await page.waitForTimeout(300)
    assert.equal((await at()).width, small.width); await page.mouse.click(60, 400)   // beside it
  }
  await box.waitFor({ state: 'detached' }); assert.ok(await pane.isVisible())
  await pane.locator('div', { has: page.getByLabel('Открыть big.png') }).last().getByTitle('Убрать').click(); await pane.locator('div', { has: page.getByLabel('Открыть second.png') }).last().getByTitle('Убрать').click()
  const [got] = await Promise.all([page.waitForEvent('download'), pane.getByTitle('Скачать server.log').click()]); assert.equal(got.suggestedFilename(), 'server.log')
  if (live) { await pane.getByRole('button', { name: 'Запустить' }).click(); await answered(title, 1, /7419[\s\S]*5823/) }

  // a message: a file alone, then taken off by its author after a question
  await bring(field, 'paste', [{ name: 'лишний.txt', type: 'text/plain', data: Buffer.from('x') }]); await pane.getByTitle('Скачать лишний.txt').waitFor(); await look('message')
  await pane.getByTitle('Отправить').click(); await pane.locator('li', { hasText: 'лишний.txt' }).waitFor(); await look('thread')
  await pane.locator('li', { hasText: 'лишний.txt' }).getByTitle('Убрать').click(); await page.getByRole('dialog').getByRole('button', { name: 'Убрать' }).click()
  await pane.locator('li', { hasText: 'лишний.txt' }).waitFor({ state: 'detached' })
  await page.waitForTimeout(500); assert.equal((await tasks())[0].comments.filter((c: any) => c.by !== 'dev').length, 0, 'an empty message does not stay')
  // several videos in one message stand in a row that pages sideways, with arrows and a count
  await bring(field, 'paste', ['один', 'два', 'три'].map(n => ({ name: `${n}.webm`, type: 'video/webm', data: webm })))
  await page.waitForFunction(() => document.querySelectorAll('aside video').length >= 4); await pane.getByTitle('Отправить').click()
  const row = pane.locator('li', { has: page.locator('video') }); await row.getByText('1 из 3').waitFor(); await look('carousel')
  await row.getByLabel('Дальше').click(); await row.getByText('2 из 3').waitFor(); await row.getByLabel('Дальше').click(); await row.getByText('3 из 3').waitFor()
  await row.getByLabel('Дальше').waitFor({ state: 'detached' }); await row.getByLabel('Назад').waitFor()
  // taken off one after another before the server answers the first: none comes back
  let answer = () => {}; const all = new Promise<void>(r => { answer = r }); await page.route('**/api/ops', async r => { await all; await r.continue() })
  for (let i = 0; i < 3; i++) { await row.getByTitle('Убрать').nth(i).click(); await page.getByRole('dialog').getByRole('button', { name: 'Убрать' }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' }) }
  answer(); await row.waitFor({ state: 'detached' }); await page.unroute('**/api/ops')
  // many small ones: at the end of the row «Назад» still goes back
  await bring(field, 'paste', await Promise.all([...Array(10)].map(async (_, i) => ({ name: `мелкая${i}.png`, type: 'image/png', data: await number(String(i)) }))))
  await pane.getByTitle('Отправить').click(); const tiny = pane.locator('li', { has: page.getByLabel('Открыть мелкая9.png') }); await tiny.getByText('1 из 10').waitFor()
  while (await tiny.getByLabel('Дальше').count()) { await tiny.getByLabel('Дальше').click(); await page.waitForTimeout(400) }
  await tiny.getByText('10 из 10').waitFor(); await tiny.getByLabel('Назад').click(); await page.waitForTimeout(400)
  assert.doesNotMatch(await tiny.innerText(), /10 из 10/, '«Назад» at the end of a row of tiny ones moves it'); await tiny.getByLabel('Дальше').waitFor()
  for (let i = 0; i < 10; i++) { await tiny.getByTitle('Убрать').first().click(); await page.getByRole('dialog').getByRole('button', { name: 'Убрать' }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' }); if (i < 9) await page.waitForFunction(n => document.querySelectorAll('aside li img[alt^="мелкая"]').length === n, 9 - i, { timeout: 5000 }).catch(async () => { throw new Error(`left ${await tiny.locator('img').count()} after ${i + 1}`) }) }
  await tiny.waitFor({ state: 'detached' })
  // a large one shows how far it is, and stops when asked
  await page.route('**/api/orgs/o1/files*', () => { /* never answered */ })
  await pane.locator('input[type=file]').last().setInputFiles({ name: 'большой.zip', mimeType: 'application/zip', buffer: Buffer.alloc(30_000_000, 1) }); await pane.getByRole('progressbar').waitFor(); await look('upload')
  await pane.getByTitle('Отменить загрузку').click(); assert.equal(await pane.getByText('большой.zip').count(), 0); await page.unroute('**/api/orgs/o1/files*')

  if (live) {
    // the same session hears a new picture, and brings a file of its own
    await page.locator(field).fill('@dev какое число на этом снимке? Положи его ещё и в файл число.txt и приложи к ответу.')
    await bring(field, 'paste', [{ name: 'image.png', type: 'image/png', data: await number('2957') }]); await pane.getByRole('button', { name: 'Открыть image.png' }).nth(1).waitFor()
    await pane.getByTitle('Отправить').click()
    const c = await answered(title, 2, /2957/); await pane.getByText('число.txt').last().waitFor(); await look('report')
    assert.match(await (await page.request.get(`${BASE}/api/files/${c.files[0].id}`)).text(), /2957/)
    // from outside, with a person's token and curl, as a program would
    const { token } = await post('/api/tokens', { orgId: 'o1', name: 'walk', scope: 'work' })
    const call = async (name: string, args = {}) => { const r = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); return (await mcpAnswer(r)).result.content[0].text as string }
    writeFileSync(join(tmp, 'снаружи.png'), await number('6083'))
    const url = /http\S+/.exec(await call('file_upload'))![0], file = JSON.parse(execFileSync('curl', ['-sS', '-T', join(tmp, 'снаружи.png'), url], { encoding: 'utf8' }))
    assert.equal(file.name, 'снаружи.png'); await call('task_create', { title: 'Снаружи', description: 'Какое число на снимке?', files: [file.id], step: 'В работе', start: true }); await answered('Снаружи', 1, /6083/)
    // and a real program outside opens it through file_get
    const mcp = JSON.stringify({ mcpServers: { sdlc: { type: 'http', url: `${BASE}/api/mcp`, headers: { Authorization: `Bearer ${token}` } } } })
    const told = execFileSync('claude', ['-p', 'Найди задачу «Снаружи», открой её файл через file_get и назови число на нём. Обсуждению не верь, смотри файл.', '--model', 'claude-haiku-5-5', '--mcp-config', mcp, '--strict-mcp-config', '--allowedTools', 'mcp__sdlc__tasks_list,mcp__sdlc__task_get,mcp__sdlc__file_get', '--tools', '', '--setting-sources', 'project', '--max-budget-usd', '0.2', '--output-format', 'stream-json', '--verbose'], { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 120_000 })
    const seen = told.split('\n').some(l => l.includes('"tool_result"') && l.includes('"image"')), end = told.trim().split('\n').map(l => JSON.parse(l)).find(x => x.type === 'result')
    console.log(`снаружи через file_get: ${end.result}`); assert.ok(seen, 'the picture reached the model'); assert.match(end.result, /6083/)
  }
  // the manager's chat: a pasted screenshot waits under the field; refused (no subscription), it stays there
  const chatField = 'textarea[aria-label="Сообщение менеджеру"]'
  await page.goto(`${BASE}/`); await page.getByText('Менеджер проекта').first().click(); await page.locator(chatField).waitFor()
  await bring(chatField, 'paste', [{ name: 'image.png', type: 'image/png', data: await number('4817') }])
  await page.getByRole('button', { name: 'Открыть image.png' }).waitFor(); await look('pm-attached')
  if (!live) {
    await page.locator(chatField).fill('что тут?'); await page.getByTitle('Отправить').click()
    await page.getByRole('alert').getByText(/подписк/).waitFor(); await page.getByRole('button', { name: 'Открыть image.png' }).waitFor()
  }
  if (live) {
    // the manager sees the picture and gives it to a task; after a reload it is still in the chat
    await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-haiku-5-5'], createdAt: 1 })
    await page.locator(chatField).fill('Какое число на скриншоте? Ответь числом и заведи задачу «Число со скриншота» с этим файлом.'); await page.getByTitle('Отправить').click()
    for (const end = Date.now() + 150_000; !(await tasks()).some(t => t.title === 'Число со скриншота');) { assert.ok(Date.now() < end, 'no task from the chat'); await new Promise(r => setTimeout(r, 1000)) }
    const made = (await tasks()).find(t => t.title === 'Число со скриншота')!, snap = (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables.projects[0].pm as Array<Record<string, any>>
    for (const end = Date.now() + 60_000; snap.at(-1)!.busy;) { assert.ok(Date.now() < end); await new Promise(r => setTimeout(r, 1000)); snap.splice(0, snap.length, ...(await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables.projects[0].pm) }
    console.log(`менеджер: ${snap.at(-1)!.text}`); assert.match(snap.at(-1)!.text, /4817/)
    assert.equal(made.files?.[0]?.id, snap.findLast(m => m.by === 'you')!.files[0].id, 'the task has the same file')
    await page.reload(); await page.getByText('Менеджер проекта').first().click(); await page.getByRole('button', { name: 'Открыть image.png' }).waitFor(); await look('pm-answer')
  }
  console.log('ok')
} catch (e) { if (shots) await page.screenshot({ path: join(shots, 'failed.png') }); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)); rmSync(tmp, { recursive: true, force: true }) }
