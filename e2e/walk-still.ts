/**
 * An open task stands still when he answers with a button or sends a message, with the fake engine: every frame's
 * place of the blocks on the screen is measured. Side pane and page, computer and phone, a short and a long thread, the agent
 * waiting and at work.
 * Run: node e2e/walk-still.ts [folder for videos]   (STILL_MEASURE=1 prints the measures too, STILL_ONLY=phone-page takes some of the cases)
 */
import { spawn } from 'node:child_process'
import { readdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, out = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5797), BASE = `http://localhost:${WEB}`
// its first run asks, the one after an answer goes on
const ASKS = 'Запятая ломает цены вида 1 299,50.\n[[вопрос: Чем разделять поля в выгрузке? | Точка с запятой* | Запятая]]'
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '1500', FAKE_SAY: JSON.stringify(Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`SIT-${i + 1}:`, ASKS]))) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const api = await browser.newContext({ locale: 'ru-RU' })
type Row = Record<string, any>
const post = async (path: string, data: unknown) => { const r = await api.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })

type Frame = { t: number; scroll: number; now: string; desc: number | null; box: number | null; old: number | null; h: number; moving: string; over: number; pair: string }
/** Where the blocks stand in every frame, read after its layout. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as any, t0 = performance.now(); w.frames = []; w.shifts = []
  // a slow machine may skip every frame of a slide: what began to slide since the last one counts too
  const began = new Set<Element>(), animate = Element.prototype.animate
  Element.prototype.animate = function (...a) { began.add(this); return animate.apply(this, a) }
  w.po = new PerformanceObserver(l => { for (const e of l.getEntries() as any[]) w.shifts.push([Math.round(e.startTime - t0), +e.value.toFixed(4)]) }); w.po.observe({ type: 'layout-shift' })
  const y = (e?: Element | null) => e ? Math.round(e.getBoundingClientRect().top * 10) / 10 : null
  const step = () => {
    const pane = document.querySelector('aside[data-task-pane]')!, now = [...pane.querySelectorAll('[data-testid=now]')], sc = pane.querySelector<HTMLElement>('.\\@container.overflow-y-auto')!
    const parts: Record<string, Element | null | undefined> = { desc: pane.querySelector('[title="Нажмите, чтобы изменить"]'), box: pane.querySelector('[data-voice=own]'), old: [...pane.querySelectorAll('[data-msg]')].find(e => /Запятая ломает/.test(e.textContent!) && (e as HTMLElement).dataset.side === 'theirs') }
    const moving = Object.keys(parts).filter(k => { for (let e = parts[k]; e && e !== sc; e = e.parentElement) if (began.has(e) || e.getAnimations().length) return true; return false }).join(' '); began.clear()
    // how far any two blocks lie over each other as they are seen: a block still opening shows only its unclipped part, one past the edge of the scroll nothing
    const view = sc.getBoundingClientRect()
    const seen = [...sc.querySelectorAll<HTMLElement>('[data-still] > :not([data-still])')].map(e => { const b = e.getBoundingClientRect(), cut = /^inset\(\S+ \S+ ([\d.]+)(px|%)/.exec(getComputedStyle(e).clipPath)
      return { e, l: b.left, r: b.right, top: b.top, bottom: b.bottom - (cut ? cut[2] === '%' ? b.height * +cut[1] / 100 : +cut[1] : 0) } }).map(b => ({ ...b, top: Math.max(b.top, view.top), bottom: Math.min(b.bottom, view.bottom) })).filter(b => b.bottom - b.top > 1)
    let over = 0, pair = ''
    seen.forEach((a, i) => { for (const b of seen.slice(i + 1)) { const by = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (by > over && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1) { over = by; pair = `${a.e.textContent!.slice(0, 24)} / ${b.e.textContent!.slice(0, 24)}` } } })
    w.frames.push({ moving, over: Math.round(over), pair, t: Math.round(performance.now() - t0), scroll: Math.round(sc.scrollTop), h: sc.scrollHeight, now: now.map(n => `${(n as HTMLElement).dataset.now}:${Math.round(n.getBoundingClientRect().height)}`).join('+'),
      desc: y(parts.desc), box: y(parts.box), old: y(parts.old) })
    w.raf = requestAnimationFrame(step)
  }
  w.raf = requestAnimationFrame(step)
})
const frames = (page: Page) => page.evaluate(() => { const w = window as any; cancelAnimationFrame(w.raf); w.po.disconnect(); return { frames: w.frames as Frame[], shifts: w.shifts as number[][] } })

let bad = 0
try {
  const me = (await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, data: Row) => ({ id, type: 'stage', position: { x, y: 120 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'work'], ['work', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const state = await api.storageState()
  const cases = (['desk', 'phone'] as const).flatMap(screen => (['pane', 'page'] as const).flatMap(mode => (['short', 'long'] as const).flatMap(size => (['button', 'comment', 'comment-at-work'] as const).map(act => ({ screen, mode, size, act })))))
    .filter(c => !process.env.STILL_ONLY || Object.values(c).join('-').includes(process.env.STILL_ONLY))
  // two at a time: each has a page and a task of its own
  const one = async ({ screen, mode, size, act }: typeof cases[number], key: number) => {
    const id = `t${key}`, name = `${screen}-${mode}-${size}-${act}`, view = screen === 'desk' ? { width: 1440, height: 900 } : { width: 390, height: 844 }
    const at = Date.now() - 6e6, talk = Array.from({ length: size === 'long' ? 24 : 0 }, (_, i) => ({ id: `${id}-${i}`, at: at + i * 6e4, by: i % 3 ? 'dev' : me, text: `Сообщение ${i + 1}. План понятен, правлю выгрузку, потом проверю в браузере.` }))
    await put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title: 'Выгрузка заказов в CSV', description: 'Менеджер выгружает заказы за месяц и открывает файл в Excel.\n\n- все поля заказа\n- цены с копейками\n- файл открывается без настроек', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: at, updatedAt: Date.now(), log: [{ at: 1, by: me, text: 'создаёт задачу' }], comments: talk })
    const asked = async () => ((await (await api.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables.tasks as Row[]).find(t => t.id === id)!.state === 'waiting'
    for (let n = 0; !await asked(); n++) { assert.ok(n < 60, `${name}: it asks`); await new Promise(r => setTimeout(r, 200)) }
    const context = await browser.newContext({ locale: 'ru-RU', viewport: view, hasTouch: screen === 'phone', storageState: state, colorScheme: 'dark', ...(out ? { recordVideo: { dir: out, size: view } } : {}) }), page = await context.newPage()
    page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(8_000)
    await page.goto(`${BASE}/#/task/SIT-${key}`)
    if (mode === 'pane') await page.getByTitle('Свернуть в панель').dispatchEvent('click')
    const pane = page.locator('aside[data-task-pane]'), box = pane.getByPlaceholder('Новое сообщение, @имя адресует')
    await box.waitFor(); await page.waitForTimeout(700)
    const b = pane.getByTestId('now').getByRole('button', { name: 'Точка с запятой' }); await b.waitFor()
    if (act === 'comment-at-work') { await b.click(); await pane.locator('[data-now=run]').waitFor(); await page.waitForTimeout(200) }
    if (act === 'button') { await watch(page); await page.waitForTimeout(200); await b.dispatchEvent('click') }   // Playwright's own click may scroll first, a hand does not
    else { await box.fill('Ещё добавь номер заказа'); await box.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300); await watch(page); await page.waitForTimeout(200); await pane.getByTitle('Отправить', { exact: true }).dispatchEvent('click') }
    await page.waitForTimeout(3500)
    const got = await frames(page), first = got.frames[0]
    // every change of place, told once
    const steps = got.frames.filter((f, i) => { const p = got.frames[i - 1]; return !p || (['scroll', 'now', 'desc', 'box', 'old', 'h'] as const).some(k => f[k] !== p[k]) })
    if (process.env.STILL_MEASURE) { console.log(`\n${name}  shifts ${JSON.stringify(got.shifts)}`); for (const f of steps.slice(0, Number(process.env.STILL_ROWS ?? 14))) console.log(JSON.stringify(f)) }
    // a block on the screen that changed its place between two frames was sliding there, and an answer with a button leaves the scroll alone
    const jumps = got.frames.flatMap((f, i) => { const p = got.frames[i - 1]; return !p ? [] : (['desc', 'box', 'old'] as const).filter(k => f[k] !== null && p[k] !== null && Math.min(f[k]!, p[k]!) < view.height && Math.abs(f[k]! - p[k]!) > 4 && !`${f.moving} ${p.moving}`.includes(k)).map(k => `${k} ${p[k]} → ${f[k]} at ${f.t}`) })
    const worst = got.frames.reduce((a, b) => b.over > a.over ? b : a)
    if (worst.over > 2) jumps.push(`blocks lie over each other by ${worst.over} at ${worst.t}: ${worst.pair}`)
    if (act === 'button' && got.frames.some(f => f.scroll !== first.scroll)) jumps.push('the scroll moved')
    if (act === 'button' && await pane.locator('button.popover', { hasText: 'Анна' }).count()) jumps.push('a line tells him of his own message')
    // what he sent is there whole once the slide is over
    if (act !== 'button') { const cut = await pane.locator('[data-msg]', { hasText: 'Ещё добавь номер заказа' }).last().evaluate(e => { for (let p: Element | null = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.clipPath !== 'none' || +s.opacity < 1) return `${s.clipPath} ${s.opacity}` } return '' }); if (cut) jumps.push(`his message is still hidden: ${cut}`) }
    if (out) await page.waitForTimeout(2000)   // the recording lags behind the page: its end would be cut off
    if (jumps.length) { bad++; console.error(`${name}: ${jumps.join('; ')}`) } else console.log(`${name}: still`)
    await context.close(); if (out) renameSync((await page.video()!.path()), join(out, `${name}.webm`))
  }
  const left = cases.map((c, i) => [c, i + 1] as const)
  await Promise.all(Array.from({ length: Number(process.env.STILL_AT_ONCE ?? 2) }, async () => { for (let c = left.shift(); c; c = left.shift()) await one(...c) }))
  assert.equal(bad, 0, 'nothing jumps'); console.log('ok')
} catch (e) { console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
