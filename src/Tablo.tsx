import { tr } from './i18n'
import { stepLabel, workOf } from './stepTime'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpToLine, ChevronsRightLeft, Hourglass, Plus } from 'lucide-react'
import { db, type Flow, type StageNode, type Task } from './db'
import { useLive } from './live'
import { doingNow } from './receipt-state'
import { workerOf, type Person } from './people'
import { useMyId } from './who'
import { MachineIcon, lostWords } from './runtime'
import { Editable } from './Editable'
import { LaterMark } from './Later'
import { cardEdge, MarksTop, MarksUnder, StepAgent, type Marks } from './TaskMarks'
import { Waiting, waitWords } from './Waiting'
import { api } from './sync'
import { inTurn } from './queue'
import type { Line } from './carry'
import { FailLine, Time, assigneeOf, failure, liveActivity, long, personWhy, queueWait, taskId, waitsFor, type QueueWait } from './taskui'
import { OffBadge, RowButton, RowMenu, Tile } from './ui'

type Column = { id: string; step?: StageNode }
const MIN = 200, MAX = 360, THIN = 44, PAGE = 12, FEW = 6

/** A long column draws its cards a screenful at a time, as the scroll nears them: «Завершено» opened with 114 cards at
 *  once froze the board for a second and more. */
function Gradually({ items, children }: { items: Task[]; children: (t: Task) => React.ReactNode }) {
  const [n, setN] = useState(PAGE), end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = end.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setN(k => k + PAGE) }, { rootMargin: '600px 0px' })
    io.observe(el); return () => io.disconnect()
  }, [n, items.length])
  return <>{items.slice(0, n).map(children)}{n < items.length && <div ref={end} aria-hidden className="h-px" />}</>
}

/** The place a carried card would take, and what comes of it: the server says whether it would start now. */
function Slot({ id, n, top, height }: { id: string; n: number; top: number; height: number }) {
  const [says, setSays] = useState<string>()
  useEffect(() => {
    let on = true
    const ask = async () => {
      const { wait: w } = await api<{ wait?: QueueWait }>(`/api/tasks/${id}/turn`)
      return !w ? tr('ui.tablo.will_start_now') : w.kind === 'account' ? waitWords(w, w.subId && (await db.subscriptions.get(w.subId))?.name) : tr('ui.tablo.will_start_next')
    }
    ask().catch(e => (e as Error).message).then(s => { if (on) setSays(s) })
    return () => { on = false }
  }, [id])
  return <div data-opened role="status" style={{ top, height }} className="col-hot pointer-events-none absolute inset-x-card z-20 grid place-items-center rounded-xl px-node text-center text-sm text-zinc-100">{n > 1 ? `№ ${n}` : says}</div>
}

/**
 * «Табло»: the same steps in the same order. A step with nobody at work is a strip; the others say from the top down who waits for a person, who works and for
 * how long, and who is next, with the reason of the wait said once over the queue.
 */
export function Tablo({ columns, items, made, marksOf, flow, people, openId, over, heads, headOf, look, stepName, grab, onOpen, onNewTask }: {
  columns: Column[]; items: Task[]; made: string /* «task:step» of what the manager's last answer made or moved */; marksOf: (t: Task, step?: StageNode) => Marks; flow: Flow; people: Person[]; openId: string | null; over?: string
  heads: React.RefObject<HTMLDivElement | null>; headOf: (id: string, i: number, name?: string) => React.HTMLAttributes<HTMLElement>
  look: (c: Column) => { Icon: React.ElementType; color: string }; stepName: (c: Column, className: string) => React.ReactNode
  grab: (id: string, line?: Line & { onDrop: (at: number) => Promise<unknown> }) => (e: React.PointerEvent<HTMLDivElement>) => void; onOpen: (id: string) => void; onNewTask: (stepId?: string) => void
}) {
  const me = useMyId()
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t) }, [])
  // what the person opened or folded; else a column with cards stands open while the board has few, so that it never looks empty
  const [chosen, setChosen] = useState<Map<string, boolean>>(new Map())
  const opened = (id: string) => chosen.get(id) ?? (items.length <= FEW && items.some(t => t.stepId === id))
  const turn = (id: string) => setChosen(m => new Map(m).set(id, !opened(id)))
  // a card the manager has just made or moved is seen, not a number on a strip; «Завершено» stays as it is
  useEffect(() => { const cols = made.split(' ').map(x => x.split(':')[1]).filter(c => c && c !== 'done'); if (cols.length) setChosen(m => new Map([...m, ...cols.map(c => [c, true] as const)])) }, [made])
  const ids = items.filter(t => t.agentRun?.status === 'running').map(t => t.id)
  const runs = useLive(() => db.runs.where('status').equals('running').filter(r => ids.includes(r.taskId)).toArray(), [ids.join()]) ?? []
  const machines = useLive(() => db.runtimes.toArray(), []) ?? []
  const runOf = (t: Task) => runs.find(r => r.taskId === t.id)
  const began = (t: Task) => { const r = runOf(t); return r ? r.entries.at(-1)?.at ?? r.startedAt : t.sample ? t.updatedAt : now }
  const stood = (t: Task) => t.spent?.now?.whose === 'person' ? t.spent.now.since : t.log?.at(-1)?.at ?? t.updatedAt   // the last thing that happened to it left it waiting

  const root = useRef<HTMLDivElement>(null), [slot, setSlot] = useState<{ id: string; col: string; n: number; top: number; height: number } | null>(null)
  const [refused, setRefused] = useState<{ id: string; why: string }>()
  /** Puts a card in its turn, the next to start unless by a neighbour; refused, the card says why. */
  const put = (id: string, at: { before?: string; after?: string } = {}) => { setRefused(undefined); return api(`/api/tasks/${id}/turn`, at).catch(e => setRefused({ id, why: (e as Error).message })) }
  const saysNo = (t: Task) => refused?.id === t.id && <span title={refused.why} className="truncate text-rose-300">{refused.why}</span>
  // moved from the keyboard: the moved card may have lost the focus on its way
  const moved = useRef<string | null>(null)
  useEffect(() => {
    if (!moved.current || document.activeElement !== document.body) return
    root.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(moved.current)}"] > [data-row-button]`)?.focus()
  })
  /** Carries a card up to those at work or within `queue`, its own or, for a card nobody was to work, the column's. */
  const lift = (t: Task, queue: Task[], up: boolean) => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, col = el.closest<HTMLElement>('[data-drop]')!, list = () => [...col.querySelectorAll<HTMLElement>('[data-move]')]
    const rest = list().filter(x => x !== el), taskOf = (x?: HTMLElement) => queue.find(q => q.id === x?.dataset.task && q !== t)
    const first = rest.findIndex(taskOf), own = queue.length ? list().indexOf(el) : 0
    const after = (at: number) => taskOf(rest.slice(0, at).findLast(taskOf))
    const n = (at: number) => { const a = after(at); return a ? (queueWait(a)!.place ?? queue.indexOf(a) + 1) + (queue.includes(t) && queue.indexOf(t) < queue.indexOf(a) ? 0 : 1) : 1 }
    grab(t.id, { list, up, from: first < 0 ? own : first, to: first < 0 ? own : rest.findLastIndex(taskOf) + 1,
      onSlot: s => setSlot(s && { id: t.id, col: t.stepId, n: n(s.index), top: s.top, height: s.height }),
      onDrop: at => put(t.id, { after: after(at)?.id }) })(e)
  }

  const cols = columns.map(c => {
    // the newest on top in every part of a column; only the queue stands by its turn
    const here = items.filter(t => t.stepId === c.id).sort((a, b) => b.createdAt - a.createdAt), kind = c.step?.data.kind
    const run = here.filter(t => cardEdge(t, c.step) === 'run-edge')
    const queue = here.filter(t => !run.includes(t) && queueWait(t))
    const ask = here.filter(t => c.id !== 'done' && !run.includes(t) && !queue.includes(t) && (kind === 'human' || t.state === 'waiting' || failure(t)))
    const rest = here.filter(t => !run.includes(t) && !queue.includes(t) && !ask.includes(t))
    const busy = run.length + queue.length + ask.length > 0, agents = kind === 'step' && !!c.step?.data.agent
    // one reason is one queue: its tasks stand under it by their turn
    const queues = new Map<string, Task[]>()
    for (const t of queue) { const w = queueWait(t)!, k = [w.kind, w.reason, w.poolId, w.subId, w.runtime].join(); queues.set(k, [...queues.get(k) ?? [], t]) }
    for (const [k, l] of queues) queues.set(k, inTurn(l, () => 0, () => flow))   // one step, so nobody is closer to the end
    const folds = !agents && rest.length > 0 || !busy && !rest.length
    return { ...c, n: here.length, run, queue, queues: [...queues], ask, rest, folds, showRest: agents || opened(c.id), thin: folds && !busy && !opened(c.id) }
  })
  const style = { '--cols': cols.map(c => c.thin ? `${THIN}px` : `minmax(${MIN}px, ${MAX}px)`).join(' '),
    '--min': `${cols.reduce((w, c) => w + (c.thin ? THIN : MIN) + 12, 20)}px`, '--max': `${cols.reduce((w, c) => w + (c.thin ? THIN : MAX) + 12, 20)}px`,
    // what the manager's column was pulled over (`--pulled`, App) is scrolled to, not taken from the columns: laid out as beside the usual one.
    // Never past the columns' end, and not where they stand one under another anyway (42rem is @2xl)
    width: 'max(100%, min(100% + min(var(--pulled, 0px), max(0px, (100% + var(--pulled, 0px) - 42rem) * 999)), max(var(--max), 42rem)))' } as React.CSSProperties

  const row = (t: Task, step: StageNode | undefined, how: React.ReactNode, edge = cardEdge(t, step), own: React.HTMLAttributes<HTMLDivElement> = {}, keys?: string) => {
    const marks = marksOf(t, step)
    return <div key={t.id} data-task={t.id} onPointerDown={grab(t.id)} onClick={() => onOpen(t.id)} {...own}
      className={`task-row task-glass ${edge} group relative grid cursor-default select-none grid-cols-1 gap-menu rounded-xl p-node ${t.id === openId ? 'is-open' : ''}`}>
      {edge === 'run-edge' && <i aria-hidden className="run-light" />}
      <RowButton label={`${taskId(marks.project, t)} ${t.title}`} keys={keys} />
      <MarksTop {...marks} edge={edge} tablo />
      <Editable value={t.title} to={`task:${t.id}`} onSave={v => db.tasks.update(t.id, { title: v, updatedAt: Date.now() })}
        className="line-clamp-2 text-sm text-zinc-200" />
      <MarksUnder {...marks}>{how}</MarksUnder>
    </div>
  }
  const asked = (t: Task, step?: StageNode) => {
    const why = failure(t), mine = (waitsFor(t, step, people) ?? assigneeOf(t, step, people)) === me
    return row(t, step, why ? <FailLine t={t} why={why} brief />
      : t.startAt ? <LaterMark at={t.startAt.at} now={now} /> : <Time of="person" plain title={personWhy(t, flow)}>{mine ? tr('ui.tablo.waiting_for_you') : tr('ui.tablo.waiting_for_an_answer')} · {long(now - stood(t))}</Time>)
  }
  const worked = (t: Task, step?: StageNode) => {
    const r = runOf(t), guest = t.agentRun?.call?.agent, time = guest ? undefined : t.stepTime
    const doing = `${r ? doingNow(r) : t.sample ? liveActivity(t, step?.data.skill) : tr('ui.tablo.starting')}…`
    const on = machines.find(m => m.id === t.agentRun?.runtimeId), mark = on && <MachineIcon r={on} className="mr-1 inline h-3 w-3 align-[-2px]" />
    if (on && !on.online) return row(t, step, <span title={on.name} className="truncate tabular-nums text-amber-300">{mark}{lostWords(on.seenAt, now)}</span>, 'lost-edge')
    const spent = time?.active ? stepLabel(workOf(time, now), time.eta) : long(now - began(t))
    return row(t, step, <Time of="agent" plain title={tr('ui.tablo.guest_answering_in_the_discussion', { guest: !!(guest), doing: (guest) ? doing : '', spent: !(guest) ? spent : '', doing2: !(guest) ? doing : '', on: on ? ` ${on.name}` : '' })}>{mark}{guest && `${guest} · `}{spent}</Time>)
  }
  const queued = (t: Task, step: StageNode | undefined, n: number, l: Task[]) => {
    const on = t.spent?.now, place = queueWait(t)!.place ?? n + 1
    const up = l[n - 1] && (() => put(t.id, { before: l[n - 1].id })), down = l[n + 1] && (() => put(t.id, { after: l[n + 1].id }))
    const items = [...place > 1 ? [{ label: tr('ui.tablo.start_next'), icon: <ArrowUpToLine />, onClick: () => void put(t.id) }] : [], ...up ? [{ label: tr('ui.agents_at_once.move_up'), icon: <ArrowUp />, onClick: up }] : [], ...down ? [{ label: tr('ui.agents_at_once.move_down'), icon: <ArrowDown />, onClick: down }] : []]
    return row(t, step, <>
      {saysNo(t) || <span title={tr('ui.tablo.place_in_the_queue_and')} className="truncate tabular-nums"><span className="text-zinc-300">{place === 1 ? tr('ui.tablo.next') : `№ ${place}`}</span>{on?.whose === 'queue' && ` · ${long(now - on.since)}`}</span>}
      {items.length > 0 && <span className="ml-auto" onPointerDown={e => e.stopPropagation()}><RowMenu items={items} /></span>}
    </>, undefined, { ...{ 'data-move': '' }, onPointerDown: lift(t, l, false),
      onKeyDown: e => {
        if (!(e.target as HTMLElement).matches('[data-row-button]')) return
        const go = e.shiftKey && (e.key === 'ArrowUp' ? up ?? (place > 1 ? () => put(t.id) : undefined) : e.key === 'ArrowDown' ? down : undefined)
        if (go) { e.preventDefault(); moved.current = t.id; void go().finally(() => setTimeout(() => { if (moved.current === t.id) moved.current = null }, 1000)) }
      } }, 'Shift+ArrowUp Shift+ArrowDown')
  }
  const idle = (t: Task, step: StageNode | undefined, queue: Task[]) =>
    row(t, step, saysNo(t) || t.startAt && <LaterMark at={t.startAt.at} now={now} /> || <span className="truncate">{t.state === 'stopped' ? tr('ui.tablo.stopped') : step?.data.agent ? tr('ui.tablo.not_started') : long(now - stood(t))}</span>, undefined,
      { ...{ 'data-move': '' }, ...step?.data.kind === 'step' && !step.data.disabled && workerOf(step.data, t) ? { onPointerDown: lift(t, queue, true) } : {} })

  return (
    <div style={style} className="@container h-full">
    <div ref={root} data-carry-root className="tablo relative min-h-full px-4 pb-4 pt-4 @max-2xl:px-3 @2xl:min-w-[var(--min)]">
      <div ref={heads} data-cols className="grid grid-cols-1 gap-3 @max-2xl:gap-2 @2xl:grid-cols-[var(--cols)]">
        {cols.map((c, i) => {
          const { id, step } = c, { Icon, color } = look(c), name = step?.data.title ?? tr('shared.flow_edit.done'), off = step?.data.disabled
          const head = headOf(id, i, step?.data.title), tile = <Tile color={color} size={20} corner="lg"><Icon /></Tile>
          const hot = over === id && <div className="col-hot pointer-events-none absolute inset-0 z-20 rounded-[inherit]" />
          if (c.thin) return (
            <section key={id} data-drop={id} data-key={`end:${id}`} {...head} title={name}
              onPointerDown={e => { e.currentTarget.dataset.x = String(e.clientX); head.onPointerDown?.(e) }}
              onClick={e => { if (Math.abs(e.clientX - Number(e.currentTarget.dataset.x)) < 5) turn(id) }}
              onKeyDown={e => e.key === 'Enter' ? turn(id) : head.onKeyDown?.(e)}
              className={`relative flex cursor-pointer select-none items-center gap-2 rounded-3xl bg-white/[0.035] hover:bg-white/[0.07] @max-2xl:h-10 @max-2xl:px-3 @2xl:min-h-44 @2xl:flex-col @2xl:pt-2.5 ${off ? 'opacity-50' : ''}`}>
              {tile}{c.n > 0 && <span className="text-xs font-medium tabular-nums text-zinc-300 @max-2xl:order-1">{c.n}</span>}
              {/* hieroglyphs stand one under another by themselves: many fonts have no measures for vertical text, and the name was gone */}
              <span className={`truncate text-xs text-zinc-500 @max-2xl:text-sm @max-2xl:text-zinc-400 ${/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(name) ? '@2xl:w-[1em] @2xl:whitespace-normal @2xl:break-all @2xl:leading-snug' : '@2xl:[writing-mode:vertical-rl]'}`}>{name}</span>{hot}
            </section>
          )
          return (
            <section key={id} data-drop={id} data-key={`end:${id}`} className="relative self-start rounded-3xl bg-white/[0.05] ring-[0.5px] ring-white/[0.07]">
              <div {...head} className="cursor-grab select-none px-5 pb-2.5 pt-2.5">
                <div className="flex h-6 items-center gap-2">
                  {tile}{stepName(c, 'min-w-0 truncate text-sm font-semibold text-zinc-100')}
                  {off ? <OffBadge /> : <span className="text-xs tabular-nums text-zinc-500">{c.n || ''}</span>}
                  <span className="ml-auto flex">
                    {c.folds && opened(id) && <button title={tr('ui.app.collapse')} onClick={() => turn(id)} className="grid h-6 w-6 place-items-center rounded-md text-zinc-500 hover:bg-white/10 hover:text-zinc-100"><ChevronsRightLeft className="h-3.5 w-3.5" /></button>}
                    {id !== 'done' && <button title={tr('ui.board.new_task_on_this_step')} onClick={() => onNewTask(id)} className="grid h-6 w-6 place-items-center rounded-md text-zinc-500 hover:bg-white/10 hover:text-zinc-100"><Plus className="h-3.5 w-3.5" /></button>}
                  </span>
                </div>
                {step?.data.kind === 'step' && <div className="mt-1 flex h-5 items-center text-xs"><StepAgent step={step} people={people} size={16} /></div>}
                {c.run.length + c.queue.length > 0 && <div aria-hidden className="mt-2 flex gap-1">{c.run.map(t => <i key={t.id} className="h-0.5 flex-1 rounded-full bg-sky-400/60" />)}{c.queue.map(t => <i key={t.id} className="h-0.5 flex-1 rounded-full bg-white/10" />)}</div>}
              </div>
              <div className="space-y-card px-card pb-card empty:hidden">{c.ask.map(t => asked(t, step))}{c.run.map(t => worked(t, step))}</div>
              {c.queues.map(([why, l]) => { const w = queueWait(l[0])!; return (
                <div key={why} data-queue className="space-y-card px-card pb-card">
                  <div data-move className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-node pt-1 text-xs ${w.kind === 'account' ? 'text-amber-300' : 'text-zinc-400'}`}>
                    <span className="flex shrink-0 items-center gap-1.5"><Hourglass className="h-3 w-3" />{tr('ui.tablo.queue', { lLength: l.length })}</span><Waiting w={{ ...w, place: undefined, tasks: l.map(t => t.id) }} />
                  </div>
                  {l.map((t, n) => queued(t, step, n, l))}
                </div>) })}
              {c.rest.length > 0 && (c.showRest
                ? <div className="space-y-card px-card pb-card"><Gradually items={c.rest}>{t => idle(t, id === 'done' ? undefined : step, c.queues.flatMap(([, l]) => l))}</Gradually></div>
                : <button data-move onClick={() => turn(id)} className="block h-8 w-full px-5 text-left text-xs text-zinc-400 hover:text-zinc-100">{tr('ui.tablo.more', { restLength: c.rest.length })}</button>)}
              {hot}{slot?.col === id && <Slot key={slot.id} {...slot} />}
            </section>
          )
        })}
      </div>
    </div>
    </div>
  )
}
