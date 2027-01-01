import { date, tr } from './i18n'
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Task } from './db'
import { countReturns, metrics, periods, type Measured } from './metrics'
import { useTaskRef } from './taskpage'
import { fmtPrice } from './taskui'
import { SectionHead } from './ui'

const DAYS = 14, SHOWN = 5
type Name = 'done' | 'clean' | 'asked' | 'price' | 'broken'

/** How well the project's work goes: five numbers beside those of the days before; a press on one lists the tasks behind it. */
export function ProjectMetrics({ tasks }: { tasks: Task[] }) {
  const ref = useTaskRef(), [open, setOpen] = useState<Name>()
  // only the runs that sent work back: all of them are tens of megabytes
  const runs = useLiveQuery(() => db.runs.where('status').equals('returned').toArray(), [])
  const [now, was] = useMemo(() => periods(Date.now(), DAYS).map(([a, b]) => metrics(tasks, countReturns(runs ?? []), a, b)), [tasks, runs])
  if (!runs || !now.done.length && !was.done.length) return null
  const pct = (n: number | null) => n === null ? null : `${n}%`, usd = (n: number | null) => n === null ? null : fmtPrice(n)
  const tiles: Array<[Name, string, string | null, string | null]> = [
    ['done', tr('ui.metrics.done'), String(now.done.length), String(was.done.length)],
    ['clean', tr('ui.metrics.clean'), pct(now.clean), pct(was.clean)],
    ['asked', tr('ui.metrics.asked'), pct(now.askedShare), pct(was.askedShare)],
    ['price', tr('ui.metrics.price'), usd(now.price), usd(was.price)],
    ['broken', tr('ui.metrics.broken'), pct(now.brokenShare), pct(was.brokenShare)],
  ]
  const lists: Record<Name, [string, Measured<Task>[], (d: Measured<Task>) => number, (d: Measured<Task>) => string]> = {
    done: [tr('ui.metrics.list_done'), now.done, d => d.at, d => date(d.at, { day: 'numeric', month: 'short' })],
    clean: [tr('ui.metrics.list_clean'), now.back, d => d.returns, d => tr('ui.metrics.returns', { n: d.returns })],
    asked: [tr('ui.metrics.list_asked'), now.asked, d => d.questions, d => tr('ui.metrics.questions', { n: d.questions })],
    price: [tr('ui.metrics.list_price'), now.done, d => d.task.costUsd, () => ''],
    broken: [tr('ui.metrics.list_broken'), now.broken, d => d.at, d => tr('ui.metrics.fixed_by', { key: ref(d.fixedBy!) })],
  }
  const [title, all, by, note] = lists[open ?? 'done']
  const rows = open ? [...all].sort((a, b) => by(b) - by(a)).slice(0, SHOWN) : []
  return (
    <section>
      <SectionHead title={tr('ui.metrics.title', { days: DAYS })} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {tiles.map(([k, label, value, before]) => (
          <button key={k} aria-pressed={open === k} onClick={() => setOpen(open === k ? undefined : k)}
            className={`rounded-2xl bg-[var(--card)] px-4 pb-3.5 pt-3 text-left hover:bg-[var(--card-hover)] max-sm:last:col-span-2 ${open === k ? 'outline-1 -outline-offset-1 outline-white/40' : ''}`}>
            <div className="truncate text-xs text-zinc-400" title={label}>{label}</div>
            <div className="mt-1.5 text-xl font-semibold tabular-nums leading-none text-zinc-50">{value ?? '—'}</div>
            <div className="mt-2 text-xs tabular-nums text-zinc-400">{value === null ? tr('ui.metrics.no_data') : before === null ? '\u00a0' : tr('ui.metrics.was', { was: before })}</div>
          </button>
        ))}
      </div>
      {open && (
        <div className="mt-3 rounded-2xl bg-[var(--card)] px-4 py-3">
          <div className="pb-2 text-xs text-zinc-400">{title}</div>
          {rows.map(d => (
            <button key={d.task.id} onClick={() => { location.hash = `#/task/${ref(d.task)}` }}
              className="flex w-full items-center gap-x-4 gap-y-0.5 border-t-[0.5px] border-white/[0.07] py-2 text-left text-sm hover:bg-white/[0.04] max-sm:flex-wrap">
              <span className="w-16 shrink-0 text-xs tabular-nums text-zinc-400">{ref(d.task)}</span>
              <span className="min-w-0 flex-1 truncate text-zinc-50 max-sm:order-first max-sm:basis-full">{d.task.title}</span>
              <span className="shrink-0 text-xs tabular-nums text-zinc-400 max-sm:ml-auto">{note(d)}</span>
              <span className="w-16 shrink-0 text-right text-xs tabular-nums text-zinc-400">{fmtPrice(d.task.costUsd, d.task.priceUnknown)}</span>
            </button>
          ))}
          {!rows.length && <div className="border-t-[0.5px] border-white/[0.07] pt-2 text-sm text-zinc-400">{tr('ui.project_home.no_tasks')}</div>}
        </div>
      )}
    </section>
  )
}
