/**
 * A long description typed into an open task stands still: while other people and the agent keep changing the task and
 * the server answers late, every frame's scroll, text and caret are read. Nothing goes back, nothing jumps, no older text is sent.
 * Run: node e2e/walk-edit-still.ts [folder for screenshots]   (EDIT_ONLY=3 takes one case: the lag is only worth reading then)
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5871), BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
const post = async (path: string, data: unknown) => { const r = await context.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const op = (o: Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [o] })
const put = (table: string, doc: { id: string } & Record<string, unknown>) => op({ table, op: 'put', id: doc.id, doc })
const LONG = Array.from({ length: 70 }, (_, i) => `Строка ${i + 1}: менеджер выгружает заказы за месяц и открывает файл в Excel.`).join('\n')
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1, edges: [{ id: 'e', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }],
    nodes: [['in', 'trigger', 'Входящие'], ['work', 'human', 'В работе'], ['done', 'end', 'Завершено']].map(([id, kind, title], i) => ({ id, type: 'stage', position: { x: i * 300, y: 0 }, data: { kind, title } })) })
  const talk = (length: number) => Array.from({ length }, (_, i) => ({ id: `c${i}`, at: 1e12 + i * 6e4, by: 'dev', text: `Сообщение ${i + 1}. План понятен, правлю выгрузку, потом проверю.` }))
  // a project as large as a real one: what is saved on every key is read again with all of it
  await post('/api/ops', { client: 'e2e', ops: Array.from({ length: 300 }, (_, i) => ({ table: 'tasks', op: 'put', id: `o${i}`, doc: { id: `o${i}`, projectId: 'p1', flowId: 'f1', key: 100 + i, title: `Задача ${i}`, description: LONG.slice(0, 1500), comments: talk(12), stepId: i % 10 ? 'done' : 'work', state: 'queued', priority: 'normal', createdAt: 1, updatedAt: 1 } })) })
  const bad: string[] = []
  // where he types, how long the thread under the text is, how many times slower the computer is; each has a page and a task of its own
  const one = async ([where, said, slow]: readonly ['end' | 'middle', number, number], key: number) => {
    const id = `t${key}`, name = `${where}, ${said} messages, x${slow}`
    const own = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark', storageState: await context.storageState() })
    if (key === 2) { await (await own.newPage()).goto(BASE); await new Promise(r => setTimeout(r, 1500)) }   // another tab of the browser follows the feed
    const page = await own.newPage()
    page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(15_000)
    await put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title: 'Выгрузка заказов', description: LONG, comments: talk(said), stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1, updatedAt: 1 })
    await page.goto(`${BASE}/#/task/TIN-${key}`)
    await page.getByTitle('Нажмите, чтобы изменить', { exact: true }).click()
    const field = page.getByPlaceholder('Что сделать и как понять, что готово'); await field.waitFor()
    // the caret where the text is edited, in the middle of the screen
    const from = where === 'end' ? LONG.length : LONG.indexOf('\nСтрока 36')
    await field.evaluate((el: HTMLTextAreaElement, [at, share]) => {
      el.focus(); el.setSelectionRange(at, at)
      const sc = el.closest('.overflow-y-auto')!; sc.scrollTop += el.getBoundingClientRect().top + el.offsetHeight * share - innerHeight / 2
    }, [from, where === 'end' ? 1 : 0.5] as const)
    await page.route('**/api/ops', async r => { await new Promise(ok => setTimeout(ok, 40 + Math.random() * 150)); await r.continue().catch(() => {}) })
    await (await own.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow }); await page.waitForTimeout(400)
    await field.evaluate((el: HTMLTextAreaElement) => {
      const w = window as any, sc = el.closest('.overflow-y-auto')!; w.frames = []; w.lag = []; w.live = true; w.raws = 0
      const seen = () => w.frames.push([Math.round(sc.scrollTop), el.value.length, el.selectionStart, el.isConnected])
      sc.addEventListener('scroll', () => w.raws++)
      el.addEventListener('keydown', () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => w.lag.push(performance.now() - t))) })
      const tick = () => { seen(); if (w.live) requestAnimationFrame(tick) }; tick()
    })
    const sent: number[] = []; page.on('request', r => { if (r.url().endsWith('/api/ops')) for (const o of r.postDataJSON().ops) if (o.changes?.description) sent.push(o.changes.description.length) })
    let busy = true
    const others = (async () => { for (let n = 0; busy; n++) { await op({ table: 'tasks', op: 'patch', id, changes: { log: [{ at: Date.now(), text: `шаг ${n}` }], updatedAt: Date.now() } }); await new Promise(r => setTimeout(r, 50)) } })()
    const words = ' Поле заказа с копейками и датой, чтобы файл открывался без настроек.\nНовая строка, ещё одно требование.'
    await page.keyboard.type(words, { delay: 45 }); const saves = sent.length; await page.waitForTimeout(1200)
    busy = false; await others;
    const { frames, lag, raws } = await page.evaluate(() => { const w = window as any; w.live = false; return { frames: w.frames as Array<[number, number, number, boolean]>, lag: (w.lag as number[]).sort((a, b) => a - b), raws: w.raws as number } })
    const back = frames.filter((f, i) => i && (f[1] < frames[i - 1][1] || f[2] < frames[i - 1][2])).length, caret = frames.filter(f => f[2] - from !== f[1] - LONG.length).length
    const scrolls = frames.flatMap((f, i) => i && Math.abs(f[0] - frames[i - 1][0]) > 1 ? [f[0] - frames[i - 1][0]] : [])
    const ok = await field.inputValue() === LONG.slice(0, from) + words + LONG.slice(from)
    console.log(name, JSON.stringify({ top: frames[0][0], frames: frames.length, back, caret, scrolls, raws, ok, saves, lagMid: Math.round(lag[lag.length >> 1]), lagWorst: Math.round(lag.at(-1)!) }))
    if (shots) await page.screenshot({ path: join(shots, `edit-${key}.png`) })
    if (sent.some((n, i) => i && n < sent[i - 1])) bad.push(`${name}: an older text was sent over a newer one`)
    // a save redraws the whole page and reads the board again: it waits for a pause, or the frames drop on every key
    if (saves > 4) bad.push(`${name}: saved ${saves} times while he typed`)
    if (back || caret || !ok) bad.push(`${name}: the text or the caret went back`)
    if (scrolls.some(s => s < 0 || s > 40)) bad.push(`${name}: the page jumped by ${scrolls}`)
    // a text from outside still comes into the field he stands in, once his own is on the server
    await page.waitForFunction(() => sessionStorage.getItem('sdlc-sync-queue') === '[]')
    // the text he began with, put back by someone: it is theirs, and his next letter goes into it
    await op({ table: 'tasks', op: 'patch', id, changes: { description: LONG, updatedAt: Date.now() } })
    await page.waitForFunction(t => (document.activeElement as HTMLTextAreaElement).value === t, LONG).catch(() => bad.push(`${name}: the older text put back did not come`))
    await page.keyboard.type('я'); await page.waitForTimeout(900)
    await page.waitForFunction(() => sessionStorage.getItem('sdlc-sync-queue') === '[]')
    const kept = ((await (await context.request.get(BASE + '/api/snapshot')).json()).tables.tasks as Array<{ id: string; description: string }>).find(t => t.id === id)!.description
    if (kept.length !== LONG.length + 1 || kept.includes('с копейками')) bad.push(`${name}: a letter brought back the text that was taken out`)
    await op({ table: 'tasks', op: 'patch', id, changes: { description: 'Чужой текст', updatedAt: Date.now() } })
    await page.waitForFunction(() => (document.activeElement as HTMLTextAreaElement).value === 'Чужой текст').catch(() => bad.push(`${name}: a text from outside did not come`))
    // a reload right after the last letter, before any pause: the letters are kept
    await page.keyboard.type(' и ещё'); await page.reload()
    await page.getByText('Чужой текст и ещё').first().waitFor().catch(() => bad.push(`${name}: a reload took the last letters`))
    await own.close()
  }
  const left = ([['end', 0, 1], ['middle', 40, 1], ['end', 2, 4], ['middle', 0, 4]] as const).map((c, i) => [c, i + 1] as const).filter(([, k]) => !process.env.EDIT_ONLY || process.env.EDIT_ONLY === String(k))
  // two at a time: more windows than that slow each other down
  await Promise.all([0, 1].map(async () => { for (let c = left.shift(); c; c = left.shift()) { const [what, key] = c; await one(what, key).catch(e => bad.push(`${what}: ${e}`)) } }))
  assert.deepEqual(bad, []); console.log('ok')
} catch (e) { console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
