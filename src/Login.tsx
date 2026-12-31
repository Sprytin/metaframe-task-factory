import { tr } from './i18n'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { resend } from './keep'
import { api, away, forget, onSyncState, start, type SyncState, type User } from './sync'
import { btnPrimary, btnPlain, input } from './ui'
import { useApplyAppearance } from './appearance'
import { acceptInvite, inviteToken, refreshMe, rememberOrg, returnToInvite, setMe, tellZone, useMe, type Me } from './account'
import { db } from './db'
import { OnboardShell, Onboarding, onboardingPending } from './Onboarding'
import { LogoMark } from './Logo'
import { LegalLinks } from './Legal'
import { boot } from './boot'
import { speak } from './language'
import { InvitePage, OrgChooser } from './Orgs'

type Phase = { at: 'loading' } | { at: 'auth'; users: boolean; google?: boolean } | { at: 'invite'; token: string }
  | { at: 'orgs' } | { at: 'create'; fresh: boolean } | { at: 'in' } | { at: 'down'; error?: string; long?: boolean }

const dropHash = () => history.replaceState(null, '', location.pathname + location.search)
const hasOrg = async (id: string) => !!(await db.orgs.get(id))

/**
 * The gate before the app, in Slack's order: who is this person, then which organization,
 * then the app. Someone already signed in goes straight to the organization they were in.
 */
export function Gate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ at: 'loading' })
  const me = useMe()
  useApplyAppearance() // the sign-in screen wears the same appearance as the app

  /** The server is away: a restart most likely, so the page waits and asks again; after half a minute it says so. */
  const since = useRef(0)
  const failed = useCallback((e: unknown) => {
    if (!away(e)) return setPhase({ at: 'down', error: (e as Error).message })
    since.current ||= Date.now()
    setPhase({ at: 'down', long: Date.now() - since.current > 30_000 })
  }, [])

  /** An organization is opened; its set-up goes on if it was left half-way. */
  const open = useCallback(async (orgId: string) => {
    rememberOrg(orgId)
    setPhase(await onboardingPending(hasOrg) === orgId ? { at: 'create', fresh: false } : { at: 'in' })
  }, [])

  /** A new organization, or the one left half-way: it is gone on with, not made a second time. Who already works in that one wants another. */
  const create = useCallback(async (inApp = false) => {
    const half = await onboardingPending(hasOrg)
    setPhase({ at: 'create', fresh: !half || (inApp && half === localStorage.getItem('orgId')) })
  }, [])

  /**
   * This browser's data becomes this person's; `signedIn`: they have just signed in, so they choose where to go.
   * The screen they are on stays until the next one is ready, and /api/me is asked once unless it changed meanwhile:
   * each blank round trip read as a long load and a blinking logo.
   */
  const enter = useCallback(async (signedIn: boolean, known?: Me) => {
    try {
      const token = inviteToken()
      let joined: string | undefined
      const first = known ?? await api<Me>('/api/me')
      if (speak(first.user.lang)) return
      setMe(first); tellZone(first)
      const imported = await start(first.user, first); resend()
      if (token && signedIn) { try { joined = await acceptInvite({ token }); dropHash() } catch { /* the page below says why */ } }
      if (joined || imported) await refreshMe()
      if (joined) return await open(joined)
      if (token) return setPhase({ at: 'invite', token })
      const last = localStorage.getItem('orgId')
      const task = /^#\/task\//.test(location.hash)   // a link to a task opens the task
      // the chooser only when there is a choice: none makes the first one, one opens it
      const now = imported ? await api<Me>('/api/me').catch(() => first) : first
      const nothing = !now.invites.length && !now.orgs.length && !(await db.orgs.count())
      if (nothing && await onboardingPending(hasOrg) === undefined) return setPhase({ at: 'create', fresh: true })
      if (signedIn && !task && !now.invites.length && now.orgs.length === 1) return await open(now.orgs[0].id)
      if (signedIn && !task) return setPhase({ at: 'orgs' })
      if (!(await db.orgs.count())) return setPhase({ at: 'orgs' })
      if (last && await onboardingPending(hasOrg) === last) return setPhase({ at: 'create', fresh: false })
      setPhase({ at: 'in' })
    }
    catch (e) { failed(e) }
  }, [open, failed])

  const signedOut = useCallback(async () => {
    const token = inviteToken()
    if (token) return setPhase({ at: 'invite', token })
    try { const s = await api<{ users: boolean; google?: boolean }>('/api/auth/status'); setPhase({ at: 'auth', users: s.users, google: s.google }) }
    catch (e) { failed(e) }
  }, [failed])

  const check = useCallback(async () => {
    const back = returnToInvite()   // from Google, where they went to join: signed in, they are in
    let me: Me
    try { me = await api<Me>('/api/me') }
    catch (e) { return (e as { status?: number }).status === 401 ? signedOut() : failed(e) }
    since.current = 0
    await enter(back, me)
  }, [enter, signedOut, failed])

  useEffect(() => { if (phase.at !== 'down' || phase.error) return; const t = setTimeout(() => void check(), 2000); return () => clearTimeout(t) }, [phase, check])

  useEffect(() => {
    void check()
    const out = () => { void forget().then(() => { setMe(null); return signedOut() }) }
    const ask = (e: Event) => (e as CustomEvent<'orgs' | 'create'>).detail === 'create' ? void create(true) : setPhase({ at: 'orgs' })
    const hash = () => { const token = inviteToken(); if (token) setPhase({ at: 'invite', token }) }
    window.addEventListener('sdlc-logout', out); window.addEventListener('sdlc:gate', ask); window.addEventListener('hashchange', hash)
    return () => { window.removeEventListener('sdlc-logout', out); window.removeEventListener('sdlc:gate', ask); window.removeEventListener('hashchange', hash) }
  }, [check, signedOut, create])

  // removed from the last organization, or left it: back to the list, where a new one or an invitation is
  const had = useRef(false)
  useEffect(() => {
    if (phase.at !== 'in') { had.current = false; return }
    if (me?.orgs.length) had.current = true
    else if (had.current) setPhase({ at: 'orgs' })
  }, [me, phase.at])

  // the loading screen of index.html shows while nothing else does; for the app, until it has come (main.tsx)
  const waiting = phase.at === 'loading' || phase.at === 'in' || phase.at === 'down' && !phase.error && !phase.long
    || (phase.at === 'create' || phase.at === 'orgs') && !me
  useEffect(() => { if (phase.at !== 'in') boot(waiting) }, [waiting, phase.at])
  if (phase.at === 'in') return <>{children}<SyncPill /></>
  if (phase.at === 'create' && me) return <><Onboarding key={String(phase.fresh)} fresh={phase.fresh} onBack={() => setPhase({ at: 'orgs' })}
    onExit={to => { if (to) rememberOrg(to); else localStorage.removeItem('orgId'); setPhase({ at: to ? 'in' : 'orgs' }) }}
    onDone={() => { void refreshMe().catch(() => {}); setPhase({ at: 'in' }) }} /><SyncPill /></>
  if (phase.at === 'orgs' && me) return <><OrgChooser onPick={id => void open(id)} onCreate={() => void create()} /><SyncPill /></>
  if (phase.at === 'invite') return <InvitePage token={phase.token} me={me} onIn={() => enter(true)}
    onAccept={async () => { const id = await acceptInvite({ token: phase.token }); dropHash(); await open(id) }}
    onLeave={() => { dropHash(); if (me) setPhase({ at: me.orgs.length ? 'in' : 'orgs' }); else void signedOut() }} />
  if (phase.at === 'auth' && phase.google) return <GoogleSignIn />
  if (phase.at === 'auth') return <AuthForm start={phase.users ? 'login' : 'signup'} first={!phase.users} onIn={() => enter(true)} />
  return (
    <div className="grid min-h-dvh place-items-center p-4 text-zinc-100">
      {phase.at === 'down' && (phase.error || phase.long) ? (
          <div className="flex max-w-sm flex-col items-center gap-3 text-center text-sm text-zinc-400">
            <div>{phase.error ? tr('ui.login.the_server_is_not_responding', { error: phase.error }) : tr('ui.login.the_server_is_not_responding_2')}</div>
            <button className={btnPlain} onClick={() => { setPhase({ at: 'loading' }); void check() }}>{tr('ui.cycle_needs.repeat')}</button>
          </div>
        ) : null /* the loading screen of index.html is over this */}
    </div>
  )
}

/** The personal account: name, email, password. No word of an organization here; that comes after. */
export function AuthForm({ start: mode0, first, head, lead, email: bound, onIn }: {
  start: 'login' | 'signup'; first?: boolean; head?: ReactNode; lead?: string; email?: string; onIn: () => Promise<void>
}) {
  const [mode, setMode] = useState(mode0)
  const [email, setEmail] = useState(bound ?? '')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await api<{ user: User }>(`/api/auth/${mode}`, mode === 'signup' ? { email, name, password } : { email, password })
      await onIn()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  const field = `${input} h-10 rounded-xl px-3.5 text-[15px]`
  return (
    <OnboardShell foot={<LegalLinks />}>
      <form onSubmit={submit} className="anim-step">
        {head}
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-zinc-50">{mode === 'signup' ? tr('ui.login.create_an_account') : tr('ui.login.title')}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">{lead ?? (mode === 'signup'
          ? (first ? tr('ui.login.your_personal_account_name_email') : tr('ui.login.a_personal_account_opens_by'))
          : tr('ui.login.sign_in_to_your_account'))}</p>
        <div className="mt-7 space-y-3">
          {mode === 'signup' && <input className={field} aria-label={tr('ui.account.name')} placeholder={tr('ui.account.name')} required autoComplete="name" autoFocus value={name} onChange={e => setName(e.target.value)} />}
          <input className={`${field} ${bound ? 'text-zinc-400' : ''}`} type="email" required readOnly={!!bound} aria-label={tr('ui.account.email')} placeholder={tr('ui.account.email')} autoComplete="email" autoFocus={mode === 'login' && !bound} value={email} onChange={e => setEmail(e.target.value)} />
          <input className={field} type="password" required minLength={mode === 'signup' ? 8 : 1} aria-label={tr('ui.account.password')} placeholder={mode === 'signup' ? tr('ui.login.password_at_least_8_characters') : tr('ui.account.password')} autoFocus={mode === 'login' && !!bound}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} />
          {error && <div role="alert" className="px-0.5 text-sm text-rose-400">{error}</div>}
        </div>
        <div className="mt-8 flex flex-wrap-reverse items-center gap-2">
          {!bound && !first && <button type="button" className={btnPlain} onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError('') }}>
            {mode === 'login' ? tr('ui.login.have_an_invitation_create_an') : tr('ui.login.already_have_an_account_sign')}
          </button>}
          <span className="flex-1" />
          <button className={`${btnPrimary} h-9 px-4`} disabled={busy}>{mode === 'signup' ? tr('ui.login.create_account') : tr('ui.add_subscription.sign_in')}</button>
        </div>
      </form>
    </OnboardShell>
  )
}

/** What went wrong at Google's page, said once: the server puts it into the address. */
export function useSignInError() {
  const [error] = useState(() => new URLSearchParams(location.search).get('signin') ?? '')
  useEffect(() => { if (error) history.replaceState(null, '', location.pathname + location.hash) }, [error])
  return error
}

export function GoogleButton({ className, onClick }: { className: string; onClick?: () => void }) {
  return (
    <a href="/api/auth/google" onClick={onClick} className={`${btnPrimary} inline-flex items-center justify-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 48 48" className="size-[18px]" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
        <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
        <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.2-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
      </svg>
      {tr('ui.login.sign_in_with_google')}
    </a>
  )
}

/** A server for people from outside: one button, Google's page, and back in (server/google.ts). */
function GoogleSignIn() {
  const error = useSignInError()
  return (
    <div className="signin grid min-h-dvh place-items-center px-8 text-zinc-100">
      <div className="signin-bg" aria-hidden><i /><i /><i /><i /></div>
      <div className="signin-in flex w-full max-w-[300px] flex-col items-center">
        <div className="signin-mark flex items-center gap-3.5"><LogoMark size={64} /><h1 className="wordmark signin-word select-none">MetaFrame</h1></div>
        <div className="signin-tag">Task Factory</div>
        {error && <div role="alert" className="mt-8 text-center text-sm text-rose-400">{error}</div>}
        <GoogleButton className="mt-11 h-10 w-full px-4 text-[15px]" />
      </div>
      <LegalLinks className="signin-legal absolute inset-x-0 bottom-7 justify-center" />
    </div>
  )
}

/** A quiet corner note only when the server is out of reach or writes wait to be sent. */
function SyncPill() {
  const [s, setS] = useState<SyncState>({ online: true, pending: 0 })
  useEffect(() => onSyncState(setS), [])
  if (s.online && !s.error) return null
  const text = !s.online ? tr('ui.login.no_connection_to_the_server', { pending: !!(s.pending), pending2: (s.pending) ? s.pending : '' }) : tr('ui.login.not_saved', { error: s.error })
  return (
    <div role="status" className="pointer-events-none fixed bottom-3 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-zinc-900/90 px-3 py-1 text-xs text-zinc-300 ring-[0.5px] ring-white/15">
      {text}
    </div>
  )
}
