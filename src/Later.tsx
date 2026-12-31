import { tr } from './i18n'
import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, Clock, Moon, Sunrise } from 'lucide-react'
import type { Flow, Task } from './db'
import { api } from './sync'
import { next, tomorrow, wall, whenWords } from './start-at'
import { canStart } from './RunButton'
import { usePlacement, useDismiss } from './popover'
import { btnPlain, btnPrimary, iconBtn, input, menuItem, popBox } from './ui'

const put = (task: Task, at: number | null) => api(`/api/tasks/${task.id}/later`, { at })

/** The capsule itself opens the browser's calendar or clock, so its small sign is not needed. */
const pick = 'text-center [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:hidden'
const showPicker = (e: React.MouseEvent<HTMLInputElement>) => { try { e.currentTarget.showPicker() } catch { /* typed by hand there */ } }

/** «Запустить позже»: an hour, a night, a morning or a time of one's own. Times are on this browser's clock. */
function LaterMenu({ task, className, children }: { task: Task; className: string; children: ReactNode }) {
  const [open, setOpen] = useState<'menu' | 'own'>()
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={btn} type="button" title={task.startAt ? tr('ui.later.change_start_time') : tr('ui.later.start_later')} aria-haspopup="menu" aria-expanded={!!open} onClick={() => setOpen(o => o ? undefined : 'menu')}
        className={`${className} ${open ? 'bg-white/[0.08] text-zinc-100' : ''}`}>{children}</button>
      {open && <LaterPop key={open} own={open === 'own'} task={task} btn={btn} onOwn={() => setOpen('own')} onClose={() => setOpen(undefined)} />}
    </>
  )
}

function LaterPop({ task, own, btn, onOwn, onClose }: { task: Task; own: boolean; btn: React.RefObject<HTMLButtonElement | null>; onOwn: () => void; onClose: () => void }) {
  const pop = useRef<HTMLDivElement>(null)
  const pos = usePlacement(true, btn, pop, 0, 'center')
  useDismiss(true, onClose, [btn, pop])
  const [now] = useState(Date.now), [first] = useState(() => wall(task.startAt?.at ?? now + 3_600_000).split(' '))
  const [day, setDay] = useState(first[0]), [time, setTime] = useState(first[1])
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const go = async (at: number) => {
    setBusy(true); setError('')
    try { await put(task, at); onClose() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const items: Array<[string, ReactNode, number]> = [[tr('ui.later.in_an_hour'), <Clock />, now + 3_600_000], [tr('ui.later.tonight'), <Moon />, next('01:00', now)],
    [tr('ui.later.tomorrow_morning'), <Sunrise />, tomorrow('09:00', now)]]
  return createPortal(
    <div ref={pop} className={`${popBox} w-64`} onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
      {own ? (
        <form className="grid grid-cols-1 gap-2 p-1" onSubmit={e => { e.preventDefault(); void go(new Date(`${day}T${time}`).getTime()) }}>
          <div className="flex gap-2">
            <input type="date" required aria-label={tr('ui.later.day')} min={wall(now).slice(0, 10)} value={day} onChange={e => { setDay(e.target.value); setError('') }} className={`${input} min-w-0 flex-[5] ${pick}`} onClick={showPicker} />
            <input type="time" required aria-label={tr('ui.board.time')} value={time} onChange={e => { setTime(e.target.value); setError('') }} className={`${input} min-w-0 flex-[4] ${pick}`} onClick={showPicker} />
          </div>
          <button disabled={busy} className={`${btnPrimary} justify-center`}>{tr('ui.later.start_later')}</button>
        </form>
      ) : <>
        {items.map(([label, icon, at]) => (
          <button key={label} type="button" disabled={busy} onClick={() => void go(at)} className={`${menuItem} text-zinc-100`}>
            <span className="grid w-4 place-items-center [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>{label}<span className="ml-auto text-xs tabular-nums text-zinc-400">{wall(at).slice(11)}</span>
          </button>
        ))}
        <button type="button" onClick={onOwn} className={`${menuItem} text-zinc-100`}><span className="grid w-4 place-items-center"><CalendarDays className="h-3.5 w-3.5" /></span>{tr('ui.later.own_time')}</button>
      </>}
      {error && <div role="alert" className="whitespace-normal px-2 py-1 text-xs text-rose-300">{error}</div>}
    </div>,
    document.body,
  )
}

/** The clock beside «Запустить»; a task already put off has its time under the title instead. */
export const LaterButton = ({ task, flow }: { task: Task; flow: Flow }) => task.startAt || task.agentRun || !canStart(task, flow) ? null
  : <LaterMenu task={task} className={iconBtn}><Clock className="h-4 w-4" /></LaterMenu>

/** When the task starts, under its title, with what can be done about it. */
export function LaterLine({ task, now }: { task: Task; now: number }) {
  const [error, setError] = useState('')
  if (!task.startAt) return null
  return (
    <div data-later className="flex min-h-11 flex-wrap items-center gap-x-2 rounded-xl bg-white/[0.04] px-3 py-1.5 text-sm text-zinc-100 ring-[0.5px] ring-white/[0.08]">
      <Clock className="h-4 w-4 shrink-0 text-violet-300" /><span className="mr-auto">{tr('ui.later.starts')}{' '}{whenWords(task.startAt.at, now)}</span>
      {error && <span role="alert" className="text-xs text-rose-300">{error}</span>}
      <span className="flex"><LaterMenu task={task} className={btnPlain}>{tr('ui.account.change')}</LaterMenu>
        <button type="button" className={btnPlain} onClick={() => { setError(''); put(task, null).catch(e => setError((e as Error).message)) }}>{tr('ui.later.cancel')}</button></span>
    </div>
  )
}

/** The same on a card. */
export function LaterMark({ at, now }: { at: number; now: number }) {
  const s = whenWords(at, now)
  return <span title={tr('ui.later.will_start_by_itself')} className="flex min-w-0 items-center gap-1 text-violet-300"><Clock className="h-3 w-3 shrink-0" /><span className="truncate tabular-nums">{s[0].toUpperCase() + s.slice(1)}</span></span>
}
