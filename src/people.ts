/**
 * People by name. A person is stored as their
 * user id wherever an agent is stored by name: assignee, author, addressee, the person of a step. The name and photo
 * come from the organization's people, so everyone sees the same person the same way, and a new name shows everywhere.
 * Shared by the interface and the server; no DOM here.
 */
import { byName, tr } from './i18n.ts'
export interface Person {
  id: string; orgId: string; userId: string
  name: string; photo?: string
  role: 'owner' | 'member'
  left?: boolean   // no longer in the organization: the name stays on what they did
}
/** How a person was stored before: one word for whoever was looking. */
export const OLD_YOU = 'Вы'   // i18n: what old records say
/** A person whose record is gone. */
export const GONE = () => tr('shared.people.former_member')

/** A user id, never an agent's name. */
export const isPerson = (ref?: string | null): ref is string => !!ref && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ref)
/** What to call whoever a task names: a person's name, or the agent's name as it is. */
export const refName = (people: Person[], ref: string) => isPerson(ref) ? people.find(p => p.userId === ref)?.name ?? GONE() : ref
/** Those who can be given work, the one looking first, then by name. */
export const present = (people: Person[], me?: string) => people.filter(p => !p.left)
  .sort((a, b) => Number(b.userId === me) - Number(a.userId === me) || byName(a.name, b.name))

/** The person a step is for, when that is settled before any task comes: the one it names, or the only one there is. */
export function stepPerson(step: { data: { person?: string } }, people: Person[]): Person | undefined {
  const here = present(people)
  return here.find(p => p.userId === step.data.person) ?? (here.length === 1 ? here[0] : undefined)
}

type Trail = { assignee?: string; log?: Array<{ at: number; by?: string; for?: string }>; comments?: Array<{ at: number; by: string; for?: string }> }
/**
 * Whose turn it is when a task needs a person: the one its step names, the one it is already on, the last person who
 * did something with it, an owner. Anyone who left is passed over.
 */
export function personFor(task: Trail, step: { data: { person?: string } } | undefined, people: Person[]): string | undefined {
  const here = new Set(people.filter(p => !p.left).map(p => p.userId))
  const last = [...task.log ?? [], ...task.comments ?? []].map(x => ({ at: x.at, by: x.for ?? x.by ?? '' })).filter(x => here.has(x.by)).sort((a, b) => b.at - a.at)[0]?.by
  return [step?.data.person, task.assignee, last].find(x => x && here.has(x)) ?? present(people).sort((a, b) => Number(b.role === 'owner') - Number(a.role === 'owner'))[0]?.userId
}

/** Who works a task and how, for this task only: said by an agent in its answer on an earlier step, or by a person. */
export interface Pick { agent: string; level?: string; hint?: string; why?: string; by: string; at: number }
type Held = { assignee?: string; lead?: string; state?: string; pick?: Pick; returnTo?: string }
/** The agent chosen on a task: it works every step but the pinned ones. While a person holds the task it waits in `lead`. */
export const leadOf = (task: Held): string | undefined => task.assignee && !isPerson(task.assignee) ? task.assignee : task.lead
/**
 * The agent that works a step of a task: a pinned step's own one, else the one chosen on the task, else the step's.
 * Returned work on its way through the step that chose (`returnTo`) is that step's own agent's: the chosen one does not judge itself.
 */
export const workerOf = (step: { agent?: string; pinned?: boolean }, task: Held): string | undefined => step.pinned || task.returnTo ? step.agent : leadOf(task) ?? step.agent
/** The choice that holds: it stands for as long as its agent leads the task. */
export const pickOf = (task: Held): Pick | undefined => task.pick && task.pick.agent === leadOf(task) ? task.pick : undefined
/** The executor is a person's word, so no agent gives the task to another. */
export const chosenByPerson = (task: Held): boolean => !!leadOf(task) && !(pickOf(task) && !isPerson(pickOf(task)!.by))
type Doer = { name: string; skills?: string[] }
type Works = { data: { agent?: string; pinned?: boolean; skill?: string; title?: string; prompt?: string } }
/** A check of others' work: by its skill, or, as people write their own steps, by its name or by an instruction that begins with «Проверь». */
const isCheck = ({ data: d }: Works) => d.skill === 'check' || /провер|ревью|при[её]мк|review|check|accept|检查|审查|验收|评审/i.test(d.title ?? '') || /^\s*(проверь|review|check|检查|审查)/i.test(d.prompt ?? '')   // i18n: people name their steps themselves
/**
 * The agent checks others' work here: its first step of the cycle is a check (one that does the work and then checks it is
 * no judge), or it is a checker by its skill. The pin alone does not say it, a person may take it off. `steps` in their order.
 */
export const isJudge = (agent: string, steps: Works[], agents: Doer[]): boolean => {
  const first = steps.find(s => s.data.agent === agent)
  return !!first && isCheck(first) || !!agents.find(a => a.name === agent)?.skills?.includes('check')
}
/**
 * Who answers for a task where no agent has the step: the one chosen on it, else the last that worked it and is neither a
 * checker nor a pinned step's own, else the first. Nobody when no agent of `agents` has worked it.
 */
export function ledBy(task: Held, runs: Array<{ agent: string; startedAt: number; call?: boolean }>, steps: Works[], agents: Doer[]): string | undefined {
  const here = (n?: string) => agents.some(a => a.name === n)
  const worked = runs.filter(r => !r.call && here(r.agent)).sort((a, b) => b.startedAt - a.startedAt).map(r => r.agent), chosen = leadOf(task)
  if (!worked.length) return undefined
  return here(chosen) ? chosen : worked.find(a => !steps.some(s => s.data.pinned && s.data.agent === a) && !isJudge(a, steps, agents)) ?? worked.at(-1)
}
/** What changes on a task given to a person or an agent; with nobody named the agents are those of the cycle again. */
export const handTo = (task: Held, who?: string): { assignee?: string; lead?: string; pick?: undefined } => isPerson(who) ? { assignee: who, lead: leadOf(task) }
  : { assignee: !who && task.state === 'waiting' && isPerson(task.assignee) ? task.assignee : who, lead: undefined, pick: undefined }

/** Who can be addressed with «@имя»: `ref` is what is stored, `name` is what is written. */
export type Addressee = { ref: string; name: string }
const LETTER = /[\p{L}\p{N}_-]/u
/**
 * Everyone a text addresses, in order, with the place of each «@имя». The longest name wins, so «@Анна Петрова» is the
 * person and never an agent called «Анна»; a first name alone is enough while it points at one person only.
 */
export function mentions(text: string, who: Addressee[]): Array<{ ref: string; at: number; end: number }> {
  const low = text.toLowerCase(), first = new Map<string, string | null>()
  for (const w of who) { const f = w.name.trim().toLowerCase().split(/\s+/)[0]; if (f !== w.name.trim().toLowerCase()) first.set(f, first.has(f) ? null : w.ref) }
  const names = [...who.map(w => ({ ref: w.ref, low: w.name.trim().toLowerCase() })), ...[...first].filter(([f, ref]) => ref && !who.some(w => w.name.trim().toLowerCase() === f)).map(([low, ref]) => ({ ref: ref!, low }))]
    .filter(n => n.low).sort((a, b) => b.low.length - a.low.length)
  const out: Array<{ ref: string; at: number; end: number }> = []
  for (let at = low.indexOf('@'); at >= 0; at = low.indexOf('@', at + 1)) {
    if (at > 0 && LETTER.test(low[at - 1])) continue   // an email address, not a call
    const n = names.find(n => low.startsWith(n.low, at + 1) && !LETTER.test(low[at + 1 + n.low.length] ?? ''))
    if (n) out.push({ ref: n.ref, at, end: at + 1 + n.low.length })
  }
  return out
}

/**
 * What a person did, as it reads after their name: the present tense, the only Russian form that fits any person
 * («Анна переносит на шаг»). The lines written for «Вы» are turned into it.
 */
// i18n:off records of the time people were «Вы»
const DID: Array<[RegExp, string]> = [
  [/^перенесли на «/, 'переносит на «'], [/^завершили задачу/, 'завершает задачу'], [/^подтвердили/, 'подтверждает'],
  [/^вернули на доработку/, 'возвращает на доработку'], [/^назначили исполнителем /, 'назначает исполнителем '],
  [/^запустили шаг снова/, 'запускает шаг снова'], [/^изменили задачу/, 'меняет задачу'], [/^создали задачу/, 'создаёт задачу'],
]
// i18n:on
export const nowDoes = (text: string) => { const d = DID.find(([re]) => re.test(text)); return d ? text.replace(d[0], d[1]) : text }

type Said = { by?: string; to?: string; text: string; at: number; id?: string }
type TaskLike = { assignee?: string; log?: unknown; comments?: unknown; agentRun?: unknown }
/** A task with «Вы» replaced by `userId`; undefined when there was none. */
export function withoutYou<T extends object>(doc: T, userId: string): T | undefined {
  const t = doc as TaskLike
  let hit = false
  const who = (v?: string) => v === OLD_YOU ? (hit = true, userId) : v
  const line = <S extends Said>(x: S, log: boolean): S => {
    if (!x || typeof x !== 'object' || (x.by !== OLD_YOU && x.to !== OLD_YOU)) return x
    return { ...x, by: who(x.by), ...(x.to !== undefined ? { to: who(x.to) } : {}), ...(log ? { text: nowDoes(String(x.text ?? '')) } : {}) }
  }
  const out: TaskLike = { ...t }
  if (t.assignee === OLD_YOU) out.assignee = who(t.assignee)
  if (Array.isArray(t.log)) out.log = (t.log as Said[]).map(x => line(x, true))
  if (Array.isArray(t.comments)) out.comments = (t.comments as Said[]).map(x => line(x, false))
  const run = t.agentRun as { call?: { back?: { assignee?: string } } } | undefined
  if (run?.call?.back?.assignee === OLD_YOU) out.agentRun = { ...run, call: { ...run.call, back: { ...run.call.back, assignee: who(OLD_YOU) } } }
  return hit ? out as T : undefined
}
