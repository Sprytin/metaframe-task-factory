/**
 * The photo of an organization, no model is called: its owner points at the mark in the organization's menu, a
 * camera shows, a press takes a picture; a member sees it at once and has no camera; the phone shows the camera without pointing.
 * Run: node e2e/walk-org-photo.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5691, BASE = `http://localhost:${WEB}`, PW = 'e2e-password-1'
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5692', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const newPage = async (phone = false, colorScheme: 'dark' | 'light' = 'dark') => {
  const c = await browser.newContext({ locale: 'ru-RU', viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, colorScheme, deviceScaleFactor: 2 }); c.setDefaultTimeout(10_000)
  const p = await c.newPage(); p.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); return p
}
const post = async (p: Page, path: string, data: unknown) => { const r = await p.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: join(shots, `${name}.png`) }) } }
const menu = (p: Page) => p.getByRole('menu', { name: 'Организации' })
const open = async (p: Page) => {
  await p.goto(BASE); await p.locator('[data-org], .stage').first().waitFor(); if (await p.locator('[data-org]').count()) await p.locator('[data-org]').first().click()
  const wide = p.getByTitle(/^Развернуть панель/).first(); await p.locator('.stage').waitFor(); if (await wide.count()) { await wide.click(); await p.waitForTimeout(400) }   // it slides out, and what moves closes a menu
  await p.getByRole('button', { name: /^Организация:/ }).click(); await menu(p).waitFor()
}
const camera = (p: Page) => menu(p).getByRole('button', { name: /фото$/ })
/** A picture 900×600 of one colour with a round middle, as a file. */
const picture = async (p: Page, colour: string) => ({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(await p.evaluate(c => { const k = document.createElement('canvas'); k.width = 900; k.height = 600; const x = k.getContext('2d')!; x.fillStyle = c; x.fillRect(0, 0, 900, 600); x.fillStyle = '#fff'; x.arc(450, 300, 200, 0, 7); x.fill(); return k.toDataURL().split(',')[1] }, colour), 'base64') })
const take = async (p: Page, file: { name: string; mimeType: string; buffer: Buffer }) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), camera(p).click()]); await c.setFiles(file) }
const src = (p: Page) => menu(p).locator('img').first().getAttribute('src')
try {
  const ann = await newPage(), bob = await newPage(false, 'light'), eve = await newPage()
  await post(ann, '/api/auth/signup', { email: 'ann@example.com', name: 'Анна', password: PW })
  await post(ann, '/api/ops', { client: 'e2e', ops: [{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Студия Мария', createdAt: 1 } }, { table: 'projects', op: 'put', id: 'p1', doc: { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 } }] })
  await post(ann, '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' })
  await post(bob, '/api/auth/signup', { email: 'bob@example.com', name: 'Борис', password: PW }); await post(bob, '/api/invites/accept', { orgId: 'o1' })
  await open(ann); await open(bob)
  assert.equal(await camera(bob).count(), 0, 'a member has no camera'); assert.equal(await menu(ann).locator('img').count(), 0)
  await camera(ann).hover(); await shot(ann, '1-hover')
  // not a picture: said in the menu, nothing changes
  await take(ann, { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('no') }); await menu(ann).getByText('Это не похоже на картинку').waitFor(); await shot(ann, '2-refused')
  await take(ann, await picture(ann, '#2f7d5b')); await menu(ann).locator('img').first().waitFor(); const first = await src(ann)
  assert.equal(await menu(ann).getByRole('alert').count(), 0)
  await ann.mouse.move(900, 600); await shot(ann, '3-set')
  await menu(bob).locator('img').first().waitFor(); assert.equal(await src(bob), first, 'a member sees it with no reload'); await shot(bob, '4-member-light')
  // the phone: the camera is there at once, and the same press puts another photo in its place
  const phone = await newPage(true); await post(phone, '/api/auth/login', { email: 'ann@example.com', password: PW }); await open(phone); await shot(phone, '5-phone')
  await take(phone, await picture(phone, '#b4432f'))
  for (const p of [phone, ann, bob]) await p.waitForFunction(f => { const i = document.querySelector('[role=menu] img'); return i && i.getAttribute('src') !== f }, first)
  await shot(phone, '6-phone-replaced')
  // whoever is invited sees it on the link and among the invitations
  const { invites } = await post(ann, '/api/orgs/o1/invites', { email: 'eve@example.com', role: 'member' })
  await eve.goto(`${BASE}/#/invite/${invites.find((i: { email: string }) => i.email === 'eve@example.com').token}`); await eve.getByText('Студия Мария').first().waitFor(); assert.equal(await eve.locator('img[src^="data:image"]').count(), 1); await shot(eve, '7-invite')
  await post(eve, '/api/auth/signup', { email: 'eve@example.com', name: 'Ева', password: PW }); await eve.goto('about:blank'); await eve.goto(BASE)
  await eve.locator('[data-invite] img').waitFor(); await shot(eve, '8-invite-row')
  await eve.getByRole('button', { name: 'Вступить' }).click(); await eve.locator('.stage').waitFor(); await eve.evaluate(() => window.dispatchEvent(new CustomEvent('sdlc:gate', { detail: 'orgs' }))); await eve.locator('[data-org] img').waitFor(); await shot(eve, '9-orgs')
  // a set-up left half-way shows the photo too, and a new one from the phone at once
  await ann.evaluate(() => { localStorage.setItem('orgId', 'o1'); localStorage.setItem('onboarding', JSON.stringify({ v: 2, orgId: 'o1', step: 'models' })) }); await ann.reload()
  const half = ann.locator('.onboard-preview img[src^="data:image"]').first(); await half.waitFor(); const was = await half.getAttribute('src')
  await take(phone, await picture(phone, '#0a84ff')); await ann.waitForFunction(w => document.querySelector('.onboard-preview img')?.getAttribute('src') !== w, was); await shot(ann, '10-onboarding')
  console.log('PASS')
} catch (e) { console.error(e); process.exitCode = 1; if (shots) for (const [i, p] of browser.contexts().flatMap(c => c.pages()).entries()) await p.screenshot({ path: join(shots, `failed-${i}.png`) }).catch(() => {}) }
finally { await browser.close(); walk.kill('SIGTERM') }
