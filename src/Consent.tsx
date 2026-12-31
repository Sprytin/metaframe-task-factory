import { tr } from './i18n'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useApplyAppearance } from './appearance'
import { AuthForm } from './Login'
import { OnboardShell } from './Onboarding'
import { Select } from './Select'
import { api } from './sync'
import { Field, Segmented, btnPlain, btnPrimary } from './ui'

/** The address a program opens in the browser to be let in (server/oauth.ts). */
export const CONSENT_PATH = '/oauth/authorize'

type Scope = 'work' | 'all'
type Request = { client: string; host: string; local: boolean; user: { name: string; email: string }; orgs: Array<{ id: string; name: string }> }

const Title = ({ children }: { children: ReactNode }) => <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-zinc-50 [overflow-wrap:anywhere]">{children}</h1>

/** A program asks to work here as this person: who it is, in which organization and with what. Signed out: the sign-in first. */
export function Consent() {
  useApplyAppearance()
  const [ask, setAsk] = useState<Request | null>(null)
  const [signIn, setSignIn] = useState(false)
  const [dead, setDead] = useState('')
  const [org, setOrg] = useState('')
  const [scope, setScope] = useState<Scope>('work')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await api<Request>(`/api/oauth/request${location.search}`), last = localStorage.getItem('orgId')
      setAsk(r); setOrg(r.orgs.find(o => o.id === last)?.id ?? r.orgs[0]?.id ?? ''); setSignIn(false)
    } catch (e) { if ((e as { status?: number }).status === 401) { setAsk(null); setSignIn(true) } else { setDead((e as Error).message); setSignIn(false) } }
  }, [])
  useEffect(() => { void load() }, [load])

  async function answer(yes: boolean) {
    setBusy(true); setErr('')
    try { location.assign((await api<{ to: string }>('/api/oauth/answer', { request: Object.fromEntries(new URLSearchParams(location.search)), yes, orgId: org, scope })).to) }
    catch (e) { setErr((e as Error).message); setBusy(false) }
  }

  if (signIn) return <AuthForm start="login" onIn={load} />
  if (dead) return <OnboardShell><div className="anim-step"><Title>{tr('ui.consent.could_not_connect')}</Title><p role="alert" className="mt-2 text-[15px] leading-relaxed text-zinc-400">{dead}</p></div></OnboardShell>
  if (!ask) return <OnboardShell><div className="text-sm text-zinc-500">{tr('ui.consent.loading')}</div></OnboardShell>
  return (
    <OnboardShell>
      <div className="anim-step">
        <Title>{ask.client}{' '}{tr('ui.consent.asks_for_access')}</Title>
        <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">{tr('ui.consent.the_program_will_act_on')}</p>
        <div className="mt-7 space-y-4">
          {ask.orgs.length > 1 ? <Field label={tr('ui.consent.organization')}><Select value={org} onChange={setOrg} options={ask.orgs.map(o => ({ value: o.id, label: o.name }))} /></Field>
            : <Line label={tr('ui.consent.organization')}>{ask.orgs[0]?.name ?? tr('ui.consent.you_have_no_organization_yet')}</Line>}
          <div className="space-y-1.5"><div className="text-xs text-zinc-400">{tr('ui.agents.what_is_available')}</div>
            <Segmented value={scope} onChange={setScope} options={[['work', tr('ui.consent.tasks')], ['all', tr('ui.consent.whole_project')]]} />
            {scope === 'all' && <div className="text-xs text-zinc-500">{tr('ui.consent.also_cycles_agents_skills_and')}</div>}</div>
          <Line label={tr('ui.consent.where_the_answer_returns')}>{ask.host}{ask.local && tr('ui.consent.this_computer')}</Line>
        </div>
        {err && <div role="alert" className="mt-4 text-sm text-rose-400">{err}</div>}
        <div className="mt-8 flex flex-wrap items-center gap-2">
          <button className={`${btnPrimary} h-9 px-4`} disabled={busy || !org} onClick={() => void answer(true)}>{tr('ui.consent.allow')}</button>
          <button className={`${btnPlain} h-9 px-3`} disabled={busy} onClick={() => void answer(false)}>{tr('ui.consent.deny')}</button>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-1 text-sm text-zinc-500">
          <span className="min-w-0 truncate">{tr('ui.consent.signed_in_as')}{' '}{ask.user.email}</span>
          <button className={btnPlain} onClick={() => void api('/api/auth/logout', {}).then(load, e => setErr((e as Error).message))}>{tr('ui.account.sign_out')}</button>
        </div>
      </div>
    </OnboardShell>
  )
}

const Line = ({ label, children }: { label: string; children: ReactNode }) => <div className="space-y-1"><div className="text-xs text-zinc-400">{label}</div><div className="truncate text-sm text-zinc-100">{children}</div></div>
