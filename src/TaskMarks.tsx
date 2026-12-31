import { tr } from './i18n'
import { Activity, CircleAlert, Eye, Hourglass, Pause, CheckCircle2, CircleX, CornerDownRight, GitPullRequest, ListChecks, ListTree, Loader, MessageSquare, Unplug } from 'lucide-react'
import type { Flow, Project, StageNode, Task } from './db'
import { checksOf, leafProgress } from './tasks'
import { RunButton } from './RunButton'
import { Face, nameOf, useMyId } from './who'
import { isPerson, type Person } from './people'
import { atWork } from './receipt-state'
import { queueWait, PriorityIcon, Spent, taskId, workedBy, type pullRequest, type threadOf } from './taskui'

/** What the marks of a task are drawn from; `code` is which code it is about, when the board has several. */
export type Marks = { task: Task; all: Task[]; step?: StageNode; people: Person[]; project?: Project; flow: Flow; code?: string
  pr: ReturnType<typeof pullRequest>; thread: ReturnType<typeof threadOf>; onOpen: (id: string) => void }

/** The pull request an agent opened, with its checks: one chip. */
function PrChip({ pr }: { pr: NonNullable<Marks['pr']> }) {
  const [C, tone, says] = pr.checks === 'ok' ? [CheckCircle2, 'text-emerald-400', tr('ui.task_marks.checks_passed')] as const
    : pr.checks === 'failed' ? [CircleX, 'text-rose-400', tr('ui.task_marks.checks_failed')] as const : [Loader, 'text-zinc-400', tr('ui.task_marks.checks_running')] as const
  return (
    <span title={tr('ui.task_marks.pull_request', { n: pr.n, says })} className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-zinc-400">
      <GitPullRequest className="h-3 w-3" /><C className={`h-3 w-3 ${tone}`} />
    </span>
  )
}

/** How many messages the task's thread holds; amber when the last one waits for the person looking. */
export function TalkCount({ thread }: { thread: Marks['thread'] }) {
  const me = useMyId()
  if (!thread.length) return null
  const forMe = !!me && thread[thread.length - 1].to === me
  return (
    <span title={forMe ? tr('ui.task_marks.an_answer_is_awaited_in') : tr('ui.task_marks.messages_in_the_discussion')}
      className={`flex shrink-0 items-center gap-1 text-xs tabular-nums ${forMe ? 'text-amber-300' : 'text-zinc-400'}`}>
      <MessageSquare className="h-3 w-3" />{thread.length}
    </span>
  )
}

const ParentMark = ({ parent, project, onOpen, short }: { parent: Task; project?: Project; onOpen: Marks['onOpen']; short?: boolean }) =>
  <button onClick={e => { e.stopPropagation(); onOpen(parent.id) }} title={tr('ui.task_marks.subtask_of', { project: taskId(project, parent), parentTitle: parent.title })}
    className={`flex items-center gap-1 overflow-hidden hover:text-zinc-200 ${short ? '' : 'min-w-[68px]'}`}><CornerDownRight className="h-3 w-3 shrink-0" /><span className="shrink-0 tabular-nums">{taskId(project, parent)}</span>{!short && <span className="truncate">{parent.title}</span>}</button>
const CodeMark = ({ task, code, tight }: { task: Task; code: string; tight: boolean }) =>
  <span title={tr('ui.board.code', { repo: task.repo })} className={`max-w-[50%] truncate ${tight ? 'min-w-[34px]' : 'min-w-0'}`}>· {code}</span>
const WhoMark = ({ who, people, size }: { who: string; people: Person[]; size?: number }) =>
  <span title={tr('ui.task_marks.assignee', { people: nameOf(people, who) })} className="card-face shrink-0"><Face who={who} people={people} size={size} /></span>
/** One count to a card, its agent's checklist first (both pushed the cost off the line), thread, cost, share of the week. */
function Counters({ task, all, thread, short }: Marks & { short?: boolean }) {
  const prog = leafProgress(all, task.id), checks = checksOf(task)
  return <>
    {checks ? <span className="card-chip tabular-nums" title={tr('ui.board.checklist')}><ListChecks className="h-3.5 w-3.5 shrink-0" />{short ? `${task.checklist!.filter(i => i.done).length}/${task.checklist!.length}` : checks}</span>
      : prog.total > 0 && <span className="card-chip tabular-nums" title={tr('ui.board.subtasks_done')}><ListTree className="h-3.5 w-3.5 shrink-0" />{prog.done}/{prog.total}</span>}
    {thread.length > 0 && <span className="card-chip"><TalkCount thread={thread} /></span>}
    <Spent task={task} short={short} />
  </>
}

const states = {
  'run-edge': [Activity, tr('templates.task_marks.in_progress')],
  'queue-edge': [Hourglass, tr('ui.board.in_queue')],
  'wait-edge': [Hourglass, tr('ui.task_marks.waiting_for_a_subscription')],
  'lost-edge': [Unplug, tr('ui.task_marks.no_connection')],
  'ask-edge': [Eye, tr('ui.task_marks.waiting_for_your_decision')],
  'fail-edge': [CircleAlert, tr('ui.task_marks.error')],
  'idle-edge': [Pause, tr('ui.tablo.stopped')],
  'done-edge': [CheckCircle2, tr('shared.flow_edit.done')],
} as const

export function cardEdge(t: Task, step?: StageNode): keyof typeof states {
  if (atWork(t)) return 'run-edge'
  const wait = queueWait(t)
  if (wait) return wait.kind === 'account' ? 'wait-edge' : 'queue-edge'
  if (t.stepId === 'done') return 'done-edge'
  if (t.state === 'failed') return 'fail-edge'
  if (step?.data.kind === 'human' || t.state === 'waiting') return 'ask-edge'
  return !t.agentRun && t.state === 'running' && step?.data.agent ? 'run-edge' : 'idle-edge'
}

/** Both board views use the same header. On Табло the assignee is beside the time. */
export function MarksTop({ task, step, people, project, flow, code, pr, onOpen, parent, edge, tablo }: Marks & {
  parent?: Task; edge: keyof typeof states; tablo?: boolean
}) {
  const who = !tablo && workedBy(task, step, people)
  const [Icon, label] = states[edge]
  const wait = queueWait(task), machine = edge === 'wait-edge' && (wait?.runtime || wait?.reason === 'gone')
  const title = machine ? tr('ui.pm_chat.waiting_for_the_runtime') : edge === 'ask-edge' && task.state !== 'waiting' ? tr('ui.tablo.waiting_for_an_answer') : edge === 'idle-edge' && task.state !== 'stopped' ? tr('ui.task_marks.not_run') : label
  return (
    <div data-marks className="flex min-h-5 min-w-0 flex-wrap items-center gap-1.5 text-xs text-zinc-500">
      <span className="card-key shrink-0 font-medium tabular-nums">{taskId(project, task)}</span>
      {!tablo && (parent || code) && <span className="order-last flex w-full items-center gap-1.5">
        {parent && <ParentMark parent={parent} project={project} onOpen={onOpen} />}
        {code && <CodeMark task={task} code={code} tight={!!parent} />}
      </span>}
      <span className="ml-auto flex min-w-0 items-center gap-1">
        {!tablo && pr && <PrChip pr={pr} />}
        <RunButton task={task} flow={flow} small />
        <PriorityIcon p={task.priority} size={12} />
        {step?.data.agent && who && !isPerson(who) && who !== step.data.agent && <span className="max-w-[96px] truncate text-zinc-300">{who}</span>}
        {who && <WhoMark who={who} people={people} />}
        <span title={title} className="card-key grid h-5 w-5 shrink-0 place-items-center rounded-full bg-black/20"><Icon size={14} /></span>
      </span>
    </div>
  )
}

/**
 * On «Табло» they are two quiet lines under the title: who and, in `children`,
 * how it goes; then the counters. The one looking is a face alone, everyone else has a name.
 */
export function MarksUnder({ children, ...m }: Marks & { children?: React.ReactNode }) {
  const { task, all, step, people, project, code, pr, onOpen } = m
  const me = useMyId(), who = workedBy(task, step, people), parent = all.find(p => p.id === task.parentId)
  return (
    <div data-marks className="grid grid-cols-1 gap-menu text-xs leading-4 text-zinc-500">
      <div className="flex h-4 items-center gap-menu whitespace-nowrap text-zinc-400">
        {who && <WhoMark who={who} people={people} size={16} />}
        {who && who !== me && <span className="max-w-[60%] truncate">{nameOf(people, who)}</span>}
        {who && who !== me && children && <span aria-hidden className="-mx-0.5">·</span>}{children}
      </div>
      <div className="flex flex-wrap items-center gap-x-menu empty:hidden whitespace-nowrap tracking-tight">
        {parent && <ParentMark parent={parent} project={project} onOpen={onOpen} short />}
        <Counters {...m} short />{code && <CodeMark task={task} code={code} tight={false} />}{pr && <PrChip pr={pr} />}
      </div>
    </div>
  )
}

/**
 * The step's own agent in the head of its column: who takes a task nobody else was chosen for, not who works here now; one pinned to the step takes them all.
 */
export const StepAgent = ({ step, people, size }: { step: StageNode; people: Person[]; size?: number }) => step.data.agent
  ? <span title={step.data.pinned ? tr('ui.task_marks.pinned_to_the_step') : tr('ui.task_marks.takes_tasks_with_no_other')} className="flex min-w-0 items-center gap-1.5">
      {size && <Face who={step.data.agent} people={people} size={size} />}<span className="max-w-full shrink-0 truncate text-zinc-400">{step.data.agent}</span>{!step.data.pinned && <span className="truncate text-zinc-500">{tr('ui.task_marks.default')}</span>}</span>
  : <span className="truncate">{tr('ui.task_marks.no_agent_assigned')}</span>
