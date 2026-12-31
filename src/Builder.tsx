import { quoted, tr } from './i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Controls, MarkerType, Panel, ReactFlow, ReactFlowProvider, SelectionMode,
  addEdge, useEdgesState, useNodesInitialized, useNodesState, useReactFlow, type Connection,
} from '@xyflow/react'
import { Clipboard, Copy, CopyPlus, Download, FileText, Hand, History, MoreHorizontal, MousePointer2, Plus, Scissors, SquareDashed, Trash2, Upload, X } from 'lucide-react'
import { ALL_SKILLS, CHANNELS, db, normalizeKind, uid, type Agent, type Channel, type Flow, type Runtime, type Skill, type SkillEdge, type StageKind, type StageNode } from './db'
import { usePeople } from './who'
import { AgentsContext, PeopleContext, CountsContext, WorkerSelect, PinButton, pinNote, type InsertRequest, type StepCounts, Lost, LostContext, SkillsContext, TheirSkillsContext, NewSkillContext, SkillSelect, CHANNEL_ICONS, KINDS, stageIcon, edgeTypes, nodeTypes } from './canvas'
import { Select } from './Select'
import { SkillDraft, addSkill, type NewSkill } from './SkillDraft'
import { RightSheet, Tile, ToolbarItems, ToolbarPrimary, btnDanger, copyText, iconBtn, raiseSheet } from './ui'
import { Editable } from './Editable'
import { MarkdownField } from './Markdown'
import { ScheduleEditor, toSpec } from './schedule'
import { DEFAULT_SPEC } from './cron'
import { TokenCount } from './tokens'
import { useHelper } from './Helper'
import { IconPicker } from './icons'
import { TriggerInputs, triggerNote } from './TriggerInputs'
import { useLiveQuery } from 'dexie-react-hooks'
import { createPortal } from 'react-dom'
import { useDismiss, usePlacement } from './popover'
import { mergeShape, same } from './flow-merge'
import { land, read, take, write, writeFile, type Clip } from './clip'
import { keepSteps, keptSteps } from './keep'
import { CanvasMenu } from './CanvasMenu'
import { SchemeHistory } from './SchemeHistory'
import { skillsThere } from './theirs'

const marker = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#8e8e93' }

type Snap = { nodes: StageNode[]; edges: SkillEdge[] }
/** What of the canvas is the cycle itself: no selection, measurements or arrow styles. */
const clean = (s: Snap): Snap => ({
  nodes: s.nodes.map(({ id, type, position, data }) => ({ id, type, position, data })) as StageNode[],
  edges: s.edges.map(({ id, source, target, sourceHandle, targetHandle, type, data, animated }) => ({ id, source, target, sourceHandle, targetHandle, type, data, animated })) as SkillEdge[],
})
/** Puts a merged cycle back on the canvas: the cards and arrows already there keep their selection and measurements. */
const onCanvas = (cur: Snap, next: Snap): Snap => {
  const n = new Map(cur.nodes.map(x => [x.id, x])), e = new Map(cur.edges.map(x => [x.id, x]))
  return { nodes: next.nodes.map(x => ({ ...n.get(x.id), ...x })), edges: next.edges.map(x => ({ markerEnd: marker, ...e.get(x.id), ...x })) }
}

// the real box of a card (see canvas.tsx), plus a little air
const CARD_W = 260, CARD_H = 100
const isFree = (ns: { position: { x: number; y: number } }[], p: { x: number; y: number }) =>
  !ns.some(n => Math.abs(n.position.x - p.x) < CARD_W && Math.abs(n.position.y - p.y) < CARD_H)

const MODES = [['hand', tr('ui.builder.hand_h'), Hand], ['select', tr('ui.builder.select_v'), MousePointer2]] as const
/** A finger has no middle button: while it draws the box, two of them zoom. */
const touch = matchMedia('(pointer: coarse)').matches
const inField = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, [contenteditable]') || !!document.querySelector('.scrim')

export function Builder({ flow }: { flow: Flow }) {
  return <ReactFlowProvider><Canvas key={flow.id} flow={flow} /></ReactFlowProvider>
}

function Canvas({ flow }: { flow: Flow }) {
  // Older flows kept skills on edges: move each onto the stage it leads into.
  const [init] = useState(() => {
    const g = flow  // no forced steps: input, output and «Завершено» can all be deleted
    const nodes = g.nodes.map(n => ({ ...n, data: { ...n.data, kind: normalizeKind(n.data.kind) } }))
    for (const n of nodes) if (n.data.kind === 'trigger') {
      n.data.channel ??= n.data.channels?.[0] ?? 'chat'; delete n.data.channels
      n.data.schedule = toSpec(n.data.schedule)
      if (n.data.title === 'Вход') n.data.title = 'Input'   // i18n: an old name
    }
    for (const e of flow.edges) {
      const t = nodes.find(n => n.id === e.target)
      if (e.sourceHandle !== 'back-out' && e.data?.skill && t && !t.data.skill) t.data.skill = e.data.skill
    }
    // no return edges, the agent moves a task to any step itself.
    const edges = g.edges.filter(e => e.sourceHandle !== 'back-out').map(e => ({ ...e, markerEnd: marker, data: {} }))
    return { nodes, edges }
  })
  const [nodes, setNodes, onNodesChange] = useNodesState<StageNode>(init.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState<SkillEdge>(init.edges)
  const [saved, setSaved] = useState(true)
  const [palette, setPalette] = useState(false)
  const addBtn = useRef<HTMLButtonElement>(null), addPop = useRef<HTMLDivElement>(null)
  const addRect = palette ? addBtn.current?.getBoundingClientRect() ?? null : null
  const addPos = usePlacement(palette, addRect ? new DOMRect(addRect.right - 288, addRect.top, 288, addRect.height) : null, addPop)
  useDismiss(palette, () => setPalette(false), [addBtn, addPop])
  const [prompt, setPrompt] = useState(false)   // the cycle's own prompt, in the sheet a step opens in
  const [history, setHistory] = useState(false), closeHistory = useCallback(() => setHistory(false), [])
  const base = useRef<Snap>(clean(flow))   // the saved cycle as last seen: what differs from it is this canvas's own edit
  const rf = useReactFlow()
  const measured = useNodesInitialized()
  useEffect(() => { if (measured) rf.fitView({ padding: '56px', maxZoom: 1 }) }, [measured]) // eslint-disable-line react-hooks/exhaustive-deps
  // the org's own: another org of his has agents and skills of the same names, and others this cycle cannot use
  const ofOrg = async <T extends { createdAt: number }>(table: { where: (k: 'orgId') => { equals: (v: string) => { sortBy: (k: string) => PromiseLike<T[]> } } }) => {
    const org = (await db.projects.get(flow.projectId))?.orgId
    return org ? await table.where('orgId').equals(org).sortBy('createdAt') : []
  }
  const orgAgents = useLiveQuery(() => ofOrg<Agent>(db.agents), [flow.projectId]), agents = orgAgents ?? []
  const orgId = useLiveQuery(() => db.projects.get(flow.projectId).then(p => p?.orgId), [flow.projectId])
  const people = usePeople(orgId)
  const counts = useLiveQuery(() => db.tasks.where('flowId').equals(flow.id).toArray()
    .then(ts => ts.reduce<Record<string, StepCounts>>((m, t) => {
      const c = (m[t.stepId] ??= { running: 0, queued: 0, waiting: 0 })
      c[t.state === 'failed' || t.state === 'stopped' ? 'queued' : t.state]++
      return m
    }, {})), [flow.id]) ?? {}
  const orgSkills = useLiveQuery(() => ofOrg<Skill>(db.skills).then(a => [...new Set(a.map(x => x.name))]), [flow.projectId]), skillNames = orgSkills ?? ALL_SKILLS
  const machines = useLiveQuery(() => ofOrg<Runtime>(db.runtimes), [flow.projectId]), theirSkills = useMemo(() => skillsThere(machines ?? []), [machines])
  const lost = useCallback((d: StageNode['data']) => d.kind !== 'step' ? [] : [
    ...(d.agent && orgAgents && !orgAgents.some(a => a.name === d.agent) ? [tr('ui.builder.no_agent', { agent: d.agent })] : []),
    ...(d.skill && orgSkills && machines && !orgSkills.includes(d.skill) && !theirSkills.has(d.skill) ? [tr('ui.builder.no_skill', { skill: d.skill })] : []),
  ], [orgAgents, orgSkills, machines, theirSkills])

  // Undo / redo: snapshots of the graph taken right before each change.
  const latest = useRef<Snap>({ nodes, edges })
  latest.current = { nodes, edges }
  const past = useRef<Snap[]>([])
  const future = useRef<Snap[]>([])
  const lastPush = useRef({ key: '', at: 0 })
  const snapshot = (): Snap => ({
    nodes: latest.current.nodes.map(n => ({ ...n, selected: false, data: { ...n.data } })),
    edges: latest.current.edges.map(e => ({ ...e, selected: false, data: { ...e.data } })),
  })
  /** Remember the graph before a change; `key` coalesces a burst of typing into one step. */
  const remember = (key = '') => {
    const now = Date.now()
    if (key && lastPush.current.key === key && now - lastPush.current.at < 1500) { lastPush.current.at = now; return }
    lastPush.current = { key, at: now }
    past.current.push(snapshot()); if (past.current.length > 100) past.current.shift()
    future.current = []
  }
  const travel = (from: typeof past, to: typeof future) => {
    const snap = from.current.pop(); if (!snap) return
    to.current.push(snapshot())
    lastPush.current = { key: '', at: 0 }
    setNodes(snap.nodes); setEdges(snap.edges)
  }
  useEffect(() => {
    if (history) return   // the canvas is away: no key may change it
    const onKey = (e: KeyboardEvent) => {
      if (inField(e.target)) return
      const k = e.key.toLowerCase()
      if (!(e.ctrlKey || e.metaKey)) {
        if (!e.altKey && (k === 'h' || k === 'р')) setMode('hand')   // i18n: the same key on a Russian keyboard
        else if (!e.altKey && (k === 'v' || k === 'м')) setMode('select')   // i18n: the same key on a Russian keyboard
        return
      }
      if (k === 'a' || k === 'ф') { e.preventDefault(); selectAll() }   // i18n: the same key on a Russian keyboard
      else if (k === 'd' || k === 'в') { e.preventDefault(); duplicate() }   // i18n: the same key on a Russian keyboard
      else if ((k === 'z' && e.shiftKey) || k === 'y' || k === 'я' && e.shiftKey || k === 'н') { e.preventDefault(); travel(future, past) }   // i18n: the same key on a Russian keyboard
      else if (k === 'z' || k === 'я') { e.preventDefault(); travel(past, future) }   // i18n: the same key on a Russian keyboard
    }
    const onRemember = (e: Event) => remember((e as CustomEvent<string | undefined>).detail ?? '')
    const onInsert = (e: Event) => insertCard((e as CustomEvent<InsertRequest>).detail)
    // the browser's own copy, cut and paste: they work in any layout, between tabs, and over plain http
    const onCopy = (e: ClipboardEvent) => {
      if (inField(e.target) || !e.clipboardData || getSelection()?.isCollapsed === false) return
      const c = chosen(e.type === 'cut'); if (!c) return
      e.preventDefault(); e.clipboardData.setData('text/plain', write(c)); keepSteps(write(c))
      if (c.cut) removeSelected()
    }
    const onPaste = (e: ClipboardEvent) => {
      const c = inField(e.target) ? undefined : read(e.clipboardData?.getData('text/plain') ?? '')
      if (c) { e.preventDefault(); paste(c) }
    }
    window.addEventListener('copy', onCopy); window.addEventListener('cut', onCopy); window.addEventListener('paste', onPaste)
    window.addEventListener('keydown', onKey)
    window.addEventListener('builder:remember', onRemember)
    window.addEventListener('builder:insert', onInsert)
    return () => {
      window.removeEventListener('copy', onCopy); window.removeEventListener('cut', onCopy); window.removeEventListener('paste', onPaste)
      window.removeEventListener('keydown', onKey); window.removeEventListener('builder:remember', onRemember)
      window.removeEventListener('builder:insert', onInsert)
    }
  })

  // The cycle was saved, here or elsewhere (the project manager, another person, another tab): take in what is new.
  useEffect(() => {
    const was = base.current, theirs = clean(flow), mine = clean(latest.current)
    if (same(was, theirs)) return
    base.current = theirs
    const next = mergeShape(was, mine, theirs)
    if (same(next, mine)) { setSaved(same(mine, theirs)); return }
    // an undo takes back one's own edits, not theirs
    const carry = (s: Snap) => onCanvas(s, mergeShape(mine, clean(s), next))
    past.current = past.current.map(carry); future.current = future.current.map(carry)
    const shown = onCanvas(latest.current, next)
    setNodes(shown.nodes); setEdges(shown.edges)
  }, [flow.nodes, flow.edges]) // eslint-disable-line react-hooks/exhaustive-deps

  // Autosave to the local DB, debounced; a selection or a measurement is not an edit.
  useEffect(() => {
    const mine = clean({ nodes, edges })
    if (same(mine, base.current)) { setSaved(true); return }
    setSaved(false)
    const t = setTimeout(async () => {
      await db.flows.update(flow.id, { ...mine, updatedAt: Date.now() })
      setSaved(true)
    }, 400)
    return () => clearTimeout(t)
  }, [nodes, edges, flow.id])
  // off to another scheme before that: what was just cut or pasted here is saved on the way out
  useEffect(() => () => {
    const mine = clean(latest.current)
    if (!same(mine, base.current)) void db.flows.update(flow.id, { ...mine, updatedAt: Date.now() })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const picked = nodes.filter(n => n.selected)
  const selectedNode = picked.length > 1 ? undefined : picked[0]
  const selectedEdge = picked.length ? undefined : edges.find(e => e.selected)   // a box around cards takes their arrows too
  const selected = !!(selectedNode || selectedEdge)
  useEffect(() => { if (selected) setPrompt(false) }, [selected])   // one sheet at a time
  const unselect = () => { setNodes(ns => ns.map(n => ({ ...n, selected: false }))); setEdges(es => es.map(e => ({ ...e, selected: false }))) }

  const onConnect = (c: Connection) => {
    remember()
    setEdges(es => addEdge({ ...c, id: uid(), type: 'skill', data: { skill: '' }, markerEnd: marker }, es))
  }

  const addStage = (kind: StageKind) => {
    // with a card selected, the new one goes after it, joined by an edge, as the «+» on a card does
    const sel = latest.current.nodes.find(n => n.selected)
    if (sel && kind !== 'trigger' && sel.data.kind !== 'end') { insertCard({ kind, afterNode: sel.id }); setPalette(false); return }
    remember()
    const center = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    const id = uid()
    setNodes(ns => {
      // never on top of another card: the viewport centre if free, else below the lowest card
      let pos = { x: center.x - 112, y: center.y - 40 }
      if (!isFree(ns, pos)) {
        const low = ns.reduce((a, n) => (n.position.y > a.position.y ? n : a), ns[0])
        pos = { x: low.position.x, y: low.position.y + CARD_H + 40 }
      }
      return [...ns.map(n => ({ ...n, selected: false })), {
        id, type: 'stage', position: pos, selected: true,
        data: kind === 'trigger' ? { kind, title: tr('shared.cycle_draft.inbox'), channel: 'chat' as Channel } : { kind, title: KINDS[kind].label },
      }]
    })
    setPalette(false)
  }

  /** Insert a card after a node or into an edge; downstream cards slide right to make room. */
  const insertCard = ({ kind, afterNode, edge }: InsertRequest) => {
    const cur = latest.current
    const e = edge ? cur.edges.find(x => x.id === edge) : undefined
    const src = cur.nodes.find(n => n.id === (afterNode ?? e?.source))
    if (!src) return
    remember()
    const id = uid(), GAP = 300
    const shift = e ? GAP : 0
    // right of the source; with a card already there (and no room made by shifting), the next free row below
    const others = cur.nodes.filter(n => !(shift && n.position.x > src.position.x + 10))
    const pos = { x: src.position.x + GAP, y: src.position.y }
    while (!isFree(others, pos)) pos.y += CARD_H + 40
    const data: StageNode['data'] = kind === 'trigger' ? { kind, title: tr('ui.builder.input'), channel: 'chat' } : { kind, title: KINDS[kind].label }
    const es: SkillEdge[] = [
      ...cur.edges.filter(x => x.id !== e?.id || kind === 'end'),
      { id: uid(), source: src.id, target: id, type: 'skill', data: {}, markerEnd: marker },
      ...(e && kind !== 'end' ? [{ id: uid(), source: id, target: e.target, type: 'skill' as const, data: {}, markerEnd: marker }] : []),
    ]
    setEdges(es)
    setNodes([
      ...cur.nodes.map(n => ({ ...n, selected: false, position: shift && n.position.x > src.position.x + 10 ? { ...n.position, x: n.position.x + shift } : n.position })),
      { id, type: 'stage', position: pos, data, selected: true },
    ])
  }

  const patchNode = (patch: Partial<StageNode['data']>) => {
    remember(`node:${selectedNode?.id}:${Object.keys(patch)[0]}`)
    setNodes(ns => ns.map(n => n.selected ? { ...n, data: { ...n.data, ...patch } } : n))
  }
  // a skill made for a step: the step is kept by its id, the selection may have moved on by the time it is saved
  const [skillFor, setSkillFor] = useState<{ step: string; name: string } | null>(null)
  const skillStep = skillFor && nodes.find(n => n.id === skillFor.step)
  const newSkill = useCallback((step: string, name: string) => setSkillFor({ step, name }), [])
  const saveSkill = async (d: Partial<NewSkill>) => {
    setSkillFor(null)
    if (!skillFor || !orgId) return
    const { name } = await addSkill(orgId, d)
    remember()
    setNodes(ns => ns.map(n => n.id === skillFor.step ? { ...n, data: { ...n.data, skill: name } } : n))
  }
  const patchEdge = (skill: string) => {
    remember(`edge:${selectedEdge?.id}`)
    setEdges(es => es.map(e => e.selected ? { ...e, data: { ...e.data, skill } } : e))
  }
  const removeSelected = () => {
    remember()
    const { nodes } = latest.current
    const gone = new Set(nodes.filter(n => n.selected).map(n => n.id))
    setNodes(ns => ns.filter(n => !gone.has(n.id)))
    setEdges(es => es.filter(e => !e.selected && !gone.has(e.source) && !gone.has(e.target)))
  }

  // Steps as pieces: copied, cut, pasted, doubled, sent to a file and taken from one (src/clip.ts).
  const [mode, setModeNow] = useState<'hand' | 'select'>(() => localStorage.getItem('scheme-mode') === 'select' ? 'select' : 'hand')
  const setMode = (m: 'hand' | 'select') => { localStorage.setItem('scheme-mode', m); setModeNow(m) }
  // React Flow starts every box from nothing; with Shift the cards selected before stay while it is drawn
  const stay = useRef(new Set<string>())
  const onPointerDown = (e: React.PointerEvent) => {
    if (!e.shiftKey || (e.target as Element).closest('.react-flow__node')) return
    stay.current = new Set(latest.current.nodes.filter(n => n.selected).map(n => n.id))
    window.addEventListener('pointerup', () => setTimeout(() => stay.current.clear()), { once: true })
  }
  const box = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), more = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ at: DOMRect; spot?: { x: number; y: number } } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const [refused, setRefused] = useState('')
  useEffect(() => { if (!refused) return; const t = setTimeout(() => setRefused(''), 5000); return () => clearTimeout(t) }, [refused])
  const chosen = (cut = false): Clip | undefined => {
    const ids = new Set(latest.current.nodes.filter(n => n.selected).map(n => n.id))
    return ids.size ? take(latest.current, ids, flow.id, cut) : undefined
  }
  const paste = (clip: Clip, spot?: { x: number; y: number }) => {
    const cur = latest.current, r = box.current!.getBoundingClientRect()
    const got = land(clip, cur.nodes, flow.id, spot ?? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }), uid, !!spot)
    remember()
    setNodes([...cur.nodes.map(n => ({ ...n, selected: false })), ...got.nodes.map(n => ({ ...n, selected: true }) as StageNode)])
    setEdges([...cur.edges.map(e => ({ ...e, selected: false })), ...got.edges.map(e => ({ ...e, id: uid(), type: 'skill', data: {}, markerEnd: marker }))])
    // pasted out of sight: the canvas goes there
    const xs = got.nodes.map(n => n.position.x), ys = got.nodes.map(n => n.position.y)
    const mid = { x: (Math.min(...xs) + Math.max(...xs) + CARD_W) / 2, y: (Math.min(...ys) + Math.max(...ys) + CARD_H) / 2 }, at = rf.flowToScreenPosition(mid)
    if (at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) void rf.setCenter(mid.x, mid.y, { zoom: rf.getZoom(), duration: 200 })
  }
  const copy = (cut = false) => { const c = chosen(cut); if (!c) return; keepSteps(write(c)); void copyText(write(c)); if (cut) removeSelected() }
  const duplicate = () => { const c = chosen(); if (c) paste(c) }
  const selectAll = () => setNodes(ns => ns.map(n => ({ ...n, selected: true })))
  const exportSteps = () => {
    const c = chosen() ?? take(latest.current, new Set(latest.current.nodes.map(n => n.id)))
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([writeFile(c)], { type: 'application/json' }))
    a.href = url; a.download = `${flow.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || tr('ui.app.flow')}.json`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const importSteps = async (f?: File) => {
    const c = f && f.size < 20_000_000 ? read(await f.text()) : undefined
    if (c) paste(c); else if (f) setRefused(tr('ui.builder.there_is_no_flow_in'))
  }
  const onContextMenu = (e: React.MouseEvent) => {
    if (inField(e.target)) return
    e.preventDefault()
    const id = (e.target as Element).closest('.react-flow__node')?.getAttribute('data-id')
    if (id && !latest.current.nodes.find(n => n.id === id)?.selected) setNodes(ns => ns.map(n => ({ ...n, selected: n.id === id })))
    setMenu({ at: new DOMRect(e.clientX, e.clientY, 0, 0), spot: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }) })
  }
  // a card or an arrow already chosen changes nothing when pressed again, but its sheet may lie under the manager
  const again = (e: React.SyntheticEvent) => {
    const id = (e.target as Element).closest('.react-flow__node, .react-flow__edge')?.getAttribute('data-id')
    if (id) raiseSheet(id)
  }
  const menuItems = () => {
    const any = picked.length > 0, kept = read(keptSteps() ?? ''), spot = menu?.spot
    return [
      { label: tr('ui.builder.copy'), icon: <Copy />, keys: 'C', off: !any, onClick: () => copy() },
      { label: tr('ui.builder.cut'), icon: <Scissors />, keys: 'X', off: !any, onClick: () => copy(true) },
      { label: tr('ui.builder.paste'), icon: <Clipboard />, keys: 'V', off: !kept, onClick: () => kept && paste(kept, spot) },
      { label: tr('ui.agents.duplicate'), icon: <CopyPlus />, keys: 'D', off: !any, onClick: duplicate },
      { label: tr('ui.builder.select_all'), icon: <SquareDashed />, keys: 'A', off: !nodes.length, onClick: selectAll },
      { label: any ? tr('ui.builder.export_selection') : tr('ui.builder.export_flow'), icon: <Download />, off: !nodes.length, onClick: exportSteps },
      { label: tr('ui.builder.import_from_file'), icon: <Upload />, onClick: () => file.current?.click() },
      { label: tr('ui.agent_trace.system_prompt'), icon: <FileText />, onClick: () => { unselect(); setPrompt(true); raiseSheet('cycle-prompt') } },
      { label: tr('ui.builder.history'), icon: <History />, onClick: () => { unselect(); setPalette(false); setPrompt(false); setHistory(true) } },
      { label: tr('ui.agents.delete'), icon: <Trash2 />, danger: true, off: !any && !selectedEdge, onClick: removeSelected },
    ]
  }

  return (
    <LostContext.Provider value={lost}><AgentsContext.Provider value={agents}><PeopleContext.Provider value={people}><SkillsContext.Provider value={skillNames}><TheirSkillsContext.Provider value={theirSkills}><NewSkillContext.Provider value={newSkill}><CountsContext.Provider value={counts}>
    <div className="relative flex h-full">
      {/* React Flow's own wheel again: the eased wheel is gone */}
      {/* the dots are a still, distant backdrop: they neither scale nor travel with pan and zoom */}
      <div ref={box} onClick={again} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') again(e) }} onPointerDownCapture={history ? undefined : onPointerDown} onContextMenu={history ? undefined : onContextMenu} className="canvas-dots relative flex-1">
        {history ? <SchemeHistory flow={flow} people={people} onClose={closeHistory} /> : <ReactFlow onMoveStart={() => window.dispatchEvent(new Event('builder:viewport'))}
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={cs => { for (const id of stay.current) for (const c of cs.getForNode(id)) if (c.type === 'select' && !c.selected) cs.remove(c); onNodesChange(cs) }} onEdgesChange={onEdgesChange} onConnect={onConnect}
          onNodeDragStart={() => remember()} onSelectionDragStart={() => remember()}
          selectionOnDrag={mode === 'select'} panOnDrag={mode === 'hand' || (touch ? false : [1])} selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']} deleteKeyCode={['Backspace', 'Delete']}
          onBeforeDelete={async ({ nodes, edges }) => { remember(); return { nodes, edges } }}
          fitView fitViewOptions={{ padding: '56px', maxZoom: 1 }} proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ type: 'skill', markerEnd: marker }}
        >
          <Controls position="bottom-left" showInteractive={false} />
          <Panel position="bottom-center" className="flex gap-0.5 rounded-full bg-[var(--card)] p-1 ring-[0.5px] ring-white/[0.12]">
            {MODES.map(([m, title, I]) => <button key={m} type="button" title={title} aria-label={title} aria-pressed={mode === m} onClick={() => setMode(m)}
              className={`grid h-7 w-7 place-items-center rounded-full transition-colors ${mode === m ? 'bg-violet-600 text-[#fff]' : 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100'}`}><I className="h-4 w-4" /></button>)}
          </Panel>
        </ReactFlow>}
      </div>

      {!history && <ToolbarItems>
        <span role={refused ? 'alert' : undefined} className={`mr-2 text-xs ${refused ? 'text-rose-400' : 'text-zinc-500 max-sm:hidden'}`}>{refused || (saved ? tr('ui.builder.saved') : tr('ui.builder.saving'))}</span>
        <button ref={more} title={tr('ui.builder.flow_actions')} aria-haspopup="menu" aria-expanded={!!menu && !menu.spot} onClick={e => { const at = e.currentTarget.getBoundingClientRect(); setMenu(m => m ? null : { at }) }} className={iconBtn}><MoreHorizontal className="h-4 w-4" /></button>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label={tr('ui.builder.flow_file')} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void importSteps(f) }} />
        <div>
          <ToolbarPrimary ref={addBtn} title={tr('ui.builder.add_step')} onClick={() => setPalette(p => !p)} className="[&_svg]:!size-4 max-sm:!px-1.5" icon={<Plus />}><span className="max-sm:hidden">{tr('shared.pm_tools.step')}</span></ToolbarPrimary>
          {/* in a portal: inside the frosted header its own glass had nothing behind it to frost */}
          {palette && createPortal(
            <div ref={addPop} className="popover anim-pop fixed z-[100] w-72 rounded-xl p-menu shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
              style={{ left: addPos.left, top: addPos.top, visibility: addPos.ready ? undefined : 'hidden' }}>
              {([['trigger', tr('ui.builder.where_tasks_come_from')], ['step', tr('ui.builder.work_of_an_agent_with')], ['human', tr('ui.builder.waits_for_a_person_to')], ['end', tr('ui.builder.the_work_is_finished')]] as Array<[StageKind, string]>).map(([k, hint]) => {
                const { icon: Icon, label, color } = KINDS[k]
                return (
                  <button key={k} onClick={() => addStage(k)}
                    className="group flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-white/[0.09]">
                    <Tile color={color} size={24}><Icon /></Tile>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-zinc-100">{label}</span>
                      <span className="block text-xs text-zinc-500">{hint}</span>
                    </span>
                  </button>
                )
              })}
            </div>, document.body
          )}
        </div>
      </ToolbarItems>}

      {menu && <CanvasMenu key={`${menu.at.x} ${menu.at.y}`} at={menu.at} by={more} items={menuItems()} onClose={closeMenu} />}
      {prompt && !selected && <CyclePrompt flow={flow} onClose={() => setPrompt(false)} />}
      {selected && (
        <Inspector
          orgId={orgId} flowId={flow.id} node={selectedNode} edge={selectedEdge} nodes={nodes}
          onNode={patchNode} onEdge={patchEdge} onDelete={removeSelected}
          onClose={unselect}
        />
      )}
      {skillStep && <SkillDraft place={`skill:${flow.id}:${skillStep.id}`} orgId={orgId} step={skillStep.data} name={skillFor.name} onSave={saveSkill} onClose={() => setSkillFor(null)} />}
    </div>
    </CountsContext.Provider></NewSkillContext.Provider></TheirSkillsContext.Provider></SkillsContext.Provider></PeopleContext.Provider></AgentsContext.Provider></LostContext.Provider>
  )
}

/**
 * The step sheet in the shared sheet language: grouped inset cards
 * as in the task sheet and iOS settings, a quiet caption above each, rows of label and value inside, no loose fields.
 */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3 rounded-lg pl-2.5 pr-1">
      <span className="w-20 shrink-0 text-sm text-zinc-400">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
function Group({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="px-3 pb-4">
      <div className="mb-1.5 px-2 text-xs font-medium text-zinc-400">{title}</div>
      <div className="rounded-xl bg-white/[0.045] p-group ring-[0.5px] ring-white/[0.07]">{children}</div>
      {note && <p className="mt-1.5 px-2 text-xs leading-snug text-zinc-500">{note}</p>}
    </section>
  )
}

/** The cycle's own prompt: its agents get it under their own and the project's, never in place of them. */
function CyclePrompt({ flow, onClose }: { flow: Flow; onClose: () => void }) {
  // the field shows what is typed at once; the base gets it after, as in ProjectSettings
  const [text, setText] = useState(flow.prompt ?? '')
  return (
    <RightSheet width={400} of="cycle-prompt">
      <div className="flex h-12 shrink-0 items-center gap-2 pl-5 pr-3">
        <span className="min-w-0 flex-1 truncate text-xs text-zinc-400">{tr('ui.builder.cycle', { flowName: flow.name })}</span>
        <button onClick={onClose} title={tr('ui.app.close')} className={iconBtn}><X className="h-4 w-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <div className="mb-1.5 px-2 text-xs font-medium text-zinc-400">{tr('ui.builder.system_prompt_of_the_cycle')}</div>
        <MarkdownField value={text} onChange={v => { setText(v); void db.flows.update(flow.id, { prompt: v }) }} minRows={10} label={tr('ui.builder.system_prompt_of_the_cycle')} placeholder={tr('ui.builder.what_every_agent_of_the')} />
        <p className="mt-1.5 px-2 text-xs leading-snug text-zinc-500">{tr('ui.builder.added_to_the_prompts_of')}</p>
      </div>
    </RightSheet>
  )
}

function Inspector({ orgId, flowId, node, edge, onNode, onDelete, onClose, nodes }: {
  orgId?: string; flowId: string; nodes: StageNode[]
  node?: StageNode; edge?: SkillEdge
  onNode: (p: Partial<StageNode['data']>) => void; onEdge: (s: string) => void
  onDelete: () => void; onClose: () => void
}) {
  const kind = node ? KINDS[node.data.kind] : null
  const around = { title: node?.data.title, flowId, stepId: node?.id }
  const aboutHelper = useHelper({ orgId, field: 'step_about', spot: `step_about:${flowId}:${node?.id}`, value: node?.data.subtitle ?? '', onChange: v => onNode({ subtitle: v }), at: around })
  const stepHelper = useHelper({ orgId, field: 'step', spot: `step:${flowId}:${node?.id}`, value: node?.data.prompt ?? '', onChange: v => onNode({ prompt: v }), at: around })
  // the agent's other steps in this cycle: they and this one are one session, unless this step asks for its own
  const also = node?.data.agent && node.data.kind === 'step' ? nodes.filter(n => n.id !== node.id && n.data.kind === 'step' && n.data.agent === node.data.agent && !n.data.fresh).sort((a, b) => a.position.x - b.position.x).map(n => quoted(n.data.title)) : []
  const session = !node || !also.length ? undefined : node.data.fresh ? tr('ui.builder.new_session_on_this_step') : tr('ui.builder.one_session_per_task_the', { also: also.join(', ') })
  return (
    <RightSheet width={400} of={node?.id ?? edge?.id}>
      <div className="flex h-12 shrink-0 items-center gap-2 pl-5 pr-3">
        <span className="flex-1 text-xs text-zinc-400">{kind ? kind.label : tr('ui.builder.link')}</span>
        {node && <button onClick={onDelete} title={tr('ui.builder.delete', { node: !!(node) })} className={iconBtn}><Trash2 className="h-4 w-4" /></button>}
        <button onClick={onClose} title={tr('ui.app.close')} className={iconBtn}><X className="h-4 w-4" /></button>
      </div>
      {node ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex items-start gap-3 px-5 pb-5">
            {kind && (() => { const I = stageIcon(node.data); return (
              <IconPicker value={node.data.icon} color={kind.color} onChange={k => onNode({ icon: k })}><Tile color={kind.color} size={36} corner="lg"><I /></Tile></IconPicker>) })()}
            <div className="min-w-0 flex-1">
              <Editable key={node.id} once id={`step:${node.id}`} value={node.data.title} onSave={v => onNode({ title: v })} label={tr('shared.enrich.step_name')}
                className="-mx-1 block truncate px-1 text-lg font-semibold leading-7 text-zinc-50" />
              {node.data.kind === 'step' && aboutHelper.offer || <div className="-mx-1 flex items-end gap-2 rounded-lg hover:bg-white/[0.04] focus-within:bg-white/[0.06]">
                <textarea rows={2} value={node.data.subtitle ?? ''} placeholder={tr('ui.builder.add_description')}
                  onChange={e => onNode({ subtitle: e.target.value })}
                  className="block min-w-0 flex-1 resize-none bg-transparent px-1 py-0.5 text-sm text-zinc-400 outline-none placeholder:text-zinc-600" />
                {node.data.kind === 'step' && aboutHelper.star}
              </div>}
            </div>
          </div>

          {node.data.kind === 'trigger' && <Group title={tr('ui.builder.source')} note={triggerNote(node.data.channel)}>
            <Row label={tr('ui.builder.channel')}>
              <Select variant="plain" value={node.data.channel ?? ''} onChange={v => onNode({ channel: (v || undefined) as Channel | undefined, trusted: undefined, ...(v === 'cron' && !node.data.schedule ? { schedule: { ...DEFAULT_SPEC } } : {}) })}
                options={CHANNELS.map(([value, label]) => { const Icon = CHANNEL_ICONS[value]; return { value, label, icon: <Icon className="h-4 w-4 shrink-0 text-zinc-400" /> } })} />
            </Row>
            {node.data.channel === 'cron' && <div className="pt-2"><ScheduleEditor value={node.data.schedule} onChange={v => onNode({ schedule: v })} /></div>}
            <TriggerInputs flowId={flowId} node={node} onNode={onNode} Row={Row} />
          </Group>}

          {node.data.kind === 'step' && <>
            <Group title={tr('shared.pm_tools.assignee')} note={node.data.agent && <>{pinNote(node.data.pinned, node.data.agent)}{session && <span className="mt-1 block">{session}</span>}</>}>
              <Row label={tr('shared.pm_tools.agent')}><div className="flex items-center gap-1">
                <div className="min-w-0 flex-1"><WorkerSelect variant="plain" size="md" data={node.data} onChange={onNode} /></div>
                <PinButton size="md" data={node.data} onChange={onNode} />
              </div></Row>
              <Row label={tr('shared.pm_tools.skill')}><SkillSelect id={node.id} variant="plain" size="md" data={node.data} onChange={v => onNode({ skill: v })} /></Row>
              <Lost data={node.data} className="px-2.5 py-1" />
            </Group>
            <Group title={tr('ui.builder.step_result')} note={<><TokenCount text={node.data.prompt ?? ''} className="font-medium text-zinc-400" />{' '}{tr('ui.builder.the_skill_says_how_to')}</>}>
              {stepHelper.offer ?? <><textarea rows={5} className="block w-full resize-none rounded-lg bg-transparent px-2.5 py-2 text-sm leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-500 focus:bg-white/[0.04]" placeholder={tr('ui.builder.what_should_come_out_a')}
                value={node.data.prompt ?? ''} onChange={e => onNode({ prompt: e.target.value })} />
              <div className="flex justify-end p-0.5">{stepHelper.star}</div></>}
            </Group>
          </>}

          {node.data.kind === 'human' && <Group title={tr('shared.pm_tools.assignee')}>
              <Row label={tr('ui.builder.who')}><WorkerSelect variant="plain" size="md" data={node.data} onChange={onNode} /></Row>
            <p className="px-2.5 py-2 text-sm leading-relaxed text-zinc-300">{tr('ui.builder.the_task_stops_here_until')}</p>
          </Group>}
        </div>
      ) : edge ? (
        <div className="px-5 pb-4">
          <p className="text-sm leading-relaxed text-zinc-400">{tr('ui.builder.the_task_follows_this_link')}</p>
          <button onClick={onDelete} className={`${btnDanger} mt-3 -ml-2`}><Trash2 className="h-3.5 w-3.5" />{' '}{tr('ui.builder.delete_link')}</button>
        </div>
      ) : null}
    </RightSheet>
  )
}
