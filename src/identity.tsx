import { tr } from './i18n'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Check, ChevronsUpDown, FlaskConical, LogOut, Palette, Plus, Settings, ShieldCheck, UserPlus, UserRound } from 'lucide-react'
import { ROLE_LABEL, acceptInvite, askGate, declineInvite, people, refreshMe, signOut, useMe, type Invitation } from './account'
import { db, type Org } from './db'
import { Editable } from './Editable'
import { settled } from './sync'
import { LogoMark } from './Logo'
import { Release } from './Release'
import { useProd } from './prod'
import { openDemo } from './tasks'
import { useDismiss, usePlacement } from './popover'
import { btnPlain, btnPrimary } from './ui'

const HUES = ['#7c6cff', '#e5489a', '#0a84ff', '#1fa971', '#d97706', '#8b5cf6', '#0e9aa7']
const hue = (id: string) => HUES[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length]
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => [...w][0] ?? '').join('').toUpperCase() || '·'

const SIDE = 256
/** A photo of a person or an organization is cut to a square and shrunk here, so a phone picture of any size is fine. */
export async function shrink(file: File): Promise<string> {
  const img = await createImageBitmap(file).catch(() => { throw new Error(tr('ui.identity.this_does_not_look_like')) })
  const side = Math.min(img.width, img.height), c = document.createElement('canvas')
  c.width = c.height = SIDE
  c.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, SIDE, SIDE)
  img.close()
  const webp = c.toDataURL('image/webp', 0.85)
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.85)   // Safari has no webp encoder
}

/** A person is round, an organization is a rounded square: the two never look alike. */
export function Avatar({ user, size = 28 }: { user: { id: string; name: string; email?: string; photo?: string }; size?: number }) {
  const box = { width: size, height: size }
  return user.photo
    ? <img src={user.photo} alt="" style={box} className="shrink-0 rounded-full object-cover" />
    : <span aria-hidden style={{ ...box, background: hue(user.id), fontSize: Math.round(size * 0.4) }} className="grid shrink-0 place-items-center rounded-full font-semibold leading-none text-[#fff]">{initials(user.name || user.email || '')}</span>
}
export function OrgMark({ name, photo, size = 28 }: { name?: string; photo?: string; size?: number }) {
  const box = { width: size, height: size }, round = size <= 20 ? 'rounded-md' : size >= 40 ? 'rounded-xl' : 'rounded-lg'
  if (photo) return <img src={photo} alt="" style={box} className={`shrink-0 object-cover ${round}`} />
  return <span aria-hidden style={{ ...box, fontSize: Math.round(size * 0.5) }}
    className={`grid shrink-0 place-items-center bg-gradient-to-br from-violet-500 to-rose-500 font-semibold leading-none text-[#fff] ${round}`}>{[...(name?.trim() ?? '')][0]?.toUpperCase() ?? '·'}</span>
}

/** The organization's name; only its owner changes it, and the server holds to that. */
export function OrgName({ org, className }: { org: Org; className?: string }) {
  const mine = useMe()?.orgs.find(o => o.id === org.id)?.role === 'owner'
  return <Editable value={org.name} onSave={mine ? n => db.orgs.update(org.id, { name: n }) : undefined} clean={n => n.slice(0, 60)} className={className} />
}

/** A sidebar menu: in a portal, so the folding sidebar never clips it. */
export function Menu({ anchor, open, onClose, label, wide, children }: { anchor: RefObject<HTMLElement | null>; open: boolean; onClose: () => void; label: string; wide?: boolean; children: ReactNode }) {
  const pop = useRef<HTMLDivElement>(null)
  const pos = usePlacement(open, anchor, pop, 264)
  useDismiss(open, onClose, [anchor, pop])
  return open ? createPortal(
    <div ref={pop} role="menu" aria-label={label} className={`popover anim-pop fixed z-[100] max-h-[calc(100dvh-16px)] ${wide ? 'w-[320px]' : 'w-[264px]'} overflow-y-auto rounded-xl p-menu shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15`}
      style={{ left: pos.left, ...(pos.bottom === undefined ? { top: pos.top } : { bottom: pos.bottom, maxHeight: `calc(100dvh - ${pos.bottom + 8}px)` }), visibility: pos.ready ? undefined : 'hidden' }}>{children}</div>, document.body) : null
}
export const item = 'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm text-zinc-200 hover:bg-white/[0.09] [&>svg]:h-4 [&>svg]:w-4 [&>svg]:shrink-0 [&>svg]:text-zinc-400'
export const Line = () => <div className="mx-2 my-1.5 h-px bg-white/10" />

/** An invitation with its two answers; the same row in the menu and on the sign-in screen. */
export function InviteRow({ invite: i, onJoined, className = '' }: { invite: Invitation; onJoined: (orgId: string) => void; className?: string }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f() } catch (e) { setErr((e as Error).message); setBusy(false) } }
  return (
    <div className={className} data-invite={i.orgId}>
      <div className="flex items-center gap-2.5">
        <OrgMark name={i.orgName} photo={i.orgPhoto} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-zinc-100">{i.orgName}</div>
          <div className="truncate text-xs text-zinc-500">{i.by ? tr('ui.orgs.invites_you', { by: i.by }) : tr('ui.orgs.you_are_invited')} · {ROLE_LABEL[i.role].toLowerCase()}</div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1 pl-[38px]">
        <button disabled={busy} className={btnPrimary} onClick={() => void run(async () => onJoined(await acceptInvite({ orgId: i.orgId })))}>{tr('ui.orgs.join_3')}</button>
        <button disabled={busy} className={btnPlain} onClick={() => void run(() => declineInvite(i.orgId))}>{tr('ui.identity.decline')}</button>
      </div>
      {err && <div className="mt-1.5 pl-[38px] text-xs text-rose-400">{err}</div>}
    </div>
  )
}

/**
 * The organization, at the top of the sidebar: which
 * one is open, every other one with this person's role in it, invitations, a new one.
 */
export function OrgSwitcher({ org, orgs, rail, onPick, onOpen }: { org?: Org; orgs: Org[]; rail?: boolean; onPick: (id: string) => void; onOpen: (view: 'settings' | 'invite') => void }) {
  const me = useMe()
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const mine = me?.orgs.find(o => o.id === org?.id)
  const setPhoto = async (f: File) => { setErr(''); try { await db.orgs.update(org!.id, { photo: await shrink(f) }) } catch (e) { setErr((e as Error).message); setOpen(true) } }
  const waiting = me?.invites.length ?? 0
  const close = (f: () => void) => () => { setOpen(false); f() }
  const dot = waiting > 0 && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[var(--pane)]" />
  return (
    <>
      <button ref={btn} onClick={() => { setErr(''); setOpen(o => !o) }} aria-haspopup="menu" aria-expanded={open} title={rail ? org?.name : undefined} aria-label={tr('ui.identity.organization', { orgName: org?.name ?? '' })}
        className={rail ? `grid h-9 w-9 place-items-center rounded-lg ${open ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`
          : `flex h-10 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 text-left ${open ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`}>
        <span className="relative"><OrgMark name={org?.name} photo={org?.photo} />{dot}</span>
        {!rail && <><span className="flex min-w-0 flex-1 text-sm font-semibold text-zinc-100">{org ? <OrgName org={org} className="truncate" /> : '…'}</span><ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" /></>}
      </button>
      {/* outside the menu: a phone coming back from its gallery may resize the page, and that closes the menu */}
      <input ref={file} type="file" accept="image/*" hidden aria-label={tr('ui.identity.organization_photo')} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void setPhoto(f) }} />
      <Menu anchor={btn} open={open} onClose={() => setOpen(false)} label={tr('ui.identity.organizations')}>
        {org && <div className="flex items-center gap-2.5 px-2 pb-2 pt-1.5">
          {mine?.role === 'owner'
            ? <button title={org.photo ? tr('ui.account.change_photo') : tr('ui.account.add_photo')} aria-label={org.photo ? tr('ui.account.change_photo') : tr('ui.account.add_photo')} onClick={() => file.current?.click()} className="group/photo relative shrink-0 rounded-lg">
                <OrgMark name={org.name} photo={org.photo} size={34} />
                <span className="absolute inset-0 grid place-items-center rounded-lg bg-[#000]/55 text-[#fff] opacity-0 group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100 [@media(hover:none)]:hidden"><Camera className="h-4 w-4" /></span>
                <span className="absolute -bottom-1.5 -right-1.5 hidden h-5 w-5 place-items-center rounded-full bg-zinc-800 text-zinc-100 ring-[0.5px] ring-white/15 [@media(hover:none)]:grid"><Camera className="h-3 w-3" /></span>
              </button>
            : <OrgMark name={org.name} photo={org.photo} size={34} />}
          <div className="min-w-0"><div className="flex text-sm font-semibold text-zinc-50"><OrgName org={org} className="truncate" /></div>
            {mine && <div className="truncate text-xs text-zinc-500">{ROLE_LABEL[mine.role]} · {people(mine.people)}</div>}</div>
        </div>}
        {err && <div role="alert" className="px-2 pb-2 text-xs text-rose-400">{err}</div>}
        {mine?.role === 'owner' && <button role="menuitem" className={item} onClick={close(() => onOpen('invite'))}><UserPlus />{tr('ui.identity.invite_people')}</button>}
        <button role="menuitem" className={item} onClick={close(() => onOpen('settings'))}><Settings />{tr('ui.app.organization_settings')}</button>
        {waiting > 0 && <><Line /><div className="px-2 pb-1 pt-0.5 text-xs font-medium text-zinc-500">{tr('ui.settings.invitations')}</div>
          {me!.invites.map(i => <InviteRow key={i.orgId} invite={i} className="px-2 py-1.5" onJoined={id => { setOpen(false); onPick(id) }} />)}</>}
        <Line />
        {orgs.length > 1 && orgs.map(o => { const m = me?.orgs.find(x => x.id === o.id); return (
          <button key={o.id} role="menuitemradio" aria-checked={o.id === org?.id} className={item} onClick={close(() => onPick(o.id))}>
            <OrgMark name={o.name} photo={o.photo} size={20} /><span className="min-w-0 flex-1 truncate">{o.name}</span>
            {(o.demo || m) && <span className="shrink-0 text-xs text-zinc-500">{o.demo ? tr('ui.subscriptions.sample') : ROLE_LABEL[m!.role]}</span>}
            <Check className={o.id === org?.id ? '!text-zinc-100' : 'invisible'} />
          </button>) })}
        {import.meta.env.VITE_DEMO === '1' && !orgs.some(o => o.demo) && <button role="menuitem" className={item} onClick={close(() => void openDemo().then(id => { onPick(id); window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'flow' })); return settled().then(refreshMe) }))}><FlaskConical />{tr('ui.identity.demo_organization')}</button>}
        <button role="menuitem" className={item} onClick={close(() => askGate('create'))}><Plus />{tr('ui.orgs.create_organization')}</button>
      </Menu>
    </>
  )
}

/** The person, at the bottom of the sidebar. */
export function PersonButton({ rail, onOpen }: { rail?: boolean; onOpen: (view: 'account' | 'appearance' | 'admin') => void }) {
  const me = useMe()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const bad = useProd(!!me?.admin)?.bad   // something is wrong with the server: only its admin sees the mark
  if (!me) return null
  const close = (f: () => void) => () => { setOpen(false); f() }
  return (
    <>
      <button ref={btn} onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open} title={rail ? me.user.name : undefined} aria-label={tr('ui.identity.profile', { userName: me.user.name, bad: !!(bad) })}
        className={rail ? `relative grid h-9 w-9 place-items-center rounded-lg ${open ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`
          : `flex h-10 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 text-left ${open ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`}>
        <Avatar user={me.user} />{!rail && <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100">{me.user.name || me.user.email}</span>}
        {bad && <span title={tr('ui.identity.server_failure')} className={`h-2 w-2 shrink-0 rounded-full bg-rose-400 ${rail ? 'absolute right-1 top-1' : 'mr-1.5'}`} />}
      </button>
      <Menu anchor={btn} open={open} onClose={() => setOpen(false)} label={tr('ui.identity.profile_2')}>
        <div className="flex items-center gap-2.5 px-2 pb-2 pt-1.5">
          <Avatar user={me.user} size={34} />
          <div className="min-w-0"><div className="truncate text-sm font-semibold text-zinc-50">{me.user.name || me.user.email}</div><div className="truncate text-xs text-zinc-500">{me.user.email}</div></div>
        </div>
        <button role="menuitem" className={item} onClick={close(() => onOpen('account'))}><UserRound />{tr('ui.app.my_account')}</button>
        <button role="menuitem" className={item} onClick={close(() => onOpen('appearance'))}><Palette />{tr('ui.app.appearance')}</button>
        {me.admin && <button role="menuitem" className={item} onClick={close(() => onOpen('admin'))}><ShieldCheck />{tr('ui.app.admin')}</button>}
        <Line />
        <button role="menuitem" className={item} onClick={close(() => void signOut())}><LogOut />{tr('ui.account.sign_out')}</button>
        <Release>{(version, date, commit) => <><Line /><div className="flex h-7 items-center gap-2.5 px-2 text-xs text-zinc-500"><LogoMark size={16} /><span className="min-w-0 flex-1 truncate">{tr('ui.account.version')}{' '}{date || version}</span><span className="font-mono">{commit}</span></div></>}</Release>
      </Menu>
    </>
  )
}
