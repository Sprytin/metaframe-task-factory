import { rec } from './i18n.ts'
import { moveTarget } from './sessions.ts'

/** What a metric reads of a task: its history, its price, and the finished task it repairs. */
type Work = {
  id: string; stepId: string; kind?: string; createdAt: number; updatedAt: number; costUsd?: number; priceUnknown?: boolean
  log?: { at: number; text: string }[]; fixes?: string
}
export type Measured<T> = { task: T; at: number; returns: number; questions: number; fixedBy?: T }

const DAY = 86_400_000
const isDone = (text: string) => moveTarget(text) === rec('events.flow.done')

// i18n:off the words of a task's records (src/i18n.ts `rec`), in the language they are stored in
/** When it was finished: its last move to the end, or the person's word that sent it there. */
const finishedAt = (t: Work) =>
  t.log?.findLast(l => { const text = l.text.split(' · ')[0]; return isDone(text) || /^(принимает|подтверждает)( словами: .*)?$/.test(text) })?.at ?? t.updatedAt

/** How often a person sent it back: in words, or by a move onto a step whose agent had already handed it on. */
function sentBack(t: Work) {
  const left = new Set<string>()
  let step: string | undefined, asked = false, n = 0
  for (const l of t.log ?? []) {
    const text = l.text.split(' · ')[0], started = /начал работу на шаге «([^»]+)»/.exec(text)?.[1]
    if (started) { step = started; asked = false }
    else if (text.endsWith(' ждёт ответа в обсуждении')) asked = true   // it goes to the person with a question, not with the work
    else if (text.startsWith('Задача ушла на шаг') && step && !asked) left.add(step)
    else if (/^(возвращает|вернули) на доработку$/.test(text)) n++
    else if (/^(переносит|перенесли|перенёс) на /.test(text) && left.has(moveTarget(text) ?? '')) n++
  }
  return n
}
const questions = (t: Work, agent?: string) =>
  (t.log ?? []).filter(l => agent ? l.text === `${agent} ждёт ответа в обсуждении` : l.text.endsWith(' ждёт ответа в обсуждении')).length
// i18n:on

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : null }
const share = (n: number, of: number) => of ? Math.round(n / of * 100) : null

/**
 * The metrics of the tasks finished in [from, to): a project's, or one agent's with `of`.
 * `returned`: how many runs sent each task back. A share is null when there is nothing to count it from; «broken» also until the
 * first repair is marked (`fixes`), since no marks is not «nothing broke».
 */
export function metrics<T extends Work>(tasks: T[], returned: Map<string, number>, from: number, to: number, of?: { agent: string; tasks: Set<string> }) {
  const repairs = new Map<string, T>()
  for (const t of tasks) if (t.fixes && !repairs.has(t.fixes)) repairs.set(t.fixes, t)
  const done: Measured<T>[] = tasks.filter(t => t.stepId === 'done' && t.kind !== 'epic' && (!of || of.tasks.has(t.id)))
    .map(task => ({ task, at: finishedAt(task) })).filter(d => d.at >= from && d.at < to)
    .map(d => ({ ...d, returns: (returned.get(d.task.id) ?? 0) + sentBack(d.task), questions: questions(d.task, of?.agent), fixedBy: repairs.get(d.task.id) }))
  const back = done.filter(d => d.returns), asked = done.filter(d => d.questions), broken = done.filter(d => d.fixedBy)
  return {
    done, back, asked, broken,
    clean: share(done.length - back.length, done.length), askedShare: share(asked.length, done.length),
    price: median(done.filter(d => !d.task.priceUnknown).map(d => d.task.costUsd ?? 0)),
    brokenShare: tasks.some(t => t.fixes && t.createdAt < to) ? share(broken.length, done.length) : null,
  }
}
/** These days and as many before them. */
export const periods = (now: number, days: number) => [[now - days * DAY, Infinity], [now - 2 * days * DAY, now - days * DAY]] as const
export const countReturns = (runs: { taskId: string; status: string; call?: boolean }[]) => {
  const n = new Map<string, number>()
  for (const r of runs) if (r.status === 'returned' && !r.call) n.set(r.taskId, (n.get(r.taskId) ?? 0) + 1)
  return n
}
