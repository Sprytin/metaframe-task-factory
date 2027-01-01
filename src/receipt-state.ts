/**
 * What became of a person's message in a task's thread. Read from the server's own records, never guessed from time: a run names the messages its prompt
 * carried or it read at work (`entries[].took`), the task names the run it owes (`agentRun`), what that run lacks (`wait`) and who is called
 * next (`calls`). Once the agent's answer is in the thread there is nothing left to say.
 *
 * No imports: the server's tests run it in Node.
 */
import { tr } from './i18n.ts'
interface TaskComment { id: string; at: number; by: string; to?: string; replyTo?: string; text: string }
interface RunDoc { id: string; agent: string; engine?: string; stepId: string; status: string; call?: boolean; error?: string; entries: Array<{ at: number; took?: string[]; read?: Record<string, number> }>; turns: Array<{ entry: number; at?: number; ms?: number; live?: boolean; output: Array<{ kind: string; tool?: string }> }> }
interface Task { stepId: string; state: string; agentRun?: { status: string; runId?: string; wait?: object; call?: { agent: string; comment: string } }; calls?: Array<{ agent: string; comment: string }>; comments?: TaskComment[] }
export type Receipt = { agent?: string; since?: number; runId?: string; why?: string } & (
  | { phase: 'sent' }       // written, the agent has not taken it yet
  | { phase: 'wait' }       // a run is owed and cannot start: the reason is in task.agentRun.wait
  | { phase: 'soon' }       // the step's agent is at work and reads it between two of its calls
  | { phase: 'later' }      // someone is at work on the task now; the message is read after that
  | { phase: 'got' }        // the run has it, the model has not said anything yet
  | { phase: 'works'; doing: string }
  | { phase: 'failed' | 'stopped'; again: 'ask' | 'step' }
  | { phase: 'nobody' })    // no agent is named and none is coming

const doing = (): Array<[RegExp, string]> => [
  [/^(read|grep|glob|ls|notebookread)$/i, tr('shared.receipt.reading_files')], [/^(edit|write|multiedit|notebookedit|apply_patch|file_change)$/i, tr('shared.receipt.editing_files')],
  [/^(bash|shell|exec|command_execution|bashoutput)/i, tr('shared.receipt.running_a_command')], [/web_?(search|fetch)/i, tr('shared.receipt.searching_the_web')], [/skill/i, tr('shared.receipt.reading_a_skill')], [/^(task|agent)$/i, tr('shared.receipt.handing_part_of_the_work')],
]
/** An agent has the task: at work, or going on at once after a person interrupted it; one that cannot says why in `wait`. */
export const atWork = (t: { agentRun?: { status: string; first?: true; wait?: object } }) => t.agentRun?.status === 'running' || !!t.agentRun?.first && !t.agentRun.wait

/** What the run does right now, from its last tool call; between calls the model thinks. */
export function doingNow(run: Pick<RunDoc, 'turns'>): string {
  const last = run.turns.at(-1), call = [...(last?.output ?? run.turns.at(-2)?.output ?? [])].reverse().find(b => b.kind === 'call')
  if (!call || last?.live) return tr('shared.receipt.thinking')
  return doing().find(([re]) => re.test(call.tool ?? ''))?.[1] ?? tr('shared.receipt.working')
}

export interface Around { task: Task; runs: RunDoc[]; agents: string[]; stepAgent?: string; now: number }

/** The agents a message names: `to`, or `@имя` in its text. */
export const namedIn = (m: TaskComment, agents: string[]) => [...new Set([m.to, ...[...m.text.matchAll(/@([\p{L}\p{N}._-]+)/gu)].map(x => x[1].replace(/[.]+$/, ''))])].filter((n): n is string => !!n && agents.includes(n))

function one(m: TaskComment, who: string | undefined, a: Around): Receipt | undefined {
  const { task, runs } = a, r = task.agentRun, owed = r?.status === 'queued'
  const took = runs.flatMap(run => run.entries.map((e, i) => ({ run, e, last: i === run.entries.length - 1 }))).filter(x => x.e.took?.includes(m.id)).sort((x, y) => x.e.at - y.e.at)
  const agent = who ?? took[0]?.run.agent, mine = took.filter(x => x.run.agent === agent), act = mine.at(-1)
  // a run that went on without the message again has answered it; a failed one may take it a second time
  const fine = (x: typeof mine[number]) => x.run.status === 'ok' || x.run.status === 'returned'
  if (act && (!act.last || fine(act) || mine.some(x => x.run !== act.run && fine(x)))) return undefined
  if (act?.run.status === 'running') {
    const since = act.e.read?.[m.id] ?? act.e.at   // one that came at work has been its since it was read
    if (task.comments?.some(c => c.by === agent && c.at > since)) return undefined   // the answer is here, the run's record closes a moment later
    const at = { agent, since, runId: act.run.id }, i = act.run.entries.length - 1
    return act.run.turns.some(t => t.entry === i && t.output.length && (since === act.e.at || (t.at ?? 0) + (t.ms ?? 0) >= since)) ? { phase: 'works', doing: doingNow(act.run), ...at } : { phase: 'got', ...at }
  }
  const call = r?.call?.comment === m.id && (!who || r.call.agent === who)
  // a run of the step is owed: its agent reads the whole thread when it starts
  if (owed && (call || !r.call && (!who || who === a.stepAgent))) return { phase: r.wait ? 'wait' : 'sent', agent: call ? r.call!.agent : a.stepAgent }
  if (call) return { phase: 'got', agent: r!.call!.agent, runId: r!.runId }   // the run's record is a moment behind the task
  const next = task.calls?.find(c => c.comment === m.id && (!who || c.agent === who))
  if (next) return { phase: 'later', agent: next.agent }
  if (act) {
    const asked = act.run.call
    if (asked) return { phase: act.run.status === 'stopped' ? 'stopped' : 'failed', agent, why: act.run.error, runId: act.run.id, again: 'ask' }
    return act.run.stepId === task.stepId && (task.state === 'failed' || task.state === 'stopped') ? { phase: task.state, agent, why: act.run.error, runId: act.run.id, again: 'step' } : undefined
  }
  // Antigravity takes nothing while it works (server/engines.ts)
  if (r?.status === 'running' && !r.call && !who && runs.find(x => x.id === r.runId)?.engine !== 'antigravity') return { phase: 'soon' }
  if (r && !who) return { phase: 'later' }
  if (a.now - m.at < 4000) return { phase: 'sent', agent: who ?? (task.state === 'waiting' ? a.stepAgent : undefined) }
  return undefined
}

/**
 * The lines of the thread, by message. Only what is still open: one line per agent, under the latest message it speaks
 * for; «никто не ответит» only under the very last message.
 */
export function receiptsOf(thread: TaskComment[], a: Around): Map<string, Receipt[]> {
  const out = new Map<string, Receipt[]>(), seen = new Set<string>()
  for (const m of [...thread].reverse()) {
    if (a.agents.includes(m.by)) continue   // people's messages only, whoever wrote
    const named = namedIn(m, a.agents), list: Receipt[] = []
    for (const who of named.length ? named : [undefined]) {
      const r = one(m, who, a)
      if (!r) continue
      const key = `${r.agent ?? ''}`
      if (!seen.has(key)) { seen.add(key); list.push(r) }
    }
    if (!list.length && m === thread.at(-1) && !named.length && !a.task.agentRun && a.task.state !== 'failed' && !a.runs.some(x => x.entries.some(e => e.took?.includes(m.id)))) list.push({ phase: 'nobody' })
    if (list.length) out.set(m.id, list)
  }
  return out
}
