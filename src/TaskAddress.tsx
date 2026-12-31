import { tr } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Flow, type Task } from './db'
import { keyHolders, tasksAt } from './keys'
import { btnSecondary } from './ui'

/**
 * Finds the task an address names and hands it on; one that comes with the next sync is still found. Nothing after a
 * moment, or several projects with one key, one of whose tasks may be
 * deleted: it says so, and a person chooses.
 */
export function TaskAddress({ at, onFound, onClose }: { at: string; onFound: (t: Task) => void; onClose: () => void }) {
  const read = useLiveQuery(async () => {
    const [tasks, projects, orgs] = await Promise.all([db.tasks.toArray(), db.projects.toArray(), db.orgs.toArray()])
    const { found, sure } = tasksAt(at, tasks.filter(t => projects.some(p => p.id === t.projectId)), keyHolders(projects, orgs))
    return { sure, found: found.map(task => {
      const p = projects.find(x => x.id === task.projectId)
      return { task, place: [p?.name, orgs.find(o => o.id === p?.orgId)?.name].filter(Boolean).join(' · ') }
    }) }
  }, [at])
  const waited = useWaited()
  const found = read?.found, one = read?.sure ? read.found[0].task : undefined
  useEffect(() => { if (one) onFound(one) }, [one]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = !!found && !one && (found.length > 0 || waited)
  if (!shown) return null
  const name = at.split('/')[0], title = found.length > 1 ? tr('ui.task_address.exists_in_several_projects', { name }) : found.length ? tr('ui.task_address.one_of_the_tasks_was', { name }) : tr('ui.task_address.task_not_found', { name })
  return (
    <Notice title={title} onClose={onClose}>
      {found.length > 0 && <div className="-mx-2 mt-3 max-h-[50vh] overflow-y-auto">{found.map(({ task, place }) => (
        <button key={task.id} onClick={() => onFound(task)} className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.06]">
          <span className="block truncate text-sm text-zinc-100">{task.title}</span><span className="block truncate text-xs text-zinc-400">{place}</span>
        </button>))}</div>}
    </Notice>
  )
}

/** The same for a cycle's address: hands on the cycle with its organization, or says there is none for this person. */
export function CycleAddress({ id, onFound, onClose }: { id: string; onFound: (f: Flow, orgId: string) => void; onClose: () => void }) {
  const read = useLiveQuery(async () => {
    const flow = await db.flows.get(id), project = flow && await db.projects.get(flow.projectId), org = project && await db.orgs.get(project.orgId)
    return { flow, orgId: org?.id }
  }, [id])
  const waited = useWaited(), orgId = read?.orgId
  useEffect(() => { if (read?.flow && orgId) onFound(read.flow, orgId) }, [orgId]) // eslint-disable-line react-hooks/exhaustive-deps
  return read && !orgId && waited ? <Notice title={tr('ui.task_address.cycle_not_found_or_no')} onClose={onClose} /> : null
}

/** A moment for the next sync to bring what the address names. */
function useWaited() {
  const [waited, setWaited] = useState(false)
  useEffect(() => { const t = setTimeout(() => setWaited(true), 1500); return () => clearTimeout(t) }, [])
  return waited
}

function Notice({ title, onClose, children }: { title: string; onClose: () => void; children?: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-[90] grid anim-fade place-items-center scrim p-4" onMouseDown={onClose}>
      <div role="dialog" aria-label={title} onMouseDown={e => e.stopPropagation()} className="anim-pop w-full max-w-[360px] rounded-2xl bg-[var(--sheet)] p-5 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15">
        <div className="text-base font-semibold text-zinc-50 [overflow-wrap:anywhere]">{title}</div>
        {children}
        <div className="mt-5 flex justify-end"><button autoFocus onClick={onClose} className={btnSecondary}>{tr('ui.app.close')}</button></div>
      </div>
    </div>,
    document.body,
  )
}
