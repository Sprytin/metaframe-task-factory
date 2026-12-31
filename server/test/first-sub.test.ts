import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { dropSeeded, giveFirst, refit } from '../first-sub.ts'
import { Store } from '../store.ts'
import { fitTo } from '../../src/models.ts'
import { freePort } from './port.ts'

process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url))
delete process.env.SDLC_SERVER_LOGIN   // as for people from outside: nobody works on the server user's own login
const root = mkdtempSync(join(tmpdir(), 'sdlc-first-sub-'))
after(() => rmSync(root, { recursive: true, force: true }))

const GPT = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna']
const here = () => true
const agent = (id: string, orgId: string, more = {}) => ({ id, orgId, name: id, engine: 'claude-code', model: 'claude-sonnet-5-5', createdAt: 1, ...more })
const sub = (id: string, orgId: string, more = {}) => ({ id, orgId, name: id, provider: 'anthropic', kind: 'plan', models: [], configDir: `/acct/${id}`, createdAt: 1, ...more })
function open(name: string) {
  const dir = join(root, name), store = new Store(dir)
  const put = (table: any, doc: any) => { store.put(table, doc, doc.orgId ?? doc.id, 'test') }
  const on = (id: string) => { const a = store.get('agents', id) as any; return [a.subscriptionId, a.engine, a.model] }
  const pools = (orgId: string) => (store.list('pools', [orgId]) as any[]).map(p => [p.name, p.members])
  return { dir, store, put, on, pools }
}

test('an agent on another provider gets the nearest model there', () => {
  const on = (provider: string, models: string[], engine: string, model: string) => fitTo(provider, models, { engine, model }).model
  assert.deepEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].map(m => on('openai', GPT, 'claude-code', m)), GPT)
  assert.deepEqual(GPT.map(m => on('anthropic', [], 'codex', m)), ['claude-opus-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
  assert.equal(on('anthropic', [], 'claude-code', 'claude-opus-5'), 'claude-opus-5', 'its own provider: as it is')
})

test('the first subscription goes to the agents and the pool, a second one and a choice already made stay a person\'s', () => {
  const { store, put, on, pools } = open('give')
  try {
    put('orgs', { id: 'o', name: 'O' }); put('agents', agent('dev', 'o', { model: 'claude-opus-5-5' })); put('agents', agent('ops', 'o', { model: 'claude-haiku-5-5' }))
    put('agents', agent('far', 'o')); put('agents', agent('agy', 'o', { engine: 'antigravity', model: 'agy-auto' }))
    const where = (a: any) => a.id !== 'far'
    put('subscriptions', sub('none', 'o', { configDir: undefined })); giveFirst(store, where, 'none'); assert.deepEqual(on('dev')[0], undefined, 'nobody signed in to it')
    put('subscriptions', sub('gpt', 'o', { provider: 'openai', models: GPT })); giveFirst(store, where, 'gpt')
    assert.deepEqual(on('dev'), ['gpt', 'codex', 'gpt-6.3-astra']); assert.deepEqual(on('ops'), ['gpt', 'codex', 'gpt-6-luna']); assert.deepEqual(pools('o'), [['Основной', ['gpt']]])
    assert.deepEqual(on('far'), [undefined, 'claude-code', 'claude-sonnet-5-5'], 'works under its own machine\'s sign-in'); assert.deepEqual(on('agy')[1], 'antigravity')
    put('subscriptions', sub('claude', 'o')); giveFirst(store, where, 'claude')
    assert.deepEqual(on('dev'), ['gpt', 'codex', 'gpt-6.3-astra']); assert.deepEqual(pools('o'), [['Основной', ['gpt']]])
    // an agent on the main pool that stood empty works on what came into it
    put('orgs', { id: 'p', name: 'P' }); put('pools', { id: 'main', orgId: 'p', name: 'Основной', members: [], strategy: 'most-left', slots: 4 }); put('agents', agent('a', 'p', { subscriptionId: 'main' }))
    put('subscriptions', sub('k', 'p', { provider: 'openai', kind: 'api', configDir: undefined, secretName: 'KEY', models: GPT })); giveFirst(store, where, 'k')
    assert.deepEqual(on('a'), ['main', 'codex', 'gpt-6.2-sol']); assert.deepEqual(pools('p'), [['Основной', ['k']]])
    // the demo stays a demo
    put('orgs', { id: 'd', name: 'D', demo: true }); put('agents', agent('x', 'd')); put('subscriptions', sub('real', 'd')); giveFirst(store, where, 'real'); assert.equal(on('x')[0], undefined)
  } finally { store.close() }
})

test('ChatGPT tells its models only after a run: the ready-made agents then leave the spare ones, a chosen model stays', () => {
  const { store, put, on } = open('refit')
  try {
    const s = sub('gpt', 'o', { provider: 'openai', models: GPT }), codex = { engine: 'codex', model: 'gpt-6-luna', subscriptionId: 'gpt' }
    put('orgs', { id: 'o', name: 'O' }); put('subscriptions', s)
    put('agents', agent('1', 'o', { ...codex, name: 'dev' })); put('agents', agent('2', 'o', { ...codex, name: 'ops' })); put('agents', agent('3', 'o', { ...codex, name: 'mine' })); put('agents', agent('4', 'o', { ...codex, name: 'pm', model: 'gpt-6.1-sol' }))
    refit(store, s as any)
    assert.deepEqual(['1', '2', '3', '4'].map(id => on(id)[2]), ['gpt-6.3-astra', 'gpt-6-luna', 'gpt-6-luna', 'gpt-6.1-sol'])
  } finally { store.close() }
})

test('the ready-made subscriptions nobody touched go once, the database is copied first; signed in, used, changed and demo ones stay', () => {
  const { dir, store, put, on, pools } = open('drop')
  const seeded = (id: string, orgId: string, more = {}) => sub(id, orgId, { name: 'Claude', configDir: undefined, status: 'attention', modelsFrom: 'fallback', modelsError: 'Нет входа', ...more })
  const copies = () => readdirSync(dir).filter(f => f.startsWith('sdlc-before-'))
  const left = () => (store.all('subscriptions') as any[]).map(s => s.id).sort()
  try {
    put('orgs', { id: 'o', name: 'O' }); put('subscriptions', seeded('c', 'o')); put('subscriptions', seeded('g', 'o', { name: 'ChatGPT', provider: 'openai' }))
    put('pools', { id: 'main', orgId: 'o', name: 'Основной', members: ['c', 'g'], strategy: 'most-left', slots: 4 }); put('agents', agent('dev', 'o', { subscriptionId: 'c' }))
    // one org has a subscription of its own beside them: what stood on the empty one works on it
    put('orgs', { id: 'q', name: 'Q' }); put('subscriptions', seeded('qc', 'q')); put('subscriptions', sub('mine', 'q', { provider: 'openai', models: GPT })); put('agents', agent('a', 'q', { subscriptionId: 'qc' })); put('agents', agent('b', 'q', { subscriptionId: 'mine', engine: 'codex', model: 'gpt-6.1-sol' }))
    put('orgs', { id: 'k', name: 'K', assistant: { subscriptionId: 'helper' } })
    for (const [id, more] of Object.entries({ signed: { configDir: '/acct/x' }, renamed: { name: 'Личная' }, noted: { note: 'до мая' }, sized: { slots: 2 }, shown: { demo: true }, ran: {}, helper: {}, key: { kind: 'api', secretName: 'K' } })) put('subscriptions', seeded(id, 'k', more))
    put('runs', { id: 'r', orgId: 'k', taskId: 't', subscriptionId: 'ran' })
    const keep = ['helper', 'key', 'mine', 'noted', 'ran', 'renamed', 'shown', 'signed', 'sized']

    process.env.SDLC_SERVER_LOGIN = '1'
    try { assert.equal(dropSeeded(store, here, dir).dropped, 0, 'a one-person install runs on them') } finally { delete process.env.SDLC_SERVER_LOGIN }
    const { dropped, copy } = dropSeeded(store, here, dir)
    assert.equal(dropped, 3); assert.deepEqual(left(), keep)
    assert.deepEqual(pools('o'), [['Основной', []]]); assert.deepEqual(on('dev'), [undefined, 'claude-code', 'claude-sonnet-5-5'])
    assert.deepEqual(on('a'), ['mine', 'codex', 'gpt-6.2-sol']); assert.deepEqual(on('b'), ['mine', 'codex', 'gpt-6.1-sol'])
    assert.equal(statSync(copy!).mode & 0o777, 0o600)
    const was = new DatabaseSync(copy!, { readOnly: true }); assert.equal(was.prepare(`SELECT count(*) n FROM docs WHERE tbl = 'subscriptions'`).get()!.n, keep.length + 3); was.close()
    put('subscriptions', seeded('later', 'o')); assert.deepEqual(dropSeeded(store, here, dir), { dropped: 0 }); assert.equal(copies().length, 1)
  } finally { store.close() }
  const clean = open('clean')
  try { assert.deepEqual(dropSeeded(clean.store, here, clean.dir), { dropped: 0, copy: undefined }); assert.ok(!readdirSync(clean.dir).some(f => f.startsWith('sdlc-before-'))) } finally { clean.store.close() }
})

test('from nothing: a started task says there is no subscription, and the first sign-in gives it one and starts it', async () => {
  const port = await freePort(), dir = join(root, 'app'), app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 2, log: () => {} })
  await app.listen()
  let cookie = ''
  const post = async (path: string, body: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: JSON.stringify(body) })
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie; const b = await r.json() as any; assert.equal(r.status, 200, JSON.stringify(b)); return b
  }
  const put = (table: string, doc: any) => post('/api/ops', { client: 'c', ops: [{ table, op: 'put', id: doc.id, doc }] })
  const until = async <T>(fn: () => T | undefined | false) => { for (let i = 0; i < 160; i++) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)) } throw new Error('timed out') }
  const get = (table: any, id: string) => app.store.get(table, id) as any
  try {
    await post('/api/auth/signup', { email: 'new@example.com', name: 'N', password: 'long-enough-1' })
    const node = (id: string, data: any) => ({ id, type: 'stage', position: { x: 0, y: 0 }, data })
    for (const o of ['o', 'k']) {
      await put('orgs', { id: o, name: o, createdAt: 1 }); await put('projects', { id: `p${o}`, orgId: o, name: 'P', key: `P${o}`, createdAt: 1 })
      await put('agents', agent(`dev${o}`, o, { name: 'dev', thinking: 'low', skills: [], mcp: [], tools: [], systemPrompt: '' }))
    }
    await put('flows', { id: 'f', projectId: 'po', name: 'F', color: '#000', updatedAt: 1, nodes: [node('in', { kind: 'trigger', title: 'Входящие' }), node('work', { kind: 'step', title: 'В работе', agent: 'dev' }), node('done', { kind: 'end', title: 'Завершено' })], edges: [{ id: '1', source: 'in', target: 'work' }, { id: '2', source: 'work', target: 'done' }] })
    await put('tasks', { id: 't', projectId: 'po', flowId: 'f', key: 1, title: 'T', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: 1, updatedAt: 1 })
    assert.equal((await until(() => get('tasks', 't').agentRun?.wait)).reason, 'none')
    const who = { orgId: 'o', provider: 'anthropic' }
    await post('/api/subscriptions/mine/login', who); assert.equal((await post('/api/subscriptions/mine/login', { ...who, code: 'good#me' })).ok, true)
    assert.equal(get('agents', 'devo').subscriptionId, 'mine'); assert.deepEqual((app.store.list('pools', ['o']) as any[]).map(p => p.members), [['mine']])
    assert.equal((await until(() => (app.store.list('runs', ['o']) as any[])[0])).subscriptionId, 'mine')
    // by a key, from a browser
    await put('subscriptions', { id: 'byKey', orgId: 'k', name: 'OpenAI API', provider: 'openai', kind: 'api', secretName: 'OPENAI_API_KEY', models: GPT, createdAt: 1 })
    assert.deepEqual([get('agents', 'devk').subscriptionId, get('agents', 'devk').engine, get('agents', 'devk').model], ['byKey', 'codex', 'gpt-6.2-sol'])
  } finally { await app.close(true) }
})
