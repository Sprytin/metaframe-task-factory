import { tr } from './i18n'
import { useState } from 'react'
import { Play, Square } from 'lucide-react'
import type { Flow, Task } from './db'
import { api } from './sync'
import { startStep } from './start'
import { workerOf } from './people'
import { btnPlain } from './ui'

/** A person may start it here: not at its end, not failed (that has «Повторить»), and an agent is ahead. */
export const canStart = (task: Task, flow: Flow) => task.kind !== 'epic' && task.stepId !== 'done' && task.state !== 'failed' && !!startStep(flow.nodes, flow.edges, task.stepId, n => !!workerOf(n.data, task))

/**
 * «Запустить» / «Стоп» of a task. The server does
 * both: start works the task's step now (or the next step with an agent), stop ends the run and keeps the task in place.
 * Nothing to do (a person's step, the end) draws nothing; a failed task has its own «Повторить».
 */
export function RunButton({ task, flow, small }: { task: Task; flow: Flow; small?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const stop = !!task.agentRun
  if (task.kind === 'epic' || task.stepId === 'done') return null
  if (!stop && !canStart(task, flow)) return null
  const I = stop ? Square : Play, label = stop ? tr('ui.run_button.stop') : tr('ui.run_button.start')
  const title = error || (stop ? tr('ui.run_button.stop_the_agent_the_task') : task.state === 'stopped' ? tr('ui.run_button.continue_from_the_same_place') : tr('ui.run_button.start_the_agent'))
  const go = async () => {
    setBusy(true); setError('')
    try { await api(`/api/tasks/${task.id}/${stop ? 'stop' : 'start'}`, {}) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return (
    <button type="button" data-run={stop ? 'stop' : 'start'} disabled={busy} title={title} aria-label={label}
      onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); void go() }}
      className={small
        ? `grid h-5 w-5 shrink-0 place-items-center rounded-md opacity-0 hover:bg-white/10 focus-visible:opacity-100 disabled:opacity-40 group-hover:opacity-100 ${error ? 'text-rose-300' : 'text-zinc-400 hover:text-zinc-100'}`
        : `${btnPlain} shrink-0 ${error ? 'text-rose-300' : ''}`}>
      <I className={small ? 'h-3 w-3' : 'h-3.5 w-3.5'} fill="currentColor" />{!small && (error ? tr('ui.run_button.did_not_work') : label)}
    </button>
  )
}
