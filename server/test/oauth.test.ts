import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'
import { mcpAnswer } from './mcp-answer.ts'

// a program signs in through the browser, asking what Claude Code and Codex really ask
type D = Record<string, any>
const dir = mkdtempSync(join(tmpdir(), 'sdlc-oauth-test-')), port = await freePort(), base = `http://127.0.0.1:${port}`, mcpUrl = `${base}/api/mcp`
const app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, openSignup: true, log: () => {} })
const back = 'http://localhost:50967/callback', verifier = 'v'.repeat(50), s256 = (v: string) => createHash('sha256').update(v).digest('base64url')

const people: Record<string, { cookie: string; id: string }> = {}
async function as(who: string | undefined, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', ...(who ? { cookie: people[who].cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: r.status, body: await r.json() as D, headers: r.headers }
}
const form = async (step: string, b: Record<string, string>) => { const r = await fetch(`${base}/api/oauth/${step}`, { method: 'POST', body: new URLSearchParams(b) }); return { status: r.status, body: await r.json() as D } }
async function rpc(token: string, method = 'tools/list', params: D = {}) {
  const r = await fetch(mcpUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return { status: r.status, body: await mcpAnswer(r), challenge: r.headers.get('www-authenticate') }
}
const register = async (name = 'Claude Code (sdlc)', redirect_uris: unknown = [back]) => (await as(undefined, 'POST', '/api/oauth/register', { client_name: name, redirect_uris, token_endpoint_auth_method: 'none' }))
const query = (client_id: string, more: D = {}) => ({ response_type: 'code', client_id, code_challenge: s256(verifier), code_challenge_method: 'S256', redirect_uri: back, state: 'st', scope: 'work all', resource: mcpUrl, ...more })
const answer = (who: string, client: string, more: D = {}, q: D = {}) => as(who, 'POST', '/api/oauth/answer', { request: query(client, q), yes: true, orgId: 'o1', scope: 'work', ...more })
async function code(who: string, client: string, more: D = {}, q: D = {}) { const r = await answer(who, client, more, q); assert.equal(r.status, 200, JSON.stringify(r.body)); return new URL(r.body.to).searchParams.get('code')! }
const trade = (client_id: string, c: string, more: Record<string, string> = {}) => form('token', { grant_type: 'authorization_code', code: c, code_verifier: verifier, redirect_uri: back, resource: mcpUrl, client_id, ...more })
const renew = (client_id: string, refresh_token: string) => form('token', { grant_type: 'refresh_token', refresh_token, resource: mcpUrl, client_id })
async function connected(who: string, more: D = {}, name?: string) { const id = (await register(name)).body.client_id as string, t = await trade(id, await code(who, id, more)); assert.equal(t.status, 200, JSON.stringify(t.body)); return { id, access: t.body.access_token as string, refresh: t.body.refresh_token as string, body: t.body } }
const listed = async (who: string) => (await as(who, 'GET', '/api/tokens?org=o1')).body as unknown as D[]
const sql = (q: string, ...a: Array<string | number>) => app.store.db.prepare(q).run(...a)

before(async () => {
  await app.listen()
  for (const [who, name] of [['ann', 'Аня'], ['bob', 'Боб']]) { const r = await as(undefined, 'POST', '/api/auth/signup', { email: `${who}@example.com`, name, password: 'long-enough-1' }); people[who] = { cookie: r.headers.get('set-cookie')!.split(';')[0], id: r.body.user.id } }
  assert.equal((await as('ann', 'POST', '/api/ops', { client: 't', ops: [{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Орг', createdAt: 1 } }, { table: 'projects', op: 'put', id: 'p1', doc: { id: 'p1', orgId: 'o1', name: 'Магазин', key: 'SH', createdAt: 1 } },
    { table: 'flows', op: 'put', id: 'f1', doc: { id: 'f1', projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0, nodes: [{ id: 'in', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'trigger', title: 'Входящие' } }, { id: 'end', type: 'stage', position: { x: 300, y: 0 }, data: { kind: 'end', title: 'Завершено' } }], edges: [{ id: 'e', source: 'in', target: 'end' }] } }] })).status, 200)
  app.auth.invite('o1', 'bob@example.com', 'member'); await as('bob', 'POST', '/api/invites/accept', { orgId: 'o1' })
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('the whole way: refused, reads where to sign in, registers, is allowed, works as the person, renews, is disconnected', async () => {
  const no = await rpc(''); assert.equal(no.status, 401)
  const where = /resource_metadata="([^"]+)", scope="work"/.exec(no.challenge!)![1], res = await (await fetch(where)).json() as D
  assert.deepEqual([res.resource, res.authorization_servers, res.scopes_supported], [mcpUrl, [base], ['work']])
  assert.equal((await fetch(mcpUrl)).status, 401, 'Codex asks with GET first')
  const meta = await (await fetch(`${res.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json() as D
  assert.deepEqual([meta.issuer, meta.code_challenge_methods_supported], [base, ['S256']])
  assert.equal((await fetch(`${base}/.well-known/openid-configuration`)).status, 404)
  const reg = await register(); assert.equal(reg.status, 201); const id = reg.body.client_id
  // the consent page: nothing without the person; who asks, and where the answer goes
  const path = `/api/oauth/request?${new URLSearchParams(query(id))}`
  assert.equal((await as(undefined, 'GET', path)).status, 401)
  assert.deepEqual((await as('ann', 'GET', path)).body, { client: 'Claude Code', host: 'localhost', local: true, user: { name: 'Аня', email: 'ann@example.com' }, orgs: [{ id: 'o1', name: 'Орг' }] })
  const to = new URL((await answer('ann', id)).body.to)
  assert.deepEqual([to.origin + to.pathname, to.searchParams.get('state'), to.searchParams.get('iss')], [back, 'st', base])
  assert.deepEqual(await listed('ann'), [], 'allowed, but not connected yet')
  const t = await trade(id, to.searchParams.get('code')!); assert.equal(t.status, 200)
  assert.deepEqual([t.body.token_type, t.body.expires_in, t.body.scope], ['Bearer', 3600, 'work'], 'what the person gave, not all that was asked')
  const made = await rpc(t.body.access_token, 'tools/call', { name: 'task_create', arguments: { title: 'Из терминала', project: 'SH' } }); assert.ok(!made.body.result.isError, JSON.stringify(made.body))
  const task = app.store.list('tasks' as never, ['o1']).find((x: D) => x.title === 'Из терминала') as D
  assert.deepEqual([task.log[0].by, task.log[0].via], [people.ann.id, 'Claude Code'])
  const [c] = await listed('ann'); assert.deepEqual([c.name, c.scope, c.client, !!c.usedAt], ['Claude Code', 'work', true, true])
  // an hour later
  sql(`UPDATE oauth_tokens SET expires_at = 1 WHERE kind = 'access'`)
  const late = await rpc(t.body.access_token); assert.equal(late.status, 401); assert.ok(late.challenge)
  const next = await renew(id, t.body.refresh_token); assert.equal(next.status, 200); assert.equal((await rpc(next.body.access_token)).status, 200)
  // nothing in the database opens the door
  const kept = JSON.stringify([app.store.db.prepare(`SELECT * FROM oauth_tokens`).all(), app.store.db.prepare(`SELECT * FROM access_tokens`).all()])
  for (const s of [t.body.access_token, t.body.refresh_token, next.body.access_token, next.body.refresh_token]) assert.ok(!kept.includes(s.slice(7)))
  // «Отключить»: only its person or an owner
  assert.equal((await as('bob', 'DELETE', `/api/tokens/${c.id}`)).status, 404); assert.equal((await as('ann', 'DELETE', `/api/tokens/${c.id}`)).status, 200)
  assert.equal((await rpc(next.body.access_token)).status, 401); assert.equal((await renew(id, next.body.refresh_token)).body.error, 'invalid_grant')
})

test('a code works once, for a minute, and only for the program, address and secret it was given to', async () => {
  const id = (await register()).body.client_id, other = (await register('Codex')).body.client_id
  const c = await code('ann', id); assert.equal((await trade(id, c)).status, 200); assert.equal((await trade(id, c)).body.error, 'invalid_grant', 'twice')
  assert.equal((await trade(id, await code('ann', id), { code_verifier: 'w'.repeat(50) })).body.error, 'invalid_grant')
  assert.equal((await trade(other, await code('ann', id))).body.error, 'invalid_grant')
  assert.equal((await trade(id, await code('ann', id), { redirect_uri: 'http://localhost:1/callback' })).body.error, 'invalid_grant')
  assert.equal((await trade(id, await code('ann', id), { resource: 'https://evil.example/mcp' })).body.error, 'invalid_target')
  assert.equal((await trade('nobody', 'x')).body.error, 'invalid_client')
  const old = await code('ann', id), now = Date.now
  try { Date.now = () => now() + 61_000; assert.equal((await trade(id, old)).body.error, 'invalid_grant', 'late') } finally { Date.now = now }
})

test('the answer goes only to a registered address, or to another port of this computer', async () => {
  for (const bad of [['http://evil.example/cb'], ['javascript:alert(1)'], ['cursor://x/cb'], ['https://a.example/cb#x'], ['http://localhost@evil.example/cb'], [], 'x']) assert.equal((await register('X', bad)).body.error, 'invalid_redirect_uri', String(bad))
  const id = (await register('X', [back, 'https://app.example/cb'])).body.client_id
  for (const ok of [back, 'http://localhost:1234/callback', 'https://app.example/cb']) assert.equal((await answer('ann', id, {}, { redirect_uri: ok })).status, 200, ok)
  for (const bad of ['https://app.example:444/cb', 'https://app.example/cb/../x', 'http://127.0.0.1:1234/callback', 'http://localhost:1234/other', 'https://evil.example/cb', '']) { const r = await answer('ann', id, {}, { redirect_uri: bad }); assert.equal(r.status, 400, bad); assert.equal(r.body.to, undefined) }
  for (const q of [{ client_id: 'nobody' }, { code_challenge_method: 'plain' }, { code_challenge: '' }, { resource: 'https://evil.example/mcp' }]) assert.equal((await answer('ann', id, {}, q)).status, 400, JSON.stringify(q))
  const refused = new URL((await answer('ann', id, { yes: false })).body.to).searchParams
  assert.deepEqual([refused.get('error'), refused.get('code'), refused.get('state'), refused.get('iss')], ['access_denied', null, 'st', base])
  // only our own page can say yes, and only for an organization of one's own
  assert.equal((await fetch(`${base}/api/oauth/answer`, { method: 'POST', headers: { cookie: people.ann.cookie }, body: '{}' })).status, 403)
  assert.equal((await answer('ann', id, { orgId: 'o2' })).status, 403); assert.equal((await answer('ann', id, { scope: 'root' })).status, 400)
})

test('a renewal used twice at once serves both; used again later it ends the connection', async () => {
  const x = await connected('ann'), a = await renew(x.id, x.refresh), b = await renew(x.id, x.refresh)
  assert.deepEqual([a.status, b.status], [200, 200]); assert.equal((await rpc(a.body.access_token)).status, 200)
  assert.equal((await renew((await register()).body.client_id, a.body.refresh_token)).body.error, 'invalid_grant', 'another program has no use of it')
  sql(`UPDATE oauth_tokens SET used_at = used_at - 61000 WHERE used_at IS NOT NULL`)
  assert.equal((await renew(x.id, x.refresh)).body.error, 'invalid_grant')
  assert.equal((await rpc(b.body.access_token)).status, 401); assert.equal((await renew(x.id, b.body.refresh_token)).body.error, 'invalid_grant')
})

test('signing in again replaces, a second program is numbered, logging out and leaving end it', async () => {
  const before = (await listed('bob')).length, x = await connected('bob', { scope: 'all' }), y = await connected('bob')
  assert.equal(x.body.scope, 'all'); assert.ok((await rpc(x.access)).body.result.tools.length > (await rpc(y.access)).body.result.tools.length)
  assert.deepEqual((await listed('bob')).map(c => c.name).sort(), ['Claude Code', 'Claude Code 2'])
  const again = await trade(x.id, await code('bob', x.id)); assert.equal((await rpc(x.access)).status, 401); assert.equal((await rpc(again.body.access_token)).status, 200)
  assert.equal((await listed('bob')).length, before + 2)
  await form('revoke', { token: y.refresh, client_id: x.id }); assert.equal((await rpc(y.access)).status, 200, 'not another program\'s')
  assert.equal((await form('revoke', { token: y.refresh, client_id: y.id })).status, 200); assert.equal((await rpc(y.access)).status, 401)
  const pending = await code('bob', y.id)
  assert.equal((await as('ann', 'DELETE', `/api/orgs/o1/members/${people.bob.id}`)).status, 200)
  assert.equal((await rpc(again.body.access_token)).status, 401); assert.equal((await renew(x.id, again.body.refresh_token)).body.error, 'invalid_grant'); assert.equal((await trade(y.id, pending)).body.error, 'invalid_grant', 'allowed, then left')
})

test('behind https, a request straight to the port is told http: a cloud container is connected so', async () => {
  const p = await freePort(), at = `http://127.0.0.1:${p}`, d = mkdtempSync(join(tmpdir(), 'sdlc-oauth-https-'))
  const secure = createApp({ dataDir: d, port: p, host: '127.0.0.1', maxRuns: 1, secureCookie: true, log: () => {} })
  await secure.listen()
  try {
    const where = async (headers: Record<string, string>) => (await (await fetch(`${at}/.well-known/oauth-protected-resource`, { headers })).json() as D).resource
    assert.equal(await where({}), `${at}/api/mcp`)
    assert.equal(await where({ 'x-forwarded-for': '100.64.0.1', 'x-forwarded-proto': 'https' }), `https://127.0.0.1:${p}/api/mcp`)
  } finally { await secure.close(true); rmSync(d, { recursive: true, force: true }) }
})
