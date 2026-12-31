/**
 * The audit's records: one per engine session, however many runs of the task's steps it went through. The
 * server keeps a run doc per step; here they are put together for showing, the docs stay as they are.
 * And what the model's context held, part by part.
 *
 * No imports: the server's tests run it in Node.
 */
import { tr, rec } from './i18n.ts'
export type Block =
  | { kind: 'system' | 'user' | 'thinking' | 'text'; body: string }
  | { kind: 'call'; tool: string; body: string }
  | { kind: 'result'; tool: string; body: string; ok: boolean }
export interface Turn { n: number; at: number; ms: number; inTok: number; cached: number; outTok: number; usd: number; priceUnknown?: boolean; input: Block[]; output: Block[]; live?: boolean; entry: number
  compacted?: number                                 // no work: the session at rest was summed up to so many tokens
}
export type Status = 'ok' | 'running' | 'returned' | 'failed' | 'stopped'
/** A run that ended early with nothing broken: the plan refused before any work or ran out and the task went on without a person, or the task was moved. */
export type Excused = 'refused' | 'limit' | 'moved'
/** What the counts call a failure. */
export const isFailure = (r: { status?: string; excused?: string }) => r.status === 'failed' && !r.excused
/** What a run or a session is marked with: how it ended, or why its failure is none. */
export const outcome = (r: { status: Status; excused?: Excused }): Status | Excused => r.status === 'failed' && r.excused || r.status
/** Each time the task came into the session. All but `at` and `why` are worked out by sessionsOf. */
export interface Entry {
  at: number; why: string
  step?: string; reason?: string; received?: string
  thinking?: string                                  // the level it worked at; a run from before it was kept has the one of its config
  news?: boolean                                     // its prompt brought a changed title or description
  label?: string                                     // «Планирование · сессия продолжена»
  run?: string; status?: Status; excused?: Excused; usd?: number; priceUnknown?: boolean
  cold?: { tokens: number; usd: number; idleMs: number }   // the first turn found the prompt cache gone: sent anew, and that turn's price
}
export interface Session {
  id: string; agent: string; step: string; status: Status; excused?: Excused
  change?: string
  returned?: string
  after?: string                                     // a fresh session that replaces this earlier one
  account?: string                                   // the subscription that served a real run, by name
  config: { model: string; thinking: string; permissions: string; environment: string; lifetime: string; systemPrompt: string; command?: string; tools: string[]; whole?: boolean; mcp: string[]; skills: string[]; off: string[]; sandbox?: string }
  entries: Entry[]
  turns: Turn[]
  limitPct?: number; weekPct?: number                // its share of the subscription's limits (RunDoc)
}
/** A run doc, or a generated sample's session. `resumes`: the session a run continues, known before its engine reports one. */
export type RunLike = Session & { taskId?: string; sessionId?: string; resumes?: string; fresh?: boolean; call?: boolean; summary?: string }

// i18n:off the words of records (src/i18n.ts `rec`) and of what an agent is told, in the languages both are written in
/** Where a history entry sends the task, if it moves it: the step title, or «Завершено». */
export const moveTarget = (text: string) => {
  const m = /^(?:Задача ушла на шаг|Задача вернулась на шаг|перенесли на|перенёс на|переносит на|перешла на шаг|создана в) «(.+)»$/.exec(text)
  return m ? m[1] : /^(завершили задачу|завершил задачу|завершает задачу|задача завершена|Все подзадачи закончены|завершена: )/.test(text) ? rec('events.flow.done') : undefined
}

export type AuditMove = { at: number; text: string }
const startedStep = (text: string) => /^(?:.+ )?начал работу на шаге «([^»]+)»/.exec(text)?.[1]

const uniq = (xs: string[]) => [...new Set(xs)]
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

/** «В обсуждении ответили: сессия продолжена» → the step, why it came unless it simply reached the step, and the session's fate. */
function label(step: string, why: string, first: boolean, news?: boolean): string {
  const fate = why.match(/новая сессия.*$/)?.[0] ?? (first ? rec('events.sessions.new_session') : rec('events.sessions.session_continued'))
  const reason = why.replace(/[,:]?\s*(?:новая сессия.*|сессия (?:задачи )?продолжена)$/, '').replace(/^Задача пришла на шаг «.*»$/, '')
  return [step, reason, news && rec('events.sessions.new_description'), fate].filter(Boolean).join(' · ')
}

function startReason(r: RunLike, why: string, previous?: RunLike) {
  const reason = why.split('новая сессия: ')[1]
  if (reason?.startsWith('перерыв')) return rec('events.sessions.continuing_would_cost_more', { reason })
  if (reason) return reason
  if (r.fresh) return rec('events.sessions.new_session_is_chosen_on')
  if (!previous) return rec('events.sessions.first_run_of_this_agent')
  if (previous.account !== r.account) return rec('events.sessions.another_subscription')
  if (previous.config.environment !== r.config.environment) return rec('events.sessions.another_task_folder')
  if (previous.call && !r.call && previous.status === 'ok') return rec('events.sessions.the_discussion_used_to_go')
  if (previous.fresh) return rec('events.sessions.the_last_step_went_separately')
  if (previous.status === 'failed') return rec('events.sessions.the_last_run_ended_with')
  return rec('events.sessions.reason_not_recorded')
}

function received(t?: Turn) {
  const prompt = t?.input.find(b => b.kind === 'user')?.body
  if (!prompt) return
  const branch = /^(?:Изменения ветки вместе с незакоммиченными|The branch’s changes together with[^\n]*):/m.test(prompt) ? rec('events.sessions.changes_in_the_branch') : /^(?:Ветка|Branch) .+/m.test(prompt) && rec('events.sessions.a_summary_of_the_branch')
  return [rec('events.sessions.the_task_description'), /^(?:Обсуждение задачи|The task’s thread):/m.test(prompt) && rec('events.sessions.your_messages_and_the_agents'), branch].filter(Boolean).join(', ')
}

export function sessionsOf(runs: RunLike[], log: Array<{ at: number; text: string; by?: string }> = []): Session[] {
  const groups = new Map<string, RunLike[]>()
  for (const r of runs) { const k = r.sessionId ?? r.resumes ?? r.id; groups.set(k, [...(groups.get(k) ?? []), r]) }
  const out: Array<Session & { taskId?: string }> = []
  for (const [id, rs] of groups) {
    const previous = runs.findLast(r => r.agent === rs[0].agent && r.taskId === rs[0].taskId && r.entries[0]?.at < rs[0].entries[0]?.at)
    // a doc can be entered again after a later one (an answer, a question), so it is the entries that go in order of time
    const calls = rs.flatMap(r => {
      let step = r.step
      return r.entries.map((e, i) => {
        // A later call can overwrite the run document's step. Its original start stays in the task log.
        const call = e.why.includes('позвали в обсуждении')
        if (!call) {
          const title = e.why.match(/на шаг «(.*)»/)?.[1]
          const start = !title && log.find(l => l.at >= e.at && l.at < (r.entries[i + 1]?.at ?? Infinity) && l.by === r.agent && startedStep(l.text))
          step = title ?? (start ? startedStep(start.text) : undefined) ?? step
        }
        return { r, e, i, step: call ? tr('shared.task_panel.discussion') : step, last: i === r.entries.length - 1 }
      })
    }).sort((a, b) => a.e.at - b.e.at)
    const turns: Turn[] = [], entries: Entry[] = [], levels = calls.map(c => c.e.thinking ?? c.r.config.thinking)
    for (const { r, e, i, step, last } of calls) {
      const prev = turns.at(-1), own = r.turns.filter(t => t.entry === i)
      // a restart of the server closes a run but leaves its last turn marked: nothing is under way in a run that has ended
      for (const t of own) turns.push({ ...t, n: turns.length + 1, entry: entries.length, ...(t.live ? { live: r.status === 'running' } : {}) })
      const t = own[0]
      const cold = prev?.inTok && !prev.compacted && t?.inTok && t.cached < prev.inTok / 2 ? { tokens: t.inTok - t.cached, usd: t.usd, idleMs: Math.max(0, e.at - prev.at - prev.ms) } : undefined
      entries.push({ at: e.at, why: e.why, step,
        ...(!entries.length && { reason: startReason(r, e.why, previous), received: received(t) }),
        thinking: e.thinking ?? r.config.thinking, label: label(step, e.why, !entries.length, e.news), run: r.id, status: last ? r.status : 'ok', ...(last && r.excused ? { excused: r.excused } : {}), usd: sum(own.map(x => x.usd)), ...(own.some(t => t.priceUnknown) ? { priceUnknown: true } : {}), ...(cold ? { cold } : {}) })
    }
    const end = calls.at(-1)?.r ?? rs[rs.length - 1], start = calls[0]?.r ?? rs[0]
    const before = start.fresh ? undefined : out.filter(s => s.agent === start.agent && s.taskId === start.taskId && start.taskId).at(-1)?.id
    out.push({
      id, taskId: start.taskId, agent: end.agent, step: uniq(calls.map(c => c.step)).join(', ') || end.step, status: rs.some(r => r.status === 'running') ? 'running' : end.status, ...(end.excused ? { excused: end.excused } : {}),
      change: previous ? entries[0]?.reason : undefined,
      returned: rs.findLast(r => r.status === 'returned')?.summary?.replace(/^(?:ВЕРНУТЬ|RETURN)[.:]?\s*/i, '').trim(),
      after: start.after ?? before, account: end.account, config: { ...end.config, thinking: levels.filter((l, i) => l !== levels[i - 1]).join(' → ') || end.config.thinking, skills: uniq(rs.flatMap(r => r.config.skills)) }, entries, turns,
      limitPct: sum(rs.map(r => r.limitPct ?? 0)), weekPct: sum(rs.map(r => r.weekPct ?? 0)),
    })
  }
  return out
}

// i18n:on

export type Kind = 'engine' | 'system' | 'user' | 'result' | 'reply' | 'thinking'
export interface Ledger {
  total: number; exact: boolean                      // exact: the model's own count of the last request that has one
  kinds: Record<Kind, number>                        // adds up to the total
  engine: number; system: number                     // what stood there before the first message
  turns: Array<{ size: number; grew: number; from?: number; input: number[]; output: number[]; hidden: number }>
}
const KIND: Record<Block['kind'], Kind> = { system: 'system', user: 'user', result: 'result', call: 'reply', text: 'reply', thinking: 'thinking' }
// Claude's count over o200k's on the same text: 1.4 to 1.9 on every larger piece of our stored sessions (2026-12-13, 130 turns),
// higher only where the reply held thinking whose text the engine keeps to itself
const CLAUDE = 1.6, MOST = 2

/**
 * Each request's whole size is measured (`inTok`), so what came in between two requests is exact as a sum; how it divides
 * between the parts is an estimate by the tokenizer, fitted to that sum. What the parts cannot account for is `hidden`.
 */
export function ledger(s: Session, count: (text: string) => number): Ledger {
  type Part = { kind: Kind; est: number; set: (n: number) => void }
  const exact = s.turns.some(t => t.inTok > 0), k = exact ? CLAUDE : 1
  const kinds: Ledger['kinds'] = { engine: 0, system: 0, user: 0, result: 0, reply: 0, thinking: 0 }
  const out: Ledger = { total: 0, exact, kinds, engine: 0, system: 0, turns: s.turns.map(t => ({ size: 0, grew: 0, input: t.input.map(() => 0), output: t.output.map(() => 0), hidden: 0 })) }
  // a long result is stored cut, with how much was left out: the model read all of it
  const est = (body: string) => { const cut = body.match(/\n… \((\d+) (?:символов скрыто|characters? hidden|个字符已隐藏)\)$/); return count(body) * (cut ? (body.length + Number(cut[1])) / body.length : 1) }   // i18n: server.engines.characters_hidden
  let open: Part[] = [], from = 0, first = true, asked = -1
  if (!s.turns[0]?.input.some(b => b.kind === 'system') && s.config.systemPrompt) open.push({ kind: 'system', est: est(s.config.systemPrompt), set: n => { out.system = n } })
  const give = (parts: Part[], target: number) => {   // whole numbers that add up to the target
    const all = sum(parts.map(p => p.est)) || 1
    let seen = 0, given = 0
    for (const p of parts) { seen += p.est; const n = Math.round(target * seen / all) - given; given += n; p.set(n); kinds[p.kind] += n }
    return given
  }
  s.turns.forEach((t, i) => {
    t.input.forEach((b, j) => open.push({ kind: KIND[b.kind], est: est(b.body), set: n => { if (b.kind === 'system' && !i) out.system = n; out.turns[i].input[j] = n } }))
    if (t.inTok > 0) {
      const grew = t.inTok - from, all = sum(open.map(p => p.est))
      Object.assign(out.turns[i], { size: t.inTok, grew })
      if (grew <= 0) {   // the engine cut or summed up the earlier part: what was there shares what is left
        const fresh = Math.min(t.inTok, Math.round(all * k)), left = t.inTok - fresh, names = (Object.keys(kinds) as Kind[]).filter(x => kinds[x])
        const old = names.map(x => kinds[x]); names.forEach(x => { kinds[x] = 0 })
        give(names.map((x, j) => ({ kind: x, est: old[j], set: () => {} })), left)
        give(open, fresh)
        if (t.inTok < from * 0.9) out.turns[i].from = from
      } else {
        const named = first ? Math.min(grew, Math.round(all * k)) : grew > all * MOST ? Math.round(all * k) : grew
        const rest = grew - (open.length ? give(open, named) : 0)
        if (first) kinds.engine += out.engine = rest
        else if (rest) { kinds.thinking += rest; if (asked >= 0) out.turns[asked].hidden += rest }
      }
      open = []; from = t.inTok; first = false
    }
    t.output.forEach((b, j) => open.push({ kind: KIND[b.kind], est: est(b.body), set: n => { out.turns[i].output[j] = n } }))
    asked = i
  })
  if (exact) { const keep = { ...kinds }; give(open, Math.round(sum(open.map(p => p.est)) * k)); Object.assign(kinds, keep) }   // not sent back to the model yet: counted, not in the total
  else give(open, Math.round(sum(open.map(p => p.est))))
  out.total = exact ? from : sum(Object.values(kinds))
  return out
}
