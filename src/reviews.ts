import { rec } from './i18n.ts'
import { moveTarget, type AuditMove, type Status } from './sessions.ts'

type Run = {
  id: string; taskId: string; agent: string; stepId: string; step: string; flowId?: string
  startedAt: number; endedAt?: number; status: Status; summary?: string; call?: boolean; waiting?: boolean
}
type Flow = { id: string; nodes: { id: string; data: { title: string; skill?: string } }[] }
type Event = AuditMove & { by?: string }
type History = { id: string; stepId: string; log?: Event[]; comments?: Event[] }
type Decision = { at: number; back: boolean; reason?: string }

// Reviews and manual moves are read separately, so compare timestamps among recorded reasons.
function preferReturn(previous: Decision | undefined, next: Decision) {
  if (!previous?.back) return next
  if (next.back && next.reason && (!previous.reason || next.at < previous.at)) return next
  return previous
}

// i18n:off the words of a task's records (src/i18n.ts `rec`), in the language they are stored in
function handoffs(group: Run[], log: Event[], flows: Flow[]) {
  // Older sessions could continue on another step. The handoff in the log dates the actual submission.
  return group.map((r, i) => {
    const next = group[i + 1]?.startedAt ?? Infinity
    const move = log.find(l => l.at >= r.startedAt && l.at < next && l.by === r.agent && l.text.startsWith('Задача ушла на шаг'))
    const step = move && log.findLast(l => l.at >= r.startedAt && l.at <= move.at && l.text.includes('начал работу на шаге'))?.text.match(/на шаге «(.+)»/)?.[1]
    const nodes = flows.find(f => f.id === r.flowId)?.nodes
    const to = move?.text.match(/на шаг «([^»]+)»/)?.[1]
    const classify = nodes?.some(n => n.data.title === to && n.data.skill === 'classify')
    return { ...r, step: step ?? r.step, at: move?.at ?? r.endedAt!, to: classify ? undefined : to }
  }).filter(r => !r.waiting && r.endedAt != null && (r.status === 'ok' || r.status === 'returned')).sort((a, b) => a.at - b.at)
}

/** Match decisions before filtering by agent or period. A later sign-off can't make a returned task first-pass. */
export function reviewStats(runs: Run[], tasks: History[], agent: string, from: number, flows: Flow[] = []) {
  const byRun = new Map<string, Decision>(), checked = new Map<string, Decision>()
  const histories = new Map(tasks.map(t => [t.id, t]))
  const groups = new Map<string, Run[]>()
  for (const r of runs) {
    if (r.call) continue
    if (!groups.has(r.taskId)) groups.set(r.taskId, [])
    groups.get(r.taskId)!.push(r)
  }
  for (const [id, group] of groups) {
    if (!group.some(r => r.agent === agent)) continue
    const task = histories.get(id), log = task?.log ?? []
    group.sort((a, b) => a.startedAt - b.startedAt)
    const work = handoffs(group, log, flows)
    let latest = -Infinity, firstReturn: Decision | undefined
    const before = (at: number, target?: string) =>
      work.findLast(r => r.at < at && (!target || r.step === target || r.stepId === target))
    const decide = (author: Run | undefined, at: number, back: boolean, reason?: string) => {
      if (!author || author.agent !== agent) return
      latest = Math.max(latest, at)
      const decision = { at, back, reason: reason?.trim() || undefined }
      byRun.set(author.id, preferReturn(byRun.get(author.id), decision))
      if (back) firstReturn = preferReturn(firstReturn, decision)
    }
    // A completed next step accepts the previous handoff, including a request for rework.
    // Two submissions on the same step are not a review of each other.
    for (const [i, r] of work.entries()) {
      const prior = work[i - 1]
      const returned = r.status === 'returned' ? before(r.at, r.to) : undefined
      if (returned) decide(returned, r.at, true, r.summary?.replace(/^(?:ВЕРНУТЬ|RETURN)[.:]?\s*/i, ''))
      if (prior && prior !== returned && prior.stepId !== r.stepId) decide(prior, r.at, false)
      if (r.to === rec('events.flow.done')) decide(r, r.at, false)
    }
    for (const l of log) {
      const text = l.text.split(' · ')[0]
      if (/^(принимает|подтверждает)( словами: .*)?$/.test(text) || moveTarget(text) === rec('events.flow.done')) {
        if (!text.startsWith('Задача ушла на шаг')) decide(before(l.at), l.at, false)
        continue
      }
      const manual = /^(возвращает на доработку|вернули на доработку)$/.test(text)
      const target = manual ? group.find(r => r.startedAt > l.at)?.stepId ?? task?.stepId
        : /^(переносит|перенесли|перенёс) на /.test(text) ? moveTarget(text) : undefined
      if (target) decide(before(l.at, target), l.at, true, task?.comments?.find(c => c.at === l.at && c.by === l.by)?.text)
    }
    if (latest >= from) checked.set(id, { at: latest, back: !!firstReturn, reason: firstReturn?.reason })
  }
  return { checked, byRun,
    returned: [...checked.values()].filter(d => d.back).length }
}
// i18n:on
