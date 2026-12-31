import { tr } from './i18n'
import { useRef, useState } from 'react'
import { LogOut } from 'lucide-react'
import { changeEmail, changePassword, saveProfile, signOut, useMe } from './account'
import { useKeeper } from './Legal'
import { Avatar, shrink } from './identity'
import { Release } from './Release'
import { Field, FormDialog, SettingsGroup, SettingsRow, btnPlain, btnSecondary, input } from './ui'

/** The person's own account, the same in every organization (Slack keeps the profile and the workspace settings apart). */
export function AccountPage() {
  const me = useMe(), keeper = useKeeper()
  const file = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(me?.user.name ?? '')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [edit, setEdit] = useState<'email' | 'password' | null>(null)
  if (!me) return null
  const run = async (f: () => Promise<unknown>) => { setErr(''); setNote(''); try { await f() } catch (e) { setErr((e as Error).message) } }
  const saveName = () => { const n = name.trim(); if (!n) setName(me.user.name); else if (n !== me.user.name) void run(() => saveProfile({ name: n })) }
  return (
    <div className="page-read space-y-8">
      <section className="flex flex-wrap items-center gap-4">
        <Avatar user={me.user} size={72} />
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold text-zinc-50">{me.user.name || me.user.email}</div>
          <div className="mt-2 flex items-center gap-1">
            <button className={btnSecondary} onClick={() => file.current?.click()}>{me.user.photo ? tr('ui.account.change_photo') : tr('ui.account.add_photo')}</button>
            {me.user.photo && <button className={btnPlain} onClick={() => void run(() => saveProfile({ photo: null }))}>{tr('ui.account.remove')}</button>}
          </div>
          <input ref={file} type="file" accept="image/*" hidden aria-label={tr('ui.account.photo')} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => saveProfile({ photo: await shrink(f) })) }} />
        </div>
      </section>
      {err && <div role="alert" className="text-sm text-rose-400">{err}</div>}

      <SettingsGroup footer={note || undefined}>
        <SettingsRow label={tr('ui.account.name')}>
          <input aria-label={tr('ui.account.name')} autoComplete="name" maxLength={80} className={`${input} !w-[min(220px,36vw)]`} value={name} onChange={e => setName(e.target.value)} onBlur={saveName}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setName(me.user.name) }} />
        </SettingsRow>
        <SettingsRow label={tr('ui.account.email')} hint={me.google ? undefined : me.user.email}>{me.google ? <span className="truncate text-sm text-zinc-300">{me.user.email}</span> : <button className={btnSecondary} onClick={() => setEdit('email')}>{tr('ui.account.change')}</button>}</SettingsRow>
        {!me.google && <SettingsRow label={tr('ui.account.password')}><button className={btnSecondary} onClick={() => setEdit('password')}>{tr('ui.account.change')}</button></SettingsRow>}
      </SettingsGroup>

      <SettingsGroup>
        {keeper && <SettingsRow label={tr('ui.account.terms')}><a className={btnSecondary} href="/terms" target="_blank">{tr('ui.account.open')}</a></SettingsRow>}
        {keeper && <SettingsRow label={tr('ui.account.privacy')}><a className={btnSecondary} href="/privacy" target="_blank">{tr('ui.account.open')}</a></SettingsRow>}
        <Release>{(version, date, commit) => <SettingsRow label={tr('ui.account.version')} hint={date || undefined}><span className="font-mono text-xs text-zinc-500">{version}{commit && ` · ${commit}`}</span></SettingsRow>}</Release>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsRow label={tr('ui.account.sign_out_of_the_account')} hint={tr('ui.account.in_this_browser_only')}><button className={btnSecondary} onClick={() => void signOut()}><LogOut className="h-3.5 w-3.5" />{tr('ui.account.sign_out')}</button></SettingsRow>
      </SettingsGroup>
      {edit === 'email' && <EmailDialog onClose={() => setEdit(null)} onDone={() => setNote(tr('ui.account.email_changed_sign_in_with'))} />}
      {edit === 'password' && <PasswordDialog email={me.user.email} onClose={() => setEdit(null)} onDone={() => setNote(tr('ui.account.password_changed_other_devices_need'))} />}
    </div>
  )
}

function EmailDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  return (
    <FormDialog title={tr('ui.account.change_email')} text={tr('ui.account.you_will_sign_in_with')} action={tr('ui.account.change')} canSubmit={!!email.trim() && !!pass} onClose={onClose} onSubmit={async () => { await changeEmail(email.trim(), pass); onDone() }}>
      <Field label={tr('ui.account.new_email')}><input autoFocus type="email" required autoComplete="email" className={input} value={email} onChange={e => setEmail(e.target.value)} /></Field>
      <Field label={tr('ui.account.current_password')}><input type="password" required autoComplete="current-password" className={input} value={pass} onChange={e => setPass(e.target.value)} /></Field>
    </FormDialog>
  )
}
function PasswordDialog({ email, onClose, onDone }: { email: string; onClose: () => void; onDone: () => void }) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  return (
    <FormDialog title={tr('ui.account.change_password')} text={tr('ui.account.other_devices_will_be_signed')} action={tr('ui.account.change')} canSubmit={!!cur && next.length >= 8} onClose={onClose} onSubmit={async () => { await changePassword(cur, next); onDone() }}>
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <Field label={tr('ui.account.current_password')}><input autoFocus type="password" required autoComplete="current-password" className={input} value={cur} onChange={e => setCur(e.target.value)} /></Field>
      <Field label={tr('ui.account.new_password_at_least_8')}><input type="password" required minLength={8} autoComplete="new-password" className={input} value={next} onChange={e => setNext(e.target.value)} /></Field>
    </FormDialog>
  )
}
