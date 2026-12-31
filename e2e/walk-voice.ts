/**
 * Dictation on a walk-env of its own: the microphone is a speech file played by Chrome. In the task's chat the
 * words come while it plays, a pause does not end it, a tap does, Esc puts the field back; any other field gets the microphone at its edge,
 * a one-line one too, a search does not.
 * The server fetches its models on the first start (a minute), as it does for anyone.
 * Run: node e2e/walk-voice.ts <16 kHz mono wav with Russian speech, 5 s of silence and speech again> [folder for screenshots and the video]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url).pathname, [wav, shots] = process.argv.slice(2)
const WEB = 5393, BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell'),
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'] })
const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1280, height: 800 }, colorScheme: 'dark', permissions: ['microphone'], ...(shots ? { recordVideo: { dir: shots, size: { width: 1280, height: 800 } } } : {}) })
const page = await context.newPage()
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  for (let t = Date.now(); ; await page.waitForTimeout(1000)) {   // the models come on the server's first start
    const r = await page.request.post(`${BASE}/api/voice?lang=ru`, { headers: { 'x-sdlc': '1' } })
    if (r.ok()) break
    assert.ok(Date.now() - t < 180_000, 'the models did not come')
  }
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('done', 300, { kind: 'end', title: 'Завершено' })], edges: [{ id: 'e1', source: 'in', target: 'done' }] })
  await put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', key: 1, title: 'Голосовой ввод', stepId: 'in', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })

  // a new task's one-line name has the microphone at its edge, the search in a list has none
  const edge = page.locator('.fixed [data-voice-mic]')
  await page.goto(`${BASE}/#/cycle/f1`); await page.getByRole('button', { name: 'Доска' }).click(); await page.getByTitle('Новая задача (C)').click()
  await page.getByPlaceholder('Что нужно сделать').click(); await edge.waitFor(); await shot('voice-name')
  await page.goto('about:blank'); await page.goto(`${BASE}/#/task/TIN-1`)
  await page.locator('[aria-haspopup=listbox]').filter({ hasText: 'Как в цикле' }).click()
  await page.locator('input[placeholder="Человек или агент"]:focus').waitFor(); await page.waitForTimeout(300); await shot('voice-search')
  assert.equal(await edge.count(), 0, 'no microphone in a search')

  // the task's chat: the words come while one speaks, a long pause does not end it, the tap does, the text stays to be sent
  await page.goto(`${BASE}/#/task/TIN-1`); await page.waitForLoadState('networkidle')
  const box = page.locator('[data-task-pane] [data-voice="own"] textarea'), mic = page.getByRole('button', { name: 'Диктовать' }).first()
  await box.click(); await shot('voice-0-still')
  const t0 = Date.now()
  await mic.click()
  await page.getByRole('button', { name: 'Остановить диктовку' }).waitFor()
  await page.locator('[data-voice-mirror] .voice-live').filter({ hasText: /\S/ }).waitFor(); await shot('voice-1-live')
  console.log('first words after', Date.now() - t0, 'ms')
  const heard = async () => (await box.inputValue()).length
  for (let n = await heard(), quiet = Date.now(); Date.now() - quiet < 4000; await page.waitForTimeout(200)) {
    assert.ok(Date.now() - t0 < 40_000, 'no pause in the recording'); const now = await heard(); if (now !== n) { n = now; quiet = Date.now() }
  }
  const first = await heard()
  while (await heard() <= first) { assert.ok(Date.now() - t0 < 50_000, 'the words after the pause did not come'); await page.waitForTimeout(200) }
  await page.getByRole('button', { name: 'Остановить диктовку' }).click()
  await page.getByRole('button', { name: 'Остановить диктовку' }).waitFor({ state: 'detached' }); await page.locator('[data-voice-mirror]').waitFor({ state: 'detached' })
  const said = await box.inputValue()
  console.log('said:', said, 'after', Date.now() - t0, 'ms')
  assert.match(said, /^[А-ЯЁ][а-яё ]{8,}/, 'Russian words with a capital')
  assert.equal(await page.locator('[data-voice-mirror]').count(), 0)
  await shot('voice-2-done')

  // Esc: the field as it was before
  await mic.click(); await page.locator('[data-voice-mirror] .voice-live').filter({ hasText: /\S/ }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await box.inputValue(), said)

  // sent in the middle: what was sent does not come back, the field stays empty
  await box.fill(''); await mic.click()
  await page.locator('[data-voice-mirror] .voice-hint').waitFor()
  assert.equal(await box.getAttribute('placeholder'), '', 'the hint alone, the placeholder under it hidden')
  await shot('voice-1b-empty')
  await page.locator('[data-voice-mirror] .voice-live').filter({ hasText: /\S/ }).waitFor()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Остановить диктовку' }).waitFor({ state: 'detached', timeout: 5000 })
  await page.waitForTimeout(1500)
  assert.equal(await box.inputValue(), '', 'the sent text stays sent')
  assert.equal(await box.getAttribute('placeholder'), 'Новое сообщение, @имя адресует')
  await shot('voice-2b-sent')

  // any other field: the task's description gets the microphone at its edge while it has the focus
  await page.getByText('Добавить описание').click()
  const search = page.locator('textarea:focus')
  await search.click()
  await edge.waitFor(); await shot('voice-3-field')
  await edge.click(); await page.locator('[data-voice-mirror] .voice-live').filter({ hasText: /\S/ }).waitFor(); await shot('voice-4-field-live')
  await edge.click(); await page.getByRole('button', { name: 'Остановить диктовку' }).waitFor({ state: 'detached' })
  assert.match(await search.inputValue(), /[А-ЯЁа-яё]/)

  // the field goes away while one speaks (the screen is left, «Назад» in the onboarding): the recording stops, no audio goes on
  await page.goto(`${BASE}/#/task/TIN-1`); await box.click(); await mic.click()
  await page.locator('[data-voice-mirror] .voice-live').filter({ hasText: /\S/ }).waitFor()
  await page.evaluate(() => { location.hash = "#/open/agents" }); await box.waitFor({ state: "detached" }); await page.waitForTimeout(1000)
  let fed = 0; page.on('request', r => { if (r.url().includes('/api/voice/')) fed++ })
  await page.waitForTimeout(2000)
  assert.equal(fed, 0, 'no audio after the field is gone')
  console.log('WALK_OK')
} catch (e) { await shot("voice-fail").catch(() => {}); throw e } finally { await context.close(); await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
