/**
 * A whole cycle from a person's words on a walk-env of its own and a fresh organization:
 * what is missing is shown in the sheet and over the created cycle, the start is off until it is there, then a call to
 * the cycle's address goes through the new agent and the person to «Завершено».
 * The model's cycle has only an approval on the way: «Приёмка» stands before the end by itself, an agent's «done»
 * stops there, its «Доработать» gives the task to the one who worked and not to the sending, «Принять» ends it.
 * Run: node e2e/walk-new-cycle.ts [folder for screenshots]   the fake engine, no model is called
 *      WALK_REAL=1 …   the three requests on the CLI's own login, and one real task
 *      through the first of them: about a dollar. WALK_ONLY=dev|invest|phone takes one, WALK_NO_TASK=1 only drafts.
 */
import './ru.ts'
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import '../server/lang.ts'
import { cycleTemplates } from '../src/cycle-templates.ts'
import { boardCode } from './board-code.ts'
import { taskId } from '../src/keys.ts'

const root = new URL('..', import.meta.url).pathname, shots = process.argv[2], real = process.env.WALK_REAL === '1', only = process.env.WALK_ONLY
const WEB = 5393, BASE = `http://localhost:${WEB}`
const REQUESTS = { dev: 'Окей, типа, сделай мне цикл разработки Метафрейм', invest: 'Инвестиции, как идут там, проверка', phone: 'теперь я хочу цикл, который проверяет уведомления там на моём Android-телефончике, и из них делают какие-то действия' }
const DRAFT = { name: 'Отзывы', start: { title: 'Новый отзыв', channel: 'webhook' },
  steps: [{ who: 'agent', title: 'Ответ', about: 'Готовит ответ', agent: 'support', skill: 'reviews', ask: 'Черновик ответа' }, { who: 'person', title: 'Решение', about: 'Отправить или нет' }, { who: 'agent', title: 'Отправка', about: 'Отвечает на площадке', agent: 'support', ask: 'Ответ на площадке' }],
  agents: [{ name: 'support', role: 'Отвечает на отзывы', why: 'Нужен доступ к магазину', prompt: 'Ты отвечаешь покупателям.', size: 'small', tools: ['Read'], connectors: [] }],
  skills: [{ name: 'reviews', description: 'Как отвечать на отзывы', body: 'Благодари.\nНе обещай возврат.' }],
  needs: [{ kind: 'secret', name: 'SHOP_KEY', title: 'Ключ магазина', why: 'Без него не прочитать заказ', agent: 'support' }] }
const env = { ...process.env, WALK_WEB_PORT: String(WEB), WALK_API_PORT: '5394', SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_SERVER_LOGIN: '1',
  ...(real ? {} : { SDLC_CLAUDE_BIN: fileURLToPath(new URL('../server/test/fake-claude.mjs', import.meta.url)), SDLC_SANDBOX: 'off', SDLC_PASS_ENV: 'FAKE_', FAKE_CYCLE: JSON.stringify(DRAFT), FAKE_SAY: JSON.stringify({ 'перешла на шаг «Отправка»': 'Ответ отправлен: извинились и предложили обмен на другой размер.\n\n[[шаг: done]]', 'Не хватает подписи': 'Добавил подпись «Команда магазина», ответ обновлён.' }) }) }
const walk = spawn(process.execPath, ['e2e/walk-env.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
const repo = await new Promise<string>((ok, no) => { let s = ''; walk.stdout.on('data', d => { s += d; const m = /WALK_READY.* repo=(\S+)/.exec(s); if (m) ok(m[1]) }); walk.once('exit', () => no(new Error(s))) })
const cache = join(homedir(), '.cache/ms-playwright'), v = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1)
const browser = await chromium.launch({ executablePath: v && join(cache, v, 'chrome-headless-shell-linux64/chrome-headless-shell') })
const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1440, height: 900 }, colorScheme: 'dark', permissions: ['clipboard-read', 'clipboard-write'] })
const page: Page = await ctx.newPage(), errors: string[] = []
page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15_000)
const post = async (path: string, data: unknown) => { const r = await page.request.post(BASE + path, { data, headers: { 'x-sdlc': '1' } }); assert.ok(r.ok(), `${path} ${await r.text()}`); return await r.json() }
type Row = Record<string, any>
const snap = async () => (await (await page.request.get(`${BASE}/api/snapshot`)).json() as { tables: Record<string, Row[]> }).tables
const until = async <T>(fn: () => Promise<T | undefined | false>, what: string, ms = 20_000): Promise<T> => { for (const end = Date.now() + ms; ;) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 400)) } }
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const sheet = page.locator('[data-new-cycle]')
/** The sheet on a phone: nothing sticks out sideways, the buttons are on the screen. */
const onPhone = async (name: string) => {
  const wide = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 780 }); await shot(`${name}-phone`); await sheet.getByRole('button', { name: 'Создать цикл' }).scrollIntoViewIfNeeded()
  const b = (await sheet.boundingBox())!, c = (await sheet.getByRole('button', { name: 'Создать цикл' }).boundingBox())!
  assert.ok(b.x >= 0 && b.x + b.width <= 390 && c.y + c.height <= 780, 'the sheet fits a phone')
  assert.equal(await page.evaluate(`[...document.querySelector('[data-new-cycle]').querySelectorAll('*')].some(x => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflowX === 'auto')`), false, 'nothing scrolls sideways')
  await page.setViewportSize(wide)
}
const draft = async (words: string, name: string) => {
  await page.getByRole('button', { name: 'Новый цикл' }).first().click()
  await sheet.locator('textarea').fill(words); await sheet.getByRole('button', { name: 'Отправить', exact: true }).click(); const t0 = Date.now()
  await Promise.race([page.locator('[data-draft-steps]').waitFor({ timeout: 240_000 }), sheet.getByRole('alert').waitFor({ timeout: 240_000 }).then(async () => { throw new Error(await sheet.getByRole('alert').innerText()) })])
  console.log(`${name}: drafted in ${((Date.now() - t0) / 1000).toFixed(1)} s`); await shot(name)
  // every row opens to the texts the agent will read
  for (const b of await page.locator('[data-draft-steps] button[aria-expanded]').all()) await b.click()
  await shot(`${name}-open`); await onPhone(name)
}
/** «Создать цикл», and what it wrote: every agent and skill the steps name is in the organization. */
const create = async () => {
  const had = new Set((await snap()).flows.map(f => f.id))
  await sheet.getByRole('button', { name: 'Создать цикл' }).click(); await sheet.waitFor({ state: 'detached' })
  const flow = await until(async () => (await snap()).flows.find(f => !had.has(f.id)), 'the cycle on the server'), t = await snap()
  for (const { data } of flow.nodes as Row[]) { if (data.agent) assert.ok(t.agents.some(a => a.name === data.agent), data.agent); if (data.skill) assert.ok(t.skills.some(s => s.name === data.skill), data.skill) }
  return flow
}
/** To «Завершено»: a person says yes at their steps and «решай сам» to a question. */
const through = async (id: string, flow: Row, ms: number) => {
  let seen = '', answers = 0
  return until(async () => {
    const t = await snap(), x = t.tasks.find(y => y.id === id)!, at = flow.nodes.findIndex((n: Row) => n.id === x.stepId), node = flow.nodes[at]
    if (seen !== `${x.stepId} ${x.state}`) console.log(`  ${seen = `${x.stepId} ${x.state}`} ${node?.data.title ?? ''}`)
    if (x.stepId === 'done' || node?.data.kind === 'end') return x
    assert.notEqual(x.state, 'failed', JSON.stringify(x.comments?.at(-1)))
    if (node?.data.kind === 'human') await post('/api/ops', { client: 'walk', ops: [{ table: 'tasks', op: 'patch', id, changes: { stepId: flow.edges.find((e: Row) => e.source === node.id).target, state: 'queued' } }] })
    else if (x.state === 'waiting' && !t.runs.some(r => r.taskId === id && r.status === 'running') && answers < 4) { answers++; await post('/api/ops', { client: 'walk', ops: [{ table: 'tasks', op: 'patch', id, changes: { comments: [...(x.comments ?? []), { id: `w${answers}`, at: Date.now(), by: t.people[0].userId, text: 'Решай сам, как считаешь правильным, и продолжай.' }] } }] }) }
    return undefined
  }, 'the task ends', ms)
}
try {
  // a fresh organization as its person makes it
  await page.goto(BASE)
  await page.getByPlaceholder('Имя').fill('E2E'); await page.getByPlaceholder('Почта').fill('e2e@example.com'); await page.getByPlaceholder(/Пароль/).fill('e2e-password-1')
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  await page.getByLabel('Название организации').fill('E2E')
  const next = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await next('Продолжить'); await page.getByRole('heading', { name: 'Подключите модели' }).waitFor()
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click(); await page.getByLabel('Код со страницы').fill('good#e2e')
  await page.getByRole('dialog').getByRole('button', { name: 'Войти' }).click(); await page.getByText('Аккаунт подключён').waitFor(); await next('Готово')
  for (const step of ['Продолжить', 'Дальше', 'Взять готовый цикл', 'Пропустить', 'Позже']) await next(step)
  const t = await until(async () => { const x = await snap(); return x.flows?.length && x.agents.length ? x : undefined }, 'the template on the server')
  const orgId = t.orgs[0].id
  if (!t.subscriptions.length) await post('/api/ops', { client: 'walk', ops: [{ table: 'subscriptions', op: 'put', id: 'walk-sub', doc: { id: 'walk-sub', orgId, name: 'Claude', provider: 'anthropic', kind: 'plan', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], createdAt: 1 } }] })
  await boardCode(BASE, post, orgId, t.projects[0].name, t.flows[0].name, repo)
  await page.waitForTimeout(1000)

  if (!real) {
    await draft('Отвечай на отзывы покупателей', 'draft')
    for (const x of ['Ключ магазина', 'Программа, которая пришлёт событие', 'Адрес MetaFrame в сети', 'Нужен доступ к магазину', 'Не обещай возврат.']) await sheet.getByText(x).first().waitFor()
    await sheet.getByRole('button', { name: 'Добавить ключ' }).click(); await sheet.getByLabel('Ключ магазина').fill('shop-secret-1'); await sheet.getByRole('button', { name: 'Сохранить' }).click()
    // the next message changes the cycle: it goes with the cycle as it stands and with the model chosen under the words
    const pickModel = async (name: string) => { await sheet.getByRole('group', { name: 'Модель' }).getByRole('button').click(); await page.getByRole('option', { name }).click() }
    await sheet.getByRole('group', { name: 'Модель' }).getByText(/^Opus/).waitFor(); await pickModel('Sonnet'); assert.ok(await sheet.isVisible())
    const asked = page.waitForRequest(r => r.url().endsWith('/assist')); await sheet.getByPlaceholder('Что поменять?').fill('Отвечай только на плохие'); await page.keyboard.press('Enter')
    const sent = (await asked).postDataJSON() as Row; assert.match(sent.model, /sonnet/); assert.ok(sent.subscriptionId); for (const x of ['Отвечай на отзывы покупателей', 'Цикл сейчас: Отзывы', 'Отвечай только на плохие']) assert.ok(sent.text.includes(x), x)
    await page.locator('[data-draft-steps]').waitFor(); assert.equal(await sheet.getByText('Отвечай на отзывы покупателей').count(), 1); await shot('draft-changed')
    // a third message still carries the second
    const again = page.waitForRequest(r => r.url().endsWith('/assist')); await sheet.getByPlaceholder('Что поменять?').fill('Пиши короче'); await page.keyboard.press('Enter')
    const third = (await again).postDataJSON() as Row; for (const x of ['Отвечай на отзывы покупателей', 'Отвечай только на плохие', 'Пиши короче']) assert.ok(third.text.includes(x), x)
    await page.locator('[data-draft-steps]').waitFor()
    const flow = await create(), start = flow.nodes[0]
    assert.ok(!start.data.disabled && !flow.needs, 'the start is on at once, nothing waits on the person')
    await page.locator('.react-flow').waitFor(); assert.equal(await page.getByText('Не хватает').count(), 0, 'nothing over the scheme'); await shot('created')
    const key = await until(async () => (await snap()).secrets.find(s => s.name === 'SHOP_KEY' && s.set), 'the server has the key'); assert.equal(key.value, '', 'sealed')
    await until(async () => (await snap()).agents.find(a => a.name === 'support')!.secrets?.includes(key.id), 'the key is open to its agent')
    const { token } = await post(`/api/flows/${flow.id}/hooks/${start.id}`, {}) as { token: string }
    const call = () => fetch(`${BASE}/api/hooks/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Отзыв', text: 'Не тот размер' }) })
    const r = await call(); assert.equal(r.status, 201)
    await through(((await r.json()) as { task: { id: string } }).task.id, flow, 60_000)
    // a person accepts the result, though they approved it on the way
    assert.deepEqual(flow.nodes.map((n: Row) => n.data.title), ['Новый отзыв', 'Ответ', 'Решение', 'Отправка', 'Приёмка', 'Завершено'])
    const id = ((await (await call()).json()) as { task: { id: string } }).task.id, at = (title: string) => flow.nodes.find((n: Row) => n.data.title === title).id
    const task = async () => (await snap()).tasks.find(x => x.id === id)!, stands = (title: string) => until(async () => { const x = await task(); return x.stepId === at(title) && x.state === 'waiting' }, `it waits on «${title}»`, 60_000)
    await stands('Решение'); await page.goto(`${BASE}/#/task/${taskId(t.projects[0], await task() as { key: number })}`)
    const now = page.getByTestId('now'), press = (name: string) => now.getByRole('button', { name, exact: true }).click()
    await press('Подтвердить'); await stands('Приёмка'); await now.getByRole('button', { name: 'Принять' }).waitFor(); await shot('accept')
    await page.setViewportSize({ width: 390, height: 844 }); await now.getByRole('button', { name: 'Принять' }).waitFor(); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone'); await shot('accept-phone')
    await press('Доработать'); await now.getByPlaceholder('Что исправить').fill('Не хватает подписи'); await shot('accept-back-phone'); await page.setViewportSize({ width: 1440, height: 900 })
    const before = (await snap()).runs.filter(x => x.taskId === id).length; await now.getByTitle('Отправить ответ').click()
    const redo = await until(async () => { const runs = (await snap()).runs.filter(x => x.taskId === id); return runs.length > before && runs.sort((a, b) => a.startedAt - b.startedAt).at(-1) }, 'the work goes on')
    assert.equal(redo.stepId, at('Ответ'), 'to the one who worked, not to the sending'); await stands('Решение'); await press('Подтвердить'); await stands('Приёмка'); await now.getByRole('button', { name: 'Принять' }).waitFor(); await shot('accept-again')
    await press('Принять'); await until(async () => (await task()).stepId === flow.nodes.at(-1).id, 'accepted'); await page.goto(`${BASE}/#/cycle/${flow.id}`)
    // the store: every template makes a cycle, its first task opens with the template's hint
    // a closed sheet stays a moment as its own fading copy; the empty scheme is called «Новый цикл» too, the button is under it
    const open = async () => { await sheet.waitFor({ state: 'detached' }); await page.getByRole('button', { name: 'Новый цикл' }).last().click(); await sheet.waitFor(); return new Set((await snap()).flows.map(f => f.id)) }
    const made = async (had: Set<string>) => { await sheet.waitFor({ state: 'detached' }); return until(async () => (await snap()).flows.find(f => !had.has(f.id)), 'the cycle on the server') }
    const take = async (name: string, button = 'Создать цикл') => { const had = await open(); await sheet.locator(`[data-template="${name}"]`).click(); await sheet.getByRole('button', { name: button }).click(); return made(had) }
    const form = page.locator('[data-new-task]')
    await page.setViewportSize({ width: 1640, height: 900 })   // on a board narrower than this the sidebar folds
    await open(); await shot('store'); await sheet.getByLabel('Найти шаблон').fill('поезд'); await sheet.locator('[data-template="Поездка"]').click()
    await sheet.locator('[data-template-steps] button[aria-expanded]').first().click(); await sheet.getByText('Что сделает агент').waitFor(); await shot('store-trip'); await onPhone('store-trip')
    await page.setViewportSize({ width: 390, height: 780 }); await sheet.getByTitle('Назад').click(); await sheet.getByLabel('Найти шаблон').fill(''); await sheet.locator('textarea').waitFor(); assert.ok((await sheet.locator('[data-template="Покупки"]').boundingBox())!.y < 700, 'the store is under the words'); await shot('store-phone'); await page.setViewportSize({ width: 1640, height: 900 })
    await sheet.getByTitle('Закрыть').click()
    const names = cycleTemplates().filter(x => x.name !== 'Поездка' && x.name !== 'Разработка').map(x => x.name)
    for (const name of names) {
      const f = await take(name), known = await snap()
      assert.equal(f.name, name); for (const { data } of f.nodes as Row[]) if (data.agent) assert.ok(known.agents.some(a => a.name === data.agent), `${name}: ${data.agent}`)
      if (cycleTemplates().find(x => x.name === name)!.first) { await form.waitFor(); await page.keyboard.press('Escape'); await form.waitFor({ state: 'detached' }) } else await page.locator('.react-flow').waitFor()
    }
    const all = (await snap()).agents.map(a => a.name); assert.equal(new Set(all).size, all.length, 'no agent twice')
    // the first task of a household cycle goes from the hint to «Завершено»
    const trip = await take('Поездка'); await form.waitFor(); await shot('first-task')
    await form.getByPlaceholder(cycleTemplates().find(x => x.name === 'Поездка')!.first!.title).fill('Казань на выходные'); await page.keyboard.press('Enter')
    const going = await until(async () => (await snap()).tasks.find(x => x.flowId === trip.id), 'the first task'); await through(going.id, trip, 60_000); await shot('trip-done')
    // «Изменить шаги» and «Пустая схема» open the scheme, no task asked
    const edit = await take('Покупки', 'Изменить шаги'); assert.ok(edit.nodes.length > 3); await page.locator('.react-flow').waitFor(); assert.equal(await form.count(), 0); await shot('store-edit')
    const bare = await open(); await sheet.getByRole('button', { name: 'Пустая схема' }).click()
    const own = await made(bare); assert.deepEqual([own.name, ...own.nodes.map((n: Row) => n.data.title)], ['Новый цикл', 'Входящие', 'Завершено']); await shot('by-hand')
    // the development cycle: the release is the releaser's, though Codex leads the task
    const plain = await take('Разработка'), ship = plain.nodes.find((n: Row) => n.data.title === 'Выпуск'); await page.keyboard.press('Escape')
    assert.deepEqual([ship.data.agent, ship.data.pinned, ship.data.fresh], ['releaser', true, true]); await shot('standard')
    const put = (table: string, doc: Row) => post('/api/ops', { client: 'walk', ops: [{ table, op: 'put', id: doc.id, doc }] })
    await put('agents', { id: 'cx', orgId, name: 'astra', engine: 'codex', model: 'gpt-5.5', createdAt: 1 })
    await put('tasks', { id: 'led', projectId: plain.projectId, flowId: plain.id, key: 90, title: 'Ведёт Codex', assignee: 'astra', stepId: ship.id, state: 'queued', priority: 'normal', createdAt: Date.now() })
    const run = await until(async () => (await snap()).runs.find(r => r.taskId === 'led' && r.status === 'ok'), 'the release ended'); assert.deepEqual([run.agent, run.engine, run.stepId], ['releaser', 'claude-code', ship.id])
  } else {
    const report: Row = {}
    for (const [k, words] of Object.entries(REQUESTS)) {
      if (only && only !== k) continue
      await draft(words, k); const flow = await create(); await shot(`${k}-cycle`)
      const s = await snap(), of = (kind: string) => flow.nodes.filter((n: Row) => n.data.agent).map((n: Row) => n.data[kind])
      report[k] = { flow, agents: s.agents.filter(a => of('agent').includes(a.name)), skills: s.skills.filter(x => of('skill').includes(x.name)) }
      if (k === 'dev' && !process.env.WALK_NO_TASK) {
        const id = 'walk-task', first = flow.edges.find((e: Row) => e.source === flow.nodes[0].id).target, at = Date.now()
        await post('/api/ops', { client: 'walk', ops: [{ table: 'tasks', op: 'put', id, doc: { id, projectId: flow.projectId, flowId: flow.id, key: 2, title: 'add складывает неправильно', description: 'add(a, b) в add.js возвращает разность, а по README должна сумму. Исправь и слей в main.', stepId: first, state: 'queued', priority: 'normal', costUsd: 0, createdAt: at, updatedAt: at, log: [] } }] })
        const end = await through(id, flow, 40 * 60_000), runs = (await snap()).runs.filter(r => r.taskId === id)
        report.task = { minutes: (Date.now() - at) / 60_000, usd: runs.reduce((n, r) => n + (r.usd ?? 0), 0), comments: end.comments }
        console.log(`  task done in ${report.task.minutes.toFixed(1)} min, $${report.task.usd.toFixed(2)}, ${runs.length} runs`); await shot('dev-task')
      }
    }
    if (shots) writeFileSync(join(shots, 'report.json'), JSON.stringify(report, null, 1))
  }
  assert.deepEqual(errors, []); console.log('ok')
} catch (e) { await shot('failed'); console.error(e, errors); process.exitCode = 1 }
finally { await browser.close(); walk.kill('SIGTERM'); await new Promise(r => walk.once('exit', r)) }
