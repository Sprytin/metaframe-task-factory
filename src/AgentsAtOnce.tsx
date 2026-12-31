import { quoted, tr } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, ChevronUp, GripVertical } from 'lucide-react'
import { useLive as useLiveQuery } from './live'
import { db, type Flow } from './db'
import { TURN, TURN_NAME, placesOf, takes, type Turn } from './queue'
import { onPlaces, openPlaces } from './places'
import { useDismiss, usePlacement } from './popover'
import { useReorder } from './reorder'
import { Segmented, Stepper } from './ui'

const arrow = 'grid h-8 w-8 place-items-center rounded-md text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-100 disabled:opacity-25'

/**
 * «Работают агенты: 2 из 4» over a cycle, and under it how the cycle takes its tasks: by default, or by hand with its own number
 * and order; the pools that give it its places.
 */
export function AgentsAtOnce({ flow, orgId, running }: { flow: Flow; orgId?: string; running: number }) {
  const places = useLiveQuery(async () => orgId ? placesOf(flow, ...await Promise.all([
    db.agents.where('orgId').equals(orgId).toArray(), db.pools.where('orgId').equals(orgId).toArray(), db.subscriptions.where('orgId').equals(orgId).toArray()])) : [], [orgId, flow]) ?? []
  const given = places.reduce((n, p) => n + p.slots, 0), most = given || 99
  const { manual, turn, parallel } = takes(flow), of = parallel ? Math.min(parallel, most) : given
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null)
  const pos = usePlacement(open, btn, pop, 280)
  useDismiss(open, () => setOpen(false), [btn, pop])
  useEffect(() => onPlaces(id => { if (id !== flow.id) return false; setOpen(true); return true }), [flow.id])
  // all the places there are is no limit of its own: a bigger pool then gives the cycle more by itself
  const set = (c: Pick<Flow, 'manual' | 'turn' | 'parallel'>) => void db.flows.update(flow.id, { manual: true, ...c, updatedAt: Date.now() })
  const reorder = useReorder('turn', turn.map(id => ({ id })), ids => set({ turn: ids as Turn[] }))
  const move = (i: number, by: number) => { const ids = [...turn]; ids.splice(i + by, 0, ...ids.splice(i, 1)); set({ turn: ids }) }
  return (
    <>
      <button ref={btn} onClick={() => setOpen(o => !o)} aria-expanded={open} className={`-ml-2 flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 hover:bg-white/[0.07] ${open ? 'bg-white/10' : ''}`}>
        <span className={`h-2 w-2 rounded-full ${running ? 'bg-sky-400 shadow-[0_0_0_3px_rgba(100,210,255,.18)]' : 'bg-zinc-600'}`} />
        <span>{tr('ui.agents_at_once.agents_working')}{' '}<span className="tabular-nums text-zinc-200">{running}{of ? tr('ui.agents_at_once.of', { of }) : ''}</span></span>
        <ChevronDown className="h-3 w-3 text-zinc-500" />
      </button>
      {open && createPortal(
        <div ref={pop} role="dialog" aria-label={tr('ui.agents_at_once.how_the_cycle_takes_tasks')} className="popover anim-pop fixed z-[100] w-[280px] rounded-xl p-3 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
          style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
          <Segmented value={manual ? 'manual' : 'default'} onChange={v => set({ manual: v === 'manual' })} options={[['default', tr('ui.agents_at_once.default')], ['manual', tr('ui.agents_at_once.manually')]]} />
          {!manual ? <div className="mt-2.5 text-sm text-zinc-300">{tr('ui.agents_at_once.those_closer_to_the_end')}</div> : <>
            <div className="mt-2.5 flex items-center justify-between gap-3 text-sm text-zinc-100">{tr('ui.agents_at_once.at_once_in_the_cycle')}<Stepper value={of || most} max={most} onChange={n => set({ parallel: n >= most ? undefined : n })} /></div>
            <div className="mt-2.5 flex h-7 items-center justify-between text-sm text-zinc-100">{tr('ui.agents_at_once.who_goes_first')}
              {(parallel || turn.some((r, i) => r !== TURN[i])) && <button onClick={() => set({ turn: undefined, parallel: undefined })} className="-mr-1.5 rounded-md px-1.5 py-1 text-xs text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100">{tr('ui.agents_at_once.reset')}</button>}
            </div>
            {turn.map((r, i) => (
              <div key={r} {...reorder.props(r)} data-turn={r} className={`relative -mx-1.5 flex h-8 items-center gap-1.5 rounded-md pl-1.5 text-sm text-zinc-300 hover:bg-white/[0.07] ${reorder.dim(r)}`}>
                <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-zinc-600" />
                <span className="min-w-0 flex-1 truncate">{TURN_NAME[r]}</span>
                <button disabled={!i} onClick={() => move(i, -1)} title={tr('ui.agents_at_once.move_up')} className={arrow}><ChevronUp className="h-3.5 w-3.5" /></button>
                <button disabled={i === turn.length - 1} onClick={() => move(i, 1)} title={tr('ui.agents_at_once.move_down')} className={`-ml-1.5 ${arrow}`}><ChevronDown className="h-3.5 w-3.5" /></button>
                {reorder.line(r)}
              </div>
            ))}
          </>}
          {places.length > 0 && <div className="mt-2 border-t-[0.5px] border-white/10 pt-1.5">
            {places.map(p => (
              <button key={p.id} onClick={() => { setOpen(false); openPlaces(p.id) }} className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm text-zinc-300 hover:bg-white/[0.07]">
                <span className="min-w-0 flex-1 truncate">{p.pool ? tr('shared.pm_tools.pool') : tr('shared.pm_tools.subscription')}{' '}{quoted(p.name)}</span><span className="tabular-nums text-zinc-400">{p.slots}</span><ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
              </button>
            ))}
          </div>}
        </div>, document.body)}
    </>
  )
}
