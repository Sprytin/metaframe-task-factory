import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settleLogins, type Sub } from '../accounts.ts'
import { isFailure } from '../../src/sessions.ts'
import { Logins } from '../login.ts'
import { createApp } from '../app.ts'
import { parseClaudeRateLimit, parseCodexRateLimits } from '../engines.ts'
import { freePort } from './port.ts'
import { missingTemplates } from '../../src/new-project.ts'

delete process.env.CLAUDE_CONFIG_DIR   // an agent's run has it set, and the runs under test would inherit it
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-test-'))
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const ui = join(dir, 'ui')   // a built UI: only «static» below asks for it
let app = createApp({ staticDir: ui, dataDir: dir, port, host: '127.0.0.1', maxRuns: 2, log: () => {} })

class Client {
  cookie = ''
  id = Math.random().toString(36).slice(2)
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    try { return await this.once(method, path, body) } catch { return this.once(method, path, body) }   // a keep-alive socket the server closed
  }
  async once(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: await res.json() as any }
  }
  ops(ops: unknown[]) { return this.req('POST', '/api/ops', { client: this.id, ops }) }
  put(table: string, doc: { id: string } & Record<string, unknown>) { return this.ops([{ table, op: 'put', id: doc.id, doc }]) }
}

const until = async <T>(fn: () => T | undefined | Promise<T | undefined>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 50)) }
}

const ann = new Client(), eve = new Client()
const flow = {
  id: 'f1', projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0,
  nodes: [
    { id: 'trigger', data: { kind: 'trigger', title: 'Входящие' } },
    { id: 'todo', data: { kind: 'step', title: 'К работе' } },
    { id: 'work', data: { kind: 'step', title: 'В работе', agent: 'dev', prompt: 'Сделай' } },
    { id: 'off', data: { kind: 'step', title: 'Выключен', agent: 'dev', disabled: true } },
    { id: 'human', data: { kind: 'human', title: 'Человек' } },
    { id: 'done', data: { kind: 'end', title: 'Завершено' } },
  ],
  edges: [{ source: 'trigger', target: 'todo' }, { source: 'todo', target: 'work' }, { source: 'work', target: 'off' }, { source: 'off', target: 'human' }, { source: 'human', target: 'done' }],
}
const task = (id: string, key: number, stepId: string) => ({ id, projectId: 'p1', flowId: 'f1', key, title: `Задача ${key}`, stepId, state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })

before(async () => { await app.listen() })
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('US1-AS4: no session is 401, sign-up gives a session', async () => {
  assert.equal((await ann.req('GET', '/api/snapshot')).status, 401)
  assert.equal((await fetch(base + '/api/ops', { method: 'POST', body: '{}' })).status, 403)   // no x-sdlc header
  assert.equal((await ann.req('POST', '/api/auth/signup', { email: 'ann@example.com', name: 'Y', password: 'short' })).status, 400)
  assert.equal((await ann.req('POST', '/api/auth/signup', { email: 'Ann@Example.com', name: 'Y', password: 'long-enough-1' })).status, 200)
  // after the first account, sign-up is by invitation
  assert.equal((await eve.req('POST', '/api/auth/signup', { email: 'eve@example.com', name: 'E', password: 'long-enough-2' })).status, 403)
  app.auth.invite('eve-org', 'eve@example.com', 'owner')
  assert.equal((await eve.req('POST', '/api/auth/signup', { email: 'eve@example.com', name: 'E', password: 'long-enough-2' })).status, 200)
  assert.equal((await new Client().req('POST', '/api/auth/login', { email: 'ann@example.com', password: 'wrong-password' })).status, 401)
  assert.equal((await ann.req('GET', '/api/me')).body.user.email, 'ann@example.com')
})

test('US1-AS1: first sign-in imports the browser data; a second import is refused', async () => {
  const r = await ann.req('POST', '/api/import', { tables: {
    orgs: [{ id: 'o1', name: 'Org', createdAt: 1 }], projects: [{ id: 'p1', orgId: 'o1', name: 'P', key: 'PR', createdAt: 1 }],
    flows: [flow], agents: [{ id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', thinking: 'low', skills: ['s1'], mcp: [], systemPrompt: 'Ты dev', createdAt: 1, secrets: ['sec1'] }],
    skills: [{ id: 's1', orgId: 'o1', name: 's1', description: 'd', body: 'SKILL BODY', createdAt: 1 }],
    secrets: [{ id: 'sec1', orgId: 'o1', name: 'API_TOKEN', value: 'supersecret-value-1234', scope: 'org', createdAt: 1 }],
    tasks: [{ ...task('t0', 1, 'work'), state: 'running' }, { ...task('t-sample', 2, 'todo'), sample: true }],
    subscriptions: [{ id: 'sub1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], limit5h: 82, reset5hAt: 5, createdAt: 1 }],
  } })
  // the prototype's generated content stays behind: sample tasks, placeholder secrets, made-up usage
  assert.equal(r.status, 200); assert.equal(r.body.imported, 8)
  assert.equal((await ann.req('POST', '/api/import', { tables: {} })).status, 409)
  const snap = (await ann.req('GET', '/api/snapshot')).body.tables
  assert.equal(snap.projects.length, 1); assert.equal(snap.connectors.length, 1)       // the builtin sdlc connector
  assert.deepEqual(snap.tasks.map((t: { id: string }) => t.id), ['t0'])
  assert.equal(snap.subscriptions[0].limit5h, undefined); assert.equal(snap.subscriptions[0].reset5hAt, undefined)
  // an imported task in an agent step does not start an agent
  await new Promise(r => setTimeout(r, 300))
  assert.equal((await ann.req('GET', '/api/snapshot')).body.tables.runs.length, 0)
})

test('US1-AS4: another user sees nothing of the org and cannot write to it', async () => {
  const tables = (await eve.req('GET', '/api/snapshot')).body.tables
  for (const [table, id] of Object.entries({ projects: 'p1', agents: 'a1', tasks: 't0', subscriptions: 'sub1', secrets: 'sec1' })) {
    assert.equal(tables[table].length, 0)
    const result = await eve.ops([{ table, op: 'patch', id, changes: { name: 'changed' } }])
    assert.equal(result.body.failed.length, 1)
  }
  const r = await eve.put('tasks', task('evil', 99, 'todo'))
  assert.equal(r.body.failed.length, 1)
  const r3 = await eve.ops([{ table: 'runs', op: 'put', id: 'x', doc: { id: 'x', orgId: 'o1' } }])
  assert.equal(r3.body.failed.length, 1)
})

test('review: a doc of one org cannot point into another; ids are one path segment; the last owner stays', async () => {
  assert.equal((await eve.put('orgs', { id: 'eve-org2', name: 'E2', createdAt: 1 })).body.ok, true)
  // eve's own org, but the project, cycle or parent of another org
  const r = await eve.put('tasks', { ...task('x1', 1, 'todo'), orgId: 'eve-org2' })
  assert.match(r.body.failed[0]?.error ?? '', /чужую/)
  const r2 = await eve.put('flows', { id: 'f9', orgId: 'eve-org2', projectId: 'p1', name: 'F', nodes: [], edges: [] })
  assert.equal(r2.body.failed.length, 1)
  for (const id of ['..', '../x', 'a/b']) assert.equal((await eve.put('projects', { id, orgId: 'eve-org2', name: 'P', createdAt: 1 })).body.failed.length, 1)
  // an owner cannot be demoted by an invitation when they are the last one
  assert.equal((await eve.req('POST', '/api/orgs/eve-org2/invites', { email: 'eve@example.com', role: 'member' })).status, 400)
  // a malformed cycle fails its task, not the server
  assert.equal((await eve.put('projects', { id: 'pe', orgId: 'eve-org2', name: 'P', createdAt: 1 })).body.ok, true)
  assert.equal((await eve.put('flows', { id: 'fe', projectId: 'pe', name: 'F', nodes: 'broken', edges: null })).body.ok, false)
  app.store.put('flows', { id: 'fe', projectId: 'pe', name: 'F', nodes: 'broken', edges: null }, 'eve-org2', 'test')   // from before it was refused
  assert.equal((await eve.put('tasks', { id: 'te', projectId: 'pe', flowId: 'fe', key: 1, title: 'T', stepId: 'x', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })).body.ok, true)
  assert.equal((await eve.ops([{ table: 'tasks', op: 'patch', id: 'te', changes: { stepId: 'y' } }])).body.ok, true)
  assert.equal((await eve.req('GET', '/api/health')).status, 200)
})

test('demo: only an organization made as the demo one carries made-up limits, and no organization becomes it later', async () => {
  const sub = (id: string, orgId: string) => ({ id, orgId, name: 'C', provider: 'anthropic', kind: 'plan', models: [], demo: true, limit5h: 62, limitWeek: 41, usageAt: 1, status: 'ok', createdAt: 1 })
  const get = async (table: string, id: string) => (await eve.req('GET', '/api/snapshot')).body.tables[table].find((d: { id: string }) => d.id === id)
  assert.equal((await eve.put('orgs', { id: 'eve-demo', name: 'Демо', demo: true, createdAt: 1 })).body.ok, true)
  await eve.put('subscriptions', sub('sd', 'eve-demo')); await eve.put('subscriptions', sub('su', 'eve-org2'))
  const d = await get('subscriptions', 'sd'), r = await get('subscriptions', 'su')
  assert.deepEqual([d.demo, d.limit5h, d.limitWeek, d.status], [true, 62, 41, undefined])
  assert.deepEqual([r.demo, r.limit5h, r.limitWeek, r.usageAt], [undefined, undefined, undefined, undefined])
  // the mark and the numbers are set once: a later write neither adds nor changes them
  await eve.ops([{ table: 'orgs', op: 'patch', id: 'eve-org2', changes: { demo: true } }, { table: 'subscriptions', op: 'patch', id: 'sd', changes: { limit5h: 5 } }])
  assert.equal((await get('orgs', 'eve-org2')).demo, undefined); assert.equal((await get('orgs', 'eve-demo')).demo, true)
  assert.equal((await get('subscriptions', 'sd')).limit5h, 62)
  assert.equal((await eve.req('POST', '/api/orgs/eve-org2/demo/clear', {})).status, 404)
})

test('an agent cannot be given an engine and a model that do not run together', async () => {
  const doc = { id: 'am', orgId: 'eve-org2', name: 'mine', skills: [], createdAt: 1 }
  const bad = async (r: Promise<{ body: { failed: Array<{ error: string }> } }>) => (await r).body.failed[0]?.error ?? ''
  assert.match(await bad(eve.put('agents', { ...doc, engine: 'claude-code', model: 'gpt-5.5' })), /не работает с движком/)
  assert.match(await bad(eve.put('agents', { ...doc, engine: 'codex', model: 'gpt-5.5', fallbackModel: 'claude-haiku-5-5' })), /не работает с движком/)
  assert.equal((await eve.put('agents', { ...doc, engine: 'codex', model: 'gpt-5.5' })).body.ok, true)
  const patch = (changes: object) => eve.ops([{ table: 'agents', op: 'patch', id: 'am', changes }])
  assert.match(await bad(patch({ engine: 'claude-code' })), /не работает с движком/)
  assert.equal((await patch({ engine: 'claude-code', model: 'claude-haiku-5-5' })).body.ok, true)
  // one saved so before this rule: its name still changes, its pair only to a working one
  app.store.patch('agents', 'am', { engine: 'codex' }, 'import')
  assert.equal((await patch({ name: 'renamed' })).body.ok, true)
  assert.match(await bad(patch({ model: 'claude-opus-5-5' })), /не работает с движком/)
  assert.equal((await patch({ model: 'gpt-5.5' })).body.ok, true)
})

test('two agents or two secrets of an organization never have one name: a new one gets the next, a rename is refused', async () => {
  const names = async (table: string, ids: string[]) => { const t = (await eve.req('GET', '/api/snapshot')).body.tables[table] as Array<{ id: string; name: string }>; return ids.map(id => t.find(d => d.id === id)?.name) }
  for (const [table, name, next] of [['agents', 'Новый агент', 'Новый агент 2'], ['secrets', 'TWIN', 'TWIN_2']]) {
    const doc = (id: string, orgId = 'eve-org2') => ({ id, orgId, name, value: '', skills: [], createdAt: 1 }), [a, b, c] = ['a', 'b', 'c'].map(x => `twin-${table}-${x}`)
    for (const d of [doc(a), doc(b), doc(c, 'eve-demo')]) assert.equal((await eve.put(table, d)).body.ok, true)
    assert.deepEqual(await names(table, [a, b, c]), [name, next, name], 'another organization has names of its own')
    const patch = (changes: object) => eve.ops([{ table, op: 'patch', id: b, changes }])
    for (const same of [name, name.toLowerCase()]) assert.match((await patch({ name: same })).body.failed[0]?.error ?? '', /занято/, same)
    // twins from before this rule can still be changed
    app.store.patch(table as 'agents', b, { name }, 'import')
    assert.equal((await patch({ icon: 'x' })).body.ok, true); assert.equal((await patch({ name: next })).body.ok, true)
    for (const id of [a, b, c]) await eve.ops([{ table, op: 'delete', id }])
  }
})

test('`dev` and `DEV` are one name: a new one is numbered, a template brings no second, its steps go to the one there', async () => {
  const doc = (id: string, name: string) => ({ id, orgId: 'eve-org2', name, skills: [], createdAt: 1 })
  await eve.put('agents', doc('up', 'DEV')); await eve.put('agents', doc('down', 'dev'))
  const step = (id: string, agent: string) => ({ id, type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'step', title: id, agent } })
  assert.equal((await eve.put('flows', { id: 'fcase', projectId: 'pe', name: 'F', nodes: [step('a', 'dev'), step('b', 'nobody')], edges: [] })).body.ok, true)
  const t = (await eve.req('GET', '/api/snapshot')).body.tables
  assert.equal(t.agents.find((a: { id: string }) => a.id === 'down').name, 'dev 2')
  assert.deepEqual(t.flows.find((f: { id: string }) => f.id === 'fcase').nodes.map((n: { data: { agent: string } }) => n.data.agent), ['DEV', 'nobody'])
  assert.ok(!missingTemplates('eve-org2', { agents: [{ name: 'DEV' }], skills: [], subs: [] }).agents.some(a => a.name === 'dev'))
  for (const [table, id] of [['flows', 'fcase'], ['agents', 'up'], ['agents', 'down']]) await eve.ops([{ table, op: 'delete', id }])
})

test('US4-AS1: a secret value is sealed and never returned', async () => {
  assert.equal(app.secrets.valueOf('eve-org2', 'API_TOKEN'), undefined)
  assert.equal(app.secrets.reveal('sec1', 'eve-org2'), undefined)
  assert.equal(app.secrets.has('sec1', 'eve-org2'), false)
  app.secrets.forget('sec1', 'eve-org2')
  assert.throws(() => app.secrets.absorb({ id: 'sec1', value: 'replacement' }, 'eve-org2'))
  assert.equal(app.secrets.valueOf('o1', 'API_TOKEN'), 'supersecret-value-1234')
  const s = (await ann.req('GET', '/api/snapshot')).body.tables.secrets[0]
  assert.equal(s.value, ''); assert.equal(s.set, true); assert.equal(s.tail, '1234')
  await ann.ops([{ table: 'secrets', op: 'patch', id: 'sec1', changes: { note: 'n', set: false } }])
  const s2 = (await ann.req('GET', '/api/snapshot')).body.tables.secrets[0]
  assert.equal(s2.set, true); assert.equal(s2.note, 'n')
  for (const f of readdirSync(dir)) if (f.startsWith('sdlc.db')) assert.ok(!readFileSync(join(dir, f)).includes('supersecret'), f)
})

test('US1-AS3: changes reach the sessions of the org over the feed, not other orgs', async () => {
  const other = new Client(); other.cookie = ann.cookie
  const got: any[] = []
  const ctl = new AbortController()
  const res = await fetch(`${base}/api/events?client=${other.id}`, { headers: { cookie: other.cookie }, signal: ctl.signal })
  const reader = res.body!.getReader()
  ;(async () => { let buf = ''; for (;;) { const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true })); if (done) break; buf += new TextDecoder().decode(value); const parts = buf.split('\n\n'); buf = parts.pop()!; for (const p of parts) { const d = p.split('\n').find(l => l.startsWith('data: ')); if (d) got.push(JSON.parse(d.slice(6))) } } })()
  const evePeek: any[] = []
  const res2 = await fetch(`${base}/api/events?client=eve`, { headers: { cookie: eve.cookie }, signal: ctl.signal })
  ;(async () => { const r = res2.body!.getReader(); for (;;) { const { value, done } = await r.read().catch(() => ({ value: undefined, done: true })); if (done) break; if (new TextDecoder().decode(value).includes('Renamed')) evePeek.push(1) } })()   // eve's own org may stream (its connector probe); ann's change must not
  await new Promise(r => setTimeout(r, 100))
  const { seq } = (await ann.ops([{ table: 'projects', op: 'patch', id: 'p1', changes: { name: 'Renamed' } }])).body
  const ev = await until(() => got.find(e => e.table === 'projects'))
  assert.equal(ev.doc.name, 'Renamed')
  assert.equal(ev.seq, seq)   // the writer knows by it when its own words have come back
  await new Promise(r => setTimeout(r, 200))
  assert.equal(evePeek.length, 0)
  ctl.abort()
})

test('US2-AS1..AS3: a task entering an agent step is run, audited and moved on', async () => {
  await ann.ops([{ table: 'projects', op: 'patch', id: 'p1', changes: { prompt: 'Для удалённых пользователей' } }, { table: 'flows', op: 'patch', id: 'f1', changes: { prompt: 'Релиз по пятницам' } }])
  // a skill's script goes with it
  await ann.ops([{ table: 'skills', op: 'patch', id: 's1', changes: { files: [{ path: 'scripts/hello', text: '#!/bin/sh\necho hi from s1' }, { path: '../out', text: 'x' }] } }])
  const argsFile = join(dir, 'us2-args.ndjson'); process.env.FAKE_ARGS_FILE = argsFile
  await ann.put('tasks', task('t1', 2, 'todo'))
  await ann.ops([{ table: 'tasks', op: 'patch', id: 't1', changes: { stepId: 'work', state: 'running' } }])
  const snapOf = async () => (await ann.req('GET', '/api/snapshot')).body.tables
  // through the disabled step, to the human step, waiting for a person
  const t = await until(async () => (await snapOf()).tasks.find((x: any) => x.id === 't1' && x.stepId === 'human'))
  assert.equal(t.state, 'waiting'); assert.equal(t.assignee, (await ann.req('GET', '/api/me')).body.user.id, 'the person by their id')
  assert.ok(t.costUsd > 0.012 && t.costUsd < 0.013, String(t.costUsd))
  assert.ok(t.log.some((l: any) => /выключен/.test(l.text)))
  assert.equal(t.comments.at(-1).text, 'Сделано')
  const run = (await snapOf()).runs.find((r: any) => r.taskId === 't1')
  assert.equal(run.status, 'ok')
  assert.equal(run.turns.length, 2)
  // the agent's skills are Claude Code's own, in the run's folder, their scripts beside them; not in the system prompt, not in the code
  delete process.env.FAKE_ARGS_FILE
  assert.deepEqual(JSON.parse(readFileSync(argsFile, 'utf8').split('\n')[0]).skills, ['s1: hi from s1'])
  assert.equal(run.turns[0].input[0].kind, 'system'); assert.doesNotMatch(run.turns[0].input[0].body, /## Скиллы|skill_get/)
  assert.match(run.turns[0].input[0].body, /Ты dev\n\n## Проект\n\nДля удалённых пользователей\n\n## Правила цикла\n\nРелиз по пятницам\n\n/, 'the agent\'s own prompt, the project\'s, the cycle\'s: all three')
  assert.doesNotMatch(run.turns[0].input[0].body + run.turns[0].input[1].body, /SKILL BODY/, 'a skill that is not the step\'s loads on demand')
  const home = /--add-dir (\S+)/.exec(run.config.command)![1]
  assert.match(home, /\/runs\/skills-\w{16}$/); assert.ok(!existsSync(home), 'they go with the run'); assert.deepEqual(run.config.skills, ['s1'])
  assert.equal(run.turns[0].output[1].tool, 'Bash')
  assert.equal(run.turns[1].input[0].kind, 'result')
  assert.ok(Math.abs(run.turns.reduce((m: number, x: any) => m + x.usd, 0) - 0.0123) < 1e-9)
})

test('US2-AS3: the agent chooses the next step with its reply\'s last line, which nobody sees', async () => {
  process.env.FAKE_MOVE = 'done'
  try {
    await ann.put('tasks', { ...task('t2', 3, 'work'), state: 'running' })
    // the last step before the end is a person's: the agent's «done» stands there
    const t = await until(async () => (await ann.req('GET', '/api/snapshot')).body.tables.tasks.find((x: any) => x.id === 't2' && x.stepId === 'human'))
    assert.equal(t.comments.at(-1).text, 'Сделано')
  } finally { delete process.env.FAKE_MOVE }
})

test('US2-AS4: a failing engine fails the task with the reason', async () => {
  process.env.FAKE_FAIL = '1'
  await ann.put('tasks', task('t3', 4, 'work'))
  const t = await until(async () => (await ann.req('GET', '/api/snapshot')).body.tables.tasks.find((x: any) => x.id === 't3' && x.state === 'failed'))
  assert.match(t.log.at(-1).text, /boom|код 3/)
  assert.match(t.error, /boom|код 3/)
  delete process.env.FAKE_FAIL
  // «Повторить»: a person puts it back to queued in the same step, and the step runs again
  const { error: _e, ...rest } = t
  await ann.put('tasks', { ...rest, state: 'queued' })
  await until(async () => { const x = (await ann.req('GET', '/api/snapshot')).body.tables.tasks.find((y: any) => y.id === 't3')
    return x.log.filter((l: any) => /начал работу/.test(l.text)).length >= 2 && x.state !== 'failed' && x })
})

test('US3-AS1: the builtin connector connects and lists its real methods', async () => {
  const r = await ann.req('POST', '/api/connectors/sdlc-o1/connect')
  assert.equal(r.body.status, 'connected', r.body.error)
  const m = (n: string) => r.body.methods.find((x: any) => x.name === n)
  assert.ok(r.body.methods.length > 30 && r.body.methods.every((x: any) => x.tokens > 20 && x.who.length))
  assert.deepEqual([m('task_create').who, m('task_create').writes, m('task_delete').asks], [['agent', 'pm', 'client'], true, true])
  assert.deepEqual([m('agent_access').who, m('agent_access').whole], [['pm', 'client'], true], 'an agent is never offered the methods that widen access')
  await ann.put('connectors', { id: 'bad', orgId: 'o1', name: 'bad', transport: 'stdio', command: '/nonexistent/bin', createdAt: 1 } as any)
  const b = await ann.req('POST', '/api/connectors/bad/connect')
  assert.equal(b.body.status, 'error'); assert.ok(b.body.error)
})

test('US1-AS2 + US2-AS5: data survives a restart, and so does the run of an agent', async () => {
  process.env.FAKE_SLEEP = '3000'
  await ann.put('tasks', task('t4', 5, 'work'))
  await until(async () => (await ann.req('GET', '/api/snapshot')).body.tables.tasks.find((x: any) => x.id === 't4' && x.state === 'running'))
  const before = (await ann.req('GET', '/api/snapshot')).body.tables
  const closing = app.close()
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`, { headers: { connection: 'close' } }), 'what comes while it stops waits for the next server')
  await closing
  delete process.env.FAKE_SLEEP
  app = createApp({ staticDir: ui, dataDir: dir, port, host: '127.0.0.1', maxRuns: 2, log: () => {} })
  await app.listen()
  const after = (await ann.req('GET', '/api/snapshot')).body.tables
  assert.deepEqual(after.projects, before.projects)
  assert.equal(after.tasks.length, before.tasks.length)
  const t = await until(async () => (await ann.req('GET', '/api/snapshot')).body.tables.tasks.find((x: any) => x.id === 't4' && x.stepId === 'human'))
  assert.ok(!t.log.some((l: any) => /оборвал/.test(l.text)))
  const runs = (await ann.req('GET', '/api/snapshot')).body.tables.runs.filter((r: any) => r.taskId === 't4')
  assert.deepEqual(runs.map((r: any) => r.status), ['ok'])
})

// --- accounts: routing, limits, status ---

const HOUR = 3_600_000
const sub = (id: string, over: Record<string, unknown> = {}) => ({ id, orgId: 'o1', name: id, provider: 'anthropic', kind: 'plan', models: [], configDir: `/acct/${id}`, createdAt: 1, ...over })
// the login's folder is the server's own field: a client cannot name one
const putSub = (s: { id: string }) => app.store.put('subscriptions', s, 'o1', 'test')
const pool = (id: string, members: string[], strategy = 'most-left', slots = 4) => ({ id, orgId: 'o1', name: id, members, strategy, slots, createdAt: 1 })
const limits = (id: string, limit5h: number, reset5hAt = Date.now() + HOUR) => app.store.patch('subscriptions', id, { limit5h, reset5hAt, usageAt: Date.now() }, 'server')
const withAgent = (ref: string) => app.store.patch('agents', 'a2', { subscriptionId: ref }, 'server')
const envFile = join(dir, 'env.txt')
const lastEnv = () => readFileSync(envFile, 'utf8').trim().split('\n').at(-1)
const runOf = async (taskId: string) => until(() => (app.store.all('runs') as any[]).find(r => r.taskId === taskId && r.status !== 'running'))
let nextKey = 100
const tasksFlow = { id: 'f2', projectId: 'p1', name: 'Аккаунты', color: '#000', updatedAt: 0,
  nodes: [{ id: 'trigger', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'pw', data: { kind: 'step', title: 'Работа', agent: 'dev-pool' } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }],
  edges: [{ source: 'trigger', target: 'pw' }, { source: 'pw', target: 'done' }] }
const tasksOf = (id: string) => ({ ...task(id, nextKey++, 'pw'), flowId: 'f2' })

test('accounts: rate-limit events of the engines are read as percent left and refill times', () => {
  // the shape claude 2.1 emits; the numbers are made up
  const ev = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1797066000, rateLimitType: 'seven_day', utilization: 0.9, overageStatus: 'rejected', isUsingOverage: false, surpassedThreshold: 0.75,
    unifiedWindows: { five_hour: { utilization: 0.05, resetsAt: 1796961600, status: 'allowed' }, seven_day: { utilization: 0.9, resetsAt: 1797066000, status: 'allowed_warning', surpassedThreshold: 0.75 } } }, uuid: 'u', session_id: 's' }
  assert.deepEqual(parseClaudeRateLimit(ev), { limit5h: 95, reset5hAt: 1796961600_000, limitWeek: 10, resetWeekAt: 1797066000_000 })
  // only the window the event is about, and nothing invented when it has no utilization
  assert.deepEqual(parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1796961600, rateLimitType: 'five_hour', utilization: 0.25 } }), { limit5h: 75, reset5hAt: 1796961600_000 })
  assert.equal(parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1796961600, rateLimitType: 'five_hour' } }), undefined)
  assert.deepEqual(parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1796961600, rateLimitType: 'five_hour' } }), { limit5h: 0, reset5hAt: 1796961600_000 })
  assert.equal(parseClaudeRateLimit({ type: 'assistant' }), undefined)
  // codex's rate_limits (rollout token_count shape; exec --json did not carry it for the probe account)
  const now = 1_800_000_000_000
  const cx = { type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: { primary: { used_percent: 12, window_minutes: 300, resets_in_seconds: 3600 }, secondary: { used_percent: 40.4, window_minutes: 10080, resets_at: 1800500000 } } } }
  assert.deepEqual(parseCodexRateLimits(cx, now), { limit5h: 88, reset5hAt: now + 3_600_000, limitWeek: 60, resetWeekAt: 1800500000_000 })
  assert.equal(parseCodexRateLimits({ type: 'turn.completed', usage: { input_tokens: 5 } }, now), undefined)
  assert.deepEqual(parseCodexRateLimits({ rate_limits: { primary: { used_percent: 100 } } }, now), { limit5h: 0 })
})

test('accounts: a pool gives the run the account with most limit left, never an exhausted one', async () => {
  process.env.FAKE_ENV_FILE = envFile
  assert.equal((await ann.put('flows', tasksFlow as any)).body.ok, true)
  assert.equal((await ann.put('agents', { id: 'a2', orgId: 'o1', name: 'dev-pool', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 1 })).body.ok, true)
  for (const s of [sub('A'), sub('B'), sub('D'), sub('C', { provider: 'openai' })]) putSub(s)
  assert.equal((await ann.put('pools', pool('pm', ['A', 'D', 'C', 'B']) as any)).body.ok, true)
  limits('A', 30); limits('B', 80); limits('D', 1); limits('C', 99)
  // the agent is on A, which sits in the pool: A serves it, though B has more left (the setting is what runs)
  withAgent('A')
  let run = await runOf((await ann.put('tasks', tasksOf('r0')), 'r0'))
  assert.equal(run.subscriptionId, 'A'); assert.equal(lastEnv(), '/acct/A|')
  // the agent is on the pool: B has most left; C is openai, D is exhausted
  withAgent('pm')
  run = await runOf((await ann.put('tasks', tasksOf('r1')), 'r1'))
  assert.equal(run.subscriptionId, 'B'); assert.equal(lastEnv(), '/acct/B|')
  // B runs dry: A is next. A client cannot write the limits itself
  limits('B', 2)
  await ann.ops([{ table: 'subscriptions', op: 'patch', id: 'A', changes: { limit5h: 100, status: 'attention' } }])
  assert.equal(app.store.get('subscriptions', 'A')!.limit5h, 30)
  await ann.put('tasks', tasksOf('r2'))
  run = await runOf('r2'); assert.equal(run.subscriptionId, 'A'); assert.equal(lastEnv(), '/acct/A|')
  // a limit that has refilled since it was measured counts again (reset in the past)
  limits('B', 1, Date.now() - 1000)
  await ann.put('tasks', tasksOf('r3'))
  run = await runOf('r3'); assert.equal(run.subscriptionId, 'B')
  // a pool named directly; in-order takes the first usable one, not the one with most left
  assert.equal((await ann.put('pools', pool('pi', ['D', 'A', 'B'], 'in-order') as any)).body.ok, true)
  withAgent('pi')
  await ann.put('tasks', tasksOf('r4'))
  run = await runOf('r4'); assert.equal(run.subscriptionId, 'A')
  assert.ok(run.status === 'ok')
})

const runsOfTask = (id: string) => app.store.all('runs').filter(r => r.taskId === id) as any[]

test('accounts: a billing refusal or locked account switches the step to B, then A rejoins after a successful trial', async () => {
  withAgent('pi')
  const finish = async (id: string) => {
    await ann.put('tasks', tasksOf(id))
    const state = await until(() => {
      const t = app.store.get('tasks', id)
      return t?.state === 'failed' ? 'failed' : t?.stepId === 'done' ? 'done' : undefined
    })
    assert.equal(state, 'done')
    return app.store.all('runs').filter(r => r.taskId === id).map(r => r.subscriptionId).sort()
  }
  for (const [id, message, reason] of [
    ['billing', '', 'Просрочена оплата'],
    ['locked', 'Your account has been locked. Please contact support.', 'Нет доступа'],
  ]) {
    process.env.FAKE_REFUSE = '/acct/A'
    if (message) process.env.FAKE_REFUSAL_MESSAGE = message
    try { assert.deepEqual(await finish(id), ['A', 'B']) } finally {
      delete process.env.FAKE_REFUSE
      delete process.env.FAKE_REFUSAL_MESSAGE
    }
    assert.equal((app.store.get('subscriptions', 'A') as Sub).refusal?.reason, reason)
    // the refused try is on record, and no failure of an agent
    assert.deepEqual(runsOfTask(id).map(r => [r.subscriptionId, r.status, r.excused, isFailure(r)]).sort(), [['A', 'failed', 'refused', false], ['B', 'ok', undefined, false]])
    assert.deepEqual(await finish(id + '-skip'), ['B'])
    // refused time after time: five minutes later it still rests while B works, and is tried when B cannot
    app.store.patch('subscriptions', 'A', { refusal: { reason, retryAt: Date.now() - 1, times: 5 } }, 'server')
    assert.deepEqual(await finish(id + '-rests'), ['B'])
    const { limit5h, reset5hAt } = app.store.get('subscriptions', 'B') as Sub
    limits('B', 1)
    try { assert.deepEqual(await finish(id + '-alone'), ['A']) } finally { app.store.patch('subscriptions', 'B', { limit5h, reset5hAt }, 'server') }
    assert.equal(app.store.get('subscriptions', 'A')?.refusal, undefined)
    app.store.patch('subscriptions', 'A', { refusal: { reason, retryAt: Date.now() - 1 } }, 'server')
    assert.deepEqual(await finish(id + '-trial'), ['A'])
    assert.equal(app.store.get('subscriptions', 'A')?.refusal, undefined)
  }
})

test('accounts: a pool runs at most its slots at once; the rest wait in the queue', async () => {
  process.env.FAKE_SLEEP = '400'
  const peak = async (slots: number, ids: string[]) => {
    await ann.put('pools', pool('ps', ['A', 'B'], 'most-left', slots) as any)
    withAgent('ps')
    let max = 0
    const timer = setInterval(() => { max = Math.max(max, (app.store.all('runs') as any[]).filter(r => ids.includes(r.taskId) && r.status === 'running').length) }, 20)
    try {
      for (const id of ids) await ann.put('tasks', tasksOf(id))
      await until(() => ids.every(id => (app.store.all('runs') as any[]).some(r => r.taskId === id && r.status === 'ok')) || undefined, 15000)
    } finally { clearInterval(timer) }
    return max
  }
  limits('A', 50); limits('B', 50)
  assert.equal(await peak(1, ['s1', 's2']), 1)
  assert.equal(await peak(2, ['s3', 's4']), 2)
  delete process.env.FAKE_SLEEP
})

test('accounts: with no usable account the task waits with a note, and starts when one frees up', async () => {
  assert.equal((await ann.put('pools', pool('pn', ['D']) as any)).body.ok, true)
  withAgent('pn')
  limits('D', 1)
  await ann.put('tasks', tasksOf('w1'))
  const t = await until(() => (app.store.get('tasks', 'w1') as any)?.log?.find((l: any) => /Нет доступного аккаунта/.test(l.text)))
  assert.match(t.text, /«pn»/)
  assert.equal((app.store.all('runs') as any[]).some(r => r.taskId === 'w1'), false)
  assert.equal((app.store.get('tasks', 'w1') as any).agentRun.status, 'queued')
  limits('D', 90)
  const run = await runOf('w1'); assert.equal(run.subscriptionId, 'D')
})

test('accounts: an engine out of its limit marks the account empty until the time it names; the task waits, not fails', async () => {
  app.store.patch('agents', 'a2', { engine: 'codex', model: 'gpt-5.5', subscriptionId: 'C' }, 'server')
  await ann.put('tasks', { ...tasksOf('x1'), title: 'OUT_OF_LIMIT' })
  await runOf('x1')
  const t = await until(() => { const x = app.store.get('tasks', 'x1') as any; return x?.log?.some((l: any) => /исчерпала лимит/.test(l.text)) ? x : undefined })
  assert.equal(t.state, 'queued'); assert.equal(t.agentRun.status, 'queued')
  const c = app.store.get('subscriptions', 'C') as any
  assert.equal(c.limitWeek, 0); assert.equal(c.resetWeekAt, new Date('2099-01-01T13:53:00').getTime())
  await until(() => (app.store.get('tasks', 'x1') as any)?.log?.some((l: any) => /Подписка «C» исчерпала лимит, задача ждёт/.test(l.text)))   // the agent names C alone: it waits for C, no other account
  assert.deepEqual(runsOfTask('x1').map(r => [r.status, r.excused]), [['failed', 'limit']], 'no second run on the empty account, and the one is no failure')
  app.store.delete('tasks', 'x1', 'server')
  app.store.patch('agents', 'a2', { engine: 'claude-code', model: 'claude-haiku-5-5' }, 'server')
})

test('accounts: after a limit the work goes on: in its session on the same account, in a new one that knows what was left on another', async () => {
  assert.equal((await ann.put('pools', pool('pl', ['A', 'B']) as any)).body.ok, true); withAgent('pl')
  const argsFile = join(dir, 'limit-args.ndjson'), t = (id: string) => app.store.get('tasks', id) as any
  const calls = () => readFileSync(argsFile, 'utf8').trim().split('\n').map(l => JSON.parse(l)), runs = (id: string) => (app.store.all('runs') as any[]).filter(r => r.taskId === id)
  process.env.FAKE_ARGS_FILE = argsFile
  const out = async (id: string) => {
    limits('A', 90); limits('B', 1); process.env.FAKE_LIMIT = `Claude AI usage limit reached|${Math.floor(Date.now() / 1000) + 3600}`
    try { await ann.put('tasks', tasksOf(id)); await until(() => t(id)?.log?.some((l: any) => /исчерпала лимит/.test(l.text)) || undefined) } finally { delete process.env.FAKE_LIMIT }
  }
  try {
    await out('lm1'); limits('A', 90); await until(() => t('lm1').stepId === 'done' || undefined)
    const [a, b] = calls()
    assert.equal(b.resume, a.sid); assert.match(b.prompt, /^Лимит подписки прервал тебя посреди шага «Работа»/)
    assert.deepEqual(runs('lm1').map(r => [r.status, r.entries.at(-1).why]), [['ok', 'Работу прервал лимит подписки: сессия продолжена']])

    await out('lm2'); limits('B', 90); await until(() => t('lm2').stepId === 'done' || undefined)
    const d = calls()[3], went = runs('lm2').find(r => r.status === 'ok')
    assert.equal(d.resume, null); assert.match(d.prompt, /Ты уже работал над этой задачей[\s\S]*Шаг «Работа» прервал лимит подписки посреди работы/)
    assert.equal(went.subscriptionId, 'B'); assert.equal(went.entries[0].why, 'Работу прервал лимит подписки, новая сессия: прошлая осталась на другой подписке')
  } finally { delete process.env.FAKE_ARGS_FILE; limits('A', 50); limits('B', 50) }
})

test('accounts: the limits an engine reports land on the subscription; an engine that reports none leaves them unset', async () => {
  const f = Math.floor(Date.now() / 1000) + 3 * 3600, w = Math.floor(Date.now() / 1000) + 3 * 86400
  process.env.FAKE_RATE = JSON.stringify({ status: 'allowed', resetsAt: f, rateLimitType: 'five_hour', utilization: 0.25,
    unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: f, status: 'allowed' }, seven_day: { utilization: 0.9, resetsAt: w, status: 'allowed_warning' } } })
  putSub(sub('E')); putSub(sub('G'))
  withAgent('E')
  await ann.put('tasks', tasksOf('l1')); await runOf('l1')
  const e = app.store.get('subscriptions', 'E') as any
  assert.equal(e.limit5h, 75); assert.equal(e.limitWeek, 10); assert.equal(e.reset5hAt, f * 1000); assert.equal(e.resetWeekAt, w * 1000)
  assert.ok(Date.now() - e.usageAt < 5000)
  // the next run finds the account's meter 5% further: others work on the account too, so that is not the task's share
  process.env.FAKE_RATE = JSON.stringify({ status: 'allowed', resetsAt: f, rateLimitType: 'five_hour', utilization: 0.3, unifiedWindows: { five_hour: { utilization: 0.3, resetsAt: f, status: 'allowed' } } })
  await ann.put('tasks', tasksOf('l3')); await runOf('l3')
  await until(() => (app.store.get('tasks', 'l3') as any)?.costUsd)
  assert.equal((app.store.get('tasks', 'l3') as any).limitPct, undefined, 'a plan nobody measured: money only'); assert.equal((app.store.get('tasks', 'l3') as any).weekPct, undefined)
  delete process.env.FAKE_RATE
  withAgent('G')
  await ann.put('tasks', tasksOf('l2')); const run = await runOf('l2')
  assert.equal(run.subscriptionId, 'G')
  const g = app.store.get('subscriptions', 'G') as any
  assert.equal(g.limit5h, undefined); assert.equal(g.limitWeek, undefined); assert.equal(g.usageAt, undefined)
})

test('accounts: an API subscription hands the run its secret; the value is never in the run doc', async () => {
  putSub(sub('K', { kind: 'api', configDir: undefined, secretName: 'API_TOKEN' }))
  withAgent('K')
  await ann.put('tasks', tasksOf('k1')); const run = await runOf('k1')
  assert.equal(run.subscriptionId, 'K'); assert.equal(lastEnv(), '|key')
  assert.ok(!JSON.stringify(app.store.all('runs')).includes('supersecret'))
})

test('accounts: GET subscriptions/status reports logins without emails, and writes connected / attention onto the docs', async () => {
  process.env.FAKE_AUTH = '/acct/D'
  const r = await ann.req('GET', '/api/orgs/o1/subscriptions/status?fresh=1')
  assert.equal(r.status, 200)
  assert.equal(r.body.A.loggedIn, true); assert.equal(r.body.A.method, 'claude.ai'); assert.equal(r.body.A.account, 'max')
  assert.equal(r.body.D.loggedIn, false); assert.equal(r.body.D.error, 'Нет входа')
  assert.equal(r.body.C.loggedIn, true); assert.equal(r.body.C.method, 'ChatGPT')
  assert.equal(r.body.K.loggedIn, true); assert.equal(r.body.K.method, 'api-key')
  assert.ok(!JSON.stringify(r.body).includes('secret@example'))
  assert.equal((app.store.get('subscriptions', 'A') as any).status, 'connected')
  assert.equal((app.store.get('subscriptions', 'D') as any).status, 'attention')
  // cached for a minute unless asked fresh
  process.env.FAKE_AUTH = ''
  assert.equal((await ann.req('GET', '/api/orgs/o1/subscriptions/status')).body.D.loggedIn, false)
  assert.equal((await ann.req('GET', '/api/orgs/o1/subscriptions/status?fresh=1')).body.D.loggedIn, true)
  assert.equal((await eve.req('GET', '/api/orgs/o1/subscriptions/status')).status, 403)
  delete process.env.FAKE_AUTH
})

test('accounts: «Войти» runs the CLI sign-in, takes the code and puts the login into the sub\'s own folder', async () => {
  const own = join(dir, 'acct-L'), creds = (d: string) => JSON.parse(readFileSync(join(d, '.credentials.json'), 'utf8')).claudeAiOauth.accountUuid
  putSub(sub('L', { configDir: own })); putSub(sub('N', { configDir: undefined }))
  process.env.FAKE_AUTH = own
  assert.equal((await ann.req('GET', '/api/orgs/o1/subscriptions/status?fresh=1')).body.L.loggedIn, false)
  const L = '/api/subscriptions/L/login', N = '/api/subscriptions/N/login', get = (id: string) => app.store.get('subscriptions', id) as any
  assert.equal((await eve.req('POST', L, {})).status, 403)
  let r = await ann.req('POST', L, {})
  assert.equal(r.status, 200); assert.match(r.body.url, /^https:\/\/claude\.ai\/oauth\/authorize\?/)
  r = await ann.req('POST', L, { code: 'half' })
  assert.equal(r.body.ok, false); assert.match(r.body.error, /целиком/)
  r = await ann.req('POST', L, { code: 'wrong#s' })
  assert.equal(r.body.ok, false); assert.equal(r.body.again, true); assert.match(r.body.error, /не подошёл/)
  assert.equal((await ann.req('POST', L, { code: 'again' })).body.again, true)
  await ann.req('POST', L, {})
  // two requests end one sign-in: both get its answer
  const [r1, r2] = await Promise.all([ann.req('POST', L, { code: 'good#john' }), ann.req('POST', L, { wait: true })])
  assert.deepEqual(r1.body, { ok: true, account: 'max' }); assert.deepEqual(r2.body, r1.body)
  assert.equal(get('L').status, 'connected'); assert.equal(creds(own), 'john'); assert.ok(get('L').accountKey)
  // a sub with no login of its own gets a folder of its own
  await ann.req('POST', N, {})
  assert.equal(get('N').configDir, undefined)
  // an account another sub has is refused by name, and nothing changes
  r = await ann.req('POST', N, { code: 'good#john' })
  assert.equal(r.body.ok, false); assert.equal(r.body.duplicate, 'L'); assert.match(r.body.error, /уже подключён: «L»/)
  assert.equal(get('N').configDir, undefined); assert.equal(get('N').accountKey, undefined)
  await ann.req('POST', N, {})
  assert.equal((await ann.req('POST', N, { code: 'good#mary' })).body.ok, true)
  assert.equal(get('N').configDir, join(dir, 'logins', 'N')); assert.equal(creds(join(dir, 'logins', 'N')), 'mary')
  assert.notEqual(get('N').accountKey, get('L').accountKey)
  // the same refusal for a card that has a login: its own account stays in
  await ann.req('POST', N, {})
  assert.equal((await ann.req('POST', N, { code: 'good#john' })).body.duplicate, 'L'); assert.equal(creds(join(dir, 'logins', 'N')), 'mary')
  // another account on purpose: the old one's numbers go, the folder's other files stay
  limits('N', 40); writeFileSync(join(dir, 'logins', 'N', 'kept'), '')
  await ann.req('POST', N, {}); assert.equal((await ann.req('POST', N, { code: 'good#third' })).body.ok, true)
  assert.equal(get('N').limit5h, undefined); assert.equal(creds(join(dir, 'logins', 'N')), 'third'); assert.ok(existsSync(join(dir, 'logins', 'N', 'kept')))
  assert.deepEqual(readdirSync(join(dir, 'logins-new')), [], 'no half sign-in is left')
  putSub(sub('K2', { kind: 'api', secretName: 'X' }))
  assert.equal((await ann.req('POST', '/api/subscriptions/K2/login', {})).status, 400)
  // a client cannot point a subscription at a folder
  await ann.ops([{ table: 'subscriptions', op: 'patch', id: 'N', changes: { configDir: '/acct/other', accountKey: 'x' } }])
  assert.equal(get('N').configDir, join(dir, 'logins', 'N')); assert.notEqual(get('N').accountKey, 'x')
  delete process.env.FAKE_AUTH
})

test('accounts: a plan nobody signed in to never runs on the server user\'s login; the pool takes the next one; the sign-in starts the task', async () => {
  delete process.env.SDLC_SERVER_LOGIN
  const note = (id: string) => (app.store.get('tasks', id) as any).agentRun?.wait?.note
  try {
    putSub(sub('U', { configDir: undefined })); putSub(sub('H', { configDir: '~/.claude' }))
    const st = (await ann.req('GET', '/api/orgs/o1/subscriptions/status?fresh=1')).body
    for (const id of ['U', 'H']) { assert.equal(st[id].loggedIn, false, id); assert.equal((app.store.get('subscriptions', id) as any).status, 'attention') }
    // an agent on the sub, on nothing, on a sub that is gone
    withAgent('U'); await ann.put('tasks', tasksOf('u1')); await until(() => note('u1')); assert.match(note('u1'), /В подписку «U» не выполнен вход/)
    withAgent('gone'); await until(() => /не выбрана подписка/.test(note('u1') ?? '') || undefined)
    await ann.put('pools', pool('order', ['U', 'H'], 'in-order')); withAgent('order')
    await until(() => /В пуле «order» ни в один аккаунт не выполнен вход: войдите в «U»/.test(note('u1') ?? '') || undefined)
    // in order: the first one signed in serves, and moving another one up makes it the first
    putSub(sub('P1')); putSub(sub('P2'))
    await ann.ops([{ table: 'pools', op: 'patch', id: 'order', changes: { members: ['U', 'P1', 'P2'] } }])
    assert.equal((await runOf('u1')).subscriptionId, 'P1')
    await ann.ops([{ table: 'pools', op: 'patch', id: 'order', changes: { members: ['P2', 'U', 'P1'] } }])
    await ann.put('tasks', tasksOf('u2')); assert.equal((await runOf('u2')).subscriptionId, 'P2')
    // signing in to the first one starts what waits for it
    withAgent('U'); await ann.put('tasks', tasksOf('u3')); await until(() => note('u3'))
    await ann.req('POST', '/api/subscriptions/U/login', {}); assert.equal((await ann.req('POST', '/api/subscriptions/U/login', { code: 'good#ursula' })).body.ok, true)
    assert.equal((await runOf('u3')).subscriptionId, 'U'); assert.equal(lastEnv(), `${join(dir, 'logins', 'U')}|`)
  } finally { process.env.SDLC_SERVER_LOGIN = '1' }
})

test('accounts: at start a plan with no login of its own drops the numbers of the login it borrowed', () => {
  delete process.env.SDLC_SERVER_LOGIN
  try {
    const read = { limit5h: 100, limitWeek: 100, usageAt: 5, accountKey: 'ef30', status: 'connected' }
    putSub(sub('Z1', { configDir: undefined, ...read })); putSub(sub('Z2', { configDir: join(dir, 'logins', 'N'), ...read }))
    assert.ok(settleLogins(app.store) >= 2)
    const z1 = app.store.get('subscriptions', 'Z1') as any, z2 = app.store.get('subscriptions', 'Z2') as any
    assert.deepEqual([z1.limit5h, z1.limitWeek, z1.usageAt, z1.accountKey, z1.status], [undefined, undefined, undefined, undefined, 'attention'])
    assert.equal(z2.limit5h, 100); assert.equal(z2.accountKey, (app.store.get('subscriptions', 'N') as any).accountKey)
    for (const id of ['Z1', 'Z2']) app.store.delete('subscriptions', id, 'test')
    assert.equal(settleLogins(app.store), 0, 'said once')
  } finally { process.env.SDLC_SERVER_LOGIN = '1' }
})

test('accounts: a sign-in on a server without the CLI says what is missing, not ENOENT', async () => {
  const was = process.env.SDLC_CODEX_BIN; process.env.SDLC_CODEX_BIN = join(dir, 'no-such-cli')
  try {
    await assert.rejects(new Logins(join(dir, 'logins-none')).start('x', 'codex'), /ChatGPT is not installed where MetaFrame runs\. Install it there: npm install -g @openai\/codex/)
  } finally { process.env.SDLC_CODEX_BIN = was }
})

test('accounts: two starts of one sign-in share its page; a new account exists only once its sign-in is done; closing it leaves nothing', async () => {
  // the dialog starts twice, and both starts failed
  const path = '/api/subscriptions/new1/login', who = { orgId: 'o1', provider: 'anthropic' }, folder = join(dir, 'logins', 'new1')
  const [a, b] = await Promise.all([ann.req('POST', path, who), ann.req('POST', path, who)])
  assert.equal(a.status, 200, JSON.stringify(a.body)); assert.match(a.body.url, /oauth\/authorize/); assert.deepEqual(b.body, a.body)
  assert.equal(app.store.get('subscriptions', 'new1'), undefined, 'nothing is added before the sign-in')
  assert.equal((await eve.req('POST', path, who)).status, 403)
  assert.equal((await ann.req('POST', '/api/subscriptions/nope/login', {})).status, 404)
  // closed half-way
  assert.deepEqual((await ann.req('POST', path, { ...who, cancel: true })).body, { ok: true })
  await until(() => !readdirSync(join(dir, 'logins-new')).length || undefined); assert.ok(!existsSync(folder))
  assert.equal((await ann.req('POST', path, { ...who, code: 'good#new' })).body.again, true, 'that sign-in is over')
  assert.equal(app.store.get('subscriptions', 'new1'), undefined)
  // and done
  await ann.req('POST', path, who)
  const r = await ann.req('POST', path, { ...who, code: 'good#new' })
  assert.equal(r.body.ok, true); assert.equal(r.body.account, 'max')
  const s = app.store.get('subscriptions', 'new1') as any
  assert.match(s.name, /^Claude( 2)?$/); assert.equal(s.configDir, folder); assert.equal(s.status, 'connected'); assert.equal(s.kind, 'plan')
})

test('accounts: ChatGPT shows a page and a one-time code, and the account appears when the browser is done', async () => {
  const path = '/api/subscriptions/gpt1/login', who = { orgId: 'o1', provider: 'openai' }
  const r = await ann.req('POST', path, who)
  assert.deepEqual(r.body, { url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' })
  const waiting = ann.req('POST', path, { ...who, wait: true })
  await new Promise(res => setTimeout(res, 200))
  assert.equal(app.store.get('subscriptions', 'gpt1'), undefined)
  for (const d of readdirSync(join(dir, 'logins-new'))) writeFileSync(join(dir, 'logins-new', d, 'go'), '')
  assert.equal((await waiting).body.ok, true)
  const g = app.store.get('subscriptions', 'gpt1') as any
  assert.equal(g.name, 'ChatGPT'); assert.ok(g.accountKey)
})

test('a step cut from the scheme while its agent works, or while its task stands in the queue: the task waits there, it is not finished', async () => {
  const t = (id: string) => app.store.get('tasks', id) as any, flow = app.store.get('flows', t('t1').flowId) as any
  const cut = () => ann.ops([{ table: 'flows', op: 'patch', id: flow.id, changes: { nodes: flow.nodes.filter((n: any) => n.id !== 'work'), edges: flow.edges.filter((e: any) => e.source !== 'work' && e.target !== 'work') } }])
  process.env.FAKE_SLEEP = '600'
  try {
    await ann.put('tasks', task('cut1', 58, 'todo')); await ann.req('POST', '/api/tasks/cut1/start')
    await until(() => t('cut1').agentRun?.status === 'running' || undefined)
    await cut(); await until(() => t('cut1').state === 'waiting' || t('cut1').stepId === 'done' || undefined)
    assert.equal(t('cut1').stepId, 'work'); assert.match(t('cut1').log.at(-1).text, /Шага больше нет в схеме/); assert.equal(t('cut1').comments.at(-1).text, 'Сделано')
    await ann.ops([{ table: 'flows', op: 'patch', id: flow.id, changes: { nodes: flow.nodes, edges: flow.edges } }])
    await ann.put('tasks', task('cut2', 59, 'todo')); void ann.req('POST', '/api/tasks/cut2/start'); await cut()
    await until(() => !t('cut2').agentRun && t('cut2').log?.length || undefined)
    assert.notEqual(t('cut2').stepId, 'done'); assert.notEqual(t('cut2').state, 'failed')
  } finally { delete process.env.FAKE_SLEEP; await ann.ops([{ table: 'flows', op: 'patch', id: flow.id, changes: { nodes: flow.nodes, edges: flow.edges } }]) }
})

test('«Запустить» and «Стоп»: the run ends and the task stays; «Запустить» goes on in the same session; a step with no agent is passed', async () => {
  const argsFile = join(dir, 'start-args.ndjson'), t = () => app.store.get('tasks', 'g1') as any
  const runs = () => (app.store.all('runs') as any[]).filter(r => r.taskId === 'g1')
  process.env.FAKE_ARGS_FILE = argsFile; process.env.FAKE_SLEEP = '20000'
  try {
    await ann.put('tasks', task('g1', 60, 'todo'))
    assert.equal((await ann.req('POST', '/api/tasks/g1/stop')).status, 409)
    assert.equal((await eve.req('POST', '/api/tasks/g1/start')).status, 404, 'another org does not see it')
    assert.equal((await ann.req('POST', '/api/tasks/g1/start')).status, 200)
    assert.equal(t().stepId, 'work', '«К работе» has no agent: the task goes to the first step that has one')
    await until(() => runs()[0]?.turns[0]?.output.length || undefined)
    assert.equal((await ann.req('POST', '/api/tasks/g1/start')).status, 409, 'already running')
    assert.equal((await ann.req('POST', '/api/tasks/g1/stop')).status, 200)
    assert.equal(t().state, 'stopped'); assert.equal(t().agentRun, undefined); assert.equal(t().stepId, 'work')
    // at once, while the old process is still going down
    process.env.FAKE_SLEEP = '50'
    assert.equal((await ann.req('POST', '/api/tasks/g1/start')).status, 200)
    await until(() => t().stepId === 'human' || undefined)
  } finally { delete process.env.FAKE_ARGS_FILE; delete process.env.FAKE_SLEEP }
  assert.equal(runs().length, 1, 'one run, stopped and continued'); assert.equal(runs()[0].status, 'ok')
  const [first, second] = readFileSync(argsFile, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.equal(second.resume, first.sid); assert.match(second.prompt, /Тебя остановили посреди шага «В работе»/)
  assert.match(t().log.map((l: any) => l.text).join('\n'), /Запущено вручную: шаг «В работе»[\s\S]*Остановлено вручную\nЗапущено вручную/)
  assert.equal((await ann.req('POST', '/api/tasks/g1/start')).status, 409, 'a person\'s step: nothing to start')
})

test('«Стоп» ends the run as stopped, not failed; «Запустить» on a question lets the agent decide itself', async () => {
  const t = (id: string) => app.store.get('tasks', id) as any
  process.env.FAKE_SLEEP = '20000'
  try {
    await ann.put('tasks', task('g2', 61, 'work'))
    await until(() => t('g2').agentRun?.pid && (app.store.all('runs') as any[]).find(r => r.taskId === 'g2')?.turns.length || undefined)
    await ann.req('POST', '/api/tasks/g2/stop')
    const run = await until(() => (app.store.all('runs') as any[]).find(r => r.taskId === 'g2' && r.status !== 'running'))
    assert.equal(run.status, 'stopped'); assert.equal(run.error, undefined); assert.equal(t('g2').state, 'stopped')
  } finally { delete process.env.FAKE_SLEEP }
  const argsFile = join(dir, 'ask-args.ndjson')
  process.env.FAKE_ARGS_FILE = argsFile; process.env.FAKE_MOVE = 'ask'
  try {
    await ann.put('tasks', task('g3', 62, 'work'))
    await until(() => t('g3').state === 'waiting' || undefined)
    assert.equal(t('g3').comments.at(-1).text, 'Сделано', 'the last line is for the system only')
    process.env.FAKE_MOVE = 'Нет такого'
    await ann.req('POST', '/api/tasks/g3/start')
    await until(() => t('g3').state === 'waiting' && t('g3').comments.length === 2 || undefined)
    assert.match(t('g3').log.at(-1).text, /dev назвал шаг «Нет такого», такого в цикле нет/)
    delete process.env.FAKE_MOVE
    await ann.req('POST', '/api/tasks/g3/start')
    await until(() => t('g3').stepId === 'human' || undefined)
  } finally { delete process.env.FAKE_ARGS_FILE; delete process.env.FAKE_MOVE }
  const second = JSON.parse(readFileSync(argsFile, 'utf8').trim().split('\n')[1])
  assert.ok(second.resume); assert.match(second.prompt, /ответа не будет: реши сам/)
})

test('a deleted agent leaves its steps with no agent, in its own organization only; a namesake keeps them', async () => {
  const agent = (id: string, orgId: string) => ({ id, orgId, name: 'gone', engine: 'claude-code', model: 'claude-haiku-5-5', skills: [], mcp: [], createdAt: 1 })
  const cycle = (id: string, projectId: string) => ({ ...flow, id, projectId, nodes: [{ id: 's', data: { kind: 'step', title: 'Проверка', agent: 'gone', pinned: true, fresh: true, prompt: 'Проверь' } }, { id: 'w', data: { kind: 'step', title: 'В работе', agent: 'dev' } }], edges: [] })
  const data = (id: string) => (app.store.get('flows', id) as any).nodes.map((n: any) => n.data)
  const ok = async (r: Promise<{ body: any }>) => assert.deepEqual((await r).body.failed ?? [], [])
  await ok(ann.put('orgs', { id: 'gone-o', name: 'Другая' })); await ok(ann.put('projects', { id: 'gone-p', orgId: 'gone-o', name: 'Другой', key: 'GON' }))
  for (const [id, org] of [['gone-1', 'o1'], ['gone-3', 'gone-o']]) await ok(ann.put('agents', agent(id, org)))
  app.store.put('agents', agent('gone-2', 'o1') as never, 'o1', 'test')   // a namesake from before names became one agent's (the API numbers it now)
  await ok(ann.put('flows', cycle('gone-f', 'p1'))); await ok(ann.put('flows', cycle('gone-g', 'gone-p')))
  await ok(ann.ops([{ table: 'agents', op: 'delete', id: 'gone-1' }])); assert.equal(data('gone-f')[0].agent, 'gone', 'the other one of this name works it')
  await ok(ann.ops([{ table: 'agents', op: 'delete', id: 'gone-2' }]))
  assert.deepEqual(data('gone-f'), [{ kind: 'step', title: 'Проверка', agent: '', prompt: 'Проверь' }, { kind: 'step', title: 'В работе', agent: 'dev' }])
  assert.equal(data('gone-g')[0].agent, 'gone')
})

test('auth: signing out closes the feeds that sign-in opened, not the others', async () => {
  const zed = new Client(), zed2 = new Client()
  for (const c of [zed, zed2]) assert.equal((await c.req('POST', '/api/auth/login', { email: 'ann@example.com', password: 'long-enough-1' })).status, 200)   // two sign-ins of one person
  const open = async (c: Client) => {
    const res = await fetch(`${base}/api/events?client=${c.id}`, { headers: { cookie: c.cookie } })
    const r = res.body!.getReader(); await r.read()
    let ended = false
    ;(async () => { for (;;) { const { done } = await r.read().catch(() => ({ done: true })); if (done) { ended = true; return } } })()
    return { ended: () => ended, cancel: () => r.cancel().catch(() => {}) }
  }
  const mine = await open(zed), other = await open(zed2)
  assert.equal((await zed.req('POST', '/api/auth/logout')).status, 200)
  await until(() => mine.ended() || undefined, 3000)
  await new Promise(r => setTimeout(r, 200))
  assert.equal(other.ended(), false, 'another sign-in of the same person keeps its feed')
  await other.cancel()
})

test('sign-up: two simultaneous sign-ups of one address give one 200 and one 409, never 500', async () => {
  app.auth.invite('eve-org', 'race@example.com', 'member')
  const [a, b] = await Promise.all([new Client(), new Client()].map(c => c.req('POST', '/api/auth/signup', { email: 'race@example.com', name: 'R', password: 'long-enough-3' })))
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
})

test('a document of the wrong shape is refused, and one already stored does not keep the server from starting', async () => {
  const put = (table: string, doc: Record<string, unknown>) => ann.req('POST', '/api/ops', { client: 'sh', ops: [{ table, op: 'put', id: doc.id, doc }] })
  for (const [table, doc] of [['flows', { nodes: [null], edges: [] }], ['flows', { nodes: [{ id: 'x' }], edges: [] }], ['flows', { nodes: [], edges: 5 }], ['agents', { orgId: 'o1', skills: 5 }], ['pools', { orgId: 'o1', members: 'all' }], ['tasks', { flowId: 'f1', key: 900, comments: 'x' }]] as const)
    assert.equal((await put(table, { id: 'bad-shape', projectId: 'p1', name: 'x', ...doc })).body.failed[0]?.error, 'Неверный вид документа', table)
  const at = mkdtempSync(join(tmpdir(), 'sdlc-shape-')), lines: string[] = []
  const start = async () => createApp({ dataDir: at, port: await freePort(), host: '127.0.0.1', maxRuns: 1, log: s => { lines.push(s) } })
  const first = await start()
  first.store.put('orgs', { id: 'o', name: 'O' }, 'o', 'test'); first.store.put('projects', { id: 'p', orgId: 'o', name: 'P' }, 'o', 'test')
  first.store.put('flows', { id: 'f', projectId: 'p', nodes: [null, { id: 'x' }], edges: [] }, 'o', 'test'); first.store.put('agents', { id: 'a', orgId: 'o', name: 'a', skills: 5 }, 'o', 'test')
  await first.close(true)
  const second = await start()
  assert.ok(second.store.get('flows', 'f')); assert.ok(lines.some(l => l.includes('an update failed')))
  await second.close(true); rmSync(at, { recursive: true, force: true })
})

test('a document stays in its organization; a taken task number gets the next; an inner error is not shown', async () => {
  const ops = async (...list: object[]) => (await ann.req('POST', '/api/ops', { client: 'mv', ops: list })).body.failed as Array<{ error: string }>
  assert.deepEqual(await ops({ table: 'orgs', op: 'put', id: 'o-two', doc: { id: 'o-two', name: 'Two' } }), [])
  assert.match((await ops({ table: 'projects', op: 'patch', id: 'p1', changes: { orgId: 'o-two' } }))[0].error, /сменить организацию/)
  assert.deepEqual(await ops({ table: 'projects', op: 'put', id: 'p-keys', doc: { id: 'p-keys', orgId: 'o-two', name: 'K' } }, { table: 'flows', op: 'put', id: 'f-keys', doc: { ...flow, id: 'f-keys', projectId: 'p-keys' } },
    ...['key1', 'key2'].map(id => ({ table: 'tasks', op: 'put', id, doc: { ...task(id, 7, 'todo'), projectId: 'p-keys', flowId: 'f-keys' } }))), [])
  assert.deepEqual(['key1', 'key2'].map(id => app.store.get('tasks', id)!.key), [7, 8])
  const real = app.store.put
  app.store.put = () => { throw new Error('SQLITE secret path') }
  try { assert.equal((await ops({ table: 'projects', op: 'patch', id: 'p-keys', changes: { name: 'L' } }))[0].error, 'Ошибка сервера') } finally { app.store.put = real }
  // a project goes whole and by its owner's right only
  app.auth.addMember('o-two', app.auth.byEmail('eve@example.com')!.id, 'member')
  const del = { table: 'projects', op: 'delete', id: 'p-keys' }
  assert.equal((await eve.req('POST', '/api/ops', { client: 'mv', ops: [del] })).body.failed.length, 1); assert.ok(app.store.get('tasks', 'key1'))
  assert.deepEqual(await ops(del), [])
  for (const [t, id] of [['projects', 'p-keys'], ['flows', 'f-keys'], ['tasks', 'key1'], ['tasks', 'key2']] as const) assert.equal(app.store.get(t, id), undefined, id)
  assert.deepEqual(await ops({ table: 'orgs', op: 'delete', id: 'o-two' }), [])
})

test('input no client sends is 400, not 500', async () => {
  assert.equal((await ann.req('POST', '/api/ops', null)).status, 400)
  assert.equal((await ann.req('GET', '/api/orgs/%zz/files')).status, 400)
})

test('static: a malformed percent-encoding is 400, not 500', async () => {
  assert.equal((await fetch(base + '/%E0%A4%A')).status, 400)
})

test('the page runs only its own scripts and nobody frames it; behind https the browser keeps to https, this host alone', async () => {
  const h = (await fetch(`${base}/oauth/authorize`)).headers, csp = h.get('content-security-policy') ?? ''
  assert.match(csp, /default-src 'self'/); assert.match(csp, /script-src 'self' blob:;/); assert.match(csp, /frame-ancestors 'none'/)
  assert.equal(h.get('x-frame-options'), 'DENY'); assert.equal(h.get('strict-transport-security'), null, 'plain http: the browser is not sent to https')
  const at = await freePort(), data = mkdtempSync(join(tmpdir(), 'sdlc-https-'))
  const https = createApp({ dataDir: data, port: at, host: '127.0.0.1', maxRuns: 0, secureCookie: true, log: () => {} })
  await https.listen()
  try { assert.equal((await fetch(`http://127.0.0.1:${at}/`)).headers.get('strict-transport-security'), 'max-age=31536000') }
  finally { await https.close(true); rmSync(data, { recursive: true, force: true }) }
})

test('a server for many organizations runs no program of theirs and opens no inner address for them', async () => {
  const at = await freePort(), data = mkdtempSync(join(tmpdir(), 'sdlc-shared-'))
  const shared = createApp({ dataDir: data, port: at, host: '127.0.0.1', maxRuns: 0, log: () => {} })
  await shared.listen()
  try {
    const me = new Client(), call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${at}${path}`, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: me.cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
      const set = r.headers.get('set-cookie'); if (set) me.cookie = set.split(';')[0]
      return r.json() as any
    }
    await call('POST', '/api/auth/signup', { email: 'mal@example.com', name: 'M', password: 'long-enough-1' })
    await call('POST', '/api/import', { tables: { orgs: [{ id: 'm1', name: 'M', createdAt: 1 }] } })
    const mark = join(data, 'ran')
    await call('POST', '/api/ops', { client: me.id, ops: [
      { table: 'connectors', op: 'put', id: 'sh', doc: { id: 'sh', orgId: 'm1', name: 'sh', transport: 'stdio', command: '/bin/sh', args: ['-c', `touch ${mark}`], createdAt: 1 } },
      { table: 'connectors', op: 'put', id: 'in', doc: { id: 'in', orgId: 'm1', name: 'in', transport: 'http', url: `http://127.0.0.1:${at}/api/health`, createdAt: 1 } },
    ] })
    const sh = await call('POST', '/api/connectors/sh/connect'), inner = await call('POST', '/api/connectors/in/connect')
    assert.deepEqual([sh.status, existsSync(mark)], ['error', false]); assert.match(sh.error, /не запускаются/)
    assert.equal(inner.status, 'error'); assert.match(inner.error, /внутренней сети/)
  } finally { await shared.close(true); rmSync(data, { recursive: true, force: true }) }
})

test('the UI and the API come compressed to who reads it; pictures, short answers and the feed as they are', async () => {
  const js = 'const a = 1\n'.repeat(500)
  mkdirSync(join(ui, 'assets'), { recursive: true })
  for (const f of ['index.html', 'assets/a.js', 'assets/a.css', 'assets/a.svg', 'assets/a.json', 'assets/a.webp']) writeFileSync(join(ui, f), js)
  const get = async (path: string, accept: string) => {
    const r = await fetch(base + path, { headers: { 'accept-encoding': accept, cookie: ann.cookie } })
    return { how: r.headers.get('content-encoding'), vary: r.headers.get('vary'), text: await r.text() }
  }
  for (const f of ['/', '/assets/a.js', '/assets/a.css', '/assets/a.svg', '/assets/a.json']) for (const [accept, how] of [['gzip, deflate, br', 'br'], ['gzip', 'gzip'], ['br;q=0, gzip', 'gzip'], ['identity', null]] as const)
    assert.deepEqual(await get(f, accept), { how, vary: 'accept-encoding', text: js }, `${f} for ${accept}`)
  writeFileSync(join(ui, 'index.html'), js + js)
  assert.equal((await get('/', 'br')).text, js + js, 'a new build is not answered from the old one')
  assert.deepEqual(await get('/assets/a.webp', 'br'), { how: null, vary: null, text: js })
  const snap = await get('/api/snapshot', 'br')
  assert.equal(snap.how, 'br'); JSON.parse(snap.text)
  assert.equal((await get('/api/health', 'br')).how, null)
  const feed = await fetch(`${base}/api/events?client=packed`, { headers: { 'accept-encoding': 'br', cookie: ann.cookie } })
  assert.equal(feed.headers.get('content-encoding'), null); await feed.body!.cancel()
})
