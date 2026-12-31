import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'

const dir = mkdtempSync(join(tmpdir(), 'sdlc-google-test-'))
const port = await freePort(), fakePort = await freePort()
const base = `http://127.0.0.1:${port}`
writeFileSync(join(dir, 'invited.txt'), 'kostya@example.com\n')

// Google's token endpoint: the code is the address it vouches for
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
const fake = createServer(async (req, res) => {
  if (req.url === '/pic=s128-c') { res.writeHead(200, { 'content-type': 'image/png' }); return void res.end(PNG) }
  let body = ''; for await (const c of req) body += c
  const email = new URLSearchParams(body).get('code')!
  const claims = { aud: 'cid', iss: 'https://accounts.google.com', email, email_verified: true, name: 'Костя', picture: `http://127.0.0.1:${fakePort}/pic=s96-c`, exp: Date.now() / 1000 + 600 }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y` }))
})
const logs: string[] = []
const app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, secureCookie: true, log: line => logs.push(line),
  google: { clientId: 'cid', secret: 's', publicUrl: base, dataDir: dir, admins: ['boss@example.com'], tokenUrl: `http://127.0.0.1:${fakePort}/token` } })

/** The button, Google's page and the way back, with the code standing for `email`. */
async function signIn(email: string) {
  const go = await fetch(`${base}/api/auth/google`, { redirect: 'manual' })
  const state = new URL(go.headers.get('location')!).searchParams.get('state')!
  const browser = go.headers.get('set-cookie')!.split(';')[0]!
  const back = await fetch(`${base}/api/auth/google/callback?code=${encodeURIComponent(email)}&state=${state}`, { redirect: 'manual', headers: { cookie: browser } })
  return { headers: back.headers, to: back.headers.get('location')!, cookie: back.headers.get('set-cookie')?.split(';')[0] ?? '' }
}
const me = async (cookie: string) => (await fetch(`${base}/api/me`, { headers: { cookie } })).json() as Promise<any>

before(async () => { await app.listen(); await new Promise<void>(r => fake.listen(fakePort, '127.0.0.1', r)) })
after(async () => { await app.close(true); fake.close(); rmSync(dir, { recursive: true, force: true }) })

test('google: an invited address gets an account, with no organization until it makes one; anyone else is turned away', async () => {
  assert.deepEqual(await (await fetch(`${base}/api/auth/status`)).json(), { users: false, google: true })
  const k = await signIn('Kostya@example.com')
  assert.equal(k.to, '/')
  assert.match(k.headers.get('set-cookie')!, /Max-Age=604800; Secure/)
  const expiry = app.store.db.prepare('SELECT expires_at FROM sessions').get()!
  assert.ok(Number(expiry.expires_at) <= Date.now() + 7 * 86400_000)
  const m = await me(k.cookie)
  assert.equal(m.user.email, 'kostya@example.com')
  assert.equal(m.orgs.length, 0)   // the first-run screens make it, and ask for a subscription on the way
  assert.equal(m.user.name, 'Костя')
  assert.equal(m.user.photo, `data:image/png;base64,${PNG.toString('base64')}`)   // Google's picture, from the first screen
  assert.equal(m.admin, undefined)
  // the second time: the same account
  assert.equal((await me((await signIn('kostya@example.com')).cookie)).user.id, m.user.id)

  const s = await signIn('stranger@example.com')
  assert.equal(s.cookie, '')
  assert.match(decodeURIComponent(s.to), /нет в приглашениях/)
  // a state Google never got back is refused, and passwords are off here
  const forged = await fetch(`${base}/api/auth/google/callback?code=kostya%40example.com&state=made-up`, { redirect: 'manual' })
  assert.equal(forged.headers.get('set-cookie'), null)
  // someone else's code and state, sent as a link: the victim's browser never pressed the button, so no session (login CSRF)
  const go = await fetch(`${base}/api/auth/google`, { redirect: 'manual' })
  const theirs = new URL(go.headers.get('location')!).searchParams.get('state')!
  const link = await fetch(`${base}/api/auth/google/callback?code=kostya%40example.com&state=${theirs}`, { redirect: 'manual' })
  assert.equal(link.headers.get('set-cookie'), null)
  assert.match(decodeURIComponent(link.headers.get('location')!), /другом браузере/)
  const pw = await fetch(`${base}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1' }, body: JSON.stringify({ email: 'kostya@example.com', name: 'k', password: 'long-enough-1' }) })
  assert.equal(pw.status, 403)
})

test('google: the server\'s admin gets in without an invitation and lets others in from «Админка»; nobody else may', async () => {
  const boss = await signIn('boss@example.com')
  assert.equal((await me(boss.cookie)).admin, true)
  const call = (cookie: string, path: string, method = 'GET', body?: unknown) => fetch(`${base}/api/admin/access${path}`, { method, headers: { cookie, 'content-type': 'application/json', 'x-sdlc': '1' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const list = await (await call(boss.cookie, '')).json() as Array<{ email: string; joined: boolean; admin?: boolean }>
  assert.deepEqual(list.map(a => [a.email, a.joined, !!a.admin]), [['boss@example.com', true, true], ['kostya@example.com', true, false]])

  assert.equal((await signIn('new@example.com')).cookie, '')
  assert.equal((await call(boss.cookie, '', 'POST', { email: 'New@Example.com' })).status, 200)
  const fresh = await signIn('new@example.com')
  assert.notEqual(fresh.cookie, '')
  const person = (await me(fresh.cookie)).user
  app.auth.addMember('org-test', person.id, 'owner')
  const token = await fetch(base + '/api/tokens', { method: 'POST', headers: { cookie: fresh.cookie, 'x-sdlc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ orgId: 'org-test', name: 'test', scope: 'work' }) })
  assert.equal(token.status, 200)
  assert.equal((await call(boss.cookie, '', 'POST', { email: 'not an address' })).status, 400)

  const k = await signIn('kostya@example.com')
  assert.equal((await call(k.cookie, '')).status, 403)
  assert.equal((await call(k.cookie, '', 'POST', { email: 'friend@example.com' })).status, 403)
  // how the server is doing is the admin's alone too; what it cannot read (no copies, no list of starts here) is null, not good
  const state = (cookie: string) => fetch(`${base}/api/admin/state`, { headers: { cookie } })
  assert.equal((await state(k.cookie)).status, 403)
  assert.equal((await state('')).status, 401)
  const s = await (await state(boss.cookie)).json() as any
  assert.ok(s.since <= Date.now() && s.disk.total > 0 && s.memory.total > 0)
  assert.equal(s.copy, null); assert.equal(s.events, null)

  await call(boss.cookie, '/other%40example.com', 'DELETE')
  const after = await (await call(boss.cookie, '/new%40example.com', 'DELETE')).json() as Array<{ email: string }>
  assert.deepEqual(after.map(a => a.email), ['boss@example.com', 'kostya@example.com'])
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: fresh.cookie } })).status, 401)
  assert.equal((await signIn('new@example.com')).cookie, '')
  assert.equal(app.store.db.prepare('SELECT 1 FROM access_tokens WHERE user_id = ?').get(person.id), undefined)
  await call(boss.cookie, '', 'POST', { email: 'new@example.com' })
  assert.equal((await me((await signIn('new@example.com')).cookie)).user.id, person.id)

  // one an organization invited is the admin's to see and to close the door on too
  app.auth.invite('org-test', 'guest@example.com', 'member')
  const guest = await signIn('guest@example.com')
  assert.notEqual(guest.cookie, '')
  const seen = await (await call(boss.cookie, '')).json() as Array<{ email: string; joined: boolean }>
  assert.deepEqual(seen.find(a => a.email === 'guest@example.com'), { email: 'guest@example.com', joined: true })
  const shut = await (await call(boss.cookie, '/guest%40example.com', 'DELETE')).json() as Array<{ email: string }>
  assert.equal(shut.some(a => a.email === 'guest@example.com'), false)
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: guest.cookie } })).status, 401)
})

test('google: nothing asks for a password: the invitation says so, the account cannot change one, an organization passes on without it', async () => {
  const call = (cookie: string, path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-sdlc': '1' }, body: JSON.stringify(body) })
  const boss = await signIn('boss@example.com')
  await call(boss.cookie, '/api/ops', { client: 't', ops: [{ table: 'orgs', op: 'put', id: 'org-pass', doc: { id: 'org-pass', name: 'Студия', createdAt: 1 } }] })
  const { token } = (await (await call(boss.cookie, '/api/orgs/org-pass/invites', { email: 'heir@example.com', role: 'member' })).json() as any).invites[0]
  assert.equal((await (await fetch(`${base}/api/invite/${token}`)).json() as any).google, true)
  const heir = await signIn('heir@example.com')
  assert.equal((await call(heir.cookie, '/api/invites/accept', { token })).status, 200)
  const from = await me(boss.cookie), to = await me(heir.cookie)
  assert.equal(from.google, true)
  assert.equal((await call(heir.cookie, '/api/orgs/org-pass/transfer', { userId: to.user.id })).status, 403)
  assert.equal((await call(boss.cookie, '/api/orgs/org-pass/transfer', { userId: to.user.id })).status, 200)
  assert.equal(app.auth.roleIn('org-pass', to.user.id), 'owner')
  for (const path of ['/api/me/password', '/api/me/email']) assert.match(await (await call(boss.cookie, path, {})).text(), /только через Google/)
})

test('HTTP errors keep credentials out of logs', async t => {
  t.mock.method(app.auth, 'userBySession', () => { throw new Error('private-detail') })
  const response = await fetch(`${base}/api/me?code=private-code`)
  assert.equal(response.status, 500)
  assert.ok(logs.some(line => line.startsWith('error GET')))
  assert.doesNotMatch(logs.join('\n'), /private-code|private-detail/)
})
