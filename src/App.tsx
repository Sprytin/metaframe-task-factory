import { byName, tr } from './i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { VoiceAnywhere } from './voice'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bot, ChevronRight, CreditCard, Folder, KeyRound, ListOrdered, MessagesSquare, Monitor, PanelLeft, PanelRightClose, Pencil, Plus, Settings2, Shapes, Sparkles, Trash2, X } from 'lucide-react'
import { IconGrid, flowIcon, glyph, setAgentIcons, setSkillIcons } from './icons'
import { preloadEmoji } from './emoji'
import { useApplyAppearance } from './appearance'
import { LogoMark } from './Logo'
import { setFavicon } from './favicon'
import { onboardingOver } from './Onboarding'
import { OrgSettings } from './Settings'
import { AccountPage } from './Account'
import { AdminPage } from './AdminPage'
import { AppearancePage } from './AppearancePage'
import { OrgName, OrgSwitcher, PersonButton } from './identity'
import { LimitsWidget } from './limits'
import { landed, leaveTaskPage, pageTask } from './taskpage'
import { CycleAddress, TaskAddress } from './TaskAddress'
import { NewCycle } from './NewCycle'
import { PmBar, PmButton, PmChat, PmPane } from './PmChat'
import { ProjectHome } from './ProjectHome'
import { ProjectSettings } from './ProjectSettings'
import { FloatingTasks } from './FloatingTasks'
import { openPlaces } from './places'
import { setPmSheet, usePmSheet } from './pmSheet'
import { Editable, editName } from './Editable'
import { createProject, db, deleteFlow, renameFlow, renameProject, type Flow, type Task } from './db'
import { byOrder, saveOrder, useReorder } from './reorder'
import { Builder } from './Builder'
import { Board, useWarmBoards } from './Board'
import { NewTask, keptTask, type TaskRequest } from './NewTask'
import { Agents } from './Agents'
import { Subscriptions } from './Subscriptions'
import { Runtimes } from './Runtimes'
import { Secrets } from './Secrets'
import { SkillsAndTools } from './Skills'
import { ConfirmDialog, PHONE_FULL, RightSheet, RowMenu, Segmented, Tile, ToolbarLeadSlot, ToolbarSlot, WaitCount, raiseSheet, useUpTo } from './ui'
import { pmAsked, standing, waitingFor } from './taskui'
import { push } from './sync'
import { useMyId, usePeople } from './who'

const usePersisted = (key: string) => {
  const [v, setV] = useState<string | null>(() => localStorage.getItem(key))
  useEffect(() => { v ? localStorage.setItem(key, v) : localStorage.removeItem(key) }, [key, v])
  return [v, setV] as const
}

/** The left edge of a column on the right: pulled, it sets the column's width; a double click gives the usual one back.
 *  How much wider than usual the column really is goes to its neighbours as `--pulled`: the board scrolls by that much. */
function PullEdge({ usual, onWidth }: { usual: number; onWidth: (px: string | null) => void }) {
  const edge = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const col = edge.current!.parentElement!, row = col.parentElement!
    const tell = () => row.style.setProperty('--pulled', `${Math.max(0, col.offsetWidth - usual)}px`)
    tell(); const ro = new ResizeObserver(tell); ro.observe(col); return () => { ro.disconnect(); row.style.removeProperty('--pulled') }
  }, [usual])
  return <div ref={edge} role="separator" aria-orientation="vertical" title={tr('ui.app.drag_to_change_the_width')} className="group absolute inset-y-0 -left-2 z-10 flex w-2 cursor-col-resize touch-none items-center justify-center"
    onPointerDown={e => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; const col = e.currentTarget.parentElement!; col.style.width = `${Math.round(col.getBoundingClientRect().right - e.clientX - 4)}px` }}
    onLostPointerCapture={e => { const col = e.currentTarget.parentElement!; if (col.style.width) onWidth(String(col.offsetWidth)) }}
    onDoubleClick={e => { e.currentTarget.parentElement!.style.width = ''; onWidth(null) }}>
    <span className="h-14 w-[3px] rounded-full bg-zinc-400 opacity-0 transition-opacity group-hover:opacity-60 group-active:opacity-100" />
  </div>
}

/** A sidebar row that turns into a name field when clicked. */
function NewItem({ label, onCreate }: { label: string; onCreate: (name: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  if (!open) return (
    <button onClick={() => setOpen(true)}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-zinc-500 hover:text-zinc-200">
      <Plus className="h-3.5 w-3.5" /> {label}
    </button>
  )
  const submit = () => { if (name.trim()) onCreate(name.trim()); setName(''); setOpen(false) }
  return (
    <div className="pl-2 pr-1">
      <input autoFocus value={name} placeholder={tr('ui.app.name')} onChange={e => setName(e.target.value)}
        onBlur={submit} onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setOpen(false) }}
        className="h-8 w-full rounded-md bg-white/[0.06] px-2 text-sm text-zinc-100 outline-none ring-2 ring-violet-500/70" />
    </div>
  )
}

/** One reorder controller per project's list of cycles (hooks can't be called in a loop, so keep their state in one place). */
function useFlowReorders() {
  const [drag, setDrag] = useState<{ pid: string; id: string } | null>(null)
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null)
  return (pid: string, list: Flow[]) => ({
    props: (id: string) => ({
      draggable: true,
      onDragStart: (e: React.DragEvent) => { e.stopPropagation(); e.dataTransfer.setData('reorder/flow', id); setDrag({ pid, id }) },
      onDragEnd: () => { setDrag(null); setOver(null) },
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('reorder/flow') || drag?.pid !== pid) return
        e.preventDefault(); e.stopPropagation()
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
        setOver({ id, after: e.clientY > r.top + r.height / 2 })
      },
      onDrop: (e: React.DragEvent) => {
        const from = e.dataTransfer.getData('reorder/flow'); if (!from || drag?.pid !== pid) return
        e.preventDefault(); e.stopPropagation()
        const ids = list.map(f => f.id).filter(x => x !== from)
        const at = ids.indexOf(id) + (over?.after ? 1 : 0)
        ids.splice(at, 0, from); ids.forEach((fid, i) => db.flows.update(fid, { order: i }))
        setDrag(null); setOver(null)
      },
    }),
    line: (id: string) => over?.id === id && drag?.id !== id && drag?.pid === pid
      ? <span className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-violet-500 ${over.after ? '-bottom-px' : '-top-px'}`} /> : null,
    dim: (id: string) => drag?.id === id ? 'opacity-40' : '',
  })
}

const ORG_TABS = [
  ['manager', MessagesSquare, tr('events.pm_tools.manager'), '#5e5ce6'],
  ['agents', Bot, tr('ui.agents.agents'), '#0a84ff'],
  ['skills', Sparkles, tr('ui.agent_context.skills'), '#bf5af2'],
  ['runtimes', Monitor, tr('ui.app.runtimes'), '#64d2ff'],
  ['subs', CreditCard, tr('ui.app.subscriptions'), '#30d158'],
  ['secrets', KeyRound, tr('ui.agents.secrets'), '#8e8e93'],
] as const
const TITLES: Record<string, string> = { manager: tr('events.pm_tools.organization_manager'), agents: tr('ui.agents.agents'), skills: tr('ui.agent_context.skills'), runtimes: tr('ui.app.runtimes'), subs: tr('ui.app.subscriptions'), secrets: tr('ui.agents.secrets'), mcp: tr('ui.app.mcp_servers'), settings: tr('ui.app.organization_settings'), account: tr('ui.app.my_account'), appearance: tr('ui.app.appearance'), admin: tr('ui.app.admin'), pm: tr('events.pm_tools.project_manager'), project: tr('shared.enrich.project'), 'project-settings': tr('ui.app.project_settings') }

export default function App() {
  useApplyAppearance()
  useWarmBoards()
  const [prewarm, setPrewarm] = useState(false)
  useEffect(() => { const a = setTimeout(() => setPrewarm(true), 600), b = setTimeout(() => setPrewarm(false), 2600); return () => { clearTimeout(a); clearTimeout(b) } }, [])
  const stageRef = useRef<HTMLElement>(null)
  const pmOpen = usePmSheet()
  const asked = <i title={tr('ui.app.waiting_for_approval')} className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
  const [orgId, setOrgId] = usePersisted('orgId')
  const [projectId, setProjectId] = usePersisted('projectId')
  const [flowId, setFlowId] = usePersisted('flowId')
  const [mode, setMode] = usePersisted('flowMode')   // scheme | board
  // the new-task form belongs to the cycle it was opened for and stands above every page, so it can hang beside the work
  const [addingTask, setAddingTask] = useState<TaskRequest | null>(keptTask)
  const openForm = useRef<((flowId: string, stepId?: string) => boolean) | null>(null)
  const [view, setView] = usePersisted('view')       // flow | agents | skills | subs | secrets
  // a page asks to show another view (a waiting task's «Открыть пул»)
  useEffect(() => { const go = (e: Event) => setView((e as CustomEvent<string>).detail); window.addEventListener('sdlc:view', go); return () => window.removeEventListener('sdlc:view', go) }, [setView])
  // a copied task link (#/task/ABC-41) brings you to its cycle; the board then opens the task's page. The manager's answers
  // also link a cycle (#/cycle/<id>, its board is #/board/<id>) and a page (#/open/agents): those hashes go at once, so the same link works twice
  const [sought, setSought] = useState<string | null>(null)   // the task an address names, until it is found
  const [soughtCycle, setSoughtCycle] = useState<{ id: string; mode: string } | null>(null)   // the same for a cycle
  useEffect(() => {
    const go = () => {
      setSought(pageTask())
      const to = location.hash.match(/^#\/(cycle|board|open)\/([\w-]+)$/)
      // no address here is no reason to stop looking: this runs twice at the start in development, the second time after the hash has gone
      if (to || pageTask()) setSoughtCycle(to && to[1] !== 'open' ? { id: to[2], mode: to[1] === 'board' ? 'board' : 'scheme' } : null)
      if (to) {
        history.replaceState(null, '', location.pathname)
        if (to[1] === 'open' && ['manager', 'agents', 'skills', 'mcp', 'runtimes', 'subs', 'secrets', 'project', 'project-settings', 'settings'].includes(to[2])) setView(to[2])
        if (innerWidth < 700) setPmSheet(null)   // on a phone the chat covers what its link opens
      }
    }
    go(); window.addEventListener('hashchange', go); return () => window.removeEventListener('hashchange', go)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const land = async (t: Task) => {
    if (pageTask() !== sought) return setSought(null)   // left meanwhile
    const p = await db.projects.get(t.projectId); if (p) setOrgId(p.orgId)   // the task may be in another organization
    if (innerWidth < 700) setPmSheet(null)
    setProjectId(t.projectId); setFlowId(t.flowId); setView('flow'); if (mode === 'scheme' || !mode) setMode('board')
    await landed(t); setSought(null)
  }
  const landCycle = (f: Flow, orgOf: string) => {
    if (orgOf !== org?.id) setPmSheet(null)   // the chat left open is another organization's
    setOrgId(orgOf); setProjectId(f.projectId); setFlowId(f.id); setView('flow'); setMode(soughtCycle!.mode); setSoughtCycle(null)
  }
  const [openRaw, setOpenRaw] = usePersisted('openProjects')
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [lead, setLead] = useState<HTMLElement | null>(null)
  const open = new Set((openRaw ?? '').split(',').filter(Boolean))
  const toggleOpen = (id: string) => { const n = new Set(open); n.has(id) ? n.delete(id) : n.add(id); setOpenRaw([...n].join(',')) }

  const orgs = useLiveQuery(() => db.orgs.orderBy('createdAt').toArray(), [])
  const org = orgs?.find(o => o.id === orgId) ?? orgs?.[0]
  useEffect(() => { if (org && org.id === orgId) onboardingOver(org.id) }, [org?.id, orgId]) // eslint-disable-line react-hooks/exhaustive-deps
  // names → picked emoji, for places that know an agent or skill only by name (canvas, board, threads)
  const agentIconMap = useLiveQuery(() => db.agents.toArray().then(l => Object.fromEntries(l.map(a => [a.name, a.icon])) as Record<string, string | undefined>), [])
  const skillIconMap = useLiveQuery(() => db.skills.toArray().then(l => Object.fromEntries(l.map(s => [s.name, s.icon])) as Record<string, string | undefined>), [])
  if (agentIconMap) setAgentIcons(agentIconMap)
  if (skillIconMap) setSkillIcons(skillIconMap)
  const projects = useLiveQuery(() => org ? db.projects.where('orgId').equals(org.id).toArray().then(l => l.sort(byOrder)) : [], [org?.id])
  const project = projects?.find(p => p.id === projectId) ?? projects?.[0]
  if (openRaw === null && project) open.add(project.id)
  const pids = projects?.map(p => p.id) ?? []
  const allFlows = useLiveQuery(() => db.flows.where('projectId').anyOf(pids).toArray(), [pids.join()])
  // agents working right now across the organization, shown in the mark
  const working = useLiveQuery(() => db.tasks.where('projectId').anyOf(pids).filter(t => t.state === 'running').count(), [pids.join()]) ?? 0
  useEffect(() => setFavicon(working), [working])   // the tab icon hops and counts them too
  // what waits for the one looking, by cycle. A string: the window is drawn again only when a number changes, not with every write to a task
  const people = usePeople(org?.id), me = useMyId()
  const waits: Record<string, number> = JSON.parse(useLiveQuery(async () => {
    const waiting = await db.tasks.where('projectId').anyOf(pids).filter(t => t.state === 'waiting').toArray()
    return JSON.stringify(Object.fromEntries((allFlows ?? []).map(f => [f.id, waitingFor(me, standing(f, waiting.filter(t => t.flowId === f.id)), people).length])))
  }, [allFlows, people, me]) ?? '{}')
  const flowsOf = (pid: string) => (allFlows ?? []).filter(f => f.projectId === pid).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || byName(a.name, b.name))
  const flow = allFlows?.find(f => f.id === flowId && f.projectId === project?.id) ?? (project ? flowsOf(project.id)[0] : undefined)
  // «no cycle» is said only once the database has answered so for this very place, else it flashes under the loading screen
  const place = project?.id ?? org?.id
  const empty = useLiveQuery(async () => place && !await (project ? db.flows.where('projectId').equals(place) : db.projects.where('orgId').equals(place)).count() ? place : null, [place])
  const noFlow = !flow && !!place && empty === place
  const isFlow = !TITLES[view ?? '']
  const [newCycle, setNewCycle] = useState<string | null>(null)
  const [iconFor, setIconFor] = useState<{ kind: 'flow' | 'project'; id: string; value?: string; color: string; at: DOMRect } | null>(null)
  const pickIcon = (kind: 'flow' | 'project', id: string, value: string | undefined, color: string) => {
    const el = document.querySelector(`[data-row="${id}"]`); if (el) setIconFor({ kind, id, value, color, at: el.getBoundingClientRect() })
  }
  const shown = !!project
  useEffect(() => { if (shown) preloadEmoji() }, [shown])   // 1 MB of names: after the first screen's own data, not beside it
  const [sidebar, setSidebar] = usePersisted('sidebar')   // null = shown, 'hidden'
  const narrow = useUpTo(640), small = useUpTo(1023), laptop = useUpTo(1599)
  // the project's manager stands right of its board for good, unless folded away; where a column does not fit, a bar under the board opens the chat
  const [pmDock, setPmDock] = usePersisted('pmDock')   // null = shown, 'hidden'
  const [pmWidth, setPmWidth] = usePersisted('pmWidth')   // px, null = the usual
  const beside = isFlow && !!flow && (mode === 'board' || mode === 'list') && project, dockable = !small && beside
  const docked = !!dockable && pmDock !== 'hidden', foldPm = () => setPmDock(v => v === 'hidden' ? null : 'hidden')
  // on a board the only chat is its own project's: another one's sheet would cover it and take words meant for this project
  const stray = !!pmOpen && !!beside && (!small || pmOpen !== beside.id)
  useEffect(() => { if (stray) setPmSheet(null) }, [stray])
  /** The sidebar's «Менеджер проекта»: beside a board, another project's manager comes with that project's board. */
  const pickPm = (id: string) => {
    if (dockable && dockable.id === id) return foldPm()
    if (pmOpen === id && raiseSheet('pm')) return   // open under another sheet
    if (!beside || beside.id === id) return setPmSheet(pmOpen === id ? null : id)
    leaveTaskPage(); setProjectId(id); setFlowId(null); setPmDock(null); setPmSheet(id)
  }
  // at phone width, and on a laptop beside the manager, the rail stays and the full panel slides over the page, closing once something is chosen
  const rail = narrow || docked && laptop
  const [over, setOver] = useState(false)
  const folded = rail ? !over : sidebar === 'hidden'
  // unfolded by someone it slides in; there from the start, it just stands
  const [wasFolded, setWasFolded] = useState(folded), [slides, setSlides] = useState(false)
  if (wasFolded !== folded) { setWasFolded(folded); setSlides(true) }
  const toggleSidebar = () => rail ? setOver(v => !v) : setSidebar(v => v === 'hidden' ? null : 'hidden')
  useEffect(() => setOver(false), [rail, view, orgId, projectId, flowId, newCycle, pmOpen])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); toggleSidebar() } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rail])
  /** Another organization: its own projects; a page every organization has stays open. */
  const pickOrg = (id: string) => {
    if (id === org?.id) return
    leaveTaskPage()   // else its address opens that task, and its organization, on the next reload
    setOrgId(id); setProjectId(null); setFlowId(null); setPmSheet(null)
    if (view === 'project' || view === 'project-settings' || view === 'pm' || view === 'account' || view === 'appearance' || view === 'admin') setView('flow')
  }
  // left, removed from or deleted: another organization opens on its work, not on the settings of a place he did not choose
  useEffect(() => {
    if (!orgs?.length || !orgId || orgs.some(o => o.id === orgId)) return
    let stale = false
    // an organization just joined is in the database a moment before this list has it
    void db.orgs.get(orgId).then(o => { if (o || stale) return; setOrgId(orgs[0].id); setProjectId(null); setFlowId(null); setPmSheet(null); setView('flow') })
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgs, orgId])
  const openOrgPage = (to: 'settings' | 'invite') => { setView('settings'); if (to === 'invite') setInviting(n => n + 1) }
  const [inviting, setInviting] = useState(0)
  const [confirm, setConfirm] = useState<{ kind: 'project' | 'flow'; id: string; name: string; flows?: number } | null>(null)
  const projReorder = useReorder('project', projects ?? [], saveOrder(db.projects))
  useEffect(() => { if (view === 'manager') setPmSheet(null) }, [view])   // a project's chat left open would cover the organization's
  // the sections can be dragged too
  const [tabOrder, setTabOrder] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('navOrder') ?? '[]') } catch { return [] } })
  const tabPlace = (id: string) => tabOrder.indexOf(id) + 1 || (id === 'manager' ? 0 : 99)   // an order kept before the manager came has it first
  const tabs = [...ORG_TABS].sort((a, b) => tabPlace(a[0]) - tabPlace(b[0]))
  const tabReorder = useReorder('nav', tabs.map(t => ({ id: t[0] as string })), ids => { setTabOrder(ids); localStorage.setItem('navOrder', JSON.stringify(ids)) })
  const flowReorders = useFlowReorders()
  const flowReorder = (pid: string) => flowReorders(pid, flowsOf(pid))
  const board = mode === 'board' || mode === 'list'
  // the board gone from the screen (another section, another organization) leaves the task's page too, else coming back
  // to the cycle would open the task instead of the board
  const boardShown = isFlow && board ? org?.id : undefined, wasShown = useRef(boardShown)
  useEffect(() => { if (wasShown.current && wasShown.current !== boardShown && !boardShown) leaveTaskPage(); wasShown.current = boardShown }, [boardShown])

  // pressed again while the form hangs with something written in it: the form stays, what is written is not lost
  const newTask = (flow: Flow, stepId?: string, hint?: TaskRequest['hint']) => {
    if (!openForm.current?.(flow.id, stepId)) setAddingTask({ key: Date.now(), flowId: flow.id, flow, stepId, hint })
  }

  const projectName = project && <Editable key={project.id} value={project.name} onSave={n => renameProject(project.id, n)} className="truncate" />

  const row = (active: boolean) => `flex h-8 w-full items-center gap-2.5 rounded-lg pr-2 text-sm ${
    active ? 'bg-white/[0.1] text-zinc-50' : 'text-zinc-300 hover:bg-white/[0.04] group-hover:bg-white/[0.04]'}`

  return (
    <ToolbarSlot.Provider value={slot}><ToolbarLeadSlot.Provider value={lead}>
    <FloatingTasks />
    <VoiceAnywhere />
    {sought && <TaskAddress key={sought} at={sought} onFound={land} onClose={leaveTaskPage} />}
    {soughtCycle && <CycleAddress key={soughtCycle.id} id={soughtCycle.id} onFound={landCycle} onClose={() => setSoughtCycle(null)} />}
    {addingTask && <NewTask key={addingTask.key} ask={addingTask} narrow={narrow} taken={openForm} onClose={() => setAddingTask(null)} />}
      {/* the organisation's pages render once, unseen, shortly after start, so their data is cached and the first switch to
          any of them draws complete; toolbar portals are off inside */}
      {org && prewarm && <div hidden aria-hidden><ToolbarSlot.Provider value={null}><ToolbarLeadSlot.Provider value={null}>
        <Agents orgId={org.id} /><SkillsAndTools orgId={org.id} /><SkillsAndTools orgId={org.id} tools /><Subscriptions orgId={org.id} /><Secrets orgId={org.id} />
      </ToolbarLeadSlot.Provider></ToolbarSlot.Provider></div>}
    <div className="backdrop flex h-full overflow-hidden">
      {/* Sidebar: navigation only */}
      {iconFor && <IconGrid anchor={iconFor.at} value={iconFor.value} color={iconFor.color} onClose={() => setIconFor(null)}
        onChange={k => { iconFor.kind === 'flow' ? db.flows.update(iconFor.id, { icon: k }) : db.projects.update(iconFor.id, { icon: k }) }} />}
      {/* the sidebar folds away to the left, as in macOS apps */}
      {rail && over && <><div className="fixed inset-0 z-30 anim-fade scrim" onMouseDown={() => setOver(false)} /><div className="w-[60px] shrink-0" /></>}
      <aside key={folded ? 'rail' : rail ? 'over' : 'full'} className={`side flex shrink-0 flex-col overflow-hidden ${folded ? 'w-[60px]' : `w-60 ${slides ? 'anim-side' : ''} ${rail ? 'over fixed inset-y-0 left-0 z-40' : ''}`}`}>
        {/* folded, the sidebar keeps a rail of icons */}
        {folded ? (
          <div className="flex min-h-0 w-[60px] flex-1 flex-col items-center">
            <button onClick={toggleSidebar} title={tr('ui.app.expand_the_panel_ctrl')} className="mt-4 grid h-11 w-11 place-items-center rounded-lg hover:bg-white/[0.06]"><LogoMark size={36} count={working} /></button>
            <div className="mt-2"><OrgSwitcher rail org={org} orgs={orgs ?? []} onPick={pickOrg} onOpen={openOrgPage} /></div>
            <div className="mt-2 flex flex-col items-center gap-1">
              {tabs.map(([id, Icon, label, color]) => (
                <button key={id} onClick={() => setView(id)} title={label}
                  className={`grid h-9 w-9 place-items-center rounded-lg ${view === id ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`}><Tile color={color}><Icon /></Tile></button>
              ))}
            </div>
            <div className="my-3 h-px w-6 bg-white/10" />
            <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
              {projects?.flatMap(p => flowsOf(p.id)).map(f => { const FI = flowIcon(f); return (
                <button key={f.id} onClick={() => { leaveTaskPage(); setProjectId(f.projectId); setFlowId(f.id); setView('flow') }} title={`${projects?.find(p => p.id === f.projectId)?.name} · ${f.name}`}
                  className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-lg ${isFlow && f.id === flow?.id ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`}>
                  <FI className="h-4 w-4" style={{ color: f.color }} /><WaitCount corner n={waits[f.id] ?? 0} />
                </button>
              ) })}
            </div>
            <div className="py-2.5">{org && <LimitsWidget rail orgId={org.id} onOpen={() => setView('subs')} />}<PersonButton rail onOpen={setView} /></div>
          </div>
        ) : (
        <div className="flex w-60 min-h-0 flex-1 flex-col">
        {/* the product mark, written by hand and slightly tilted */}
        <div className="flex h-[64px] shrink-0 items-center gap-2.5 px-4 pt-2">
          <LogoMark size={36} count={working} /><span className="wordmark mt-1 select-none">MetaFrame</span>
        </div>
        {/* the organization is named above everything that belongs to it */}
        <div className="shrink-0 px-2.5 pt-2"><OrgSwitcher org={org} orgs={orgs ?? []} onPick={pickOrg} onOpen={openOrgPage} /></div>
        <nav className="flex-1 space-y-6 overflow-y-auto px-2.5 pb-4 pt-2">
          <div className="space-y-0.5">
            {tabs.map(([id, Icon, label, color]) => (
              <button key={id} {...tabReorder.props(id)} onClick={() => setView(id)} className={`${row(view === id)} relative pl-1.5 ${tabReorder.dim(id)}`}>
                {tabReorder.line(id)}<Tile color={color}><Icon /></Tile><span>{label}</span>
              </button>
            ))}
          </div>

          <div>
            <div className="mb-1 flex h-6 items-center px-2 text-xs font-semibold text-zinc-500">{tr('ui.app.projects')}</div>
            {projects?.map(p => {
              const expanded = open.has(p.id)
              const pflows = flowsOf(p.id)
              return (
                <div key={p.id} {...projReorder.props(p.id)} className={projReorder.dim(p.id)}>
                  <div className="relative">
                    {projReorder.line(p.id)}
                    <div className="group relative">
                      <button data-row={p.id} onClick={() => { if (!expanded) toggleOpen(p.id); setProjectId(p.id); setView('project') }} className={`${row(view === 'project' && project?.id === p.id)} !pr-10 pl-1`}>
                        <span onClick={e => { e.stopPropagation(); toggleOpen(p.id) }} className="-m-1 grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-white/10"><ChevronRight className={`h-3 w-3 text-zinc-500 transition-transform ${expanded ? 'rotate-90' : ''}`} /></span>
                        {(() => { const PI = glyph(p.icon, Folder); return <PI className={`h-4 w-4 shrink-0 text-violet-400 ${p.icon ? '' : 'fill-violet-500/25'}`} /> })()}
                        <Editable id={`row:${p.id}`} value={p.name} onSave={n => renameProject(p.id, n)} className="min-w-0 flex-1 truncate text-left" />{!expanded && <>{pmAsked(p) && asked}<WaitCount n={pflows.reduce((n, f) => n + (waits[f.id] ?? 0), 0)} /></>}
                      </button>
                      <RowMenu className="absolute right-2 top-1.5" items={[
                        { label: tr('ui.app.rename'), icon: <Pencil />, onClick: () => editName(`row:${p.id}`) },
                        { label: tr('ui.app.change_icon'), icon: <Shapes />, onClick: () => pickIcon('project', p.id, p.icon, '#0a84ff') },
                        { label: tr('ui.app.project_settings'), icon: <Settings2 />, onClick: () => { setProjectId(p.id); setView('project-settings') } },
                        { label: tr('ui.app.delete_project'), icon: <Trash2 />, danger: true, onClick: () => setConfirm({ kind: 'project', id: p.id, name: p.name, flows: pflows.length }) },
                      ]} />
                    </div>
                  </div>
                  {expanded && (
                    <div className="space-y-0.5">
                      {pflows.map(f => {
                        const FIcon = flowIcon(f)
                        return (
                        <div key={f.id} {...flowReorder(p.id).props(f.id)} className={`relative ${flowReorder(p.id).dim(f.id)}`}>
                          {flowReorder(p.id).line(f.id)}
                          <div className="group relative">
                            <button data-row={f.id} onClick={() => { leaveTaskPage(); setProjectId(p.id); setFlowId(f.id); setView('flow') }}
                              className={`${row(isFlow && f.id === flow?.id)} !pr-10 pl-[34px]`}>
                              <FIcon className="h-3.5 w-3.5 shrink-0" style={{ color: f.color }} />
                              <Editable id={`row:${f.id}`} value={f.name} onSave={n => renameFlow(f.id, n)} className="min-w-0 flex-1 truncate text-left" /><WaitCount n={waits[f.id] ?? 0} />
                            </button>
                            <RowMenu className="absolute right-2 top-1.5" items={[
                              { label: tr('ui.app.rename'), icon: <Pencil />, onClick: () => editName(`row:${f.id}`) },
                              { label: tr('ui.app.change_icon'), icon: <Shapes />, onClick: () => pickIcon('flow', f.id, f.icon, f.color) },
                              { label: tr('ui.app.how_to_take_tasks'), icon: <ListOrdered />, onClick: () => openPlaces(f.id, true) },
                              { label: tr('ui.app.delete_cycle'), icon: <Trash2 />, danger: true, onClick: () => setConfirm({ kind: 'flow', id: f.id, name: f.name }) },
                            ]} />
                          </div>
                        </div>
                      )})}
                      <button onClick={() => setNewCycle(p.id)} className="flex h-8 w-full items-center gap-2 rounded-lg pl-[38px] pr-2 text-sm text-zinc-500 hover:text-zinc-200">
                        <Plus className="h-3.5 w-3.5" />{' '}{tr('shared.cycle_draft.new_cycle')}
                      </button>
                      {/* the project's standing manager session */}
                      <button onClick={() => pickPm(p.id)} className={`${row(pmOpen === p.id || docked && project?.id === p.id)} pl-[34px]`}>
                        <MessagesSquare className="h-3.5 w-3.5 shrink-0 text-violet-400" /><span className="flex-1 truncate text-left">{tr('events.pm_tools.project_manager')}</span>{pmAsked(p) && asked}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {org && <NewItem label={tr('ui.app.new_project')} onCreate={async name => {
              const p = await createProject(org.id, name); setProjectId(p.id); setFlowId(null); setView('flow'); toggleOpen(p.id)
            }} />}
          </div>
        </nav>
        {/* the person sits at the bottom, apart from the organization */}
        {/* no divider: on the backdrop a line ran into the stage edge */}
        <div className="flex shrink-0 items-center gap-1 p-2.5"><div className="min-w-0 flex-1"><PersonButton onOpen={setView} /></div>{org && <LimitsWidget orgId={org.id} onOpen={() => setView('subs')} />}</div>
        </div>
        )}
      </aside>
      {confirm && <ConfirmDialog
        title={confirm.kind === 'project' ? tr('ui.app.delete_project_2', { confirmName: confirm.name }) : tr('ui.app.delete_cycle_2', { confirmName: confirm.name })}
        text={confirm.kind === 'project' ? tr('ui.app.all_its_cycles_and_their', { flows: confirm.flows }) : tr('ui.app.the_cycles_flow_and_all')}
        action={tr('ui.agents.delete')} onClose={() => setConfirm(null)}
        onConfirm={() => { /* the server takes its cycles and tasks with it, or refuses it all */ confirm.kind === 'project' ? push({ table: 'projects', op: 'delete', id: confirm.id }) : deleteFlow(confirm.id); if (confirm.id === flow?.id || confirm.id === project?.id) setFlowId(null) }} />}

      {/* the work sits on a rounded stage over the window backdrop */}
      <main ref={stageRef} className={`stage my-2 mr-2 flex flex-1 flex-col overflow-hidden ${docked ? 'min-w-[600px]' : 'min-w-0'}`}>
        {/* Unified toolbar: title leading, view switch centered, page actions trailing */}
        <header className="relative flex h-12 shrink-0 items-center gap-3 px-4">
          <button onClick={toggleSidebar} title={folded ? tr('ui.app.expand_the_sidebar_ctrl') : tr('ui.app.collapse_the_sidebar_ctrl')}
            className="-ml-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100">
            <PanelLeft className="h-4 w-4" />
          </button>
          {/* a cycle's name ends before the switch, which hangs in the middle of the header */}
          <div className={`min-w-0 ${isFlow && flow ? 'min-[901px]:max-w-[calc(50%-166px)]' : ''}`}>
            <div className="flex text-base font-semibold leading-5 text-zinc-50">{isFlow && flow ? <Editable key={flow.id} id={`flow:${flow.id}`} value={flow.name} onSave={n => renameFlow(flow.id, n)} className="truncate" />
              : view === 'project' && project ? projectName : <span className="truncate">{isFlow ? noFlow && tr('ui.app.no_cycle') : TITLES[view!]}</span>}</div>
            <div className="flex text-xs leading-4 text-zinc-500">{isFlow || view === 'pm' || view === 'project-settings' ? projectName : view === 'project' ? tr('shared.enrich.project') : view === 'account' || view === 'appearance' ? tr('ui.app.only_for_you') : view === 'admin' ? tr('ui.app.whole_server') : org && <OrgName org={org} className="truncate" />}</div>
          </div>
          <div ref={setLead} className="ml-3 flex items-center gap-1 empty:hidden" />
          {isFlow && flow && (
            <div className="absolute left-1/2 w-60 -translate-x-1/2 max-[900px]:static max-[900px]:translate-x-0">
              <Segmented size="sm" value={mode === 'list' ? 'list' : board ? 'board' : 'scheme'} onChange={m => { leaveTaskPage(); setMode(m) }} options={[['scheme', tr('ui.app.flow')], ['board', tr('ui.app.board')], ['list', tr('ui.app.list')]]} />
            </div>
          )}
          <div className="ml-auto flex items-center gap-1">{dockable && !docked && <PmButton of={dockable} short onClick={foldPm} />}<div ref={setSlot} className="flex items-center gap-1" /></div>
        </header>
        {/* the project manager: the one right sheet, over whatever he is looking at; it lives in the
            stage with the other sheets, or it would lie over every one of them */}
        {pmOpen && !stray && (() => { const pp = projects?.find(x => x.id === pmOpen); return pp && (
          <RightSheet width={400} className={PHONE_FULL} of="pm"><PmPane of={pp} close={tr('ui.app.close')} icon={<X className="h-4 w-4" />} onClose={() => setPmSheet(null)} /></RightSheet>) })()}
        {newCycle && <NewCycle projectId={newCycle} orgId={org?.id} onClose={() => setNewCycle(null)} onCreated={(f, opens) => {
          setProjectId(newCycle); setFlowId(f.id); setView('flow')
          if (opens) { leaveTaskPage(); setMode(opens.on === 'task' ? 'board' : 'scheme') }
          if (opens?.on === 'task') newTask(f, opens.stepId, opens.hint)
        }} />}

        <div className="stage-body relative min-h-0 flex-1 overflow-hidden">
          {view === 'agents' && org ? <Agents orgId={org.id} />
            : (view === 'skills' || view === 'mcp') && org ? <SkillsAndTools orgId={org.id} tools={view === 'mcp'} />
            : view === 'secrets' && org ? <div className="h-full overflow-y-auto"><Secrets orgId={org.id} /></div>
            : view === 'pm' && project ? <PmChat of={project} />
            : view === 'manager' && org ? <PmChat key={org.id} of={org} />
            : view === 'project' && project ? <ProjectHome project={project} onOpenFlow={f => { setFlowId(f.id); setView('flow') }} onSettings={() => setView('project-settings')} />
            : view === 'project-settings' && project ? <div className="h-full overflow-y-auto"><ProjectSettings key={project.id} project={project} /></div>
            : view === 'settings' && org ? <div className="h-full overflow-y-auto"><OrgSettings key={org.id} org={org} inviting={inviting} /></div>
            : view === 'account' ? <div className="h-full overflow-y-auto"><AccountPage /></div>
            : view === 'appearance' ? <div className="h-full overflow-y-auto"><AppearancePage /></div>
            : view === 'admin' ? <div className="h-full overflow-y-auto"><AdminPage /></div>
            : view === 'runtimes' && org ? <div className="h-full overflow-y-auto"><Runtimes orgId={org.id} /></div>
            : view === 'subs' && org ? <div className="h-full overflow-y-auto"><Subscriptions orgId={org.id} /></div>
            : flow && board ? <Board key={flow.id} flow={flow} layout={mode === 'list' ? 'list' : 'board'} onNewTask={stepId => newTask(flow, stepId)} />
            : flow ? <Builder flow={flow} />
            : noFlow && <div className="grid h-full place-items-center text-sm text-zinc-500">{tr('ui.app.create_a_project_it_starts')}</div>}
        </div>
        {beside && small && <PmBar of={beside} onClick={() => setPmSheet(beside.id)} />}
      </main>
      {docked && dockable && <aside aria-label={tr('events.pm_tools.project_manager')} style={{ width: pmWidth ? +pmWidth : undefined }} className="pm-dock relative my-2 mr-2 flex w-[360px] min-w-[320px] max-w-[50vw] flex-col max-[1599px]:w-[320px]"><PullEdge usual={laptop ? 320 : 360} onWidth={setPmWidth} /><PmPane of={dockable} close={tr('ui.app.collapse')} icon={<PanelRightClose className="h-4 w-4" />} onClose={foldPm} /></aside>}
    </div>
    </ToolbarLeadSlot.Provider></ToolbarSlot.Provider>
  )
}
