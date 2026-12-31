import { tr } from './i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Link, LogOut, Mail, RotateCw, UserMinus, X } from 'lucide-react'
import { ConfirmDialog, Field, FormDialog, SettingsGroup, SettingsRow, btnDanger, btnPlain, btnPrimary, btnSecondary, copyText, input } from './ui'
import { Select } from './Select'
import { ROLE_LABEL, inviteLink, refreshMe, useMe, type Role } from './account'
import { Avatar } from './identity'
import { db, type Org } from './db'
import { api, settled } from './sync'

/**
 * «Настройки организации»: its name, people, invitations and ownership, apart from the person's own account
 *. Owners change things here; a member sees who is in and may leave. The server checks it all again.
 */
type Member = { id: string; email: string; name: string; role: Role; photo?: string }
type Invite = { email: string; role: Role; createdAt: number; expired?: boolean; token?: string }
type Members = { users: Member[]; invites: Invite[] }
const ROLES: Array<{ value: Role; label: string }> = [{ value: 'owner', label: ROLE_LABEL.owner }, { value: 'member', label: ROLE_LABEL.member }]
const said = (e: unknown) => e instanceof Error ? e.message : tr('ui.admin_page.no_connection_to_the_server')

export function OrgSettings({ org, inviting }: { org: Org; inviting: number }) {
  const me = useMe()
  const myId = me?.user.id
  const role = me?.orgs.find(o => o.id === org.id)?.role
  const owner = role === 'owner'
  const base = `/api/orgs/${encodeURIComponent(org.id)}`
  const [list, setList] = useState<Members | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // read again whenever the account changes: someone accepted, left or got another role
  useEffect(() => { let on = true; api<Members>(`${base}/members`).then(l => { if (on) { setList(l); setErr('') } }, e => { if (on) setErr(said(e)) }); return () => { on = false } }, [base, me])
  const run = useCallback(async (f: () => Promise<Members>) => { setErr(''); setBusy(true); try { setList(await f()); return true } catch (e) { setErr(said(e)); return false } finally { setBusy(false) } }, [])
  const [ask, setAsk] = useState<{ kind: 'remove'; user: Member } | { kind: 'leave' | 'transfer' | 'delete' } | null>(null)
  const others = list?.users.filter(u => u.id !== myId) ?? []
  const onlyOwner = owner && !others.some(u => u.role === 'owner')
  return (
    <div className="page-read space-y-8">
      <SettingsGroup><NameRow org={org} owner={owner} /></SettingsGroup>

      <SettingsGroup title={tr('ui.settings.members')}>
        {list?.users.map(u => (
          <SettingsRow key={u.id} lead={<Avatar user={u} size={30} />} label={tr('ui.settings.uname_uid_that_s_you', { uName: u.name || u.email, uId: !!(u.id === myId) })} hint={u.name ? u.email : undefined}>
            {owner && u.id !== myId
              ? <div className="flex items-center gap-1">
                  <Select size="sm" value={u.role} options={ROLES} onChange={v => { if (v && v !== u.role) void run(() => api<Members>(`${base}/members/${encodeURIComponent(u.id)}`, { role: v }, 'PATCH')) }} />
                  <button title={tr('ui.settings.remove_from_the_organization')} aria-label={tr('ui.settings.remove', { uName: u.name || u.email })} disabled={busy} onClick={() => setAsk({ kind: 'remove', user: u })} className={btnPlain}><X className="h-3.5 w-3.5" /></button>
                </div>
              : <span className="text-xs text-zinc-500">{ROLE_LABEL[u.role]}</span>}
          </SettingsRow>
        ))}
        {err && <div role="alert" className="mx-3 py-2.5 text-xs text-rose-400">{err}</div>}
      </SettingsGroup>

      {(owner || !!list?.invites.length) && <SettingsGroup title={tr('ui.settings.invitations')} footer={owner ? tr('ui.settings.we_send_no_emails_copy') : undefined}>
        {list?.invites.map(i => <InvitationRow key={i.email} invite={i} owner={owner} busy={busy}
          onRenew={() => void run(() => api<Members>(`${base}/invites`, { email: i.email, role: i.role }))}
          onRevoke={() => void run(() => api<Members>(`${base}/invites/${encodeURIComponent(i.email)}`, undefined, 'DELETE'))} />)}
        {owner && <InviteForm focus={inviting} busy={busy} onInvite={(email, r) => run(() => api<Members>(`${base}/invites`, { email, role: r }))} />}
      </SettingsGroup>}

      <SettingsGroup title={tr('ui.settings.ownership_and_leaving')}>
        {owner && <SettingsRow label={tr('ui.settings.transfer_the_organization')} hint={others.length ? tr('ui.settings.the_new_owner_takes_over') : tr('ui.settings.first_invite_the_person_to')}>
          <button className={btnSecondary} disabled={!others.length} onClick={() => setAsk({ kind: 'transfer' })}>{tr('ui.settings.transfer')}</button></SettingsRow>}
        <SettingsRow label={tr('ui.settings.leave_the_organization')} hint={onlyOwner ? tr('shared.auth.you_are_the_only_owner') : tr('ui.settings.you_can_return_with_a')}>
          <button className={btnSecondary} disabled={onlyOwner || !list} onClick={() => setAsk({ kind: 'leave' })}>{tr('ui.settings.leave')}</button></SettingsRow>
        {owner && <SettingsRow label={tr('ui.settings.delete_the_organization')} hint={tr('ui.settings.projects_tasks_and_agents_will')}>
          <button className={btnDanger} onClick={() => setAsk({ kind: 'delete' })}>{tr('ui.settings.delete')}</button></SettingsRow>}
      </SettingsGroup>

      {ask?.kind === 'remove' && <ConfirmDialog title={tr('ui.settings.remove_2', { userName: ask.user.name || ask.user.email })} action={tr('ui.account.remove')} icon={<UserMinus />} onClose={() => setAsk(null)}
        text={tr('ui.settings.access_to_the_organization_ends')} onConfirm={() => void run(() => api<Members>(`${base}/members/${encodeURIComponent(ask.user.id)}`, undefined, 'DELETE'))} />}
      {ask?.kind === 'leave' && <ConfirmDialog title={tr('ui.settings.leave_2', { orgName: org.name })} action={tr('ui.account.sign_out')} icon={<LogOut />} onClose={() => setAsk(null)} text={tr('ui.settings.the_organization_disappears_for_you')}
        onConfirm={() => { setBusy(true); void settled().then(() => api(`${base}/members/${encodeURIComponent(myId!)}`, undefined, 'DELETE')).then(refreshMe).catch(e => { setErr(said(e)); setBusy(false) }) }} />}
      {ask?.kind === 'transfer' && <TransferDialog org={org} google={!!me?.google} to={others} onClose={() => setAsk(null)} onDo={async (userId, password) => { setList(await api<Members>(`${base}/transfer`, { userId, password })); await refreshMe() }} />}
      {ask?.kind === 'delete' && <DeleteDialog org={org} onClose={() => setAsk(null)} />}
    </div>
  )
}

function NameRow({ org, owner }: { org: Org; owner: boolean }) {
  const [name, setName] = useState(org.name)
  useEffect(() => setName(org.name), [org.name])
  const save = () => { const n = name.trim(); if (n && n !== org.name) void db.orgs.update(org.id, { name: n }); else setName(org.name) }
  return (
    <SettingsRow label={tr('ui.app.name')}>
      {owner ? <input aria-label={tr('ui.onboarding.organization_name')} maxLength={60} className={`${input} !w-[min(260px,36vw)]`} value={name} onChange={e => setName(e.target.value)} onBlur={save}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setName(org.name) }} /> : <span className="text-sm text-zinc-300">{org.name}</span>}
    </SettingsRow>
  )
}

function InvitationRow({ invite: i, owner, busy, onRenew, onRevoke }: { invite: Invite; owner: boolean; busy: boolean; onRenew: () => void; onRevoke: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { if (await copyText(inviteLink(i.token!))) { setCopied(true); setTimeout(() => setCopied(false), 1500) } }
  return (
    <SettingsRow lead={<span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-white/[0.07] text-zinc-400"><Mail className="h-3.5 w-3.5" /></span>}
      label={i.email} hint={tr('ui.settings.expired_expired_waiting_for_an', { expired: !!(i.expired), ROLELABEL: ROLE_LABEL[i.role].toLowerCase() })}>
      {owner && <div className="flex items-center gap-1">
        {i.expired ? <button disabled={busy} onClick={onRenew} className={btnSecondary}><RotateCw className="h-3.5 w-3.5" />{tr('ui.settings.extend')}</button>
          : i.token ? <button onClick={() => void copy()} className={btnSecondary} data-link={inviteLink(i.token)}>{copied ? <Check className="h-3.5 w-3.5" /> : <Link className="h-3.5 w-3.5" />}{copied ? tr('ui.runtimes.copied') : tr('ui.settings.link')}</button>
          : <button disabled={busy} onClick={onRenew} className={btnSecondary}><Link className="h-3.5 w-3.5" />{tr('ui.settings.create_link')}</button>}
        <button title={tr('ui.settings.revoke_invitation')} aria-label={tr('ui.settings.revoke', { email: i.email })} disabled={busy} onClick={onRevoke} className={btnPlain}><X className="h-3.5 w-3.5" /></button>
      </div>}
    </SettingsRow>
  )
}

function InviteForm({ focus, busy, onInvite }: { focus: number; busy: boolean; onInvite: (email: string, role: Role) => Promise<boolean> }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('member')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (focus) ref.current?.focus() }, [focus])
  return (
    <form className="mx-3 flex flex-wrap items-center gap-2 py-2.5" onSubmit={async e => { e.preventDefault(); if (email.trim() && await onInvite(email.trim(), role)) { setEmail(''); setRole('member') } }}>
      <input ref={ref} value={email} onChange={e => setEmail(e.target.value)} type="email" aria-label={tr('ui.settings.email_to_invite')} placeholder={tr('ui.account.email')} className={`${input} !w-auto min-w-[160px] flex-1`} />
      <div className="w-[124px]"><Select value={role} options={ROLES} onChange={v => { if (v) setRole(v) }} /></div>
      <button disabled={busy || !email.trim()} className={btnPrimary}>{tr('ui.settings.invite')}</button>
    </form>
  )
}

/** Confirmed by the password, or, where sign-in is Google's and there is none, by the organization's name as in DeleteDialog. */
function TransferDialog({ org, google, to, onDo, onClose }: { org: Org; google: boolean; to: Member[]; onDo: (userId: string, password: string) => Promise<void>; onClose: () => void }) {
  const [userId, setUserId] = useState(to.length === 1 ? to[0].id : '')
  const [proof, setProof] = useState('')
  return (
    <FormDialog title={tr('ui.settings.transfer_2', { orgName: org.name })} text={tr('ui.settings.this_takes_effect_at_once')} action={tr('ui.settings.transfer_3')} danger canSubmit={!!userId && (google ? proof.trim() === org.name.trim() : !!proof)} onClose={onClose} onSubmit={() => onDo(userId, google ? '' : proof)}>
      <div className="space-y-1.5"><span className="text-xs text-zinc-400">{tr('ui.settings.new_owner')}</span>
        <Select value={userId} placeholder={tr('ui.mention_box.to')} options={to.map(u => ({ value: u.id, label: u.name || u.email, hint: u.name ? u.email : undefined }))} onChange={setUserId} /></div>
      {google ? <Field label={tr('ui.settings.type_to_confirm', { orgName: org.name })}><input className={input} value={proof} onChange={e => setProof(e.target.value)} /></Field>
        : <Field label={tr('ui.settings.your_password')}><input type="password" required autoComplete="current-password" className={input} value={proof} onChange={e => setProof(e.target.value)} /></Field>}
    </FormDialog>
  )
}

function DeleteDialog({ org, onClose }: { org: Org; onClose: () => void }) {
  const [name, setName] = useState('')
  return (
    <FormDialog title={tr('ui.settings.delete_2', { orgName: org.name })} text={tr('ui.settings.projects_tasks_agents_and_secrets')} action={tr('ui.agents.delete')} danger canSubmit={name.trim() === org.name.trim()} onClose={onClose}
      onSubmit={async () => { await db.orgs.delete(org.id); await settled(); await refreshMe() }}>
      <Field label={tr('ui.settings.type_to_confirm', { orgName: org.name })}><input autoFocus className={input} value={name} onChange={e => setName(e.target.value)} /></Field>
    </FormDialog>
  )
}
