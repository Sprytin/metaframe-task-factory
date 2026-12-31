// The person's account above organizations (sdlc-account-org-slack-model-20261212): invitations are accepted, not imposed;
// the account is changed by its person only; an organization always keeps an owner.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../app.ts'
import { Store } from '../store.ts'
import { freePort } from './port.ts'
import { parseRelease } from '../release.ts'

const dir = mkdtempSync(join(tmpdir(), 'sdlc-account-test-'))
const port = await freePort()
const base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
const PW = 'long-enough-1'

class Client {
  cookie = ''
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: res.status, body: await res.json() as any }
  }
  signup(email: string, password = PW) { return this.req('POST', '/api/auth/signup', { email, name: email.split('@')[0], password }) }
  login(email: string, password = PW) { return this.req('POST', '/api/auth/login', { email, password }) }
  async ops(...ops: unknown[]) { return (await this.req('POST', '/api/ops', { client: 'c', ops })).body as { ok: boolean; failed: Array<{ error: string }> } }
  org(id: string, name: string) { return this.ops({ table: 'orgs', op: 'put', id, doc: { id, name, createdAt: 1 } }) }
  async me() { return (await this.req('GET', '/api/me')).body }
  /** Counts «read your account again» events until closed. */
  async feed() {
    const ctl = new AbortController(); let account = 0, ended = false
    const res = await fetch(`${base}/api/events?client=x`, { headers: { cookie: this.cookie }, signal: ctl.signal })
    const r = res.body!.getReader()
    void (async () => { for (;;) { const x = await r.read().catch(() => ({ done: true, value: undefined })); if (x.done) { ended = true; return } account += new TextDecoder().decode(x.value).split('"account":true').length - 1 } })()
    return { account: () => account, ended: () => ended, close: () => ctl.abort() }
  }
}
const until = async (fn: () => boolean, what: string) => { const end = Date.now() + 4000; while (!fn()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 30)) } }
const ann = new Client(), bob = new Client()

before(async () => {
  await app.listen()
  assert.equal((await ann.signup('ann@example.com')).status, 200)
  assert.deepEqual((await ann.me()).orgs, [], 'US1-AS1: an account alone, no organization')
  await ann.org('a1', 'Анна и ко')
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })
const tokenFor = async (who: Client, org: string, email: string) => (await who.req('GET', `/api/orgs/${org}/members`)).body.invites.find((i: any) => i.email === email)?.token as string

test('US2-AS3: a link shows who invites and where; the new person signs up, accepts, and has the role', async () => {
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'Bob@Example.com', role: 'member' })
  const token = await tokenFor(ann, 'a1', 'bob@example.com')
  const page = await new Client().req('GET', `/api/invite/${token}`)
  assert.deepEqual(page.body, { orgId: 'a1', orgName: 'Анна и ко', role: 'member', by: 'ann', email: 'bob@example.com', people: 1, hasAccount: false })
  assert.equal((await bob.signup('bob@example.com')).status, 200)
  const before = await bob.me()
  assert.deepEqual(before.orgs, []); assert.equal(before.invites[0].orgName, 'Анна и ко')
  const r = await bob.req('POST', '/api/invites/accept', { token })
  assert.equal(r.status, 200); assert.equal(r.body.orgId, 'a1')
  assert.deepEqual(r.body.orgs, [{ id: 'a1', role: 'member', people: 2 }]); assert.deepEqual(r.body.invites, [])
  assert.equal((await new Client().req('GET', `/api/invite/${token}`)).status, 404, 'US2-AS5: a used link is over')
  // only an owner gets links
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'x@example.com', role: 'member' })
  assert.equal(await tokenFor(bob, 'a1', 'x@example.com'), undefined)
  await ann.req('DELETE', '/api/orgs/a1/invites/x%40example.com')
})

test('US2-AS1/2: an existing account is not made a member by an invitation; it hears of it live and accepts', async () => {
  await bob.org('b1', 'Боб')
  const feed = await ann.feed()
  await new Promise(r => setTimeout(r, 100))
  await bob.req('POST', '/api/orgs/b1/invites', { email: 'ann@example.com', role: 'member' })
  await until(() => feed.account() > 0, 'the invitation reaches the open app')
  let me = await ann.me()
  assert.deepEqual(me.orgs.map((o: any) => o.id), ['a1']); assert.equal(me.invites[0].orgId, 'b1'); assert.equal(me.invites[0].by, 'bob')
  assert.equal((await ann.req('GET', '/api/snapshot')).body.tables.orgs.length, 1)
  assert.equal((await ann.req('POST', '/api/invites/accept', { orgId: 'b1' })).status, 200)
  me = await ann.me()
  assert.deepEqual(me.orgs.map((o: any) => [o.id, o.role]).sort(), [['a1', 'owner'], ['b1', 'member']])
  assert.equal((await ann.req('GET', '/api/snapshot')).body.tables.orgs.length, 2)
  // inviting someone who is in never changes their role
  assert.equal((await ann.req('POST', '/api/orgs/a1/invites', { email: 'bob@example.com', role: 'owner' })).status, 400)
  feed.close()
})

test('US2-AS4/5: a link is for its address; declined, revoked, renewed and expired links stop', async () => {
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'cat@example.com', role: 'owner' })
  const first = await tokenFor(ann, 'a1', 'cat@example.com')
  const wrong = await bob.req('POST', '/api/invites/accept', { token: first })
  assert.equal(wrong.status, 403); assert.match(wrong.body.error, /cat@example\.com/)
  assert.equal((await bob.req('POST', '/api/invites/accept', { orgId: 'a1' })).status, 404)
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'cat@example.com', role: 'member' })   // again: a fresh link
  const second = await tokenFor(ann, 'a1', 'cat@example.com')
  assert.notEqual(first, second)
  assert.equal((await bob.req('GET', `/api/invite/${first}`)).status, 404)
  app.store.db.prepare(`UPDATE invites SET created_at = ? WHERE email = 'cat@example.com'`).run(Date.now() - 31 * 86400_000)
  assert.equal((await bob.req('GET', `/api/invite/${second}`)).status, 404)
  assert.equal((await ann.req('GET', '/api/orgs/a1/members')).body.invites[0].expired, true)
  const cat = new Client()
  assert.equal((await cat.signup('cat@example.com')).status, 403, 'an expired invitation does not open sign-up')
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'cat@example.com', role: 'member' })
  assert.equal((await cat.signup('cat@example.com')).status, 200)
  assert.deepEqual((await cat.req('POST', '/api/invites/decline', { orgId: 'a1' })).body.invites, [])
  assert.equal((await cat.req('POST', '/api/invites/accept', { orgId: 'a1' })).status, 404)
  assert.equal((await new Client().signup('nobody@example.com')).status, 403, 'US1-AS4')
})

test('US4-AS1/2: name, photo, email and password are the person\'s own; secrets need the current password', async () => {
  const px = 'data:image/png;base64,iVBORw0KGgo='
  const r = await bob.req('PATCH', '/api/me', { name: ' Боб Б. ', photo: px })
  assert.equal(r.body.user.name, 'Боб Б.'); assert.equal(r.body.user.photo, px)
  assert.equal((await ann.req('GET', '/api/orgs/a1/members')).body.users.find((u: any) => u.name === 'Боб Б.').photo, px)
  for (const photo of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(160_000)]) assert.equal((await bob.req('PATCH', '/api/me', { photo })).status, 400)
  assert.equal((await bob.req('PATCH', '/api/me', { name: '  ' })).status, 400)
  assert.equal((await bob.req('PATCH', '/api/me', { photo: null })).body.user.photo, undefined)
  assert.equal((await bob.req('POST', '/api/me/email', { email: 'b2@example.com', password: 'nope' })).status, 403)
  assert.equal((await bob.req('POST', '/api/me/email', { email: 'ann@example.com', password: PW })).status, 409)
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'dan@example.com', role: 'owner' })
  assert.equal((await bob.req('POST', '/api/me/email', { email: 'dan@example.com', password: PW })).status, 409, 'an invitation cannot be taken by renaming oneself')
  assert.equal((await bob.req('POST', '/api/me/email', { email: 'b2@example.com', password: PW })).body.user.email, 'b2@example.com')
  const phone = new Client(); assert.equal((await phone.login('b2@example.com')).status, 200)
  const open = await phone.feed()
  assert.equal((await bob.req('POST', '/api/me/password', { current: 'nope', next: 'long-enough-2' })).status, 403)
  assert.equal((await bob.req('POST', '/api/me/password', { current: PW, next: 'short' })).status, 400)
  assert.equal((await bob.req('POST', '/api/me/password', { current: PW, next: 'long-enough-2' })).status, 200)
  assert.equal((await bob.req('GET', '/api/me')).status, 200, 'this session stays')
  assert.equal((await phone.req('GET', '/api/me')).status, 401, 'the others are signed out')
  await until(open.ended, 'the other session\'s feed closes')
  assert.equal((await new Client().login('b2@example.com')).status, 401)
  assert.equal((await new Client().login('b2@example.com', 'long-enough-2')).status, 200)
})

test('US4-AS3: a member cannot rename the organization, by any kind of write; the helper model they can', async () => {
  for (const op of [{ op: 'patch', changes: { name: 'x' } }, { op: 'patch', changes: { 'name.x': 1 } }, { op: 'patch', unset: ['name'] }, { op: 'put', doc: { id: 'a1', createdAt: 1 } }])
    assert.match((await bob.ops({ table: 'orgs', id: 'a1', ...op })).failed[0]?.error ?? '', /владелец/)
  assert.equal((await bob.ops({ table: 'orgs', id: 'a1', op: 'patch', changes: { assistant: { model: 'm' } } })).ok, true)
  assert.equal((await ann.ops({ table: 'orgs', id: 'a1', op: 'patch', changes: { name: 'Анна' } })).ok, true)
  assert.deepEqual(app.store.get('orgs', 'a1'), { id: 'a1', name: 'Анна', createdAt: 1, assistant: { model: 'm' } })
})

test('the photo of an organization is its owner\'s to change, a small picture only; the invited see it', async () => {
  const px = 'data:image/png;base64,iVBORw0KGgo=', org = (x: object) => ({ table: 'orgs', id: 'a1', op: 'patch', ...x }), photo = () => app.store.get('orgs', 'a1')!.photo
  assert.equal((await ann.ops(org({ changes: { photo: px } }))).ok, true); assert.equal(photo(), px)
  for (const x of [{ changes: { photo: px + 'AAAA' } }, { changes: { 'photo.x': 1 } }, { unset: ['photo'] }, { op: 'put', doc: { id: 'a1', name: 'Анна', createdAt: 1 } }])
    assert.match((await bob.ops(org(x))).failed[0]?.error ?? '', /владелец/)
  for (const bad of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(160_000), 5, null])
    assert.match((await ann.ops(org({ changes: { photo: bad } }))).failed[0]?.error ?? '', /Фото/)
  assert.equal(photo(), px)
  await ann.req('POST', '/api/orgs/a1/invites', { email: 'pic@example.com', role: 'member' })
  const pic = new Client(); await pic.signup('pic@example.com')
  assert.equal((await pic.me()).invites[0].orgPhoto, px)
  assert.equal((await ann.ops(org({ unset: ['photo'] }))).ok, true); assert.equal(photo(), undefined)
})

test('US5: the only owner stays until the organization is handed over with the password, in one step', async () => {
  const annId = (await ann.me()).user.id, bobId = (await bob.me()).user.id
  assert.equal((await ann.req('DELETE', `/api/orgs/a1/members/${annId}`)).status, 400)
  assert.equal((await bob.req('POST', '/api/orgs/a1/transfer', { userId: bobId, password: 'long-enough-2' })).status, 403)
  assert.equal((await ann.req('POST', '/api/orgs/a1/transfer', { userId: bobId, password: 'nope' })).status, 403)
  assert.equal((await ann.req('POST', '/api/orgs/a1/transfer', { userId: 'ghost', password: PW })).status, 404)
  assert.equal((await ann.me()).orgs.find((o: any) => o.id === 'a1').role, 'owner', 'a refused transfer changes nothing')
  const feed = await bob.feed(); await new Promise(r => setTimeout(r, 100))
  assert.equal((await ann.req('POST', '/api/orgs/a1/transfer', { userId: bobId, password: PW })).status, 200)
  await until(() => feed.account() > 0, 'the new owner hears of it'); feed.close()
  assert.equal(app.auth.roleIn('a1', annId), 'member'); assert.equal(app.auth.roleIn('a1', bobId), 'owner')
  assert.equal((await ann.req('DELETE', `/api/orgs/a1/members/${annId}`)).status, 200, 'now leaving works')
  assert.deepEqual((await ann.me()).orgs.map((o: any) => o.id), ['b1'])
})

test('US5: a deleted organization ends for its members and invited people', async () => {
  await ann.org('d1', 'Временная')
  await ann.req('POST', '/api/orgs/d1/invites', { email: 'b2@example.com', role: 'member' })
  assert.equal((await bob.me()).invites.length, 1)
  assert.equal((await ann.ops({ table: 'orgs', op: 'delete', id: 'd1' })).ok, true)
  assert.equal((await bob.me()).invites.length, 0)
  assert.equal(app.store.db.prepare(`SELECT count(*) AS n FROM members WHERE org_id = 'd1'`).get()!.n, 0)
})

test('a deletion of an organization that fails half-way leaves all of it: documents, members, invitations, access keys', async () => {
  await ann.org('d2', 'Целая')
  await ann.req('POST', '/api/orgs/d2/invites', { email: 'b2@example.com', role: 'member' })
  const annId = (await ann.me()).user.id, db = app.store.db
  db.prepare(`INSERT INTO access_tokens (id, token, user_id, org_id, name, scope, created_at) VALUES ('k-d2', 'h-d2', ?, 'd2', 'k', 'read', 1)`).run(annId)
  const left = () => ['members', 'invites', 'access_tokens'].map(t => db.prepare(`SELECT count(*) AS n FROM ${t} WHERE org_id = 'd2'`).get()!.n)
  for (const t of ['members', 'invites', 'access_tokens']) {
    db.exec(`CREATE TRIGGER broken BEFORE DELETE ON ${t} WHEN OLD.org_id = 'd2' BEGIN SELECT RAISE(ABORT, 'disk'); END`)
    try { assert.equal((await ann.ops({ table: 'orgs', op: 'delete', id: 'd2' })).failed.length, 1, t) } finally { db.exec('DROP TRIGGER broken') }
    assert.ok(app.store.get('orgs', 'd2'), t); assert.deepEqual(left(), [1, 1, 1], t)
  }
  // one member who leaves: the same, the membership and the keys together
  const bobId = (await bob.me()).user.id
  app.auth.addMember('d2', bobId, 'member'); db.prepare(`UPDATE access_tokens SET user_id = ? WHERE id = 'k-d2'`).run(bobId)
  db.exec(`CREATE TRIGGER broken BEFORE DELETE ON access_tokens WHEN OLD.org_id = 'd2' BEGIN SELECT RAISE(ABORT, 'disk'); END`)
  try { assert.equal((await ann.req('DELETE', `/api/orgs/d2/members/${bobId}`)).status, 500) } finally { db.exec('DROP TRIGGER broken') }
  assert.equal(app.auth.roleIn('d2', bobId), 'member')
  const feed = await ann.feed(); await new Promise(r => setTimeout(r, 100))
  assert.deepEqual((await ann.ops({ table: 'orgs', op: 'delete', id: 'd2' })).failed, [])
  await until(() => feed.account() > 0, 'its member hears of the end'); feed.close()
  assert.equal(app.store.get('orgs', 'd2'), undefined); assert.deepEqual(left(), [0, 0, 0])
})

test('a database from before this version keeps its accounts, sessions and memberships', () => {
  const old = mkdtempSync(join(tmpdir(), 'sdlc-old-'))
  const db = new DatabaseSync(join(old, 'sdlc.db'))
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE invites (org_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (org_id, email));
    INSERT INTO users VALUES ('u', 'y@example.com', 'Y', 'scrypt$a$b', 1); INSERT INTO invites VALUES ('o', 'z@example.com', 'member', 2);`)
  db.close()
  new Store(old).close(); const s = new Store(old)   // twice: the second start adds nothing
  assert.deepEqual({ ...s.db.prepare(`SELECT * FROM users`).get() }, { id: 'u', email: 'y@example.com', name: 'Y', pass: 'scrypt$a$b', created_at: 1, tz: null, lang: 'ru', photo: null })
  assert.equal(s.db.prepare(`SELECT count(*) AS n FROM invites`).get()!.n, 1)
  s.close(); rmSync(old, { recursive: true, force: true })
})

test('the live version is told to who is signed in: the commit of the checkout, or the one an archive carries', { skip: !existsSync(join(import.meta.dirname, '../../.git')) && 'no checkout' }, async () => {
  assert.equal((await new Client().req('GET', '/api/release')).status, 401)
  const c = new Client(); await c.login('ann@example.com')
  const git = (...a: string[]) => execFileSync('git', a, { cwd: join(import.meta.dirname, '../..'), encoding: 'utf8' })
  const now = parseRelease(git('log', '-1', '--format=%H %ct'))
  assert.ok(now); assert.deepEqual((await c.req('GET', '/api/release')).body, { version: JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')).version, ...now })
  assert.equal(parseRelease('$Format:%H %ct$'), null)
  assert.deepEqual(parseRelease(execFileSync('tar', ['-xO', 'server/release.txt'], { input: execFileSync('git', ['archive', 'HEAD', 'server/release.txt'], { cwd: join(import.meta.dirname, '../..') }), encoding: 'utf8' })), now)
})

test('a browser that has the runs gets only the later ones, and the ids of all it should have', async () => {
  const u = new Client(); u.cookie = ann.cookie; await u.org('r-org', 'R')
  const run = (id: string, org = 'r-org') => app.store.put('runs', { id, orgId: org }, org)
  run('r1'); run('r2'); run('foreign', 'nobody')
  const snap = async (q = '') => (await u.req('GET', `/api/snapshot${q}`)).body, ids = (s: { tables: { runs: { id: string }[] } }) => s.tables.runs.map(r => r.id).sort()
  const whole = await snap(); assert.deepEqual(ids(whole), ['r1', 'r2']); assert.equal(whole.runIds, undefined)
  run('r3'); app.store.patch('runs', 'r2', { status: 'done' }); app.store.delete('runs', 'r1')
  const later = await snap(`?runs=${whole.seq}`)
  assert.deepEqual(ids(later), ['r2', 'r3']); assert.deepEqual(later.runIds.sort(), ['r2', 'r3']); assert.ok(later.tables.orgs.length)
  assert.equal((await snap(`?runs=${later.seq + 1000}`)).runIds, undefined)   // a mark of another database: everything
})
