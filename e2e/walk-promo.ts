/**
 * The promo in the onboarding (src/Promo.tsx) on a walk-env of its own, no model is called: it plays to «Теперь ваша
 * очередь», its button and «Пропустить» lead to the first task, the whole scheme is in the picture when the camera comes
 * near, the task stays one card from the filled window to «Готово», the mark counts to 99 before the name comes out, and
 * with reduced motion it opens on the last scene. Its screens are in the language of the page, in English where there are none, and only those come.
 * Run: node e2e/walk-promo.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5621, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5622', SDLC_LANG: 'en', SDLC_OPEN_SIGNUP: '1', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
const errors: string[] = []
page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1', 'accept-language': 'ru' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const tour = async (page: Page, orgId = 'o1', projectId = 'p1') => {
  await page.evaluate(([orgId, projectId]) => { localStorage.setItem('orgId', orgId); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId, projectId, step: 'tour' })) }, [orgId, projectId])
  await page.reload({ waitUntil: 'commit' }); await page.locator('.promo').waitFor()
}
const open = async () => { await tour(page); await page.getByRole('region', { name: 'Как работает цикл' }).waitFor() }
const caption = (line: string) => page.locator('.promo .cap:not(.out)').getByText(line, { exact: true }).waitFor()
const task = page.getByRole('heading', { name: 'Первая задача' }), cta = page.getByRole('button', { name: 'Создать первую задачу' })
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  // a browser drawing without a GPU fails a decode when many run at once: here more than four
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode; let busy = 0
    HTMLImageElement.prototype.decode = function () {
      if (busy >= 4) return Promise.reject(new DOMException('The source image cannot be decoded.', 'EncodingError'))
      busy++; return decode.call(this).finally(() => busy--)
    }
  })
  await page.goto(BASE)

  // a newcomer in each browser, an account of their own: the account's language is stronger than the browser's
  await Promise.all([['ru-RU', 'ru'], ['en-US', 'en'], ['zh-CN', 'en'], ['de-DE', 'en']].map(async ([lang, set]) => {
    const ctx = await browser.newContext({ locale: lang, viewport: { width: 1440, height: 900 } }), own = await ctx.newPage(), sets = new Set<string>(), said: string[] = []
    own.setDefaultTimeout(60_000)
    own.on('request', r => { const m = /\/promo\/(\w+)\/[^/]+\.webp$/.exec(new URL(r.url()).pathname); if (m && r.resourceType() === 'image') sets.add(m[1]) })
    const send = (path: string, data: unknown) => own.evaluate(async ([path, data]) => { const r = await fetch(path as string, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1' }, body: JSON.stringify(data) }); return { ok: r.ok, text: await r.text() } }, [path, data])
    await own.goto(BASE); await own.locator('input[type=email]').waitFor(); said.push(await own.locator('body').innerText())
    const no = await send('/api/auth/login', { email: 'nobody@example.com', password: 'wrong-password' }); assert.ok(!no.ok); said.push(no.text)
    const up = await send('/api/auth/signup', { email: `${lang}@example.com`, name: 'E2E', password: 'e2e-password-1' }); assert.ok(up.ok, up.text)
    const org = `o-${lang}`, project = `p-${lang}`
    const put = await send('/api/ops', { client: lang, ops: [{ table: 'orgs', op: 'put', id: org, doc: { id: org, name: 'Org', createdAt: 1 } }, { table: 'projects', op: 'put', id: project, doc: { id: project, orgId: org, name: 'Tiny', key: 'TIN', createdAt: 1 } }] }); assert.ok(put.ok, put.text)
    await tour(own, org, project)
    await own.waitForFunction(() => { const all = [...document.querySelectorAll<HTMLImageElement>('.promo img')]; return all.length > 30 && all.every(i => i.complete && i.naturalWidth) })
    if (shots) { await own.waitForTimeout(6000); await own.screenshot({ path: join(shots, `hero-${lang}.png`) }) }
    said.push(await own.locator('body').innerText())
    assert.deepEqual([...sets], [set], lang)
    for (const text of said) assert.equal(/[а-яё]/i.test(text.replaceAll('Русский', '')), set === 'ru', `${lang}: ${text}`)
    await ctx.close()
  }))

  // the board fails on a bad line for longer than the promo once waited: it asks again and plays whole, never an empty
  // slab and never a jump to the last words
  const t = Date.now(); await page.route(/\/board\.webp$/, r => Date.now() - t < 32_000 ? r.abort() : r.continue())
  await open(); await page.locator('.promo .slab.up').waitFor({ timeout: 90_000 })
  assert.ok(Date.now() - t > 32_000, `the board rose ${Date.now() - t} ms in, before its picture came`)
  assert.equal(await cta.count(), 0, 'the promo jumped to its last words')
  assert.ok(await page.locator('.promo .slab img').evaluate(i => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0), 'the board rose empty'); await page.waitForTimeout(3000); await shot('late-board'); await page.unrouteAll()

  await open(); await page.waitForTimeout(2500); await shot('open'); await page.waitForTimeout(4500); await shot('hero')
  await caption('Собран из ваших шагов'); await page.waitForTimeout(4300)
  // the camera is near: all five steps, the last one too, stand clear of the fading edge (3 %)
  const right = await page.locator('.promo .cam').evaluate((el, x) => { const m = new DOMMatrix(getComputedStyle(el).transform); return m.a > 1 ? m.e + x * m.a : NaN }, 1376)
  assert.ok(right < 1440 * 0.97, `the scheme ends at ${right} of 1440`); await shot('scheme')
  await caption('Напишите, что нужно сделать'); await page.waitForTimeout(4500); await shot('new-task')
  // the pressed window is what turns into the card: every frame till the board has it shows one or the other
  await page.locator('.promo .fly.on').waitFor()
  const gone = await page.evaluate(async () => {
    const seen = (card: string) => +getComputedStyle(document.querySelector(`[data-card=${card}]`)!).opacity; let gone = 0
    for (const end = performance.now() + 2200; performance.now() < end;) { await new Promise(requestAnimationFrame); if (Math.max(seen('card-new'), seen('card-work')) < .95) gone++ }
    return gone
  })
  assert.equal(gone, 0, `the task is not seen in ${gone} frames`); await shot('work')
  await caption('Второй агент проверяет'); await page.waitForTimeout(1900); await shot('check')
  await caption('Вы только принимаете работу'); await page.waitForTimeout(1900); await shot('done')
  assert.equal(await page.locator('.promo [data-card=card-done]').evaluate(e => getComputedStyle(e).opacity), '1')
  await page.locator('.promo[data-at=many]').waitFor(); await page.waitForTimeout(4000); await shot('many')
  assert.equal(await page.locator('.promo .cap.out').count(), 1, 'no words over the many agents')
  await page.locator('.promo .lockup.word').waitFor(); await page.waitForTimeout(2000); await shot('name')
  assert.match(await page.locator('.promo .lockup .mark').innerHTML(), /99/)
  await cta.waitFor({ timeout: 30_000 }); await page.waitForTimeout(2500); await shot('turn')
  assert.equal(await page.locator('.promo [data-scene=turn]').innerText().then(t => t.replace(/\s+/g, ' ').trim()), 'Теперь ваша очередь Создать первую задачу')
  await page.keyboard.press('Enter'); await task.waitFor()   // the button has the focus when it comes

  await open(); await page.getByRole('button', { name: 'Пропустить' }).click(); await task.waitFor(); await shot('first-task')

  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.setViewportSize({ width: 390, height: 844 })
  await open(); await cta.waitFor({ timeout: 3000 }); await page.waitForTimeout(2000); await shot('phone-turn')
  const b = (await cta.boundingBox())!; assert.ok(b.x >= 0 && b.x + b.width <= 390 && b.height >= 44, JSON.stringify(b))
  await cta.click(); await task.waitFor()
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await open(); await caption('Собран из ваших шагов'); await page.waitForTimeout(4300); await shot('phone-scheme')
  assert.deepEqual(errors, []); console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM') }
