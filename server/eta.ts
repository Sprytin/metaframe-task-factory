import type { Store } from './store.ts'
import type { StepTime } from '../src/stepTime.ts'

/** What such steps took, agents' work alone. Old sessions spanning several entries may include hours waiting for a reply. */
export function forecast(store: Store, org: string, flow: string, step: string): { typical: number; low: number; high: number } | undefined {
  const rows = store.db.prepare(`SELECT coalesce(data->>'$.stepTime.work', (data->>'endedAt') - (data->>'$.entries[0].at')) AS work
    FROM docs WHERE tbl='runs' AND org_id=?
    AND data->>'flowId'=? AND data->>'stepId'=? AND data->>'status' IN ('ok','returned')
    AND NOT coalesce(data->>'call',0) AND NOT coalesce(data->>'waiting',0)
    AND (data->>'stepTime' IS NOT NULL OR json_array_length(data,'$.entries')=1)
    AND data->>'endedAt' IS NOT NULL ORDER BY data->>'endedAt' DESC LIMIT 10`).all(org, flow, step) as Array<{ work: number }>
  if (!rows.length) return undefined
  const sorted = rows.map(t => t.work / 60_000).sort((a, b) => a - b), mid = Math.floor(sorted.length / 2)
  const minutes = (n: number) => Math.max(1, Math.round(n))
  return { typical: minutes((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2), low: minutes(sorted[0]), high: minutes(sorted.at(-1)!) }
}

/** The agent's own word, its latest; `first` stays to compare with what came out. */
export const estimated = (time: StepTime, estimates: number[]): StepTime =>
  estimates.length ? { ...time, first: time.first ?? estimates[0], eta: estimates.at(-1) } : time
