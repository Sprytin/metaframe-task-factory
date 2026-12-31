/**
 * The task's thread on a walk-env of its own, no model is called: a chat with the freshest on top, his on the right, an answer
 * quoting what it answers; a message above does not move what he reads or writes, a line leads to the freshest one off the
 * screen. 1440, 390 and 390 over a keyboard.
 * Run: node e2e/walk-thread.ts [folder for screenshots]
 */
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = Number(process.env.WALK_WEB_PORT ?? 5393), BASE = `http://localhost:${WEB}`
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: String(WEB + 1), SDLC_USAGE: 'off', SDLC_MODELS: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => console.error('page:', e.message)); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const board = async (flow: string) => { await page.goto(`${BASE}/#/cycle/${flow}`); await page.getByRole('button', { name: 'Доска' }).click() }   // a cycle's link opens its scheme
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const unfold = async (p = page) => { for (const l of [p.locator('section[data-drop][title]'), p.getByRole('button', { name: /^Ещё \d+$/ })]) while (await l.count()) await l.first().click() }   // «Табло» folds quiet tasks
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 })
  await put('pools', { id: 'pool1', orgId: 'o1', name: 'Основной', members: ['s1'], strategy: 'most-left', slots: 2 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 'pool1', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  const flow = (id: string, name: string, skill?: string) => ({ id, projectId: 'p1', name, color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev', skill }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await put('flows', flow('f1', 'Разработка', 'implement')); await put('flows', flow('f2', 'Без кода'))
  const long = Array.from({ length: 16 }, (_, i) => `- Пункт ${i + 1}: что сделать и как понять, что готово`).join('\n')
  const start = Date.now() - 864e5
  type Msg = { id: string; at: number; by: string; text: string; replyTo?: string; thread?: string }
  const msg = (n: number): Msg => ({ id: `c${n}`, at: start + n * 6e5, by: 'dev', text: `Сообщение ${n}. План понятен, правлю панель задачи, потом проверю в браузере и прогоню тесты.` })
  const stored = async (id: string) => (await (await page.request.get(`${BASE}/api/snapshot`)).json()).tables.tasks.find((t: { id: string }) => t.id === id)
  const save = (id: string, comments: Msg[], description = long) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key: Number(id.slice(1)), title: `Задача ${id}`, description, stepId: 'in', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: Date.now(), comments })
  const says = async (id: string, text: string, replyTo?: string) => { const m = { id: `x${Math.random()}`.replace('.', ''), at: Date.now(), by: 'dev', text, replyTo }; await save(id, [...(await stored(id)).comments, m]); await page.getByText(text).first().waitFor({ state: 'attached' }); await page.waitForTimeout(400) }
  const first = () => page.locator('aside li[data-msg]').first().innerText()
  const top = (id: string) => page.locator(`[data-msg="${id}"]`).evaluate(e => Math.round(e.getBoundingClientRect().top))
  const onScreen = async (text: string) => { const r = (await page.getByText(text).last().boundingBox())!; return r.y > 0 && r.y + r.height < page.viewportSize()!.height }
  const box = page.getByPlaceholder('Новое сообщение, @имя адресует')
  const line = page.locator('aside button.popover')
  let key = 0, meId = (await (await page.request.get(BASE + '/api/me')).json()).user.id
  for (const [name, width, height] of [['desk', 1440, 900], ['phone', 390, 844], ['keyboard', 390, 450]] as const) for (const mode of ['pane', 'page'] as const) {
    const id = `t${++key}`, at = `${name}-${mode}`
    await page.setViewportSize({ width, height }); await save(id, Array.from({ length: 24 }, (_, i) => msg(i + 1)))
    if (mode === 'page') await page.goto(`${BASE}/#/task/${id}`)
    else { await board('f1'); await page.locator('[data-drop]').first().waitFor(); await unfold(); await page.locator('.task-row', { hasText: `Задача ${id}` }).click() }
    await box.waitFor(); await page.waitForTimeout(700); await shot(`${at}-1-open`)
    assert.match(await first(), /Сообщение 24/, at)
    // the freshest is seen at once: itself, or the line that leads to it
    if (await line.count()) { assert.match(await line.innerText(), /Сообщение 24/); await line.click(); await page.waitForTimeout(900) }
    assert.ok(await onScreen('Сообщение 24'), `${at}: the freshest is on the screen`); assert.equal(await line.count(), 0)
    // his own comes on top, the stored order does not change
    await box.fill('Моё сообщение'); await box.press('Enter'); await page.locator('li[data-msg]', { hasText: 'Моё сообщение' }).waitFor(); await page.waitForTimeout(400); await shot(`${at}-2-own`)
    assert.match(await first(), /Моё сообщение/); assert.equal(await page.locator('aside li[data-msg]').first().getAttribute('data-side'), 'mine')
    assert.equal(await page.locator('[data-msg="c24"]').getAttribute('data-side'), 'theirs'); assert.ok(await onScreen('Моё сообщение'), `${at}: his own is on the screen`); assert.ok(await box.isVisible())
    // his bubble has his face beside it; an agent answers in plain text, no bubble
    assert.equal(await page.locator('li[data-msg]', { hasText: 'Моё сообщение' }).locator('span.rounded-full', { hasText: 'E' }).count(), 1, `${at}: his face`)
    assert.equal(await page.locator('[data-msg="c24"] .rounded-2xl').count(), 0, `${at}: an agent's answer is not a bubble`)
    assert.match(await page.locator('[data-msg="c23"]').innerText(), /^\S*\s*dev\n\d\d:\d\d/, `${at}: the next answer in a row names its agent too`)
        assert.equal(await page.locator('[data-msg="c24"] [data-thread]').count(), 1, `${at}: a line joins an answer to the next one down`)
    await page.waitForTimeout(300); assert.equal((await stored(id)).comments.at(-1).text, 'Моё сообщение'); meId = (await stored(id)).comments.at(-1).by
    // his own and an agent's words are selected with the mouse, like any text, and the selection is seen on his violet bubble too
    if (name === 'desk') for (const [text, side] of [['Моё сообщение', 'mine'], ['Сообщение 24.', 'theirs']]) {
      const words = page.locator('aside li[data-msg]').getByText(text).first(), r = (await words.boundingBox())!
      await page.mouse.move(r.x + 1, r.y + 8); await page.mouse.down(); await page.mouse.move(r.x + 120, r.y + 8, { steps: 8 }); await page.mouse.up()
      assert.match(await page.evaluate(() => String(getSelection())), new RegExp(text.slice(0, 8)), `${at}: «${text}» is selected`)
      const lit = await words.evaluate(e => getComputedStyle(e, '::selection').backgroundColor)
      if (side === 'mine') assert.match(lit, /255, 255, 255/, `${at}: the selection on his bubble is ${lit}`)
      await shot(`${at}-sel-${side}`); await page.evaluate(() => getSelection()!.removeAllRanges())
    }
    // the description too: a drag selects its words and does not open the editor
    if (name === 'desk') {
      await page.locator('aside').getByText('Пункт 1:').first().scrollIntoViewIfNeeded()
      const r = (await page.locator('aside').getByText('Пункт 1:').first().boundingBox())!
      await page.mouse.move(r.x + 1, r.y + 8); await page.mouse.down(); await page.mouse.move(r.x + 150, r.y + 8, { steps: 8 }); await page.mouse.up()
      assert.match(await page.evaluate(() => String(getSelection())), /Пункт 1/, `${at}: the description is selected`)
      assert.equal(await page.getByPlaceholder('Что сделать и как понять, что готово').count(), 0, `${at}: a drag does not open the editor`)
      assert.equal(await page.locator('aside [title="Нажмите, чтобы изменить"]').count(), 1, `${at}: the description still says it opens`)
      await page.evaluate(() => getSelection()!.removeAllRanges())
    }
    // he reads below: a new message, then a reply in another branch, then one that lifts the branch he reads
    await page.locator('[data-msg="c18"]').evaluate(e => { const s = e.closest('.overflow-y-auto')!; s.scrollTop += e.getBoundingClientRect().top - s.getBoundingClientRect().top + 20 }); await page.waitForTimeout(300)
    let was = await top('c18')
    await says(id, 'Чужое новое'); assert.ok(Math.abs(await top('c18') - was) <= 1, `${at}: read ${was} → ${await top('c18')}`)
    assert.match(await line.innerText(), /Новое сверху/); await shot(`${at}-3-above`)
    // an answer to an old message comes on top as a message of its own, quoting what it answers
    await says(id, 'Ответ в старую', 'c2'); assert.ok(Math.abs(await top('c18') - was) <= 1, `${at}: an answer above ${was} → ${await top('c18')}`)
    assert.match(await first(), /Ответ в старую/); assert.match(await first(), /Сообщение 2\./)
    // a long answer shows its first paragraph and «Подробнее» opens the rest
    await save(id, [...(await stored(id)).comments, { id: 'long', at: Date.now(), by: 'dev', text: 'Итог ответа.\n\nПодробности ответа.' }]); await page.locator('[data-msg="long"]').waitFor()
    const rest = page.locator('[data-msg="long"]').getByText('Подробности ответа.')
    assert.ok(!(await rest.isVisible()), `${at}: the rest is folded`); await page.locator('[data-msg="long"]').getByRole('button', { name: 'Подробнее' }).click()
    assert.ok(await rest.isVisible(), `${at}: «Подробнее» opens it`);
    await save(id, [...(await stored(id)).comments, { id: 'list', at: Date.now(), by: 'dev', text: 'Итог со списком.\n- пункт списка' }]); await page.locator('[data-msg="list"]').waitFor()
    assert.ok(!(await page.locator('[data-msg="list"]').getByText('пункт списка').isVisible()), `${at}: a list right under the gist is folded too`)
    assert.equal(await page.locator('[data-msg="c24"]').getByRole('button', { name: 'Подробнее' }).count(), 0, `${at}: one paragraph, nothing to open`)
    const feed18 = page.locator('li[data-msg="c18"]:not([data-thread-side] li)')
    // he answers in a thread, as in Slack: «Ответить в треде» opens it beside the feed, or over it on a narrow pane
    await feed18.getByRole('button', { name: 'Ответить в треде' }).click()
    const side = page.locator('[data-thread-side]'), draft = side.getByPlaceholder('Ответить в треде, @имя адресует')
    await draft.waitFor(); assert.ok(await draft.evaluate(e => e === document.activeElement), `${at}: the thread's field has the focus`)
    assert.match(await side.locator('li[data-msg]').first().innerText(), /Сообщение 18\./, `${at}: the message on top of its thread`)
    await page.keyboard.type('Черновик'); await shot(`${at}-4-thread`)
    const at0 = () => draft.evaluate(e => Math.round(e.getBoundingClientRect().top))
    let was2 = await at0()
    const same = async (why: string) => { assert.ok(Math.abs(await at0() - was2) <= 1, `${at}: ${why} ${was2} → ${await at0()}`); assert.equal(await draft.inputValue(), 'Черновик'); assert.ok(await draft.evaluate(e => e === document.activeElement), `${at}: focus, ${why}`) }
    await says(id, 'Ещё чужое'); await same('a new message')
    // an agent's answer in the thread stands there and not in the feed; the feed counts it under the message
    const answer = async (text: string) => { const m = { id: `x${Math.random()}`.replace('.', ''), at: Date.now(), by: 'dev', text, thread: 'c18' }; await save(id, [...(await stored(id)).comments, m]); await side.getByText(text).waitFor(); await page.waitForTimeout(400) }
    await answer('Ответ в треде'); await same('an answer in the thread')
    assert.equal(await page.locator('[data-msg]', { hasText: 'Ответ в треде' }).count(), 1, `${at}: the answer is in the thread only`)
    // a reload keeps the words; the thread opens again from its count under the message
    if (mode === 'page') {
      await page.reload(); const chip = page.locator('li[data-msg="c18"]:not([data-thread-side] li) button[aria-expanded], li[data-msg="c18"]:not([data-thread-side] li) + li button[aria-expanded]').first()
      await feed18.scrollIntoViewIfNeeded(); assert.match(await chip.innerText(), /1 ответ/); await chip.click()
      await draft.waitFor(); assert.equal(await draft.inputValue(), 'Черновик', `${at}: the words after a reload`); await draft.focus()
    }
    await draft.press('Enter'); await side.locator('li[data-msg]', { hasText: 'Черновик' }).waitFor(); await page.waitForTimeout(400); await shot(`${at}-5-thread-reply`)
    assert.match(await side.locator('li[data-msg]').last().innerText(), /Черновик/, `${at}: his answer is the last in the thread`)
    assert.doesNotMatch(await first(), /Черновик/, `${at}: and not in the feed`); assert.equal(await draft.inputValue(), '')
    await page.waitForTimeout(300); const mine = (await stored(id)).comments.at(-1); assert.equal(mine.thread, 'c18'); assert.equal(mine.to, 'dev', `${at}: it calls the agent of the thread`)
    if (name === 'desk') assert.match(await feed18.innerText(), /2 ответа/, `${at}: the count under the message`)
    // Esc closes the thread, the task stays
    await page.locator('[data-thread-side] li[data-msg]').first().click(); await page.keyboard.press('Escape'); await side.waitFor({ state: 'detached' }); assert.ok(await box.isVisible(), `${at}: the task stays`)
    await page.keyboard.press('Escape'); console.log(at)
  }
  // unseen answers glow with their number, his own do not count; opening the thread reads them, here and on his phone
  const by = ['dev', 'judge', 'tester', 'writer', 'release'], now = Date.now()
  await save('t98', [msg(1), msg(2), msg(3), { ...msg(4), id: 'h4', by: meId, text: 'Мой вопрос' }, ...by.map((x, i) => ({ id: `n${i}`, at: now + i, by: x, text: 'Ответ', thread: 'c1' })), { id: 'n8', at: now + 8, by: meId, text: 'Мой', thread: 'c1' },
    { id: 'o1', at: start, by: 'dev', text: 'Давно', thread: 'c2' }, { id: 'o2', at: now, by: 'judge', text: 'Сейчас', thread: 'c3' }, { id: 'o3', at: now, by: 'dev', text: 'Сейчас', thread: 'h4' }])
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(`${BASE}/#/task/t98`)
  const chips = (p: Page) => p.locator('.thread-chip').allInnerTexts().then(l => l.map(t => t.replace(/\s+/g, ' ').match(/(\+\d+ )?\d+ ответ.*/)![0].trim()))
  const want = ['1 ответ 1 новый', '1 ответ 1 новый', '1 ответ', '+3 6 ответов 5 новых']
  await page.locator('.thread-chip').first().waitFor(); assert.deepEqual(await chips(page), want)
  const phone = await (await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, colorScheme: 'dark', storageState: { cookies: await page.context().cookies(), origins: [] } })).newPage()
  await phone.goto(`${BASE}/#/task/t98`); await phone.locator('.thread-chip').first().waitFor().catch(async e => { if (shots) await phone.screenshot({ path: join(shots, 'failed-phone.png') }); throw e }); assert.deepEqual(await chips(phone), want, 'the phone says the same')
  for (const [p, name] of [[page, 'desk'], [phone, 'phone']] as const) for (const theme of ['light', 'dark']) {
    await p.evaluate(t => localStorage.setItem('appearance', t), theme); await p.reload(); await p.locator('.thread-chip').last().scrollIntoViewIfNeeded(); await p.waitForTimeout(400)
    for (const c of await p.locator('.thread-chip').all()) { const b = (await c.boundingBox())!; assert.ok(b.x >= 0 && b.x + b.width <= p.viewportSize()!.width, `${name}: a chip fits`) }
    if (shots) await p.screenshot({ path: join(shots, `new-${name}-${theme}.png`) })
  }
  await page.locator('.thread-chip').last().click(); await page.locator('[data-thread-side]').waitFor()
  await phone.locator('.thread-chip[data-new="5"]').waitFor({ state: 'detached' }); assert.deepEqual(await chips(phone), [...want.slice(0, 3), '+3 6 ответов'], 'read on the phone at once')
  await page.reload(); await page.locator('.thread-chip').first().waitFor(); assert.deepEqual(await chips(page), [...want.slice(0, 3), '+3 6 ответов'], 'and after a reload')
  // an answer written before the last one he saw, but come after he closed the thread, is new
  await save('t98', [...(await stored('t98')).comments, { id: 'late', at: now + 1, by: 'judge', text: 'С задержкой', thread: 'c1' }])
  for (const p of [page, phone]) { await p.locator('.thread-chip[data-new="1"]', { hasText: '7 ответов' }).waitFor(); assert.equal((await chips(p)).at(-1), '+3 7 ответов 1 новый', 'an answer that came late') }
  if (shots) await page.screenshot({ path: join(shots, 'late.png') })
  // his older message, no line under it, stands apart from the agent's answer below it, and no thread line runs to it
  await save('t99', [msg(1), { ...msg(2), id: 'h2', by: meId, text: 'Мой вопрос' }, msg(3), { ...msg(4), id: 'h4', by: meId, text: 'Спасибо' }])
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(`${BASE}/#/task/t99`); await page.locator('[data-msg="c1"]').waitFor(); await page.waitForTimeout(500)
  const asked = (await page.locator('[data-msg="h2"]').boundingBox())!, under = (await page.locator('[data-msg="c1"]').boundingBox())!
  assert.ok(under.y - (asked.y + asked.height) >= 16, `his message and the answer under it: ${under.y - (asked.y + asked.height)}`)
  assert.equal(await page.locator('[data-msg="c3"] [data-thread]').count(), 0, 'no thread line runs to his message')
  // the way into a thread stands in one place under the message, with answers or without: an agent's, his own, another person's
  const other = '11111111-2222-3333-4444-555555555555', finger = await (await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', storageState: { cookies: await page.context().cookies(), origins: [] } })).newPage()
  // the server signs a new message with who sent it: another person's is told so on the way to the page
  for (const p of [page, finger]) await p.route('**/api/snapshot*', async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace(/("id":"p2"[^}]*?"by":")[^"]+/g, `$1${other}`) }) })
  const three = [{ ...msg(1), id: 'p1' }, { ...msg(2), id: 'p2', by: meId }, { ...msg(3), id: 'p3', by: meId }, { ...msg(4), id: 'p4' }]
  const entry = (p: Page, id: string) => p.locator(`li[data-msg="${id}"] button[aria-expanded], li[data-msg="${id}"] + li:not([data-msg]) button[aria-expanded]`)
  const spots = async (p: Page) => { await p.reload(); await p.locator('[data-msg="p1"]').waitFor(); await p.waitForTimeout(700); const l = []
    for (const m of three) { const b = (await entry(p, m.id).boundingBox())!, t = (await p.locator(`[data-msg="${m.id}"] .md-msg`).boundingBox())!; l.push({ left: b.x, right: b.x + b.width, under: b.y - t.y - t.height }) }
    return l }
  for (const [p, name] of [[page, 'desk'], [finger, 'phone']] as const) {
    const id = name === 'desk' ? 't100' : 't101'   // the server keeps answers once written
    await save(id, three); await p.goto(`${BASE}/#/task/${id}`); const empty = await spots(p)
    assert.equal(await p.locator('[data-msg="p2"]').getAttribute('data-side'), 'theirs', `${name}: another person's message`)
    assert.equal(await p.getByRole('button', { name: 'Ответить в треде' }).count(), 4, `${name}: one way in for each message`)
    await p.mouse.move(0, 0); for (const m of three) assert.equal(await entry(p, m.id).evaluate(e => getComputedStyle(e).opacity), '1', `${name}: seen without a hover`)
    if (shots) await p.screenshot({ path: join(shots, `entry-${name}.png`) })
    for (const m of three) {
      const b = entry(p, m.id); if (name === 'desk') { await b.focus(); await p.keyboard.press('Enter') } else await b.tap()
      const open = p.locator('[data-thread-side]'); await open.locator(`li[data-msg="${m.id}"]`).waitFor(); await p.waitForTimeout(300)
      if (shots) await p.screenshot({ path: join(shots, `entry-${name}-${m.id}.png`) })
      await p.keyboard.press('Escape'); await open.waitFor({ state: 'detached' })
    }
    await save(id, [...three, ...three.map((m, i) => ({ id: `a${i}`, at: start + 9e6 + i, by: 'dev', text: 'Ответ', thread: m.id }))]); const full = await spots(p)
    assert.equal(await p.locator('.thread-chip').count(), 4); if (shots) await p.screenshot({ path: join(shots, `entry-${name}-answers.png`) })
    for (const [i, e] of empty.entries()) { const side = i === 2 ? 'right' : 'left'; assert.ok(Math.abs(e[side] - full[i][side]) <= 10 && Math.abs(e.under - full[i].under) <= 10, `${name} ${three[i].id}: the same place ${JSON.stringify([e, full[i]])}`) }
  }
  console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
