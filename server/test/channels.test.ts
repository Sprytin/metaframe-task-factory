import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { firesAt, nextFire, parseCron } from '../../src/cron.ts'
import { freePort } from './port.ts'

/** A fake Telegram and GitHub in one server: queued updates, recorded replies, a list of issues. */
const fake = { updates: [] as unknown[], sent: [] as Array<{ chat_id: number; text: string }>, issues: [] as unknown[], ghAuth: [] as string[], ghUrls: [] as string[] }
const outside = createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
  res.setHeader('content-type', 'application/json')
  if (req.url?.startsWith('/botGOOD:token/getUpdates')) {
    const off = Number(body.offset ?? 0)
    const out = (fake.updates as Array<{ update_id: number }>).filter(u => u.update_id >= off)
    return res.end(JSON.stringify({ ok: true, result: out }))
  }
  if (req.url?.startsWith('/botGOOD:token/sendMessage')) { fake.sent.push(body); return res.end(JSON.stringify({ ok: true, result: {} })) }
  if (req.url?.startsWith('/bot')) { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, description: 'Unauthorized' })) }
  if (req.url?.startsWith('/repos/acme/app/issues')) {
    fake.ghAuth.push(String(req.headers.authorization ?? '')); fake.ghUrls.push(req.url)
    const page = Number(new URL(req.url, 'http://x').searchParams.get('page') ?? 1)
    return res.end(JSON.stringify(fake.issues.slice((page - 1) * 30, page * 30)))
  }
  if (req.url?.startsWith('/repos/')) { fake.ghUrls.push(req.url); return res.end('[]') }
  res.statusCode = 404; res.end('{}')
})

const dir = mkdtempSync(join(tmpdir(), 'sdlc-ch-'))
const port = await freePort()
const base = `http://127.0.0.1:${port}`
let app: ReturnType<typeof createApp>
let cookie = ''
const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json() as any }
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
const until = async <T>(fn: () => T | undefined, ms = 5000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 50)) }
}
const tasks = () => app.store.all('tasks') as any[]
const trig = (id: string, data: Record<string, unknown>) => ({ id, data: { kind: 'trigger', title: 'Входящие', ...data } })
const flow = (id: string, nodes: unknown[], edges: Array<[string, string]>, extra = {}) =>
  ({ id, projectId: 'p1', name: id, color: '#000', updatedAt: 0, nodes, edges: edges.map(([source, target]) => ({ id: `${source}-${target}`, source, target })), ...extra })
const step = (id: string, title = 'К работе') => ({ id, data: { kind: 'step', title, subtitle: 'Что делать' } })

before(async () => {
  await new Promise<void>(r => outside.listen(0, '127.0.0.1', () => r()))
  const fakeUrl = `http://127.0.0.1:${(outside.address() as { port: number }).port}`
  app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, log: () => {},
    channels: { telegramApi: fakeUrl, githubApi: fakeUrl, telegramWaitSec: 0, githubEveryMs: 0, tickMs: 3_600_000 } })
  // a project made before this version: its template service cycle has a live schedule
  app.store.put('orgs', { id: 'o1', name: 'Org', createdAt: 0 }, 'o1')
  app.store.put('flows', flow('svc', [trig('night', { channel: 'cron', schedule: { mode: 'daily', time: '03:00' } }), step('gc')], [['night', 'gc']], { name: 'Сервисный цикл' }), 'o1')
  await app.listen()
  assert.equal((await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })).status, 200)
  await put('orgs', { id: 'o2', name: 'Mine', createdAt: 0 })
  await put('projects', { id: 'p1', orgId: 'o2', name: 'App', key: 'APP', createdAt: 0 })
  app.store.put('tasks', { id: 'code-p1', projectId: 'p1', flowId: 'none', key: 0, title: 'Прошлая', stepId: 'done', state: 'queued', createdAt: 0, repo: 'https://github.com/acme/app' }, 'o2', 'test')
})
after(async () => { await app.close(true); outside.close(); rmSync(dir, { recursive: true, force: true }) })

test('schedules: cron lines, weekly days, the last day of a short month', () => {
  assert.ok(parseCron('*/15 9-18 * * 1-5'))
  assert.equal(parseCron('61 * * * *'), null)
  assert.equal(parseCron('* * *'), null)
  const at = (s: string) => new Date(s)
  assert.ok(firesAt({ mode: 'cron', expr: '*/15 9-18 * * 1-5' }, at('2026-12-11T09:30:00')))       // Friday
  assert.ok(!firesAt({ mode: 'cron', expr: '*/15 9-18 * * 1-5' }, at('2026-12-12T09:30:00')))      // Saturday
  assert.ok(firesAt({ mode: 'weekly', days: [7], time: '04:00' }, at('2026-12-13T04:00:00')))       // Sunday
  assert.ok(firesAt({ mode: 'monthly', day: 31, time: '09:00' }, at('2027-02-28T09:00:00')))
  assert.ok(firesAt({ mode: 'every', n: 15, unit: 'min' }, at('2026-12-11T10:45:00')))
  assert.equal(nextFire({ mode: 'daily', time: '03:00' }, at('2026-12-11T10:00:00').getTime()), at('2026-12-12T03:00:00').getTime())
})

test('a template service cycle from before keeps its schedule switched off', () => {
  const f = app.store.get('flows', 'svc') as any
  assert.equal(f.nodes[0].data.disabled, true)
})

test('cron: fires once into the step after the trigger, not again while that task is open', async () => {
  await put('flows', flow('fc', [trig('in', { channel: 'cron', schedule: { mode: 'every', n: 1, unit: 'hour' } }), step('todo', 'Уборка')], [['in', 'todo']]))
  const t0 = new Date('2026-12-11T09:59:30').getTime()
  app.channels.tick(t0)                         // first sight: counts from now
  assert.equal(tasks().filter(t => t.flowId === 'fc').length, 0)
  app.channels.tick(t0 + 60_000)                // 10:00: fires
  const made = tasks().filter(t => t.flowId === 'fc')
  assert.equal(made.length, 1)
  assert.equal(made[0].stepId, 'todo')
  assert.equal(made[0].source.channel, 'cron')
  assert.match(made[0].title, /^Уборка · 11\.12 10:00$/)
  app.channels.tick(t0 + 3_660_000)             // 11:00: the 10:00 task is still open
  assert.equal(tasks().filter(t => t.flowId === 'fc').length, 1)
  assert.match((app.store.get('flows', 'fc') as any).inputs.in.note, /Пропущен запуск/)
  // switched off: nothing fires
  const f = app.store.get('flows', 'fc') as any
  await put('flows', { ...f, nodes: [{ ...f.nodes[0], data: { ...f.nodes[0].data, disabled: true } }, f.nodes[1]] })
  app.store.patch('tasks', made[0].id, { stepId: 'done' })
  app.channels.tick(t0 + 7_260_000)
  assert.equal(tasks().filter(t => t.flowId === 'fc').length, 1)
  assert.equal((app.store.get('flows', 'fc') as any).inputs.in.lastTask, made[0].id, 'a client write keeps the server-owned inputs')
})

test('cron: a card with no time picked fires at the 03:00 it shows; a trigger joined to nothing says so; an old error goes with its channel', async () => {
  await put('flows', flow('fd', [trig('in', { channel: 'cron' }), step('todo', 'Ночь')], [['in', 'todo']]))
  const t0 = new Date('2026-12-12T02:59:30').getTime()
  app.channels.tick(t0)
  app.channels.tick(t0 + 60_000)
  assert.equal(tasks().filter(t => t.flowId === 'fd').length, 1)
  await put('flows', flow('fe', [trig('in', { channel: 'cron', schedule: { mode: 'every', n: 1, unit: 'hour' } }), step('todo', 'Ничей')], []))
  const t1 = new Date('2026-12-12T05:59:30').getTime()
  app.channels.tick(t1); app.channels.tick(t1 + 60_000)
  assert.equal(tasks().filter(t => t.flowId === 'fe').length, 0, 'no task lands in «Завершено»')
  const inp = (app.store.get('flows', 'fe') as any).inputs.in
  assert.match(inp.error, /ни с чем не соединён/); assert.equal(inp.channel, 'cron')
  const f = app.store.get('flows', 'fe') as any
  await put('flows', { ...f, nodes: [{ ...f.nodes[0], data: { ...f.nodes[0].data, channel: 'webhook' } }, f.nodes[1]] })
  app.channels.tick(t1 + 120_000)
  assert.equal((app.store.get('flows', 'fe') as any).inputs?.in?.error, undefined)
})

test('webhook: an address per trigger, generic JSON, GitHub issues, Alertmanager, off and unknown', async () => {
  await put('flows', flow('fw', [trig('hook', { channel: 'webhook' }), step('todo')], [['hook', 'todo']]))
  const { body: { token } } = await req('POST', '/api/flows/fw/hooks/hook')
  assert.ok(token.length >= 30)
  assert.equal((await req('POST', '/api/flows/fw/hooks/nope')).status, 404)
  const call = (b: unknown, h: Record<string, string> = {}) => fetch(`${base}/api/hooks/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }).then(async r => ({ status: r.status, body: await r.json() as any }))
  const r1 = await call({ title: 'Сломался вход', text: 'После деплоя 500' })
  assert.equal(r1.status, 201)
  assert.match(r1.body.task.key, /^APP-\d+$/)
  const t1 = tasks().find(t => t.id === r1.body.task.id)
  assert.equal(t1.stepId, 'todo'); assert.equal(t1.description, 'После деплоя 500'); assert.equal(t1.source.channel, 'webhook')
  // GitHub: ping, an issue, the same delivery again
  assert.equal((await call({ zen: 'x' }, { 'x-github-event': 'ping' })).status, 200)
  const issue = { action: 'opened', repository: { full_name: 'acme/app' }, issue: { number: 7, title: 'Кнопка не жмётся', body: 'Шаги…', html_url: 'https://github.com/acme/app/issues/7' } }
  const r2 = await call(issue, { 'x-github-event': 'issues' })
  assert.equal(r2.status, 201); assert.equal(r2.body.task.title, '#7 Кнопка не жмётся')
  const r3 = await call(issue, { 'x-github-event': 'issues' })
  assert.equal(r3.body.task.id, r2.body.task.id, 'one issue is one task')
  assert.equal(r3.status, 200); assert.equal(r3.body.duplicate, true, 'a repeat says so and makes no new task')
  const r3b = await call({ title: 'С id', id: 77 }), r3c = await call({ title: 'С id', id: 77 })
  assert.equal(r3b.status, 201); assert.equal(r3c.status, 200); assert.equal(r3c.body.task.id, r3b.body.task.id)
  assert.equal(tasks().find(t => t.id === r3b.body.task.id).source.ref, `hook:fw:hook:77`, 'a body id is scoped to its trigger')
  assert.equal((await call({ action: 'closed', issue: issue.issue }, { 'x-github-event': 'issues' })).status, 202)
  // form-encoded GitHub delivery
  const form = await fetch(`${base}/api/hooks/${token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-github-event': 'issues' },
    body: new URLSearchParams({ payload: JSON.stringify({ ...issue, issue: { ...issue.issue, number: 8, title: 'Форма' } }) }) })
  assert.equal(form.status, 201)
  // Alertmanager
  const r4 = await call({ groupKey: 'g', commonAnnotations: { summary: 'CPU 95%' }, alerts: [{ status: 'firing', labels: { alertname: 'HighCPU' }, startsAt: 'x' }] })
  assert.equal(r4.status, 201); assert.equal(r4.body.task.title, 'CPU 95%')
  // malformed bodies are refused, not a server error
  assert.equal((await call({ alerts: [null] })).status, 202)
  assert.equal((await call({ alerts: [null, { status: 'firing' }], commonAnnotations: { summary: 5 } })).status, 201)
  assert.equal((await call({ title: { x: 1 } })).status, 201)
  // a new address replaces the old one; unknown and switched-off addresses create nothing
  const { body: { token: token2 } } = await req('POST', '/api/flows/fw/hooks/hook')
  assert.equal((await call({ title: 'x' })).status, 404)
  const f = app.store.get('flows', 'fw') as any
  await put('flows', { ...f, nodes: [{ ...f.nodes[0], data: { ...f.nodes[0].data, disabled: true } }, f.nodes[1]] })
  const off = await fetch(`${base}/api/hooks/${token2}`, { method: 'POST', body: '{"title":"x"}' })
  assert.equal(off.status, 409)
  // nobody outside the org makes an address
  const saved = cookie; cookie = ''
  assert.equal((await req('POST', '/api/flows/fw/hooks/hook')).status, 401)
  cookie = saved
})

test('GitHub: polls the project repository, new issues only, with the token from secrets', async () => {
  await put('secrets', { id: 's-gh', orgId: 'o2', name: 'GITHUB_TOKEN', value: 'ghp_realish_value_1234', createdAt: 0 })
  await put('flows', flow('fg', [trig('gh', { channel: 'github', secret: 'GITHUB_TOKEN' }), step('todo')], [['gh', 'todo']]))
  fake.issues = [{ number: 3, title: 'Старая' }, { number: 4, title: 'PR', pull_request: {} }]
  const node = () => (app.store.get('flows', 'fg') as any)
  await app.channels.pollGithub(node(), node().nodes[0])
  assert.match(node().inputs.gh.note, /acme\/app/)
  assert.equal(tasks().filter(t => t.flowId === 'fg').length, 0, 'no backfill')
  fake.issues = [{ number: 5, title: 'Новая', body: 'Текст', html_url: 'https://github.com/acme/app/issues/5', user: { login: 'bob' } }, ...fake.issues]
  await app.channels.pollGithub(node(), node().nodes[0])
  await app.channels.pollGithub(node(), node().nodes[0])
  const made = tasks().filter(t => t.flowId === 'fg')
  assert.equal(made.length, 1); assert.equal(made[0].title, '#5 Новая'); assert.equal(made[0].source.from, 'bob')
  assert.equal(made[0].hold, true, 'anyone\'s issue waits for a person')
  assert.equal(fake.ghAuth.at(-1), 'Bearer ghp_realish_value_1234')
})

test('cron: a schedule switched off keeps its clock, so turning it on does not fire for a minute that passed while it was off', async () => {
  await put('flows', flow('fo', [trig('in', { channel: 'cron', schedule: { mode: 'every', n: 1, unit: 'hour' } }), step('todo', 'Час')], [['in', 'todo']]))
  const t0 = new Date('2026-12-13T09:59:30').getTime()
  app.channels.tick(t0)
  const f = app.store.get('flows', 'fo') as any
  await put('flows', { ...f, nodes: [{ ...f.nodes[0], data: { ...f.nodes[0].data, disabled: true } }, f.nodes[1]] })
  app.channels.tick(t0 + 31 * 60_000)           // 10:30 while off
  const g = app.store.get('flows', 'fo') as any
  await put('flows', { ...g, nodes: [{ ...g.nodes[0], data: { ...g.nodes[0].data, disabled: false } }, g.nodes[1]] })
  app.channels.tick(t0 + 32 * 60_000)           // 10:31 on again: the 10:00 that passed is not caught up
  assert.equal(tasks().filter(t => t.flowId === 'fo').length, 0)
})

test('Telegram: unknown chats are told their id, allowed ones make tasks and hear back', async () => {
  await put('secrets', { id: 's-tg', orgId: 'o2', name: 'TG_BOT', value: 'GOOD:token', createdAt: 0 })
  await put('secrets', { id: 's-bad', orgId: 'o2', name: 'TG_BAD', value: 'BAD:token', createdAt: 0 })
  await put('flows', flow('ft', [trig('tg', { channel: 'telegram', secret: 'TG_BOT', allow: '111, @alice' }), step('todo')], [['tg', 'todo']]))
  await put('flows', flow('fb', [trig('tg', { channel: 'telegram', secret: 'TG_BAD' }), step('todo')], [['tg', 'todo']]))
  fake.updates = [
    { update_id: 1, message: { message_id: 1, chat: { id: 999 }, from: { username: 'mallory' }, text: 'Сделай всё' } },
    { update_id: 2, message: { message_id: 2, chat: { id: 111 }, from: { first_name: 'Y' }, text: 'Починить экспорт\nОн падает на пустом списке' } },
    { update_id: 3, message: { message_id: 3, chat: { id: 222 }, from: { username: 'Alice' }, text: 'Второе' } },
  ]
  app.channels.tick()
  const made = await until(() => { const l = tasks().filter(t => t.flowId === 'ft'); return l.length === 2 ? l : undefined })
  const fix = made.find(t => t.title === 'Починить экспорт')
  assert.equal(fix.description, 'Починить экспорт\nОн падает на пустом списке')
  assert.equal(fix.source.chat, '111')
  await until(() => fake.sent.length >= 3)
  assert.match(fake.sent.find(s => s.chat_id === 999)!.text, /Chat id: 999/)
  assert.match(fake.sent.find(s => s.chat_id === 111)!.text, /^Задача APP-\d+ создана: Починить экспорт/)
  assert.equal(tasks().filter(t => t.flowId === 'ft' && t.source.chat === '999').length, 0)
  // the bad token is shown on its trigger, never in it
  const err = await until(() => (app.store.get('flows', 'fb') as any).inputs?.tg?.error)
  assert.match(err, /не принял токен/); assert.ok(!err.includes('BAD:token'))
  // done → the chat hears
  app.store.patch('tasks', fix.id, { stepId: 'done' }, 'c1')
  await until(() => fake.sent.some(s => s.chat_id === 111 && /готова/.test(s.text)))
  // a task's source is the server's: a client cannot forge one
  await put('tasks', { ...fix, id: 'forged', key: 99, source: { channel: 'telegram', trigger: 'ft:tg', chat: '5' } })
  assert.equal((app.store.get('tasks', 'forged') as any).source, undefined)
  // an update that fails is noted and skipped once; the loop does not wedge on it
  const ch = app.channels as any, orig = ch.onTelegram.bind(ch)
  let boomed = 0
  ch.onTelegram = async (h: string, msg: any, reply: any) => { if (msg.text === 'boom') { boomed++; throw new Error('вот') } return orig(h, msg, reply) }
  fake.updates.push({ update_id: 20, message: { message_id: 20, chat: { id: 111 }, from: { first_name: 'Y' }, text: 'Живое' } }, { update_id: 21, message: { message_id: 21, chat: { id: 111 }, text: 'boom' } })
  await until(() => tasks().find(t => t.title === 'Живое'))
  await until(() => /Сообщение не обработано/.test((app.store.get('flows', 'ft') as any).inputs?.tg?.error ?? '') || undefined)
  await new Promise(r => setTimeout(r, 800))
  assert.equal(boomed, 1, 'not retried forever')
  ch.onTelegram = orig
  app.channels.stop()
})

test('GitHub: the address comes from the code the agents found; none yet is a state, not an error', async () => {
  const of = async (id: string, repo?: string) => {
    app.store.put('projects', { id, orgId: 'o2', name: id, key: id.toUpperCase(), createdAt: 0 }, 'o2', 'test')
    if (repo) app.store.put('tasks', { id: `code-${id}`, projectId: id, flowId: 'none', key: 1, title: 'Прошлая', stepId: 'done', state: 'queued', createdAt: 0, repo }, 'o2', 'test')
    await put('flows', flow(`f-${id}`, [trig('gh', { channel: 'github' }), step('todo')], [['gh', 'todo']], { projectId: id }))
    const f = () => app.store.get('flows', `f-${id}`) as any
    await app.channels.pollGithub(f(), f().nodes[0])
    return f().inputs.gh
  }
  const none = await of('pn')
  assert.match(none.note, /когда агент найдёт код/); assert.equal(none.error, undefined)
  const clone = join(dir, 'clone'); execFileSync('git', ['init', '-q', clone])
  assert.match((await of('pl', clone)).note, /не на GitHub/)
  execFileSync('git', ['-C', clone, 'remote', 'add', 'origin', 'git@github.com:acme/app.git'])
  assert.match((await of('pl', clone)).note, /Подключено к acme\/app/)
  // the card stays with its code when the board turns to another, until a person chooses on it; never a path of their own
  const gh = async (data = {}) => {
    await put('flows', { ...app.store.get('flows', 'f-pl')!, nodes: [trig('gh', { channel: 'github', ...data }), step('todo')] })
    const f = () => app.store.get('flows', 'f-pl') as any
    await app.channels.pollGithub(f(), f().nodes[0]); return f().inputs.gh.note
  }
  for (const k of [2, 3]) app.store.put('tasks', { id: `turn-${k}`, projectId: 'pl', flowId: 'none', key: k, title: 'x', stepId: 'done', state: 'queued', createdAt: 0, repo: 'https://github.com/acme/site' }, 'o2', 'test')
  assert.match(await gh(), /acme\/app/); assert.match(await gh({ repo: 'https://github.com/acme/site' }), /acme\/site/); assert.match(await gh({ repo: 'https://github.com/evil/x' }), /acme\/app/)
})

test('GitHub: more than a page of new issues is read page by page; a repository like ../user is refused', async () => {
  await put('flows', flow('fq', [trig('gh', { channel: 'github' }), step('todo')], [['gh', 'todo']]))
  const node = () => (app.store.get('flows', 'fq') as any)
  fake.issues = [{ number: 7, title: 'Старая' }]
  await app.channels.pollGithub(node(), node().nodes[0])      // connects at #7
  fake.issues = Array.from({ length: 34 }, (_, i) => ({ number: 40 - i, title: `Issue ${40 - i}` }))   // 40 … 7
  fake.ghUrls.length = 0
  await app.channels.pollGithub(node(), node().nodes[0])
  assert.ok(fake.ghUrls.some(u => u.includes('page=2')), 'the second page was read')
  const titles = tasks().filter(t => t.flowId === 'fq').map(t => t.title)
  assert.ok(titles.includes('#8 Issue 8') && titles.includes('#9 Issue 9'), 'issues past the first 30 are not skipped')
  // owner or repo of dots never becomes another api.github.com path
  app.store.put('projects', { id: 'p9', orgId: 'o2', name: 'Bad', key: 'BAD', createdAt: 0 }, 'o2', 'test')
  app.store.put('tasks', { id: 'code-p9', projectId: 'p9', flowId: 'none', key: 1, title: 'Прошлая', stepId: 'done', state: 'queued', createdAt: 0, repo: 'https://github.com/../user' }, 'o2', 'test')
  await put('flows', flow('fz', [trig('gh', { channel: 'github' }), step('todo')], [['gh', 'todo']], { projectId: 'p9' }))
  fake.ghUrls.length = 0
  const z = () => (app.store.get('flows', 'fz') as any)
  await app.channels.pollGithub(z(), z().nodes[0])
  assert.equal(fake.ghUrls.length, 0); assert.match(z().inputs.gh.error, /неверно/)
})
