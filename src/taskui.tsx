import { date, rec, said, tr } from './i18n'
import { useEffect, useState } from 'react'
import { stepLabel, workOf, type Whose } from './stepTime'
import { Bot, Bookmark, CheckCircle2, CircleAlert, DollarSign, Percent, Hourglass, RotateCcw, ListChecks, SquareCheck, Zap, Square, UserRound, type LucideIcon } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { signedOut } from './limits'
import { Waiting } from './Waiting'
import { db, normalizeKind, type Subscription } from './db'
import type { Flow, Project, Task, TaskComment } from './db'
import { myId } from './me'
import { useMyId } from './who'
import { atWork } from './receipt-state'
import { orderedSteps } from './steps'
import { GONE, isPerson, personFor, workerOf, type Person } from './people'

/**
 * Shared look of tasks: type, priority, state, short id, and the cost of the work.
 * Types follow the trackers people know (Jira, Plane): an epic is a purple bolt, a story a green bookmark,
 * a task a blue check, a subtask a blue checklist.
 */
export type KindKey = 'epic' | 'story' | 'task' | 'subtask'
export const KIND: Record<KindKey, { label: string; plural: string; icon: LucideIcon; color: string; hint: string }> = {
  epic:    { label: tr('ui.taskui.epic'),      plural: tr('ui.taskui.epics'),     icon: Zap,         color: '#bf5af2', hint: tr('ui.taskui.a_big_goal_for_example') },
  story:   { label: tr('ui.builder.history'),   plural: tr('ui.taskui.stories'),   icon: Bookmark,    color: '#30d158', hint: tr('ui.taskui.what_the_user_gets_for') },
  task:    { label: tr('ui.agent_trace.task'),    plural: tr('ui.consent.tasks'),    icon: SquareCheck, color: '#0a84ff', hint: tr('ui.taskui.a_specific_thing_to_do') },
  subtask: { label: tr('ui.taskui.subtask'), plural: tr('ui.helper.subtasks'), icon: ListChecks,  color: '#64d2ff', hint: tr('ui.taskui.part_of_another_task') },
}
export const kindOf = (t: Pick<Task, 'kind' | 'parentId'>, all?: Task[]): KindKey => {
  if (t.kind === 'epic' || t.kind === 'story') return t.kind
  if (t.parentId && (!all || all.find(p => p.id === t.parentId)?.kind !== 'epic')) return 'subtask'
  return 'task'
}

export function TypeIcon({ k, size = 14 }: { k: KindKey; size?: number }) {
  const { icon: I, color, label } = KIND[k]
  return <span title={label} className="grid shrink-0 place-items-center"><I style={{ color, width: size, height: size }} strokeWidth={2.25} /></span>
}

/** Priority as Linear draws it: ascending bars; urgent is a filled orange square with «!». */
export type Priority = Task['priority']
export const PRIORITY: Array<[Priority, string]> = [['urgent', tr('ui.taskui.urgent')], ['high', tr('ui.taskui.high')], ['normal', tr('ui.taskui.medium')], ['low', tr('ui.taskui.low')]]
export function PriorityIcon({ p, size = 14 }: { p: Priority; size?: number }) {
  const label = PRIORITY.find(x => x[0] === p)?.[1]
  if (p === 'urgent') return (
    <span title={label} className="grid shrink-0 place-items-center rounded-sm bg-[#ff9f0a] text-[10px] font-bold leading-none text-[#fff]" style={{ width: size, height: size }}>!</span>
  )
  const on = p === 'high' ? 3 : p === 'normal' ? 2 : 1
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className="shrink-0" aria-label={label}><title>{label}</title>
      {[0, 1, 2].map(i => <rect key={i} x={2 + i * 4.5} y={10 - i * 3.5} width="3" height={4 + i * 3.5} rx="1" className={i < on ? 'fill-zinc-300' : 'fill-white/15'} />)}
    </svg>
  )
}

/** The «agent is working» mark: three orbits in their own planes, an electron on each, a nucleus; see .atom in index.css. */
export function Atom({ size = 14 }: { size?: number }) {
  return <span className="atom" style={{ fontSize: size }} aria-hidden><span><i /><i /><i /></span><b /></span>
}

/** Task state as a glyph, the way Linear marks status: shape and colour both carry it. */
export function StateGlyph({ task, size = 14 }: { task: Task; size?: number }) {
  const s = { width: size, height: size }
  if (task.stepId === 'done') return <CheckCircle2 style={s} className="shrink-0 text-emerald-400" />
  // a little atom whose electrons orbit in tilted planes while it turns and breathes; CSS transforms only, nothing per frame in JS
  if (task.state === 'running') return <span title={tr('ui.taskui.agent_working')} className="grid shrink-0 place-items-center text-violet-300" style={s}><Atom size={size} /></span>
  if (task.state === 'waiting') return <span title={tr('ui.task_marks.waiting_for_your_decision')} className="grid shrink-0 place-items-center" style={s}><span className="h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-amber-400/25" /></span>
  if (task.state === 'failed') return <span title={tr('ui.task_marks.error')} className="grid shrink-0 place-items-center" style={s}><span className="h-2.5 w-2.5 rounded-full bg-rose-500" /></span>
  if (task.state === 'stopped') return <span title={tr('ui.tablo.stopped')} className="grid shrink-0 place-items-center text-zinc-400" style={s}><Square size={size - 4} fill="currentColor" strokeWidth={0} /></span>
  return <span title={tr('ui.board.in_queue')} className="block shrink-0 rounded-full ring-[1.5px] ring-inset ring-zinc-500" style={s} />
}

export function ProgressRing({ p, size = 12 }: { p: number; size?: number }) {
  const r = size / 2 - 1.5, c = 2 * Math.PI * r
  return (
    <svg width={size} height={size} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={1.5} className="stroke-white/15" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={1.5} strokeDasharray={c} strokeDashoffset={c * (1 - p)} className="stroke-violet-500" strokeLinecap="round" />
    </svg>
  )
}

export { projectKey, taskId } from './keys'

/**
 * What the work cost: money, agent time and the share of the subscription's week limit it ate
 *. Only what the server counted from the runs; nothing is derived here.
 */
export function workStats(t: Task) {
  return { priceUnknown: !!t.priceUnknown, usd: t.costUsd ?? 0, minutes: Math.round(t.workMin ?? 0), limitPct: t.limitPct ?? 0, weekPct: t.weekPct ?? 0, tokens: t.tokens ?? 0 }
}
/**
 * The cost on a card: an icon and a number each, neither words nor tokens; a big number goes without its fraction, the line is one.
 */
export function Spent({ task, short }: { task: Task; short?: boolean }) {
  const { usd, weekPct, priceUnknown } = workStats(task)
  return (usd > 0 || priceUnknown) && (
    <span data-testid="spent" className="ml-auto flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-zinc-500">
      <span title={priceUnknown ? tr('ui.task_side.price_unknown') : tr('ui.task_side.spent_in_dollars')} className="flex items-center gap-px"><DollarSign className="-mr-px h-2.5 w-2.5" />{priceUnknown ? '?' : fmtPrice(usd, false, usd < (short ? 10 : 100) ? 2 : 0).replace('$', '')}</span>
      {weekPct > 0 && <span title={tr('ui.taskui.share_of_the_subscriptions_weekly')} className="flex items-center gap-0.5">{weekPct < 0.1 ? '<0,1' : weekPct.toFixed(weekPct < 10 ? 1 : 0).replace('.', ',')}<Percent className="h-2.5 w-2.5" /></span>}
    </span>
  )
}
const ofLimit = (pct: number) => pct < 0.1 ? '< 0,1%' : `≈ ${pct.toFixed(pct < 100 ? 1 : 0).replace('.', ',')}%`
/** «≈ 0,6% недели»: an estimate, so never without its sign; empty when the work ran on a key or an unmeasured plan. */
export const fmtWeek = (weekPct: number) => weekPct > 0 ? tr('ui.taskui.of_the_week', { weekPct: ofLimit(weekPct) }).replace(/ /g, '\u00a0') : ''
/** A hover text of a sum that has no room for the share itself. */
export const withWeek = (label: string, weekPct: number) => weekPct > 0 ? `${label} · ${fmtWeek(weekPct)}` : label
export const weekHint = (s: { weekPct: number; limitPct: number }) => s.weekPct > 0 ? tr('ui.taskui.share_of_the_subscriptions_weekly_2', { limitPct: ofLimit(s.limitPct) }) : undefined
// a number never parts from its unit at a line break (Russian typesetting: 5 мин)
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000)
  return m < 1 ? tr('ui.subscriptions.just_now') : m < 60 ? tr('ui.taskui.min_ago', { m }) : m < 1440 ? tr('ui.taskui.h_ago', { round: Math.round(m / 60) }) : tr('ui.taskui.d_ago', { round: Math.round(m / 1440) })
}
/** An agent or an outside client asks, and only a person in the manager's chat can answer. */
export const pmAsked = (p: Project) => (p.pm ?? []).some(m => m.ask?.from && m.ask.state === 'open' && m.ask.until > Date.now())
export const fmtMin = (m: number) => m < 60 ? tr('ui.taskui.min', { m }) : tr('ui.taskui.h', { floor: Math.floor(m / 60), m: !!(m % 60), m2: (m % 60) ? m % 60 : '' }).trim()
export const fmtPrice = (usd: number, unknown?: boolean, decimals = 2) =>
  unknown ? tr('ui.task_side.price_unknown') : usd > 0 && usd < 10 ** -decimals ? `< $${(10 ** -decimals).toFixed(decimals)}` : `$${usd.toFixed(decimals)}`
export const fmtTokens = (n: number) => n >= 1e6 ? tr('ui.taskui.m', { n: (n / 1e6).toFixed(1) }) : n >= 1e3 ? tr('ui.taskui.k', { round: Math.round(n / 1e3) }) : `${n}`

/**
 * Agent-native extras: what the agent is doing right now, and the pull request it opened.
 * Mock tasks have no live runs, so a believable line is derived from the step's skill.
 */
const DOING: Record<string, string[]> = {
  'implement': [tr('ui.taskui.reading_code'), tr('ui.taskui.writing_code'), tr('ui.taskui.writing_a_test'), tr('ui.taskui.running_checks')],
  'check': [tr('ui.taskui.reading_the_diff'), tr('ui.taskui.opening_in_the_browser'), tr('ui.taskui.comparing_with_the_task')],
  'ship': [tr('ui.taskui.building_the_release'), tr('ui.taskui.rolling_out')],
}
export function liveActivity(t: Task, skill?: string): string {
  const list = (skill && DOING[skill]) || [tr('shared.receipt.working')]
  return list[t.key % list.length]
}
export function pullRequest(t: Task, stepIndex: number, workIndex: number): { n: number; checks: 'ok' | 'running' | 'failed' } | null {
  if (!t.sample || t.kind === 'epic' || stepIndex <= workIndex) return null   // real PRs are not tracked yet
  return { n: 100 + t.key * 7, checks: t.stepId === 'done' ? 'ok' : t.key % 3 === 0 ? 'failed' : t.key % 3 === 1 ? 'running' : 'ok' }
}

/**
 * The task's thread. Agents talk to each other only here, under the ticket, never directly
 *.
 * Mock tasks have no stored thread, so a believable exchange is built from the steps the task went through:
 * the worker states a plan, the checker answers with findings, the worker replies, a person is asked when needed.
 */
/** Who does the task now, an agent's name or a person's id: the person it is given to, else who works its step. */
export function assigneeOf(task: Task, step: { data: { kind?: string; agent?: string; pinned?: boolean; person?: string } } | undefined, people: Person[]): string | undefined {
  if (task.stepId === 'done' || isPerson(task.assignee)) return task.assignee
  return step?.data.kind === 'human' ? personFor(task, step, people) : workerOf(step?.data ?? {}, task) || undefined
}
/** Who is on a task, for the board: while its step is worked, the agent doing it even on a task given to a person; else its assignee. */
export const workedBy = (task: Task, step: Parameters<typeof assigneeOf>[1], people: Person[]) =>
  task.agentRun?.status === 'running' && !task.agentRun.call && workerOf(step?.data ?? {}, task) || assigneeOf(task, step, people)
/** Whose answer a waiting task needs; undefined when it waits for nobody. */
export const waitsFor = (task: Task, step: Parameters<typeof assigneeOf>[1], people: Person[]) =>
  task.state !== 'waiting' || task.stepId === 'done' || task.kind === 'epic' ? undefined
    : people.some(p => p.userId === task.assignee && !p.left) ? task.assignee : personFor(task, step, people)
/** A cycle's steps in the board's order and its tasks on the steps they are shown on. */
export function standing(flow: Flow, tasks: Task[]) {
  const ordered = orderedSteps({ ...flow, nodes: flow.nodes.map(n => ({ ...n, data: { ...n.data, kind: normalizeKind(n.data.kind) } })) })
  // several entries (two schedules, a webhook and a form) are one «Входящие» column, not a row of look-alike columns
  // that reads as a sequence; its tasks keep their own entry
  const entries = ordered.filter(s => s.data.kind === 'trigger')
  const steps = ordered.filter(s => s.data.kind !== 'trigger' || s === entries[0])
  const entryOf = new Set(entries.slice(1).map(s => s.id))
  // a task whose step was deleted from the scheme would vanish from every column: show it on the first step instead
  const known = new Set([...steps.map(s => s.id), 'done'])
  const all = tasks.map(t => entryOf.has(t.stepId) ? { ...t, stepId: entries[0].id } : known.has(t.stepId) || !steps.length ? t : { ...t, stepId: steps[0].id })
  return { steps, all, entries }
}
/** The tasks that wait for this very person, the same on the board and in the sidebar's count. */
export const waitingFor = (me: string | undefined, { steps, all }: Pick<ReturnType<typeof standing>, 'steps' | 'all'>, people: Person[]) =>
  all.filter(t => !!me && waitsFor(t, steps.find(s => s.id === t.stepId), people) === me)
/** Why a task stands at a person's step: the step it came from, or what to look at. */
export function personWhy(t: Task, flow: Flow) {
  const title = (id?: string) => flow.nodes.find(n => n.id === id)?.data, from = title(t.back?.step)?.title
  return title(t.stepId)?.kind !== 'human' ? undefined : from ? t.back!.asks ? tr('ui.taskui.is_waiting_for_an_answer', { from }) : tr('ui.taskui.from_the_step', { from }) : t.look
}
type StepLike = { id: string; data: { kind: string; title: string; agent?: string; skill?: string } }
export function threadOf(t: Task, steps: StepLike[], people: Person[]): TaskComment[] {
  if (t.comments) return t.comments
  if (!t.sample) return []
  const YOU = personFor({}, undefined, people) ?? GONE()   // a made-up exchange is with the organization's owner
  if (t.kind === 'epic') return []
  const idx = t.stepId === 'done' ? steps.length : Math.max(0, steps.findIndex(s => s.id === t.stepId))
  const passed = steps.slice(0, idx + 1).filter(s => s.data.kind === 'step' && s.data.agent)
  const human = steps.slice(0, idx + 1).find(s => s.data.kind === 'human')
  const worker = passed[0]?.data.agent
  const checker = passed.find(s => s.data.agent !== worker)?.data.agent
  const span = Math.max(4 * 60_000, t.updatedAt - t.createdAt)
  const at = (f: number) => t.createdAt + span * f
  const out: TaskComment[] = []
  const add = (f: number, by: string, text: string, to?: string, replyTo?: string) => {
    const id = `${t.id}-c${out.length}`; out.push({ id, at: at(f), by, to, replyTo, text }); return id
  }
// i18n:off the demo organization: a made-up exchange
  const name = t.title.toLowerCase()
  if (worker) {
    add(0.15, worker, `Взял в работу. План: разберу, где сейчас «${name}», напишу короткую спеку и тесты, потом код. Спека в описании задачи.`)
    if (t.key % 2 === 0) {
      const q = add(0.25, worker, 'Неясно одно: делать для всех пользователей сразу или за флагом? Иду за флагом, если не скажете иначе.', YOU)
      add(0.3, YOU, 'За флагом, да.', worker, q)
    }
  }
  if (checker && worker) {
    const finding = t.key % 3 === 0
      ? 'Тест на пустой ввод падает, и в диффе остался отладочный вывод. Верни, пожалуйста, поправь оба места.'
      : 'Дифф прочитал: в одном месте нет обработки ошибки сети. Остальное по спеке.'
    const c = add(0.55, checker, finding, worker)
    if (idx > steps.findIndex(s => s.data.agent === checker) || t.stepId === 'done') {
      add(0.65, worker, 'Поправил, добавил тест на этот случай. Перезапусти проверку.', checker, c)
      add(0.75, checker, 'Перепроверил: тесты зелёные, по спеке всё. Пропускаю дальше.', worker, c)
    } else if (t.state === 'running') {
      add(0.62, worker, 'Принял, правлю.', checker, c)
    }
  }
  if (human && t.state === 'waiting' && t.stepId === human.id) add(0.9, checker ?? worker ?? 'агент', `Готово к решению: «${human.data.title}». Коротко: всё сделано по спеке, риск низкий.`, YOU)
// i18n:on
  return out
}

/**
 * What a task owed to an agent waits for before the agent picks it up:
 * 'account' — no subscription can take the run now (limits spent, no key); 'queue' — owed to an agent, not picked up yet.
 */
export type QueueWait = { kind: 'account' | 'queue'; tasks: string[]; flowId?: string; busy?: number; of?: number; place?: number; note?: string; reason?: NonNullable<NonNullable<Task['agentRun']>['wait']>['reason']; agent?: string; subId?: string; until?: number; poolId?: string; subIds?: string[]; runtime?: string; runtimeId?: string }
export function queueWait(t: Task): QueueWait | undefined {
  const r = t.agentRun
  if (t.stepId === 'done' && !r?.call || !r || atWork(t) || r.step !== t.stepId) return undefined
  return { ...r.wait, tasks: [t.id], flowId: t.flowId, kind: r.wait?.kind === 'account' ? 'account' : 'queue' }
}

/** The one line a waiting task shows, on its card and under its title: why nobody is on it and the button that helps. */
export function WaitLine({ w }: { w: QueueWait }) {
  return w.kind === 'account'
    ? <div className="mt-1 flex min-w-0 items-center gap-1.5"><Hourglass className="h-3 w-3 shrink-0 text-amber-300" /><Waiting w={w} /></div>
    : <div className="queue-text mt-1 flex min-w-0 items-start gap-1.5 text-xs"><span className="queue-dots mt-[7px] shrink-0" aria-hidden><i /><i /><i /></span><Waiting w={w} /></div>
}

const pct = (n?: number) => n === undefined ? '—' : `${Math.round(n)}%`
const when = (ms?: number) => ms ? date(ms, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : undefined

/** The subscriptions a waiting run could use, each with what is left of its limits and when they refill. */
export function WaitLimits({ w }: { w: QueueWait }) {
  const subs = useLiveQuery(async () => {
    const pool = w.poolId ? await db.pools.get(w.poolId) : undefined
    const ids = w.subIds?.length ? w.subIds : pool?.members ?? []
    return { pool, list: (await db.subscriptions.bulkGet(ids)).filter((s): s is Subscription => !!s) }
  }, [w.poolId, w.subIds?.join(',')])
  if (!subs) return null
  return (
    <div className="mt-2 space-y-1.5">
      {subs.list.map(s => {
        // the scarcer of the two limits says when the subscription can take the run again
        const weekShort = (s.limitWeek ?? 100) <= (s.limit5h ?? 100)
        const left = Math.min(s.limit5h ?? 100, s.limitWeek ?? 100)
        const reset = weekShort ? s.resetWeekAt : s.reset5hAt
        const out = signedOut(s)
        return (
          <div key={s.id} className="text-xs">
            <div className="flex items-center gap-2"><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${out || left <= 5 ? 'bg-amber-400' : 'bg-emerald-400'}`} />
              <span className="min-w-0 truncate text-zinc-200">{s.name}</span></div>
            {out ? <div className="pl-3.5 text-amber-300">{tr('events.accounts.not_signed_in')}</div>
              : <div className="pl-3.5 tabular-nums text-zinc-400" title={tr('ui.taskui.limit_left_for_5_hours')}>{tr('ui.limits.5_h')}{' '}{pct(s.limit5h)}{' '}{tr('ui.taskui.week')}{' '}{pct(s.limitWeek)}{left <= 5 && reset ? <span className="text-zinc-500">{' '}{tr('ui.taskui.renews')}{' '}{when(reset)}</span> : null}</div>}
          </div>
        )
      })}
      {!subs.list.length && subs.pool && <div className="text-xs text-zinc-500">{tr('ui.taskui.the_pool_has_no_subscriptions')}</div>}
      <button onClick={() => window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'subs' }))} className="text-xs text-violet-300 hover:text-violet-200">
        {subs.pool ? tr('ui.taskui.open_pool', { poolName: subs.pool.name }) : tr('ui.taskui.open_subscriptions')}</button>
    </div>
  )
}

/**
 * A failed run, unmistakable: a red line with
 * the reason on the card and in the task, and «Повторить», which puts the task back in its step's queue.
 */
export const failure = (t: Task) => t.state === 'failed' && t.stepId !== 'done'
  ? said(t.error ?? [...(t.log ?? [])].reverse().find(l => !isPerson(l.by))?.text) ?? tr('ui.taskui.the_agent_failed_to_start')
  : undefined

export function retryTask(t: Task) {
  return db.tasks.update(t.id, { state: 'queued', error: undefined, updatedAt: Date.now(),
    log: [...(t.log ?? []), { at: Date.now(), by: myId(), text: rec('events.taskui.starts_the_step_again_after') }] })
}

/** What a program's crash says without its stack: how it ended and the error itself. Undefined: there is no stack to fold. */
export const brokeOn = (why: string) => /^\s+at \S/m.test(why)
  ? [why.split(/: |\n/, 1)[0], /^\s*(?:Uncaught )?\w*Error: (.+)$/m.exec(why)?.[1]].filter(Boolean).join(': ') : undefined

export function FailLine({ t, why, full, brief }: { t: Task; why: string; full?: boolean; brief?: boolean }) {
  const retry = <button onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); void retryTask(t) }} title={tr('ui.taskui.start_this_step_again')}
    className="fail-retry -my-0.5 ml-auto flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium"><RotateCcw className="h-3 w-3" /><span className={brief ? 'sr-only' : undefined}>{tr('ui.cycle_needs.repeat')}</span></button>
  // on «Табло» two words, the reason under the pointer and in the task
  if (brief) return <><span title={why} className="text-rose-300">{tr('ui.admin_page.failure_2')}</span>{retry}</>
  // in the task: «Сбой» and the button on one line, the whole reason under them
  if (full) return <div className="min-w-0 text-xs">
    <div className="flex items-center gap-1.5 text-rose-300"><CircleAlert className="h-3.5 w-3.5 shrink-0" /><b className="font-semibold">{tr('ui.admin_page.failure_2')}</b>{retry}</div>
    <div className="mt-1 break-words leading-[17px] text-rose-200/80">{brokeOn(why) ?? why}</div>
    {brokeOn(why) && <details className="mt-1 text-rose-200/80"><summary className="cursor-default text-rose-300">{tr('ui.task_panel.details')}</summary>
      <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-4">{why}</pre></details>}
  </div>
  // on the card: the reason on its own lines, without the agent's name (its face is on the card)
  const reason = brokeOn(why) ?? why.replace(/^[\p{L}\d_.-]+: /u, '')
  return <div className="mt-1 text-xs text-rose-300">
    <div className="flex items-center gap-1.5"><CircleAlert className="h-3.5 w-3.5 shrink-0" /><b className="font-semibold">{tr('ui.admin_page.failure_2')}</b>{retry}</div>
    <div className="mt-1 line-clamp-2 break-words leading-[17px] text-rose-200/80" title={why}>{reason}</div>
  </div>
}

/** «31 мин», «1 ч 24 мин», «2 дн». */
export const long = (ms: number) => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 1440 ? fmtMin(m) : tr('ui.taskui.d', { floor: Math.floor(m / 1440) }) }
export function useNow(every = 5000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), every); return () => clearInterval(id) }, [every])
  return now
}
/** An agent's time and a person's are never one number: each has its own sign and colour, a queue is neither. */
export const WHOSE = { agent: { I: Bot, tone: 'text-sky-300' }, person: { I: UserRound, tone: 'text-amber-300' }, queue: { I: Hourglass, tone: 'text-zinc-400' } } as const
export function Time({ of, title, children, plain }: { of: Whose; title?: string; children: React.ReactNode; plain?: boolean }) {
  const { I, tone } = WHOSE[of]
  return <span data-time={of} title={title} className={`inline-flex min-w-0 items-center gap-1 tabular-nums ${plain ? '' : tone}`}><I className={`h-3 w-3 shrink-0 ${tone}`} /><span className="truncate">{children}</span></span>
}

/** Whose time goes now: the agent's with its estimate, or how long the task waits for a person (`waits`) or in the queue. */
export function StepClock({ task, since, waits }: { task: Task; since?: number; waits?: string }) {
  const now = useNow(), me = useMyId(), on = task.spent?.now, time = task.agentRun?.call ? undefined : task.stepTime
  const began = since ?? (on?.whose === 'agent' ? on.since : undefined)
  if (began === undefined && (!on || on.whose === 'agent')) return null
  return <div className="mt-1 flex text-xs">
    {began !== undefined ? <Time of="agent" title={tr('ui.taskui.agent_working_2')}>{stepLabel(time ? workOf(time, now) : Math.max(0, now - began), time?.eta)}</Time>
      : on!.whose === 'person' ? <Time of="person">{waits && waits === me ? tr('ui.tablo.waiting_for_you') : tr('ui.tablo.waiting_for_an_answer')} {long(now - on!.since)}</Time>
      : <Time of="queue">{tr('ui.board.in_queue')}{' '}{long(now - on!.since)}</Time>}
  </div>
}
