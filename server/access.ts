import { tr } from './lang.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Store } from './store.ts'
import { HttpError, type Auth, type User } from './auth.ts'

/**
 * Personal access tokens: how a program outside (Claude Code, MetaFrame) works here as the person who made the token, in
 * one organization. Shown once and kept as a hash. A token opens /api/mcp and nothing else, so it can neither make
 * tokens nor confirm what waits for a person; it stops with its person's membership.
 *
 * A program signed in through the browser (server/oauth.ts) is a row here too, with its `client_id`: the same rights, list
 * and end. Its own `token` opens nothing; what it shows are the short-lived ones of `oauth_tokens`.
 */
export type Scope = 'work' | 'all'
export interface AccessToken { id: string; orgId: string; userId: string; name: string; scope: Scope; createdAt: number; usedAt?: number; client?: true }
type Row = { id: string; org_id: string; user_id: string; name: string; scope: Scope; created_at: number; used_at: number | null; client_id: string | null }

export const hash = (t: string) => createHash('sha256').update(t).digest('hex')
const MAX = 20   // one person's in one organization
const view = (r: Row): AccessToken => ({ id: r.id, orgId: r.org_id, userId: r.user_id, name: r.name, scope: r.scope, createdAt: r.created_at, ...(r.used_at ? { usedAt: r.used_at } : {}), ...(r.client_id ? { client: true as const } : {}) })

export class Access {
  private store: Store
  private auth: Auth
  constructor(store: Store, auth: Auth) {
    this.store = store; this.auth = auth
    store.db.exec(`CREATE TABLE IF NOT EXISTS access_tokens (id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, org_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, scope TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, client_id TEXT)`)
    if (!(store.db.prepare(`PRAGMA table_info(access_tokens)`).all() as Array<{ name: string }>).some(c => c.name === 'client_id')) store.db.exec(`ALTER TABLE access_tokens ADD COLUMN client_id TEXT`)
    store.db.exec(`CREATE TABLE IF NOT EXISTS oauth_tokens (token TEXT PRIMARY KEY, connection TEXT NOT NULL REFERENCES access_tokens(id) ON DELETE CASCADE, kind TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
      CREATE INDEX IF NOT EXISTS oauth_tokens_connection ON oauth_tokens (connection)`)
  }
  private role(user: User, orgId: string) { const r = this.auth.roleIn(orgId, user.id); if (!r) throw new HttpError(403, tr('server.access.no_access_to_the_organization')); return r }

  create(user: User, orgId: string, rawName: unknown, scope: unknown): AccessToken & { token: string } {
    this.role(user, orgId)
    const name = String(rawName ?? '').replace(/\s+/g, ' ').trim()
    if (!/^[\p{L}\p{N} ._-]{1,40}$/u.test(name)) throw new HttpError(400, tr('server.access.token_name_up_to_40'))
    if (scope !== 'work' && scope !== 'all') throw new HttpError(400, tr('server.access.unknown_token_rights'))
    const mine = (this.store.db.prepare(`SELECT name FROM access_tokens WHERE org_id = ? AND user_id = ?`).all(orgId, user.id) as Array<{ name: string }>)
    // tasks are signed with the token's name, so one person has one token of a name
    if (mine.some(x => x.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, tr('server.access.there_is_already_a_token', { name }))
    if (mine.length >= MAX) throw new HttpError(400, tr('server.access.there_are_already_tokens_revoke', { MAX }))
    const token = `sdlc_${randomBytes(32).toString('base64url')}`, id = randomUUID(), at = Date.now()
    this.store.db.prepare(`INSERT INTO access_tokens (id, token, org_id, user_id, name, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, hash(token), orgId, user.id, name, scope, at)
    return { id, orgId, userId: user.id, name, scope, createdAt: at, token }
  }

  /** One's own; an owner sees everyone's, so nobody's access is out of their sight. */
  list(user: User, orgId: string): AccessToken[] {
    const all = this.role(user, orgId) === 'owner'
    this.sweep()
    return (this.store.db.prepare(`SELECT * FROM access_tokens WHERE org_id = ? ORDER BY created_at DESC`).all(orgId) as unknown as Row[]).filter(r => all || r.user_id === user.id).map(view)
  }

  revoke(user: User, id: string) {
    const r = this.store.db.prepare(`SELECT * FROM access_tokens WHERE id = ?`).get(id) as unknown as Row | undefined
    const role = r && this.auth.roleIn(r.org_id, user.id)
    if (!r || !role || r.user_id !== user.id && role !== 'owner') throw new HttpError(404, tr('server.access.there_is_no_such_token'))
    this.store.db.prepare(`DELETE FROM access_tokens WHERE id = ?`).run(id)
  }

  /** Whose token this is, while its person is still in the organization. */
  by(token: string): { user: User; access: AccessToken } | undefined {
    const key = hash(token)
    const r = (this.store.db.prepare(`SELECT * FROM access_tokens WHERE token = ?`).get(key)
      ?? this.store.db.prepare(`SELECT a.* FROM oauth_tokens t JOIN access_tokens a ON a.id = t.connection WHERE t.token = ? AND t.kind = 'access' AND t.expires_at > ?`).get(key, Date.now())) as unknown as Row | undefined
    if (!r || !this.auth.roleIn(r.org_id, r.user_id)) return undefined
    const user = this.store.db.prepare(`SELECT id, email, name FROM users WHERE id = ?`).get(r.user_id) as unknown as User | undefined
    if (!user) return undefined
    if (!r.used_at || Date.now() - r.used_at > 60_000) this.store.db.prepare(`UPDATE access_tokens SET used_at = ? WHERE id = ?`).run(Date.now(), r.id)
    return { user, access: view(r) }
  }

  // --- programs signed in through the browser ---

  /** Refuses in words before the person allows: not a member, or too many already (this program's own old one aside). */
  room(user: User, orgId: string, clientId: string) {
    this.role(user, orgId); this.sweep()
    const { n } = this.store.db.prepare(`SELECT count(*) AS n FROM access_tokens WHERE org_id = ? AND user_id = ? AND client_id IS NOT ?`).get(orgId, user.id, clientId) as { n: number }
    if (n >= MAX) throw new HttpError(400, tr('server.access.there_are_already_connections_and', { MAX }))
  }

  /** The program's connection, instead of the one it had with this person; tasks are signed with its name, so the name is its own. */
  connect(userId: string, orgId: string, client: { id: string; name: string }, scope: Scope): string {
    this.store.db.prepare(`DELETE FROM access_tokens WHERE client_id = ? AND user_id = ?`).run(client.id, userId)
    const taken = new Set((this.store.db.prepare(`SELECT name FROM access_tokens WHERE org_id = ? AND user_id = ?`).all(orgId, userId) as Array<{ name: string }>).map(x => x.name.toLowerCase()))
    let name = client.name
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${client.name} ${n}`
    const id = randomUUID()
    this.store.db.prepare(`INSERT INTO access_tokens (id, token, org_id, user_id, name, scope, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, hash(randomBytes(32).toString('base64url')), orgId, userId, name, scope, Date.now(), client.id)
    return id
  }
  issue(connection: string, kind: 'access' | 'refresh', ms: number): string {
    const token = `sdlc_${kind === 'access' ? 'a' : 'r'}_${randomBytes(32).toString('base64url')}`
    this.store.db.prepare(`INSERT INTO oauth_tokens (token, connection, kind, expires_at) VALUES (?, ?, ?, ?)`).run(hash(token), connection, kind, Date.now() + ms)
    return token
  }
  refreshOf(token: string): { connection: string; clientId: string; scope: Scope; expiresAt: number; usedAt: number | null } | undefined {
    const r = this.store.db.prepare(`SELECT t.connection, t.expires_at, t.used_at, a.client_id, a.scope, a.org_id, a.user_id FROM oauth_tokens t JOIN access_tokens a ON a.id = t.connection WHERE t.token = ? AND t.kind = 'refresh'`).get(hash(token)) as
      { connection: string; expires_at: number; used_at: number | null; client_id: string; scope: Scope; org_id: string; user_id: string } | undefined
    return r && this.auth.roleIn(r.org_id, r.user_id) ? { connection: r.connection, clientId: r.client_id, scope: r.scope, expiresAt: r.expires_at, usedAt: r.used_at } : undefined
  }
  /** The first use counts: using it again does not make it live longer. */
  used(token: string) { this.store.db.prepare(`UPDATE oauth_tokens SET used_at = coalesce(used_at, ?) WHERE token = ?`).run(Date.now(), hash(token)) }
  connectionOf(token: string, clientId: string): string | undefined {
    return (this.store.db.prepare(`SELECT a.id FROM oauth_tokens t JOIN access_tokens a ON a.id = t.connection WHERE t.token = ? AND a.client_id = ?`).get(hash(token), clientId) as { id: string } | undefined)?.id
  }
  disconnect(connection: string) { this.store.db.prepare(`DELETE FROM access_tokens WHERE id = ?`).run(connection) }
  /** A program that did not come for 90 days can no longer renew its access: it is not connected. */
  private sweep() {
    this.store.db.prepare(`DELETE FROM oauth_tokens WHERE expires_at < ?`).run(Date.now())
    this.store.db.exec(`DELETE FROM access_tokens WHERE client_id IS NOT NULL AND id NOT IN (SELECT connection FROM oauth_tokens)`)
  }

  /** The person left, or the organization is gone: coming back does not bring an old token to life. */
  drop(orgId: string, userId?: string) {
    if (userId) this.store.db.prepare(`DELETE FROM access_tokens WHERE org_id = ? AND user_id = ?`).run(orgId, userId)
    else this.store.db.prepare(`DELETE FROM access_tokens WHERE org_id = ?`).run(orgId)
  }
}
