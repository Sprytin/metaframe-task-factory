import { tr } from './i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, Copy, ExternalLink, Loader2, X } from 'lucide-react'
import { api } from './sync'
import { useLive as useLiveQuery } from './live'
import { db, type Provider } from './db'
import { Meters } from './limits'
import { btnPrimary, btnSecondary, iconBtn, input } from './ui'

type Answer = { url?: string; code?: string; ok?: boolean; open?: boolean; again?: boolean; duplicate?: string; error?: string }
const WHO: Partial<Record<Provider, string>> = { anthropic: 'Claude', openai: 'ChatGPT', google: 'Google' }

/** The window of everything about connecting an account. It closes only on purpose: a click beside it must not drop a sign-in. */
export function AccountDialog({ title, onBack, onClose, children }: { title: string; onBack?: () => void; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true)
  }, [onClose])
  return createPortal(
    // its forms are its own: React carries a submit out of the portal, into the form of the onboarding step it was opened from
    <div onSubmit={e => e.stopPropagation()} className="fixed inset-0 z-[90] grid anim-fade place-items-center scrim p-4">
      <div role="dialog" aria-label={title} className="anim-pop w-full max-w-[440px] rounded-2xl bg-[var(--sheet)] shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15">
        <div className="flex h-12 items-center gap-1 pl-5 pr-3">
          {onBack && <button onClick={onBack} title={tr('ui.new_cycle.back')} className={`${iconBtn} -ml-2`}><ArrowLeft className="h-4 w-4" /></button>}
          <div className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-100">{title}</div>
          <button onClick={onClose} title={tr('ui.app.close')} className={iconBtn}><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 pb-5">{children}</div>
      </div>
    </div>, document.body)
}

const loginPath = (id: string) => `/api/subscriptions/${encodeURIComponent(id)}/login`
/**
 * Signing one account in, the same for a new account and for a card's «Войти» (the sign-in was
 * a second, separate step after adding). Claude: open the page, paste its code. ChatGPT: open the page, enter the code
 * shown here, and it goes on by itself. `draft` is an account being added: the server makes its card only when the
 * sign-in is done. `path`: a sign-in on another machine, whose engine answers the same way. `stop` (from the caller, on close) drops the sign-in on the server.
 */
export function SignIn({ id, provider, draft, path = loginPath(id), onDone }: { id: string; provider: Provider; draft?: { orgId: string }; path?: string; onDone: () => void }) {
  const who = WHO[provider] ?? provider
  const [page, setPage] = useState<{ url: string; code?: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [twin, setTwin] = useState('')
  const [copied, setCopied] = useState('')
  const turn = useRef(0)   // an answer of a sign-in that was left or started over is not this one's
  const post = useCallback((b: object) => api<Answer>(path, { ...b, ...(draft ? { orgId: draft.orgId, provider } : {}) }), [path, provider, draft?.orgId])   // eslint-disable-line react-hooks/exhaustive-deps

  const ended = useCallback((r: Answer) => {
    setBusy(false)
    if (r.ok) return onDone()
    if (r.duplicate) { setPage(null); return setTwin(r.duplicate) }
    if (r.again) setPage(null)
    setCode(''); setError(r.error ?? tr('shared.runtimes.sign_in_failed'))
  }, [onDone])
  const endedRef = useRef(ended); endedRef.current = ended

  const start = useCallback(async (again = false) => {
    const my = ++turn.current, mine = () => my === turn.current
    setPage(null); setCode(''); setError(''); setTwin(''); setBusy(false)
    try {
      const r = await post(again ? { again: true } : {})
      if (!mine()) return
      setPage({ url: r.url!, code: r.code })
      let lost = 0
      while (r.code && mine()) {   // ChatGPT's ends by itself, in the browser
        try { const w = await post({ wait: true }); lost = 0; if (!mine()) return; if (!w.open) return endedRef.current(w) }
        catch (e) { if (++lost > 5) throw e; await new Promise(res => setTimeout(res, 2000)) }
      }
    } catch (e) { if (mine()) { setPage(null); setError((e as Error).message) } }
  }, [post])
  useEffect(() => { void start(); return () => { turn.current++ } }, [start])

  const finish = async (value: string) => {
    if (!value.trim() || busy) return
    const my = turn.current
    setBusy(true); setError('')
    try { const r = await post({ code: value.trim() }); if (my === turn.current) ended(r) }
    catch (e) { if (my === turn.current) { setBusy(false); setError((e as Error).message) } }
  }
  const copy = (what: string, text: string) => { void navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(''), 1500) }).catch(() => {}) }

  if (twin) return (
    <div>
      <div className="text-sm text-zinc-100">{tr('ui.sign_in.this_account_is_already_connected', { name: twin })}</div>
      <div className="mt-1 text-xs leading-snug text-zinc-400">{tr('ui.sign_in.one_subscription_is_one_account', { who })}</div>
      <button onClick={() => void start(true)} className={`${btnPrimary} mt-4`}>{tr('ui.sign_in.sign_in_with_another')}</button>
    </div>
  )
  if (!page) return error
    ? <div><Trouble text={error} /><button onClick={() => void start(true)} className={`${btnPrimary} mt-4`}>{tr('ui.sign_in.start_over')}</button></div>
    : <div className="flex h-24 items-center justify-center gap-2 text-sm text-zinc-500"><Loader2 className="h-4 w-4 animate-spin" />{tr('ui.sign_in.preparing_sign_in')}</div>
  const open = (
    <div className="mt-2 flex flex-wrap gap-2">
      <a href={page.url} target="_blank" rel="noreferrer noopener" className={btnPrimary}><ExternalLink className="h-3.5 w-3.5" />{tr('ui.account.open')}{' '}{who}</a>
      <button onClick={() => copy('url', page.url)} className={btnSecondary}>{copied === 'url' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied === 'url' ? tr('ui.runtimes.copied') : tr('ui.settings.link')}</button>
    </div>
  )
  const other = tr('ui.sign_in.sign_in_with_the_account')
  return (
    <div>
      <ol className="space-y-5">
        <Step n={1} title={tr('ui.sign_in.open_and_sign_in', { who })} hint={other}>{open}</Step>
        {page.code
          ? <Step n={2} title={tr('ui.sign_in.enter_this_code_there')}>
              <button onClick={() => copy('code', page.code!)} title={tr('ui.runtimes.copy')} className="mt-2 flex items-center gap-3 rounded-xl bg-white/[0.06] px-4 py-2.5 font-mono text-xl font-semibold tracking-wider text-zinc-50 ring-[0.5px] ring-white/10 hover:bg-white/10">
                {page.code}{copied === 'code' ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4 text-zinc-500" />}</button>
              <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />{tr('ui.sign_in.waiting_for_the_sign_in')}</div>
            </Step>
          : <Step n={2} title={tr('ui.sign_in.paste_the_code_from_the')}>
              <form className="mt-2 flex gap-2" onSubmit={e => { e.preventDefault(); void finish(code) }}>
                <input value={code} placeholder={tr('ui.sign_in.code')} aria-label={tr('ui.sign_in.code_from_the_page')} readOnly={busy} autoComplete="off" spellCheck={false} className={`${input} font-mono`}
                  onChange={e => { const v = e.target.value; setCode(v); if (/^\s*\S+#\S{8,}\s*$/.test(v) && v.length - code.length > 8) void finish(v) }} />
                <button disabled={busy || !code.trim()} className={`${btnPrimary} shrink-0`}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{tr('ui.add_subscription.sign_in')}</button>
              </form>
            </Step>}
      </ol>
      {error && <div className="mt-4"><Trouble text={error} /></div>}
    </div>
  )
}

const Trouble = ({ text }: { text: string }) => <div role="alert" className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs leading-snug text-rose-300 ring-[0.5px] ring-rose-400/20">{text}</div>

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-semibold text-zinc-200">{n}</span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="text-sm text-zinc-100">{title}</div>
        {hint && <div className="mt-0.5 text-xs leading-snug text-zinc-500">{hint}</div>}
        {children}
      </div>
    </li>
  )
}

/** Closing drops the sign-in on the server; nothing of it stays. */
export const dropSignIn = (id: string, draft?: { orgId: string; provider: Provider }) => { void api(loginPath(id), { ...draft, cancel: true }).catch(() => {}) }

/** The account is in: its name (his to change) and what is left on it. */
export function Connected({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useLiveQuery(() => db.subscriptions.get(id), [id])
  const [name, setName] = useState<string>()
  const done = async () => { const v = name?.trim(); if (s && v && v !== s.name) await db.subscriptions.update(id, { name: v }); onClose() }
  if (!s) return <div className="flex h-24 items-center justify-center"><Loader2 className="h-4 w-4 animate-spin text-zinc-500" /></div>
  return (
    <form onSubmit={e => { e.preventDefault(); void done() }}>
      <div className="flex items-center gap-2 text-sm text-emerald-300"><Check className="h-4 w-4" />{tr('ui.sign_in.the_account_is_connected_agents')}</div>
      <input autoFocus value={name ?? s.name} onChange={e => setName(e.target.value)} aria-label={tr('ui.app.name')} className={`${input} mt-4`} />
      {s.kind === 'plan' && <div className="mt-4 rounded-xl bg-white/[0.04] p-3.5 ring-[0.5px] ring-white/[0.08]"><Meters s={s} /></div>}
      <div className="mt-5 flex justify-end"><button className={btnPrimary}>{tr('ui.agent_stats.done')}</button></div>
    </form>
  )
}

/** «Войти» on a card that is there already; with `draft`, its card is made when the sign-in is done. */
export function SignInDialog({ id, name, provider, draft, onClose }: { id: string; name: string; provider: Provider; draft?: { orgId: string }; onClose: () => void }) {
  const [done, setDone] = useState(false)
  const [title] = useState(tr('ui.sign_in.sign_in_to', { name }))
  const close = useCallback(() => { if (!done) dropSignIn(id, draft && { ...draft, provider }); onClose() }, [done, id, draft, provider, onClose])
  return <AccountDialog title={title} onClose={close}>{done ? <Connected id={id} onClose={onClose} /> : <SignIn id={id} provider={provider} draft={draft} onDone={() => setDone(true)} />}</AccountDialog>
}

/** «Войти» for an engine of another machine: the same window, the sign-in stays there. */
export function MachineSignIn({ runtime, name, engine, onClose }: { runtime: string; name: string; engine: 'claude-code' | 'codex' | 'antigravity'; onClose: () => void }) {
  const path = `/api/runtimes/${runtime}/login/${engine}`
  const close = useCallback(() => { void api(path, { cancel: true }).catch(() => {}); onClose() }, [path, onClose])
  return <AccountDialog title={tr('ui.sign_in.sign_in_on', { name })} onClose={close}><SignIn id={runtime} provider={engine === 'antigravity' ? 'google' : engine === 'codex' ? 'openai' : 'anthropic'} path={path} onDone={onClose} /></AccountDialog>
}
