import { said, tr } from './i18n'
import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import type { Task } from './db'
import { agentGlyph } from './icons'
import { LogoMark } from './Logo'
import type { Receipt } from './receipt-state'
import { api } from './sync'
import { queueWait, retryTask } from './taskui'
import { Waiting } from './Waiting'
import { Lost, useRunMachine } from './runtime'

const Dots = () => <span className="queue-dots shrink-0" aria-hidden><i /><i /><i /></span>

/** Seconds since the agent took it, told by the clock only: nothing here pretends to know how much is left. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round((now - since) / 1000))
  return <span className="shrink-0 tabular-nums text-zinc-500" aria-hidden>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>
}

/**
 * The live line of an agent, in the place where its answer will stand: its face, what it does, how long. One look for a
 * task's thread and for the project manager's chat.
 */
export function LiveLine({ agent, text, live, since, face, onOpen, children }: { agent?: string; text?: string; live?: boolean; since?: number; face?: React.ReactNode; onOpen?: () => void; children?: React.ReactNode }) {
  const G = agent ? agentGlyph({ name: agent }) : null
  const words = <>{agent && <span className="shrink-0 font-semibold text-zinc-100">{agent}</span>}{text && <span className="min-w-0 truncate text-zinc-400">{text}</span>}{live && <Dots />}</>
  return (
    <div role="status" className="live-line flex min-h-5 min-w-0 items-center gap-2 text-xs">
      {face ?? (live && agent ? <LogoMark size={20} hop /> : G && <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-white/[0.09] text-xs"><G style={{ fontSize: 12 }} /></span>)}
      {onOpen ? <button type="button" onClick={onOpen} title={tr('ui.receipt.open_the_work_log')} className="flex min-w-0 items-center gap-1.5 rounded-md hover:[&>span]:text-zinc-100">{words}</button> : <span className="flex min-w-0 items-center gap-1.5">{words}</span>}
      {since !== undefined && <Elapsed since={since} />}
      {children}
    </div>
  )
}

const Act = ({ label, onClick }: { label: string; onClick: () => void }) => <button type="button" onClick={onClick} className="wait-fix shrink-0 rounded-full px-2 py-px font-medium">{label}</button>

/** Under a person's message until the answer comes: taken, at work, or why not and the button that helps. */
export function ReceiptLine({ r, task, comment, stepAgent, onOpen }: { r: Receipt; task: Task; comment: string; stepAgent?: string; onOpen?: (runId: string) => void }) {
  const { runtime, lost } = useRunMachine(task)
  const [error, setError] = useState('')
  const ask = (agent: string) => { setError(''); api(`/api/tasks/${task.id}/ask`, { comment, agent }).catch(e => setError((e as Error).message)) }
  const again = () => { if (r.phase !== 'failed' && r.phase !== 'stopped') return; if (r.again === 'ask') ask(r.agent!); else if (r.phase === 'failed') void retryTask(task); else api(`/api/tasks/${task.id}/start`, {}).catch(e => setError((e as Error).message)) }
  const open = r.runId && onOpen ? () => onOpen(r.runId!) : undefined
  const fail = error && <span role="alert" className="min-w-0 truncate text-rose-300" title={error}>{error}</span>
  const why = said(r.why)?.replace(/\s+/g, ' ')
  // its machine went away: what it did last is not what it does now
  if (lost && (r.phase === 'got' || r.phase === 'works')) return <LiveLine agent={r.agent} onOpen={open}><Lost r={runtime!} /></LiveLine>
  switch (r.phase) {
    case 'sent': return <LiveLine face={<span className="grid h-5 w-5 shrink-0 place-items-center text-zinc-500"><Check className="h-3.5 w-3.5" /></span>} text={tr('ui.pm_chat.sent')} />
    case 'soon': case 'later': {
      if (r.agent) return <LiveLine agent={r.agent} text={tr('ui.receipt.will_answer_when_the_current')} />
      // the step's own run at work: it may stop and go on with the message now
      const now = task.agentRun?.status === 'running' && !task.agentRun.call
      return <LiveLine text={r.phase === 'soon' ? tr('ui.receipt.after_the_current_call') : tr('ui.receipt.will_get_it_on_the')}>{now && <Act label={tr('ui.receipt.send_now')} onClick={() => { setError(''); api(`/api/tasks/${task.id}/now`, {}).catch(e => setError((e as Error).message)) }} />}{fail}</LiveLine>
    }
    case 'got': return <LiveLine agent={r.agent} text={tr('ui.receipt.received')} live since={r.since} onOpen={open} />
    case 'works': return <LiveLine agent={r.agent} text={r.doing} live since={r.since} onOpen={open} />
    case 'wait': return <LiveLine agent={r.agent}><Waiting w={queueWait(task) ?? { kind: 'queue', tasks: [task.id] }} /></LiveLine>
    case 'stopped': return <LiveLine agent={r.agent} text={tr('ui.receipt.stopped')}>{<Act label={tr('ui.onboarding.continue')} onClick={again} />}{fail}</LiveLine>
    case 'failed': return <LiveLine agent={r.agent}><span className="min-w-0 truncate text-rose-300" title={why}>{why ? tr('ui.receipt.failure', { why }) : tr('ui.receipt.failure_2')}</span><Act label={tr('ui.cycle_needs.repeat')} onClick={again} />{fail}</LiveLine>
    case 'nobody': return stepAgent ? <LiveLine text={tr('ui.receipt.no_agent_is_named_there')}><Act label={tr('ui.receipt.ask', { stepAgent })} onClick={() => ask(stepAgent)} />{fail}</LiveLine> : null
  }
}
