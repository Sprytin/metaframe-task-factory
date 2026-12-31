import { tr } from './i18n'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight, CornerDownRight, Focus, PictureInPicture2, Plus, SlidersHorizontal, TextQuote, X } from 'lucide-react'
import { useHelper } from './Helper'
import { firstTitle, type Around } from './fields'
import { db, type Attached, type Flow, type Task } from './db'
import { AttachButton, FileRow, useUploads } from './files'
import { createTask, orderedSteps } from './tasks'
import { Select } from './Select'
import { stageIcon } from './canvas'
import { MarkdownField } from './Markdown'
import { KIND, PRIORITY, PriorityIcon, TypeIcon, kindOf, type KindKey } from './taskui'
import { isPerson, stepPerson, workerOf } from './people'
import { AS_CYCLE, useMyId, usePeople, whoOptions } from './who'
import { startStep } from './start'
import { api, settled } from './sync'
import { keepForm, keptForm } from './keep'
import { dragWindow, within } from './floating'
import { btnPrimary, Toggle, iconBtn } from './ui'

/** What was asked for: a task in this cycle, on this step; `hint` is what a template says to write in it; `kept` is what the form had in it before a reload. */
export interface TaskRequest { key: number; flowId: string; flow?: Flow; stepId?: string; hint?: { title: string; desc: string }; kept?: Fields }
interface Fields { title: string; desc: string; priority: Task['priority']; parentId: string; stepId: string; subs: Draft[]; who?: string; start?: boolean; autoClose: boolean; files?: Attached[] }

/** Where the window was left, for the next time it opens; nothing: it opens in the middle. */
const PLACE = 'newTaskAt'
type At = { x: number; y: number }
const placed = (): At | null => { try { return JSON.parse(localStorage.getItem(PLACE) ?? 'null') as At | null } catch { return null } }
/** A form with something written in it comes back after a reload: a release reloads the page at any moment. */
export const keptTask = () => keptForm<TaskRequest>()

const WIDTH = 480   // of the window; in the middle the form is wider

/** The form with the cycle it is for, whatever page is open under it. */
export function NewTask({ ask, ...rest }: { ask: TaskRequest; narrow: boolean; taken: Taken; onClose: () => void }) {
  const flow = useLiveQuery(() => db.flows.get(ask.flowId), [ask.flowId]) ?? ask.flow
  return flow ? <Form flow={flow} ask={ask} {...rest} /> : null
}
type Taken = RefObject<((flowId: string, stepId?: string) => boolean) | null>

/**
 * New task composer, after Linear: a title, a description, and one row of property chips
 * (type, step, priority, parent), and subtasks written right here. ⌘Enter creates
 *.
 * It has what the task's card has, and its head drags it off the middle into a window that hangs beside the work
 *.
 */
function Form({ flow, ask, narrow, taken, onClose: closed }: { flow: Flow; ask: TaskRequest; narrow: boolean; taken: Taken; onClose: () => void }) {
  const all = useLiveQuery(() => db.tasks.where('flowId').equals(flow.id).toArray(), [flow.id]) ?? []
  const project = useLiveQuery(() => db.projects.get(flow.projectId), [flow.projectId])
  const people = usePeople(project?.orgId), me = useMyId()
  const agents = useLiveQuery(() => project ? db.agents.where('orgId').equals(project.orgId).toArray() : [], [project?.orgId]) ?? []
  const steps = orderedSteps(flow), was = ask.kept
  const [parentId, setParentId] = useState(was?.parentId ?? '')
  const parentTask = all.find(t => t.id === parentId)
  // one entity: a task, or a subtask when it has a parent
  const kind: KindKey = parentId ? 'subtask' : 'task'
  const [stepWanted, setStepId] = useState(was?.stepId ?? ask.stepId ?? '')
  const step = steps.find(s => s.id === stepWanted) ?? steps[0], stepId = step?.id ?? ''   // the step may be gone while the window hangs
  const [title, setTitle] = useState(was?.title ?? '')
  const [desc, setDesc] = useState(was?.desc ?? '')
  const [files, setFiles] = useState<Attached[]>(was?.files ?? [])
  const up = useUploads(project?.orgId, f => setFiles(l => [...l, f]), { have: files.length })
  const [priority, setPriority] = useState<Task['priority']>(was?.priority ?? 'normal')
  const [subs, setSubs] = useState<Draft[]>(was?.subs ?? [])
  const [chosen, setWho] = useState(was?.who)
  const [startWanted, setStart] = useState(was?.start)
  const [autoClose, setAutoClose] = useState(was?.autoClose ?? false)
  const [more, setMore] = useState(false)

  // Who: the people and every agent, as on the card; on a person's step a person decides, so people only.
  const agent = step?.data.kind === 'step' && !step.data.disabled ? step.data.agent || undefined : undefined
  const decides = step?.data.kind === 'human' ? stepPerson(step, people)?.userId : undefined
  const offered = step?.data.kind === 'trigger' || step?.data.kind === 'step' ? agents.map(a => a.name) : []
  const who = chosen && (offered.includes(chosen) || people.some(p => p.userId === chosen && !p.left)) ? chosen : undefined
  const other = !!who && !isPerson(who)   // an agent for the whole cycle
  // A task that comes to an agent's step starts at once; one at an entry waits for «Запустить».
  const atOnce = step?.data.kind === 'step' && (other || !!agent || !!step.data.disabled), personWorks = isPerson(who) && step?.data.kind !== 'trigger'
  const canStart = !personWorks && !!startStep(flow.nodes, flow.edges, stepId, n => !!workerOf(n.data, { assignee: other ? who : undefined }))
  const start = canStart && (startWanted ?? atOnce)

  // the helper (src/Helper.tsx) writes the description and, while none are written, drafts the subtasks
  const helper = useHelper({
    orgId: project?.orgId, field: 'task', spot: `new:${ask.key}`, value: desc, onChange: setDesc, at: { title, flowId: flow.id, stepId, parentId },
    onSubtasks: subs.some(d => d.title.trim()) ? undefined : titles => {
      const made = titles.map(t => draft(t))
      setSubs(made)
      return () => setSubs(now => now.filter(d => !made.some(m => m.id === d.id && m.title === d.title && !d.desc)))
    },
  })

  // The window: the same drag as a task's window. Off the middle there is no dimming and the page under it works.
  const box = useRef<HTMLDivElement>(null), name = useRef<HTMLInputElement>(null)
  const [place, setPlace] = useState(placed)
  const at = narrow ? null : place
  const put = (p: At | null) => { setPlace(p); if (p) localStorage.setItem(PLACE, JSON.stringify(p)); else localStorage.removeItem(PLACE) }
  const grab = (e: React.PointerEvent) => {
    const el = box.current
    if (narrow || !el || e.button !== 0 || (e.target as HTMLElement).closest('button, a, input, textarea')) return
    if (at) { dragWindow(el, e.clientX, e.clientY, at, (x, y) => put({ x, y })); return }
    const sx = e.clientX, sy = e.clientY, r = el.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return
      off()
      const from = { x: ev.clientX - Math.min(Math.max(sx - r.left, 40), WIDTH - 40), y: ev.clientY - (sy - r.top) }
      flushSync(() => put(from))
      dragWindow(el, ev.clientX, ev.clientY, from, (x, y) => put({ x, y }))
    }
    const off = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', off) }
    addEventListener('pointermove', move); addEventListener('pointerup', off)
  }
  // it grows as one writes, and the browser's window may shrink: its buttons stay on the screen
  useLayoutEffect(() => {
    const el = box.current; if (!at || !el) return
    const keep = () => { if (document.body.classList.contains('carrying')) return; const p = within(el, at.x, at.y); if (p.x !== at.x || p.y !== at.y) setPlace(p) }
    keep()
    const ro = new ResizeObserver(keep); ro.observe(el); addEventListener('resize', keep)
    return () => { ro.disconnect(); removeEventListener('resize', keep) }
  }, [at?.x, at?.y]) // eslint-disable-line react-hooks/exhaustive-deps

  const written = !!(title.trim() || desc.trim() || files.length || up.busy || subs.some(d => d.title.trim()))
  const gone = useRef(false)
  useEffect(() => {
    if (gone.current) return
    keepForm(written ? { key: ask.key, flowId: flow.id, kept: { title, desc, priority, parentId, stepId, subs, who: chosen, start: startWanted, autoClose, files } } satisfies TaskRequest : undefined)
  })
  const onClose = () => { gone.current = true; keepForm(); closed() }
  // «Новая задача» pressed again: with something written here this form answers, on the step asked for if it is of the same cycle
  useEffect(() => {
    taken.current = (flowId, stepId) => {
      if (!written || gone.current) return false
      if (stepId && flowId === flow.id) setStepId(stepId)
      name.current?.focus(); return true
    }
    return () => { taken.current = null }
  })

  // any open task can be the parent, at any depth
  const parents = all.filter(p => p.stepId !== 'done')
  const named = !!(title.trim() || desc.trim())   // a description alone is enough: the name comes by itself
  const save = async () => {
    if (!named || up.busy || gone.current) return
    gone.current = true   // a second Enter makes no second task
    const set = { ...(who ? { assignee: who } : {}), ...(personWorks || atOnce && canStart && !start ? { hold: true } : {}), ...(who && step?.data.kind === 'human' ? { state: 'waiting' as const } : {}) }
    const ids: string[] = []
    try {
      ids.push(await createTask(flow, title.trim() || firstTitle(desc), desc.trim(), priority, parentId || undefined, stepId || undefined, { ...set, ...(autoClose ? { autoClose } : {}), ...(files.length ? { files } : {}) }))
      // children go in the order written, under the new task, on its step
      for (const d of subs.filter(d => d.title.trim()))
        ids.push(await createTask(flow, d.title.trim(), d.desc.trim(), d.priority ?? priority, ids[0], stepId || undefined, set))
    } catch (e) { gone.current = !!ids.length; if (!ids.length) throw e }   // nothing was made: the form keeps what is written
    onClose()
    if (!title.trim()) void settled().then(() => api(`/api/tasks/${ids[0]}/title`, {})).catch(e => console.warn('[new task] title', e))   // the first name stays
    if (start && !atOnce) { await settled(); for (const id of ids) await api(`/api/tasks/${id}/start`, {}).catch(e => console.warn('[new task] start', e)) }
  }
  const n = subs.filter(d => d.title.trim()).length
  const verb = tr('ui.new_task.kind_create_subtask_create_task', { kind: !!(kind === 'subtask'), n: !!(n), n2: (n) ? n : '', n3: n })

  return (
    <div className={at ? 'contents' : 'fixed inset-0 z-[90] !m-0 grid grid-cols-[minmax(0,640px)] anim-fade place-items-start justify-center scrim dialog-inset'} onMouseDown={at ? undefined : onClose}>
      <div ref={box} data-over={up.over || undefined} data-new-task={at ? 'window' : 'middle'} onMouseDown={e => e.stopPropagation()} {...up.bind}
        className={at ? 'float-pane sheet fixed left-0 top-0 z-[90] flex max-h-[calc(100vh-16px)] flex-col overflow-hidden rounded-xl bg-[var(--pane)]'
          : 'flex max-h-[84vh] w-[640px] max-w-full flex-col overflow-hidden rounded-2xl anim-pop bg-[var(--sheet)] shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15'}
        style={at ? { transform: `translate3d(${at.x}px, ${at.y}px, 0)`, width: WIDTH } : undefined}
        onKeyDown={e => {
          if (e.key === 'Escape') { if (at) { e.stopPropagation(); (e.target as HTMLElement).blur() } else onClose() }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
        }}>
        <div onPointerDown={grab} className={`flex h-11 shrink-0 items-center gap-1.5 pl-5 pr-3 text-xs text-zinc-500 ${narrow ? '' : 'cursor-grab select-none active:cursor-grabbing'}`}>
          <span className="truncate">{project?.name}</span><ChevronRight className="h-3 w-3 shrink-0" /><span className="truncate">{flow.name}</span><ChevronRight className="h-3 w-3 shrink-0" />
          <span className="shrink-0 text-zinc-300">{tr('ui.new_task.new', { KINDLabel: KIND[kind].label.toLowerCase() })}</span>
          {!narrow && <span className="ml-auto flex shrink-0 items-center">
            {at ? <button title={tr('ui.new_task.back_to_the_center')} onClick={() => put(null)} className={iconBtn}><Focus className="h-4 w-4" /></button>
              : <button title={tr('ui.new_task.undock_to_a_window')} onClick={() => put({ x: innerWidth - WIDTH - 24, y: 72 })} className={iconBtn}><PictureInPicture2 className="h-4 w-4" /></button>}
            {at && <button title={tr('ui.app.close')} onClick={onClose} className={iconBtn}><X className="h-4 w-4" /></button>}
          </span>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {parentTask && (
            <div className="mx-5 flex items-center gap-1.5 text-xs text-zinc-400">
              <CornerDownRight className="h-3.5 w-3.5 shrink-0" />{' '}{tr('ui.new_task.inside')}{' '}<TypeIcon k={kindOf(parentTask, all)} size={12} /><span className="truncate text-zinc-200">{parentTask.title}</span>
            </div>
          )}
          <div className="px-5 pb-2 pt-1">
            <input ref={name} autoFocus placeholder={desc.trim() ? tr('ui.new_task.the_title_will_appear_by') : ask.hint?.title ?? tr('ui.new_task.what_needs_to_be_done')} value={title} onChange={e => setTitle(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); save() } }}
              className="h-8 w-full bg-transparent text-xl font-semibold leading-8 text-zinc-50 outline-none placeholder:text-zinc-600" />
            <div className="mt-3">{helper.offer ?? <MarkdownField value={desc} onChange={setDesc} placeholder={ask.hint?.desc ?? tr('ui.new_task.description_what_to_do_and')} action={<><AttachButton onClick={up.pick} />{helper.star}</>} />}</div>
            {up.input}<FileRow files={files} uploads={up.uploads} onRemove={id => setFiles(l => l.filter(f => f.id !== id))} className="mt-3" />
          </div>
          <SubDrafts drafts={subs} onChange={setSubs} label={tr('ui.helper.subtasks')} addLabel={tr('ui.new_task.add_subtask')} orgId={project?.orgId} at={{ parent: title, flowId: flow.id, stepId }} />
        </div>
        {/* property chips: what the card has, the rare ones under «Ещё» */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-5 pb-3 pt-px [&>span]:max-w-[220px]">
          <span>
            <Select variant="chip" value={stepId} onChange={v => v && setStepId(v)}
              options={steps.map(s => { const I = stageIcon(s.data); return { value: s.id, label: s.data.title, icon: <I className="h-3.5 w-3.5 text-zinc-400" /> } })} />
          </span>
          {step?.data.kind !== 'end' && <span>
            <Select variant="chip" value={who ?? decides ?? ''} placeholder={AS_CYCLE} allowEmpty={decides ? undefined : AS_CYCLE} emptyIcon={<span className="block h-3.5 w-3.5 rounded-sm border border-dashed border-zinc-500" />}
              onChange={v => setWho(v || undefined)} options={whoOptions(people, offered, me, r => r === decides ? tr('ui.new_task.by_step') : undefined)} />
          </span>}
          <Select variant="chip" value={priority} onChange={v => v && setPriority(v as Task['priority'])}
            options={PRIORITY.map(([p, label]) => ({ value: p, label, icon: <PriorityIcon p={p} /> }))} />
          <span>
            <Select variant="chip" value={parentId} placeholder={tr('ui.new_task.no_parent')} allowEmpty={tr('ui.new_task.no_parent')}
              emptyIcon={<TypeIcon k="subtask" size={13} />} onChange={v => setParentId(v)}
              options={parents.map(p => ({ value: p.id, label: p.title, icon: <TypeIcon k={kindOf(p, all)} size={13} /> }))} />
          </span>
          <button type="button" title={tr('ui.new_task.more')} aria-expanded={more} onClick={() => setMore(v => !v)}
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ring-[0.5px] ring-white/15 hover:bg-white/[0.07] ${more ? 'bg-white/10' : ''} ${autoClose || canStart && startWanted !== undefined && startWanted !== atOnce ? 'text-violet-400' : 'text-zinc-400'}`}><SlidersHorizontal className="h-3.5 w-3.5" /></button>
        </div>
        {more && <div className="shrink-0 space-y-2.5 px-5 pb-3 pt-1">
          {canStart && <Toggle on={start} onChange={setStart} label={tr('ui.new_task.start_at_once')} />}
          <Toggle on={autoClose} onChange={setAutoClose} label={tr('ui.new_task.finish_when_all_subtasks_are')} />
        </div>}
        <div className="flex shrink-0 items-center gap-3 px-5 py-3">
          <span className="flex-1" />
          <button onClick={save} disabled={!named || up.busy}
            className={`${btnPrimary} shrink-0`}>
            {verb}<kbd className="rounded bg-white/20 px-1 text-xs font-normal">⌘↵</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}


type Draft = { id: string; title: string; desc: string; open?: boolean; priority?: Task['priority'] }
const draft = (title = ''): Draft => ({ id: Math.random().toString(36).slice(2), title, desc: '' })

function SubDesc({ d, onChange, orgId, at }: { d: Draft; onChange: (v: string) => void; orgId?: string; at: Around }) {
  const helper = useHelper({ orgId, field: 'task', spot: `sub:${d.id}`, value: d.desc, onChange, at })
  return (
    <div className="mb-1 ml-[30px] mr-2 pb-1">
      {helper.offer ?? <div className="rounded-lg bg-white/[0.04]">
        <textarea rows={2} value={d.desc} onChange={e => onChange(e.target.value)} placeholder={tr('ui.new_task.description_of_the_subtask_for')}
          className="block w-full resize-none bg-transparent px-2 py-1.5 text-xs leading-5 text-zinc-200 outline-none placeholder:text-zinc-600" />
        <div className="flex justify-end px-1.5 pb-1.5">{helper.star}</div>
      </div>}
    </div>
  )
}

/**
 * Subtasks drafted inside the new-task sheet, as a checklist you type into
 *:
 * Enter adds the next row, Backspace in an empty row removes it, ↑/↓ move between rows,
 * a pasted list becomes one row per line, and a row can unfold a short description.
 */
function SubDrafts({ drafts, onChange, label, addLabel, orgId, at }: { drafts: Draft[]; onChange: (d: Draft[]) => void; label: string; addLabel: string; orgId?: string; at: Around }) {
  const refs = useRef(new Map<string, HTMLInputElement>())
  const [focus, setFocus] = useState<string | null>(null)
  useEffect(() => { if (focus) { refs.current.get(focus)?.focus(); setFocus(null) } }, [focus, drafts])
  const put = (i: number, patch: Partial<Draft>) => onChange(drafts.map((d, j) => j === i ? { ...d, ...patch } : d))
  const insertAfter = (i: number, items: Draft[]) => { onChange([...drafts.slice(0, i + 1), ...items, ...drafts.slice(i + 1)]); setFocus(items[items.length - 1].id) }
  const add = () => { const d = draft(); onChange([...drafts, d]); setFocus(d.id) }
  const key = (e: React.KeyboardEvent<HTMLInputElement>, i: number) => {
    const d = drafts[i]
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); insertAfter(i, [draft()]) }
    else if (e.key === 'Backspace' && !d.title && !d.desc) { e.preventDefault(); onChange(drafts.filter((_, j) => j !== i)); setFocus(drafts[i - 1]?.id ?? null) }
    else if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); setFocus(drafts[i - 1].id) }
    else if (e.key === 'ArrowDown' && i < drafts.length - 1) { e.preventDefault(); setFocus(drafts[i + 1].id) }
  }
  const paste = (e: React.ClipboardEvent<HTMLInputElement>, i: number) => {
    const lines = e.clipboardData.getData('text').split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ x]\])\s*/i, '').trim()).filter(Boolean)
    if (lines.length < 2) return
    e.preventDefault()
    const [first, ...rest] = lines
    const head = { ...drafts[i], title: (drafts[i].title + ' ' + first).trim() }
    const more = rest.map(t => draft(t))
    onChange([...drafts.slice(0, i), head, ...more, ...drafts.slice(i + 1)]); setFocus(more[more.length - 1].id)
  }
  return (
    <div className="mx-5 mb-3">
      {drafts.length > 0 && (
        <div className="mb-1 flex items-center gap-2 text-xs text-zinc-500">
          <span className="font-medium text-zinc-400">{label} · {drafts.filter(d => d.title.trim()).length}</span>
        </div>
      )}
      <ol className="space-y-0.5">
        {drafts.map((d, i) => (
          <li key={d.id} className="group rounded-lg hover:bg-white/[0.03] focus-within:bg-white/[0.05]">
            <div className="flex h-8 items-center gap-2 px-1.5">
              <span className="block h-3.5 w-3.5 shrink-0 rounded-full ring-[1.5px] ring-inset ring-zinc-500" />
              <input ref={el => { if (el) refs.current.set(d.id, el); else refs.current.delete(d.id) }} value={d.title}
                onChange={e => put(i, { title: e.target.value })} onKeyDown={e => key(e, i)} onPaste={e => paste(e, i)}
                placeholder={i === 0 ? tr('ui.new_task.title_enter_for_the_next') : tr('ui.app.name')}
                className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600" />
              <button type="button" onClick={() => put(i, { open: !d.open })} title={d.open ? tr('ui.new_task.hide_description') : tr('ui.builder.add_description')}
                className={`grid h-6 w-6 place-items-center rounded-md hover:bg-white/10 hover:text-zinc-100 ${d.open || d.desc ? 'text-violet-400' : 'text-zinc-500 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
                <TextQuote className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => onChange(drafts.filter((_, j) => j !== i))} title={tr('ui.account.remove')}
                className="grid h-6 w-6 place-items-center rounded-md text-zinc-500 opacity-0 hover:bg-white/10 hover:text-zinc-100 group-hover:opacity-100 group-focus-within:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {d.open && <SubDesc d={d} onChange={v => put(i, { desc: v })} orgId={orgId} at={{ ...at, title: d.title }} />}
          </li>
        ))}
      </ol>
      <button type="button" onClick={add} className="mt-0.5 flex h-8 items-center gap-2 rounded-lg px-1.5 text-sm text-zinc-500 hover:text-zinc-200">
        <Plus className="h-3.5 w-3.5" /> {addLabel}
      </button>
    </div>
  )
}
