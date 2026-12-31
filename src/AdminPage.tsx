import { date, locale, num, tr } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { CircleCheck, CircleHelp, DatabaseBackup, HardDrive, Mail, MemoryStick, Rocket, RotateCw, Server, TriangleAlert, X } from 'lucide-react'
import { SettingsGroup, SettingsRow, Tile, btnPlain, btnPrimary, input } from './ui'
import { useProd, type ProdEvent, type ProdState, type Space } from './prod'
import { api } from './sync'

/**
 * «Админка»: the server's own, above every organization.
 * How the server is doing and who may sign in with
 * Google here. Only the server's admins (SDLC_ADMINS) see it; the server checks it again.
 */
type Entry = { email: string; joined: boolean; admin?: boolean }
const said = (e: unknown) => e instanceof Error ? e.message : tr('ui.admin_page.no_connection_to_the_server')

export function AdminPage() {
  const [list, setList] = useState<Entry[] | null>(null)
  const [email, setEmail] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api<Entry[]>('/api/admin/access').then(setList, e => setErr(said(e))) }, [])
  const run = async (f: () => Promise<Entry[]>) => { setErr(''); setBusy(true); try { setList(await f()); return true } catch (e) { setErr(said(e)); return false } finally { setBusy(false) } }
  return (
    <div className="page-read space-y-8">
      <Health />
      <SettingsGroup title={tr('ui.admin_page.who_can_sign_in')} footer={tr('ui.admin_page.sign_in_is_through_google')}>
        {list?.map(u => (
          <SettingsRow key={u.email} lead={<span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-white/[0.07] text-zinc-400"><Mail className="h-3.5 w-3.5" /></span>}
            label={u.email} hint={u.admin ? tr('ui.admin_page.administrator') : u.joined ? tr('ui.admin_page.has_signed_in') : tr('ui.admin_page.not_signed_in_yet')}>
            {!u.admin && <button title={tr('ui.admin_page.revoke_access')} aria-label={tr('ui.admin_page.revoke_access_2', { email: u.email })} disabled={busy} className={btnPlain}
              onClick={() => void run(() => api<Entry[]>(`/api/admin/access/${encodeURIComponent(u.email)}`, undefined, 'DELETE'))}><X className="h-3.5 w-3.5" /></button>}
          </SettingsRow>
        ))}
        <form className="mx-3 flex flex-wrap items-center gap-2 py-2.5" onSubmit={async e => { e.preventDefault(); if (email.trim() && await run(() => api<Entry[]>('/api/admin/access', { email: email.trim() }))) setEmail('') }}>
          <input value={email} onChange={e => setEmail(e.target.value)} type="email" aria-label={tr('ui.admin_page.google_email')} placeholder={tr('ui.admin_page.google_email')} className={`${input} !w-auto min-w-[160px] flex-1`} />
          <button disabled={busy || !email.trim()} className={btnPrimary}>{tr('ui.admin_page.let_in')}</button>
        </form>
        {err && <div role="alert" className="mx-3 pb-2.5 text-xs text-rose-400">{err}</div>}
      </SettingsGroup>
    </div>
  )
}

/** How a thing is, in a glyph and a word: what could not be read is amber, never green. */
function Verdict({ look, children }: { look: 'ok' | 'bad' | 'unknown'; children?: string }) {
  const Icon = look === 'ok' ? CircleCheck : look === 'bad' ? TriangleAlert : CircleHelp
  return <span className={`flex items-center justify-end gap-1.5 text-sm ${look === 'bad' ? 'font-medium text-rose-400' : look === 'ok' ? 'text-zinc-400' : 'text-amber-300'}`}>
    <Icon className={`h-3.5 w-3.5 shrink-0 ${look === 'ok' ? 'text-emerald-400' : ''}`} />{look === 'unknown' ? tr('ui.admin_page.unknown') : children}</span>
}
const Glyph = ({ bad, children }: { bad?: boolean; children: ReactNode }) =>
  <Tile size={30} corner="lg" color={bad ? 'var(--color-rose-500)' : 'color-mix(in srgb, var(--color-zinc-500) 55%, transparent)'}>{children}</Tile>

const time = (t: number) => date(t, { hour: '2-digit', minute: '2-digit' })
const daysAgo = (t: number) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400_000)
const day = (t: number) => date(t, { day: 'numeric', month: 'long' })
const when = (t: number) => `${[tr('ui.admin_page.today'), tr('ui.admin_page.yesterday')][daysAgo(t)] ?? day(t)}, ${time(t)}`
/** «6 с», or in full «5 часов». */
const lasted = (ms: number, unitDisplay: 'long' | 'short') => {
  const [n, unit] = ms < 60_000 ? [ms / 1000, 'second'] : ms < 3600_000 ? [ms / 60_000, 'minute'] : [ms / 3600_000, 'hour']
  return new Intl.NumberFormat(locale(), { style: 'unit', unit: unit as string, unitDisplay }).format(Math.max(1, Math.floor(n as number)))
}
const since = (t: number) => daysAgo(t) === 0 ? tr('ui.admin_page.since', { t: time(t), now: lasted(Date.now() - t, 'long') }) : daysAgo(t) === 1 ? tr('ui.admin_page.since_yesterday', { t: time(t) }) : tr('ui.admin_page.since_2', { t: day(t), t2: time(t) })
const gb = (n: number) => num(n / 2 ** 30, { maximumFractionDigits: n < 10 * 2 ** 30 ? 1 : 0 })

function SpaceRow({ icon, label, space, low }: { icon: ReactNode; label: string; space?: Space | null; low: string }) {
  return (
    <SettingsRow lead={<Glyph bad={space?.bad}>{icon}</Glyph>} label={label} hint={space ? tr('ui.admin_page.of_gb_free', { free: gb(space.free), total: gb(space.total) }) : undefined}>
      <span className="flex items-center gap-4">
        {space && <span className="h-[3px] w-28 overflow-hidden rounded-full bg-white/10 max-sm:hidden"><span className={`block h-full rounded-full ${space.bad ? 'bg-rose-400' : 'bg-violet-400'}`} style={{ width: `${100 - space.free / space.total * 100}%` }} /></span>}
        <span className="sm:w-32"><Verdict look={!space ? 'unknown' : space.bad ? 'bad' : 'ok'}>{space?.bad ? low : tr('ui.admin_page.enough')}</Verdict></span>
      </span>
    </SettingsRow>
  )
}

const COPY = { ok: tr('ui.admin_page.intact'), old: tr('ui.admin_page.out_of_date'), none: tr('ui.admin_page.no_copies'), failed: tr('ui.admin_page.not_made'), damaged: tr('ui.admin_page.damaged') }
/** systemd's $SERVICE_RESULT, and `power`: the server went down without a word. */
const WHY: Record<string, string> = { 'oom-kill': tr('ui.admin_page.out_of_memory'), 'exit-code': tr('ui.admin_page.program_error'), signal: tr('ui.admin_page.process_killed'), 'core-dump': tr('ui.admin_page.process_crashed'), timeout: tr('ui.admin_page.did_not_respond_in_time'), power: tr('ui.admin_page.shut_down_suddenly') }
/** The reasons the backup script writes into `failed.log` (server/prod.ts). */
const WHY_COPY: Record<string, string> = { space: tr('ui.admin_page.no_disk_space'), damaged: tr('ui.admin_page.database_damaged') }
function eventText(e: ProdEvent): [string, string?] {
  const why = e.what ?? ''
  if (e.kind === 'release') return [tr('ui.admin_page.release', { why })]
  if (e.kind === 'restart') return [tr('ui.admin_page.restart')]
  if (e.kind === 'copy') return [tr('ui.admin_page.nightly_backup_was_not_made'), WHY_COPY[why]]
  return [WHY[why] ? tr('ui.admin_page.failure', { WHY: WHY[why] }) : tr('ui.admin_page.failure_2'), e.back === undefined ? undefined : tr('ui.admin_page.back_up_in', { back: lasted(e.back, 'short') })]
}

function Health() {
  const asked = useProd()
  if (asked === undefined) return null
  const s: Partial<ProdState> = asked ?? {}, copy = s.copy
  return (
    <>
      <SettingsGroup title={tr('ui.admin_page.status')}>
        <SettingsRow lead={<Glyph><Server /></Glyph>} label={tr('ui.admin_page.server')} hint={s.since ? since(s.since) : undefined}><Verdict look={asked ? 'ok' : 'unknown'}>{tr('ui.admin_page.running')}</Verdict></SettingsRow>
        <SpaceRow icon={<HardDrive />} label={tr('ui.admin_page.disk')} space={s.disk} low={tr('ui.admin_page.low_space')} />
        <SpaceRow icon={<MemoryStick />} label={tr('ui.admin_page.memory')} space={s.memory} low={tr('shared.admin_page.low')} />
        <SettingsRow lead={<Glyph bad={!!copy && copy.state !== 'ok'}><DatabaseBackup /></Glyph>} label={tr('ui.admin_page.nightly_backup')} hint={copy?.at ? copy.state === 'ok' ? when(copy.at) : tr('ui.admin_page.latest', { copyAt: when(copy.at).toLowerCase() }) : undefined}>
          <Verdict look={!copy ? 'unknown' : copy.state === 'ok' ? 'ok' : 'bad'}>{copy ? COPY[copy.state] : undefined}</Verdict>
        </SettingsRow>
      </SettingsGroup>
      {s.events?.length !== 0 && <SettingsGroup title={tr('ui.admin_page.failures_and_restarts')}>
        {s.events?.map(e => { const [label, more] = eventText(e); return (
          <SettingsRow key={`${e.at}${e.kind}`} lead={<Glyph bad={e.bad}>{e.bad ? <TriangleAlert /> : e.kind === 'release' ? <Rocket /> : <RotateCw />}</Glyph>} label={label} hint={more ? `${when(e.at)} · ${more}` : when(e.at)} />
        ) }) ?? <div className="mx-3 flex py-2.5"><Verdict look="unknown" /></div>}
      </SettingsGroup>}
    </>
  )
}
