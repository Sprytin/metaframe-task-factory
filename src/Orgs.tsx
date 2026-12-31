import { tr } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight, Plus } from 'lucide-react'
import { ROLE_LABEL, keepInvite, people, refreshMe, signOut, useMe, type Me, type Role } from './account'
import { InviteRow, OrgMark } from './identity'
import { OnboardShell } from './Onboarding'
import { api, settled } from './sync'
import { db } from './db'
import { AuthForm, GoogleButton, useSignInError } from './Login'
import { LegalLinks } from './Legal'
import { btnPlain, btnPrimary } from './ui'

const H1 = ({ children }: { children: ReactNode }) => <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-zinc-50">{children}</h1>
const Lead = ({ children }: { children: ReactNode }) => <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">{children}</p>
const card = 'rounded-2xl bg-white/[0.04] ring-[0.5px] ring-white/10'

/**
 * After sign-in, the person's organizations — Slack's chooser: invitations first, then the
 * organizations they are in, then a new one. An account with none yet is a normal account.
 */
export function OrgChooser({ onPick, onCreate }: { onPick: (orgId: string) => void; onCreate: () => void }) {
  const me = useMe()
  const docs = useLiveQuery(() => db.orgs.orderBy('createdAt').toArray(), [])
  useEffect(() => { void settled().then(refreshMe).catch(() => {}) }, [])   // one made a moment ago is in the list
  if (!me || !docs) return null
  const mine = docs.flatMap(o => { const m = me.orgs.find(x => x.id === o.id); return m ? [{ ...m, name: o.name, photo: o.photo }] : [] })
  return (
    <OnboardShell>
      <div className="anim-step">
        <H1>{mine.length ? tr('ui.orgs.your_organizations') : tr('ui.orgs.hello', { split: me.user.name.split(' ')[0] || me.user.email })}</H1>
        <Lead>{mine.length ? tr('ui.orgs.choose_where_to_go') : me.invites.length ? tr('ui.orgs.you_are_expected_in_an') : tr('ui.orgs.your_account_is_ready_create')}</Lead>
        {me.invites.length > 0 && <div className={`mt-7 ${card} [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/10`}>
          {me.invites.map(i => <InviteRow key={i.orgId} invite={i} className="px-3.5 py-3" onJoined={onPick} />)}
        </div>}
        {mine.length > 0 && <div className={`${me.invites.length ? 'mt-3' : 'mt-7'} ${card} overflow-hidden [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/10`}>
          {mine.map(o => (
            <button key={o.id} data-org={o.id} onClick={() => onPick(o.id)} className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-white/[0.05]">
              <OrgMark name={o.name} photo={o.photo} size={34} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-zinc-100">{o.name}</span>
                <span className="mt-0.5 block text-xs text-zinc-500">{ROLE_LABEL[o.role]} · {people(o.people)}</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
            </button>
          ))}
        </div>}
        <button onClick={onCreate} className={mine.length || me.invites.length ? `${btnPlain} mt-4 h-9` : `${btnPrimary} mt-7 h-9 px-4`}><Plus className="h-4 w-4" />{tr('ui.orgs.create_organization')}</button>
        <div className="mt-8 flex flex-wrap items-center gap-x-1 text-sm text-zinc-500">
          <span className="min-w-0 truncate">{tr('ui.consent.signed_in_as')}{' '}{me.user.email}</span>
          <button className={btnPlain} onClick={() => void signOut()}>{tr('ui.account.sign_out')}</button>
        </div>
      </div>
    </OnboardShell>
  )
}

type Info = { orgId: string; orgName: string; orgPhoto?: string; role: Role; by?: string; email: string; people: number; hasAccount: boolean; google?: boolean }

/** An invitation link: who invites and where, then the shortest way in for whoever opened it. */
export function InvitePage({ token, me, onIn, onAccept, onLeave }: {
  token: string; me: Me | null
  onIn: () => Promise<void>            // signed in or up: accept and open the organization
  onAccept: () => Promise<void>        // already signed in as the invited person
  onLeave: () => void
}) {
  const [info, setInfo] = useState<Info | null>(null)
  const [dead, setDead] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const signInError = useSignInError()
  useEffect(() => { let on = true; setInfo(null); setDead(''); api<Info>(`/api/invite/${token}`).then(i => { if (on) setInfo(i) }, e => { if (on) setDead((e as Error).message) }); return () => { on = false } }, [token])

  if (dead) return (
    <OnboardShell><div className="anim-step"><H1>{tr('ui.orgs.the_invitation_did_not_open')}</H1><Lead>{dead}</Lead>
      <button className={`${btnPrimary} mt-7 h-9 px-4`} onClick={onLeave}>{me ? tr('ui.onboarding.continue') : tr('ui.orgs.to_sign_in')}</button></div></OnboardShell>
  )
  if (!info) return <OnboardShell><div className="text-sm text-zinc-500">{tr('ui.consent.loading')}</div></OnboardShell>
  const head = (
    <div className="mb-7 flex items-center gap-3">
      <OrgMark name={info.orgName} photo={info.orgPhoto} size={44} />
      <div className="min-w-0"><div className="truncate text-base font-semibold text-zinc-50">{info.orgName}</div>
        <div className="truncate text-sm text-zinc-500">{info.by ? tr('ui.orgs.invites_you', { by: info.by }) : tr('ui.orgs.you_are_invited')} · {ROLE_LABEL[info.role].toLowerCase()} · {people(info.people)}</div></div>
    </div>
  )
  if (!me && info.google) return (
    <OnboardShell foot={<LegalLinks />}><div className="anim-step">{head}
      <H1>{tr('ui.orgs.join', { name: info.orgName })}</H1>
      <Lead>{tr('ui.orgs.sign_in_through_google_with')}{' '}{info.email}.</Lead>
      {signInError && <div role="alert" className="mt-4 text-sm text-rose-400">{signInError}</div>}
      <GoogleButton className="mt-8 h-9 px-4" onClick={() => keepInvite(token)} />
    </div></OnboardShell>
  )
  if (!me) return <AuthForm key={String(info.hasAccount)} head={head} email={info.email} start={info.hasAccount ? 'login' : 'signup'} onIn={onIn}
    lead={info.hasAccount ? tr('ui.orgs.sign_in_to_your_account') : tr('ui.orgs.create_your_account_to_join')} />
  const other = me.user.email !== info.email
  return (
    <OnboardShell>
      <div className="anim-step">{head}
        <H1>{other ? tr('ui.orgs.the_invitation_is_for_another') : tr('ui.orgs.join_2', { orgName: info.orgName })}</H1>
        <Lead>{other ? <>{tr('ui.orgs.it_was_sent_to')}{' '}{info.email}{tr('ui.orgs.and_you_are_signed_in')}{' '}{me.user.email}.</> : tr('ui.orgs.the_organization_will_appear_next')}</Lead>
        {err && <div className="mt-4 text-sm text-rose-400">{err}</div>}
        <div className="mt-8 flex flex-wrap items-center gap-2">
          {other
            ? <button className={`${btnPrimary} h-9 px-4`} onClick={() => void signOut()}>{info.hasAccount || info.google ? tr('ui.orgs.sign_in_to_that_account') : tr('ui.orgs.create_that_account')}</button>
            : <button className={`${btnPrimary} h-9 px-4`} disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await onAccept() } catch (e) { setErr((e as Error).message); setBusy(false) } }}>{tr('ui.orgs.join_3')}</button>}
          <button className={`${btnPlain} h-9`} onClick={onLeave}>{other ? tr('ui.orgs.stay_here') : tr('ui.orgs.not_now')}</button>
        </div>
      </div>
    </OnboardShell>
  )
}
