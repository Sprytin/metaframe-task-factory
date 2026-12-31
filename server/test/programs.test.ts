import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freePort } from './port.ts'

/** A new installation: people sign in to the programs themselves, in a terminal; the server only asks the programs. */
const root = fs.mkdtempSync(join(tmpdir(), 'sdlc-programs-')), home = join(root, 'home'), sign = join(root, 'sign')
const bin = (f: string) => fileURLToPath(new URL(`./${f}.mjs`, import.meta.url))
fs.mkdirSync(sign)
// a login lies where the programs keep it: whoever opens it is caught
for (const f of ['.claude/.credentials.json', '.claude.json', '.codex/auth.json', '.codex/models_cache.json', '.gemini/oauth_creds.json']) { const to = join(home, f); fs.mkdirSync(join(to, '..'), { recursive: true }); fs.writeFileSync(to, '{"claudeAiOauth":{"accessToken":"BAIT"},"tokens":{"access_token":"BAIT"}}') }
const touched: string[] = [], plain = fs as unknown as Record<string, any>
for (const [o, names] of [[plain, ['readFileSync', 'writeFileSync', 'copyFileSync', 'openSync', 'cpSync', 'renameSync', 'readFile', 'open', 'createReadStream']], [plain.promises, ['readFile', 'open', 'copyFile', 'writeFile']]] as Array<[Record<string, any>, string[]]>)
  for (const n of names) { const was = o[n]; o[n] = function (this: unknown, ...a: unknown[]) { touched.push(...a.slice(0, 2).filter(x => typeof x === 'string' && x.length < 4096) as string[]); return was.apply(this, a) } }
syncBuiltinESMExports()

const terminal = join(root, 'terminal.sh')
fs.writeFileSync(terminal, `#!/bin/sh\necho "$@" >> ${root}/opened\nexec sh "$1" < /dev/null\n`, { mode: 0o755 })
const env = process.env
for (const k of ['SDLC_SIGN_IN', 'SDLC_SERVER_LOGIN', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'SSH_CONNECTION']) delete env[k]
Object.assign(env, { HOME: home, FAKE_SIGN: sign, SDLC_USAGE: 'on', SDLC_MODELS: 'on', SDLC_CLAUDE_BIN: bin('fake-claude'), SDLC_CODEX_BIN: bin('fake-codex'), SDLC_AGY_BIN: bin('fake-google'), SDLC_TERMINAL: terminal, CLAUDE_CODE_OAUTH_TOKEN: 'a-login-of-somebody' })
const { createApp } = await import('../app.ts'), { Store } = await import('../store.ts'), { parseClaudeText } = await import('../usage.ts'), { chooseWay, pageLogin } = await import('../accounts.ts')
after(() => fs.rmSync(root, { recursive: true, force: true }))

test('which way: a new installation has no sign-in on the page, one with accounts made there keeps it for good, the variable decides over both', () => {
  const store = new Store(join(root, 'way')), way = () => { chooseWay(store); return pageLogin() }
  try {
    assert.equal(way(), false)
    store.put('subscriptions', { id: 'own', orgId: 'o', name: 'Claude', provider: 'anthropic', kind: 'plan' }, 'o', 'test'); assert.equal(way(), false)
    store.put('subscriptions', { id: 's', orgId: 'o', name: 'Claude 2', provider: 'anthropic', kind: 'plan', configDir: '/logins/s' }, 'o', 'test'); assert.equal(way(), true)
    store.delete('subscriptions', 's', 'test'); assert.equal(way(), true, 'the last account taken away does not switch it')
    env.SDLC_SIGN_IN = '0'; assert.equal(way(), false)
    env.SDLC_SIGN_IN = '1'; assert.equal(way(), true)
  } finally { delete env.SDLC_SIGN_IN; store.close() }
})

test('the limits as `claude -p /usage` prints them (2.1.355)', () => {
  const now = Date.parse('2026-12-30T10:00:00Z')
  const said = (session: string, week: string) => parseClaudeText(`You are currently using your subscription to power your Claude Code usage\n\nCurrent session: ${session}\nCurrent week (all models): ${week}\nCurrent week (Fable): 90% used · resets Dec 31, 1am (Asia/Jakarta)\n`, now)
  assert.deepEqual(said('0% used', '48% used · day 5 of 7 · resets Jan 2, 2027, 4pm (Asia/Jakarta)'), { limit5h: 100, limitWeek: 52, resetWeekAt: Date.parse('2027-01-02T09:00:00Z') })
  assert.deepEqual(said('7% used · resets 7:59pm (Asia/Jakarta)', '1% used · resets Jan 2, 4am (UTC)'), { limit5h: 93, reset5hAt: Date.parse('2026-12-30T12:59:00Z'), limitWeek: 99, resetWeekAt: Date.parse('2027-01-02T04:00:00Z') })
  assert.deepEqual(parseClaudeText('Your subscription is fine.', now), {}, 'what it does not say is not made up')
})

test('a stored login that Claude itself refuses is not a sign-in', async () => {
  const { machine } = await import('../runtime-lib.ts'), own = join(sign, 'claude-code')
  const login = async () => (await machine()).engines.find(e => e.engine === 'claude-code')?.login
  try {
    for (const [is, expected] of [['dead', false], ['empty', false], ['offline', true], ['in', true]] as const) { fs.writeFileSync(own, is); assert.equal(await login(), expected, is) }
  } finally { fs.rmSync(own, { force: true }) }
  assert.equal(await login(), false)
})

test('signed out, a terminal opened, signed in: the program becomes a subscription the agents work on, and no login file is opened', async () => {
  const port = await freePort(), app = createApp({ dataDir: join(root, 'app'), port, host: '127.0.0.1', maxRuns: 2, openSignup: true, log: () => {} })
  await app.listen()
  const base = `http://127.0.0.1:${port}`
  const person = () => {
    let cookie = ''
    return async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
      cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie
      return { status: r.status, body: await r.json().catch(() => ({})) as any }
    }
  }
  const put = (table: string, doc: any) => ({ client: 'c', ops: [{ table, op: 'put', id: doc.id, doc }] })
  const until = async <T>(what: string, fn: () => T | Promise<T>) => { for (let i = 0; i < 160; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)) } throw new Error(`timed out: ${what}`) }
  const subs = (o = 'o') => app.store.list('subscriptions', [o]) as any[], opened = () => fs.existsSync(join(root, 'opened')) ? fs.readFileSync(join(root, 'opened'), 'utf8').trim().split('\n').length : 0
  try {
    const host = person(), other = person()
    await host('/api/auth/signup', { email: 'host@example.com', name: 'H', password: 'long-enough-1' })
    assert.equal((await host('/api/me')).body.own, true); assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined)
    await host('/api/ops', put('orgs', { id: 'o', name: 'O', createdAt: 1 }))
    await host('/api/ops', put('agents', { id: 'dev', orgId: 'o', name: 'dev', engine: 'claude-code', model: 'claude-sonnet-5-5', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '', createdAt: 1 }))
    const look = async (p = host, o = 'o', h = {}) => (await p(`/api/orgs/${o}/programs`, {}, h)).body.programs as any[]

    const out = await look()
    assert.deepEqual(out.map(p => [p.engine, p.state, p.open]), [['claude-code', 'login', true], ['codex', 'login', true], ['antigravity', 'login', true]])
    assert.match(out[0].command, /fake-claude\.mjs auth login$/); assert.deepEqual(subs(), [])

    // no sign-in on the page, no accounts or pools made by hand
    assert.equal((await host('/api/subscriptions/x/login', { orgId: 'o', provider: 'anthropic' })).status, 400)
    for (const [t, d] of [['subscriptions', { id: 'x', orgId: 'o', name: 'X', provider: 'anthropic', kind: 'plan', models: [], createdAt: 1 }], ['pools', { id: 'x', orgId: 'o', name: 'X', members: [], strategy: 'most-left', slots: 1, createdAt: 1 }]] as const) await host('/api/ops', put(t, d))
    assert.deepEqual([subs(), app.store.list('pools', ['o'])], [[], []])

    // a window opens for the owner of the computer at the computer, and only for a program of the list
    const at = '/api/orgs/o/programs/claude-code'
    for (const h of [{ 'x-forwarded-for': '1.2.3.4' }, { via: '1.1 proxy' }, { origin: 'http://evil.example' }] as Array<Record<string, string>>) assert.equal((await host(at, {}, h)).status, 403, JSON.stringify(h))
    assert.deepEqual((await look(host, 'o', { 'x-forwarded-for': '1.2.3.4' })).map(p => p.open), [false, false, false], 'from elsewhere the command is shown')
    assert.equal((await host('/api/orgs/o/programs/sh', {})).status, 404)
    await other('/api/auth/signup', { email: 'other@example.com', name: 'G', password: 'long-enough-1' })
    await other('/api/ops', put('orgs', { id: 'g', name: 'G', createdAt: 1 }))
    assert.equal((await other('/api/orgs/g/programs/claude-code', {})).status, 403); assert.notEqual((await other(at, {})).status, 200)
    assert.deepEqual(await look(other, 'g'), [], 'another person here sees none of its owner\'s programs')
    assert.equal(opened(), 0)

    assert.equal((await host(at, { command: 'touch /tmp/x', engine: 'codex' })).status, 200)
    await until('signed in', async () => (await look())[0].state === 'ready')
    assert.equal(opened(), 1); assert.match(fs.readFileSync(join(root, 'app/here/sign-in-claude-code.command'), 'utf8'), /fake-claude\.mjs auth login \|\| \{/)
    const [s] = subs()
    assert.deepEqual([subs().length, s.name, s.kind, s.own, s.status, s.configDir], [1, 'Claude', 'plan', true, 'connected', undefined])
    assert.equal((app.store.get('agents', 'dev') as any).subscriptionId, s.id, 'the agents work on the first one')
    const read = await until('the limits', () => subs()[0].limitWeek !== undefined && subs()[0])
    assert.deepEqual([read.limit5h, read.limitWeek, read.accountKey], [88, 52, undefined])
    await look(); assert.equal(subs().length, 1, 'one of each')

    // signed out in the program: no numbers of the past, and back again as it was
    fs.rmSync(join(sign, 'claude-code')); await until('signed out', async () => (await look())[0].state === 'login')
    assert.deepEqual([subs()[0].status, subs()[0].limitWeek], ['attention', undefined])
    fs.writeFileSync(join(sign, 'claude-code'), 'in'); await until('in again', async () => (await look())[0].state === 'ready')
    assert.deepEqual(subs().map(x => [x.id, x.status]), [[s.id, 'connected']])

    // an agent's run and the refresh of everything there is
    const node = (id: string, data: any) => ({ id, type: 'stage', position: { x: 0, y: 0 }, data })
    await host('/api/ops', put('projects', { id: 'p', orgId: 'o', name: 'P', key: 'P', createdAt: 1 }))
    await host('/api/ops', put('flows', { id: 'f', projectId: 'p', name: 'F', color: '#000', updatedAt: 1, nodes: [node('in', { kind: 'trigger', title: 'In' }), node('work', { kind: 'step', title: 'Work', agent: 'dev' }), node('done', { kind: 'end', title: 'Done' })], edges: [{ id: '1', source: 'in', target: 'work' }, { id: '2', source: 'work', target: 'done' }] }))
    await host('/api/ops', put('tasks', { id: 't', projectId: 'p', flowId: 'f', key: 1, title: 'T', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 }))
    assert.equal((await until('the run', () => (app.store.list('runs', ['o']) as any[]).find(r => r.status === 'ok'))).subscriptionId, s.id)
    await host('/api/orgs/o/subscriptions/status?fresh=1')
  } finally { await app.close(true) }
  assert.ok(touched.length > 20 && homedir() === home)
  assert.deepEqual(touched.filter(f => f.startsWith(home) && !f.startsWith(join(home, '.local')) || /credentials\.json|auth\.json|\.claude\.json/.test(f)), [])
})
