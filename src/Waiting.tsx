import { date, quoted, said, tr } from './i18n'
import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { SignInDialog } from './SignIn'
import { useMe } from './me'
import type { QueueWait } from './taskui'
import { openAgent, openPlaces } from './places'
import { RunHere, connectAction } from './runtime'

const clock = (ms: number) => date(ms, { ...(ms - Date.now() > 20 * 3600_000 ? { day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' })

/** Why a run has not started, in a few words: the one wording for the thread, the card and the task's head. */
export function waitWords(w: QueueWait, sub?: string, pool?: string): string {
  const s = sub ? ` ${quoted(sub)}` : '', of = tr('ui.waiting.of', { busy: w.busy, of: w.of }), on = w.runtime ?? tr('ui.waiting.runtime')
  switch (w.reason) {
    case 'login': return sub ? tr('ui.waiting.not_signed_in_to', { s }) : tr('ui.waiting.not_signed_in_to_the')
    case 'key': return tr('ui.waiting.no_key', { sub: !!(sub), s: (sub) ? s : '' })
    case 'limit': return tr('ui.waiting.limit_used_up', { s, until: !!(w.until), until2: (w.until) ? clock(w.until) : '' })
    case 'none': return tr('ui.waiting.no_subscription')
    case 'unset': return tr('ui.waiting.no_subscription_chosen')
    case 'engine': return tr('ui.waiting.no_suitable_subscription')
    // a place to free up: the number that holds it
    case 'cycle': return tr('ui.waiting.already_in_the_cycle', { of })
    case 'slots': return tr('ui.waiting.all_places_of_the_pool', { of, pool: pool ? ` ${quoted(pool)}` : '' })
    case 'sub': return tr('ui.waiting.all_places_of_the_subscription', { of, s })
    case 'server': return tr('ui.waiting.server_busy', { of })
    case 'runtime': return tr('ui.waiting.all_places_of_the_runtime', { of, runtime: w.runtime ? ` ${quoted(w.runtime)}` : '' })
    case 'offline': return tr('ui.waiting.waiting_is_offline', { on })
    case 'paused': return tr('ui.waiting.waiting_is_paused', { on })
    case 'gone': return tr('ui.waiting.the_agents_runtime_is_disconnected')
    case 'nogit': return tr('ui.waiting.waiting_has_no_git', { on })
    case 'noengine': return tr('ui.waiting.waiting_has_no_engine', { on })
    case 'nologin': return tr('ui.waiting.waiting_is_not_signed_in', { on })
    case 'noserver': return tr('ui.waiting.a_runtime_is_needed')
    case 'cloud': return tr('events.runner.the_cloud_is_getting_ready')
    default: return w.kind === 'account' ? tr('ui.waiting.waiting_for_a_subscription') : tr('ui.waiting.waiting_for_an_agent')
  }
}

/** Another machine holds the task: it can be taken to this one. */
export const awayWait = (w: QueueWait) => ['offline', 'paused', 'gone', 'nogit', 'noengine', 'nologin'].includes(w.reason ?? '') || w.reason === 'limit' && !!w.runtimeId   // its own sign-in there is out of limit

const go = (view: string) => window.dispatchEvent(new CustomEvent('sdlc:view', { detail: view }))

/** A task in the queue: its turn, and the number that holds it, pressed to change it. */
function Turn({ w, words }: { w: QueueWait; words: string }) {
  const to = w.reason === 'cycle' ? w.flowId : w.reason === 'slots' ? w.poolId : w.reason === 'sub' ? w.subId : undefined
  return <span className="queue-text min-w-0 text-xs leading-[18px]">
    {w.place && <span className="block font-medium">{w.place === 1 ? tr('ui.tablo.next') : tr('ui.waiting.no_in_the_queue', { place: w.place })}</span>}
    {to ? <button type="button" title={tr('ui.account.change')} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); openPlaces(to, w.reason === 'cycle') }}
      className="text-left underline decoration-current/40 underline-offset-[3px] hover:decoration-current">{words}</button> : words}
  </span>
}

/** The reason and the one button that removes it: «Войти» signs in right here, the rest open the page where it is set. */
export function Waiting({ w, className = '' }: { w: QueueWait; className?: string }) {
  const sub = useLiveQuery(async () => w.subId ? await db.subscriptions.get(w.subId) : undefined, [w.subId])
  const pool = useLiveQuery(async () => w.reason === 'slots' && w.poolId ? await db.pools.get(w.poolId) : undefined, [w.reason, w.poolId])
  const [login, setLogin] = useState<{ id: string; name: string; provider: NonNullable<typeof sub>['provider'] } | null>(null)
  const own = !!useMe()?.own
  if (w.kind !== 'account') return <Turn w={w} words={waitWords(w, sub?.name, pool?.name)} />
  if (w.reason === 'cloud') return <span className={`queue-text text-xs ${className}`} title={said(w.note)}>{waitWords(w)}</span>   // it passes by itself
  const [label, act] = w.reason === 'login' && sub ? own ? [tr('ui.add_subscription.sign_in'), () => go('subs')] as const : [tr('ui.add_subscription.sign_in'), () => setLogin({ id: sub.id, name: sub.name, provider: sub.provider })] as const
    : w.reason === 'key' ? [tr('ui.cycle_needs.add_key'), () => go('secrets')] as const
    : w.reason === 'unset' ? [tr('ui.select.choose'), () => w.agent ? openAgent(w.agent) : go('agents')] as const
    : w.reason === 'noserver' ? [tr('ui.add_subscription.connect'), connectAction.onClick] as const   // agents run only on runtimes here: the way is to connect one
    : [w.reason === 'none' ? tr('ui.add_subscription.connect') : tr('ui.app.subscriptions'), () => go('subs')] as const
  return <>
    <span className={`inline-flex min-w-0 items-center gap-x-2 gap-y-1 ${awayWait(w) ? 'flex-wrap' : ''} text-xs text-amber-300 ${className}`} title={said(w.note)}>
      <span className="line-clamp-2 min-w-0">{waitWords(w, sub?.name, pool?.name)}</span>
      {awayWait(w) ? <RunHere tasks={w.tasks} className="wait-fix inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-px font-medium" />
        : <button type="button" onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); act() }} className="wait-fix shrink-0 rounded-full px-2 py-px font-medium">{label}</button>}
    </span>
    {/* the dialog's clicks stay its own: on a card they would drag or open the task */}
    {login && <span className="contents" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}><SignInDialog {...login} onClose={() => setLogin(null)} /></span>}
  </>
}
