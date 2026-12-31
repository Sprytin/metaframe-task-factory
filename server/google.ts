import { tr } from './lang.ts'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError, type Auth, type User } from './auth.ts'

/**
 * Signing in with Google, the one way in on a server for people from outside: no passwords, no mail.
 * An address gets an account only when invited: a line in `invited.txt` in the data folder, or an organization's invitation.
 * A new account has no organization: the first-run screens make its own (src/Login.tsx), so nothing of anyone else's is in it.
 * The server's admins (SDLC_ADMINS) always get in and keep `invited.txt` from «Админка» (src/AdminPage.tsx).
 * The account takes its name and photo from Google, so the person is themselves from the first screen.
 */
export interface GoogleOptions { clientId: string; secret: string; publicUrl: string; dataDir: string; admins?: string[]; tokenUrl?: string }
export type Access = { email: string; joined: boolean; admin?: boolean }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const STATE_MS = 10 * 60_000

export class Google {
  private o: GoogleOptions
  private auth: Auth
  private states = new Map<string, number>()
  constructor(o: GoogleOptions, auth: Auth) {
    this.o = o; this.auth = auth
    auth.db.exec('CREATE TABLE IF NOT EXISTS google_denied (email TEXT PRIMARY KEY)')
  }

  get redirect() { return `${this.o.publicUrl.replace(/\/$/, '')}/api/auth/google/callback` }

  /**
   * Where the button sends the browser: Google's own page, with a state only this server knows. The same state goes into
   * the browser's cookie (app.ts), and the way back must bring both: a link with someone else's code and state is refused,
   * so nobody can slip their own account into another's browser (login CSRF).
   */
  start(): { url: string; state: string } {
    const now = Date.now()
    for (const [s, t] of this.states) if (t < now) this.states.delete(s)
    const state = randomBytes(24).toString('base64url')
    this.states.set(state, now + STATE_MS)
    const q = new URLSearchParams({ client_id: this.o.clientId, redirect_uri: this.redirect, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' })
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, state }
  }

  /** Google sent the browser back: the code becomes a verified address, the address an account. */
  async callback(code: string, state: string, browserState: string): Promise<User> {
    const until = this.states.get(state)
    if (state !== browserState) throw new HttpError(400, tr('server.google.sign_in_was_started_in'))
    this.states.delete(state)
    if (!until || until < Date.now()) throw new HttpError(400, tr('server.google.sign_in_is_out_of'))
    const r = await fetch(this.o.tokenUrl ?? 'https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: this.o.clientId, client_secret: this.o.secret, redirect_uri: this.redirect, grant_type: 'authorization_code' }),
    })
    const t = await r.json().catch(() => ({})) as { id_token?: string }
    if (!r.ok || !t.id_token) throw new HttpError(502, tr('server.google.google_did_not_confirm_the'))
    // the token came straight from Google over TLS, so its claims are read without checking the signature (OpenID Connect 3.1.3.7)
    const c = JSON.parse(Buffer.from(t.id_token.split('.')[1] ?? '', 'base64url').toString('utf8') || '{}') as { aud?: string; iss?: string; email?: string; email_verified?: boolean; name?: string; picture?: string; exp?: number }
    if (c.aud !== this.o.clientId || !['https://accounts.google.com', 'accounts.google.com'].includes(c.iss ?? '') || !c.email || c.email_verified !== true || (c.exp ?? 0) * 1000 < Date.now())
      throw new HttpError(403, tr('server.google.google_did_not_confirm_the_2'))
    const email = c.email.trim().toLowerCase()
    const denied = () => !this.isAdmin(email) && this.auth.db.prepare('SELECT 1 FROM google_denied WHERE email = ?').get(email)
    if (denied()) throw new HttpError(403, tr('server.google.sign_in_is_closed'))
    const user = this.auth.byEmail(email) ?? (this.invited(email) ? this.auth.addUser(email, c.name ?? '') : undefined)
    if (!user) throw new HttpError(403, tr('server.google.is_not_among_the_invitations', { email }))
    if (c.picture && !this.auth.photoOf(user.id)) await this.photo(user.id, c.picture)
    // An admin may have closed access while the photo was loading.
    if (denied()) throw new HttpError(403, tr('server.google.sign_in_is_closed'))
    return user
  }

  /** Google's picture, small, kept as the account's photo; a picture that does not come is no reason to stop the sign-in. */
  private async photo(userId: string, url: string) {
    try {
      const r = await fetch(url.replace(/=s\d+(-c)?$/, '=s128-c'), { signal: AbortSignal.timeout(5000) })
      const type = r.headers.get('content-type')?.split(';')[0] ?? ''
      if (r.ok && /^image\/(png|jpeg|webp)$/.test(type)) this.auth.setProfile(userId, { photo: `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}` })
    } catch { /* the initials stay */ }
  }

  isAdmin(email: string) { return (this.o.admins ?? []).includes(email.toLowerCase()) }

  /**
   * Who may sign in: the admins first, then `invited.txt`, then whoever came in on an organization's invitation,
   * each with whether they have been in; an address whose door is closed is not here.
   */
  access(): Access[] {
    const admins = this.o.admins ?? [], listed = [...admins, ...this.list()]
    const came = (this.auth.db.prepare('SELECT email FROM users WHERE email NOT IN (SELECT email FROM google_denied) ORDER BY created_at').all() as { email: string }[])
      .map(u => u.email).filter(e => !listed.includes(e))
    return [...admins.map(email => ({ email, admin: true })), ...[...this.list().filter(e => !admins.includes(e)), ...came].map(email => ({ email }))]
      .map(a => ({ ...a, joined: !!this.auth.byEmail(a.email) }))
  }

  allow(email: string) {
    const e = email.trim().toLowerCase()
    if (!EMAIL.test(e) || e.length > 200) throw new HttpError(400, tr('server.google.an_email_is_needed_for'))
    if (!this.list().includes(e)) this.save([...this.list(), e])
    this.auth.db.prepare('DELETE FROM google_denied WHERE email = ?').run(e)
    return this.access()
  }

  /** Closes the door to the address; an account that already exists stays, as do its organizations. */
  deny(email: string) {
    const e = email.trim().toLowerCase()
    if (this.isAdmin(e)) throw new HttpError(403, tr('server.google.sign_in_cannot_be_closed'))
    this.auth.db.prepare('INSERT OR IGNORE INTO google_denied VALUES (?)').run(e)
    this.save(this.list().filter(a => a !== e))
    return this.access()
  }

  private get file() { return join(this.o.dataDir, 'invited.txt') }
  private list() { return existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n').map(l => l.trim().toLowerCase()).filter(Boolean) : [] }
  private save(list: string[]) { writeFileSync(this.file, list.map(e => `${e}\n`).join('')) }
  private invited(email: string) { return this.isAdmin(email) || this.list().includes(email) || this.auth.invitedSomewhere(email) }
}

/** The options from the environment; undefined when the server signs in with passwords. */
export function googleFromEnv(env: NodeJS.ProcessEnv, dataDir: string): GoogleOptions | undefined {
  const clientId = env.SDLC_GOOGLE_CLIENT_ID, file = env.SDLC_GOOGLE_SECRET_FILE, publicUrl = env.SDLC_PUBLIC_URL
  if (!clientId || !file || !publicUrl) return undefined
  const admins = (env.SDLC_ADMINS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  return { clientId, secret: readFileSync(file, 'utf8').trim(), publicUrl, dataDir, admins }
}
