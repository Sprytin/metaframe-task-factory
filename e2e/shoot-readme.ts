/**
 * Shoots the moving pictures of README.md and README.ru.md from the real interface, on a walk-env of its own with demo
 * data. Run it again when those screens or the product's name change, and look at both pages after.
 * The page runs SLOW times slower while it is shot and is put back to its speed after, so the motion is even.
 * Run: node e2e/shoot-readme.ts [en|ru] [intro,board,cycle,agent,manager,accept,limits]   all by default, into docs/media (needs ffmpeg)
 *      SHOOT_OUT=<folder> puts them elsewhere, SHOOT_PORT lets two of them run at once (it takes the next port too)
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Locator, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, out = process.env.SHOOT_OUT ?? join(root, 'docs/media')
const args = process.argv.slice(2), only = args.find(a => a !== 'en' && a !== 'ru')?.split(',')
const SLOW = 3, FPS = 15, WIDTH = 1600, MIN = 60_000
const WEB = Number(process.env.SHOOT_PORT ?? 5631), BASE = `http://localhost:${WEB}`

const WORDS = {
  en: {
    locale: 'en-US', me: 'Anna', org: 'Studio', project: 'Coffee app', key: 'CAF', flow: 'Development',
    steps: { in: 'New', work: 'In progress', check: 'Review', look: 'Your look', done: 'Done' },
    task: 'The order fails above 9 cups', others: ['Dark menu', 'Pay by card', 'Order screen for tablets', 'Tenth coffee is free'],
    ask: 'Every Monday read the new reviews, sort out the complaints and draft the answers. I approve them before they go out.',
    draft: { name: 'Reviews', start: 'Every Monday', steps: [['Draft', 'Reads the reviews, writes answers', 'writer'], ['Approve', 'You read the answers', ''], ['Send', 'Sends what you approved', 'writer']], role: 'Writes to customers' },
    about: 'Customers have been complaining since the morning. Find the cause, fix it, check it.',
    parts: ['Repeat the failure', 'Fix the cause', 'Add a test'],
    work: ['Repeating it: an order for 10 cups fails.', 'Found it: the cup field takes one digit only. Fixing.', 'Fixed. Running the tests.'],
    said: 'Fixed: the cup field took one digit only. An order for 12 cups goes through, and there is a test for it.',
    checking: 'Ordering 9, 10 and 99 cups.',
    checked: 'Checked with 9, 10 and 99 cups. All of them go through.',
    pm: 'Customers want gift cards and order history. Get it going.', answer: 'Made two tasks. Gift cards are already in progress, order history is next.',
    made: ['Gift cards', 'Order history'], act: (t: string) => `Created the task “${t}”`,
    show: 'The order screen is ready. Is it right?', fix: 'Make the button green', fixing: 'Making the button green and looking at the screen.', again: 'The button is green now. Is it right?',
    card: ['Your order', 'Cappuccino', 'Croissant', 'Total', 'Pay'], look: 'Order screen',
  },
  ru: {
    locale: 'ru-RU', me: 'Анна', org: 'Студия', project: 'Приложение кофейни', key: 'CAF', flow: 'Разработка',
    steps: { in: 'Новые', work: 'В работе', check: 'Проверка', look: 'Посмотреть', done: 'Готово' },
    task: 'Заказ падает, если чашек больше 9', others: ['Тёмное меню', 'Оплата картой', 'Экран заказа для планшета', 'Десятый кофе бесплатно'],
    ask: 'Каждый понедельник читай новые отзывы, разбирай жалобы и готовь ответы. Перед отправкой я их одобряю.',
    draft: { name: 'Отзывы', start: 'Каждый понедельник', steps: [['Ответы', 'Читает отзывы, пишет ответы', 'writer'], ['Одобрение', 'Вы читаете ответы', ''], ['Отправка', 'Отправляет одобренное', 'writer']], role: 'Пишет покупателям' },
    about: 'Покупатели жалуются с утра. Найди причину, почини и проверь.',
    parts: ['Повторить поломку', 'Исправить причину', 'Добавить тест'],
    work: ['Повторяю: заказ на 10 чашек падает.', 'Нашёл: в поле чашек влезает только одна цифра. Чиню.', 'Исправил. Прогоняю тесты.'],
    said: 'Исправил: в поле чашек влезала только одна цифра. Заказ на 12 чашек проходит, тест добавил.',
    checking: 'Заказываю 9, 10 и 99 чашек.',
    checked: 'Проверил на 9, 10 и 99 чашках. Все заказы проходят.',
    pm: 'Покупатели просят подарочные карты и историю заказов. Запускай.', answer: 'Завёл две задачи. Подарочные карты уже в работе, история заказов следующая.',
    made: ['Подарочные карты', 'История заказов'], act: (t: string) => `Создал задачу «${t}»`,
    show: 'Экран заказа готов. Всё верно?', fix: 'Сделай кнопку зелёной', fixing: 'Перекрашиваю кнопку и смотрю на экран.', again: 'Кнопка теперь зелёная. Всё верно?',
    card: ['Ваш заказ', 'Капучино', 'Круассан', 'Итого', 'Оплатить'], look: 'Экран заказа',
  },
}
type Lang = keyof typeof WORDS
type Row = Record<string, any>

const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
mkdirSync(out, { recursive: true })

async function shoot(lang: Lang) {
  const w = WORDS[lang], ui = (await import(`../locales/${lang}/ui.json`, { with: { type: 'json' } })).default as Record<string, string>, shared = (await import(`../locales/${lang}/shared.json`, { with: { type: 'json' } })).default as Record<string, string>
  const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, SDLC_LANG: lang, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
  try {
    const first = await browser.newContext({ locale: w.locale }), req = first.request
    const post = async (path: string, data: unknown) => { const r = await req.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
    const put = (table: string, doc: Row) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
    const me = (await post('/api/auth/signup', { email: 'demo@example.com', name: w.me, password: 'demo-password-1' })).user.id as string
    await put('orgs', { id: 'o1', name: w.org, createdAt: 1 })
    await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], slots: 3, createdAt: 1 })
    await put('subscriptions', { id: 's2', orgId: 'o1', name: 'Codex', provider: 'openai', kind: 'plan', models: [], slots: 3, createdAt: 2 })
    for (const [name, engine, model, subscriptionId] of [['dev', 'claude-code', 'claude-opus-5-5', 's1'], ['check', 'codex', 'gpt-6-luna', 's2']]) await put('agents', { id: name, orgId: 'o1', name, engine, model, subscriptionId, role: '', thinking: 'medium', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
    await put('projects', { id: 'p1', orgId: 'o1', name: w.project, key: w.key, createdAt: 1 })
    const node = (id: string, n: number, data: Row) => ({ id, type: 'stage', position: { x: n * 300, y: 0 }, data })
    const flow = (id: string, order: number, look: boolean) => put('flows', { id, projectId: 'p1', name: w.flow, color: '#0a84ff', order, createdAt: 1, updatedAt: 1,
      nodes: [node('in', 0, { kind: 'trigger', title: w.steps.in, channel: 'chat' }), node('work', 1, { kind: 'step', title: w.steps.work, agent: 'dev' }), look ? node('look', 2, { kind: 'human', title: w.steps.look, icon: 'eye' }) : node('check', 2, { kind: 'step', title: w.steps.check, agent: 'check' }), node('done', 3, { kind: 'end', title: w.steps.done })],
      edges: (look ? [['in', 'work'], ['work', 'look'], ['look', 'done']] : [['in', 'work'], ['work', 'check'], ['check', 'done']]).map(([source, target]) => ({ id: source + target, source, target })) })
    const draw = async (name: string, colour: string) => {
      const p = await browser.newPage({ viewport: { width: 640, height: 300 }, deviceScaleFactor: 2 }), [title, a, b, sum, pay] = w.card, money = (n: string) => lang === 'ru' ? `${Number(n) * 100} ₽` : `$${n}`
      await p.setContent(`<style>*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;place-items:center;background:#ece7df;font:16px Inter,Arial,sans-serif;color:#2b211a}.c{width:330px;background:#fff;border-radius:22px;padding:20px 22px;display:grid;gap:11px;box-shadow:0 10px 30px #0002}b{font-size:20px}.s{display:flex;justify-content:space-between}.t{font-weight:700;border-top:1px solid #0001;padding-top:11px}.p{background:${colour};color:#fff;border-radius:12px;text-align:center;padding:11px;font-weight:600}</style>
        <div class=c><b>${title}</b><div class=s><span>${a} × 2</span><span>${money('8')}</span></div><div class=s><span>${b}</span><span>${money('3')}</span></div><div class="s t"><span>${sum}</span><span>${money('11')}</span></div><div class=p>${pay}</div></div>`)
      const data = await p.screenshot(); await p.close()
      const r = await req.post(`${BASE}/api/orgs/o1/files?name=${encodeURIComponent(name)}`, { data, headers: { 'x-sdlc': '1', 'content-type': 'application/octet-stream' } }); assert.ok(r.ok(), await r.text()); return r.json() as Promise<Row>
    }
    await flow('f1', 0, false)
    const [brown, green] = [await draw(`${w.look}.png`, '#7a5236'), await draw(`${w.look} 2.png`, '#2f9e58')]
    const state = await first.storageState()

    /** One moving picture: `set` puts the page in its first frame, `play` is what is seen, `pace` times quicker than it is on the page. */
    const scene = async (name: string, width: number, height: number, set: (s: Stage) => Promise<void>, play: (s: Stage) => Promise<void>, pace = 1) => {
      if (only && !only.includes(name)) return
      if (name === 'accept') await flow('f1', 0, true)
      const ctx = await browser.newContext({ locale: w.locale, viewport: { width, height }, deviceScaleFactor: WIDTH / width, colorScheme: 'dark', storageState: state })
      await ctx.addInitScript(slow => { localStorage.setItem('sidebar', 'hidden')
        // the numbers that run to their new value count by this clock: they go as slow as everything else
        const real = performance.now.bind(performance), ask = window.requestAnimationFrame.bind(window), now = () => real() / slow
        performance.now = now; window.requestAnimationFrame = f => ask(() => f(now())) }, SLOW)
      const page = await ctx.newPage(); page.setDefaultTimeout(15_000); page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
      const s = stage(page), tmp = mkdtempSync(join(tmpdir(), 'shoot-readme-'))
      try {
        await page.goto(BASE); await page.getByText(w.flow).first().waitFor({ state: 'attached' }); await page.waitForTimeout(1500)
        // no agent really works here: what happens is written to the page alone, its server does not hear of it
        await page.route('**/api/ops', r => r.fulfill({ json: { failed: [] } }))
        await page.route('**/subscriptions/status*', r => r.fulfill({ json: { s1: { loggedIn: true }, s2: { loggedIn: true } } }))
        await page.route('**/pm/model', r => r.fulfill({ json: { model: 'claude-opus-5-5', models: ['claude-opus-5-5'], sub: 's1' } }))
        const now = Date.now()
        await s.patch('subscriptions', 's1', { configDir: 'x', status: 'connected', plan: 'Max', limit5h: 74, limitWeek: 61, usageAt: now, reset5hAt: now + 144 * MIN, resetWeekAt: now + 3 * 1440 * MIN })
        await s.patch('subscriptions', 's2', { configDir: 'x', status: 'connected', plan: 'Plus', limit5h: 92, limitWeek: 83, usageAt: now, reset5hAt: now + 251 * MIN, resetWeekAt: now + 5 * 1440 * MIN })
        await set(s); await page.mouse.move(width - 3, height - 3)
        const cdp = await ctx.newCDPSession(page); await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / SLOW })
        await s.cursor(); await page.waitForTimeout(600)
        const frames: Array<{ at: number; file: string }> = []; let on = true
        const eye = (async () => { while (on) {
          const at = performance.now(), { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
          const file = join(tmp, `${String(frames.length).padStart(5, '0')}.png`); writeFileSync(file, Buffer.from(data, 'base64')); frames.push({ at, file })
          await new Promise(r => setTimeout(r, Math.max(0, 1000 * SLOW / FPS / 2 - (performance.now() - at))))
        } })()
        try { await play(s) } catch (e) { await page.screenshot({ path: join(out, `failed-${name}.${lang}.png`) }); throw e } finally { on = false; await eye }
        const end = performance.now(), list = join(tmp, 'list.txt'), file = join(out, `${name}.${lang}.webp`)
        writeFileSync(list, frames.map((f, i) => `file '${f.file}'\nduration ${(((frames[i + 1]?.at ?? end) - f.at) / 1000 / SLOW / pace).toFixed(4)}`).join('\n') + `\nfile '${frames.at(-1)!.file}'\n`)
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', `fps=${FPS},scale=${WIDTH}:-2:flags=lanczos`, '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', '80', '-compression_level', '6', '-loop', '0', '-an', file], { stdio: 'inherit' })
        const secs = (end - frames[0].at) / 1000 / SLOW / pace, mb = statSync(file).size / 1e6
        console.log(`${name}.${lang}: ${secs.toFixed(1)} s, ${mb.toFixed(2)} MB, ${frames.length} shots`)
        if (secs < 5 || secs > 12.5 || mb > 3) { console.error(`${name}.${lang}: 5 to 12 s and up to 3 MB are allowed`); process.exitCode = 1 }
      } catch (e) { console.error(`${name}.${lang}:`, (e as Error).message); process.exitCode = 1 }
      finally { rmSync(tmp, { recursive: true, force: true }); await ctx.close(); if (name === 'accept') await flow('f1', 0, false) }
    }

    type Stage = ReturnType<typeof stage>
    const stage = (page: Page) => {
      const wait = (ms: number) => page.waitForTimeout(ms * SLOW)
      const patch = (table: string, id: string, doc: Row) => page.evaluate(async ([table, id, doc]) => { const { db } = await import('/src/db.ts' as string); await db.table(table).put({ ...await db.table(table).get(id), id, ...doc as Row }) }, [table, id, doc] as const)
      const point = async (x: number, y: number, ms = 550) => { await page.evaluate(([x, y, ms]) => { const el = document.getElementById('shoot-cursor')!; el.animate([{ transform: el.style.transform }, { transform: `translate(${x}px, ${y}px)` }], { duration: ms, easing: 'cubic-bezier(.4,0,.2,1)' }); el.style.transform = `translate(${x}px, ${y}px)` }, [x, y, ms]); await wait(ms) }
      const s = {
        page, wait, patch, point,
        /** A drawn pointer: the browser's own is not in a screenshot. */
        cursor: () => page.evaluate(() => { const el = document.createElement('div'); el.id = 'shoot-cursor'; el.style.cssText = `position:fixed;left:0;top:0;z-index:99999;pointer-events:none;transform:translate(${innerWidth * .6}px, ${innerHeight + 10}px)`
          el.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" style="filter:drop-shadow(0 1px 2px #000a)"><path d="M4 2l15 11.5-7 .8-3.6 6.2z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>'; document.body.append(el) }),
        click: async (l: Locator, away = true) => {
          const b = (await l.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await point(x, y)
          await page.evaluate(([x, y]) => { const r = document.createElement('div'); r.style.cssText = `position:fixed;left:${x - 16}px;top:${y - 16}px;width:32px;height:32px;border-radius:50%;background:#fff6;z-index:99998;pointer-events:none`; document.body.append(r); r.animate([{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.3)', opacity: 0 }], { duration: 350, fill: 'forwards' }).finished.then(() => r.remove()) }, [x, y])
          await l.click(); if (away) await page.mouse.move(page.viewportSize()!.width - 3, page.viewportSize()!.height - 3)
        },
        type: async (l: Locator, text: string, ms: number) => { await l.focus(); for (const c of text) { await page.keyboard.insertText(c); await wait(ms / text.length) } },
        task: (id: string, key: number, title: string, stepId: string, min = 3, more: Row = {}) => { const now = Date.now(), since = now - min * MIN - 5000, works = stepId === 'work' || stepId === 'check'
          return patch('tasks', id, { projectId: 'p1', flowId: 'f1', key, title, stepId, priority: 'normal', costUsd: +(min * 0.09).toFixed(2), workMin: min || undefined, createdAt: key, updatedAt: since, state: works ? 'running' : 'queued',
            agentRun: works ? { step: stepId, status: 'running' } : undefined, stepTime: works ? { step: stepId, since, work: 0, active: since } : undefined, ...more }) },
        card: (title: string) => page.locator('.task-row', { hasText: title }).first(),
        /** The board puts a moved card in its new column at once; here it is seen on the way. */
        fly: async (title: string, move: () => Promise<unknown>, ms = 750) => {
          const shot = `data:image/png;base64,${(await s.card(title).screenshot()).toString('base64')}`   // a copy of the markup would lay itself out anew
          await s.card(title).evaluate((el, [title, shot]) => { const b = el.getBoundingClientRect(), g = document.createElement('img'); g.src = shot; g.id = 'shoot-fly'
            g.style.cssText = `position:fixed;left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px;border-radius:${getComputedStyle(el).borderRadius};z-index:9000;pointer-events:none;box-shadow:0 18px 40px #000a`; document.body.append(g)
            const hide = document.createElement('style'); hide.id = 'shoot-hide'; document.head.append(hide)
            const mark = () => { for (const c of document.querySelectorAll<HTMLElement>('.task-row')) c.style.opacity = c.textContent!.includes(title as string) ? '0' : '' }
            mark(); const eye = new MutationObserver(mark); eye.observe(document.body, { subtree: true, childList: true }); (window as any).shootEye = eye }, [title, shot])
          await move(); await page.waitForTimeout(250)
          await page.evaluate(async ([title, ms]) => { const g = document.getElementById('shoot-fly')!, to = [...document.querySelectorAll<HTMLElement>('.task-row')].find(c => c.textContent!.includes(title as string))!, a = g.getBoundingClientRect(), b = to.getBoundingClientRect(), dx = b.x - a.x, dy = b.y - a.y
            await g.animate([{ transform: 'none' }, { transform: `translate(${dx / 2}px, ${dy / 2 - 14}px) rotate(1.5deg) scale(1.03)` }, { transform: `translate(${dx}px, ${dy}px)` }], { duration: ms as number, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' }).finished
            ;(window as any).shootEye.disconnect(); to.style.opacity = ''; document.getElementById('shoot-hide')?.remove(); g.remove() }, [title, ms] as const)
        },
        open: async () => { for (const id of Object.values(w.steps)) { const f = page.locator(`section[data-drop][title="${id}"]`); if (await f.count()) await f.click(); await page.waitForTimeout(150) } },
      }
      return s
    }
    const board = async (s: Stage) => {
      const [a, b, c, d] = w.others
      // opened by hand while they are empty, the columns stay open and nothing moves but the cards
      await s.page.goto(`${BASE}/#/board/f1`); await s.page.locator('section[title]').first().waitFor(); await s.page.waitForTimeout(700); await s.open()
      await s.task('t2', 2, a, 'done', 14); await s.task('t4', 4, b, 'check', 7); await s.task('t5', 5, c, 'work', 6); await s.task('t6', 6, d, 'in', 0)
      await s.page.waitForTimeout(700)
    }

    // the end of the onboarding's film (src/Promo.tsx): the tasks fly into the mark, the name comes out, then the last words
    await scene('intro', 1200, 640, async s => {
      const { page } = s
      // what comes before the end is hurried through by the film's own clock, the end goes as slow as every scene here
      await page.addInitScript(() => { const later = window.setTimeout.bind(window); (window as any).shootClock = 0.3; (window as any).setTimeout = (f: () => void, ms = 0) => later(f, ms * (window as any).shootClock) })
      await page.evaluate(() => { localStorage.setItem('orgId', 'o1'); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId: 'o1', projectId: 'p1', step: 'tour' })) })
      await page.reload(); await page.locator('.promo').waitFor()
      await page.addStyleTag({ content: '.promo :is(.way, .cta, .cap), #shoot-cursor { display: none !important } .promo .spot { height: 150px !important } .promo[data-at=many] .film [data-scene=shots] { opacity: 0; transition: none }' })
      const until = (sel: string) => page.locator(sel).waitFor({ state: 'attached', timeout: 90_000 }), clock = (n: number) => page.evaluate(n => { (window as any).shootClock = n }, n)
      await until('.promo img.on[data-k=board-release]'); await clock(1); await until('.promo img.on[data-k=board-done]'); await clock(SLOW); await page.waitForTimeout(2300)
      const cdp = await page.context().newCDPSession(page); await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / SLOW })
      await until('.promo[data-at=many]')
    }, async s => { await s.page.locator('.promo[data-at=turn]').waitFor({ timeout: 60_000 }); await s.wait(3600) }, 1.4)

    await scene('board', 960, 600, async s => { await board(s); await s.task('t9', 9, w.task, 'in', 0) }, async s => {
      const t = (step: string, min: number) => s.task('t9', 9, w.task, step, min)
      await s.wait(1100); await s.fly(w.task, () => t('work', 0)); await s.wait(700)
      await t('work', 2); await s.fly(w.others[1], () => s.task('t4', 4, w.others[1], 'done', 9)); await s.wait(500)
      await t('work', 4); await s.wait(300); await s.fly(w.task, () => t('check', 5)); await s.wait(500)
      await s.fly(w.others[3], () => s.task('t6', 6, w.others[3], 'work', 0)); await s.wait(700); await t('check', 7); await s.wait(500)
      await s.fly(w.task, () => t('done', 8)); await s.wait(1900)
    })

    await scene('cycle', 960, 700, async s => {
      const d = w.draft
      await s.page.route('**/api/orgs/*/assist', async r => { await s.wait(1300); await r.fulfill({ json: { data: { name: d.name, start: { title: d.start, channel: 'cron', schedule: undefined },
        steps: d.steps.map(([title, about, agent]) => agent ? { kind: 'step', title, about, agent } : { kind: 'human', title, about, icon: 'eye' }),
        agents: [{ name: 'writer', role: d.role, why: d.role, prompt: d.role, size: 'middle', tools: [], connectors: [] }], skills: [], needs: [] } } }) })
      await s.page.goto(`${BASE}/#/board/f1`); await s.page.waitForTimeout(900)
      await s.page.getByTitle(ui['ui.app.expand_the_sidebar_ctrl']).click(); await s.page.getByRole('button', { name: shared['shared.cycle_draft.new_cycle'], exact: true }).first().click()
      await s.page.locator('[data-new-cycle] textarea').waitFor(); await s.page.keyboard.press('Control+\\'); await s.page.mouse.move(957, 697); await s.page.waitForTimeout(800)
    }, async s => {
      const sheet = s.page.locator('[data-new-cycle]')
      await s.wait(500); await s.type(sheet.locator('textarea'), w.ask, 2000); await s.wait(250); await s.page.keyboard.press('Enter')
      await s.page.locator('[data-draft-steps]').waitFor(); await s.wait(1500)
      const create = sheet.getByRole('button', { name: ui['ui.new_cycle.create_cycle'] })
      await create.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'smooth' })); await s.wait(500); await s.click(create); await sheet.waitFor({ state: 'detached' }); await s.wait(300); await s.click(s.page.getByRole('button', { name: ui['ui.app.flow'], exact: true })); await s.point(525, 420, 300); await s.wait(150)
      await s.page.mouse.move(525, 362); await s.page.keyboard.down('Control'); for (let n = 0; n < 24; n++) { await s.page.mouse.wheel(0, -15); await s.wait(25) }
      await s.page.keyboard.up('Control'); await s.wait(1900)
    })

    const agentAt = async (s: Stage, now: number, on: string, more: Row = {}) => s.patch('tasks', 't9', { checklist: w.parts.map((text, i) => ({ text, ...(i < now ? { done: true } : {}) })), costUsd: [0.12, 0.31, 0.58, 0.74][now], stepId: on,
      ...(on === 'work' ? { stepTime: { step: 'work', since: Date.now() - (now * 2 + 2) * MIN - 5000, work: 0, active: Date.now() - (now * 2 + 2) * MIN - 5000 } } : {}), ...more })
    const run = (s: Stage, id: string, agent: string, stepId: 'work' | 'check', said: string[], min: number, usd: number, live = true) => { const at = Date.now() - min * MIN
      return s.patch('runs', id, { orgId: 'o1', taskId: 't9', flowId: 'f1', stepId, agent, step: w.steps[stepId], status: live ? 'running' : 'ok', sessionId: id, subscriptionId: 's1', startedAt: at, endedAt: live ? undefined : Date.now(), usd,
        config: { model: 'claude-opus-5-5', thinking: 'medium', permissions: 'auto', environment: 'local', lifetime: 'task', systemPrompt: '', tools: [], mcp: [], skills: [], off: [] }, entries: [{ at, why: '' }],
        turns: said.map((body, i) => ({ n: i + 1, at: at + i, ms: 60_000, inTok: 9000, cached: 7000, outTok: 300, usd: usd / said.length, entry: 0, live: live && i === said.length - 1, input: [], output: [{ kind: 'text', body }, { kind: 'call', tool: 'Bash', body: 'npm test' }] })) }) }
    await scene('agent', 960, 600, async s => {
      await s.task('t9', 9, w.task, 'work', 2, { description: w.about, comments: [], log: [] }); await agentAt(s, 0, 'work'); await run(s, 'r1', 'dev', 'work', [w.work[0]], 2, 0.12)
      await s.page.goto(`${BASE}/#/task/${w.key}-9`); await s.page.getByTestId('now').waitFor(); await s.page.waitForTimeout(1200)
    }, async s => {
      const say = (id: string, by: string, text: string, to?: string) => ({ id, at: Date.now(), by, text, ...(to ? { to } : {}) }), t = Date.now()
      await s.wait(1300); await agentAt(s, 1, 'work'); await run(s, 'r1', 'dev', 'work', w.work.slice(0, 2), 4, 0.31)
      await s.wait(1700); await agentAt(s, 2, 'work'); await run(s, 'r1', 'dev', 'work', w.work, 6, 0.58)
      await s.wait(1500); await agentAt(s, 3, 'work'); await s.wait(500)
      const one = say('c1', 'dev', w.said); await run(s, 'r1', 'dev', 'work', w.work, 7, 0.74, false); await run(s, 'r2', 'check', 'check', [w.checking], 0, 0.02)
      await agentAt(s, 3, 'check', { comments: [one], agentRun: { step: 'check', status: 'running' }, stepTime: { step: 'check', since: t, work: 0, active: t } })
      await s.wait(1500); await run(s, 'r2', 'check', 'check', [w.checked], 2, 0.16, false)
      await agentAt(s, 3, 'done', { state: 'queued', agentRun: undefined, stepTime: undefined, costUsd: 0.9, comments: [one, say('c2', 'check', w.checked)] }); await s.wait(700)
      await s.click(s.page.locator('button.popover')); await s.wait(2600)
    })

    await scene('manager', 1040, 600, async s => { await s.page.route('**/projects/p1/pm', r => r.fulfill({ body: '{"done":true}\n', contentType: 'application/x-ndjson' })); await board(s); await s.card(w.others[3]).evaluate(el => { for (let e = el.parentElement; e; e = e.parentElement) e.scrollLeft = 0 }) }, async s => {
      const field = s.page.getByLabel(ui['ui.pm_chat.message_to_the_manager']), [one, two] = w.made, at = Date.now(), acts = w.made.map(t => ({ text: w.act(t) }))
      const log = (text: string, done: number, busy: boolean) => s.patch('projects', 'p1', { pm: [{ id: 'm1', at, by: 'you', who: me, text: w.pm }, { id: 'm2', at: at + 1, by: 'pm', text, busy, acts: acts.slice(0, done) }] })
      await s.wait(500); await s.type(field, w.pm, 1700); await s.wait(250); await field.press('Enter'); await log('', 0, true); await s.wait(1000)
      await log('', 1, true); await s.task('n1', 10, one, 'in', 0); await s.wait(700); await log('', 2, true); await s.task('n2', 11, two, 'in', 0); await s.wait(700)
      await s.fly(one, () => s.task('n1', 10, one, 'work', 0)); const words = w.answer.split(' ')
      for (let n = 2; n < words.length; n += 2) { await log(words.slice(0, n).join(' '), 2, true); await s.wait(130) }
      await log(w.answer, 2, false); await s.wait(2300)
    })

    await scene('accept', 960, 620, async s => {
      const t = Date.now()
      await s.task('t9', 9, w.look, 'look', 5, { state: 'waiting', came: 'work', comments: [{ id: 'q1', at: t - 2 * MIN, by: 'dev', text: w.show, files: [brown] }] })
      await s.page.goto(`${BASE}/#/task/${w.key}-9`); await s.page.getByTestId('now').waitFor(); await s.page.waitForTimeout(1500)
    }, async s => {
      const t = Date.now(), now = s.page.getByTestId('now'), press = (key: string, from = ui) => now.getByRole('button', { name: from[key], exact: true })
      await s.wait(1200); await s.click(press('ui.task_panel.send_back')); await s.wait(250); await s.type(now.getByPlaceholder(ui['ui.question.what_to_fix']), w.fix, 1000)
      await s.click(now.getByTitle(ui['ui.question.send_answer']))
      const old = [{ id: 'q1', at: t - 2 * MIN, by: 'dev', text: w.show, files: [brown] }, { id: 'a1', at: Date.now(), by: me, text: w.fix }]
      await s.task('t9', 9, w.look, 'work', 5, { comments: old, came: undefined, stepTime: { step: 'work', since: Date.now() - 5000, work: 0, active: Date.now() - 5000 } }); await run(s, 'r3', 'dev', 'work', [w.fixing], 0, 0.02); await s.wait(1900); await run(s, 'r3', 'dev', 'work', [w.fixing], 1, 0.27, false)
      await s.task('t9', 9, w.look, 'look', 8, { state: 'waiting', came: 'work', back: undefined, comments: [...old, { id: 'q2', at: Date.now(), by: 'dev', text: w.again, files: [green] }] })
      await s.wait(1700); await s.click(press('shared.runner.accept', shared)); await s.wait(2200)
    })

    await scene('limits', 1040, 560, async s => {
      await board(s); await s.task('t9', 9, w.task, 'work', 3)
      await s.page.goto(`${BASE}/#/open/subs`); await s.page.waitForTimeout(700); await s.page.getByTitle(ui['ui.app.expand_the_sidebar_ctrl']).click(); await s.page.waitForTimeout(1200)
    }, async s => {
      const left = (id: string, limit5h: number, limitWeek: number) => s.patch('subscriptions', id, { limit5h, limitWeek })
      await s.wait(900); await left('s1', 71, 60); await s.wait(1000); await left('s2', 88, 82); await s.wait(1000); await left('s1', 67, 59); await s.wait(1100)
      await s.click(s.page.locator('aside').getByText(w.project, { exact: true })); await s.wait(1200)
      await s.task('t9', 9, w.task, 'work', 5); await s.wait(900); await s.task('t5', 5, w.others[2], 'work', 9); await s.wait(900); await s.task('t9', 9, w.task, 'done', 6); await s.wait(2000)
    })
  } finally { const gone = new Promise(r => walk.once('exit', r)); walk.kill('SIGTERM'); await gone }
}
try { for (const lang of ['en', 'ru'] as const) if (!args.some(a => a === 'en' || a === 'ru') || args.includes(lang)) await shoot(lang) }
finally { await browser.close() }
