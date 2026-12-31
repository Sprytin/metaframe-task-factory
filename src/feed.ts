/**
 * The task's one feed: messages, runs and the task's own events together,
 * the freshest first. Nothing is stored here: it is the thread, the runs and the log, put side by side.
 *
 * No imports: the server's tests run it in Node.
 */
export interface LogLine { at: number; text: string; by?: string; via?: string; whom?: string }
export interface Event extends LogLine { times: number }
interface Ran { agent: string; entries: Array<{ at: number }>; turns: Array<{ at: number; ms: number }>; endedAt?: number }
export type FeedItem<B, R> = { at: number } & ({ kind: 'branch'; branch: B } | { kind: 'run'; run: R } | { kind: 'events'; rows: Event[] })

const NEAR = 60_000
const began = /(?:^| )начал работу на шаге «.+»$/, ended = /(?:^| )закончил за .+$/   // i18n: records (src/i18n.ts `rec`)

/** A run stands where it ended, one at work where it began. */
const ranAt = (r: Ran) => {
  const last = r.turns.at(-1)
  return { from: r.entries.map(e => e.at), to: r.endedAt ?? (last ? last.at + last.ms : r.entries.at(-1)?.at ?? 0) }
}

/**
 * `branches`: oldest first, in the order the thread is kept; a clock that ran behind does not move one under an older one.
 * A log line that only says a run began or ended is left out where that run has its own row.
 */
export function feedOf<B, R extends Ran & { status: string }>(branches: Array<{ at: number; branch: B }>, log: LogLine[], runs: R[]): FeedItem<B, R>[] {
  const told = (l: LogLine) => runs.some(r => l.by === r.agent && (
    began.test(l.text) && ranAt(r).from.some(at => Math.abs(at - l.at) < NEAR) || ended.test(l.text) && Math.abs(ranAt(r).to - l.at) < NEAR))
  let clock = 0
  const all: FeedItem<B, R>[] = [
    ...branches.map(b => ({ kind: 'branch' as const, at: clock = Math.max(clock, b.at), branch: b.branch })),
    ...runs.map(run => ({ kind: 'run' as const, at: run.status === 'running' ? run.entries.at(-1)?.at ?? 0 : ranAt(run).to, run })),
    ...log.filter(l => !told(l)).map(l => ({ kind: 'events' as const, at: l.at, rows: [{ ...l, text: l.by && l.text.startsWith(`${l.by} `) ? l.text.slice(l.by.length + 1) : l.text, times: 1 }] })),
  ]
  const out: FeedItem<B, R>[] = []
  for (const x of all.sort((a, b) => a.at - b.at)) {
    const last = out.at(-1)
    if (x.kind !== 'events' || last?.kind !== 'events') { out.push(x); continue }
    const was = last.rows[0], now = x.rows[0]
    last.at = x.at
    if (was.text === now.text && was.by === now.by && was.via === now.via && was.whom === now.whom) { was.times++; was.at = now.at }
    else last.rows.unshift(now)
  }
  return out.reverse()
}
