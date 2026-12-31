import { locale, pickLanguage, tr } from './lang.ts'
import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash, randomUUID } from 'node:crypto'
import { goodZone } from '../src/start-at.ts'
import { promisify } from 'node:util'
import type { Doc, Store } from './store.ts'
import type { Person } from '../src/people.ts'

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>
/** An invitation and its link work this long; inviting the address again renews it (as in Slack). */
export const INVITE_DAYS = 30

export interface User { id: string; email: string; name: string; lang?: string }
export type Role = 'owner' | 'member'
/** An invitation as the invited person sees it. */
export interface Invitation { orgId: string; orgName: string; orgPhoto?: string; role: Role; by?: string; createdAt: number; people: number }
type InviteRow = { org_id: string; email: string; role: Role; created_at: number; token: string | null; by: string | null; org: string | null; photo: string | null }

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(pw, salt, 64)
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, s, k] = stored.split('$')
  if (kind !== 'scrypt' || !s || !k) return false
  const key = Buffer.from(k, 'base64')
  const got = await scrypt(pw, Buffer.from(s, 'base64'), key.length)
  return timingSafeEqual(key, got)
}

const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex')
const normEmail = (e: string) => e.trim().toLowerCase()
const isEmail = (e: string) => /^[^\s@]+@[^\s@]+$/.test(e)
const liveSince = () => Date.now() - INVITE_DAYS * 86400_000
const PHOTO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/
const PHOTO_MAX = 150_000
/** The photo of a person or an organization: a small picture in the text itself, never an address. */
export function checkPhoto(photo: unknown) {
  if (typeof photo !== 'string' || photo.length > PHOTO_MAX || !PHOTO.test(photo)) throw new HttpError(400, tr('server.auth.picture_png_jpeg_or_webp'))
}

export class Auth {
  private store: Store
  constructor(store: Store) { this.store = store }

  get db() { return this.store.db }

  /** Who set this installation up: the first account. */
  isHost(id: string): boolean { return (this.db.prepare(`SELECT id FROM users ORDER BY created_at, rowid LIMIT 1`).get() as { id: string } | undefined)?.id === id }
  userCount(): number { return (this.db.prepare(`SELECT count(*) AS n FROM users`).get() as { n: number }).n }

  async signup(email: string, name: string, password: string, open = false): Promise<User> {
    email = normEmail(email)
    if (!isEmail(email)) throw new HttpError(400, tr('server.auth.wrong_email_address'))
    if (!open && this.userCount() > 0 && !this.db.prepare(`SELECT 1 FROM invites WHERE email = ? AND created_at > ?`).get(email, liveSince()))
      throw new HttpError(403, tr('server.auth.sign_up_is_by_invitation'))
    if (password.length < 8) throw new HttpError(400, tr('server.auth.the_password_is_shorter_than'))
    if (this.db.prepare(`SELECT 1 FROM users WHERE email = ?`).get(email)) throw new HttpError(409, tr('server.auth.this_email_is_already_taken'))
    const user: User = { id: randomUUID(), email, name: name.trim() || email.split('@')[0] }
    const pass = await hashPassword(password)
    try { this.db.prepare(`INSERT INTO users (id, email, name, pass, created_at) VALUES (?, ?, ?, ?, ?)`).run(user.id, user.email, user.name, pass, Date.now()); this.setLang(user.id, locale()) }
    catch (e) {   // a simultaneous sign-up with the same address won the race between the check above and here
      if (/UNIQUE/i.test((e as Error).message)) throw new HttpError(409, tr('server.auth.this_email_is_already_taken'))
      throw e
    }
    return user   // the account alone: an invitation becomes a membership only when the person accepts it
  }

  byEmail(email: string): User | undefined {
    return this.db.prepare(`SELECT id, email, name FROM users WHERE email = ?`).get(normEmail(email)) as User | undefined
  }

  /** An account with no password: it signs in through Google only (server/google.ts). */
  addUser(email: string, name: string): User {
    const user: User = { id: randomUUID(), email: normEmail(email), name: name.trim() || email.split('@')[0] }
    this.db.prepare(`INSERT INTO users (id, email, name, pass, created_at) VALUES (?, ?, ?, '', ?)`).run(user.id, user.email, user.name, Date.now()); this.setLang(user.id, locale())
    return user
  }

  invitedSomewhere(email: string) { return !!this.db.prepare(`SELECT 1 FROM invites WHERE email = ? AND created_at > ?`).get(normEmail(email), liveSince()) }

  async login(email: string, password: string): Promise<User> {
    const row = this.db.prepare(`SELECT id, email, name, pass FROM users WHERE email = ?`).get(normEmail(email)) as (User & { pass: string }) | undefined
    // the same work and the same answer whether or not the address exists
    const ok = row ? await verifyPassword(password, row.pass) : (await hashPassword(password), false)
    if (!row || !ok) throw new HttpError(401, tr('server.auth.wrong_email_or_password'))
    return { id: row.id, email: row.email, name: row.name }
  }

  createSession(userId: string, seconds = 30 * 86400): string {
    const token = randomBytes(32).toString('base64url')
    this.db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run(tokenHash(token), userId, Date.now() + seconds * 1000)
    this.db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(Date.now())
    return token
  }

  userBySession(token: string | undefined): User | undefined {
    if (!token) return undefined
    return this.db.prepare(`SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?`)
      .get(tokenHash(token), Date.now()) as User | undefined
  }

  /** The answers in threads this person saw, by id: one sent earlier may arrive later. Those up to `readFrom` count as seen. */
  readsOf(userId: string): { reads: string[]; readFrom: number } {
    const rows = this.db.prepare(`SELECT answer FROM answer_reads WHERE user_id = ?`).all(userId) as Array<{ answer: string }>
    const { v } = this.db.prepare(`SELECT max(u.created_at, CAST(m.v AS INTEGER)) AS v FROM users u, meta m WHERE u.id = ? AND m.k = 'reads_from'`).get(userId) as { v: number }
    return { reads: rows.map(r => r.answer), readFrom: v }
  }
  readAnswers(userId: string, ids: string[]) {
    const add = this.db.prepare(`INSERT OR IGNORE INTO answer_reads (user_id, answer) VALUES (?, ?)`)
    for (const id of ids) add.run(userId, id)
  }

  endSession(token: string) { this.db.prepare(`DELETE FROM sessions WHERE token = ?`).run(tokenHash(token)) }

  /** Ends the person's other sign-ins (their password changed). */
  endOtherSessions(userId: string, keep: string) { this.db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token <> ?`).run(userId, tokenHash(keep)) }

  // --- the person's own account ---

  photoOf(userId: string): string | undefined {
    return (this.db.prepare(`SELECT photo FROM users WHERE id = ?`).get(userId) as { photo: string | null } | undefined)?.photo ?? undefined
  }

  /** The zone their «в 01:00» is meant in; none until a browser of theirs has said it. */
  zoneOf(userId?: string): string | undefined {
    return userId ? (this.db.prepare(`SELECT tz FROM users WHERE id = ?`).get(userId) as { tz: string | null } | undefined)?.tz ?? undefined : undefined
  }

  /** The language they read; none: an account of a program that never said. */
  langOf(userId?: string): string | undefined {
    return userId ? (this.db.prepare(`SELECT lang FROM users WHERE id = ?`).get(userId) as { lang: string | null } | undefined)?.lang ?? undefined : undefined
  }
  setLang(userId: string, code: string) {
    const lang = pickLanguage([code])
    if (!lang) throw new HttpError(400, tr('server.app.there_is_no_such_language'))
    this.db.prepare(`UPDATE users SET lang = ? WHERE id = ?`).run(lang, userId)
  }

  /** Name, photo and time zone; `photo: null` takes the photo off, a field left out stays. */
  setProfile(userId: string, p: { name?: string; photo?: string | null; tz?: string }) {
    if (p.tz !== undefined) {
      if (!goodZone(p.tz)) throw new HttpError(400, tr('server.auth.there_is_no_such_time'))
      this.db.prepare(`UPDATE users SET tz = ? WHERE id = ?`).run(p.tz, userId)
      if (p.name === undefined && p.photo === undefined) return
    }
    if (p.name !== undefined) {
      const name = p.name.trim()
      if (!name || name.length > 80) throw new HttpError(400, tr('server.auth.name_from_1_to_80'))
      this.db.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(name, userId)
    }
    if (p.photo !== undefined) {
      if (p.photo !== null) checkPhoto(p.photo)
      this.db.prepare(`UPDATE users SET photo = ? WHERE id = ?`).run(p.photo, userId)
    }
    for (const orgId of this.orgsOf(userId)) this.show(orgId, userId)
  }

  // --- how the organization sees its people ---

  /**
   * The person's card in the org, a synced document every member reads: name, photo, role. Tasks keep only the user id, so
   * everyone sees the same name, and a new one shows everywhere at once. Someone who left keeps the card, marked `left`:
   * what they did stays signed.
   */
  private show(orgId: string, userId: string) {
    const id = `${orgId}:${userId}`, had = this.store.get('people', id) as (Doc & Person) | undefined
    const u = this.db.prepare(`SELECT email, name, photo FROM users WHERE id = ?`).get(userId) as { email: string; name: string; photo: string | null } | undefined
    const role = this.roleIn(orgId, userId)
    if (!u || (!role && !had)) return
    const card = { id, orgId, userId, name: u.name || u.email, ...(u.photo ? { photo: u.photo } : {}), role: role ?? had!.role, ...(role ? {} : { left: true as const }) }
    if (!had || JSON.stringify(had) !== JSON.stringify(card)) this.store.put('people', card as Doc, orgId, 'server')
  }

  /** Cards of everyone already in an organization: written on the server's start, only where one is missing or old. */
  showAll() { for (const m of this.db.prepare(`SELECT org_id, user_id FROM members`).all() as Array<{ org_id: string; user_id: string }>) this.show(m.org_id, m.user_id) }
  peopleOf(orgId: string): Person[] { return this.store.list('people', [orgId]) as unknown as Person[] }

  /** Throws 403 unless this is the person's current password. */
  async confirm(userId: string, password: string) {
    const row = this.db.prepare(`SELECT pass FROM users WHERE id = ?`).get(userId) as { pass: string } | undefined
    if (!row || !await verifyPassword(password, row.pass)) throw new HttpError(403, tr('server.auth.wrong_password'))
  }

  async setPassword(userId: string, current: string, next: string) {
    if (next.length < 8) throw new HttpError(400, tr('server.auth.the_new_password_is_shorter'))
    await this.confirm(userId, current)
    this.db.prepare(`UPDATE users SET pass = ? WHERE id = ?`).run(await hashPassword(next), userId)
  }

  async setEmail(userId: string, password: string, email: string) {
    email = normEmail(email)
    if (!isEmail(email)) throw new HttpError(400, tr('server.auth.wrong_email_address'))
    await this.confirm(userId, password)
    const taken = this.db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: string } | undefined
    if (taken?.id === userId) return
    if (taken) throw new HttpError(409, tr('server.auth.this_email_is_already_taken'))
    // no mail is sent, so an address is never proven: taking one that is invited somewhere would take its invitation too
    if (this.db.prepare(`SELECT 1 FROM invites WHERE email = ? AND created_at > ?`).get(email, liveSince())) throw new HttpError(409, tr('server.auth.an_invitation_waits_for_this'))
    this.db.prepare(`UPDATE users SET email = ? WHERE id = ?`).run(email, userId)
  }

  orgsOf(userId: string): string[] {
    return (this.db.prepare(`SELECT org_id FROM members WHERE user_id = ?`).all(userId) as Array<{ org_id: string }>).map(r => r.org_id)
  }

  roleIn(orgId: string, userId: string): Role | undefined {
    return (this.db.prepare(`SELECT role FROM members WHERE org_id = ? AND user_id = ?`).get(orgId, userId) as { role: Role } | undefined)?.role
  }

  addMember(orgId: string, userId: string, role: Role) {
    this.db.prepare(`INSERT INTO members (org_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role`).run(orgId, userId, role)
    this.show(orgId, userId)
  }

  peopleIn(orgId: string): number { return (this.db.prepare(`SELECT count(*) AS n FROM members WHERE org_id = ?`).get(orgId) as { n: number }).n }
  private owners(orgId: string): number { return (this.db.prepare(`SELECT count(*) AS n FROM members WHERE org_id = ? AND role = 'owner'`).get(orgId) as { n: number }).n }

  /** The org's people and open invitations. An invitation's link lets its address in, so only an owner gets the token. */
  members(orgId: string, forOwner = false) {
    const users = this.db.prepare(`SELECT u.id, u.email, u.name, u.photo, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY u.created_at`).all(orgId)
    const rows = this.db.prepare(`SELECT email, role, created_at AS createdAt, token FROM invites WHERE org_id = ? ORDER BY created_at`).all(orgId) as Array<{ email: string; role: Role; createdAt: number; token: string | null }>
    const invites = rows.map(({ token, ...i }) => ({ ...i, expired: i.createdAt <= liveSince(), ...(forOwner && token ? { token } : {}) }))
    return { users, invites }
  }

  /**
   * Invites an address. Nobody becomes a member here, an existing account neither: the person accepts first.
   * Inviting again renews the term and the link, so an old link stops working.
   */
  invite(orgId: string, email: string, role: Role, by?: string) {
    email = normEmail(email)
    if (!isEmail(email)) throw new HttpError(400, tr('server.auth.wrong_email_address'))
    const user = this.db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: string } | undefined
    if (user && this.roleIn(orgId, user.id)) throw new HttpError(400, tr('server.auth.this_person_is_already_in'))
    this.db.prepare(`INSERT INTO invites (org_id, email, role, created_at, token, invited_by) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET role = excluded.role, created_at = excluded.created_at, token = excluded.token, invited_by = excluded.invited_by`)
      .run(orgId, email, role, Date.now(), randomBytes(24).toString('base64url'), by ?? null)
  }

  private inviteRows(where: string, value: string): InviteRow[] {
    return this.db.prepare(`SELECT i.org_id, i.email, i.role, i.created_at, i.token, u.name AS by, json_extract(d.data, '$.name') AS org, json_extract(d.data, '$.photo') AS photo
      FROM invites i LEFT JOIN users u ON u.id = i.invited_by JOIN docs d ON d.tbl = 'orgs' AND d.id = i.org_id
      WHERE i.${where} = ? AND i.created_at > ? ORDER BY i.created_at`).all(value, liveSince()) as unknown as InviteRow[]
  }

  /** The invitations waiting for this person's address. */
  invitationsOf(user: User): Invitation[] {
    return this.inviteRows('email', user.email).map(i => ({ orgId: i.org_id, orgName: i.org ?? '', orgPhoto: i.photo ?? undefined, role: i.role, by: i.by ?? undefined, createdAt: i.created_at, people: this.peopleIn(i.org_id) }))
  }

  /** What the link's page shows before anyone signs in; undefined when the link no longer works. */
  invitationByToken(token: string) {
    const i = token ? this.inviteRows('token', token)[0] : undefined
    return i && { orgId: i.org_id, orgName: i.org ?? '', orgPhoto: i.photo ?? undefined, role: i.role, by: i.by ?? undefined, email: i.email, people: this.peopleIn(i.org_id), hasAccount: !!this.db.prepare(`SELECT 1 FROM users WHERE email = ?`).get(i.email) }
  }

  /** The person takes an invitation sent to their address: it becomes a membership with its role. */
  accept(user: User, orgId: string) {
    const i = this.inviteRows('email', user.email).find(x => x.org_id === orgId)
    if (!i) throw new HttpError(404, tr('server.auth.the_invitation_no_longer_works'))
    this.store.tx(() => {
      if (!this.roleIn(orgId, user.id)) this.addMember(orgId, user.id, i.role)
      this.db.prepare(`DELETE FROM invites WHERE org_id = ? AND email = ?`).run(orgId, user.email)
    })
  }

  decline(user: User, orgId: string) { this.db.prepare(`DELETE FROM invites WHERE org_id = ? AND email = ?`).run(orgId, user.email) }

  /** Hands the organization over in one step: the chosen member is its owner, the one who gave it is a member. */
  transfer(orgId: string, from: string, to: string) {
    if (from === to) throw new HttpError(400, tr('server.auth.you_are_already_an_owner'))
    this.store.tx(() => {
      if (this.roleIn(orgId, from) !== 'owner') throw new HttpError(403, tr('server.app.only_an_owner_can_hand'))
      if (!this.roleIn(orgId, to)) throw new HttpError(404, tr('server.auth.there_is_no_such_member'))
      this.addMember(orgId, to, 'owner')
      this.addMember(orgId, from, 'member')
    })
  }

  /** Changes a member's role; the last owner cannot be demoted. */
  setRole(orgId: string, userId: string, role: Role) {
    const cur = this.roleIn(orgId, userId)
    if (!cur) throw new HttpError(404, tr('server.auth.there_is_no_such_member'))
    const owners = this.owners(orgId)
    if (role !== 'owner' && cur === 'owner' && owners <= 1) throw new HttpError(400, tr('server.auth.the_last_owner_cannot_be'))
    this.addMember(orgId, userId, role)
  }

  /** Takes back an invitation that has not been used yet. */
  revokeInvite(orgId: string, email: string) {
    if (!this.db.prepare(`DELETE FROM invites WHERE org_id = ? AND email = ? RETURNING 1`).get(orgId, normEmail(email))) throw new HttpError(404, tr('server.auth.there_is_no_such_invitation'))
  }

  removeMember(orgId: string, userId: string) {
    const owners = this.owners(orgId)
    if (owners <= 1 && this.roleIn(orgId, userId) === 'owner') throw new HttpError(400, tr('shared.auth.you_are_the_only_owner'))
    this.db.prepare(`DELETE FROM members WHERE org_id = ? AND user_id = ?`).run(orgId, userId)
    this.show(orgId, userId)
  }
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
