/**
 * What a task waits for from a person, as a line of a talk (src/Question.tsx), with the fake engine: one press answers and the
 * agent goes on; own words with a file; several questions one by one; a picture, a video and a file in the line; a choice of
 * pictures; «Доработать» and «Принять». On a computer and on a phone.
 * Run: node e2e/walk-question.ts [folder for screenshots]
 */
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2]
const WEB = 5795, BASE = `http://localhost:${WEB}`, tmp = mkdtempSync(join(tmpdir(), 'walk-question-'))
const SAY = { 'SIT-1': 'Готово, разделяю точкой с запятой.', 'SIT-1:': 'Запятая ломает цены вида 1 299,50.\n[[вопрос: Чем разделять поля в выгрузке? | Точка с запятой* | Запятая]]',
  'SIT-5': 'Беру его.', 'SIT-5:': 'Проверил **три** регистратора, у всех цена одна.\n\n- первый\n- второй\nКакой адрес берём для магазина?\n\n[[жду ответа]]' }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env: { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5796', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SANDBOX: 'off', SDLC_SERVER_LOGIN: '1', SDLC_PASS_ENV: 'FAKE_',
  SDLC_CLAUDE_BIN: join(root, 'server/test/fake-claude.mjs'), FAKE_SLEEP: '300', FAKE_SAY: JSON.stringify(SAY) }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise<void>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; if (s.includes('WALK_READY')) ok() }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const page: Page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 }); page.setDefaultTimeout(10_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return r.json() }
const put = (table: string, doc: { id: string } & Record<string, unknown>) => post('/api/ops', { client: 'e2e', ops: [{ table, op: 'put', id: doc.id, doc }] })
type Row = Record<string, any>
const task = async (id: string) => ((await (await page.request.get(`${BASE}/api/snapshot`, { headers: { 'x-sdlc': '1' } })).json()).tables.tasks as Row[]).find(t => t.id === id)!
const until = async (what: string, ok: () => Promise<boolean>, ms = 12_000) => { const end = Date.now() + ms; while (!await ok()) { assert.ok(Date.now() < end, what); await new Promise(r => setTimeout(r, 200)) } }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const pane = page.locator('aside', { has: page.getByTitle('Удалить задачу') }), now = pane.getByTestId('now'), press = (name: string | RegExp) => now.getByRole('button', { name, exact: true }).click()
// what the agent shows: an order card drawn three ways, and a short video
const draw = async (name: string, css: string, w = 760, h = 520) => {
  const p = await browser.newPage({ locale: 'ru-RU', viewport: { width: w, height: h } })
  await p.setContent(`<style>*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;place-items:center;background:#f3f2ee;font:20px Inter,Arial,sans-serif;color:#1d1d1f}.c{width:440px;background:#fff;border-radius:28px;padding:36px;display:grid;gap:18px}.n{font-size:30px;font-weight:700}.s{display:flex;justify-content:space-between;color:#6b6b70}.b{border-radius:16px;padding:18px;text-align:center;font-weight:600;background:#1f9d55;color:#fff}${css}</style><div class=c><div class=n>Заказ 2957</div><div class=s><span>Доставка завтра</span><span>1 299 ₽</span></div><div class=b>Оплатить</div></div>`)
  const buffer = await p.screenshot(); await p.close(); return up(name, buffer)
}
const up = async (name: string, data: Buffer) => { const r = await page.request.post(`${BASE}/api/orgs/o1/files?name=${encodeURIComponent(name)}`, { data, headers: { 'x-sdlc': '1', 'content-type': 'application/octet-stream' } }); assert.ok(r.ok(), await r.text()); return r.json() as Promise<Row> }
try {
  const me = (await post('/api/auth/signup', { email: 'ann@example.com', name: 'Анна Петрова', password: 'e2e-password-1' })).user.id as string
  await put('orgs', { id: 'o1', name: 'Студия', createdAt: 1 })
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', role: '', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: 'none', secrets: [], createdAt: 1 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'Сайт', key: 'SIT', createdAt: 1 })
  const node = (id: string, x: number, data: Row) => ({ id, type: 'stage', position: { x, y: 120 }, data })
  await put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#8b5cf6', order: 0, createdAt: 1, updatedAt: 1,
    nodes: [node('in', 0, { kind: 'trigger', title: 'Входящие', channel: 'chat' }), node('work', 300, { kind: 'step', title: 'В работе', agent: 'dev' }), node('look', 600, { kind: 'human', title: 'Посмотреть', icon: 'eye' }), node('done', 900, { kind: 'end', title: 'Завершено' })],
    edges: [['in', 'work'], ['work', 'done'], ['work', 'look'], ['look', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })) })
  const add = (id: string, key: number, title: string, stepId: string, more: Row = {}) => put('tasks', { id, projectId: 'p1', flowId: 'f1', key, title, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: Date.now(), log: [{ at: 1, by: me, text: 'создаёт задачу' }], ...more })
  const asks = (id: string, key: number, title: string, text: string, ask: Row[] | undefined, files: Row[] = [], more: Row = {}) => add(id, key, title, 'look', { state: 'waiting', came: 'work', comments: [{ id: `${id}-q`, at: Date.now() - 600_000, by: 'dev', text, ...(ask ? { ask } : {}), ...(files.length ? { files } : {}) }], ...more })
  const open = async (id: string) => { await page.goto('about:blank'); await page.goto(`${BASE}/#/task/SIT-${id.slice(1)}`); await now.waitFor() }
  const phone = async (name: string) => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits a phone`); await shot(`${name}-390`); await page.setViewportSize({ width: 1440, height: 900 }) }

  // one press, and the agent goes on
  await add('t1', 1, 'Выгрузка заказов в CSV', 'work'); await until('it asks', async () => (await task('t1')).state === 'waiting')
  await open('t1'); await now.getByText('Чем разделять поля в выгрузке?').waitFor(); await now.getByText('Запятая ломает цены вида 1 299,50.').waitFor(); assert.equal(await now.getByRole('button', { name: 'Подтвердить' }).count(), 0)
  await shot('question-1440'); await phone('question')
  await press('Точка с запятой'); await until('it went on', async () => (await task('t1')).comments.length > 2)
  const said = (await task('t1')).comments; assert.deepEqual([said[1].text, said[1].by, said[1].replyTo, said[2].text], ['Точка с запятой', me, said[0].id, 'Готово, разделяю точкой с запятой.'])

  // a picture in the line, large; a press opens it over the page; a remark goes back with a file
  const b = await draw('карточка.png', '', 1200, 700)
  await asks('t2', 2, 'Кнопка «Оплатить» на карточке заказа', 'Кнопка стоит под ценой, на всю ширину карточки. Проверил на телефоне.', undefined, [b], { look: 'Кнопка «Оплатить» теперь под ценой. Так хорошо?' })
  await open('t2'); await now.getByRole('img', { name: 'карточка.png' }).waitFor(); await shot('picture-1440'); await phone('picture')
  await now.getByRole('button', { name: 'Открыть карточка.png' }).click(); await shot('picture-whole'); await page.keyboard.press('Escape'); await now.waitFor()
  await press('Доработать'); await now.getByPlaceholder('Что исправить').fill('Сделай кнопку ниже'); await now.locator('input[type=file]').setInputFiles({ name: 'пример.txt', mimeType: 'text/plain', buffer: Buffer.from('48px') }); await now.getByText('пример.txt').waitFor()
  await shot('own-1440'); await phone('own'); await now.getByTitle('Отправить ответ').click()
  await until('back in work', async () => (await task('t2')).stepId !== 'look'); const back = (await task('t2')).comments[1]; assert.deepEqual([back.text, back.files.length], ['Сделай кнопку ниже', 1])

  // a choice of pictures, on a person's step: the answer first, then «Принять» takes it along
  const three = [await draw('a.png', ''), await draw('b.png', '.b{background:#1d1d1f;border-radius:99px}'), await draw('c.png', '.b{background:none;color:#1f9d55;border:2px solid #1f9d55}')]
  const choice = [{ text: 'Какую кнопку берём?', options: [{ text: 'Зелёная', file: three[0].id }, { text: 'Тёмная', good: true, file: three[1].id }, { text: 'Контурная', file: three[2].id }] }]
  await asks('t6', 6, 'Вид кнопки оплаты', 'Три вида кнопки.', choice, three, { stepId: 'work', hold: true }); await open('t6'); await now.getByRole('img').nth(2).waitFor(); await shot('choice-1440'); await phone('choice')
  // five of them do not fit: the row pages sideways, with arrows and a count
  const five = await Promise.all(['#1f9d55', '#1d1d1f', '#7c3aed', '#b91c1c', '#1d4ed8'].map((c, n) => draw(`вид${n + 1}.png`, `.b{background:${c}}`)))
  await asks('t10', 10, 'Пять видов кнопки', 'Пять видов.', [{ text: 'Какую берём?', options: five.map((f, n) => ({ text: `Вид ${n + 1}`, file: f.id })) }], five); await open('t10')
  await now.getByText('1 из 5').waitFor(); await now.getByLabel('Дальше').click(); await now.getByText('2 из 5').waitFor(); await shot('five-1440'); await phone('five')
  await asks('t3', 3, 'Вид кнопки', 'Три вида кнопки.', choice, three); await open('t3'); await press('Зелёная'); await press('Принять'); await until('accepted', async () => (await task('t3')).stepId === 'done'); await until('with the answer', async () => (await task('t3')).comments[1]?.text === 'Зелёная')

  // several, one by one; several answers at once; a long one takes a second line; a video that plays here and a file
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2', '-pix_fmt', 'yuv420p', join(tmp, 'v.mp4')]); const clip = await up('проход.mp4', readFileSync(join(tmp, 'v.mp4'))), log = await up('server.log', Buffer.from('старт\n'))
  const long = 'Отправлять письмо сразу после оплаты, а чек отдельным письмом через пять минут, когда его пришлёт касса'
  await asks('t4', 4, 'Письмо после оплаты', 'Собрал письмо.', [{ text: 'Когда отправлять?', options: [{ text: long, good: true }, { text: 'Одним письмом' }], files: [clip.id, log.id] }, { text: 'Кому копию?', many: true, options: [{ text: 'Менеджеру', good: true }, { text: 'Складу' }, { text: 'Никому' }] }], [clip, log])
  await open('t4'); await now.locator('video').waitFor(); assert.doesNotMatch(await now.innerText(), /Собрал письмо/); await now.getByText('server.log').waitFor(); await shot('video-1440'); await phone('video'); await press(long)
  await press('Складу')
  // a word and a file under the chosen answers go with them, and are there again for who comes back to the question
  await press('Свой ответ…'); await now.getByPlaceholder('Свой ответ').fill('Только для заказов'); await now.locator('input[type=file]').setInputFiles({ name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') }); await now.getByText('sample.txt').waitFor()
  await shot('many-1440'); await phone('many'); await press('Готово'); await press('Вопрос 2 из 3'); assert.equal(await now.getByPlaceholder('Свой ответ').inputValue(), 'Только для заказов'); await now.getByText('sample.txt').waitFor(); await press('Готово')
  await press('Доработать'); await now.getByPlaceholder('Что исправить').fill('Тема письма короче'); await now.getByTitle('Отправить ответ').click()
  await until('all in one', async () => (await task('t4')).comments.length > 1); const sent = (await task('t4')).comments[1]
  assert.deepEqual([sent.text, sent.files?.map((f: Row) => f.name)], [`**Когда отправлять?**\n${long}\n\n**Кому копию?**\nМенеджеру, Складу\nТолько для заказов\n\nТема письма короче`, ['sample.txt']])

  // the same when one answer is pressed, and when the arrow is
  const two = [{ text: 'Куда выгружать?', options: [{ text: 'Сайт' }, { text: 'Почта' }] }], note = async () => { await press('Свой ответ…'); await now.getByPlaceholder('Свой ответ').fill('Только для заказов') }
  await asks('t7', 7, 'Экспорт', 'Готово.', two, [], { stepId: 'work', hold: true }); await open('t7'); await note(); await press('Почта'); await until('one with words', async () => (await task('t7')).comments[1]?.text === 'Почта\nТолько для заказов')
  await asks('t8', 8, 'Экспорт', 'Готово.', [{ ...two[0], many: true }], [], { stepId: 'work', hold: true }); await open('t8'); await press('Сайт'); await press('Почта'); await note(); await now.getByTitle('Отправить ответ').click(); await until('many with words', async () => (await task('t8')).comments[1]?.text === 'Сайт, Почта\nТолько для заказов')

  // come back on a phone, change every answer, take the file off and go on by the parts: what stands there is what goes
  await page.setViewportSize({ width: 390, height: 844 })
  await asks('t9', 9, 'Экспорт', 'Готово.', [two[0], { text: 'Кому копию?', many: true, options: [{ text: 'Менеджеру', good: true }, { text: 'Складу' }] }]); await open('t9'); await press('Сайт'); await note()
  await now.locator('input[type=file]').setInputFiles({ name: 'old.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') }); await now.getByText('old.txt').waitFor(); await press('Готово')
  await press('Вопрос 2 из 3'); await press('Менеджеру'); await press('Складу'); await now.getByPlaceholder('Свой ответ').fill('Раз в неделю'); await now.getByRole('button', { name: /^Убрать/ }).click(); await now.getByText('old.txt').waitFor({ state: 'detached' })
  await press('Вопрос 1 из 3'); assert.equal(await now.getByRole('button', { name: 'Сайт', exact: true }).getAttribute('aria-pressed'), 'true'); await shot('back-390')
  await press('Сайт'); assert.ok(await now.getByRole('button', { name: 'Вопрос 3 из 3' }).isDisabled(), 'no going past a question left without an answer')
  await press('Почта'); await press('Вопрос 1 из 3'); await note(); await press('Вопрос 3 из 3'); await shot('back-end-390'); await press('Принять'); await until('as changed', async () => (await task('t9')).comments.length > 1)
  const changed = (await task('t9')).comments[1]; assert.deepEqual([changed.text, changed.files ?? []], ['**Куда выгружать?**\nПочта\nТолько для заказов\n\n**Кому копию?**\nСкладу\nРаз в неделю', []]); await page.setViewportSize({ width: 1440, height: 900 })

  // answered in a thread, the agent asks again there: the card shows that question, not the old one nor a called agent's
  // answer in another thread, and the answer goes to that thread
  const at = Date.now() - 300_000
  await asks('t11', 11, 'Цвет кнопки', 'Старый вопрос в ленте.', [{ text: 'Какой цвет?', options: [{ text: 'Синий' }, { text: 'Красный' }] }], [], { comments: [
    { id: 't11-q', at: at - 1000, by: 'dev', text: 'Старый вопрос в ленте.', ask: [{ text: 'Какой цвет?', options: [{ text: 'Синий' }, { text: 'Красный' }] }] },
    { id: 't11-a', at, by: me, replyTo: 't11-q', thread: 't11-q', text: 'А какие ещё есть?' },
    { id: 't11-n', at: at + 1000, by: 'dev', replyTo: 't11-a', thread: 't11-q', text: 'Новый вопрос в треде.', ask: [{ text: 'Зелёный подойдёт?', options: [{ text: 'Да' }, { text: 'Нет' }] }] },
    { id: 't11-m', at: at + 2000, by: me, text: 'Сделано?' },
    { id: 't11-o', at: at + 3000, by: 'helper', replyTo: 't11-m', thread: 't11-m', text: 'Чужой ответ в треде.' }] })
  await open('t11'); await now.getByText('Зелёный подойдёт?').waitFor(); assert.equal(await now.getByText('Какой цвет?').count(), 0); await shot('thread-question-1440')
  await press('Да'); await press('Принять'); await until('answered in the thread', async () => (await task('t11')).comments.find((c: Row) => c.replyTo === 't11-n')?.thread === 't11-q')

  await add('t5', 5, 'Домен для магазина', 'work'); await until('it asks', async () => (await task('t5')).state === 'waiting')
  await open('t5'); await now.getByText('Какой адрес берём для магазина?').waitFor(); await now.getByText('у всех цена одна').waitFor(); await now.getByText('второй', { exact: true }).waitFor(); await shot('plain-1440'); await phone('plain')
  // Quick Reply: a long answer wraps onto lines that show, not one long line
  await press('Свой ответ…'); const reply = now.getByPlaceholder('Свой ответ'), tall = async () => (await reply.boundingBox())!.height
  const one = await tall(); await reply.fill('Берём shop.example.com, а старый адрес оставляем переадресацией на год, чтобы не потерять закладки и ссылки из рассылок. '.repeat(3))
  assert.ok(await tall() > one * 2.5, `Quick Reply grows: ${one} → ${await tall()}`); await shot('long-1440')
  await reply.fill('shop.example.com'); await page.keyboard.press('Enter'); await until('answered', async () => (await task('t5')).comments[1]?.text === 'shop.example.com')
} catch (e) { await shot('failed'); throw e
} finally { await browser.close(); walk.kill('SIGTERM'); rmSync(tmp, { recursive: true, force: true }) }
