import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'

const dir = mkdtempSync(join(tmpdir(), 'sdlc-members-test-'))
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, log: () => {} })

class Client {
  cookie = ''
  id = Math.random().toString(36).slice(2)
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: await res.json() as any }
  }
  signup(email: string) { return this.req('POST', '/api/auth/signup', { email, name: email.split('@')[0], password: 'long-enough-1' }) }
  /** A new person by invitation: the account first, then they accept. */
  async join(email: string, orgId: string) {
    assert.equal((await this.signup(email)).status, 200)
    assert.equal((await this.req('POST', '/api/invites/accept', { orgId })).status, 200)
  }
  ops(ops: unknown[]) { return this.req('POST', '/api/ops', { client: this.id, ops }) }
}
const ann = new Client(), bob = new Client()
const until = async <T>(fn: () => T | undefined, ms = 5000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 40)) }
}

before(async () => { await app.listen() })
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('members: an invitation can be revoked by an owner, and then the address cannot sign up', async () => {
  assert.equal((await ann.signup('ann@example.com')).status, 200)
  assert.equal((await ann.ops([{ table: 'orgs', op: 'put', id: 'o1', doc: { id: 'o1', name: 'Org', createdAt: 1 } }])).body.ok, true)
  assert.equal((await ann.req('POST', '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' })).body.invites.length, 1)
  assert.equal((await ann.req('DELETE', '/api/orgs/o1/invites/nobody%40example.com')).status, 404)
  const r = await ann.req('DELETE', '/api/orgs/o1/invites/bob%40example.com')
  assert.equal(r.status, 200); assert.deepEqual(r.body.invites, [])
  assert.equal((await bob.signup('bob@example.com')).status, 403)
})

test('members: only an owner changes roles, removes members or revokes invitations; the last owner stays', async () => {
  await ann.req('POST', '/api/orgs/o1/invites', { email: 'bob@example.com', role: 'member' })
  await bob.join('bob@example.com', 'o1')
  const bobId = (await bob.req('GET', '/api/me')).body.user.id, annId = (await ann.req('GET', '/api/me')).body.user.id
  assert.equal((await ann.req('GET', '/api/orgs/o1/members')).body.users.find((u: any) => u.id === bobId).role, 'member')
  for (const table of ['connectors', 'subscriptions', 'secrets', 'projects']) {
    const id = 'guard-' + table
    const put = { table, op: 'put', id, doc: { id, orgId: 'o1', name: id, createdAt: 1 } }
    if (table !== 'projects') assert.equal((await bob.ops([put])).body.failed.length, 1)
    assert.equal((await ann.ops([put])).body.ok, true)
    if (table !== 'projects') assert.equal((await bob.ops([{ table, op: 'patch', id, changes: { name: 'changed' } }])).body.failed.length, 1)
    assert.equal((await bob.ops([{ table, op: 'delete', id }])).body.failed.length, 1)
    assert.equal((await ann.ops([{ table, op: 'delete', id }])).body.ok, true)
  }
  // a plain member may not do any of it to others (leaving on their own is checked below)
  assert.equal((await bob.req('PATCH', `/api/orgs/o1/members/${bobId}`, { role: 'owner' })).status, 403)
  assert.equal((await bob.req('DELETE', `/api/orgs/o1/members/${annId}`)).status, 403)
  assert.equal((await bob.req('DELETE', '/api/orgs/o1/invites/x%40example.com')).status, 403)
  // the only owner cannot be demoted or removed
  assert.equal((await ann.req('PATCH', `/api/orgs/o1/members/${annId}`, { role: 'member' })).status, 400)
  assert.equal((await ann.req('DELETE', `/api/orgs/o1/members/${annId}`)).status, 400)
  assert.equal((await ann.req('PATCH', `/api/orgs/o1/members/${bobId}`, { role: 'admin' })).status, 400)
  // with two owners either may step down
  assert.equal((await ann.req('PATCH', `/api/orgs/o1/members/${bobId}`, { role: 'owner' })).status, 200)
  assert.equal((await bob.req('PATCH', `/api/orgs/o1/members/${annId}`, { role: 'member' })).status, 200)
  assert.equal((await bob.req('PATCH', `/api/orgs/o1/members/${bobId}`, { role: 'member' })).status, 400)   // bob is the last owner now
  assert.equal((await bob.req('PATCH', `/api/orgs/o1/members/${annId}`, { role: 'owner' })).status, 200)
})

test('members: a removed member loses the org at once, including the live feed', async () => {
  const bobId = (await bob.req('GET', '/api/me')).body.user.id
  await ann.req('PATCH', `/api/orgs/o1/members/${bobId}`, { role: 'member' })
  const got: any[] = []
  const ctl = new AbortController()
  const res = await fetch(`${base}/api/events?client=${bob.id}`, { headers: { cookie: bob.cookie }, signal: ctl.signal })
  const reader = res.body!.getReader()
  ;(async () => { let buf = ''; for (;;) { const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true })); if (done) break; buf += new TextDecoder().decode(value); const parts = buf.split('\n\n'); buf = parts.pop()!; for (const p of parts) { const d = p.split('\n').find(l => l.startsWith('data: ')); if (d) got.push(JSON.parse(d.slice(6))) } } })()
  await new Promise(r => setTimeout(r, 100))
  await ann.ops([{ table: 'projects', op: 'put', id: 'p1', doc: { id: 'p1', orgId: 'o1', name: 'Before', key: 'P', createdAt: 1 } }])
  await until(() => got.find(e => e.table === 'projects' && e.doc?.name === 'Before'))
  const r = await ann.req('DELETE', `/api/orgs/o1/members/${bobId}`)
  assert.equal(r.status, 200); assert.equal(r.body.users.length, 1)
  await ann.ops([{ table: 'projects', op: 'patch', id: 'p1', changes: { name: 'After' } }])
  await new Promise(r => setTimeout(r, 300))
  assert.equal(got.some(e => e.doc?.name === 'After'), false)
  assert.equal((await bob.req('GET', '/api/snapshot')).body.tables.projects.length, 0)
  assert.equal((await bob.ops([{ table: 'projects', op: 'patch', id: 'p1', changes: { name: 'Mine' } }])).body.failed.length, 1)
  assert.equal((await bob.req('GET', '/api/orgs/o1/members')).status, 403)
  assert.equal((await bob.req('POST', '/api/orgs/o1/assist', { kind: 'enrich', title: 'q' })).status, 403)
  ctl.abort()
})

test('members: anyone may leave an org on their own', async () => {
  const cat = new Client()
  await ann.req('POST', '/api/orgs/o1/invites', { email: 'cat@example.com', role: 'member' })
  await cat.join('cat@example.com', 'o1')
  const catId = (await cat.req('GET', '/api/me')).body.user.id
  assert.equal((await cat.req('DELETE', `/api/orgs/o1/members/${catId}`)).status, 200)
  assert.equal((await cat.req('GET', '/api/orgs/o1/members')).status, 403)
})
