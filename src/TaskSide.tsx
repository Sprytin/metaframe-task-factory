import { tr } from './i18n'
import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, DollarSign, Minus, Percent } from 'lucide-react'
import type { RunDoc, StageNode, Task } from './db'
import { isPerson, stepPerson, workerOf, type Person } from './people'
import { nameOf } from './who'
import { StateGlyph, Time, fmtPrice, long, useNow, weekHint, type workStats } from './taskui'
import { passed, total, type Times } from './stepTime'
import { PinGlyph, pinNote } from './canvas'
import { InfoHint } from './ui'

/** What the work cost: an icon and a number each, as on a board card; tokens are in «Аудит». */
export function Spent({ s }: { s: ReturnType<typeof workStats> }) {
  const item = (hint: string | undefined, I: typeof Percent, v: string) => <span title={hint} className={`flex items-center gap-0.5 whitespace-nowrap ${I === Percent ? 'flex-row-reverse' : ''}`}><I className="h-3 w-3 text-zinc-500" />{v}</span>
  return <span data-testid="spent" className="flex items-center gap-2.5 text-xs tabular-nums text-zinc-400">
    {item(s.priceUnknown ? tr('ui.task_side.price_unknown') : tr('ui.task_side.spent_in_dollars'), DollarSign, s.priceUnknown ? '?' : fmtPrice(s.usd).replace('$', ''))}
    {s.weekPct > 0 && item(weekHint(s), Percent, s.weekPct < 0.1 ? '< 0,1' : s.weekPct.toFixed(1).replace('.', ','))}
  </span>
}

const waited = (people: Person[]) => people.filter(p => !p.left).length > 1 ? tr('ui.task_side.was_waiting_for_an_answer') : tr('ui.task_side.was_waiting_for_you')
/** Two numbers for the whole task, never one: what its agents worked and what it waited for a person. The queue is neither. */
export function Totals({ tasks, people }: { tasks: Task[]; people: Person[] }) {
  const now = useNow(), all = tasks.flatMap(t => t.spent ? Object.values(passed(t.spent, now).steps) : [])
  const agent = total(all, 'agent'), person = total(all, 'person')
  return !agent && !person ? null : <div data-testid="totals" className="flex flex-wrap gap-x-3 gap-y-1 pl-3 text-xs text-zinc-300">
    {agent > 0 && <Time of="agent" plain>{tr('ui.task_side.agents')}{' '}{long(agent)}</Time>}{person > 0 && <Time of="person" plain>{waited(people)} {long(person)}</Time>}</div>
}
const StepTimes = ({ t, className = '' }: { t?: Times; className?: string }) => !t?.agent && !t?.person ? null
  : <span data-testid="step-times" className={`flex gap-2 whitespace-nowrap text-[11px] leading-[14px] text-zinc-400 ${className}`}>
    {!!t.agent && <Time of="agent" plain title={tr('ui.task_side.agents_worked')}>{long(t.agent)}</Time>}{!!t.person && <Time of="person" plain title={tr('ui.task_side.waited_for_a_person')}>{long(t.person)}</Time>}</span>

const tone = (t: Task) => t.stepId === 'done' ? 'bg-emerald-500/[0.1] ring-emerald-500/35' : t.state === 'waiting' ? 'bg-amber-400/[0.09] ring-amber-400/40' : t.state === 'failed' ? 'bg-rose-500/[0.08] ring-rose-500/35' : t.state === 'running' ? 'bg-violet-500/[0.12] ring-violet-500/45' : 'bg-white/[0.05] ring-white/10'

/**
 * The cycle as a route: the step the task stands on is open and bright, with who has it now; the others are quiet lines
 *. Where there is no room for a column only the open step shows, the rest by a press.
 */
export function Route({ task, stages, at, people, runs, step, agent, where, why }: {
  task: Task; stages: Array<{ id: string; data?: StageNode['data'] }>; at: number; people: Person[]
  runs: RunDoc[]   // oldest first: a passed step names the agent that worked it, not the one chosen since
  step: ReactNode; agent?: ReactNode; where?: ReactNode; why?: string   // what changes the step and who has the task; why this one was chosen
}) {
  const [all, setAll] = useState(false), now = useNow(), times = task.spent && passed(task.spent, now).steps
  return <ol data-testid="who-steps">
    {stages.map((s, n) => {
      const human = s.data?.kind === 'human', ref = human ? stepPerson(s as StageNode, people)?.userId : s.data?.kind === 'step' ? (n < at && runs.findLast(r => r.stepId === s.id && !r.call)?.agent) || workerOf(s.data, task) : undefined
      if (n === at) return <li key={s.id} aria-current="step" className={`my-1 rounded-xl px-3 py-2.5 ring-[0.5px] ${tone(task)}`}>
        <div className="flex h-7 items-center gap-2.5">
          <span className="grid w-[18px] shrink-0 place-items-center"><StateGlyph task={task} size={18} /></span>
          <div role="group" aria-label={tr('shared.pm_tools.step')} className="-ml-2 flex min-w-0 flex-1">{step}</div>
          <button onClick={() => setAll(!all)} aria-label={tr('ui.task_side.path')} aria-expanded={all} title={tr('ui.task_side.whole_path')} className="relative grid h-7 w-7 shrink-0 place-items-center rounded-md text-zinc-400 after:absolute after:-inset-2 hover:bg-white/[0.07] @3xl:hidden"><ChevronDown className={`h-4 w-4 transition-transform ${all ? 'rotate-180' : ''}`} /></button>
        </div>
        {agent && <div className="mt-1 flex h-8 items-center gap-1 pl-5">
          <div role="group" aria-label={tr('shared.pm_tools.assignee')} className="flex min-w-0">{agent}</div>
          {s.data?.pinned && ref && !isPerson(task.assignee) && task.state !== 'waiting' && <InfoHint label={tr('ui.task_side.the_agent_is_pinned_to')} look="!w-auto text-zinc-400 hover:text-zinc-200" icon={<span className="flex items-center gap-1 text-xs"><PinGlyph on />{tr('ui.task_side.pinned')}</span>}>{pinNote(true, ref)}</InfoHint>}
        </div>}
        {where && <div className="flex h-7 items-center pl-5">{where}</div>}
        {why && <div className="pl-7 text-xs leading-[17px] text-zinc-400">{why}</div>}
        {task.state === 'waiting' && task.stepId !== 'done' && <div className="pl-7 text-xs text-amber-300">{human || !s.data?.agent ? tr('ui.task_side.waiting_for_a_decision') : tr('ui.task_side.waiting_for_an_answer')}</div>}
        <StepTimes t={times?.[s.id]} className="mt-1 pl-7" />
      </li>
      // no time was spent there and nobody ran: the task went past it (one from before the times were kept says nothing)
      const past = n < at, skipped = past && !!times && !times[s.id] && !runs.some(r => r.stepId === s.id && !r.call)
      return <li key={s.id} data-skipped={skipped || undefined} className={`relative h-9 items-center gap-2.5 px-3 text-sm @3xl:flex ${all ? 'flex' : 'hidden'}`}>
        {n < stages.length - 1 && <span className={`absolute left-[20.5px] top-[calc(50%+11px)] h-[calc(100%-22px)] w-px ${past && !skipped ? 'bg-violet-500/50' : 'bg-white/10'}`} />}
        <span className="grid w-[18px] shrink-0 place-items-center">{skipped ? <span className="grid h-4 w-4 place-items-center rounded-full text-zinc-500 ring-[1.5px] ring-inset ring-zinc-600"><Minus aria-hidden className="h-2.5 w-2.5" strokeWidth={3} /></span> : past ? <span className="grid h-4 w-4 place-items-center rounded-full bg-violet-500 text-[#fff]"><Check aria-label={tr('ui.task_side.passed')} className="h-2.5 w-2.5" strokeWidth={3.5} /></span> : <span className="h-3 w-3 rounded-full ring-[1.5px] ring-inset ring-zinc-600" />}</span>
        <span className={`min-w-0 flex-1 truncate ${past && !skipped ? 'text-zinc-300' : 'text-zinc-500'}`}>{s.data?.title ?? tr('shared.flow_edit.done')}</span>
        <span className="flex max-w-[60%] flex-col items-end text-xs leading-4 text-zinc-500">{skipped ? <span>{tr('ui.task_side.skipped')}</span> : (ref || human) && <span className="max-w-full truncate">{nameOf(people, ref) ?? tr('ui.task_panel.person')}</span>}<StepTimes t={times?.[s.id]} /></span>
      </li>
    })}
  </ol>
}
