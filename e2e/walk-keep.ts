/**
 * What a person wrote is never lost, on a walk-env of its own: no model is called, the manager is the
 * tests' fake engine. Every case looks at the field, the thread and the server: typing and sending over a hot update, a reload, a
 * closed pane, a restart of the server, a refusal, an agent and a second tab writing at the same moment.
 * Run: node e2e/walk-keep.ts [folder for screenshots]   (KEEP_ONLY=<part of a name> for some of the cases)
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { connectMachine } from './machine.ts'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], only = process.env.KEEP_ONLY
const tmp = mkdtempSync(join(tmpdir(), 'sdlc-keep-')), asked = join(tmp, 'pm.jsonl')
const WEB = 5395, BASE = `http://localhost:${WEB}`
const env: NodeJS.ProcessEnv = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5396', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_PASS_ENV: 'FAKE_', SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_PM_FILE: asked, FAKE_PM_SLEEP: '2500', FAKE_PM_SAY: 'Ответ менеджера' }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let out = ''
const said = (w: string, from = 0) => new Promise<void>((ok, no) => { const t = setInterval(() => { if (out.indexOf(w, from) >= 0) { clearInterval(t); ok() } }, 50); walk.once('exit', () => { clearInterval(t); no(new Error(out)) }) })
walk.stdout.on('data', d => { out += d }); await said('WALK_READY')
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
const page = await ctx.newPage(); page.setDefaultTimeout(8000)

type Msg = { id: string; at: number; by: string; text: string; replyTo?: string }
const post = async (path: string, data: unknown) => { const r = await ctx.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`) }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
const stored = async (id: string) => (await (await ctx.request.get(`${BASE}/api/snapshot`)).json()).tables.tasks.find((t: { id: string }) => t.id === id) as { description?: string; priority?: string; comments?: Msg[] }
const texts = async (id: string) => ((await stored(id)).comments ?? []).map(c => c.text)
const until = async (why: string, f: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await f().catch(() => false)) { if (Date.now() > end) throw new Error(why); await new Promise(r => setTimeout(r, 100)) } }
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
/** What a release does to an open page: the file is written anew and Vite sends the update. */
const hot = async (...files: string[]) => { for (const f of files) utimesSync(join(root, 'src', f), new Date(), new Date()); await page.waitForTimeout(1500); await page.locator('aside, textarea').first().waitFor() }
const restart = async () => { const from = out.length; process.kill(walk.pid!, 'SIGUSR2'); await said('WALK_SERVER_RESTARTED', from) }

const box = (p: Page = page) => p.getByPlaceholder('Новое сообщение, @имя адресует')
const row = (text: string, p: Page = page) => p.locator('aside [data-msg]', { hasText: text }).last()
/** From the board: a link to a task the browser has not got yet opens there, the project's page stays where it is. */
const open = async (id: string, p: Page = page) => { if (p.url() === 'about:blank') { await p.goto(`${BASE}/#/board/f1`); await p.waitForFunction(async id => { const { db } = await import('/src/db.ts' as string); return !!await db.tasks.get(id) }, id) } await p.goto(`${BASE}/#/task/${id}`); await box(p).waitFor(); await p.waitForTimeout(300) }
let n = 0, bad = 0
const task = async () => { const id = `t${++n}`; await put('tasks', { id, projectId: 'p1', flowId: 'f1', key: n, title: `Задача ${id}`, stepId: 'in', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: Date.now(), comments: [{ id: `${id}a`, at: 1, by: 'dev', text: 'Вопрос агента' }] }); return id }
/** The agent's message, written as the runner does: on the server's own copy of the thread. */
const agent = async (id: string, text: string) => { const t = await stored(id); await post('/api/ops', { client: 'agent', ops: [{ table: 'tasks', op: 'patch', id, changes: { comments: [...t.comments!, { id: `x${Math.random()}`.replace('.', ''), at: Date.now(), by: 'dev', text }] } }] }) }
// no case here deletes anything: a page that sends it takes its own cache's clearing for a person's edit
const gone: string[] = []; ctx.on('request', r => { if (r.url().endsWith('/api/ops')) for (const o of r.postDataJSON()?.ops ?? []) if (o.op === 'delete') gone.push(`${o.table}/${o.id}`) })
const it = async (name: string, f: (id: string) => Promise<void>) => {
  if (only && !name.includes(only)) return
  try { const id = await task(); gone.length = 0; await open(id); await f(id); assert.deepEqual(gone, [], 'deleted at the server'); console.log(`ok    ${name}`) }
  catch (e) { bad++; await shot(`failed-${bad}`); console.log(`FAIL  ${name}: ${(e as Error).message.split('\n').slice(0, 4).join(' ')}`) }
  finally { await ctx.unrouteAll({ behavior: 'ignoreErrors' }); await page.goto('about:blank') }
}

let machine: Awaited<ReturnType<typeof connectMachine>> | undefined
try {
  await post('/api/auth/signup', { email: 'e2e@example.com', name: 'E2E', password: 'e2e-password-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', createdAt: 1 })
  await put('secrets', { id: 'k1', orgId: 'o1', name: 'KEY', value: 'not-a-key', createdAt: 1 })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'Claude API', provider: 'anthropic', kind: 'api', secretName: 'KEY', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], createdAt: 1 })
  machine = await connectMachine(env, (await (await ctx.request.post(`${BASE}/api/orgs/o1/runtimes`, { headers: { 'x-sdlc': '1' } })).json()).code)
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Tiny', key: 'TIN', createdAt: 1 })
  const node = (id: string, x: number, data: Record<string, unknown>) => ({ id, type: 'stage', position: { x, y: 0 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#0a84ff', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'human', title: 'В работе' }), node('done', 600, { kind: 'end', title: 'Завершено' })],
    edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  await page.goto(BASE); await page.waitForTimeout(1500)

  for (const files of [['App.tsx', 'Board.tsx', 'McpPage.tsx'], ['db.ts'], ['sync.ts']]) {
    const on = files.join('+')
    await it(`message: typing, hot update of ${on}`, async () => { await box().fill('Черновик'); await hot(...files); assert.equal(await box().inputValue(), 'Черновик') })
    await it(`message: hot update of ${on}, then sent`, async id => {
      await hot(...files); await box().fill('После обновления'); await box().press('Enter')
      await until('not on the server', async () => (await texts(id)).includes('После обновления')); await row('После обновления').waitFor()
      await agent(id, 'Из ленты'); await row('Из ленты').waitFor()   // the new module follows the feed, the old one let it go
    })
    await it(`message: sent, hot update of ${on} at once`, async id => {
      await box().fill('Сразу'); await box().press('Enter'); await hot(...files)
      await until('not on the server', async () => (await texts(id)).filter(t => t === 'Сразу').length === 1); await row('Сразу').waitFor()
    })
  }
  const replyBox = (p: Page = page) => p.getByPlaceholder('Ответ: dev')
  const toReply = async (text: string) => { await row('Вопрос агента').getByRole('button', { name: 'Ответить' }).click(); await replyBox().fill(text) }
  const send = async (text: string, p: Page = page) => { await box(p).fill(text); await box(p).press('Enter') }
  const refuse = (why: string) => ctx.route('**/api/ops', async r => { const ops = r.request().postDataJSON().ops as unknown[]; await r.fulfill({ json: { ok: false, failed: ops.map((_, i) => ({ i, error: why })) } }) })
  /** Holds what the page sends until it is let go. */
  const hold = async () => { let go = () => {}; const gate = new Promise<void>(r => { go = r }); await ctx.route('**/api/ops', async r => { await gate; await r.continue() }); return go }

  await it('message: the draft is the task\'s own over a reload, a closed pane and another task', async id => {
    const other = await task()
    await box().fill('Мой черновик'); await page.reload(); await box().waitFor(); assert.equal(await box().inputValue(), 'Мой черновик')
    await open(other); assert.equal(await box().inputValue(), ''); await box().fill('Второй')
    await open(id); assert.equal(await box().inputValue(), 'Мой черновик')
    await box().press('Enter'); await until('not on the server', async () => (await texts(id)).includes('Мой черновик'))
    await page.reload(); await box().waitFor(); assert.equal(await box().inputValue(), '', 'a sent draft does not come back')
  })
  await it('reply: the draft over a hot update, a reload and a closed pane', async id => {
    await toReply('Черновик ответа'); await hot('db.ts'); await replyBox().waitFor(); assert.equal(await replyBox().inputValue(), 'Черновик ответа')
    await page.reload(); await replyBox().waitFor(); assert.equal(await replyBox().inputValue(), 'Черновик ответа')
    await open(await task()); assert.equal(await replyBox().count(), 0); await open(id); assert.equal(await replyBox().inputValue(), 'Черновик ответа')
    await replyBox().press('Enter'); await until('not on the server', async () => (await texts(id)).includes('Черновик ответа')); assert.equal((await stored(id)).comments!.at(-1)!.replyTo, `${id}a`)
    await page.reload(); await box().waitFor(); await page.waitForTimeout(500); assert.equal(await replyBox().count(), 0)
  })
  await it('message: «отправляется» until the server has it, also over a reload', async id => {
    const go = await hold(); await send('Долго идёт'); await row('Долго идёт').getByText('Отправляется').waitFor(); await shot('sending')
    await page.reload(); await row('Долго идёт').getByText('Отправляется').waitFor()
    go(); await until('not on the server', async () => (await texts(id)).filter(t => t === 'Долго идёт').length === 1)
    await until('still «отправляется»', async () => await page.getByText('Отправляется').count() === 0); await row('Долго идёт').waitFor()
  })
  await it('message: sent while the server restarts', async id => {
    const up = restart(); await page.waitForTimeout(150); await send('При перезапуске'); await page.reload(); await up
    await until('not on the server', async () => (await texts(id)).filter(t => t === 'При перезапуске').length === 1, 40_000)
    await open(id); await row('При перезапуске').waitFor()
  })
  await it('message: refused, the words are back with the reason', async id => {
    await refuse('Нет доступа'); await send('Отказ'); await until('not back', async () => await box().inputValue() === 'Отказ')
    await page.getByText('Не отправлено: Нет доступа').waitFor(); assert.equal(await page.locator('aside [data-msg]', { hasText: 'Отказ' }).count(), 0); await shot('refused')
    await page.reload(); await box().waitFor(); assert.equal(await box().inputValue(), 'Отказ')
    await ctx.unrouteAll(); await box().press('Enter'); await until('not on the server', async () => (await texts(id)).includes('Отказ')); assert.equal(await page.getByText('Не отправлено').count(), 0)
  })
  await it('message: refused by the whole request, the next one already begun', async () => {
    let no = () => {}; const gate = new Promise<void>(r => { no = r })
    await ctx.route('**/api/ops', async r => { await gate; await r.fulfill({ status: 400, json: { error: 'Плохой запрос' } }) })
    await send('Первое'); await box().fill('Второе'); no(); await until('both stay', async () => /^Первое\s+Второе$/.test(await box().inputValue()))
  })
  await it('reply: refused, the words are back under their message', async () => {
    await toReply('Отказ ответу'); await refuse('Нет доступа'); await replyBox().press('Enter')
    await until('not back', async () => await replyBox().inputValue() === 'Отказ ответу'); await page.getByText('Не отправлено: Нет доступа').waitFor()
  })
  await it('message: an agent writes while mine is on its way', async id => {
    const go = await hold(); await send('Моё'); await page.waitForTimeout(200); await agent(id, 'Агент в то же время')
    await row('Агент в то же время').waitFor(); await row('Моё').waitFor(); go()
    await until('one is lost', async () => { const t = await texts(id); return t.includes('Моё') && t.includes('Агент в то же время') && t.includes('Вопрос агента') }); await page.waitForTimeout(300)
    await row('Агент в то же время').waitFor(); await row('Моё').waitFor()
  })
  await it('message: two tabs at once, the second one is not the one that reads the feed', async id => {
    const two = await ctx.newPage(); await open(id, two)
    try {
      const go = await hold(); await send('Из первой'); await send('Из второй', two); await agent(id, 'Агент третьим'); await row('Агент третьим', two).waitFor(); await page.waitForTimeout(300)
      await row('Из второй', two).waitFor(); await row('Из первой').waitFor(); go()
      await until('one is lost', async () => { const t = await texts(id); return ['Из первой', 'Из второй', 'Агент третьим', 'Вопрос агента'].every(x => t.filter(y => y === x).length === 1) })
      for (const p of [page, two]) for (const x of ['Из первой', 'Из второй', 'Агент третьим']) await row(x, p).waitFor()
    } finally { await two.close() }
  })

  // the description is saved as it is typed
  const desc = () => page.getByPlaceholder('Что сделать и как понять, что готово')
  const write = async (text: string) => { await page.getByText('Добавить описание').click(); await desc().fill(text) }
  await it('description: typing over a hot update, a reload at once and a restart', async id => {
    await write('Описание раз'); await hot('db.ts'); await until('not on the server', async () => (await stored(id)).description === 'Описание раз')
    await page.getByTitle('Нажмите, чтобы изменить', { exact: true }).click(); const up = restart(); await desc().fill('Описание два'); await page.reload(); await up
    await until('not on the server', async () => (await stored(id)).description === 'Описание два', 40_000)
  })
  await it('description: Esc brings back what was there', async id => {
    await post('/api/ops', { client: 'other', ops: [{ table: 'tasks', op: 'patch', id, changes: { description: 'Было' } }] })
    await page.getByTitle('Нажмите, чтобы изменить', { exact: true }).click(); await desc().fill('Стало'); await until('not on the server', async () => (await stored(id)).description === 'Стало')
    await desc().press('Escape'); await until('not back', async () => (await stored(id)).description === 'Было'); await page.waitForTimeout(300); assert.equal(await page.getByText('Не сохранено').count(), 0)
  })
  await it('description: an agent writes a message meanwhile', async id => {
    const go = await hold(); await write('Моё описание'); await agent(id, 'Пишу')
    await post('/api/ops', { client: 'other', ops: [{ table: 'tasks', op: 'patch', id, changes: { priority: 'urgent' } }] }); await row('Пишу').waitFor(); assert.equal(await desc().inputValue(), 'Моё описание'); go()
    await until('lost', async () => (await stored(id)).description === 'Моё описание' && (await texts(id)).includes('Пишу'))
    assert.equal((await stored(id)).priority, 'urgent', 'only the description was sent')
  })
  await it('description: refused, the words can be put back', async id => {
    await refuse('Нет доступа'); await write('Отказ описанию'); await page.getByText('Не сохранено: Нет доступа').waitFor(); await shot('description-refused')
    await page.reload(); await page.getByText('Не сохранено: Нет доступа').waitFor(); await ctx.unrouteAll(); await page.getByRole('button', { name: 'Вернуть текст' }).click()
    await until('not on the server', async () => (await stored(id)).description === 'Отказ описанию'); await page.getByText('Не сохранено').waitFor({ state: 'detached' })
  })

  // the forms: nothing is on the server yet, the words are only here
  await it('new task: the form in the middle over a reload, closed it is gone', async () => {
    const name = page.getByPlaceholder('Что нужно сделать'), about = page.getByPlaceholder('Описание: что сделать и как понять, что готово'), form = page.locator('[data-new-task=middle]')
    await page.getByTitle('Закрыть (Esc)').first().click(); await page.getByTitle('Новая задача (C)').click(); await name.fill('Новая с доски'); await about.fill('Её описание')
    await page.reload(); await form.waitFor(); await shot('new-task-reloaded')
    assert.equal(await form.locator('input').first().inputValue(), 'Новая с доски'); assert.equal(await about.inputValue(), 'Её описание')
    await page.keyboard.press('Escape'); await form.waitFor({ state: 'detached' }); await page.reload(); await page.getByTitle('Новая задача (C)').waitFor(); await page.waitForTimeout(500); assert.equal(await form.count(), 0)
  })
  await it('new task: another person of the same cycle at this browser does not get it', async () => {
    const name = page.getByPlaceholder('Что нужно сделать'), form = page.locator('[data-new-task]'), add = page.getByTitle('Новая задача (C)'), ann = { email: 'e2e@example.com', password: 'e2e-password-1' }, bob = { email: 'bob@example.com', password: 'e2e-password-2' }
    const board = async () => { await page.goto(`${BASE}/#/board/f1`); await page.reload(); await add.waitFor(); await page.waitForTimeout(500) }
    await post('/api/orgs/o1/invites', { email: bob.email })
    await page.getByTitle('Закрыть (Esc)').first().click(); await add.click(); await name.fill('Личное Ани'); await page.getByTitle('Открепить в окно').click()
    // her session ended, he signs in; then she is back
    await ctx.clearCookies(); await post('/api/auth/signup', { ...bob, name: 'Борис' }); await post('/api/invites/accept', { orgId: 'o1' }); await board(); await shot('new-task-other-person'); assert.equal(await form.count(), 0, 'after the session ended')
    await ctx.clearCookies(); await post('/api/auth/login', ann); await board(); assert.equal(await name.inputValue(), 'Личное Ани')
    // she signs out herself, with the window open
    await page.getByRole('button', { name: /^Профиль/ }).click(); await page.getByRole('menuitem', { name: 'Выйти' }).click(); await page.getByLabel('Пароль').waitFor()
    assert.ok(!await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }).includes('Личное Ани')), 'signed out, still in the browser')
    await post('/api/auth/login', bob); await board(); assert.equal(await form.count(), 0, 'after signing out')
    await ctx.clearCookies(); await post('/api/auth/login', ann); await page.evaluate(() => localStorage.removeItem('newTaskAt')); await board(); assert.equal(await form.count(), 0)
  })
  await it('new skill: the words and the written skill wait over a reload, closed they are gone', async () => {
    const title = page.getByPlaceholder('Название', { exact: true }), words = page.getByPlaceholder('Что должен уметь агент? Своими словами'), body = page.locator('.nokey textarea')
    const show = async () => { await page.getByRole('button', { name: 'Новый скилл' }).click() }
    await page.getByTitle('Закрыть (Esc)').first().click(); await page.goto(`${BASE}/#/open/skills`); await show(); await title.fill('Релиз'); await words.fill('Собери сборку. Проверь её')
    await page.reload(); await show(); await shot('new-skill-reloaded'); assert.equal(await title.inputValue(), 'Релиз'); assert.equal(await words.inputValue(), 'Собери сборку. Проверь её')
    await ctx.route('**/assist**', r => r.abort())   // the template writes it
    await page.getByRole('button', { name: 'Собрать', exact: true }).click(); await page.getByRole('button', { name: 'Править' }).click({ timeout: 30_000 }); await body.fill('Своя правка')
    await page.reload(); await show(); await page.getByText('Своя правка').waitFor(); await page.getByTitle('Назад к описанию').click(); assert.equal(await words.inputValue(), 'Собери сборку. Проверь её')
    await page.keyboard.press('Escape'); await words.waitFor({ state: 'detached' }); await show(); assert.equal(await words.inputValue(), ''); assert.equal(await title.inputValue(), '')
  })

  // the manager: the real server with the tests' fake engine
  const pm = () => page.getByLabel('Сообщение менеджеру'), toPm = async () => { await page.goto(`${BASE}/#/open/project`); await page.reload(); const tab = page.getByRole('button', { name: 'Менеджер проекта' }); await tab.first().waitFor(); await page.waitForTimeout(1000); if (!await pm().count()) await tab.first().click(); await pm().waitFor() }
  const asks = (q: string) => existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(l => l && String(JSON.parse(l).prompt).endsWith(`:\n${q}`)).length : 0
  const inLog = async (q: string) => ((await (await ctx.request.get(`${BASE}/api/snapshot`)).json()).tables.projects[0].pm ?? []).filter((m: { text: string }) => m.text === q).length as number
  const ready = () => page.getByTitle('Остановить').waitFor({ state: 'detached', timeout: 15_000 })
  await it('manager: the draft over a hot update, a reload and another page', async () => {
    await toPm(); await pm().fill('Черновик менеджеру'); await hot('db.ts'); if (!await pm().count()) await toPm(); assert.equal(await pm().inputValue(), 'Черновик менеджеру')
    await toPm(); assert.equal(await pm().inputValue(), 'Черновик менеджеру'); await pm().fill('')
  })
  await it('manager: refused, and cut on the way, the words are back', async () => {
    await toPm(); await ctx.route('**/api/projects/p1/pm', r => r.fulfill({ status: 409, json: { error: 'Менеджер ещё отвечает' } }))
    await pm().fill('Вопрос'); await pm().press('Enter'); await page.getByText('Менеджер ещё отвечает').waitFor(); assert.equal(await pm().inputValue(), 'Вопрос')
    await ctx.unrouteAll(); await ctx.route('**/api/projects/p1/pm', r => r.abort()); await pm().press('Enter'); await page.locator('[role=alert]').waitFor(); assert.equal(await pm().inputValue(), 'Вопрос')
    await ctx.unrouteAll(); await ctx.route('**/api/projects/p1/pm', () => {}); await pm().press('Enter'); await page.waitForTimeout(300); await toPm(); assert.equal(await pm().inputValue(), 'Вопрос', 'a reload before the server took it')
  })
  for (const file of ['PmChat.tsx', 'sync.ts']) await it(`manager: sent, hot update of ${file} at once, asked once`, async () => {
    const q = `Вопрос при обновлении ${file}`
    await toPm(); await pm().fill(q); await pm().press('Enter'); await hot(file); if (!await pm().count()) await toPm()
    await until('not at the server', async () => await inLog(q) === 1); await ready(); await page.getByText(q, { exact: true }).waitFor()
    assert.equal(await pm().inputValue(), '', 'the sent question is not in the field again'); assert.equal(asks(q), 1); await shot('manager')
  })
  await it('manager: the next question begun during the answer, another page and back', async () => {
    await toPm(); await pm().fill('Первый вопрос'); await pm().press('Enter'); await until('not at the server', async () => await inLog('Первый вопрос') === 1); await pm().fill('Следующий')
    await page.waitForTimeout(300); await open(await task()); await toPm(); await ready(); assert.equal(await pm().inputValue(), 'Следующий'); assert.equal(asks('Первый вопрос'), 1); await pm().fill('')
  })
  await it('manager: the server restarts during the answer', async () => {
    await toPm(); await pm().fill('Вопрос и перезапуск'); await pm().press('Enter'); await until('not at the server', async () => await inLog('Вопрос и перезапуск') === 1); await restart()
    await until('the answer did not go on by itself', async () => asks('Вопрос и перезапуск') === 1); await ready(); assert.equal(await page.getByText('Сервер перезапустился').count(), 0); await shot('restarted'); await page.getByText('Вопрос и перезапуск', { exact: true }).waitFor(); assert.equal(await inLog('Вопрос и перезапуск'), 1); assert.equal(await pm().inputValue(), '')
  })
  if (bad) process.exitCode = 1; else console.log('ok')
} catch (e) { await shot('failed'); console.error(e); process.exitCode = 1 }
finally { await browser.close(); await machine?.stop(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)); rmSync(tmp, { recursive: true, force: true }) }
