import { tr } from './i18n'
import {
  BaseEdge, EdgeLabelRenderer, Handle, Position, getBezierPath, useNodeConnections, useReactFlow,
  type EdgeProps, type NodeProps,
} from '@xyflow/react'
import { Face, useMyId, whoOptions } from './who'
import { isPerson, present, refName, stepPerson, type Person } from './people'
import { Bot, CheckCircle2, Clock, GitPullRequest, Inbox, MessageSquare, MessageSquarePlus, Pin, Plus, Send, Siren, Sparkles, TriangleAlert, UserRound, Webhook, type LucideIcon } from 'lucide-react'
import { createContext, useContext, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Select } from './Select'
import { useDismiss, usePlacement } from './popover'
import { SchedulePicker, type ScheduleSpec } from './schedule'
import { DEFAULT_SPEC } from './cron'
import { CHANNELS, type Agent, type Channel, type SkillEdge, type StageKind, type StageNode } from './db'
import { OffBadge, SwitchTrack, Tile } from './ui'
import { Editable } from './Editable'
import { agentGlyph, glyph, guessGlyph, skillGlyph } from './icons'

export const KINDS: Record<StageKind, { label: string; icon: LucideIcon; tone: string; color: string; hint: string }> = {
  trigger: { label: tr('ui.builder.input'),    icon: Inbox,     color: 'var(--color-sky-400)', tone: 'bg-[#40c8e0] text-[#fff]', hint: tr('ui.builder.where_tasks_come_from') },
  step:    { label: tr('shared.pm_tools.step'),     icon: Bot,       color: 'var(--color-violet-500)', tone: 'bg-[#0a84ff] text-[#fff]', hint: tr('ui.builder.work_of_an_agent_with') },
  human:   { label: tr('ui.task_panel.person'), icon: UserRound, color: 'var(--color-amber-400)', tone: 'bg-[#ff9f0a] text-[#fff]', hint: tr('ui.builder.waits_for_a_person_to') },
  end:     { label: tr('shared.flow_edit.done'), icon: CheckCircle2, color: 'var(--color-emerald-500)', tone: 'bg-[#30d158] text-[#fff]', hint: tr('ui.builder.the_work_is_finished') },
}

export const CHANNEL_ICONS: Record<Channel, LucideIcon> = {
  chat: MessageSquare, telegram: Send, github: GitPullRequest, alert: Siren, cron: Clock, webhook: Webhook,
}

/** The agents of the cycle's org. */
export const AgentsContext = createContext<Agent[]>([])
export const PeopleContext = createContext<Person[]>([])
export const SkillsContext = createContext<string[]>([])
/** The skills that stand on connected computers, with the names of those. */
export const TheirSkillsContext = createContext<Map<string, string[]>>(new Map())
/** Opens the creation of a skill for a step (by node id); saved, it stands on that step. */
export const NewSkillContext = createContext<(step: string, name: string) => void>(() => {})
/** What a step names and the organization does not have: a card from another one keeps its settings, and says so. */
export const LostContext = createContext<(d: StageNode['data']) => string[]>(() => [])
export function Lost({ data, className = '' }: { data: StageNode['data']; className?: string }) {
  return useContext(LostContext)(data).map(x => <div key={x} data-lost className={`flex items-center gap-1.5 text-xs text-amber-300 ${className}`}><TriangleAlert className="h-3 w-3 shrink-0" /><span className="truncate" title={x}>{x}</span></div>)
}
export type StepCounts = { running: number; queued: number; waiting: number }
export const CountsContext = createContext<Record<string, StepCounts>>({})

/** Ask the builder to insert a card: after a node, or into an edge. */
export type InsertRequest = { kind: StageKind; afterNode?: string; edge?: string }
const insert = (r: InsertRequest) => window.dispatchEvent(new CustomEvent('builder:insert', { detail: r }))
const remember = (key?: string) => window.dispatchEvent(new CustomEvent('builder:remember', { detail: key }))

const handle = '!h-2 !w-2 !border-0 !bg-zinc-500 opacity-0 transition-opacity group-hover:opacity-100'

/** Small switch: is this step on. */
function StageSwitch({ id, on }: { id: string; on: boolean }) {
  const rf = useReactFlow<StageNode>()
  return (
    <button title={on ? tr('ui.canvas.step_on') : tr('ui.canvas.step_off')} onPointerDown={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); remember(); rf.setNodes(ns => ns.map(n => n.id === id ? { ...n, data: { ...n.data, disabled: !n.data.disabled } } : n)) }}
      className={`nodrag relative z-10 h-[14px] w-[24px] shrink-0 rounded-full transition-colors ${on ? 'bg-violet-600' : 'bg-white/20'}`}>
      <span className={`absolute top-[2px] h-[10px] w-[10px] rounded-full bg-[#fff] shadow transition-all ${on ? 'left-[12px]' : 'left-[2px]'}`} />
    </button>
  )
}

/** Tasks on a step: a quiet line of state counts at the bottom of the card. */
function TaskLine({ c }: { c?: StepCounts }) {
  if (!c || !(c.running + c.queued + c.waiting)) return null
  return (
    <div className="flex items-center gap-3 px-3 pb-2.5 text-xs text-zinc-500">
      {c.running > 0 && <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />{c.running}{' '}{tr('shared.pm_watch.in_progress')}</span>}
      {c.waiting > 0 && <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-amber-400" />{c.waiting}{' '}{tr('ui.canvas.waiting')}</span>}
      {c.queued > 0 && <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full ring-1 ring-inset ring-zinc-500" />{c.queued}{' '}{tr('ui.canvas.in_queue')}</span>}
    </div>
  )
}

const HUMAN = '@human'
/**
 * Who works the step: an agent of the org or a person. The
 * same agent on several steps carries the task in one session. Under the list, once an agent is chosen, «Новая
 * сессия»: this step in a session of its own.
 */
export function WorkerSelect({ data, onChange, variant, size = 'sm' }: { data: StageNode['data']; onChange: (p: Partial<StageNode['data']>) => void; variant?: 'plain'; size?: 'sm' | 'md' }) {
  const agents = useContext(AgentsContext), people = useContext(PeopleContext), me = useMyId()
  const human = data.kind === 'human', icon = size === 'sm' ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'
  const known = new Map(agents.map(a => [a.name, a]))
  if (data.agent && !human && !known.has(data.agent)) known.set(data.agent, { name: data.agent } as Agent)
  const pick = (v: string) => {
    const person = isPerson(v) ? v : undefined, kind: StageKind = person || v === HUMAN ? 'human' : 'step'
    // a card still under its stock name follows the change; a name of one's own stays
    const title = data.title === KINDS[data.kind].label ? KINDS[kind].label : data.title
    onChange(kind === 'human' ? { kind, title, person, agent: undefined, fresh: undefined, pinned: undefined } : { kind, title, person: undefined, agent: v, ...(v ? {} : { fresh: undefined, pinned: undefined }) })
  }
  // a step for a person names them; with several people it can also stay with whoever leads the task
  const decides = human ? stepPerson({ data }, people) : undefined
  const gone = human && data.person && !present(people).some(p => p.userId === data.person) ? data.person : undefined
  return <Select size={size} variant={variant} search={tr('ui.task_panel.person_or_agent')} value={human ? gone ?? decides?.userId ?? HUMAN : data.agent ?? ''} placeholder={tr('ui.canvas.no_agent')} allowEmpty={tr('ui.canvas.no_agent')} onChange={pick}
    emptyIcon={<Bot className={`${icon} text-zinc-500`} />}
    mark={data.fresh && !human && data.agent ? <span key="fresh" title={tr('ui.canvas.new_session_on_this_step')} className="anim-pop grid h-4 w-4 shrink-0 place-items-center text-violet-400"><MessageSquarePlus className="h-3.5 w-3.5" /></span> : undefined}
    options={[
      ...whoOptions(people, [], me),
      ...(gone ? [{ value: gone, label: refName(people, gone), hint: tr('ui.canvas.outside_the_organization'), group: tr('ui.canvas.people'), icon: <Face who={gone} people={people} size={18} /> }] : []),
      ...(present(people).length === 1 ? [] : [{ value: HUMAN, label: tr('ui.task_panel.person'), hint: tr('ui.canvas.whoever_leads_the_task'), group: tr('ui.canvas.people'), icon: <UserRound className={`${icon} text-amber-300`} /> }]),
      ...[...known.values()].map(a => { const I = agentGlyph(a); return { value: a.name, label: a.name, group: tr('ui.agents.agents'), icon: <I className={icon} /> } }),
    ]}
    footer={!human && data.agent ? (
      // a setting of the step, not one more choice: its name stands under the names above, its switch at their right edge
      <button type="button" role="switch" aria-checked={!!data.fresh} title={tr('ui.canvas.the_agent_starts_this_step')} onClick={e => { e.stopPropagation(); onChange({ fresh: !data.fresh || undefined }) }}
        className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors ${data.fresh ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'}`}>
        <span className="w-3.5 shrink-0" /><span className="min-w-0 flex-1 truncate">{tr('shared.runner.new_session')}</span>
        <SwitchTrack on={!!data.fresh} />
      </button>) : undefined} />
}

/** What the pin means, in one line: the step's agent is the only one who works here, or the one a task's executor replaces. */
export const pinNote = (pinned: boolean | undefined, agent: string, many = false) => pinned
  ? tr('ui.canvas.pinned_always_leads_even_if', { many: !!(many), agent })
  : tr('ui.canvas.default_agent_if_the_task')
/** The pin looks the same on the card, in the step's sheet and in a task: filled on a tint when pinned, an outline when not. */
export const pinLook = (on: boolean) => `rounded-md transition-colors ${on ? 'bg-violet-500/20 text-violet-400 hover:bg-violet-500/30' : 'text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200'}`
export const PinGlyph = ({ on }: { on: boolean }) => <Pin fill={on ? 'currentColor' : 'none'} className="h-3.5 w-3.5" />
/** Right of the agent's name: pins the agent to the step and lets it go. */
export function PinButton({ data, onChange, size = 'sm' }: { data: StageNode['data']; onChange: (p: Partial<StageNode['data']>) => void; size?: 'sm' | 'md' }) {
  const on = !!data.pinned
  if (data.kind !== 'step' || !data.agent) return null
  return <button type="button" aria-label={tr('ui.canvas.pin_the_agent')} aria-pressed={on} title={pinNote(on, data.agent)} onClick={e => { e.stopPropagation(); onChange({ pinned: !on || undefined }) }}
    className={`nodrag nokey relative grid shrink-0 place-items-center ${size === 'sm' ? 'h-6 w-6' : 'h-7 w-7 after:absolute after:-inset-1 pointer-coarse:after:-inset-2'} ${pinLook(on)}`}><PinGlyph on={on} /></button>
}

/** The step's skill, on its card and in its panel: one of the organization's, or a new one made right here. */
export function SkillSelect({ id, data, onChange, variant, size = 'sm' }: { id: string; data: StageNode['data']; onChange: (skill: string) => void; variant?: 'plain'; size?: 'sm' | 'md' }) {
  const skills = useContext(SkillsContext), theirs = useContext(TheirSkillsContext), create = useContext(NewSkillContext)
  const icon = size === 'sm' ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'
  return <Select size={size} variant={variant} value={data.skill ?? ''} placeholder={variant ? tr('ui.select.choose') : tr('shared.pm_tools.skill')} emptyIcon={<Sparkles className={`${icon} text-zinc-500`} />} allowEmpty={tr('ui.canvas.no_skill')} onChange={onChange}
    action={{ label: tr('ui.skill_draft.new_skill'), icon: <Plus className="h-3.5 w-3.5 shrink-0" />, onClick: words => create(id, words) }}
    options={[...new Set([...skills, ...theirs.keys(), ...(data.skill ? [data.skill] : [])])].map(x => { const I = skillGlyph({ name: x }); return { value: x, label: x, hint: theirs.get(x)?.join(', '), icon: <I className={icon} /> } })} />
}

/**
 * The card's parameters as stacked blocks under a hairline, one full-width picker per parameter, as in the first
 * version.
 */
function Sentence({ id, data }: { id: string; data: StageNode['data'] }) {
  const rf = useReactFlow<StageNode>()
  const set = (patch: Partial<StageNode['data']>) => {
    remember(); rf.setNodes(ns => ns.map(n => n.id === id ? { ...n, data: { ...n.data, ...patch } } : n))
  }
  const line = 'space-y-1.5 px-node pb-node pt-1'
  if (data.kind === 'trigger') return (
    <div className={line}>
      <Select size="sm" value={data.channel ?? ''} placeholder={tr('ui.builder.channel')} emptyIcon={<MessageSquare className="h-3.5 w-3.5 shrink-0 text-zinc-500" />} onChange={v => set({ channel: (v || undefined) as Channel | undefined, ...(v === 'cron' && !data.schedule ? { schedule: { ...DEFAULT_SPEC } } : {}) })}
        options={CHANNELS.map(([value, label]) => { const I = CHANNEL_ICONS[value]; return { value, label, icon: <I className="h-3.5 w-3.5 shrink-0" /> } })} />
      {data.channel === 'cron' && <SchedulePicker value={data.schedule as ScheduleSpec | undefined} onChange={v => set({ schedule: v })} />}
    </div>
  )
  if (data.kind === 'step' || data.kind === 'human') return (
    <div className={line}>
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1"><WorkerSelect data={data} onChange={set} /></div>
        <PinButton data={data} onChange={set} />
      </div>
      {data.kind === 'step' && <SkillSelect id={id} data={data} onChange={v => set({ skill: v })} />}
      <Lost data={data} />
    </div>
  )
  return null
}

/** Insert menu: the three kinds of cards. Anchored to a point on screen. */
function InsertMenu({ at, onPick, onClose }: { at: DOMRect; onPick: (k: StageKind) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const pos = usePlacement(true, at, ref, 256, 'center')
  useDismiss(true, onClose, [ref])
  return createPortal(
    <div ref={ref} className="popover anim-pop fixed z-[100] w-64 rounded-xl p-menu shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
      {(['step', 'human', 'trigger', 'end'] as StageKind[]).map(k => {
        const { icon: Icon, label, color, hint } = KINDS[k]
        return (
          <button key={k} onClick={() => onPick(k)} className="group flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-white/[0.09]">
            <Tile color={color} size={22}><Icon /></Tile>
            <span className="min-w-0">
              <span className="block text-sm text-zinc-100">{label}</span>
              <span className="block text-xs text-zinc-500">{hint}</span>
            </span>
          </button>
        )
      })}
    </div>,
    document.body,
  )
}

function PlusButton({ onPick, className = '' }: { onPick: (k: StageKind) => void; className?: string }) {
  const [at, setAt] = useState<DOMRect | null>(null)
  return (
    <>
      <button data-add-step title={tr('ui.builder.add_step')} onPointerDown={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); setAt(at ? null : e.currentTarget.getBoundingClientRect()) }}
        className={`nodrag nopan grid h-6 w-6 place-items-center rounded-full bg-[var(--control)] text-zinc-200 shadow ring-[0.5px] ring-white/15 transition hover:scale-110 hover:bg-violet-600 hover:text-[#fff] ${className}`}>
        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
      </button>
      {at && <InsertMenu at={at} onClose={() => setAt(null)} onPick={k => { setAt(null); onPick(k) }} />}
    </>
  )
}

/** The step's name on its card; the first press selects the card and opens its sheet, maybe right over it. */
function StepName({ id, title, className }: { id: string; title: string; className: string }) {
  const rf = useReactFlow<StageNode>()
  return <Editable value={title} to={`step:${id}`} className={className}
    onSave={v => { remember(); rf.setNodes(ns => ns.map(n => n.id === id ? { ...n, data: { ...n.data, title: v } } : n)) }} />
}

/** The terminal step: where finished work lands. It cannot be switched off or followed by anything. */
function EndCard({ id, data, selected, count }: { id: string; data: StageNode['data']; selected: boolean; count?: StepCounts }) {
  const Icon = stageIcon(data)
  const n = (count?.queued ?? 0) + (count?.running ?? 0) + (count?.waiting ?? 0)
  return (
    <div className={`relative flex w-44 items-center gap-2.5 rounded-3xl bg-[var(--card)] px-3 py-3 shadow-[0_1px_3px_rgba(0,0,0,.4)] ${selected ? 'outline-2 outline-violet-500' : 'ring-[0.5px] ring-emerald-400/40'}`}>
      <Handle type="target" position={Position.Left} className={handle} />
      <Tile color={KINDS.end.color} size={28} corner="lg"><Icon /></Tile>
      <div className="min-w-0">
        <StepName id={id} title={data.title} className="block truncate text-sm font-semibold text-zinc-50" />
        {n > 0 && <div className="text-xs text-zinc-500">{n} {n === 1 ? tr('ui.canvas.task') : n < 5 ? tr('ui.sdlc_mcp.tasks') : tr('ui.canvas.tasks')}</div>}
      </div>
    </div>
  )
}

export function StageCard({ id, data, selected }: NodeProps<StageNode>) {
  const counts = useContext(CountsContext)[id]
  if (data.kind === 'end') return <EndCard id={id} data={data} selected={!!selected} count={counts} />
  return <WorkCard id={id} data={data} selected={selected} counts={counts} />
}

function WorkCard({ id, data, selected, counts }: { id: string; data: StageNode['data']; selected?: boolean; counts?: StepCounts }) {
  const hasNext = useNodeConnections({ handleType: 'source' }).length > 0
  const kind = KINDS[data.kind]
  const Icon = stageIcon(data)
  const on = !data.disabled
  return (
    <div className={`group relative w-60 rounded-3xl bg-[var(--card)] shadow-[0_1px_3px_rgba(0,0,0,.4)] transition-shadow ${on ? '' : 'col-off node-off'} ${
      selected ? 'outline-2 outline-violet-500' : 'ring-[0.5px] ring-white/[0.12] hover:ring-white/20'}`}>
      {data.kind !== 'trigger' && <Handle type="target" position={Position.Left} className={handle} />}
      <div className={on ? '' : 'off-dim'}>
        <div className="flex items-start gap-2.5 px-3 pb-2.5 pt-3">
          <Tile color={kind.color} size={28} corner="lg"><Icon /></Tile>
          <div className="min-w-0 flex-1 pr-8">
            <StepName id={id} title={data.title} className="block truncate text-sm font-semibold leading-5 text-zinc-50" />
            {data.subtitle && <div className="line-clamp-2 text-xs leading-snug text-zinc-500">{data.subtitle}</div>}
          </div>
        </div>
        <Sentence id={id} data={data} />
        <TaskLine c={counts} />
      </div>
      <div className="absolute right-3 top-[16px]"><StageSwitch id={id} on={on} /></div>
      {!on && <span className="absolute -top-2.5 left-4 z-10"><OffBadge /></span>}
      <Handle type="source" position={Position.Right} className={handle} />
      {!hasNext && (
        <div className="absolute -right-10 top-1/2 -translate-y-1/2 opacity-80 transition-opacity group-hover:opacity-100">
          <PlusButton onPick={k => insert({ kind: k, afterNode: id })} />
        </div>
      )}
    </div>
  )
}

/** A connection with a small "+" in the middle to insert a card into it. */
export function SkillEdgeView(p: EdgeProps<SkillEdge>) {
  const [path, x, y] = getBezierPath(p)
  return (
    <>
      <BaseEdge id={p.id} path={path} markerEnd={p.markerEnd} style={{ stroke: p.selected ? 'var(--color-violet-500)' : 'var(--edge)', strokeWidth: 1.5 }} />
      <EdgeLabelRenderer>
        <div data-link={p.id} className="nodrag nopan pointer-events-auto absolute"
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          <PlusButton className="opacity-60 hover:opacity-100" onPick={k => insert({ kind: k, edge: p.id })} />
        </div>
      </EdgeLabelRenderer>
    </>
  )
}

export const nodeTypes = { stage: StageCard }
export const edgeTypes = { skill: SkillEdgeView }

/** The glyph a card shows: the channel for an input, a person for a human step, else the step's own glyph. */
export function stageIcon(d: StageNode['data']): LucideIcon {
  // a chosen icon wins for every kind; «Завершено» and the entry ignored it
  if (d.kind === 'trigger') return glyph(d.icon, d.channel ? CHANNEL_ICONS[d.channel] : Inbox)
  if (d.kind === 'human') return glyph(d.icon, UserRound)
  if (d.kind === 'end') return glyph(d.icon, CheckCircle2)
  return glyph(d.icon ?? guessGlyph(d.title) ?? guessGlyph(d.skill), Bot)
}
