import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Store, Doc } from './store.ts'
import { configDirOf, engineOf, hasLogin, oauthOf, type Sub } from './accounts.ts'

/**
 * What share of its subscription's limits a run used: the run's own usage at API prices over what a whole window holds at the same prices.
 * The account's own meter cannot tell it: it moves in whole percents and counts everybody who works on the account.
 *
 * A plan's windows in dollars, by the tier its login names. Measured by `node e2e/measure-plan.ts`: every request of one
 * account against its meter. Max 5x on 2026-12-12, 953 requests, almost all Opus 5.5, $79.5 from an empty window: the
 * 5-hour one moved a percent per $0.85–0.90 at every reading from 9% to 90%, the week one per $9.5–10.5. A plan nobody
 * measured has no line, and its runs show money only, as an API key's do.
 */
const PLAN_USD: Record<string, { fiveHours: number; week: number }> = {
  default_claude_max_5x: { fiveHours: 87, week: 1000 },
}

export interface PlanShare { limitPct: number; weekPct: number }

const round = (n: number) => Math.round(n * 1e6) / 1e6
export const addShare = (a: Partial<PlanShare> | undefined, b: PlanShare): PlanShare => ({ limitPct: round((a?.limitPct ?? 0) + b.limitPct), weekPct: round((a?.weekPct ?? 0) + b.weekPct) })

/** Percent of the subscription's 5-hour and week limits that `usd` of work is; undefined for a key or an unmeasured plan. */
export function planShare(sub: Sub | undefined, usd: number): PlanShare | undefined {
  if (!sub || sub.kind !== 'plan' || engineOf(sub.provider) !== 'claude-code' || !hasLogin(sub)) return undefined
  const plan = PLAN_USD[oauthOf(configDirOf(sub) ?? join(homedir(), '.claude'))?.tier ?? '']
  return plan && { limitPct: round(usd / plan.fiveHours * 100), weekPct: round(usd / plan.week * 100) }
}

/**
 * At start: runs recorded before a plan had its measure get their share, and their tasks the sum. Until 2026-12-12 a task
 * kept the account's own movement instead (`limitPct` without `weekPct`), other people's work included: it goes.
 */
export function fixShares(store: Store): number {
  type Run = Doc & Partial<PlanShare> & { taskId: string; subscriptionId?: string; status?: string; usd?: number }
  const runs = new Map<string, Run[]>()
  for (const r of store.all('runs') as Run[]) runs.set(r.taskId, [...(runs.get(r.taskId) ?? []), r])
  let n = 0
  for (const t of store.all('tasks') as Array<Doc & Partial<PlanShare>>) {
    let found = false, sum: PlanShare | undefined
    for (const r of runs.get(t.id) ?? []) {
      if (r.weekPct === undefined && r.status !== 'running' && Number(r.usd) > 0) {
        const share = planShare(r.subscriptionId ? store.get('subscriptions', r.subscriptionId) as Sub | undefined : undefined, Number(r.usd))
        if (share) { Object.assign(r, share); store.patch('runs', r.id, { ...share }, 'server'); found = true }
      }
      if (r.weekPct !== undefined) sum = addShare(sum, { limitPct: r.limitPct ?? 0, weekPct: r.weekPct })
    }
    if (!found && !(t.limitPct !== undefined && t.weekPct === undefined)) continue
    store.patch('tasks', t.id, { limitPct: sum?.limitPct, weekPct: sum?.weekPct }, 'server'); n++
  }
  return n
}
