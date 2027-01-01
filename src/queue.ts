import { isNamed, said, tr } from './i18n.ts'
import { engineProvider } from './models.ts'
import { orderedSteps } from './steps.ts'

/**
 * How many agents work at once and who goes first, one rule for the server and the interface.
 */
export const DEFAULT_SLOTS = 4
export const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
/** The number of a pool, or of a subscription that agents use directly. */
export const slotsOf = (x: { slots?: number }) => Math.max(1, x.slots ?? DEFAULT_SLOTS)

type Account = { id: string; provider: string }
/** An account gives work only to its own engine. */
const fits = (a: { engine?: string }, s: Account) => s.provider === (engineProvider(a.engine ?? 'claude-code') ?? 'anthropic')
/**
 * Where an agent goes on when the pool or the subscription it names is gone: the first of `from` (the pool's members, in
 * their order) for its engine, else the organization's only one. One that can work now goes before one that cannot.
 */
export function nextAccount<S extends Account>(a: { engine?: string }, subs: S[], ready: (s: S) => boolean, from: string[] = []): S | undefined {
  const able = (l: S[]) => { const its = l.filter(s => fits(a, s)), now = its.filter(ready); return now.length ? now : its }
  const all = able(subs)
  return able(from.flatMap(id => subs.find(s => s.id === id) ?? []))[0] ?? (all.length === 1 ? all[0] : undefined)
}
/** What deleting it does to the agents that name it: the subscriptions they move to, and who is left with none. */
export function partAgents<A extends { engine?: string }, S extends Account>(agents: A[], subs: S[], ready: (s: S) => boolean, from: string[] = []): { to: S[]; left: A[] } {
  const next = agents.map(a => nextAccount(a, subs, ready, from))
  return { to: [...new Set(next.flatMap(s => s ?? []))], left: agents.filter((_, i) => !next[i]) }
}
/** The agents that work on a subscription, chosen directly or through a pool of theirs; `left` are those with no other of `ready` to go on with. */
export function agentsOn<A extends { subscriptionId?: string; engine?: string }>(sub: Account, agents: A[], pools: Array<{ id: string; members: string[] }>, ready: Account[]): { all: A[]; left: A[] } {
  const poolOf = (a: A) => pools.find(p => p.id === a.subscriptionId)
  const all = agents.filter(a => a.subscriptionId === sub.id || poolOf(a)?.members.includes(sub.id) && fits(a, sub))
  return { all, left: all.filter(a => !ready.some(s => s.id !== sub.id && poolOf(a)?.members.includes(s.id) && fits(a, s))) }
}

/** Percent left at or under which a window that has not refilled is spent: no run goes to that subscription. */
export const LIMIT_FLOOR = 2
type Windows = { limit5h?: number; reset5hAt?: number; limitWeek?: number; resetWeekAt?: number }
/** When a spent plan takes runs again (the later refill of its spent windows), or undefined while it has limit. */
export function spentUntil(s: Windows, now = Date.now(), floor = LIMIT_FLOOR): number | undefined {
  const at = ([[s.limit5h, s.reset5hAt], [s.limitWeek, s.resetWeekAt]] as const).filter(([l, t]) => l != null && l <= floor && (t ?? 0) > now).map(([, t]) => t ?? 0)
  return at.length ? Math.max(...at) : undefined
}

/** What keeps runs off a plan apart from its login, as «Подписки» says it: a refusal (an unpaid bill) before a spent window. */
export function planStop(s: Windows & { refusal?: { reason: string } }, clock: (t: number) => string, now = Date.now()): { text: string; warn: boolean } | undefined {
  if (s.refusal) return { text: said(s.refusal.reason), warn: isNamed('events.engines.sign_in_needed', s.refusal.reason) }
  const spent = spentUntil(s, now)
  return spent ? { text: tr('shared.pm_chat.used_up_until', { spent: clock(spent) }), warn: false } : undefined
}

type Step = { id: string; position?: { x: number; y: number }; data: { kind: string; agent?: string; disabled?: boolean } }
/** What decides who goes first, the stronger rule first: closer to the end, more important, came to its step earlier. */
export const TURN = ['end', 'priority', 'came'] as const
export type Turn = typeof TURN[number]
export const TURN_NAME: Record<Turn, string> = { get end() { return tr('shared.queue.closer_to_the_end_of') }, get priority() { return tr('shared.queue.importance') }, get came() { return tr('shared.queue.who_came_to_the_step') } }
export type Taking = { manual?: boolean; turn?: Turn[]; parallel?: number }
/** How a cycle takes its tasks now. «По умолчанию» keeps what was set by hand and does not follow it; a number set before there was a switch is by hand. */
export function takes(flow?: Taking): { manual: boolean; turn: Turn[]; parallel?: number } {
  const manual = flow?.manual ?? !!flow?.parallel
  if (!manual) return { manual, turn: [...TURN] }
  const own = TURN.filter(r => flow?.turn?.includes(r)).sort((a, b) => flow!.turn!.indexOf(a) - flow!.turn!.indexOf(b))
  return { manual, turn: [...own, ...TURN.filter(r => !own.includes(r))], parallel: flow?.parallel ? Math.max(1, flow.parallel) : undefined }
}

type Cycle = { nodes: Step[]; edges: Array<{ source: string; target: string }> }
type Queued = { flowId: string; stepId: string; priority?: string; createdAt?: number; came?: Record<string, number>; agentRun?: { first?: true; turn?: number } }

/** How many columns stand to the right of each step on the cycle's board. */
export function stepsAhead(flow?: Cycle): Map<string, number> {
  if (!Array.isArray(flow?.nodes) || !Array.isArray(flow.edges)) return new Map()
  const steps = orderedSteps({ nodes: flow.nodes.filter(n => n?.id && n.data).map(n => ({ ...n, position: n.position ?? { x: 0, y: 0 } })), edges: flow.edges })
  return new Map(steps.map((s, i) => [s.id, steps.length - 1 - i]))
}

/**
 * Who goes first. Cycles share pools, so the default order ranks all the tasks together, and a cycle set by hand only
 * rearranges its own tasks among the turns they have there: its setting never moves another cycle's task. Before them all
 * go the ones a person interrupted, in the place they had, then the ones put in a turn by hand.
 */
export function inTurn<T extends Queued>(tasks: T[], ahead: (t: T) => number, flowOf: (id: string) => Taking | undefined): T[] {
  const rank = (t: T) => PRIORITY_RANK[t.priority ?? 'normal'] ?? PRIORITY_RANK.normal
  const came = (t: T) => t.came?.[t.stepId] ?? t.createdAt ?? 0
  const by: Record<Turn, (t: T) => number> = { end: ahead, priority: rank, came }
  const sort = (list: T[], turn: readonly Turn[]) => [...list].sort((a, b) => turn.reduce((d, r) => d || by[r](a) - by[r](b), 0))
  const all = sort(tasks, TURN), own = new Map<string, T[]>()
  for (const id of new Set(all.map(t => t.flowId))) {
    const { manual, turn } = takes(flowOf(id))
    if (manual) own.set(id, sort(all.filter(t => t.flowId === id), turn))
  }
  const hand = (t: T) => t.agentRun?.first ? -1 : t.agentRun?.turn ?? Number.MAX_SAFE_INTEGER
  return all.map(t => own.get(t.flowId)?.shift() ?? t).sort((a, b) => hand(a) - hand(b))
}

type Place = { id: string; name: string; slots?: number }
/** The pools and subscriptions the agents of a cycle's steps are on: together they give the cycle its places. */
export function placesOf<P extends Place, S extends Place>(flow: Cycle, agents: Array<{ name: string; subscriptionId?: string }>, pools: P[], subs: S[]) {
  const names = new Set(flow.nodes.filter(n => n.data.kind === 'step' && !n.data.disabled).map(n => n.data.agent))
  const refs = new Set(agents.filter(a => names.has(a.name)).map(a => a.subscriptionId))
  return [...pools.map(p => ({ ...p, pool: true })), ...subs.map(s => ({ ...s, pool: false }))].filter(p => refs.has(p.id)).map(p => ({ id: p.id, name: p.name, pool: p.pool, slots: slotsOf(p) }))
}
