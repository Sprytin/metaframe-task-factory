import { tr } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Box, Cloud, Monitor, Play, Plus, Server } from 'lucide-react'
import { db, type Agent, type Runtime, type Task } from './db'
import { taskId } from './keys'
import { slotsOf } from './queue'
import type { Option } from './Select'
import { api } from './sync'

/** Where work goes: the task's own choice, its agent's, the organization's default, this computer. */
export const HERE = 'server', HERE_NAME = tr('shared.runner.this_computer')
export const ENGINES = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
export type Here = Pick<Runtime, 'host' | 'os' | 'engines' | 'noGit'> & { maxRuns: number; fits?: number /* what its memory gives */ }
/** Why an engine cannot work on a machine now; nothing: it can. */
export const lackOf = (r: Pick<Runtime, 'engines' | 'noGit' | 'cloud'>, engine: string | undefined) => {
  const name = ENGINES[(engine ?? 'claude-code') as 'codex'] ?? engine, own = r.engines.find(e => e.engine === (engine ?? 'claude-code'))
  if (r.cloud) return undefined   // it works under the organization's subscriptions
  return !own ? tr('ui.runtime.no', { name }) : !own.login ? tr('ui.runtime.not_signed_in_to', { name }) : r.noGit ? tr('ui.runtime.no_git') : undefined
}
/** Our cloud before its container has come. */
export const preparing = (r?: Runtime) => !!r?.cloud && !r.root
type Work = { t: Task; id: string }

export const MachineIcon = ({ r, className }: { r?: Pick<Runtime, 'box' | 'cloud'>; className?: string }) => { const I = !r ? Server : r.cloud ? Cloud : r.box ? Box : Monitor; return <I className={className} /> }

// this computer's engines cost a start of each to ask: once for the window, again when «Рантаймы» opens
const asked = new Map<string, Promise<Here>>(), known = new Map<string, Here>()   // what was heard last stands while it is asked again
export function refreshHere(org: string) {
  asked.delete(org)
  window.dispatchEvent(new Event('engines-changed'))
}
/** «Задач сразу» of this computer: shown at once, asked again if the server refused. One number for all organizations here. */
export async function setHereSlots(org: string, maxRuns: number) {
  for (const [id, it] of known) { known.set(id, { ...it, maxRuns }); asked.set(id, Promise.resolve(known.get(id)!)) }
  window.dispatchEvent(new Event('engines-changed'))
  try { await api(`/api/runtimes/here?org=${encodeURIComponent(org)}`, { slots: maxRuns }, 'PATCH') }
  catch (e) { asked.clear(); window.dispatchEvent(new Event('engines-changed')); throw e }
}
export function useHere(org?: string, fresh = false) {
  const [here, setHere] = useState(() => org ? known.get(org) : undefined)
  useEffect(() => {
    setHere(org ? known.get(org) : undefined)
    if (!org) return
    if (fresh) asked.delete(org)
    let active = true
    const read = () => {
      const request = asked.get(org) ?? api<Here>(`/api/runtimes/here?org=${encodeURIComponent(org)}`)
      asked.set(org, request)
      void request.then(it => { if (asked.get(org) !== request) return; known.set(org, it); if (active) setHere(it) }, () => { if (asked.get(org) === request) asked.delete(org) })
    }
    read(); window.addEventListener('engines-changed', read)
    return () => { active = false; window.removeEventListener('engines-changed', read) }
  }, [org, fresh])
  return here
}

/** Every place of an organization with what runs there now; a run without a runtime is on this computer. */
export function useMachines(orgId?: string) {
  const found = useLiveQuery(async () => {
    if (!orgId) return
    const projects = await db.projects.where('orgId').equals(orgId).toArray()
    const [list, org, tasks] = await Promise.all([db.runtimes.where('orgId').equals(orgId).sortBy('createdAt'), db.orgs.get(orgId), db.tasks.where('projectId').anyOf(projects.map(p => p.id)).filter(t => t.agentRun?.status === 'running').toArray()])
    return { list, def: org?.runtime ?? HERE, work: tasks.map(t => ({ t, id: taskId(projects.find(p => p.id === t.projectId)!, t) })) }
  }, [orgId])
  const { list, def, work } = found ?? { list: [] as Runtime[], def: HERE, work: [] as Work[] }
  return { ready: !!found, list, def, work, at: (id: string) => work.filter(w => (w.t.agentRun?.runtimeId ?? HERE) === id), name: (id: string) => id === HERE ? HERE_NAME : list.find(r => r.id === id)?.name ?? tr('ui.runtime.disconnected') }
}
export type Machines = ReturnType<typeof useMachines>
/** The default is only for an agent whose engine can work there; the others stay here (`whereOf` in server/runner.ts). */
export const placeOf = (agent: Pick<Agent, 'environment' | 'engine'> | undefined, m: Pick<Machines, 'def' | 'list'>) => {
  const def = m.list.find(r => r.id === m.def)
  return agent?.environment || (def && !lackOf(def, agent?.engine) ? def.id : HERE)
}

/** The manager works on either engine, on records and not on code: no Git is asked of a machine (`fit` in server/pm.ts). */
export const pmLack = (r: Runtime) => { const engines = ['claude-code', 'codex'], lacks = engines.map(e => lackOf({ ...r, noGit: undefined }, e)), there = engines.findIndex(e => r.engines.some(x => x.engine === e)); return lacks.every(Boolean) ? lacks[Math.max(there, 0)] /* the one there needs only a sign-in */ : undefined }
/** The places as rows of a choice: how busy each is, or why it takes nothing; one without the engine is grey. `engine`: an agent's, or what a machine lacks for the work. */
export function placeOptions(m: Machines, here?: Here, engine?: string | ((r: Runtime) => string | undefined)): Option<string>[] {
  const icon = (r?: Runtime) => <MachineIcon r={r} className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
  const state = (tone: string, text: string) => <span className="flex items-center gap-1.5 tabular-nums"><i className={`h-1.5 w-1.5 rounded-full ${tone}`} />{text}</span>
  return [...here?.maxRuns === 0 ? [] : [{ value: HERE, label: HERE_NAME, off: engine === 'antigravity' && (!here || !!lackOf(here, engine)), icon: icon(), hint: here && state('bg-emerald-400', tr('ui.runtime.of', { atLength: m.at(HERE).length, maxRuns: here.maxRuns })) }],
    ...m.list.map(r => { const lacks = typeof engine === 'function' ? engine(r) : engine ? lackOf(r, engine) : undefined
      return { value: r.id, label: r.name, icon: icon(r), off: !!lacks, hint: lacks ?? (preparing(r) ? tr('ui.runtimes.preparing') : !r.online ? state('bg-amber-400', tr('ui.runtime.no_connection')) : r.paused ? state('bg-zinc-500', tr('ui.runtimes.paused')) : state('bg-emerald-400', tr('ui.runtime.of_2', { atLength: m.at(r.id).length, r: slotsOf(r) }))) } })]
}

/** «Подключить» from any list opens the section with its window already up. */
export const connecting = { wanted: false }
export const openRuntimes = () => window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'runtimes' }))
export const connectAction = { label: tr('ui.add_subscription.connect'), icon: <Plus className="h-3.5 w-3.5" />, onClick: () => { connecting.wanted = true; openRuntimes() } }

/** The machine a going run is on, and whether it is away: what its agent did last is then not what it does now. */
export function useRunMachine(task: Task) {
  const id = task.agentRun?.status === 'running' ? task.agentRun.runtimeId : undefined
  const runtime = useLiveQuery(async () => id ? await db.runtimes.get(id) : undefined, [id])
  return { runtime: id ? runtime : undefined, lost: !!id && !!runtime && !runtime.online }
}
export const lostWords = (seenAt: number | undefined, now = Date.now(), words = tr('ui.task_marks.no_connection')) => { const m = seenAt ? Math.floor((now - seenAt) / 60_000) : 0; return tr('ui.runtime.words_m_m_m_min', { words, m: !!(m < 1), m2: !!(!(m < 1)) && !!(m < 60), m3: !(m < 1) && (m < 60) ? m : '', m4: !!(!(m < 1) && !(m < 60)) && !!(m < 1440), floor: !(m < 1) && !(m < 60) && (m < 1440) ? Math.floor(m / 60) : '', floor2: !(m < 1) && !(m < 60) && !(m < 1440) ? Math.floor(m / 1440) : '' }) }
export function Lost({ r, words }: { r: Pick<Runtime, 'seenAt'>; words?: string }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 15_000); return () => clearInterval(t) }, [])
  return <span data-lost className="tabular-nums text-amber-300">{lostWords(r.seenAt, undefined, words)}</span>
}

/** Takes tasks to this computer: the server sees the new place and starts them here. */
export function RunHere({ tasks, className }: { tasks: string[]; className: string }): ReactNode {
  return <button type="button" onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); for (const id of tasks) void db.tasks.update(id, { runtime: HERE, updatedAt: Date.now() }) }}
    className={className}><Play className="h-3 w-3 shrink-0" fill="currentColor" />{tr('ui.runtime.run_here')}</button>
}
