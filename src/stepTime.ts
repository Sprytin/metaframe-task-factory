import { tr } from './i18n.ts'
export interface StepTime {
  step: string
  since: number
  work: number // completed work intervals, ms
  active?: number
  typical?: number
  first?: number
  eta?: number
}

export const workOf = (time: StepTime, now: number) => time.work + Math.max(0, now - (time.active ?? now))

/** Whose time goes: an agent works, a person is waited for, or the task stands in a queue (a place, a limit). */
export type Whose = 'agent' | 'person' | 'queue'
export type Times = Partial<Record<Whose, number>>   // ms
/**
 * Where a task's time went, kept by the server (server/spent.ts): by step, and on its present stay on one. A question asked from
 * a step is that step's wait, though the task stands on «Human» meanwhile.
 */
export interface Spent { steps: Record<string, Times>; visit: { step: string } & Times; now?: { whose: Whose; step: string; since: number } }

/** The same with the interval that still runs counted up to `at`. */
export function passed(spent: Spent, at: number): Spent {
  const { now, steps, visit } = spent
  if (!now) return spent
  const ms = Math.max(0, at - now.since), add = <T extends Times>(t: T): T => ({ ...t, [now.whose]: (t[now.whose] ?? 0) + ms })
  return { steps: { ...steps, [now.step]: add(steps[now.step] ?? {}) }, visit: visit.step === now.step ? add(visit) : visit, now: { ...now, since: Math.max(at, now.since) } }
}
export const total = (all: Times[], whose: Whose) => all.reduce((n, t) => n + (t[whose] ?? 0), 0)

export function stepLabel(work: number, eta?: number) {
  const minutes = Math.floor(work / 60_000)
  if (!eta) return minutes ? tr('shared.step_time.min', { minutes }) : tr('shared.step_time.1_min')
  return minutes >= eta ? tr('shared.step_time.min_longer_than_usual', { minutes }) : tr('shared.step_time.of_min', { minutes, eta })
}

export const estimateLine = /^\s*\[\[ETA:\s*([1-9]\d{0,3})\]\]\s*$/gim
