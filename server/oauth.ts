import { tr } from './lang.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Store } from './store.ts'
import { HttpError, type Auth, type User } from './auth.ts'
import { hash, type Access, type Scope } from './access.ts'

/**
 * Signing a program in through the browser: the authorization of the MCP spec for /api/mcp.
 * The program registers, the person allows it on our page, it trades the code for an hour's access and renews that itself.
 * What it may do, and when it stops, is its connection: a row among the personal tokens (server/access.ts).
 */
const CODE = 60_000, ACCESS = 3600_000, DAYS_90 = 90 * 86400_000
/** A refresh token just used works a little longer: two windows of one program, or an answer lost on the way. */
const AGAIN = 60_000

type Client = { id: string; name: string; redirects: string[] }
type Code = { clientId: string; redirect: string; challenge: string; userId: string; orgId: string; scope: Scope; until: number }
type Reply = { status: number; body: object }
type Ask = Record<string, unknown>

const str = (v: unknown) => typeof v === 'string' ? v : ''
const no = (error: string, error_description: string): Reply => ({ status: 400, body: { error, error_description } })
const parse = (u: string) => { try { return new URL(u) } catch { return undefined } }
const local = (u: URL) => u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
/** An address a program may be sent back to: its site over https, or this computer. */
const mayReturn = (s: string) => { const u = parse(s); return !!u && s.length <= 1000 && !s.includes('#') && !u.username && !u.password && (u.protocol === 'https:' || local(u)) }
/** Exactly the registered address; a program on this computer takes whatever port is free (RFC 8252, 7.3). */
function same(registered: string, given: string) {
  if (registered === given) return true
  const a = parse(registered), b = parse(given)
  if (!a || !b || !local(a) || !local(b) || !mayReturn(given)) return false
  a.port = b.port = ''
  return a.href === b.href
}

export class OAuth {
  private store: Store
  private auth: Auth
  private access: Access
  private https: boolean
  /** By hash, for a minute: a restart in that minute means signing in again. */
  private codes = new Map<string, Code>()
  constructor(store: Store, auth: Auth, access: Access, https: boolean) {
    this.store = store; this.auth = auth; this.access = access; this.https = https
    store.db.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirects TEXT NOT NULL, created_at INTEGER NOT NULL)`)
  }

  /**
   * The address the request came to, so localhost and 127.0.0.1 each work as themselves. https is the proxy's in front:
   * a request straight to the port, as a cloud container's is (server/cloud.ts), came over http and is answered so.
   */
  origin(req: IncomingMessage) {
    const host = str(req.headers.host).toLowerCase()
    if (!/^([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/.test(host)) throw new HttpError(400, tr('server.app.wrong_address'))
    const proxied = req.headers['x-forwarded-proto'] === 'https' || req.headers['x-forwarded-for'] !== undefined
    return `${this.https && proxied ? 'https' : 'http'}://${host}`
  }
  /** What a refused request is told: where to learn how to sign in. */
  challenge(req: IncomingMessage) { return `Bearer resource_metadata="${this.origin(req)}/.well-known/oauth-protected-resource/api/mcp", scope="work"` }

  /** The two documents a program reads before anything else. */
  metadata(path: string, req: IncomingMessage): object | undefined {
    const at = this.origin(req)
    if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/api/mcp')
      return { resource: `${at}/api/mcp`, resource_name: 'Metaframe Task Factory', authorization_servers: [at], scopes_supported: ['work'], bearer_methods_supported: ['header'] }
    if (path === '/.well-known/oauth-authorization-server')
      return { issuer: at, authorization_endpoint: `${at}/oauth/authorize`, token_endpoint: `${at}/api/oauth/token`, registration_endpoint: `${at}/api/oauth/register`, revocation_endpoint: `${at}/api/oauth/revoke`,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], scopes_supported: ['work', 'all'], authorization_response_iss_parameter_supported: true }
  }

  register(b: Ask): Reply {
    const redirects = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(str) : []
    if (!redirects.length || redirects.length > 10 || !redirects.every(mayReturn)) return no('invalid_redirect_uri', 'redirect_uris: https, or http on localhost')
    const id = randomUUID(), at = Date.now(), name = str(b.client_name).replace(/\s*\([^)]*\)\s*$/, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 32).trim() || 'MCP'
    this.store.db.prepare(`DELETE FROM oauth_clients WHERE created_at < ? AND id NOT IN (SELECT client_id FROM access_tokens WHERE client_id IS NOT NULL)`).run(at - DAYS_90)
    this.store.db.prepare(`INSERT INTO oauth_clients (id, name, redirects, created_at) VALUES (?, ?, ?, ?)`).run(id, name, JSON.stringify(redirects), at)
    return { status: 201, body: { client_id: id, client_id_issued_at: Math.floor(at / 1000), client_name: name, redirect_uris: redirects, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' } }
  }

  private client(id: string): Client | undefined {
    const r = this.store.db.prepare(`SELECT id, name, redirects FROM oauth_clients WHERE id = ?`).get(id) as { id: string; name: string; redirects: string } | undefined
    return r && { ...r, redirects: JSON.parse(r.redirects) as string[] }
  }
  private ours(resource: unknown, req: IncomingMessage) { return !resource || parse(str(resource))?.href === `${this.origin(req)}/api/mcp` }

  /** What a program asks for; anything wrong is said on our page, and nobody is sent anywhere. */
  private asked(q: Ask, req: IncomingMessage) {
    const client = this.client(str(q.client_id)), redirect = str(q.redirect_uri)
    if (!client) throw new HttpError(400, tr('server.oauth.the_server_does_not_know'))
    if (!client.redirects.some(r => same(r, redirect))) throw new HttpError(400, tr('server.oauth.the_program_asks_to_return'))
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(str(q.code_challenge))) throw new HttpError(400, tr('server.oauth.the_program_does_not_support'))
    if (!this.ours(q.resource, req)) throw new HttpError(400, tr('server.oauth.the_program_asks_for_access'))
    return { client, redirect }
  }

  /** For the consent page: who asks, where the answer goes, and where the person can let it in. */
  request(user: User, q: Ask, req: IncomingMessage) {
    const { client, redirect } = this.asked(q, req), u = new URL(redirect)
    return { client: client.name, host: u.hostname, local: local(u), user: { name: user.name, email: user.email },
      orgs: this.auth.orgsOf(user.id).map(id => ({ id, name: str(this.store.get('orgs', id)?.name) })) }
  }

  forget(userId: string) {
    for (const [key, code] of this.codes) if (code.userId === userId) this.codes.delete(key)
  }

  /** The person's answer; the address to send the browser to. */
  answer(user: User, b: Ask, req: IncomingMessage): { to: string } {
    const q = (b.request && typeof b.request === 'object' ? b.request : {}) as Ask
    const { client, redirect } = this.asked(q, req), to = new URL(redirect)
    if (b.yes === true) {
      const orgId = str(b.orgId), scope = b.scope, now = Date.now()
      if (scope !== 'work' && scope !== 'all') throw new HttpError(400, tr('server.oauth.unknown_rights'))
      this.access.room(user, orgId, client.id)
      for (const [k, c] of this.codes) if (c.until < now) this.codes.delete(k)
      const code = randomBytes(32).toString('base64url')
      this.codes.set(hash(code), { clientId: client.id, redirect, challenge: str(q.code_challenge), userId: user.id, orgId, scope, until: now + CODE })
      to.searchParams.set('code', code)
    } else to.searchParams.set('error', 'access_denied')
    if (str(q.state)) to.searchParams.set('state', str(q.state))
    to.searchParams.set('iss', this.origin(req))
    return { to: to.href }
  }

  token(b: Ask, req: IncomingMessage): Reply {
    if (!this.ours(b.resource, req)) return no('invalid_target', 'resource is not this server')
    const client = this.client(str(b.client_id))
    if (!client) return { status: 401, body: { error: 'invalid_client', error_description: 'unknown client_id' } }
    if (b.grant_type === 'authorization_code') {
      const key = hash(str(b.code)), c = this.codes.get(key)
      this.codes.delete(key)   // one try, whatever comes of it
      if (!c || c.until < Date.now() || c.clientId !== client.id || c.redirect !== b.redirect_uri || createHash('sha256').update(str(b.code_verifier)).digest('base64url') !== c.challenge || !this.auth.roleIn(c.orgId, c.userId))
        return no('invalid_grant', 'the code does not fit, or is used or late')
      return this.issue(this.access.connect(c.userId, c.orgId, client, c.scope), c.scope)
    }
    if (b.grant_type === 'refresh_token') {
      const r = this.access.refreshOf(str(b.refresh_token)), now = Date.now()
      if (!r || r.clientId !== client.id || r.expiresAt < now) return no('invalid_grant', 'sign in again')
      // used long ago: somebody has a copy, and nobody knows which of the two is the program
      if (r.usedAt && now - r.usedAt > AGAIN) { this.access.disconnect(r.connection); return no('invalid_grant', 'sign in again') }
      return this.issue(r.connection, r.scope, str(b.refresh_token))
    }
    return no('unsupported_grant_type', 'authorization_code or refresh_token')
  }
  private issue(connection: string, scope: Scope, used?: string): Reply {
    const access_token = this.access.issue(connection, 'access', ACCESS), refresh_token = this.access.issue(connection, 'refresh', DAYS_90)
    if (used) this.access.used(used)
    return { status: 200, body: { access_token, token_type: 'Bearer', expires_in: ACCESS / 1000, refresh_token, scope } }
  }

  /** The program signs itself out. The answer never says whether there was anything to end. */
  revoke(b: Ask): Reply {
    const connection = this.access.connectionOf(str(b.token), str(b.client_id))
    if (connection) this.access.disconnect(connection)
    return { status: 200, body: {} }
  }
}
