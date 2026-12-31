import type { Doc, Store } from './store.ts'
import { ownShare, parseLimitError, type Turn } from './engines.ts'
import { configDirOf, type Sub } from './accounts.ts'
import { costStates, transcript } from './cost-state.ts'
import { addShare, planShare, type PlanShare } from './plan-share.ts'
import { MOVED } from './runner.ts'
import { codexUsd, LEVEL_NAMES, tokensUsd } from '../src/models.ts'

type Run = Doc & { taskId: string; agent: string; engine?: string; sessionId?: string; status?: string; usd?: number; total?: { usd: number }; entries?: Array<{ at: number }>; turns?: Turn[] }
type Task = Doc & { costUsd?: number; log?: Array<{ at: number; text: string; by?: string }> }
const round = (n: number) => Math.round(n * 1e4) / 1e4

/**
 * Runs recorded until 2026-12-12 took Claude Code's running total of a continued session as each call's own cost, so a
 * task paid for its first steps again at every later one. The turns of a call add up to the total the engine reported at
 * its end, so the calls of a session, in order, give each one's own cost back. A session whose turns do not add up to
 * the stored costs is left as it is. Every run counted gets `total`, which the next call of its session continues from;
 * that also marks it as done. Returns how many runs changed their cost.
 */
export function fixCosts(store: Store): number {
  const sessions = new Map<string, Run[]>()
  for (const r of store.all('runs') as Run[]) {
    if (r.engine !== 'claude-code' || !r.sessionId || r.total || !(Number(r.usd) > 0) || r.status === 'running') continue
    const k = `${r.taskId} ${r.sessionId}`
    sessions.set(k, [...(sessions.get(k) ?? []), r])
  }
  let n = 0
  for (const runs of sessions.values()) {
    const calls = runs.flatMap(run => (run.entries ?? []).map((e, i) => {
      const turns = (run.turns ?? []).filter(t => t.entry === i)
      return { run, at: e.at, turns, total: turns.reduce((m, t) => m + t.usd, 0), own: 0 }
    })).sort((a, b) => a.at - b.at)
    const sum = (r: Run, of: 'total' | 'own') => calls.filter(c => c.run === r).reduce((m, c) => m + c[of], 0)
    if (!runs.every(r => Math.abs(sum(r, 'total') - Number(r.usd)) < 1e-3)) continue
    let last = 0
    for (const c of calls) { c.own = c.total >= last ? c.total - last : c.total; last = c.total }
    const task = store.get('tasks', runs[0].taskId) as Task | undefined
    const log = task?.log?.map(l => ({ ...l }))
    for (const c of calls) {
      if (c.own === c.total) continue
      for (const t of c.turns) t.usd *= c.own / c.total
      // «dev закончил за 1 мин, $0.83»: the task's history names the call's cost too
      const line = log?.find(l => l.at >= c.at && l.by === c.run.agent && l.text.endsWith(`, $${c.total.toFixed(2)}`))
      if (line) line.text = line.text.replace(/\$[\d.]+$/, () => `$${c.own.toFixed(2)}`)
    }
    let over = 0
    for (const r of runs) {
      const usd = round(sum(r, 'own')), total = calls.filter(c => c.run === r).at(-1)!.total
      if (usd !== round(Number(r.usd))) { over += Number(r.usd) - usd; n++ }
      store.patch('runs', r.id, { usd, turns: r.turns, total: { usd: total } }, 'server')
    }
    if (task && over) store.patch('tasks', task.id, { costUsd: round(Math.max(0, (task.costUsd ?? 0) - over)), log }, 'server')
  }
  return n
}

/**
 * Until 2026-12-13 a stopped call had no price and the next one of its session took it over: the turns of one task added up
 * to $9.30 of the $6.03 it cost. The session's transcript has the total at the end of each call, so each gets its own back;
 * a killed call left none and costs its tokens. Also prices what a server cut short; `live`: the runs at work, which the
 * runner prices itself. Returns how many runs
 * changed their cost; a session that adds up, or has no transcript, is left as it is.
 */
export function fixStopped(store: Store, live = new Set<string>()): number {
  type Full = Run & Partial<PlanShare> & { resumes?: string; subscriptionId?: string; config?: { model?: string } }
  const spent = (turns: Turn[] = []) => turns.reduce((m, t) => m + t.usd, 0)
  const sessions = new Map<string, Full[]>(), all = store.all('runs') as Full[]
  for (const r of all) {
    const sid = r.sessionId ?? r.resumes
    if (r.engine === 'claude-code' && sid) sessions.set(`${r.taskId} ${sid}`, [...(sessions.get(`${r.taskId} ${sid}`) ?? []), r])
  }
  let n = 0
  for (const [key, runs] of sessions) {
    if (runs.some(r => live.has(r.id)) || !runs.some(r => r.status === 'running' || Math.abs(spent(r.turns) - Number(r.usd ?? 0)) > 1e-3)) continue
    const account = (r: Full) => r.subscriptionId ? store.get('subscriptions', r.subscriptionId) as Sub | undefined : undefined
    const first = account(runs[0])
    const states = costStates(transcript(first && configDirOf(first), key.slice(key.indexOf(' ') + 1)))
    if (!states.length) continue
    const calls = runs.flatMap(run => (run.entries ?? []).map((e, i) => ({ run, at: e.at, turns: (run.turns ?? []).filter(t => t.entry === i) }))).sort((a, b) => a.at - b.at)
    const task = store.get('tasks', runs[0].taskId) as (Task & Partial<PlanShare>) | undefined
    const log = task?.log?.map(l => ({ ...l }))
    const starts = all.filter(r => r.taskId === runs[0].taskId).flatMap(r => (r.entries ?? []).map(e => e.at))
    let last: { usd: number } | undefined
    for (const c of calls) {
      const until = Math.min(...starts.filter(at => at > c.at))   // the task's next call, of whichever session
      for (const t of c.turns) t.usd = tokensUsd(c.run.config?.model ?? '', { cached: t.cached, written: t.inTok - t.cached, output: t.outTok })
      const left = states.filter(s => s.at >= c.at && s.at < until).at(-1), est = spent(c.turns)
      const own = left ? ownShare({ usd: left.usd }, last).usd : est
      if (est > 0) for (const t of c.turns) t.usd *= own / est
      else if (c.turns.length) c.turns[c.turns.length - 1].usd = own
      if (left) last = { usd: left.usd }
      if (last) c.run.total = last
      const line = log?.find(l => l.at >= c.at && l.at < until && l.by === c.run.agent && / за .*, \$[\d.]+$/.test(l.text))
      if (line) line.text = line.text.replace(/\$[\d.]+$/, () => `$${own.toFixed(2)}`)
    }
    let more = 0, share: PlanShare = { limitPct: 0, weekPct: 0 }
    for (const r of runs) {
      const usd = round(spent(r.turns)), now = planShare(account(r), usd)
      if (usd !== round(Number(r.usd ?? 0))) n++
      more += usd - Number(r.usd ?? 0)
      if (now) share = addShare(share, { limitPct: now.limitPct - (r.limitPct ?? 0), weekPct: now.weekPct - (r.weekPct ?? 0) })
      store.patch('runs', r.id, { usd, turns: r.turns, ...(r.total ? { total: r.total } : {}), ...now }, 'server')
    }
    if (task) store.patch('tasks', task.id, { costUsd: round((task.costUsd ?? 0) + more), ...(log ? { log } : {}), ...(share.weekPct ? addShare(task, share) : {}) }, 'server')
  }
  return n
}

/**
 * On 2026-12-13 and 14 Codex's turns were priced by the Fast table, exactly twice the Standard one they run on. Such a turn
 * is known by its own tokens, so a second pass finds none. `live`: the runs at work. Only their latest call is recounted,
 * as the runner is about to read it again at the new price; what it keeps as spent before that call waits for the next start.
 * Returns how many runs changed their cost.
 */
export function fixCodexPrices(store: Store, live = new Set<string>()): number {
  let n = 0
  for (const r of store.all('runs') as Array<Run & { config?: { model?: string } }>) {
    if (r.engine !== 'codex') continue
    const entries = r.entries ?? [], over = entries.map(() => 0)
    for (const t of r.turns ?? []) {
      const usd = codexUsd(r.config?.model ?? '', { input: t.inTok - t.cached, cached: t.cached, output: t.outTok })
      if (!usd || Math.abs(t.usd - usd * 2) > 1e-9 || !entries[t.entry] || (live.has(r.id) && t.entry !== entries.length - 1)) continue
      over[t.entry] += t.usd - usd; t.usd = usd
    }
    const less = over.reduce((m, x) => m + x, 0)
    if (!less) continue
    store.patch('runs', r.id, { usd: Number(r.usd ?? 0) - less, turns: r.turns }, 'server'); n++
    const task = store.get('tasks', r.taskId) as Task | undefined
    if (!task) continue
    const log = task.log?.map(l => ({ ...l }))
    entries.forEach((e, i) => {
      const own = r.turns!.filter(t => t.entry === i).reduce((m, t) => m + t.usd, 0)
      const line = over[i] && log?.find(l => l.at >= e.at && l.by === r.agent && l.text.endsWith(`, $${(own + over[i]).toFixed(2)}`))
      if (line) line.text = line.text.replace(/\$[\d.]+$/, () => `$${own.toFixed(2)}`)
    })
    store.patch('tasks', task.id, { costUsd: (task.costUsd ?? 0) - less, ...(log ? { log } : {}) }, 'server')
  }
  return n
}

/**
 * Until 2026-12-14 the chosen level did not reach Claude: every run went at `medium`. Now that it does, the agents there
 * are stay at the level they have worked at, so that nothing costs more by itself, and their
 * past runs say it. Codex got its level, but `max` went as `high` and `off` as the model's own, `low`. Once; returns the agents.
 */
export function fixLevels(store: Store): string[] {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'levels-real'`).get()) return []
  const out: string[] = []
  store.tx(() => {
    for (const a of store.all('agents') as Array<Doc & { name: string; engine?: string; thinking?: string }>) {
      const real = a.engine === 'codex' ? { off: 'low', max: 'high' }[a.thinking ?? ''] ?? a.thinking : 'medium'
      if (!a.thinking || real === a.thinking) continue   // none chosen: `medium` (levelOf)
      store.patch('agents', a.id, { thinking: real }, 'server')
      out.push(`${a.name} ${a.thinking} → ${real}`)
    }
    for (const r of store.all('runs') as Array<Run & { config?: { thinking?: string } }>) {
      if (r.engine === 'claude-code' && r.config?.thinking && r.config.thinking !== LEVEL_NAMES.medium) store.patch('runs', r.id, { config: { ...r.config, thinking: LEVEL_NAMES.medium } }, 'server')
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('levels-real', ?)`).run(String(Date.now()))
  })
  return out
}

/** The turns, dollars and minutes the template had put on the project manager go, once; limits a person has changed stay. */
export function wholeManager(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'whole-manager'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const a of store.all('agents') as Array<Doc & { name?: string; maxTurns?: number; budgetUsd?: number; timeoutMin?: number }>) {
      if (a.name !== 'pm' || a.maxTurns !== 40 || a.budgetUsd !== 2 || a.timeoutMin !== 15) continue
      store.patch('agents', a.id, { maxTurns: undefined, budgetUsd: undefined, timeoutMin: undefined }, 'server'); n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('whole-manager', ?)`).run(String(Date.now()))
  })
  return n
}

/** Runs until 2026-12-23 did not say that their failure broke nothing (`Excused`): read from their task's history, once. */
export function markExcused(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'runs-excused'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const r of store.all('runs') as Array<Run & { error?: string; endedAt?: number }>) {
      if (r.status !== 'failed' || !r.endedAt) continue
      const end = r.endedAt, said = (store.get('tasks', r.taskId) as Task | undefined)?.log?.filter(l => l.at >= end - 1500 && l.at <= end + 3000).map(l => l.text) ?? []
      const excused = r.error === MOVED ? 'moved' : parseLimitError(r.error) ? said.some(t => /исчерпала лимит до .*; задача ждёт/.test(t)) ? 'limit' : undefined
        : said.some(t => t.endsWith('Ищем другую в пуле')) ? 'refused' : undefined
      if (excused) { store.patch('runs', r.id, { excused }, 'server'); n++ }
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('runs-excused', ?)`).run(String(Date.now()))
  })
  return n
}
