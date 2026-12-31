import { date, tr } from './i18n'
import { useRef, useState } from 'react'
import { CircleAlert, CreditCard } from 'lucide-react'
import { db, hasSignIn, type Secret, type Subscription } from './db'
import { useLive } from './live'
import { byOrder } from './reorder'
import { Tile } from './ui'
import { defaultSubEmoji, emojiIcon } from './emoji'
import { Line, Menu, item } from './identity'
import { planStop, spentUntil } from './queue'
export { spentUntil } from './queue'

const MIN = 60_000, H = 60 * MIN, D = 24 * H

export function until(t?: number) {
  if (!t) return ''
  const left = t - Date.now()
  if (left <= 0) return tr('ui.limits.now')
  if (left < H) return tr('ui.limits.in_min', { round: Math.round(left / MIN) })
  if (left < D) return tr('ui.limits.in_h_min', { floor: Math.floor(left / H), floor2: Math.floor((left % H) / MIN) })
  return date(t, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })   // a date, not «через 5 дн»
}
/** The long window by its length: a week for paid plans, 30 days for a free ChatGPT one. */
export const longLabel = (s: Subscription) => s.limitWeekMins && s.limitWeekMins > 8 * 1440 ? tr('ui.limits.days', { n: Math.round(s.limitWeekMins / 1440) }) : tr('ui.limits.week')
/** An account of the demo organization nobody has signed in to: it shows made-up limits and reads as ready. */
export const isDemo = (s: Subscription) => !!s.demo && !s.configDir
/** Read from the account itself (zero tokens): at least one window came back. */
export const measuredOf = (s: Subscription) => !!s.usageAt && (s.limit5h != null || s.limitWeek != null)

/** «01:10» within a day, «20 дек, 17:55» further off. */
export const clock = (t: number) => date(t, t - Date.now() < D ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Percent left as the figure itself, a hairline bar under it, the refill time quiet below. */
function Meter({ label, value, resetAt }: { label: string; value: number; resetAt?: number }) {
  const tone = value > 20 ? 'bg-violet-400' : value > 10 ? 'bg-amber-300' : 'bg-rose-400'
  return (
    <div className="min-w-0">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums tracking-tight text-zinc-50">{value}<span className="ml-0.5 text-sm font-medium text-zinc-400">%</span><span className="ml-1.5 text-xs font-normal text-zinc-500">{tr('ui.pools.left')}</span></div>
      <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.max(2, value)}%` }} /></div>
      <div className="mt-1 truncate text-xs text-zinc-500">{resetAt ? tr('ui.limits.resets', { resetAt: until(resetAt) }) : ' '}</div>
    </div>
  )
}

/** What is left on a plan, as read from its account. */
export function Meters({ s }: { s: Subscription }) {
  if (s.provider === 'google') return <div className="text-xs text-zinc-500">{tr('ui.limits.google_limits_are_not_visible')}</div>   // nothing reads them yet
  if (!measuredOf(s) && s.own) return null   // what the program does not tell is not talked about
  if (!measuredOf(s)) return s.usageError
    ? <div className="line-clamp-2 text-xs text-rose-300" title={s.usageError}>{s.usageError}</div>
    : <div className="text-xs text-zinc-500">{tr('ui.subscriptions.reading_limits')}</div>
  const at = (t?: number) => isDemo(s) && t && t < Date.now() ? undefined : t   // nobody refreshes the made-up ones
  return (
    <div className="grid grid-cols-2 gap-4">
      {s.limit5h != null && <Meter label={tr('ui.subscriptions.5_hours')} value={s.limit5h} resetAt={at(s.reset5hAt)} />}
      {s.limitWeek != null && <Meter label={longLabel(s)} value={s.limitWeek} resetAt={at(s.resetWeekAt)} />}
    </div>
  )
}

/** Nobody has signed in to this account (or its sign-in ended): no run can use it. */
export const signedOut = (s: Subscription) => s.kind === 'plan' && !isDemo(s) && (!hasSignIn(s) || s.status === 'attention' || s.status === 'expired')
/** Signed in, or its key is in «Секреты»: a run can use this account. */
export const ready = (s: Subscription, secrets: Secret[]) => s.kind === 'api' ? secrets.some(x => x.name === s.secretName && x.set) : !signedOut(s)

const tone = (v: number) => v > 20 ? 'text-zinc-200' : v > 10 ? 'text-amber-300' : 'text-rose-400'
const bar = (v: number) => v > 20 ? 'bg-violet-400' : v > 10 ? 'bg-amber-300' : 'bg-rose-400'
const ring = (v: number) => v > 20 ? 'stroke-violet-400' : v > 10 ? 'stroke-amber-300' : 'stroke-rose-400'

/** «01:10» within a day, «пт 09:00» within the week, the date further off. */
const short = (t: number) => t - Date.now() < D ? clock(t)
  : date(t, t - Date.now() < 6 * D ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })

/** One window in a line: its name, a hairline, the percent left, when it refills. */
function Window({ label, value, resetAt }: { label: string; value: number; resetAt?: number }) {
  return (
    <div className="flex h-5 items-center gap-2 text-xs">
      <span className="w-12 shrink-0 text-zinc-500">{label}</span>
      <span className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/10"><span className={`block h-full rounded-full ${bar(value)}`} style={{ width: `${Math.max(3, value)}%` }} /></span>
      <span className={`w-9 shrink-0 text-right font-semibold tabular-nums ${tone(value)}`}>{value}%</span>
      <span className="w-[68px] shrink-0 truncate text-right tabular-nums text-zinc-500">{resetAt ? short(resetAt) : ''}</span>
    </div>
  )
}

/**
 * What is left on each plan, by the person in the sidebar (compact, in our design, «выезжать только при наведении
 * и клике, а не всегда висеть»): at rest a ring of the roomiest plan that can run beside the name (not the 2% of
 * one tight week); a hover or a press slides the plans up in the
 * usual menu, a plan two lines, its windows one line each.
 */
export function LimitsWidget({ orgId, onOpen, rail }: { orgId: string; onOpen: () => void; rail?: boolean }) {
  const subs = useLive(() => db.subscriptions.where('orgId').equals(orgId).filter(s => s.kind === 'plan' && s.provider !== 'google').toArray(), [orgId])?.sort(byOrder)
  const busy = useLive(() => db.runs.where('status').equals('running').filter(r => r.orgId === orgId).toArray()
    .then(l => l.reduce<Record<string, number>>((m, r) => (r.subscriptionId && (m[r.subscriptionId] = (m[r.subscriptionId] ?? 0) + 1), m), {})), [orgId]) ?? {}
  const [open, setOpen] = useState<false | 'hover' | 'press'>(false)
  const btn = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  if (!subs?.length) return null
  const left = (s: Subscription) => measuredOf(s) ? Math.min(s.limit5h ?? 100, s.limitWeek ?? 100) : undefined
  // what keeps runs off a plan, in the order «Подписки» says it (a refusal such as an unpaid bill first)
  const state = (s: Subscription) => {
    const stop = planStop(s, clock)
    return s.refusal && stop ? { text: stop.text, cls: stop.warn ? 'text-amber-300' : 'text-rose-400', stop: true }
      : signedOut(s) ? { text: tr('events.accounts.not_signed_in'), cls: 'text-amber-300', stop: true }
      : stop ? { text: stop.text, cls: 'text-rose-400', stop: true }
      : busy[s.id] ? { text: tr('ui.limits.at_work', { busy: busy[s.id] }), cls: 'text-emerald-400', stop: false } : null
  }
  // a plan that cannot run at all (an unpaid bill, no sign-in) is told apart by a dot, not as «0%»: its percent says nothing about
  // the others, and it would sit there for good; an exhausted window is a real 0% and counts
  const stopped = subs.filter(s => state(s)?.stop && !spentUntil(s)), working = subs.filter(s => !stopped.includes(s))
  const best = working.map(s => ({ s, v: left(s) ?? -1 })).sort((a, b) => b.v - a.v)[0]   // the best of them; -1 is unmeasured
  const v = best ? Math.max(0, best.v) : 0, R = 7, C = 2 * Math.PI * R
  const title = [best && `${best.s.name}: ${best.v < 0 ? '—' : `${best.v}%`}`, ...stopped.map(s => `${s.name}: ${state(s)!.text}`)].filter(Boolean).join('\n')
  const hover = (on: boolean) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(o => on ? o || 'hover' : o === 'hover' ? false : o), on ? 120 : 220) }
  return (
    <>
      <button ref={btn} onClick={() => setOpen(o => o === 'press' ? false : 'press')} onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}
        aria-haspopup="menu" aria-expanded={!!open} aria-label={tr('ui.limits.limits_left')} title={title}
        className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg ${rail ? 'mb-1 w-9 justify-center' : 'px-1.5'} ${open ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`}>
        {!best ? <CircleAlert className="h-4 w-4 text-rose-400" />
          : <span className="relative">
              <svg width={18} height={18} className="block -rotate-90"><circle cx={9} cy={9} r={R} fill="none" strokeWidth={2} className="stroke-white/15" />
                {best.v >= 0 && <circle cx={9} cy={9} r={R} fill="none" strokeWidth={2} strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(0.04, v / 100))} className={ring(v)} />}</svg>
              {stopped.length > 0 && <span data-stopped className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-[var(--pane)]" />}
            </span>}
        {!rail && best && <span className={`text-xs font-semibold tabular-nums ${best.v < 0 ? 'text-zinc-500' : tone(v)}`}>{best.v < 0 ? '—' : `${v}%`}</span>}
      </button>
      <Menu anchor={btn} open={!!open} onClose={() => setOpen(false)} label={tr('ui.limits.limits_left')} wide>
        <div onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
          {subs.map((s, i) => {
            const I = emojiIcon(s.icon ?? defaultSubEmoji(s.provider, s.kind)), st = state(s)
            return (
              <div key={s.id} className={`px-2 py-1.5 ${i ? 'mt-0.5' : ''}`}>
                <div className="mb-1 flex items-center gap-2"><Tile color="" size={18}><I /></Tile><span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100">{s.name}</span>{st && <span className={`shrink-0 text-xs ${st.cls}`}>{st.text}</span>}</div>
                {signedOut(s) ? <div className="text-xs text-zinc-500">{tr('ui.limits.agents_are_waiting_for_a')}</div>
                  : !measuredOf(s) ? <div className="truncate text-xs text-zinc-500">{s.usageError ?? tr('ui.subscriptions.reading_limits')}</div>
                  : <>{s.limit5h != null && <Window label={tr('ui.limits.5_h')} value={s.limit5h} resetAt={s.reset5hAt} />}{s.limitWeek != null && <Window label={longLabel(s)} value={s.limitWeek} resetAt={s.resetWeekAt} />}</>}
              </div>
            )
          })}
          <Line />
          <button role="menuitem" className={item} onClick={() => { setOpen(false); onOpen() }}><CreditCard />{tr('ui.app.subscriptions')}</button>
        </div>
      </Menu>
    </>
  )
}
