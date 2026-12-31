import { rec, tr } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronRight, Hourglass, ListChecks, ListTree, Plus, SlidersHorizontal, Workflow } from 'lucide-react'
import { CHANNELS, db, renameStep, type Flow, type Project, type StageNode, type Task } from './db'
import { KINDS, stageIcon } from './canvas'
import { ancestors, checksOf, codeNames, leafProgress } from './tasks'
import { btnPrimary, Num, OffBadge, RowButton, Segmented, Tile, ToolbarItems, ToolbarPrimary, raiseSheet } from './ui'
import { Editable } from './Editable'
import { TaskPanel } from './TaskPanel'
import { Tablo } from './Tablo'
import { StepAgent, TalkCount, type Marks } from './TaskMarks'
import { takeDock } from './floating'
import { leaveTaskPage, openTaskPage, pageTask, useTaskRef } from './taskpage'
import { boardOrder } from './steps'
import { carry, carryColumn, type Line } from './carry'
import { useDismiss, usePlacement } from './popover'
import { scheduleLabel, toSpec } from './schedule'
import { DEFAULT_SPEC } from './cron'
import { AgentsAtOnce } from './AgentsAtOnce'
import { Face, nameOf, useMyId, usePeople } from './who'
import { isPerson, stepPerson, type Person } from './people'
import { PRIORITY_RANK } from './queue'
import { atWork } from './receipt-state'
import { ago, KIND, PriorityIcon, StateGlyph, TypeIcon, fmtMin, fmtPrice, withWeek, kindOf, liveActivity, pullRequest, taskId, threadOf, workStats, workedBy, standing, waitingFor, queueWait } from './taskui'

type Sort = 'manual' | 'priority' | 'updated' | 'created' | 'cost'
/** A column: a step, or the end of a cycle without a step for it. */
type Column = { id: string; step?: StageNode }
const columnLook = ({ step }: Column) => step ? { Icon: stageIcon(step.data), color: KINDS[step.data.kind].color } : { Icon: Check, color: '#30d158' }
const SORTS: Array<[Sort, string]> = [['manual', tr('ui.agents_at_once.manually')], ['priority', tr('ui.board.priority')], ['updated', tr('ui.board.recently_updated')], ['created', tr('ui.board.recently_created')], ['cost', tr('ui.board.most_expensive')]]
const sorter = (s: Sort) => (a: Task, b: Task) =>
  s === 'manual' ? (a.order ?? 1e6) - (b.order ?? 1e6) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.updatedAt - a.updatedAt
    : s === 'priority' ? PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.updatedAt - a.updatedAt
    : s === 'updated' ? b.updatedAt - a.updatedAt
    : s === 'created' ? b.createdAt - a.createdAt
    : workStats(b).usd - workStats(a).usd

/** Last known tasks per flow and projects, kept warm for every flow so a board opens with its data in the first frame. */
const warm = { tasks: new Map<string, Task[]>(), projects: new Map<string, Project>() }
export function useWarmBoards() {
  useLiveQuery(async () => {
    const [tasks, projects] = await Promise.all([db.tasks.toArray(), db.projects.toArray()])
    const by = new Map<string, Task[]>()
    for (const t of tasks) by.set(t.flowId, [...(by.get(t.flowId) ?? []), t])
    for (const [k, v] of by) warm.tasks.set(k, v)
    for (const p of projects) warm.projects.set(p.id, p)
    return tasks.length
  }, [])
}

const usePref = <T extends string>(key: string, initial: T) => {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T) ?? initial)
  useEffect(() => { localStorage.setItem(key, v) }, [key, v])
  return [v, setV] as const
}

/** Linear-style «Вид» menu: grouping and order of tasks. */
function DisplayMenu<G extends string>({ group, setGroup, groups, sort, setSort, onReset }: { onReset?: () => void; group?: G; setGroup?: (g: G) => void; groups?: Array<[G, string]>; sort?: Sort; setSort?: (s: Sort) => void }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const pos = usePlacement(open, btn, pop, 320)
  useDismiss(open, () => setOpen(false), [btn, pop])
  return (
    <>
      <button ref={btn} onClick={() => setOpen(o => !o)} title={tr('ui.board.grouping_and_sorting')}
        className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-sm text-zinc-300 ring-[0.5px] ring-white/15 hover:bg-white/[0.07] ${open ? 'bg-white/10' : ''}`}>
        <SlidersHorizontal className="h-3.5 w-3.5" /><span className="max-sm:hidden">{tr('ui.agent_trace.view')}</span>
      </button>
      {open && createPortal(
        <div ref={pop} className="popover anim-pop fixed z-[100] w-[320px] rounded-xl p-3 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
          style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
          {/* «Табло» orders its tasks by their work: it has only the columns' order */}
          {group && setGroup && groups && setSort && <>
          <div className="mb-1.5 text-xs font-medium text-zinc-400">{tr('ui.board.group')}</div>
          <Segmented size="sm" value={group} onChange={setGroup} options={groups} />
          <div className="mb-1 mt-3 text-xs font-medium text-zinc-400">{tr('ui.board.sort')}</div>
          {SORTS.map(([k, label]) => (
            <button key={k} onClick={() => setSort(k)} className="flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm text-zinc-100 hover:bg-white/[0.07]">
              <Check className={`h-3.5 w-3.5 text-violet-400 ${sort === k ? '' : 'invisible'}`} />{label}
            </button>
          ))}
          </>}
          {onReset && <button onClick={() => { onReset(); setOpen(false) }} className="mt-2 flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm text-zinc-100 hover:bg-white/[0.07]">
            <Workflow className="h-3.5 w-3.5 text-zinc-400" />{tr('ui.board.columns_as_in_the_flow')}
          </button>}
        </div>,
        document.body,
      )}
    </>
  )
}

/** The parent of a task as a small clickable chip: where it belongs, one click to go up. */
export function ParentChip({ parent, all, onOpen }: { parent: Task; all: Task[]; onOpen: (id: string) => void }) {
  const k = kindOf(parent, all)
  return (
    <button onClick={e => { e.stopPropagation(); onOpen(parent.id) }} title={`${KIND[k].label}: ${parent.title}`}
      className="flex max-w-full items-center gap-1 rounded-md px-1 py-px text-xs text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100">
      <TypeIcon k={k} size={11} /><span className="truncate">{parent.title}</span>
    </button>
  )
}

/** The task's name on the board; the first press opens the task's sheet, maybe right over it. */
const TaskName = ({ task, className }: { task: Task; className: string }) =>
  <Editable value={task.title} to={`task:${task.id}`} onSave={v => db.tasks.update(task.id, { title: v, updatedAt: Date.now() })} className={className} />

export function Board({ flow, layout: tab, onNewTask }: { flow: Flow; layout: 'board' | 'list'; onNewTask: (stepId?: string) => void }) {
  // the first frame already has this flow's tasks (warm cache), so switching flows draws the new board once, with no
  // empty frame before it
  const stored = useLiveQuery(() => db.tasks.where('flowId').equals(flow.id).toArray().then(l => { warm.tasks.set(flow.id, l); return l }), [flow.id], warm.tasks.get(flow.id)) ?? []
  const project = useLiveQuery(() => db.projects.get(flow.projectId).then(p => { if (p) warm.projects.set(p.id, p); return p }), [flow.projectId], warm.projects.get(flow.projectId))
  const people = usePeople(project?.orgId), me = useMyId()
  // «Доска» is «Табло» alone: the cards look went
  const layout = tab === 'list' ? 'list' : 'tablo'
  const { steps, all, entries } = standing(flow, stored)
  const codes = codeNames(all), codeOf = (t: Task) => codes.size > 1 && t.repo ? codes.get(t.repo) : undefined
  const [over, setOver] = useState<string | null>(null)
  // the card itself is carried under the pointer, not a see-through ghost
  // React state changes only when the card is picked up and dropped; the pointer moves it straight through the DOM, so a
  // drag does not re-render the board on every frame
  const overKey = useRef<string | null>(null)
  const justDropped = useRef(false)
  // the card or row itself is carried; neighbours part where it would land, see carry.ts
  const grab = (id: string, item = '.task-card', line?: Line & { onDrop: (at: number) => Promise<unknown> }) => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, root = el.closest('[data-carry-root]') as HTMLElement | null
    if ((e.target as HTMLElement).closest('button') || !root) return
    const list = item !== '.task-card', tablo = layout === 'tablo', from = stored.find(t => t.id === id)?.stepId
    carry(e, el, { root, item, line, gap: tablo ? 8 : list ? 0 : 10, scroller: el.closest('.overflow-auto') as HTMLElement | null, axis: list && !(tablo && !stacked()) ? 'y' : 'x', hold: tablo,
      onZone: z => { const k = z?.dataset.key ?? null; if (k !== overKey.current) { overKey.current = k; setOver(k) } },
      onRelease: () => { justDropped.current = true; setTimeout(() => { justDropped.current = false }, 0) },
      // «Табло» orders a step by its work: on its own step a task moves only in the queue
      onDrop: (col, at) => tablo && col === from ? line?.onDrop(at) : moveTo(id, col, at) })
  }
  const openCard = (id: string) => { if (!justDropped.current) setOpenId(id) }
  // a link #/task/ABC-41 opens the task on its own page, and the address is the one truth for it (src/taskpage.ts); the
  // panel stays the quick look
  const here = () => { const id = pageTask(); return id && stored.some(t => t.id === id) ? id : null }
  const [openId, setOpenIdRaw] = useState<string | null>(here)
  const [full, setFullRaw] = useState(() => !!openId)
  const ref = useTaskRef(), toPage = (id: string) => { const t = stored.find(x => x.id === id); if (t) openTaskPage(id, ref(t)) }
  const setFull = (v: boolean) => { setFullRaw(v); if (!v) leaveTaskPage(); else if (openId) toPage(openId) }
  // opened by Enter: the keyboard goes into the task, and back to the card it came from when the task closes; a mouse press moves nothing
  const cameFrom = useRef<string | null>(null)
  const setOpenId = (id: string | null) => {
    if (id && !openId) cameFrom.current = document.activeElement?.matches('.task-row > [data-row-button]') ? id : null
    setOpenIdRaw(id); if (id) raiseSheet(id); if (!id) setFull(false); else if (full) toPage(id)
  }
  useEffect(() => {
    if (!cameFrom.current) return
    if (openId) document.querySelector<HTMLElement>('[data-task-pane]')?.focus()
    else { document.querySelector<HTMLElement>(`.task-row[data-task="${cameFrom.current}"] > [data-row-button]`)?.focus(); cameFrom.current = null }
  }, [openId])
  useEffect(() => {
    const on = () => {
      const id = here()
      if (!id) { if (!pageTask()) setFullRaw(false); return }   // Back, or the sidebar: the board again, with the panel it was opened from
      const dock = takeDock(id); setOpenIdRaw(id); setFullRaw(!dock); if (dock) history.replaceState(null, '', location.pathname)
    }
    on(); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on)
  }, [stored.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const [listGroup, setListGroup] = usePref<ListGroup>('listGroup2', 'step')
  const [sort, setSort] = usePref<Sort>('boardSort', 'priority')
  const [onlyWaiting, setOnlyWaiting] = useState(false)
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const open = all.find(t => t.id === openId)
  // the task went away by another hand (another tab, a teammate, an agent): its page closes, so its address goes too
  const wasOpen = useRef<string | null>(null)
  useEffect(() => {
    if (openId && !open && wasOpen.current === openId && pageTask() === openId) setOpenId(null)
    wasOpen.current = open?.id ?? null
  }, [openId, !open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement
      if (at.closest('input, textarea, [contenteditable]')) { if (e.key === 'Escape' && at.closest('.task-page')) at.blur(); return }   // the next Escape leaves the page
      if (e.metaKey || e.ctrlKey || document.querySelector('[role="dialog"]')) return   // a window over the task closes alone
      if (e.key === 'Escape') setOpenId(null)
      if (e.key === 'c' || e.key === 'с') { e.preventDefault(); onNewTask() }   // i18n: Latin c or Cyrillic с, as in Linear
    }
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc)
  }, [])

  // only what waits for the one looking: a teammate's decision is theirs
  const waiting = waitingFor(me, { steps, all }, people)
  const items = all.filter(t => t.kind !== 'epic' && (!onlyWaiting || waiting.includes(t)))
  const scheme: Column[] = [...steps.map(s => ({ id: s.id, step: s })), ...(steps.some(s => s.id === 'done') ? [] : [{ id: 'done' }])]
  // the order is the cycle's, so it is the same on every tab, device and for the whole team, as in Trello and Jira; steps,
  // arrows and tasks go by `steps`, never by it
  const columns = boardOrder(scheme, flow.columns), asScheme = (ids: string[]) => ids.every((id, i) => id === scheme[i].id)
  const setColumns = (ids?: string[]) => void db.flows.update(flow.id, { columns: ids && !asScheme(ids) ? ids : undefined })
  const reset = asScheme(columns.map(c => c.id)) ? undefined : () => setColumns()
  const putColumn = (from: number, to: number) => { const ids = columns.map(c => c.id); ids.splice(to, 0, ...ids.splice(from, 1)); setColumns(ids) }
  const heads = useRef<HTMLDivElement>(null), stacked = () => { const c = heads.current?.children; return !!c?.[1] && c[0].getBoundingClientRect().left === c[1].getBoundingClientRect().left }, moved = useRef<string | null>(null)
  // moved from the keyboard: React may have put the head in anew, so the focus goes back to it
  useEffect(() => {
    const el = moved.current && heads.current?.querySelector<HTMLElement>(`[data-head="${CSS.escape(moved.current)}"]`)
    moved.current = null
    if (el) { el.focus(); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
  }, [flow.columns])
  // a held column goes with the finger: without this the browser scrolls the board and cancels the carrying
  useEffect(() => {
    const el = heads.current, stop = (e: Event) => { if (document.body.classList.contains('carrying')) e.preventDefault() }
    el?.addEventListener('touchmove', stop, { passive: false }); el?.addEventListener('contextmenu', stop)
    return () => { el?.removeEventListener('touchmove', stop); el?.removeEventListener('contextmenu', stop) }
  }, [layout])
  const headOf = (id: string, i: number, name?: string) => ({
    'data-head': id, tabIndex: 0, role: 'group', 'aria-label': tr('ui.board.column', { name: name ?? tr('shared.flow_edit.done') }), 'aria-keyshortcuts': 'Shift+ArrowLeft Shift+ArrowRight',   // gitleaks:allow (keys of a keyboard)
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      const root = e.currentTarget.closest<HTMLElement>('[data-carry-root]')
      if (root && !stacked() && !(e.target as HTMLElement).closest('button')) carryColumn(e, root, i, { gap: 12, scroller: root.closest('.overflow-auto') as HTMLElement, onDrop: to => putColumn(i, to) })
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      const to = e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowRight' ? i + 1 : -1
      if (!e.shiftKey || e.target !== e.currentTarget || !columns[to]) return
      e.preventDefault(); moved.current = id; putColumn(i, to)
    },
  })
  const moveTo = async (id: string, col: string, at?: number) => {
    const step = steps.find(s => s.id === col)
    // dropped between cards: the column takes that hand order (the view switches to «Вручную», as in Linear)
    // one transaction with the step change below, so the board never draws a half-written order; the sort switches first,
    // and with no hand order yet «Вручную» falls back to the same priority order, so nothing moves until the write lands
    let orders: Array<[string, number]> = []
    if (at !== undefined && at < Number.MAX_SAFE_INTEGER) {
      const list = sorted(items.filter(t => t.stepId === col && t.id !== id))
      list.splice(Math.min(at, list.length), 0, { id } as Task)
      orders = list.map((t, i) => [t.id, i])
      if (sort !== 'manual') setSort('manual')
    }
    const state: Task['state'] = col === 'done' ? 'queued' : step?.data.kind === 'human' ? 'waiting' : step?.data.agent ? 'running' : 'queued'
    await db.transaction('rw', db.tasks, async () => {
      for (const [tid, order] of orders) await db.tasks.update(tid, { order })
      const t = await db.tasks.get(id)
      // carried to another step: the history says who did it, as a move from the panel does
      const moved = t && t.stepId !== col && me && (t.log || !t.sample) ? { log: [...t.log ?? [], { at: Date.now(), by: me, text: col === 'done' ? rec('events.board.closes_the_task') : rec('events.board.moves_to', { dataTitle: step?.data.title }) }] } : {}
      await db.tasks.update(id, { stepId: col, state, ...moved, updatedAt: Date.now() })
    })
  }
  const sorted = (list: Task[]) => [...list].sort(sorter(sort))
  const workIdx = steps.findIndex(s => s.data.kind === 'step' && !!s.data.agent)
  const prOf = (t: Task) => pullRequest(t, t.stepId === 'done' ? steps.length : steps.findIndex(s => s.id === t.stepId), workIdx)
  const marksOf = (t: Task, step?: StageNode): Marks => ({ task: t, all, step, people, project, flow, code: codeOf(t), pr: prOf(t), thread: threadOf(t, steps, people), onOpen: openCard })
  const acts = new Set(project?.pm?.findLast(m => m.by === 'pm')?.acts?.map(a => a.link)), made = items.filter(t => acts.has(`#/task/${ref(t)}`)).map(t => `${t.id}:${t.stepId}`).sort().join(' ')
  const inQueue = items.filter(queueWait).length
  const priceUnknown = items.some(t => t.priceUnknown)
  const spent = items.reduce((m, t) => m + workStats(t).usd, 0)
  const fold = (id: string) => setFolded(f => { const n = new Set(f); n.has(id) ? n.delete(id) : n.add(id); return n })

  const sub = (step?: StageNode): React.ReactNode => step?.data.kind === 'step' ? <span className="flex min-w-0 items-center gap-1"><StepAgent step={step} people={people} />{step.data.skill && <span className="min-w-0 shrink-[99] truncate">· {step.data.skill}</span>}</span>
    : step?.data.kind === 'human' ? (step.data.person ? nameOf(people, step.data.person)! : stepPerson(step, people)?.name ?? tr('ui.board.a_person_decides'))
    : step?.data.kind === 'trigger' ? [...new Set(entries.map(entryLabel).filter(Boolean))].join(' · ') : ''
  function entryLabel(e: StageNode) {
    if (e.data.disabled) return ''
    if (e.data.channel === 'cron') return scheduleLabel(toSpec(e.data.schedule) ?? DEFAULT_SPEC)
    return CHANNELS.find(([v]) => v === e.data.channel)?.[1] ?? tr('ui.board.new_tasks')
  }

  // without a step of its own the last column is the app's, not named by anyone
  const stepName = ({ step }: Column, className: string) => step
    ? <Editable value={step.data.title} onSave={v => renameStep(flow.id, step.id, v)} className={className} /> : <span className={className}>{tr('shared.flow_edit.done')}</span>

  return (
    <div className="sub-bar relative flex h-full">
      <ToolbarItems>
        {layout !== 'list'
          ? reset && <DisplayMenu onReset={reset} />
          : <DisplayMenu group={listGroup} setGroup={setListGroup} groups={[['step', tr('ui.board.by_steps')], ['tree', tr('ui.board.as_a_tree')]]} sort={sort} setSort={setSort} onReset={reset} />}
        <ToolbarPrimary title={tr('ui.board.new_task_c')} onClick={() => onNewTask()} className="ml-1 [&_svg]:!size-4 max-sm:ml-0 max-sm:!px-1.5" icon={<Plus />}><span className="max-sm:hidden">{tr('ui.agent_trace.task')}</span></ToolbarPrimary>
      </ToolbarItems>
      <div className={`min-h-0 min-w-0 flex-1 flex-col ${open && full ? 'hidden' : 'flex'}`}>
        {/* no rule under the status bar: it ran edge to edge into the stage rim */}
        <div className={`sub-bar-strip flex h-10 shrink-0 items-center gap-4 px-5 text-xs text-zinc-400 max-sm:gap-2 max-sm:px-3 ${layout === 'list' ? 'list-strip' : ''}`}>
          <AgentsAtOnce flow={flow} orgId={project?.orgId} running={all.filter(atWork).length} />
          {layout === 'tablo' && inQueue > 0 && <span title={tr('ui.board.in_queue')} className="flex shrink-0 items-center gap-1.5"><Hourglass className="h-3 w-3" /><span className="max-sm:hidden">{tr('ui.board.in_queue_2')}</span><span className="tabular-nums text-zinc-200">{inQueue}</span></span>}
          <span title={tr('ui.board.spent_on_the_cycles_tasks')} className="truncate max-sm:hidden">{!priceUnknown && tr('ui.board.spent_in_total')}<span className="font-medium tabular-nums text-emerald-300"><Num value={spent} format={n => fmtPrice(n, priceUnknown)} /></span></span>
          {waiting.length > 0 && (
            <button onClick={() => setOnlyWaiting(v => !v)} title={waiting.map(t => t.title).join(', ')}
              className={`ml-auto flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${onlyWaiting ? 'bg-amber-400 text-black' : 'bg-amber-400/15 text-amber-300 hover:bg-amber-400/25'}`}>
              <Face who={me} people={people} size={16} /><span><span className="sm:hidden">{tr('ui.board.waiting_for')}</span><span className="max-sm:hidden">{tr('ui.board.waiting_for_a_decision')}</span>: {waiting.length}</span>{onlyWaiting ? tr('ui.board.show_all') : ''}
            </button>
          )}
        </div>

        <div className={`sub-bar-scroll @container min-h-0 flex-1 overflow-auto ${layout === 'list' ? 'list-scroll' : ''}`}>
          {layout === 'list' && !items.length ? (
            <div className="grid h-full place-items-center p-8 text-center">
              <div>
                <div className="text-base font-semibold text-zinc-100">{onlyWaiting ? tr('ui.board.nothing_waits_for_a_decision') : tr('ui.board.this_cycle_has_no_tasks')}</div>
                <div className="mt-1 text-sm text-zinc-500">{steps.some(s => s.data.channel === 'cron' && !s.data.disabled) ? tr('ui.board.tasks_will_appear_on_schedule') : tr('ui.board.create_the_first_task_agents')}</div>
                <button onClick={() => onNewTask()} className={`${btnPrimary} mt-4`}><Plus className="h-4 w-4" />{' '}{tr('shared.board.new_task')}</button>
              </div>
            </div>
          ) : layout === 'tablo' ? (
            <Tablo columns={columns} items={items} made={made} marksOf={marksOf} flow={flow} people={people} openId={openId} over={over?.split(':').pop()} heads={heads} headOf={headOf} look={columnLook}
              stepName={stepName} sorted={sorted} grab={(id, line) => grab(id, '.task-row', line)} onOpen={openCard} onNewTask={onNewTask} />
          ) : (
            <TaskList steps={steps} people={people} all={all} items={items} columns={columns} sorted={sorted} project={project} openId={openId} setOpenId={setOpenId}
              group={listGroup} folded={folded} fold={fold} onNewTask={onNewTask} sub={sub} stepName={stepName} grab={id => grab(id, '.task-row')} justDropped={justDropped} />
          )}
        </div>
      </div>
      {open && <TaskPanel key={open.id} task={open} all={all} flow={flow} project={project} onOpen={setOpenId} onClose={() => setOpenId(null)} page={full} onPage={setFull} back={layout === 'list' ? tr('ui.app.list') : tr('ui.app.board')} />}
    </div>
  )
}

/**
 * List view as a table: one aligned column per fact, so text never runs into one heap,
 * and the tasks as a tree, epic > story > subtask. «По шагам» keeps the flat step groups.
 */
type ListGroup = 'tree' | 'step'
const COLS = 'grid-cols-[18px_58px_minmax(0,1fr)_168px] @[764px]:grid-cols-[18px_58px_minmax(0,1fr)_168px_64px_64px_84px] @[1000px]:grid-cols-[18px_58px_minmax(0,1fr)_168px_128px_64px_64px_84px]'

function TaskList({ steps, people, all, items, columns, sorted, project, openId, setOpenId, group, folded, fold, onNewTask, sub, stepName, grab, justDropped }: {
  steps: StageNode[]; people: Person[]; all: Task[]; items: Task[]; columns: Column[]; sorted: (l: Task[]) => Task[]; project?: Project
  openId: string | null; setOpenId: (id: string) => void; group: ListGroup
  folded: Set<string>; fold: (id: string) => void; onNewTask: (stepId?: string) => void; sub: (s?: StageNode) => React.ReactNode; stepName: (c: Column, className: string) => React.ReactNode
  grab: (id: string) => (e: React.PointerEvent<HTMLDivElement>) => void; justDropped: React.MutableRefObject<boolean>
}) {
  const stepOf = (t: Task) => columns.find(c => c.id === t.stepId)?.step
  const subtree = (id: string): Task[] => all.filter(t => t.parentId === id).flatMap(k => [k, ...subtree(k.id)])
  // a parent's money and time are its own plus everything under it
  const totals = (t: Task) => [t, ...subtree(t.id)].reduce((m, x) => { const s = workStats(x); return { priceUnknown: m.priceUnknown || s.priceUnknown, usd: m.usd + s.usd, minutes: m.minutes + s.minutes, weekPct: m.weekPct + s.weekPct } }, { priceUnknown: false, usd: 0, minutes: 0, weekPct: 0 })

  const stepCell = (t: Task) => {
    const prog = leafProgress(all, t.id)
    if (t.kind === 'epic') return prog.total ? (
      <span className="flex items-center gap-2 text-xs tabular-nums text-zinc-400" title={tr('ui.board.subtasks_done')}>
        <span className="h-1 w-14 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-violet-500" style={{ width: `${(prog.done / prog.total) * 100}%` }} /></span>
        {tr('ui.tasks.of', { checklistLength: prog.done, checklistLength2: prog.total })}
      </span>
    ) : <span className="text-xs text-zinc-600">—</span>
    const step = stepOf(t)
    const I = step ? stageIcon(step.data) : Check
    return <span className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-300"><I className="h-3.5 w-3.5 shrink-0 text-zinc-500" /><span className="truncate">{step?.data.title ?? tr('shared.flow_edit.done')}</span></span>
  }
  const whoCell = (t: Task) => {
    const step = stepOf(t)
    const who = t.kind === 'epic' ? undefined : workedBy(t, step, people)
    if (!who) return <span className="text-xs text-zinc-600">—</span>
    const name = nameOf(people, who)
    const live = !isPerson(who) && t.state === 'running' && t.stepId !== 'done'
    return <span className={`flex min-w-0 items-center gap-1.5 text-xs ${live ? 'text-sky-300' : t.state === 'waiting' && t.stepId !== 'done' && isPerson(who) ? 'text-amber-300' : 'text-zinc-400'}`} title={live ? `${name} ${liveActivity(t, step?.data.skill)}` : name}>
      <Face who={who} people={people} size={18} /><span className="truncate">{name}</span>
    </span>
  }

  const codes = codeNames(all)
  const row = (t: Task, depth: number, hasKids: boolean, showParent: boolean, inset = false) => {
    const k = kindOf(t, all)
    const parent = showParent ? all.find(p => p.id === t.parentId) : undefined
    const s = hasKids ? totals(t) : workStats(t)
    const prog = leafProgress(all, t.id)
    const done = t.stepId === 'done', code = codes.size > 1 && t.repo ? codes.get(t.repo) : undefined
    const weight = k === 'epic' ? 'font-semibold text-zinc-50' : k === 'story' ? 'font-medium text-zinc-100' : 'text-zinc-200'
    return (
      <div key={t.id} data-task={t.id} onClick={() => { if (!justDropped.current) setOpenId(t.id) }} onPointerDown={t.kind !== 'epic' ? grab(t.id) : undefined}
        className={`task-row relative touch-none select-none grid ${COLS} cursor-default items-center gap-x-4 text-sm ${inset ? 'rounded-lg px-1' : 'border-b-[0.5px] border-white/[0.06] px-5'} ${k === 'epic' ? 'h-11' : 'h-10'} ${
          t.id === openId ? 'bg-violet-500/[0.14]' : k === 'epic' ? 'bg-white/[0.025] hover:bg-white/[0.05]' : 'hover:bg-white/[0.035]'}`}>
        <RowButton label={`${taskId(project, t)} ${t.title}`} />
        <PriorityIcon p={t.priority} />
        <span className="text-xs tabular-nums text-zinc-500">{taskId(project, t)}</span>
        <span className="flex h-full min-w-0 items-center gap-2">
          {/* indentation guides: one hairline per level */}
          {Array.from({ length: depth }, (_, i) => <span key={i} className="h-full w-4 shrink-0 border-r-[0.5px] border-white/10 -translate-x-2" />)}
          {(group === 'tree' || inset) && (hasKids
            ? <button onClick={e => { e.stopPropagation(); fold(t.id) }} title={folded.has(t.id) ? tr('ui.board.expand') : tr('ui.app.collapse')}
                className="-ml-1 grid h-5 w-5 shrink-0 place-items-center rounded text-zinc-500 hover:bg-white/10 hover:text-zinc-100">
                <ChevronRight className={`h-3.5 w-3.5 transition-transform ${folded.has(t.id) ? '' : 'rotate-90'}`} />
              </button>
            : <span className="-ml-1 w-5 shrink-0" />)}
          {k === 'epic' ? <TypeIcon k="epic" size={15} /> : <StateGlyph task={t} />}
          
          <TaskName task={t} className={`truncate ${done ? 'text-zinc-500' : weight}`} />
          {code && <span title={tr('ui.board.code', { repo: t.repo })} className="hidden shrink-0 text-xs text-zinc-500 sm:block">{code}</span>}
          <TalkCount thread={threadOf(t, steps, people)} />
          {k !== 'epic' && prog.total > 0 && <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-zinc-500" title={tr('ui.board.subtasks_done')}><ListTree className="h-3.5 w-3.5 shrink-0" />{prog.done}/{prog.total}</span>}
          {checksOf(t) && <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-zinc-500" title={tr('ui.board.checklist')}><ListChecks className="h-3.5 w-3.5 shrink-0" />{checksOf(t)}</span>}
        </span>
        {inset ? <span className="min-w-0">{parent && <span className="-ml-1 flex min-w-0"><ParentChip parent={parent} all={all} onOpen={setOpenId} /></span>}</span> : stepCell(t)}
        <span className="hidden min-w-0 @[1000px]:block">{whoCell(t)}</span>
        <span className={`hidden text-right text-xs font-medium tabular-nums @[764px]:block ${s.usd ? 'text-emerald-300' : 'text-zinc-600'}`} title={withWeek(hasKids ? tr('ui.board.spent_with_subtasks') : tr('ui.agent_stats.spent'), s.weekPct)}>{s.usd || s.priceUnknown ? fmtPrice(s.usd, s.priceUnknown) : '—'}</span>
        <span className={`hidden text-right text-xs tabular-nums @[764px]:block ${s.minutes ? 'text-zinc-400' : 'text-zinc-600'}`} title={hasKids ? tr('ui.board.agents_time_with_subtasks') : tr('ui.board.agents_time')}>{s.minutes ? fmtMin(s.minutes) : '—'}</span>
        <span className="hidden text-right text-xs text-zinc-500 @[764px]:block">{ago(t.updatedAt)}</span>
      </div>
    )
  }

  const head = (
    // part of the list's own surface, not a dark sticky band over it
    <div className={`grid ${COLS} h-8 items-center gap-x-4 px-5 text-xs text-zinc-500`}>
      <span /><span>{tr('ui.board.number')}</span><span>{tr('ui.agent_trace.task')}</span><span>{group === 'step' ? tr('ui.board.part_of') : tr('shared.pm_tools.step')}</span><span className="hidden @[1000px]:block">{tr('shared.pm_tools.assignee')}</span>
      <span className="hidden text-right @[764px]:block">{tr('ui.agent_stats.spent')}</span><span className="hidden text-right @[764px]:block">{tr('ui.board.time')}</span><span className="hidden text-right @[764px]:block">{tr('ui.board.updated')}</span>
    </div>
  )

  if (group === 'tree') {
    // what to show: the filtered tasks, their ancestors so the tree stays whole, and every epic
    const shown = new Set<string>()
    for (const t of items) { shown.add(t.id); ancestors(all, t).forEach(a => shown.add(a.id)) }
    if (items.length === all.filter(t => t.kind !== 'epic').length) all.filter(t => t.kind === 'epic').forEach(e => shown.add(e.id))
    const kids = (id?: string) => sorted(all.filter(t => shown.has(t.id) && (id ? t.parentId === id : !t.parentId || !all.some(p => p.id === t.parentId))))
    const roots = kids()
    const rootsOrdered = [...roots.filter(t => t.kind === 'epic'), ...roots.filter(t => t.kind !== 'epic')]
    const walk = (t: Task, depth: number): React.ReactNode[] => {
      const ch = kids(t.id)
      return [row(t, depth, ch.length > 0, false), ...(folded.has(t.id) ? [] : ch.flatMap(c => walk(c, depth + 1)))]
    }
    return <div className="page-list min-w-[640px] pb-8">{head}{rootsOrdered.flatMap(t => walk(t, 0))}</div>
  }

  // steps as separate, foldable sections: each one its own rounded group with its tasks as a tree inside
  //
  return (
    <div className="page-list min-w-[640px] pb-8">
      {head}
      <div data-carry-root className="space-y-3 px-3 pt-3">
        {columns.map(({ id, step }) => {
          const inCol = sorted(items.filter(t => t.stepId === id))
          if (!inCol.length && step?.data.kind !== 'trigger') return null
          const { Icon, color } = columnLook({ id, step })
          const key = `step:${id}`
          const here = new Set(inCol.map(t => t.id))
          const kidsHere = (pid: string) => inCol.filter(t => t.parentId === pid)
          const walk = (t: Task, depth: number): React.ReactNode[] => {
            const ch = kidsHere(t.id)
            return [row(t, depth, ch.length > 0, depth === 0, true), ...(folded.has(t.id) ? [] : ch.flatMap(c => walk(c, depth + 1)))]
          }
          const roots = inCol.filter(t => !t.parentId || !here.has(t.parentId))
          const priceUnknown = inCol.some(t => t.priceUnknown)
          const spent = inCol.reduce((m, t) => m + workStats(t).usd, 0)
          return (
            <section key={id}
              className={`rounded-xl bg-white/[0.035] ring-[0.5px] ring-white/[0.07] ${step?.data.disabled ? 'col-off list-off' : ''}`}>
              <div className={`group flex h-11 items-center gap-2 px-2 ${folded.has(key) || !inCol.length ? '' : ''}`}>
                <button onClick={() => fold(key)} title={folded.has(key) ? tr('ui.board.expand') : tr('ui.app.collapse')} className="grid h-6 w-6 place-items-center rounded-md text-zinc-500 hover:bg-white/10 hover:text-zinc-100">
                  <ChevronRight className={`h-3.5 w-3.5 transition-transform ${folded.has(key) ? '' : 'rotate-90'}`} />
                </button>
                <span className="off-dim"><Tile color={color} size={22}><Icon /></Tile></span>
                {stepName({ id, step }, 'off-dim min-w-0 truncate text-sm font-semibold text-zinc-50')}
                {step?.data.disabled && <OffBadge />}
                <span className="rounded-full bg-white/[0.08] px-1.5 text-xs font-medium tabular-nums leading-[18px] text-zinc-300">{inCol.length}</span>
                <span className="min-w-0 truncate pl-1 text-xs text-zinc-500">{sub(step)}</span>
                {(spent > 0 || priceUnknown) && <span className="ml-auto shrink-0 text-xs font-medium tabular-nums text-emerald-300" title={tr('ui.board.spent_on_the_steps_tasks')}>{fmtPrice(spent, priceUnknown)}</span>}
                {id !== 'done' && <button onClick={() => onNewTask(id)} title={tr('ui.board.new_task_on_this_step')} className={`${spent > 0 || priceUnknown ? '' : 'ml-auto'} grid h-6 w-6 shrink-0 place-items-center rounded-md text-zinc-500 hover:bg-white/10 hover:text-zinc-100`}><Plus className="h-3.5 w-3.5" /></button>}
              </div>
              {!folded.has(key) && (inCol.length
                ? <div className="p-group" data-drop={id} data-key={key}>{roots.flatMap(t => walk(t, 0))}</div>
                : <div className="px-11 py-3 text-xs text-zinc-500" data-drop={id} data-key={key}>{tr('ui.board.empty_new_tasks_will_appear')}</div>)}
            </section>
          )
        })}
      </div>
    </div>
  )
}
