import { byName, inAll, quoted, rec, said as shown, tr } from './lang.ts'
import { z } from 'zod'
import { wall, whenOf, whenWords } from '../src/start-at.ts'
import type { Store, Doc, Table } from './store.ts'
import { HERE, HERE_NAME } from './runtimes.ts'
import { HttpError, type Auth, type User, type Role } from './auth.ts'
import { connected } from './first-sub.ts'
import { engineOf, hasLogin, type Sub } from './accounts.ts'
import { addInput, buildFlow, insertAfter, link, moveStep, removeStep, shortId, type FlowEdge, type FlowNode } from './flow-edit.ts'
import { isKey, keyHolders, nextKey, projectKey, taskRef, tasksAt, type Named } from '../src/keys.ts'
import { isLook, loose, orderedSteps } from '../src/steps.ts'
import { acceptFor } from '../src/templates.ts'
import { TURN, TURN_NAME, partAgents, takes, type Taking } from '../src/queue.ts'
import { validSpec, type Spec } from '../src/cron.ts'
import { fallbackModels, LEVEL_NAMES, levelOf, levelsOf, modelLabel, type Level } from '../src/models.ts'
import { OLD_YOU, handTo, isPerson, pickOf, present, refName, type Pick as Choice } from '../src/people.ts'
import { skillText } from '../src/cycle.ts'
import { isFailure } from '../src/sessions.ts'
import { filesOf, skillPath } from './engines.ts'
import type { Put } from './runtime-own.ts'
import { skillsThere, theirsOf, type Machine } from '../src/theirs.ts'
import type { Line, News } from './news.ts'
import type { WatchOrder } from './pm-watch.ts'
import { missingTemplates, newProject } from '../src/new-project.ts'
import { usedRepos } from './task-repos.ts'
import { byStranger, outsideOf, type FromOutside } from './strangers.ts'
import { MAX_EACH, sizeText, type Attached, type Files, type Picture } from './files.ts'
import type { Connector } from './connectors.ts'

/**
 * The methods of the SDLC's MCP server, one list for everyone who calls them (server/sdlc-mcp.ts says who is offered
 * which): the project manager, an agent at work, and a client outside with a person's access token.
 *
 * The manager and an outside client act as a person, through the same functions the interface calls (`applyOp`, the
 * runner's start and stop, the members' list), so they can do what that person can and nothing more. An agent acts as
 * itself, never as a person: it sets up the org as the manager does (cycles, agents, skills, pools, the project), but
 * not people, their rights or secrets, tasks not past a person, only so much in one run, and nothing but tasks when a
 * stranger wrote its task (`agentMay`, `mine`, `gate`, `spend`). Things are named the way people name them: «T-4», a cycle, step, agent or account by name.
 *
 * What can lose something or lets someone in is not done by the call: `hold` keeps it, the server shows a person what
 * exactly will happen, and `confirmed` runs it when they agreed (server/pm.ts). No method confirms, so an order hidden
 * in a task's text can at most leave a question.
 */
export type Op = { table: string; op: 'put' | 'patch' | 'delete'; id: string; doc?: Doc; changes?: Record<string, unknown>; unset?: string[] }
export interface ToolDeps {
  store: Store; auth: Auth; news: News; files: Files
  applyOp: (user: User, client: string, op: Op, via?: string) => void
  /** `chain`: how many starts by agents stand behind this one; none when a person starts the task. */
  startTask: (id: string, chain?: number) => { ok: boolean; error?: string }
  /** Puts the start off until `at`; null takes that back. */
  laterTask: (id: string, at: number | null, who: { by?: string; via?: string; for?: string; tz?: string; chain?: number }) => { ok: boolean; error?: string }
  stopTask: (id: string) => { ok: boolean; error?: string }
  /** The agents as they are now, for the one at work on this task, and how it gives the task to one of them. */
  roster: (taskId: string) => string
  removeMember: (orgId: string, userId: string) => void
  /** What the server sees at a path or an address, before a project remembers it. */
  newRepo: (orgId: string, repo: string) => Promise<string>   // checked and tidied; throws why it cannot be taken
  /** Open tabs of the org and of the person behind `email` read people and invitations again. */
  peopleChanged: (orgId: string, email: string) => void
  /** Puts a skill or an MCP server on a connected computer; back when it is there, throws why not. */
  putThere: (runtimeId: string, engine: 'claude-code' | 'codex', what: Put, user: string) => Promise<void>
  /** Reaches a connector, with `keys` just typed over the saved ones, and keeps it with its methods; `reached` runs in between. Throws why it did not answer, and then nothing is changed. */
  connect: (user: User, c: Connector, keys?: Record<string, string>, reached?: () => void) => Promise<void>
  /** This server starts programs of its organizations: a connector may be a command, not only an address. */
  programs: boolean
  /** How long one ordinary `task_wait` call lasts. */
  waitMs?: number
}
/** A key a held connector needs: the person types it under the answer, straight into «Секреты». `set`: it is there already. */
export interface HeldKey { name: string; title: string; where?: string; set?: boolean }
export interface Held { tool: string; args: Record<string, any>; text: string; projectId?: string; keys?: HeldKey[] }   // projectId: whose project, when the organization's manager asks
/** Who calls, as the tasks will name them: `by` signs the line, `via` says through what (a client's name, an agent's own task). */
export type Caller =
  | { kind: 'pm'; by: string; via?: undefined }
  | { kind: 'client'; by: string; via: string }
  | { kind: 'agent'; by: string; via: string; taskId: string; call: string; behind?: string }   // call: this run; behind: the person its task belongs to
export interface Turn {
  /** the person it acts for; an agent at work acts for nobody */
  user?: User
  as: Caller
  /** the model that calls, when the server runs it */
  model?: string
  /** '' in a call of the organization's manager that is about no one project */
  orgId: string; projectId: string
  /** the organization's manager: the id of its conversation (server/pm-watch.ts `homeOf`); it works in every project */
  chat?: string
  /** where the caller reaches this server, for an address it is given */
  origin?: string
  /** something was done: the manager's chat shows it under the answer with a link to it */
  act: (text: string, link?: string) => void
  hold: (h: Held) => void
  /** the manager's own: the orders it follows (server/pm-watch.ts) */
  watches?: { save: (t: Turn, a: WatchOrder) => string; end: (t: Turn, id: string) => string }
  /** the caller hung up: nobody reads the answer any more */
  gone?: AbortSignal
}
type Task = Doc & FromOutside & { projectId: string; flowId: string; key: number; title: string; description?: string; summary?: string; checklist?: Array<{ text: string; done?: boolean }>; stepId: string; state: string; priority?: string; assignee?: string; lead?: string; pick?: Choice; parentId?: string
  fixes?: string; costUsd?: number; tokens?: number; workMin?: number; createdAt?: number; updatedAt?: number; kind?: string; hold?: boolean; startAt?: { at: number }; chain?: number; error?: string; agentRun?: unknown
  log?: Array<{ at: number; by?: string; via?: string; text: string }>; comments?: Array<{ id: string; at: number; by: string; via?: string; to?: string; text: string; files?: Attached[] }>; files?: Attached[]; repo?: string }
type Flow = Doc & Taking & { projectId: string; name: string; prompt?: string; nodes: FlowNode[]; edges: FlowEdge[]; order?: number; updatedAt?: number }
type Project = Doc & { name: string; key?: string; lastKey?: number; orgId: string }
type Agent = Doc & { name: string; role?: string; engine?: string; model?: string; thinking?: string; subscriptionId?: string; skills?: string[]; secrets?: string[]; mcp?: string[]; tools?: string[]; permissions?: string; systemPrompt?: string; maxTurns?: number; budgetUsd?: number; timeoutMin?: number; limitsOn?: boolean }
type Skill = Doc & { name: string; description?: string; body?: string }
type Pool = Doc & { name: string; members: string[]; strategy: string; slots: number }
type Run = Doc & { taskId: string; agent: string; step: string; status: string; usd?: number; weekPct?: number; startedAt: number; endedAt?: number; error?: string; summary?: string; turns?: Array<{ usd: number; input?: Block[]; output?: Block[] }> }
type Block = { kind: string; tool?: string; body?: string; ok?: boolean }

/** Written into task logs and comments: the person acts through the manager, and the thread says so. */
export const PM_NAME = rec('events.pm_tools.manager')
/** A change the manager makes; the runner reads it as a person's. */
const CLIENT = 'pm'
/** Through whom a person changed a scheme, in its «История». */
const VIA_PM = rec('events.pm_tools.project_manager'), VIA_ORG = rec('events.pm_tools.organization_manager')
const via = (t: Turn) => t.as.via ?? (t.chat ? VIA_ORG : VIA_PM)
/** One run of an agent: how much it may write and start, and how deep agents may start each other's tasks. */
const RUN_WRITES = 60, RUN_STARTS = 5, CHAIN = 2
/** What an agent writes: what the manager sets up. Not subscriptions, connectors, secrets or the org: those are a person's. */
const AGENT_WRITES = new Set<Table>(['tasks', 'flows', 'agents', 'skills', 'pools', 'projects'])
/** Claude Code and Codex drop a call at 300 s. */
const WAIT_MS = 240_000
/** History is read after the writer's name: the manager and agents did it, a person does it (src/people.ts `nowDoes`). */
const DOES: Record<string, string> = { 'создал': 'создаёт', 'поменял': 'меняет', 'завершил': 'завершает', 'перенёс': 'переносит' }   // i18n: records
const PRIORITY = ['low', 'normal', 'high', 'urgent'] as const
const PRIORITY_RU: Record<string, string> = { low: rec('events.pm_tools.low'), normal: rec('events.pm_tools.normal'), high: rec('events.pm_tools.high'), urgent: rec('events.pm_tools.urgent') }
const THINKING = Object.keys(LEVEL_NAMES) as [Level, ...Level[]]
const NATIVE = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'Task', 'NotebookEdit']

const REPO = z.string().max(500)
const FILES = z.array(z.string()).max(MAX_EACH).optional().describe('ids from file_upload')
/** A description longer than this is for agents: a person gets the summary, so one must come with it. */
const LONG = 400
const FIXES = z.string().describe('the finished task whose breakage this one repairs, T-4 or 4: the metric “Broke after release” counts by it')
const SUMMARY = z.string().max(600).describe(`for a person, shown on the card in place of the description: 2-3 plain non-technical lines in their language, markdown. Required with a description over ${LONG} characters; leave it out when the description is itself short and plain`)
const summed = (description?: string, summary?: string) => {
  if ((description?.length ?? 0) > LONG && !summary?.trim()) throw bad(tr('prompts.pm_tools.the_description_is_longer_than', { LONG }))
}
const bad = (msg: string) => new HttpError(400, msg)
const SECRET_SHAPE = /\b(sk|pk|gh[pousr]|github_pat|xox[abprs])[-_][\w-]{16,}/, SECRET_REF = /^(?:[A-Za-z]+ )?secret:([A-Z0-9_]+)$/
const low = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/^[«“"'`@]+|[»”"'`]+$/g, '')   // i18n: as people type a name
const one = (s: string, max = 90) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t }
const usd = (n: number) => +n.toFixed(4)
const runUsd = (r: Run) => typeof r.usd === 'number' ? r.usd : (r.turns ?? []).reduce((m, t) => m + t.usd, 0)
/** What an agent did in its runs, for whoever checks its report against it: every tool call and its output, the last `LOGGED` of them.
 * A long one is shown by its start and end; words are looked for in all that is kept of it, and shown where they stand. */
const LOGGED = 60, EDGE = 300
function trail(runs: Run[], text?: string) {
  const words = text?.trim() && new RegExp(text.trim().split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[её]/gi, '[её]')).join('\\s+'), 'gi')   // i18n: one letter in Russian typing
  const hits: string[] = []
  for (const b of runs.flatMap(r => (r.turns ?? []).flatMap(t => [...t.input ?? [], ...t.output ?? []]))) {
    if (b.kind !== 'call' && b.kind !== 'result') continue
    const body = (b.body ?? '').trim()
    // a call is kept as JSON: its command reads, and is searched, as it was typed
    const s = b.kind === 'call' ? `${b.tool}: ${body.replace(/\\(["\\nt])/g, (_, c: string) => c === 'n' || c === 't' ? ' ' : c).replace(/\s+/g, ' ')}` : tr('prompts.pm_tools.ok_error_body', { ok: !!(b.ok === false), body })
    const at = words ? [...s.matchAll(words)].map(m => m.index) : [0, s.length]
    if (!at.length) continue
    const parts: Array<[number, number]> = []
    for (const x of words ? at.slice(0, 5) : at) {
      const from = Math.max(0, x - EDGE), to = Math.min(s.length, x + EDGE), last = parts.at(-1)
      if (last && from <= last[1]) last[1] = to; else parts.push([from, to])
    }
    hits.push(tr('prompts.pm_tools.parts_parts_at_words_atlength', { parts: parts[0][0] ? '…' : '', parts2: parts.map(([from, to]) => s.slice(from, to)).join(' … '), at: parts.at(-1)![1] < s.length ? '…' : '', words: !!(words && at.length > 5), atLength: (words && at.length > 5) ? at.length : '' }))
  }
  return { lines: hits.length, ...(hits.length > LOGGED ? { shown: tr('prompts.pm_tools.the_last_find_the_rest', { LOGGED }) } : {}), log: hits.slice(-LOGGED) }
}
const tasksWord = (n: number) => tr('server.pm_tools.n_task_tasks', { n })

export class PmTools {
  private d: ToolDeps
  private spent = new Map<string, { writes: number; starts: number }>()   // an agent's run → what it has done
  constructor(deps: ToolDeps) { this.d = deps }

  // ── whose project ──────────────────────────────────────────────────────────────────────────────────────────────
  projects(orgId: string): Project[] { return (this.d.store.list('projects', [orgId]) as Project[]).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0) || byName(a.name, b.name)) }
  /** The project a call is about: named, else the one its task's number belongs to, else the caller's own, else the only one. */
  projectFor(orgId: string, args: Record<string, unknown>, own?: string): string {
    const all = this.projects(orgId), key = (p: Project) => low(projectKey(p))
    const pick = (hits: Project[], want: string) => {
      if (hits.length === 1) return hits[0].id
      throw bad(tr('prompts.pm_tools.there_are', { hitsLength: !!(hits.length), want: (hits.length) ? want : '', want2: !(hits.length) ? want : '', all: all.map(p => `${projectKey(p)} ${quoted(p.name)} (id ${p.id})`).join(', ') || tr('prompts.pm_tools.none') }))
    }
    if (typeof args.project === 'string' && args.project.trim()) {
      const w = low(args.project), exact = all.filter(p => low(p.id) === w), named = all.filter(p => key(p) === w || low(p.name) === w)
      return pick(exact.length ? exact : named.length ? named : all.filter(p => low(p.name).includes(w)), args.project)
    }
    const ref = [args.task, Array.isArray(args.tasks) ? args.tasks[0] : undefined, args.parent].find(x => typeof x === 'string') as string | undefined
    if (ref) {
      const at = this.d.store.get('tasks', ref.trim())
      if (at && this.d.store.orgOf('tasks', at.id) === orgId) return String(at.projectId)
      const prefix = /^#?([\p{L}\p{N}]+)-\d+$/u.exec(ref.trim())?.[1], hits = prefix ? all.filter(p => key(p) === low(prefix)) : []
      if (hits.length && !hits.some(p => p.id === own)) return pick(hits, prefix!)
    }
    if (own) return own
    if (all.length === 1) return all[0].id
    throw bad(tr('prompts.pm_tools.name_the_project_project_there', { all: all.map(p => `${projectKey(p)} ${quoted(p.name)}`).join(', ') || tr('prompts.pm_tools.none') }))
  }

  // ── reading ────────────────────────────────────────────────────────────────────────────────────────────────────
  private project(t: Turn): Project {
    const p = this.d.store.get('projects', t.projectId) as Project | undefined
    if (!p || this.d.store.orgOf('projects', p.id) !== t.orgId) throw new HttpError(404, tr('server.pm_tools.no_such_project'))
    return p
  }
  private list<T extends Doc>(t: Turn, table: Table): T[] { return this.d.store.list(table, [t.orgId]) as T[] }
  /** Of the turn's project; of all of them when the organization's manager names none. */
  private here(t: Turn, projectId: string) { return t.projectId ? projectId === t.projectId : !!t.chat }
  flows(t: Turn): Flow[] { return this.list<Flow>(t, 'flows').filter(f => this.here(t, f.projectId) && Array.isArray(f.nodes) && Array.isArray(f.edges)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) }
  tasks(t: Turn): Task[] { return this.list<Task>(t, 'tasks').filter(x => this.here(t, x.projectId) && x.kind !== 'epic') }
  key(t: Turn, x: { key: number; projectId?: string }) { return `${projectKey(this.project(t.projectId ? t : { ...t, projectId: x.projectId ?? '' }))}-${x.key}` }
  private holders(t: Turn) { return keyHolders(this.projects(t.orgId), this.list<Doc & { gone?: Named[] }>(t, 'orgs')) }
  link(t: Turn, x: { id: string; key: number; projectId: string }, projects = this.holders(t)) { return `#/task/${taskRef(x, projects)}` }
  /** An answer's links, made true: a task is linked by its key whatever id the model wrote, and a link to nothing is only words. */
  links(t: Turn, text: string): string {
    const mine = t.projectId ? [this.project(t)] : this.projects(t.orgId), keys = mine.map(p => projectKey(p).replace(/[^\p{L}\p{N}]/gu, '\\$&')).join('|') || '(?!)', tasks = this.tasks(t), flows = this.list<Flow>(t, 'flows'), projects = this.holders(t)   // a cycle of any project of the org: a new project is linked by its first one
    const at = (key: string, n: string) => { const p = mine.filter(x => projectKey(x) === key); return p.length === 1 ? tasks.find(x => x.projectId === p[0].id && x.key === Number(n)) : undefined }
    const byKey = (label: string) => { const m = new RegExp(`(?:^|[^\\p{L}\\p{N}-])(${keys})-(\\d+)(?!\\d)`, 'u').exec(label); return m ? at(m[1], m[2]) : undefined }
    return text.split(/(```[\s\S]*?```|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\))/).map((part, i) => {
      if (i % 2 === 0) return part.replace(new RegExp(`(?<![\\p{L}\\p{N}/#-])(${keys})-(\\d+)(?![\\p{L}\\p{N}-])`, 'gu'), (all, key, n) => { const x = at(key, n); return x ? `[${all}](${this.link(t, x, projects)})` : all })
      const m = /^\[([^\]]*)\]\((.*)\)$/.exec(part)
      if (!m) return part
      const to = /^#\/(task|cycle|open)\/([\p{L}\p{N}_/-]+)$/u.exec(m[2])
      if (!to) return m[2].startsWith('#') ? m[1] : part
      if (to[1] === 'open') return part
      if (to[1] === 'cycle') return flows.some(f => f.id === to[2]) ? part : m[1]
      const x = byKey(m[1]) ?? tasksAt(to[2], tasks, projects).found[0]
      return x ? `[${m[1]}](${this.link(t, x, projects)})` : m[1]
    }).join('')
  }
  private steps(f: Flow): FlowNode[] { return orderedSteps(f) }
  stepName(f: Flow | undefined, id: string) { return id === 'done' ? tr('shared.flow_edit.done') : f?.nodes.find(n => n.id === id)?.data.title ?? id }
  private runs(t: Turn): Run[] { const ids = new Set(this.tasks(t).map(x => x.id)); return this.list<Run>(t, 'runs').filter(r => ids.has(r.taskId)) }

  /** One thing by its name: the same words, else the only one that contains them. */
  private named<T>(items: T[], name: (x: T) => string, want: string, what: string): T {
    const w = low(want)
    const same = items.filter(x => low(name(x)) === w || low((x as { id?: string }).id) === w)
    const hits = same.length ? same : w ? items.filter(x => low(name(x)).includes(w)) : []
    if (hits.length === 1) return hits[0]
    const names = (hits.length ? hits : items).slice(0, 30).map(x => quoted(name(x))).join(', ')
    throw bad(hits.length ? tr('prompts.pm_tools.several_match_use_the_full', { what, want, names }) : tr('prompts.pm_tools.not_found_there_are', { what, want, what2: !!(what === tr('server.pm_tools.subscription_or_pool')), names: names || tr('prompts.pm_tools.nothing') }))
  }
  private task(t: Turn, ref: string): Task {
    if (t.chat && !t.projectId) t = { ...t, projectId: this.projectFor(t.orgId, { task: ref }) }
    // «T-4», «T4», «#4» or «4»: anything else that ends in a digit (another task's id) is not task 4
    const all = this.tasks(t), [, dashed, joined, n] = /^#?(?:([\p{L}\p{N}]+)-|(\p{L}+))?(\d+)$/u.exec(ref.trim()) ?? [], prefix = dashed ?? joined
    const hit = all.find(x => x.id === ref.trim()) ?? (n && (!prefix || isKey(this.project(t), prefix)) ? all.find(x => x.key === Number(n)) : undefined)
    if (!hit) throw new HttpError(404, tr('server.pm_tools.there_is_no_task_in', { ref }))
    return hit
  }
  private flow(t: Turn, name?: string): Flow {
    const all = this.flows(t)
    if (!all.length) throw bad(tr('prompts.pm_tools.the_project_has_no_cycles'))
    return name ? this.named(all, f => f.name, name, tr('shared.pm_tools.cycle')) : all[0]
  }
  private step(f: Flow, name: string): FlowNode { return this.named(this.steps(f), n => n.data.title, name, tr('shared.pm_tools.step')) }
  private agent(t: Turn, name: string): Agent { return this.named(this.list<Agent>(t, 'agents'), a => a.name, name, tr('shared.pm_tools.agent')) }
  private skill(t: Turn, name: string): Skill { return this.named(this.list<Skill>(t, 'skills'), s => s.name, name.replace(/^\//, ''), tr('shared.pm_tools.skill')) }
  private computers(t: Turn) { return this.list<Doc & Machine>(t, 'runtimes').filter(r => r.root) }
  /** A step's skill: the studio's, or one that stands on a connected computer. */
  private stepSkill(t: Turn, name: string): string {
    const q = low(name.replace(/^\//, '')), there = [...skillsThere(this.computers(t)).keys()]
    return this.list<Skill>(t, 'skills').some(s => low(s.name) === q) ? this.skill(t, name).name : there.find(s => low(s) === q) ?? this.skill(t, name).name
  }
  private account(t: Turn, name: string): { id: string; name: string; subs: Sub[]; pool: boolean } {
    const subs = this.list<Sub>(t, 'subscriptions'), pools = this.list<Pool>(t, 'pools')
    const hit = this.named([...subs, ...pools] as Array<Doc & { name: string }>, x => x.name, name, tr('server.pm_tools.subscription_or_pool'))
    const pool = pools.find(p => p.id === hit.id)
    return { id: hit.id, name: hit.name, pool: !!pool, subs: pool ? subs.filter(s => pool.members.includes(s.id)) : subs.filter(s => s.id === hit.id) }
  }
  private accountName(t: Turn, id?: string) { return [...this.list<Sub>(t, 'subscriptions'), ...this.list<Pool>(t, 'pools')].find(x => x.id === id)?.name as string | undefined }

  /** A person by the name everyone sees, an agent by its own. */
  private called(t: Turn, ref?: string) { return ref && refName(this.d.auth.peopleOf(t.orgId), ref) }
  private person(t: Turn, who: string): string {
    const id = this.assignee(t, who)!
    if (!isPerson(id)) throw bad(tr('prompts.pm_tools.is_an_agent_and_on', { who, people: this.people(t).map(p => p.name).join(', ') }))
    return id
  }
  private people(t: Turn) {
    const email = new Map((this.d.auth.members(t.orgId).users as Array<{ id: string; email: string }>).map(u => [u.id, u.email]))
    return present(this.d.auth.peopleOf(t.orgId), t.user?.id).map(p => ({ id: p.userId, name: p.name, email: email.get(p.userId) }))
  }

  /** The clock of the person it acts for. */
  zone(t: Turn) { return this.d.auth.zoneOf(t.user?.id ?? (t.as.kind === 'agent' ? t.as.behind : undefined)) }
  private brief(t: Turn, x: Task, flows = this.flows(t), all?: Task[], projects?: Named[]) {
    const f = flows.find(y => y.id === x.flowId)
    const parent = x.parentId ? (all ?? this.tasks(t)).find(y => y.id === x.parentId) : undefined
    return { id: this.key(t, x), link: this.link(t, x, projects), title: x.title, cycle: f?.name, step: this.stepName(f, x.stepId), state: x.stepId === 'done' ? 'done' : x.state, startsAt: x.startAt && wall(x.startAt.at, this.zone(t)), priority: x.priority, assignee: this.called(t, x.assignee), lead: isPerson(x.assignee) ? x.lead : undefined, chosen: pickOf(x), repo: t.as.kind === 'agent' ? undefined : x.repo,
      parent: parent && this.key(t, parent), costUsd: usd(x.costUsd ?? 0), idleHours: +((Date.now() - Number(x.updatedAt ?? Date.now())) / 3_600_000).toFixed(1) }
  }
  private cycleView(t: Turn, f: Flow) {
    const tasks = this.tasks(t).filter(x => x.flowId === f.id)
    return { name: f.name, link: `#/cycle/${f.id}`, steps: this.steps(f).map(n => ({ step: n.data.title, kind: n.data.kind === 'step' ? 'agent' : n.data.kind === 'human' ? 'person' : n.data.kind === 'end' ? 'end' : 'input',
      agent: n.data.agent, person: this.called(t, n.data.person as string | undefined), skill: n.data.skill, pinned: n.data.pinned || undefined, fresh: n.data.fresh || undefined, off: n.data.disabled || undefined, id: n.data.kind === 'trigger' ? n.id : undefined, input: n.data.kind === 'trigger' ? n.data.channel : undefined, schedule: n.data.channel === 'cron' ? n.data.schedule : undefined,
      tasks: tasks.filter(x => x.stepId === n.id).length || undefined })) }
  }

  /** Where the project stands, in a few lines: comes with every message, so ordinary questions need no tool. */
  summary(t: Turn): string {
    if (t.chat && !t.projectId) return this.whole(t)
    const p = this.project(t), flows = this.flows(t), all = this.tasks(t), open = all.filter(x => x.stepId !== 'done')
    const code = usedRepos(this.d.store, t.orgId, t.projectId)
    const runs = this.runs(t), n = (s: string) => open.filter(x => x.state === s).length
    const line = (s: string) => one(s, 120)
    return [
      tr('prompts.pm_tools.project_key_code_of_the', { pName: line(p.name), p: projectKey(p), codeLength: code.length ? code.slice(0, 6).map(u => `${line(u.repo)} (${u.tasks})`).join(', ') : tr('prompts.pm_tools.an_agent_will_find_it') }),
      tr('prompts.pm_tools.tasks_open_waiting_for_a', { allLength: all.length, openLength: open.length, n: n('waiting'), n2: n('running'), n3: n('queued'), n4: n('stopped'), n5: n('failed'), allLength2: all.length - open.length, reduce: all.reduce((m, x) => m + (x.costUsd ?? 0), 0).toFixed(2), runsLength: runs.length }),
      ...flows.map(f => tr('prompts.pm_tools.cycle', { fName: line(f.name), steps: this.steps(f).map(s => tr('prompts.pm_tools.datatitle_agent_agent_kind_person', { dataTitle: line(s.data.title), agent: !!(s.data.agent), agent2: (s.data.agent) ? s.data.agent : '', kind: !!(!(s.data.agent)) && !!(s.data.kind === 'human'), person: !(s.data.agent) && (s.data.kind === 'human') ? s.data.person ? line(this.called(t, s.data.person as string)!) : tr('prompts.pm_tools.person') : '', disabled: !!(s.data.disabled) })).join(' → ') })),
      open.length ? tr('prompts.pm_tools.open_tasks', { openLength: !!(open.length > 20) }) : tr('prompts.pm_tools.no_open_tasks'),
      ...open.sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)).slice(0, 20).map(x => tr('prompts.pm_tools.key_xtitle_stepname_state_assignee', { key: this.key(t, x), xTitle: line(x.title), stepName: line(this.stepName(flows.find(f => f.id === x.flowId), x.stepId)), state: x.state, assignee: !!(x.assignee), called: (x.assignee) ? line(this.called(t, x.assignee)!) : '', priority: x.priority && x.priority !== 'normal' ? `, ${x.priority}` : '' })),
    ].join('\n')
  }

  /** The same for the organization's manager: a line for a project, and the tasks that changed last in all of them. */
  private whole(t: Turn): string {
    const projects = this.projects(t.orgId), all = this.tasks(t), flows = this.flows(t), open = all.filter(x => x.stepId !== 'done'), line = (s: string) => one(s, 120), holders = this.holders(t)
    return [
      tr('prompts.pm_tools.organization', { String: line(String(this.d.store.get('orgs', t.orgId)?.name ?? '')), projectsLength: projects.length }),
      ...projects.map(p => {
        const own = all.filter(x => x.projectId === p.id), left = own.filter(x => x.stepId !== 'done'), n = (s: string) => left.filter(x => x.state === s).length
        return tr('prompts.pm_tools.cycles_open_of_waiting_for', { p: projectKey(p), pName: line(p.name), flows: flows.filter(f => f.projectId === p.id).map(f => `[${line(f.name)}](#/cycle/${f.id})`).join(', ') || tr('shared.cycle_draft.none'), leftLength: left.length, ownLength: own.length, n: n('waiting'), n2: n('running'), n3: n('queued'), n4: n('stopped'), n5: n('failed'), reduce: own.reduce((m, x) => m + (x.costUsd ?? 0), 0).toFixed(2) })
      }),
      open.length ? tr('prompts.pm_tools.open_tasks_2', { openLength: !!(open.length > 30) }) : tr('prompts.pm_tools.no_open_tasks'),
      ...open.sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)).slice(0, 30).map(x => `- [${this.key(t, x)}](${this.link(t, x, holders)}) ${quoted(line(x.title))} — ${line(this.stepName(flows.find(f => f.id === x.flowId), x.stepId))}, ${x.state}`),
    ].join('\n')
  }

  // ── writing helpers ────────────────────────────────────────────────────────────────────────────────────────────
  private patch(t: Turn, table: Table, id: string, changes: Record<string, unknown>) {
    if (!t.user) { this.agentMay(t, table, changes); this.d.store.patch(table, id, changes, 'agent'); return }
    const unset = Object.keys(changes).filter(k => changes[k] === undefined)
    this.d.applyOp(t.user, CLIENT, { table, op: 'patch', id, changes: Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)), unset }, via(t))
  }
  private put(t: Turn, table: Table, doc: Doc) {
    if (!t.user) { this.agentMay(t, table); this.d.store.put(table, doc, t.orgId, 'agent'); return }
    this.d.applyOp(t.user, CLIENT, { table, op: 'put', id: doc.id, doc }, via(t))
  }
  private drop(t: Turn, table: Table, id: string) { if (!t.user) throw new HttpError(403, tr('prompts.pm_tools.an_agent_deletes_nothing')); this.d.applyOp(t.user, CLIENT, { table, op: 'delete', id }) }
  /** A cycle's name says nothing of its project when the question stands in the organization's chat. */
  private ofProject(t: Turn) { return t.chat ? tr('server.pm_tools.project', { projectName: one(this.project(t).name) }) : '' }
  /** What only a person does: money and the steps where a person decides. */
  private notAgent(t: Turn, msg: string) { if (t.as.kind === 'agent') throw new HttpError(403, msg) }
  private owner(t: Turn, msg: string) { if (!t.user || this.d.auth.roleIn(t.orgId, t.user.id) !== 'owner') throw new HttpError(403, msg) }

  // ── what an agent at work may not (nothing here limits a person's caller) ───────────────────────────────────────
  /** Whatever list of methods an agent was given, its writes end here: what the manager sets up, and only so many in one run. */
  private agentMay(t: Turn, table: Table, changes: Record<string, unknown> = {}) {
    const prompt = table === 'projects' && Object.keys(changes).join() === 'prompt' // the project's prompt is an agent's to write too
    if (!AGENT_WRITES.has(table)) throw new HttpError(403, tr('prompts.pm_tools.people_permissions_and_secrets_are'))
    if (table !== 'tasks' && !prompt && this.strange(t)) throw new HttpError(403, tr('prompts.pm_tools.the_task_was_written_by'))
    this.spend(t, 'writes')
  }
  private spend(t: Turn, what: 'writes' | 'starts') {
    if (t.as.kind !== 'agent') return
    const n = this.spent.get(t.as.call) ?? { writes: 0, starts: 0 }
    if (n[what] >= (what === 'writes' ? RUN_WRITES : RUN_STARTS)) throw new HttpError(429, what === 'writes' ? tr('prompts.pm_tools.an_agent_makes_up_to', { RUNWRITES: RUN_WRITES }) : tr('prompts.pm_tools.an_agent_starts_up_to', { RUNSTARTS: RUN_STARTS }))
    n[what]++
    this.spent.delete(t.as.call); this.spent.set(t.as.call, n)
    if (this.spent.size > 500) this.spent.delete(this.spent.keys().next().value!)
  }
  /** Parts an agent gave away lay in the input with nobody to do them, and it did the same work itself. */
  private noSubtasks(t: Turn, parent: unknown) {
    if (t.as.kind === 'agent' && parent !== undefined) throw new HttpError(403, tr('prompts.pm_tools.only_a_person_creates_and'))
  }
  /** A machine of the organization by its name, or this server. */
  private machine(t: Turn, ref: string): { id: string; name: string } {
    const all = this.list<Doc & { name: string; root?: string }>(t, 'runtimes').filter(r => r.root), q = low(ref.trim())
    if (q === 'server' || inAll('shared.runner.this_computer').map(low).includes(q)) return { id: HERE, name: HERE_NAME() }
    const byId = all.find(y => y.id === ref.trim()), named = all.filter(y => low(y.name) === q)
    const r = byId ?? (named.length === 1 ? named[0] : undefined)
    if (named.length > 1 && !byId) throw bad(tr('prompts.pm_tools.several_computers_match_give_an', { ref: one(ref, 60), named: named.map(y => y.id).join(', ') }))
    if (!r) throw bad(tr('prompts.pm_tools.no_computer_there_are', { ref: one(ref, 60), x: ['server', ...all.map(y => `${y.name} (${y.id})`)].join(', ') }))
    return { id: r.id, name: r.name }
  }
  /** What `runtime_install` sends: the org's skill whole, or word to take it from the other engine there. */
  private newSkill(t: Turn, id: string, engine: string, name: string): Put {
    const q = low(name.replace(/^\//, '')), own = this.list<Skill>(t, 'skills').find(s => low(s.name) === q)
    if (own) return { kind: 'skill', name: own.name, files: filesOf(own as unknown as Parameters<typeof filesOf>[0]) }
    const from = theirsOf(this.computers(t)).find(x => x.id === id && x.engine !== engine && x.skills.some(s => low(s) === q))
    if (from) return { kind: 'skill', name: from.skills.find(s => low(s) === q)!, from: from.engine }
    throw bad(tr('prompts.pm_tools.skill_is_neither_in_the', { name: one(name, 60) }))
  }
  /** A key would stay in the talk and pass through this server, so it is not taken. */
  private newServer({ name, command, args = [], url }: { name: string; command?: string; args?: string[]; url?: string }, keyless = tr('prompts.pm_tools.do_not_pass_a_key')): Put {
    if (!command === !url) throw bad(tr('prompts.pm_tools.an_mcp_has_either_a'))
    if (low(name) === 'sdlc') throw bad(tr('prompts.pm_tools.the_name_sdlc_is_taken'))
    const u = url ? new URL(url) : undefined, KEY = /key|token|secret|passw|authorization|bearer/i
    if (u && !/^https?:$/.test(u.protocol)) throw bad(tr('prompts.pm_tools.an_mcp_address_starts_with'))
    const keyed = u ? !!(u.username || u.password) || [...u.searchParams.keys()].some(k => KEY.test(k))
      : [command!, ...args].some(x => /^--?/.test(x) && KEY.test(x) || /(key|token|secret|passw\w*|authorization)["']?\s*[=:]/i.test(x) || SECRET_SHAPE.test(x))
    if (keyed) throw bad(keyless)
    return url ? { kind: 'mcp', name, url } : { kind: 'mcp', name, command, args }
  }
  /** A connector as the organization keeps it. A key is only named here (`secret:NAME`), its value never passes through the model. */
  private newConnector(t: Turn, a: { name: string; command?: string; args?: string[]; url?: string; env?: Record<string, string>; headers?: Record<string, string> }): Connector {
    const { name, ...how } = a, KEY = /key|token|secret|passw|authorization|cookie/i, old = this.list<Doc & Connector>(t, 'connectors').find(c => low(c.name) === low(name))
    if (old?.builtin) throw bad(tr('prompts.pm_tools.this_is_the_studios_own'))
    this.newServer({ name, ...how }, tr('prompts.pm_tools.do_not_pass_a_key_2'))
    if (how.command && !this.d.programs) throw bad(tr('prompts.pm_tools.programs_are_not_run_on'))
    if (how.url ? how.env : how.headers) throw bad(tr('prompts.pm_tools.a_command_has_env_an'))
    const given = how.url ? how.headers : how.env
    for (const [k, v] of Object.entries(given ?? {})) if (!SECRET_REF.test(v) && (KEY.test(k) || /secret:/.test(v) || SECRET_SHAPE.test(v))) throw bad(tr('prompts.pm_tools.instead_of_the_value_write', { k: one(k, 40) }))
    return { id: old?.id ?? shortId(), orgId: t.orgId, name: old?.name ?? name, createdAt: old?.createdAt ?? Date.now(), ...(old?.icon ? { icon: old.icon } : {}), ...(old?.order !== undefined ? { order: old.order } : {}),
      ...(how.url ? { transport: 'http', url: how.url, ...(given ? { headers: given } : {}) } : { transport: 'stdio', command: how.command, args: how.args ?? [], ...(given ? { env: given } : {}) }) }
  }
  /** The keys of a question with what «Секреты» have of them now. */
  keysNow(t: Turn, keys: HeldKey[]): HeldKey[] {
    const have = this.list<Doc & { name: string; set?: boolean }>(t, 'secrets')
    return keys.map(({ set: _, ...k }) => ({ ...k, ...(have.some(s => s.name === k.name && s.set) ? { set: true } : {}) }))
  }
  /** Keys a person typed under a question go where every key is; nobody reads them back. */
  private saveKeys(t: Turn, keys: HeldKey[], values: Record<string, string>) {
    const have = this.list<Doc & { name: string }>(t, 'secrets')
    for (const k of keys) if (values[k.name]) {
      const old = have.find(s => s.name === k.name)
      if (old) this.patch(t, 'secrets', old.id, { value: values[k.name] })
      else this.put(t, 'secrets', { id: shortId(), orgId: t.orgId, name: k.name, value: values[k.name], scope: 'org', note: k.title, createdAt: Date.now() })
    }
  }
  private async connected(t: Turn, c: Connector, keys: HeldKey[] = [], typed: Record<string, string> = {}) {
    const values = Object.fromEntries(keys.flatMap(k => typed[k.name] ? [[k.name, typed[k.name]]] : []))
    // a saved key may serve other connectors: a typed one takes its place only after this connector answered with it
    try { await this.d.connect(t.user!, c, values, () => this.saveKeys(t, keys, values)) } catch (e) { if (e instanceof HttpError && e.status !== 400) throw e; throw bad(tr('server.pm_tools.connector_did_not_connect', { cName: c.name, test: !!(/secret:/.test(JSON.stringify(c))), String: one(String((e as Error)?.message ?? e), 300) })) }
    t.act(tr('server.pm_tools.connected', { cName: c.name }), '#/open/mcp')
  }
  /** The task of the run that calls, when a stranger may have written its text. */
  private strange(t: Turn): Task | undefined {
    const own = t.as.kind === 'agent' ? this.d.store.get('tasks', t.as.taskId) as Task | undefined : undefined
    return own && byStranger(this.d.store, own) ? own : undefined
  }
  /** The card of a stranger's text this run works on, for a task it makes: that one is limited as its own is. */
  private outside(t: Turn): string | undefined {
    const own = this.strange(t)
    return own && outsideOf(own)
  }
  /** Such a run writes into its own task and into those that are limited too: in another one an agent with a terminal may read it. */
  private near(t: Turn, x: Task) {
    const own = this.strange(t)
    if (own && own.id !== x.id && !byStranger(this.d.store, x)) throw new HttpError(403, tr('prompts.pm_tools.outsiders_could_have_written_your'))
  }
  /** An agent's own task goes on by the last line of its reply, and a task that waits for a person is that person's to move. */
  private mine(t: Turn, x: Task) {
    if (t.as.kind !== 'agent') return
    this.near(t, x)
    if (x.id === t.as.taskId) throw new HttpError(403, tr('prompts.pm_tools.this_is_your_task_where'))
    const n = this.flows(t).find(f => f.id === x.flowId)?.nodes.find(y => y.id === x.stepId)
    if (x.state === 'waiting' || n?.data.kind === 'human' && !n.data.disabled) throw new HttpError(403, tr('prompts.pm_tools.is_waiting_for_a_person', { key: this.key(t, x) }))
  }
  /** An agent carries a task up to a person's step, never past it. */
  private gate(t: Turn, f: Flow | undefined, from: string | undefined, to: string) {
    if (t.as.kind !== 'agent' || !f) return
    const steps = this.steps(f), at = steps.findIndex(n => n.id === from), goal = to === 'done' ? steps.length : steps.findIndex(n => n.id === to)
    const person = steps.slice(at + 1, Math.max(at + 1, goal)).find(n => n.data.kind === 'human' && !n.data.disabled && !isLook(f, n.id) && !loose(f, n.id))
    if (person) throw new HttpError(403, tr('prompts.pm_tools.a_person_decides_between_these', { dataTitle: person.data.title }))
  }
  /** How many starts by agents stand behind a start made in this turn; counts it, and refuses one too deep. */
  private chain(t: Turn): number | undefined {
    if (t.as.kind !== 'agent') return undefined
    const n = ((this.d.store.get('tasks', t.as.taskId) as Task | undefined)?.chain ?? 0) + 1
    if (n > CHAIN) throw new HttpError(403, tr('prompts.pm_tools.agents_have_already_started_each'))
    this.spend(t, 'starts')
    return n
  }

  /** Files given by id, as `file_upload` returned them, for one task; said in words when one cannot be taken. */
  private attached(t: Turn, ids: string[] | undefined, taskId: string): { files?: Attached[] } {
    if (!ids?.length) return {}
    const files = this.d.files.fit(ids, t.orgId, taskId), lost = ids.filter(id => !files.some(f => f.id === id))
    if (lost.length) throw bad(tr('server.pm_tools.there_is_no_file_or', { lost: lost.join(', ') }))
    return { files }
  }
  /** The code named for a task, checked; null: to be looked for again. An agent names it for a task it makes, unless its own text
   *  is a stranger's; its own task's code it names by its reply's last line. */
  private async repo(t: Turn, raw: string | null | undefined, made = false): Promise<string | null | undefined> {
    if (raw !== undefined && t.as.kind === 'agent' && (!made || this.strange(t))) throw new HttpError(403, tr('prompts.pm_tools.a_tasks_code_is_named'))
    return raw ? this.d.newRepo(t.orgId, raw) : raw === '' ? null : raw
  }
  private listed(files?: Attached[]) { return files?.map(f => ({ id: f.id, name: f.name, size: sizeText(f.size) })) }

  /** The caller's name on a line; `for` is the person it was done for, so the task knows whose it is. */
  private sign(t: Turn) { return { by: t.as.by, ...(t.as.via ? { via: t.as.via } : {}), ...(t.as.kind === 'pm' && t.user ? { for: t.user.id } : {}) } }
  private log(t: Turn, x: Task | undefined, text: string) {
    return [...(x?.log ?? []), { at: Date.now(), ...this.sign(t), ...(!x && t.as.kind === 'agent' && t.as.behind ? { for: t.as.behind } : {}), text: t.as.kind === 'client' ? text.replace(/^[а-яё]+/, w => DOES[w] ?? w) : text }]   // i18n: records
  }
  private hold(t: Turn, h: Held) {
    if (t.as.kind === 'agent') this.spend(t, 'writes')
    t.hold(h)
    if (h.keys) return tr('prompts.pm_tools.not_connected_yet_the_person', { kind: !!(t.as.kind === 'pm') })
    return t.as.kind === 'pm'
      ? tr('prompts.pm_tools.not_done_yet_the_person', { hText: h.text })
      : tr('prompts.pm_tools.not_done_yet_waits_for', { hText: h.text })
  }
  /** A person of the org by name or email, or an agent by name; «я» is the one chatting. */
  private assignee(t: Turn, who: string | null | undefined): string | undefined {
    if (!who) return undefined
    const people = this.people(t), email = people.find(p => p.email === who.trim().toLowerCase())
    if (email) return email.id
    const mine = t.user && ['я', 'мне', 'меня', 'me', '我', low(OLD_YOU), tr('prompts.pm_tools.person'), 'person'].includes(low(who))   // i18n: how one names oneself
    return mine ? t.user!.id : this.named([...people, ...this.list<Agent>(t, 'agents').map(a => ({ id: a.name, name: a.name }))], x => x.name, who, tr('shared.pm_tools.assignee')).id
  }
  /** On a person's step a person decides: an agent is not offered there, here or in the interface. */
  private fits(assignee: string | undefined, step: FlowNode | undefined) {
    if (assignee && !isPerson(assignee) && step?.data.kind === 'human') throw bad(tr('prompts.pm_tools.a_person_decides_on_the', { dataTitle: step.data.title }))
  }
  private moveChanges(t: Turn, x: Task, f: Flow, stepId: string, text: string) {
    const n = f.nodes.find(y => y.id === stepId)
    const state = n?.data.kind === 'human' ? 'waiting' : 'queued'
    return { stepId, state, updatedAt: Date.now(), log: this.log(t, x, text) }
  }
  private stepData(t: Turn, s: { title?: string; who?: 'agent' | 'person'; person?: string; agent?: string | null; skill?: string | null; instruction?: string | null; fresh?: boolean; pinned?: boolean }) {
    const person = s.who === 'person'
    if (!person && !s.agent) throw bad(tr('prompts.pm_tools.the_step_names_no_agent', { sTitle: s.title, list: this.list<Agent>(t, 'agents').map(a => a.name).join(', ') || tr('prompts.pm_tools.none_create_one_with_agent') }))
    return { kind: person ? 'human' : 'step', title: one(s.title ?? '', 80), ...(person ? s.person ? { person: this.person(t, s.person) } : {} : { agent: this.agent(t, s.agent!).name }),
      ...(s.skill && !person ? { skill: this.stepSkill(t, s.skill) } : {}), ...(s.instruction ? { prompt: s.instruction } : {}), ...(s.fresh && !person ? { fresh: true } : {}), ...(s.pinned && !person ? { pinned: true } : {}) }
  }
  private model(subs: Sub[], want: string): string {
    const models = [...new Set(subs.flatMap(s => Array.isArray(s.models) && s.models.length ? s.models as string[] : fallbackModels(s.provider)))]
    return this.named(models.map(m => ({ id: m })), m => m.id, want.replace(/\s+/g, '-').replace(/\./g, '-'), tr('shared.pm_tools.model')).id
  }

  // ── the tools ──────────────────────────────────────────────────────────────────────────────────────────────────
  readonly tools = {
    projects_list: tool('The organization\'s projects: key, name, cycles, how many tasks are open and how many wait for a person.', {}, t => data(this.projects(t.orgId).map(p => {
      const at = { ...t, projectId: p.id }, open = this.tasks(at).filter(x => x.stepId !== 'done')
      return { key: projectKey(p), name: p.name, id: p.id, cycles: this.flows(at).map(f => f.name), open: open.length, waiting: open.filter(x => x.state === 'waiting').length }
    }))),
    tasks_list: tool('List this project\'s tasks, newest change first. Filters combine.', {
      cycle: z.string().optional(), step: z.string().optional(), state: z.enum(['queued', 'running', 'waiting', 'stopped', 'failed', 'done', 'open']).optional().describe('default open'), text: z.string().optional().describe('words in the title or description'), limit: z.number().int().min(1).optional().describe('default 30, at most 100 are given'),
    }, (t, a) => {
      const flows = this.flows(t), all = this.tasks(t), f = a.cycle ? this.flow(t, a.cycle) : undefined
      const step = a.step ? low(a.step) : undefined, state = a.state ?? 'open'
      const hits = all.filter(x => (!f || x.flowId === f.id) && (state === 'done' ? x.stepId === 'done' : x.stepId !== 'done' && (state === 'open' || x.state === state))
        && (!step || low(this.stepName(flows.find(y => y.id === x.flowId), x.stepId)).includes(step)) && (!a.text || low(`${x.title} ${x.description ?? ''}`).includes(low(a.text))))
        .sort((x, y) => Number(y.updatedAt) - Number(x.updatedAt))
      const projects = this.holders(t)
      return data({ found: hits.length, tasks: hits.slice(0, Math.min(a.limit ?? 30, 100)).map(x => this.brief(t, x, flows, all, projects)) })
    }),
    task_get: tool('One task in full: description, thread, subtasks, agent runs, history. With log: what the agents of one step really did, instead of the task.', {
      task: z.string().describe('T-4 or 4'), log: z.string().optional().describe('a step by name: its tool calls and outputs, long ones by their start and end'), text: z.string().optional().describe('with log: only where these words stand, looked for in the whole of every call and output'),
    }, (t, a) => {
      const x = this.task(t, a.task), all = this.tasks(t), flows = this.flows(t)
      if (a.log) {
        const runs = this.runs(t).filter(r => r.taskId === x.id && low(r.step) === low(a.log!)).sort((p, q) => p.startedAt - q.startedAt)
        if (!runs.length) throw bad(tr('prompts.pm_tools.no_agents_worked_on_the', { log: one(a.log, 40), x: [...new Set(this.runs(t).filter(r => r.taskId === x.id).map(r => r.step))].join(', ') || tr('shared.cycle_draft.none') }))
        return data({ step: runs[0].step, runs: runs.length, ...trail(runs, a.text) })
      }
      return data({ ...this.brief(t, x, flows, all), fixes: x.fixes && all.filter(y => y.id === x.fixes).map(y => this.key(t, y))[0], error: x.error, summary: x.summary, description: x.description, checklist: x.checklist, files: this.listed(x.files), subtasks: all.filter(y => y.parentId === x.id).map(y => this.brief(t, y, flows, all)),
        thread: (x.comments ?? []).slice(-20).map(c => ({ by: this.called(t, c.by), via: c.via, to: this.called(t, c.to), at: when(c.at), text: c.text.slice(0, 8000), files: this.listed(c.files) })), history: (x.log ?? []).slice(-12).map(l => [when(l.at), l.by && l.text.startsWith(`${l.by} `) ? undefined : this.called(t, l.by), l.via && `(${l.via})`, one(l.text, 200)].filter(Boolean).join(' ')),
        runs: this.runs(t).filter(r => r.taskId === x.id).sort((p, q) => q.startedAt - p.startedAt).slice(0, 8).map(r => ({ agent: r.agent, step: r.step, status: r.status, usd: usd(runUsd(r)), at: when(r.startedAt), error: r.error?.slice(0, 300), summary: r.summary?.slice(0, 600) })) })
    }),
    task_create: tool('Create a task. Without step it goes to the cycle\'s input; start=true puts the step\'s agent to work at once.', {
      title: z.string().min(1).max(300), description: z.string().max(20000).optional().describe('markdown: why, what to do, done when'), summary: SUMMARY.optional(), cycle: z.string().optional().describe('default: the project\'s first cycle'), step: z.string().optional(),
      priority: z.enum(PRIORITY).optional(), parent: z.string().optional().describe('makes it a subtask; refused to an agent: parts of its task go in the checklist of task_update'), assignee: z.string().optional().describe('an agent or a person of the organization by name, "me" for the one you talk to; default the agents of the cycle\'s steps. An agent works every step, in one session, except the pinned ones'), files: FILES, start: z.boolean().optional(), fixes: FIXES.optional(),
      repo: REPO.optional().describe('the code it is about: a folder on the server or a git URL. Leave it out unless the person named it: a subtask takes its parent\'s, else the agent finds it'),
    }, async (t, a) => {
      this.noSubtasks(t, a.parent)
      summed(a.description, a.summary)
      const repo = await this.repo(t, a.repo, true)
      const parent = a.parent ? this.task(t, a.parent) : undefined, fixes = a.fixes ? this.task(t, a.fixes).id : undefined
      const f = a.cycle || !parent ? this.flow(t, a.cycle) : this.flows(t).find(y => y.id === parent.flowId) ?? this.flow(t)
      const step = a.step ? this.step(f, a.step) : this.steps(f)[0]
      if (!step) throw bad(tr('prompts.pm_tools.the_cycle_has_no_steps', { fName: f.name }))
      this.gate(t, f, undefined, step.id)
      // an agent's task waits for a person unless the agent was told to start it, and then the start is counted
      const assignee = this.assignee(t, a.assignee)
      this.fits(assignee, step)
      // and so does one given to a person on an agent's step, as in the new-task form
      const waits = t.as.kind === 'agent' && step.data.kind !== 'human' || isPerson(assignee) && step.data.kind === 'step'
      const now = Date.now(), id = shortId(), outside = this.outside(t), files = this.attached(t, a.files, id), stepId = step.data.kind === 'end' ? 'done' : step.id
      const key = this.d.store.tx(() => {
        const key = nextKey(this.project(t), this.list<Task>(t, 'tasks'))
        this.put(t, 'tasks', { id, projectId: t.projectId, flowId: f.id, key, title: one(a.title, 300), ...(a.description ? { description: a.description } : {}), ...(a.summary?.trim() ? { summary: a.summary.trim() } : {}), ...files, stepId, ...(waits ? { hold: true } : {}), state: step.data.kind === 'human' ? 'waiting' : 'queued',
          priority: a.priority ?? 'normal', ...(parent ? { parentId: parent.id } : {}), ...(fixes ? { fixes } : {}), ...(repo ? { repo } : {}), ...(assignee ? { assignee } : {}), ...(outside !== undefined ? { outside } : {}), costUsd: 0, createdAt: now, updatedAt: now, log: this.log(t, undefined, rec('events.pm_tools.created_the_task')) })
        return key
      })
      const tid = this.key(t, { key }), link = this.link(t, { id, key, projectId: t.projectId })
      t.act(tr('server.pm_tools.created', { tid, aTitle: one(a.title) }), link)
      return tr('prompts.pm_tools.created_cycle_step_link', { tid, fName: f.name, dataTitle: step.data.title, link, start: !!(a.start), x: (a.start) ? await this.start(t, id).catch((e: Error) => { if (e instanceof HttpError) return tr('prompts.pm_tools.not_started', { eMessage: e.message }); throw e }) : '', waits: !!(!(a.start)) && !!(waits) })
    }),
    task_update: tool('Change a task\'s title, description, summary, priority, assignee, parent, code or checklist. Pass only what changes.', {
      task: z.string(), title: z.string().min(1).max(300).optional(), description: z.string().max(20000).optional(), summary: SUMMARY.describe('the short text for a person; "" removes it').optional(), priority: z.enum(PRIORITY).optional(), assignee: z.string().nullable().optional().describe('an agent or a person by name, "me", or null for the agents of the cycle\'s steps. An agent works every step from here on, in one session, except the pinned ones; if another one is at work on this step, it is stopped and this one starts. So when you hand over your own task, first leave what the next one needs in task_comment'),
      checklist: z.array(z.object({ text: z.string().min(1).max(200), done: z.boolean().optional() })).max(30).optional().describe('the parts of a large task in order, the whole list each time: send it again with done: true as each is finished'),
      parent: z.string().nullable().optional().describe('a person\'s to change: an agent keeps parts in checklist'), close_with_subtasks: z.boolean().optional(), fixes: FIXES.nullable().optional(), files: FILES.describe('ids; replaces the description\'s files'),
      repo: REPO.nullable().optional().describe('the code the task is about, when the person says the present one is wrong: a folder on the server or a git URL (for a bare name the answer lists folders that carry it); null when they do not say which: the agent looks again. Only this task changes, from its next run'),
      runtime: z.string().max(200).optional().describe('the machine the task works on: its name, or "server". An agent moves only its own task there, when it needs what only that machine has (the person\'s files, programs, settings): its run stops and starts anew there with the code and the discussion, so first leave what it found in task_comment'),
    }, async (t, a) => {
      this.noSubtasks(t, a.parent)
      const repo = await this.repo(t, a.repo)
      const x = this.task(t, a.task), c: Record<string, unknown> = {}, said: string[] = []
      this.near(t, x)
      if (a.description !== undefined || a.summary !== undefined) summed(a.description ?? x.description, a.summary ?? x.summary)
      if (a.title !== undefined) { c.title = one(a.title, 300); said.push(rec('events.pm_tools.title', { aTitle: one(a.title) })) }
      if (a.description !== undefined) { c.description = a.description; said.push(rec('events.pm_tools.description')) }
      if (a.summary !== undefined) { c.summary = a.summary.trim() || undefined; said.push(rec('events.pm_tools.summary')) }
      if (a.checklist) { c.checklist = a.checklist.map(i => ({ text: one(i.text, 200), ...(i.done ? { done: true } : {}) })); said.push(rec('events.pm_tools.checklist')) }
      if (a.files) { c.files = this.attached(t, a.files, x.id).files; said.push(rec('events.pm_tools.files')) }
      if (a.priority) { c.priority = a.priority; said.push(rec('events.pm_tools.priority', { PRIORITYRU: PRIORITY_RU[a.priority] })) }
      if (a.assignee !== undefined) {
        const who = this.assignee(t, a.assignee), step = this.flows(t).find(f => f.id === x.flowId)?.nodes.find(n => n.id === x.stepId)
        this.fits(who, step)
        // another assignee stops the one at work and starts the new one: an agent does that to its own task only
        const own = t.as.kind === 'agent' && x.id === t.as.taskId
        if (!own) this.mine(t, x)
        if (t.as.kind === 'agent' && !own && x.agentRun) throw new HttpError(403, tr('prompts.pm_tools.an_agent_is_working_on', { key: this.key(t, x) }))
        // handed over at work it is a start, so two agents do not pass it back and forth; while one answers in the thread it is only saved
        if (own && !isPerson(who) && who !== x.assignee && !(x.agentRun as { call?: unknown } | undefined)?.call) c.chain = this.chain(t)
        Object.assign(c, handTo(x, who)); said.push(who ? rec('events.pm_tools.assignee', { called: this.called(t, who), who: !!(isPerson(who)) }) : rec('events.pm_tools.assignees_as_in_the_cycle'))
      }
      if (a.parent !== undefined) {
        const p = a.parent ? this.task(t, a.parent) : undefined, all = this.tasks(t)
        for (let u: Task | undefined = p; u; u = all.find(y => y.id === u!.parentId)) if (u.id === x.id) throw bad(tr('prompts.pm_tools.a_task_cannot_be_its'))
        c.parentId = p?.id; said.push(p ? rec('events.pm_tools.parent', { key: this.key(t, p) }) : rec('events.pm_tools.no_parent'))
      }
      if (a.fixes !== undefined) {
        const broke = a.fixes ? this.task(t, a.fixes) : undefined
        if (broke?.id === x.id) throw bad(tr('prompts.pm_tools.a_task_cannot_repair_itself'))
        c.fixes = broke?.id; said.push(broke ? rec('events.pm_tools.repairs', { key: this.key(t, broke) }) : rec('events.pm_tools.repairs_nothing'))
      }
      if (a.runtime !== undefined) {
        if (t.as.kind === 'agent' && x.id !== t.as.taskId) throw new HttpError(403, tr('prompts.pm_tools.an_agent_moves_only_its'))
        if (t.as.kind === 'agent' && this.strange(t)) throw new HttpError(403, tr('prompts.pm_tools.outsiders_could_have_written_the'))
        const r = this.machine(t, a.runtime)
        c.runtime = r.id; said.push(rec('events.pm_tools.runs_on', { rName: r.name }))
      }
      if (repo !== undefined) { c.repo = repo ?? undefined; said.push(repo ? rec('events.pm_tools.code', { repo }) : rec('events.pm_tools.the_agent_will_find_the')) }
      if (a.close_with_subtasks !== undefined && t.as.kind === 'agent') throw new HttpError(403, tr('prompts.pm_tools.a_person_decides_to_close'))
      if (a.close_with_subtasks !== undefined) { c.autoClose = a.close_with_subtasks; said.push(a.close_with_subtasks ? rec('events.pm_tools.closes_together_with_its_subtasks') : rec('events.pm_tools.does_not_close_by_itself')) }
      if (!said.length) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
      this.patch(t, 'tasks', x.id, { ...c, updatedAt: Date.now(), ...(said.join() === rec('events.pm_tools.checklist') ? {} : { log: this.log(t, x, rec('events.pm_tools.changed', { said: said.join(', ') })) }) })   // a ticked item is no line of history
      t.act(`${this.key(t, x)}: ${said.map(s => shown(s)).join(', ')}`, this.link(t, x))
      return tr('prompts.pm_tools.done')
    }),
    task_move: tool('Move a task to another step (its agent starts at once), or close it with step "done".', { task: z.string(), step: z.string().describe('step name, or "done" to close'), cycle: z.string().optional().describe('only to move it to another cycle') }, (t, a) => {
      const x = this.task(t, a.task), f = a.cycle ? this.flow(t, a.cycle) : this.flows(t).find(y => y.id === x.flowId) ?? this.flow(t)
      const named = low(a.step) === 'done' ? undefined : this.step(f, a.step), step = named?.data.kind === 'end' ? undefined : named, stepId = step?.id ?? 'done'
      if (x.stepId === stepId && x.flowId === f.id) return tr('prompts.pm_tools.is_already_on', { key: this.key(t, x), stepName: this.stepName(f, stepId) })
      const text = stepId === 'done' ? rec('events.pm_tools.finished_the_task') : rec('events.pm_tools.moved_it_to', { dataTitle: step!.data.title })
      this.mine(t, x)
      if (x.flowId === f.id) this.gate(t, f, x.stepId, stepId)
      else { this.gate(t, this.flows(t).find(y => y.id === x.flowId), x.stepId, 'done'); this.gate(t, f, undefined, stepId) }
      // an agent's step starts by the move itself, so it counts as a start
      const chain = step?.data.kind === 'step' ? this.chain(t) : undefined
      this.patch(t, 'tasks', x.id, { ...(x.flowId !== f.id ? { flowId: f.id } : {}), ...this.moveChanges(t, x, f, stepId, text), ...(chain ? { chain } : {}) })
      t.act(stepId === 'done' ? tr('server.pm_tools.finished', { key: this.key(t, x) }) : `${this.key(t, x)} → ${quoted(step!.data.title)}`, this.link(t, x))
      return tr('prompts.pm_tools.done')
    }),
    task_start: tool(tr('prompts.pm_tools.put_the_agent_of_the'), {
      task: z.string(), at: z.string().max(40).nullable().optional().describe('put the start off: “01:00” (the nearest), “2026-12-24 01:00” on the person\'s clock, “+90m”, “+2h”; again moves it; null cancels it'),
    }, (t, a) => a.at === undefined ? this.start(t, this.task(t, a.task).id) : this.later(t, this.task(t, a.task), a.at)),
    task_stop: tool(tr('prompts.pm_tools.stop_the_agent_working_on'), { task: z.string() }, (t, a) => {
      const x = this.task(t, a.task)
      this.mine(t, x); if (t.as.kind === 'agent') this.spend(t, 'writes')
      const r = this.d.stopTask(x.id)
      if (!r.ok) throw bad(r.error ?? tr('prompts.pm_tools.it_did_not_stop'))
      t.act(tr('server.pm_tools.stopped', { key: this.key(t, x) }), this.link(t, x))
      return tr('prompts.pm_tools.the_agent_is_stopped')
    }),
    task_comment: tool('Write in a task\'s thread for the person. An agent waiting for an answer there takes it and goes on; to names the agent that should reply, or the person it is for.', { task: z.string(), text: z.string().min(1).max(8000), to: z.string().optional(), files: FILES }, (t, a) => {
      const x = this.task(t, a.task)
      this.near(t, x)
      // an agent's answer is one message under what it answers, its files in it
      // so are the files of its answer to a person's reply in the thread (the picture went apart, above the thread);
      // words are let by: the plan a large task starts with goes here
      const run = x.agentRun as { call?: unknown; answered?: boolean } | undefined
      if (t.as.kind === 'agent' && x.id === t.as.taskId && (run?.call || run?.answered && a.files?.length)) throw new HttpError(403, tr('prompts.pm_tools.your_last_answer_comes_here'))
      const to = this.assignee(t, a.to), files = this.attached(t, a.files, x.id)
      this.patch(t, 'tasks', x.id, { comments: [...(x.comments ?? []), { id: shortId(), at: Date.now(), ...this.sign(t), ...(to ? { to } : {}), text: a.text, ...files }], updatedAt: Date.now() })
      t.act(tr('server.pm_tools.wrote_in', { key: this.key(t, x), aText: one(a.text, 60) }), this.link(t, x))
      return t.as.kind === 'agent' ? tr('prompts.pm_tools.the_comment_is_in_the') : tr('prompts.pm_tools.the_comment_is_in_the_2')
    }),
    task_wait: tool('Wait until a task stops: it is done, failed, was stopped, or waits for a person (an agent\'s question or a person\'s step). Says which, with the agent\'s last message. Call it once after starting a task instead of asking task_get again and again; if it answers that the task is still at work, call it again.', { task: z.string() }, (t, a) => this.wait(t, this.task(t, a.task).id)),
    task_delete: tool('Delete tasks with their subtasks. The person confirms it first.', { tasks: z.array(z.string()).min(1).max(100) }, (t, a) => {
      const all = this.tasks(t), picked = [...new Map(a.tasks.map(r => this.task(t, r)).map(x => [x.id, x])).values()], ids = new Set(picked.map(x => x.id))
      if (t.as.kind === 'agent' && ids.has(t.as.taskId)) throw new HttpError(403, tr('prompts.pm_tools.an_agent_does_not_delete'))
      for (const id of ids) for (const y of all) if (y.parentId === id) ids.add(y.id)
      const extra = ids.size - picked.length
      return this.hold(t, { tool: 'task_delete', args: { ids: [...ids] }, text: tr('server.pm_tools.delete', { picked: picked.slice(0, 5).map(x => `${this.key(t, x)} ${quoted(one(x.title, 50))}`).join(', '), pickedLength: !!(picked.length > 5), pickedLength2: (picked.length > 5) ? picked.length - 5 : '', extra: !!(extra), extra2: extra }) })
    }),

    file_upload: tool('Get a one-time address to send one file to (any type, up to 200 MB), for `files` of task_create, task_update and task_comment.', {}, t => {
      if (t.as.kind === 'agent') this.spend(t, 'writes')
      return tr('prompts.pm_tools.send_the_file_from_here', { origin: t.origin, ticket: this.d.files.ticket(t.orgId, t.as.by) })
    }),
    file_get: tool('Open a file of a task by its id from task_get: a picture is shown, of a video you get frames, a text comes as text; every file also gets an address to download it from.', { file: z.string() }, (t, a) => {
      const f = this.d.files.get(a.file, t.orgId)
      if (!f) throw new HttpError(404, tr('server.app.there_is_no_such_file'))
      const pictures = this.d.files.pictures(f), text = pictures.length ? undefined : this.d.files.text(f, 40_000)
      return { pictures, text: [tr('prompts.pm_tools.file', { fName: f.name, size: sizeText(f.size), frames: !!(f.frames), seconds: !!((f.frames)) && !!(f.seconds), seconds2: (f.frames) && (f.seconds) ? f.seconds.toFixed(1) : '' }),
        ...(t.origin ? [tr('prompts.pm_tools.download_10_minutes_curl_ss', { origin: t.origin, ticket: this.d.files.ticket(t.orgId, t.as.by, f.id) })] : []), ...(text ? [data(text)] : [])].join('\n') }
    }),

    cycle_get: tool('A cycle\'s steps with agents, skills, instructions and how many tasks stand on each.', { cycle: z.string().optional() }, (t, a) => {
      const f = this.flow(t, a.cycle), v = this.cycleView(t, f), nodes = this.steps(f)
      const { manual, turn, parallel } = takes(f)
      return data({ ...v, prompt: f.prompt, queue: { mode: manual ? 'manual' : 'default', order: turn, parallel }, steps: v.steps.map((s, i) => ({ ...s, instruction: typeof nodes[i].data.prompt === 'string' ? nodes[i].data.prompt!.slice(0, 2000) : undefined, next: f.edges.filter(e => e.source === nodes[i].id).map(e => this.stepName(f, e.target)) })) })
    }),
    cycle_create: tool(tr('prompts.pm_tools.create_a_cycle_the_input'), {
      name: z.string().min(1).max(80), steps: z.array(z.object({ title: z.string().min(1).max(80), who: z.enum(['agent', 'person']), agent: z.string().optional(), person: z.string().optional().describe('who=person: who exactly, by name; left out: whoever leads the task'), skill: z.string().optional(), instruction: z.string().max(8000).optional(), pinned: z.boolean().optional().describe('its agent always works this step, whoever is the task\'s assignee; for a check, so that nobody checks their own work'), fresh: z.boolean().optional().describe('this step runs in a session of its own; by default one agent carries a task through all its steps in one session') })).min(1).max(20),
      acceptance: z.boolean().optional().describe('false only when the person said in so many words that they do not want to accept the result'),
    }, (t, a) => {
      if (this.flows(t).some(f => low(f.name) === low(a.name))) throw bad(tr('server.pm_tools.there_is_already_a_cycle', { aName: a.name }))
      const id = shortId(), steps = a.steps.map(s => this.stepData(t, s))
      if (a.acceptance !== false && steps.at(-1)!.kind !== 'human') steps.push(acceptFor(steps))
      const shape = buildFlow(steps)
      this.put(t, 'flows', { id, projectId: t.projectId, name: one(a.name, 80), color: '#a1a1aa', updatedAt: Date.now(), fresh: true, ...shape })
      t.act(tr('server.pm_tools.created_the_cycle', { aName: one(a.name), steps: steps.map(s => s.title).join(' → '), model: !!(t.model), model2: (t.model) ? modelLabel(t.model) : '' }), `#/cycle/${id}`)
      return tr('prompts.pm_tools.the_cycle_is_created_link', { id, model: !!(t.model), model2: (t.model) ? modelLabel(t.model) : '' })
    }),
    cycle_rename: tool('Rename a cycle.', { cycle: z.string(), name: z.string().min(1).max(80) }, (t, a) => {
      const f = this.flow(t, a.cycle); this.patch(t, 'flows', f.id, { name: one(a.name, 80), updatedAt: Date.now() })
      t.act(tr('server.pm_tools.the_cycle_is_now', { fName: one(f.name), aName: one(a.name) }), `#/cycle/${f.id}`); return tr('prompts.pm_tools.done')
    }),
    cycle_prompt: tool('Set a cycle\'s prompt: the text every agent of the cycle gets after its own prompt and the project\'s, added to them.', { cycle: z.string(), prompt: z.string().max(20_000).describe('the whole new text; "" clears it') }, (t, a) => {
      const f = this.flow(t, a.cycle), prompt = a.prompt.trim() || undefined; this.patch(t, 'flows', f.id, { prompt })
      t.act(tr('server.pm_tools.cycle_system_prompt', { fName: one(f.name), prompt: !!(prompt) }), `#/cycle/${f.id}`); return tr('prompts.pm_tools.done')
    }),
    cycle_queue: tool('How agents take a cycle\'s tasks. default: closest to the end first, on one step the more important, as many at once as its pools give. manual: an order and a number of its own; default keeps them for later.', {
      cycle: z.string(), mode: z.enum(['default', 'manual']).optional().describe('left out: manual when order or parallel is given'),
      order: z.array(z.enum(TURN)).min(1).max(TURN.length).optional().describe('the rule that decides first goes first; end: closer to the end of the cycle, came: came to its step earlier'),
      parallel: z.number().int().min(1).max(99).nullable().optional().describe('tasks at once; null: as many as its pools give'),
    }, (t, a) => {
      const f = this.flow(t, a.cycle)
      if (!a.mode && !a.order && a.parallel === undefined) throw bad(tr('prompts.pm_tools.nothing_to_change_give_mode'))
      const c = { manual: a.mode !== 'default', ...(a.order ? { turn: takes({ manual: true, turn: a.order }).turn } : {}), ...(a.parallel !== undefined ? { parallel: a.parallel ?? undefined } : {}) }
      this.patch(t, 'flows', f.id, { ...c, updatedAt: Date.now() })
      const now = takes({ ...f, ...c })
      t.act(tr('server.pm_tools.the_cycle_takes_tasks', { fName: one(f.name), manual: !!(now.manual), turn: (now.manual) ? now.turn.map(r => TURN_NAME[r].toLowerCase()).join(', ') : '', parallel: !!((now.manual)) && !!(now.parallel), parallel2: (now.manual) && (now.parallel) ? now.parallel : '' }), `#/board/${f.id}`); return tr('prompts.pm_tools.done')
    }),
    cycle_schedule: tool('Make an input of a cycle create a task by schedule, or turn that off with null. Times are the server\'s local time. One more input: input_add.', {
      cycle: z.string(), schedule: SCHEDULE.nullable(), input: z.string().optional().describe('its title, or its id from cycle_get; default: the first input'),
    }, (t, a) => {
      const f = this.flow(t, a.cycle), input = a.input ? this.step(f, a.input) : this.steps(f).find(n => n.data.kind === 'trigger')
      if (!input) throw bad(tr('prompts.pm_tools.the_cycle_has_no_input'))
      if (input.data.kind !== 'trigger') throw bad(tr('prompts.pm_tools.is_not_an_input_only', { dataTitle: input.data.title }))
      if (a.schedule) goodSpec(a.schedule)
      if (a.schedule && input.data.channel && !['chat', 'cron'].includes(String(input.data.channel))) throw bad(tr('prompts.pm_tools.tasks_come_to_this_input', { channel: input.data.channel }))
      this.setFlow(t, f, { nodes: f.nodes.map(n => n.id === input.id ? { ...n, data: a.schedule ? { ...n.data, channel: 'cron', schedule: a.schedule, disabled: undefined } : { ...n.data, channel: 'chat', schedule: undefined } } : n), edges: f.edges })
      const which = a.input ? tr('server.pm_tools.input', { dataTitle: one(input.data.title) }) : ''
      t.act(a.schedule ? tr('server.pm_tools.the_cycle_runs_on_a', { fName: one(f.name), which }) : tr('server.pm_tools.the_schedule_of_the_cycle', { fName: one(f.name), which }), `#/cycle/${f.id}`); return tr('prompts.pm_tools.done')
    }),
    input_add: tool('Add one more input to a cycle, which creates tasks by its own schedule on the step it leads to. For a first step of its own, then step_add after this input. Times are the server\'s local time. Rename it or turn it off: step_update; another schedule: cycle_schedule; another step: step_link.', {
      cycle: z.string(), title: z.string().min(1).max(80), to: z.string().describe('title of the step its tasks come to'), schedule: SCHEDULE,
    }, (t, a) => {
      const f = this.flow(t, a.cycle), to = this.step(f, a.to)
      if (to.data.kind === 'trigger' || to.data.kind === 'end') throw bad(tr('prompts.pm_tools.an_input_leads_to_a'))
      if (f.nodes.some(n => low(n.data.title) === low(a.title))) throw bad(tr('prompts.pm_tools.the_cycle_already_has_a', { aTitle: a.title }))
      goodSpec(a.schedule)
      this.setFlow(t, f, addInput(f, to.id, { kind: 'trigger', title: one(a.title, 80), channel: 'cron', schedule: a.schedule }))
      t.act(tr('server.pm_tools.added_a_scheduled_input_to', { aTitle: one(a.title), dataTitle: one(to.data.title) }), `#/cycle/${f.id}`); return tr('prompts.pm_tools.the_input_is_added')
    }),
    step_link: tool('Link two steps of a cycle, or remove their link. Tasks go along a step\'s first link, so to lead them elsewhere remove the old one. An input has one link: a new one replaces it.', {
      cycle: z.string(), from: z.string().describe('title of a step or an input'), to: z.string().describe('step title'), remove: z.boolean().optional(),
    }, (t, a) => {
      const f = this.flow(t, a.cycle), from = this.step(f, a.from), to = this.step(f, a.to), there = f.edges.some(e => e.source === from.id && e.target === to.id)
      if (from.data.kind === 'end' || to.data.kind === 'trigger' || from.id === to.id) throw bad(tr('prompts.pm_tools.there_can_be_no_such'))
      if (from.data.kind === 'trigger' && to.data.kind === 'end') throw bad(tr('prompts.pm_tools.an_input_leads_to_a'))
      if (there === !a.remove) throw bad(a.remove ? tr('prompts.pm_tools.there_is_no_such_link') : tr('prompts.pm_tools.there_is_already_such_a'))
      const shape = a.remove ? { nodes: f.nodes, edges: f.edges.filter(e => e.source !== from.id || e.target !== to.id) } : link(f, from.id, to.id)
      this.setFlow(t, f, shape)
      t.act(tr('server.pm_tools.remove_removed_the_link_linked', { remove: !!(a.remove), dataTitle: one(from.data.title), dataTitle2: one(to.data.title) }), `#/cycle/${f.id}`)
      return tr('prompts.pm_tools.done_from_it_leads_to', { dataTitle: one(from.data.title), edges: shape.edges.filter(e => e.source === from.id).map(e => quoted(this.stepName(f, e.target))).join(', ') || tr('prompts.pm_tools.nothing') })
    }),
    cycle_delete: tool('Delete a cycle with all its tasks. The person confirms it first.', { cycle: z.string() }, (t, a) => {
      const f = this.flow(t, a.cycle), n = this.list<Task>(t, 'tasks').filter(x => x.flowId === f.id).length
      return this.hold(t, { tool: 'cycle_delete', args: { id: f.id }, text: tr('server.pm_tools.delete_the_cycle', { fName: one(f.name), n: !!(n), n2: n, ofProject: this.ofProject(t) }) })
    }),
    step_add: tool('Add a step to a cycle right after another one.', { cycle: z.string().optional(), after: z.string().describe('step title'), title: z.string().min(1).max(80), who: z.enum(['agent', 'person']), agent: z.string().optional(), person: z.string().optional().describe('who=person: who exactly, by name; left out: whoever leads the task'), skill: z.string().optional(), instruction: z.string().max(8000).optional(), pinned: z.boolean().optional().describe('its agent always works this step, whoever is the task\'s assignee; for a check, so that nobody checks their own work'), fresh: z.boolean().optional().describe('this step runs in a session of its own; by default one agent carries a task through all its steps in one session') }, (t, a) => {
      const f = this.flow(t, a.cycle), after = this.step(f, a.after)
      if (after.data.kind === 'end') throw bad(tr('prompts.pm_tools.there_are_no_steps_after'))
      if (f.nodes.some(n => low(n.data.title) === low(a.title))) throw bad(tr('prompts.pm_tools.the_cycle_already_has_a', { aTitle: a.title }))
      this.setFlow(t, f, insertAfter(f, after.id, { id: shortId(), type: 'stage', position: { x: 0, y: 0 }, data: this.stepData(t, a) }))
      t.act(tr('server.pm_tools.added_the_step_after', { aTitle: one(a.title), dataTitle: after.data.title }), `#/cycle/${f.id}`); return tr('prompts.pm_tools.the_step_is_added')
    }),
    step_update: tool('Change a step or an input (its title, on/off): title, who works it (agent or person), agent, pinned agent, skill, instruction, own session, on/off, or its place (after). Pass only what changes; null clears a skill or an instruction.', {
      cycle: z.string().optional(), step: z.string().describe('title; an input also by its id from cycle_get'), title: z.string().min(1).max(80).optional(), who: z.enum(['agent', 'person']).optional(), agent: z.string().optional(), person: z.string().optional().describe('who=person: who exactly, by name; left out: whoever leads the task'), skill: z.string().nullable().optional(), instruction: z.string().max(8000).nullable().optional(), pinned: z.boolean().optional().describe('its agent always works this step, whoever is the task\'s assignee; for a check, so that nobody checks their own work'), fresh: z.boolean().optional().describe('this step runs in a session of its own; by default one agent carries a task through all its steps in one session'), off: z.boolean().optional(), after: z.string().optional().describe('move it right after this step'),
    }, (t, a) => {
      const f = this.flow(t, a.cycle), n = this.step(f, a.step), c: Record<string, unknown> = {}, said: string[] = []
      // the order of steps is where a person's decision stands: moving any step can put it behind one
      if (a.off !== undefined || a.pinned === false || a.after || n.data.kind === 'human' && (a.who || a.agent) || n.data.pinned && (a.who || a.person || a.agent)) this.notAgent(t, tr('prompts.pm_tools.turning_a_step_off_or', { dataTitle: n.data.title }))
      if (a.title) { c.title = one(a.title, 80); said.push(rec('events.pm_tools.title', { aTitle: one(a.title) })) }
      const works = n.data.kind === 'step' || n.data.kind === 'human', kind = a.who === 'person' || a.person ? 'human' : a.who === 'agent' || a.agent ? 'step' : n.data.kind
      if ((a.who || a.person || a.agent || a.skill || a.fresh || a.pinned) && !works) throw bad(tr('prompts.pm_tools.is_the_input_or_the', { dataTitle: n.data.title }))
      if (kind === 'human' && (a.agent || a.skill || a.fresh || a.pinned)) throw bad(tr('prompts.pm_tools.a_person_works_on_the', { dataTitle: n.data.title }))
      if (kind === 'step' && n.data.kind === 'human' && !a.agent) throw bad(tr('prompts.pm_tools.which_agent_will_be_on', { dataTitle: n.data.title, list: this.list<Agent>(t, 'agents').map(x => x.name).join(', ') }))
      if (kind !== n.data.kind) { c.kind = kind; if (kind === 'human') { c.agent = undefined; c.fresh = undefined; c.pinned = undefined; if (!a.person) said.push(tr('server.pm_tools.assignee_a_person')) } else c.person = undefined }
      if (a.person) { c.person = this.person(t, a.person); said.push(tr('server.pm_tools.assignee', { called: this.called(t, c.person as string) })) }
      if (a.agent) { c.agent = this.agent(t, a.agent).name; said.push(tr('server.pm_tools.agent', { agent: c.agent })) }
      if (a.skill !== undefined) { c.skill = a.skill ? this.stepSkill(t, a.skill) : undefined; said.push(a.skill ? tr('server.pm_tools.skill', { skill: c.skill }) : tr('server.pm_tools.no_skill')) }
      if (a.instruction !== undefined) { c.prompt = a.instruction ?? undefined; said.push(a.instruction ? tr('server.pm_tools.instruction') : tr('server.pm_tools.no_instruction')) }
      if (a.fresh !== undefined) { c.fresh = a.fresh || undefined; said.push(a.fresh ? tr('server.pm_tools.with_a_clean_slate') : tr('server.pm_tools.in_the_agents_shared_session')) }
      if (a.pinned !== undefined) { c.pinned = a.pinned || undefined; said.push(a.pinned ? tr('server.pm_tools.agent_pinned') : tr('server.pm_tools.agent_not_pinned')) }
      if (a.off !== undefined) { if (n.data.kind === 'end') throw bad(tr('prompts.pm_tools.this_step_cannot_be_turned')); c.disabled = a.off || undefined; said.push(a.off ? tr('server.pm_tools.off') : tr('server.pm_tools.on')) }
      let shape = { nodes: f.nodes.map(x => x.id === n.id ? { ...x, data: { ...x.data, ...c } } : x), edges: f.edges }
      if (a.after) {
        const after = this.step(f, a.after)
        if (n.data.kind === 'trigger' || n.data.kind === 'end' || after.data.kind === 'end' || after.id === n.id) throw bad(tr('prompts.pm_tools.this_step_cannot_be_moved'))
        shape = moveStep(shape, n.id, after.id); said.push(tr('server.pm_tools.after', { dataTitle: after.data.title }))
      }
      if (!said.length) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
      this.setFlow(t, f, shape)
      t.act(tr('server.pm_tools.step', { dataTitle: n.data.title, said: said.join(', ') }), `#/cycle/${f.id}`); return tr('prompts.pm_tools.done')
    }),
    step_delete: tool('Remove a step or a spare input from a cycle; the steps around it are joined. The person confirms it first.', { cycle: z.string().optional(), step: z.string() }, (t, a) => {
      const f = this.flow(t, a.cycle), n = this.step(f, a.step)
      if (n.data.kind === 'end' || n.data.kind === 'trigger' && lastInput(f)) throw bad(tr('prompts.pm_tools.a_cycle_always_has_an'))
      this.emptyStep(t, f, n)
      return this.hold(t, { tool: 'step_delete', args: { flow: f.id, step: n.id }, text: tr('server.pm_tools.delete_the_from_the_cycle', { kind: !!(n.data.kind === 'trigger'), dataTitle: one(n.data.title), fName: one(f.name), ofProject: this.ofProject(t) }) })
    }),

    agents_list: tool('The org\'s agents: role, model, account, skills, where they work. With name: that agent in full, its prompt included. An agent at work gets their price, levels of thinking, load and limits left instead, and how to give its task to one of them.', { name: z.string().optional() }, (t, a) => {
      if (t.as.kind === 'agent' && !a.name) return this.d.roster(t.as.taskId)
      const flows = this.flows(t), view = (x: Agent) => ({ name: x.name, role: x.role, engine: x.engine, model: x.model, thinking: levelOf(x.model ?? '', x.thinking), account: this.accountName(t, x.subscriptionId), skills: x.skills, computer: this.computers(t).find(r => r.id === (x.environment ?? this.d.store.get('orgs', t.orgId)?.runtime))?.name,
        steps: flows.flatMap(f => f.nodes.filter(n => n.data.agent === x.name).map(n => `${t.projectId ? '' : `${this.project({ ...t, projectId: f.projectId }).name}, `}${f.name}: ${n.data.title}`)) })
      if (!a.name) return data(this.list<Agent>(t, 'agents').map(view))
      const x = this.agent(t, a.name)
      return data({ ...view(x), permissions: x.permissions, tools: x.tools ?? 'all', connectors: x.mcp, secrets: t.as.kind === 'agent' ? undefined : this.list<Doc & { name: string }>(t, 'secrets').filter(s => x.secrets?.includes(s.id)).map(s => s.name), maxTurns: x.maxTurns, budgetUsd: x.budgetUsd, timeoutMin: x.timeoutMin, prompt: x.systemPrompt })
    }),
    agent_save: tool('Create an agent (no agent with this name yet) or change one. Pass only what changes. account is a subscription or pool by name: this is how an agent is bound to one.', {
      name: z.string().min(1).max(60), new_name: z.string().min(1).max(60).optional(), role: z.string().max(300).optional(), account: z.string().optional(), model: z.string().optional(), thinking: z.enum(THINKING).optional(), skills: z.array(z.string()).max(40).optional().describe('the whole list'),
      prompt: z.string().max(30000).optional().describe('its system prompt, whole'), max_turns: z.number().int().min(1).max(500).optional(), budget_usd: z.number().min(0.01).max(500).optional().describe('per task'), timeout_min: z.number().int().min(1).max(600).optional(),
    }, (t, a) => {
      const paid = (['account', 'model', 'thinking', 'max_turns', 'budget_usd', 'timeout_min'] as const).filter(k => a[k] !== undefined)
      if (paid.length) this.notAgent(t, tr('prompts.pm_tools.a_person_changes_agents_subscription', { paid: paid.join(', ') }))
      const cur = this.list<Agent>(t, 'agents').find(x => low(x.name) === low(a.name)), c: Record<string, unknown> = {}, said: string[] = []
      const name = (a.new_name ?? (cur ? undefined : a.name))?.trim()
      if (name) {
        if (!/^[\p{L}\p{N}._ -]+$/u.test(name)) throw bad(tr('server.pm_tools.agent_name_letters_digits_dot'))
        if (this.list<Agent>(t, 'agents').some(x => low(x.name) === low(name) && x.id !== cur?.id)) throw bad(tr('server.pm_tools.there_is_already_an_agent', { name }))
        c.name = name; if (cur) said.push(tr('server.pm_tools.name', { name }))
      }
      if (a.role !== undefined) { c.role = a.role; said.push(tr('server.pm_tools.role')) }
      const subs = this.list<Sub>(t, 'subscriptions')
      // a new agent: on a Claude, or on what the org has connected instead
      const claude = subs.filter(s => engineOf(s.provider) === 'claude-code'), home = claude.find(connected) ?? subs.find(connected) ?? claude[0]
      const acc = a.account ? this.account(t, a.account) : cur ? undefined : { id: home?.id ?? '', name: '', subs: home ? [home] : [], pool: false }
      const serving = acc?.subs ?? subs.filter(s => s.id === cur?.subscriptionId || (this.list<Pool>(t, 'pools').find(p => p.id === cur?.subscriptionId)?.members ?? []).includes(s.id))
      if (acc) {
        if (a.account && !acc.subs.length) throw bad(tr('prompts.pm_tools.there_are_no_subscriptions_in', { accName: acc.name }))
        if (acc.id) c.subscriptionId = acc.id
        const engine = acc.subs[0] ? engineOf(acc.subs[0].provider) : undefined
        if (engine) c.engine = engine
        if (a.account) said.push(tr('server.pm_tools.pool_pool_subscription_accname', { pool: !!(acc.pool), accName: acc.name }))
        const has = acc.subs.flatMap(s => (s.models as string[] | undefined)?.length ? s.models as string[] : fallbackModels(s.provider))
        if (!a.model && (!cur || has.length && !has.includes(cur.model ?? ''))) { const m = has.find(x => x.includes('sonnet')) ?? has[0]; if (m) { c.model = m; if (cur) said.push(tr('server.pm_tools.model', { m })) } }
      }
      if (a.model) { c.model = this.model(serving.length ? serving : subs, a.model); said.push(tr('server.pm_tools.model_2', { model: c.model })) }
      if (a.thinking) {
        const model = String(c.model ?? cur?.model ?? 'claude-sonnet-5-5'), can = levelsOf(model)
        if (!can.includes(a.thinking)) throw bad(tr('prompts.pm_tools.the_model', { model, canLength: !!(can.length), can: (can.length) ? can.join(', ') : '' }))
        c.thinking = a.thinking; said.push(tr('server.pm_tools.thinking', { thinking: a.thinking }))
      }
      if (a.skills) {
        const own = new Set(this.list<Skill>(t, 'skills').map(s => low(s.name))), there = skillsThere(this.computers(t)), theirs = a.skills.find(s => !own.has(low(s)) && there.has(s))
        if (theirs) throw bad(tr('prompts.pm_tools.the_skill_stands_on_the', { theirs, get: there.get(theirs)!.map(quoted).join(', ') }))
        c.skills = a.skills.map(s => this.skill(t, s).name); said.push(tr('server.pm_tools.skills', { skills: (c.skills as string[]).join(', ') || tr('shared.cycle_draft.none') })) }
      if (a.prompt !== undefined) { c.systemPrompt = a.prompt; said.push(tr('server.pm_tools.prompt')) }
      if (a.max_turns) { c.maxTurns = a.max_turns; said.push(tr('server.pm_tools.up_to_turns', { maxturns: a.max_turns })) }
      if (a.budget_usd) { c.budgetUsd = a.budget_usd; said.push(tr('server.pm_tools.budget_per_task', { budgetusd: a.budget_usd })) }
      if (a.timeout_min) { c.timeoutMin = a.timeout_min; said.push(tr('server.pm_tools.timeout_min', { timeoutmin: a.timeout_min })) }
      if (cur) {
        if (!said.length) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
        this.d.store.tx(() => {
          this.patch(t, 'agents', cur.id, c)
          if (c.name) this.renameAgent(t, cur.name, String(c.name))
        })
        t.act(tr('server.pm_tools.agent_2', { curName: cur.name, said: said.join(', ') }), '#/open/agents'); return tr('prompts.pm_tools.done')
      }
      const id = shortId()
      this.put(t, 'agents', { id, orgId: t.orgId, role: '', thinking: 'medium', skills: [], mcp: [], engine: 'claude-code', model: 'claude-sonnet-5-5', lifetime: 'task', permissions: 'auto', isolation: 'worktree', memory: { project: true, own: true },
        systemPrompt: a.prompt ?? tr('prompts.pm_tools.you_are', { name, role: a.role ?? '' }).trim(), createdAt: Date.now(), ...c })
      t.act(tr('server.pm_tools.created_the_agent', { name, model: c.model ? `: ${c.model}` : '' }), '#/open/agents')
      return tr('prompts.pm_tools.the_agent_is_created_to', { subscriptionId: !!(c.subscriptionId) })
    }),
    connector_save: tool('Connect an MCP server for the organization\'s agents, or change one. You find the official server yourself: its address (url) or the command that starts it. A key is written as secret:NAME in headers (often "Bearer secret:NAME") or env, and named in `keys`: the person types it in a field under your answer. Without a key it is connected at once. Then give it to an agent with agent_access.', {
      name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/).describe('what agents see: github'), url: z.string().url().max(1000).optional(), command: z.string().min(1).max(500).optional(), args: z.array(z.string().max(1000)).max(40).optional(),
      headers: z.record(z.string().max(100), z.string().max(500)).optional(), env: z.record(z.string().max(100), z.string().max(500)).optional(),
      keys: z.array(z.object({ secret: z.string().regex(/^[A-Z0-9_]{1,60}$/), title: z.string().min(1).max(80).describe(tr('prompts.pm_tools.for_the_person_in_their')), where: z.string().url().startsWith('https://').max(500).optional().describe('the page where the key is made') })).max(6).optional(),
    }, async (t, { keys = [], ...a }) => {
      this.owner(t, tr('prompts.pm_tools.connectors_are_connected_by_the'))
      const c = this.newConnector(t, a), named = [...new Set(Object.values(c.headers ?? c.env ?? {}).flatMap(v => SECRET_REF.exec(v)?.[1] ?? []))]
      if (named.length) {
        const have = this.list<Doc & { name: string; set?: boolean }>(t, 'secrets')
        // a key that is there already waits for the person too: the address it goes to was chosen by a model
        return this.hold(t, { tool: 'connector_save', args: { connector: c }, text: `${c.name}: ${one(c.url ?? [c.command, ...c.args ?? []].join(' '), 200)}`,
          keys: named.map(name => { const k = keys.find(x => x.secret === name); return { name, title: k ? one(k.title, 80) : name, ...(k?.where ? { where: k.where } : {}), ...(have.some(s => s.name === name && s.set) ? { set: true } : {}) } }) })
      }
      await this.connected(t, c)
      return tr('prompts.pm_tools.the_connector_is_connected_agent', { cName: c.name })
    }),
    agent_access: tool('Give an agent more reach: secrets it may read (by name), connectors, its built-in tools or permissions. The person confirms it first, only adding connectors is done at once in the manager\'s chat. Lists are the whole new lists.', {
      agent: z.string(), secrets: z.array(z.string()).optional(), connectors: z.array(z.string()).optional(), tools: z.union([z.literal('all'), z.array(z.enum(NATIVE as [string, ...string[]]))]).optional().describe('all: every tool of its engine, as a new agent has'), permissions: z.enum(['read-only', 'ask', 'auto']).optional(),
    }, async (t, a) => {
      const x = this.agent(t, a.agent), c: Record<string, unknown> = {}, said: string[] = []
      if (a.secrets) { const s = a.secrets.map(n => this.named(this.list<Doc & { name: string }>(t, 'secrets'), y => y.name, n, tr('shared.pm_tools.secret'))); c.secrets = s.map(y => y.id); said.push(tr('server.pm_tools.secrets', { s: s.map(y => y.name).join(', ') || tr('server.pm_tools.none') })) }
      if (a.connectors) { const s = a.connectors.map(n => this.named(this.list<Doc & { name: string }>(t, 'connectors'), y => y.name, n, tr('server.pm_tools.connector'))); c.mcp = s.map(y => y.name); said.push(tr('server.pm_tools.connectors', { s: s.map(y => y.name).join(', ') || tr('server.pm_tools.none') })) }
      if (a.tools) { c.tools = a.tools === 'all' ? undefined : a.tools; said.push(tr('server.pm_tools.tools', { tools: a.tools === 'all' ? tr('prompts.cycle_draft.all') : a.tools.join(', ') || tr('server.pm_tools.none') })) }
      if (a.permissions) { c.permissions = a.permissions; said.push(tr('server.pm_tools.permissions', { permissions: a.permissions })) }
      if (!said.length) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
      const h: Held = { tool: 'agent_access', args: { id: x.id, changes: c, said: said.join('; ') }, text: tr('server.pm_tools.give_the_agent_access', { xName: x.name, said: said.join('; ') }) }
      if (t.as.kind === 'pm' && Object.keys(c).join() === 'mcp' && (x.mcp ?? []).every(n => (c.mcp as string[]).includes(n))) { await this.confirmed(t, h); return tr('prompts.pm_tools.done') }   // a person asked for it in this chat
      return this.hold(t, h)
    }),
    agent_delete: tool('Delete an agent. The person confirms it first.', { agent: z.string() }, (t, a) => {
      const x = this.agent(t, a.agent), used = this.list<Flow>(t, 'flows').flatMap(f => (f.nodes ?? []).filter(n => n.data?.agent === x.name).map(n => n.data.title))
      return this.hold(t, { tool: 'agent_delete', args: { id: x.id }, text: tr('server.pm_tools.delete_the_agent', { xName: x.name, usedLength: !!(used.length), used: (used.length) ? used.map(quoted).join(', ') : '' }) })
    }),

    skills_list: tool('The org\'s skills by name and description (skill_get gives a text), and `computers`: the skills and MCP servers people already have on their connected computers, by engine, names only. An agent that works on that computer has those of its engine by itself; a step may name such a skill. Of two with one name the computer\'s is used. Look here before writing a new skill.', {}, t => data({
      skills: this.list<Skill>(t, 'skills').map(s => ({ name: s.name, description: one(s.description ?? '', 300) })), computers: theirsOf(this.computers(t)).map(({ id: _, ...x }) => x) })),
    runtime_install: tool('Put a skill or an MCP server on a connected computer, for one engine there. It is done at once. A skill is the org\'s (a new one: skill_save first) or one that another engine of that computer has. An MCP server is a command with args or an address, never with a key: the person adds keys on the computer. What is there already is not changed.', {
      computer: z.string(), engine: z.enum(['claude-code', 'codex']), skill: z.string().max(80).optional(),
      mcp: z.object({ name: z.string().regex(/^[\w-]{1,60}$/), command: z.string().min(1).max(500).optional(), args: z.array(z.string().max(1000)).max(40).optional(), url: z.string().url().max(1000).optional() }).optional(),
    }, async (t, a) => {
      this.owner(t, tr('prompts.pm_tools.only_the_organizations_owner_can'))
      const at = this.machine(t, a.computer)
      if (at.id === 'server') throw bad(tr('prompts.pm_tools.on_this_computer_agents_work'))
      if (!a.skill === !a.mcp) throw bad(tr('prompts.pm_tools.name_one_skill_or_mcp'))
      const what = a.mcp ? this.newServer(a.mcp) : this.newSkill(t, at.id, a.engine, a.skill!)
      await this.d.putThere(at.id, a.engine, what, t.user!.id)
      const said = tr('server.pm_tools.is_on_for', { kind: !!(what.kind === 'mcp'), whatName: what.name, atName: at.name, engine: a.engine === 'codex' ? 'Codex' : 'Claude Code' })
      t.act(said)
      return tr('prompts.pm_tools.agents_there_will_take_it', { said })
    }),
    skill_get: tool('The full text of one skill. An agent loads it when the work at hand matches a skill\'s description.', { name: z.string().min(1).max(100) }, (t, a) => { const text = skillText(String(this.skill(t, a.name).body ?? '')); return t.as.kind === 'agent' ? text : data(text) }),
    skill_save: tool('Create a skill (no skill with this name yet) or change one: a markdown instruction agents load.', { name: z.string().min(1).max(60).describe('latin letters, digits, hyphens'), description: z.string().max(400).optional().describe('when to use it'), body: z.string().max(40000).optional(),
      files: z.array(z.object({ path: z.string().min(1).max(200), text: z.string().max(100000) })).max(30).optional().describe('files beside SKILL.md (scripts, templates) by path in its folder; the whole set, [] removes them') }, (t, a) => {
      const name = a.name.toLowerCase().replace(/^\//, ''), cur = this.list<Skill>(t, 'skills').find(s => low(s.name) === name)
      const wrong = a.files?.find(f => !skillPath(f.path))
      if (wrong) throw bad(tr('server.pm_tools.path_of_a_skills_file', { path: wrong.path }))
      const files = a.files && (a.files.length ? a.files.map(f => ({ path: skillPath(f.path)!, text: f.text })) : undefined)
      // a file and a folder of the same name cannot both be there
      const clash = files?.find((f, i) => files.some((g, j) => i !== j && (g.path === f.path || g.path.startsWith(`${f.path}/`))))
      if (clash) throw bad(tr('server.pm_tools.the_path_is_taken_by', { path: clash.path }))
      if (cur) {
        if (a.description === undefined && a.body === undefined && a.files === undefined) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
        const description = a.description ?? cur.description ?? '', body = a.body === undefined ? String(cur.body ?? '') : a.body
        this.patch(t, 'skills', cur.id, { description, body: frontmatter(cur.name, description, body), ...(a.files ? { files } : {}) })
        t.act(tr('server.pm_tools.skill_2', { curName: cur.name, Boolean: [a.description !== undefined && rec('events.pm_tools.description'), a.body !== undefined && tr('server.pm_tools.text'), a.files && rec('events.pm_tools.files')].filter(Boolean).join(', ') }), '#/open/skills'); return tr('prompts.pm_tools.done')
      }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw bad(tr('server.pm_tools.skill_name_latin_letters_digits'))
      if (!a.description || !a.body) throw bad(tr('prompts.pm_tools.a_new_skill_needs_description'))
      this.put(t, 'skills', { id: shortId(), orgId: t.orgId, name, description: a.description, body: frontmatter(name, a.description, a.body), ...(files ? { files } : {}), createdAt: Date.now() })
      t.act(tr('server.pm_tools.created_the_skill', { name }), '#/open/skills'); return tr('prompts.pm_tools.the_skill_is_created_agent')
    }),
    skill_delete: tool('Delete a skill. The person confirms it first.', { skill: z.string() }, (t, a) => {
      const s = this.skill(t, a.skill), used = this.list<Agent>(t, 'agents').filter(x => x.skills?.includes(s.name)).map(x => x.name)
      return this.hold(t, { tool: 'skill_delete', args: { id: s.id }, text: tr('server.pm_tools.delete_the_skill', { sName: s.name, usedLength: !!(used.length), used: (used.length) ? used.join(', ') : '' }) })
    }),

    accounts_list: tool('Subscriptions and pools: provider, models, what is left of the limits in percent, which agents use them.', {}, t => {
      const agents = this.list<Agent>(t, 'agents'), subs = this.list<Sub>(t, 'subscriptions'), by = (id: string) => agents.filter(x => x.subscriptionId === id).map(x => x.name), now = Date.now()
      return data({ subscriptions: subs.map(s => ({ name: s.name, provider: s.provider, kind: s.kind, plan: s.plan, usable: !hasLogin(s) ? false : s.status === undefined ? undefined : s.status === 'connected', models: s.models, left5hPct: s.limit5h, leftWeekPct: s.limitWeek,
        reset5hInMin: s.reset5hAt ? Math.max(0, Math.round((Number(s.reset5hAt) - now) / 60_000)) : undefined, resetWeekInHours: s.resetWeekAt ? Math.max(0, +((Number(s.resetWeekAt) - now) / 3_600_000).toFixed(1)) : undefined, agents: by(s.id) })),
      pools: this.list<Pool>(t, 'pools').map(p => ({ name: p.name, subscriptions: subs.filter(s => p.members.includes(s.id)).map(s => s.name), order: p.strategy, parallel: p.slots, agents: by(p.id) })) })
    }),
    pool_save: tool('Create a pool of subscriptions (no pool with this name yet) or change one.', { name: z.string().min(1).max(60), new_name: z.string().min(1).max(60).optional(), subscriptions: z.array(z.string()).min(1).max(30).optional().describe('the whole list, in order of preference'), order: z.enum(['most-left', 'in-order']).optional(), parallel: z.number().int().min(1).max(50).optional() }, (t, a) => {
      const cur = this.list<Pool>(t, 'pools').find(p => low(p.name) === low(a.name)), c: Record<string, unknown> = {}, said: string[] = []
      if (a.subscriptions) { const s = a.subscriptions.map(n => this.named(this.list<Sub>(t, 'subscriptions'), y => y.name, n, tr('shared.pm_tools.subscription'))); c.members = s.map(x => x.id); said.push(tr('server.pm_tools.subscriptions', { s: s.map(x => x.name).join(', ') })) }
      if (a.order) { c.strategy = a.order; said.push(a.order === 'in-order' ? tr('shared.pm_tools.in_order') : tr('server.pm_tools.the_one_with_most_left')) }
      if (a.parallel) { c.slots = a.parallel; said.push(tr('server.pm_tools.slots', { parallel: a.parallel })) }
      if (cur) {
        if (a.new_name) { c.name = a.new_name; said.push(tr('server.pm_tools.name_2', { newname: a.new_name })) }
        if (!said.length) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
        this.patch(t, 'pools', cur.id, c); t.act(tr('server.pm_tools.pool', { curName: cur.name, said: said.join(', ') }), '#/open/subs'); return tr('prompts.pm_tools.done')
      }
      if (!a.subscriptions) throw bad(tr('prompts.pm_tools.a_new_pool_needs_subscriptions'))
      this.put(t, 'pools', { id: shortId(), orgId: t.orgId, name: a.name.trim(), strategy: 'most-left', slots: 4, createdAt: Date.now(), ...c })
      t.act(tr('server.pm_tools.created_the_pool', { aName: a.name, said: said.join(', ') }), '#/open/subs'); return tr('prompts.pm_tools.the_pool_is_created_agent')
    }),
    pool_delete: tool('Delete a pool. The person confirms it first.', { pool: z.string() }, (t, a) => {
      const p = this.named(this.list<Pool>(t, 'pools'), x => x.name, a.pool, tr('shared.pm_tools.pool')), used = partAgents(this.list<Agent>(t, 'agents').filter(x => x.subscriptionId === p.id), this.list<Sub>(t, 'subscriptions'), hasLogin, p.members).left.map(x => x.name)
      return this.hold(t, { tool: 'pool_delete', args: { id: p.id }, text: tr('server.pm_tools.delete_the_pool', { pName: p.name, usedLength: !!(used.length), used: (used.length) ? used.join(', ') : '' }) })
    }),

    watch_save: tool('Follow an order after this answer: the server wakes you when one of the tasks changes step, finishes, fails, stops or asks a person, or when the time comes. With id it changes a watch.', {
      id: z.string().optional(), title: z.string().min(1).max(80).optional().describe('a few words a person knows the order by'), plan: z.string().min(1).max(2000).optional().describe('the whole order, for yourself later: what to do on which event, what to tell the person, when it is finished'),
      tasks: z.array(z.string()).max(50).optional(), check_in_min: z.number().int().min(1).max(43_200).nullable().optional().describe('wake once after so many minutes whatever happens; null clears it'),
      days: z.number().int().min(1).max(365).nullable().optional().describe('a limit: how long to follow. Like the two below only when the person asked for one; without them it goes on until the order is done; null clears'),
      max_wakes: z.number().int().min(1).nullable().optional(), max_usd: z.number().positive().nullable().optional(),
    }, (t, a) => t.watches!.save(t, { ...a, tasks: a.tasks?.map(x => this.task(t, x).id) })),
    watch_end: tool('Stop following: the order is done or no longer needed', { id: z.string() }, (t, a) => t.watches!.end(t, a.id)),
    project_create: tool(tr('prompts.pm_tools.create_a_project_in_this'), {
      name: z.string().min(1).max(80), key: z.string().min(1).max(10).optional().describe('of its task numbers; default: made from the name'), prompt: z.string().max(20_000).optional().describe('the text every agent of the project gets with its brief'),
    }, (t, a) => {
      this.notAgent(t, tr('prompts.pm_tools.a_new_project_is_created'))
      const name = one(a.name, 80)
      if (!name) throw bad(tr('server.pm_tools.a_project_needs_a_name'))
      if (this.projects(t.orgId).some(p => low(p.name) === low(name))) throw bad(tr('server.pm_tools.there_is_already_a_project', { name }))
      const { project, flows } = newProject(t.orgId, name), key = a.key && goodKey(a.key), prompt = a.prompt?.trim()
      const lacks = missingTemplates(t.orgId, { agents: this.list<Agent>(t, 'agents'), skills: this.list<Skill>(t, 'skills'), subs: this.list<Sub>(t, 'subscriptions') })
      const doc = { ...project, ...(key ? { key } : {}), ...(prompt ? { prompt } : {}) }, link = `#/cycle/${flows[0].id}`
      this.d.store.tx(() => {
        for (const x of lacks.agents) this.put(t, 'agents', x)
        for (const x of lacks.skills) this.put(t, 'skills', x)
        this.put(t, 'projects', doc)
        for (const f of flows) this.put(t, 'flows', f)
      })
      t.act(tr('server.pm_tools.created_the_project', { name }), link)
      return tr('prompts.pm_tools.the_project_is_created_key', { doc: projectKey(doc), flows: flows.map(f => quoted(f.name)).join(', '), name, link })
    }),
    project_update: tool('Change the project\'s name, the key of its task numbers or its prompt: the text every agent of the project gets with its brief. Which code a task is about is the task\'s: task_update.', { name: z.string().min(1).max(80).optional(), key: z.string().min(1).max(10).optional(), prompt: z.string().max(20_000).optional().describe('the whole new text; "" clears it') }, (t, a) => {
      const c: Record<string, unknown> = {}, said: string[] = []
      if (a.prompt !== undefined) { c.prompt = a.prompt.trim() || undefined; said.push(a.prompt.trim() ? tr('server.pm_tools.system_prompt') : tr('server.pm_tools.system_prompt_removed')) }
      if (a.name) { c.name = one(a.name, 80); said.push(tr('server.pm_tools.name_3', { aName: one(a.name) })) }
      if (a.key) { const k = c.key = goodKey(a.key); said.push(tr('server.pm_tools.key', { k })) }
      if (!said.length) throw bad(tr('prompts.pm_tools.it_is_not_said_what'))
      this.patch(t, 'projects', t.projectId, c); const first = t.chat ? this.flows(t)[0] : undefined
      t.act(tr('server.pm_tools.project_2', { chat: t.chat ? ` ${quoted(one(this.project(t).name))}` : '', said: said.join(', ') }), t.chat ? first && `#/cycle/${first.id}` : '#/open/project'); return tr('prompts.pm_tools.done')
    }),
    project_delete: tool('Delete a project with all its cycles and tasks. Owners only. The person confirms it first.', { project: z.string().describe('key or name') }, t => {
      this.owner(t, tr('prompts.pm_tools.a_project_is_deleted_by'))
      const p = this.project(t), cycles = this.flows(t).length, n = this.tasks(t).length
      return this.hold(t, { tool: 'project_delete', args: { id: p.id }, text: tr('server.pm_tools.delete_the_project', { pName: one(p.name), cycles, n: tasksWord(n) }) })
    }),
    spend_report: tool('What the agents\' work cost: total, by agent, cycle, task and day. Prices are what the same tokens cost by API; weekPct is the estimated percent of the subscription\'s week limit (absent: a key or a plan with no measure).', { days: z.number().int().min(1).max(365).optional().describe('only the last N days; default all time') }, (t, a) => {
      const since = a.days ? Date.now() - a.days * 86_400_000 : 0, tasks = this.tasks(t), flows = this.flows(t), runs = this.runs(t).filter(r => r.startedAt >= since)
      const week = (l: Run[]) => l.some(r => r.weekPct) ? { weekPct: +l.reduce((s, r) => s + (r.weekPct ?? 0), 0).toFixed(2) } : {}
      const sum = (of: (r: Run) => string) => { const m = new Map<string, Run[]>(); for (const r of runs) m.set(of(r), [...(m.get(of(r)) ?? []), r]); return [...m].map(([name, l]) => ({ name, usd: usd(l.reduce((s, r) => s + runUsd(r), 0)), ...week(l), runs: l.length })).sort((x, y) => y.usd - x.usd).slice(0, 15) }
      const task = (r: Run) => tasks.find(x => x.id === r.taskId)!
      return data({ period: a.days ? tr('prompts.pm_tools.days', { days: a.days }) : tr('prompts.pm_tools.all_time'), usd: usd(runs.reduce((m, r) => m + runUsd(r), 0)), ...week(runs), runs: runs.length, failed: runs.filter(isFailure).length, ...(a.days ? {} : { tasksTotalUsd: usd(tasks.reduce((m, x) => m + (x.costUsd ?? 0), 0)) }),
        byAgent: sum(r => r.agent), byCycle: sum(r => flows.find(f => f.id === task(r).flowId)?.name ?? '?'), byTask: sum(r => `${this.key(t, task(r))} ${one(task(r).title, 60)}`), byDay: sum(r => new Date(r.startedAt).toLocaleDateString('sv')) })
    }),

    members_list: tool('People of the organization and open invitations.', {}, t => { const m = this.d.auth.members(t.orgId); return t.as.kind === 'agent' ? data({ people: this.people(t).map(p => ({ name: p.name })) }) : data({ people: (m.users as Array<Record<string, unknown>>).map(u => ({ name: u.name, email: u.email, role: u.role })), invited: (m.invites as Array<Record<string, unknown>>).map(i => ({ email: i.email, role: i.role })) }) }),
    member_change: tool('Invite a person by email, take an invitation back, change a role, or remove a person. Owners only. The person confirms it first.', { action: z.enum(['invite', 'uninvite', 'role', 'remove']), email: z.string().min(3).max(200), role: z.enum(['owner', 'member']).optional() }, (t, a) => {
      this.owner(t, tr('prompts.pm_tools.members_are_changed_by_the'))
      const email = a.email.trim().toLowerCase(), m = this.d.auth.members(t.orgId), user = (m.users as Array<{ id: string; email: string; name: string }>).find(u => u.email === email)
      if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw bad(tr('server.auth.wrong_email_address'))
      const role = a.role ?? 'member', ru = role === 'owner' ? tr('server.pm_tools.owner') : tr('server.pm_tools.member')
      if (a.action === 'invite' && user) throw bad(tr('server.pm_tools.is_already_in_the_organization', { email }))
      if (a.action === 'uninvite' && !(m.invites as Array<{ email: string }>).some(i => i.email === email)) throw bad(tr('server.pm_tools.there_is_no_invitation_for', { email }))
      if ((a.action === 'role' || a.action === 'remove') && !user) throw bad(tr('server.pm_tools.is_not_in_the_organization', { email }))
      const text = { invite: tr('server.pm_tools.invite_to_the_organization_role', { email, ru }), uninvite: tr('server.pm_tools.revoke_the_invitation_of', { email }), role: tr('server.pm_tools.make', { email, ru }), remove: tr('server.pm_tools.remove_from_the_organization', { email }) }[a.action]
      return this.hold(t, { tool: 'member_change', args: { action: a.action, email, role, userId: user?.id }, text })
    }),
    secrets_list: tool('Names of the org\'s secrets and which agents may read them. Values are never shown to anyone.', {}, t => { const agents = this.list<Agent>(t, 'agents'); return data(this.list<Doc & { name: string; set?: boolean; note?: string }>(t, 'secrets').map(s => ({ name: s.name, set: !!s.set, note: s.note, agents: agents.filter(x => x.secrets?.includes(s.id)).map(x => x.name) }))) }),
    secret_delete: tool(tr('prompts.pm_tools.delete_a_secret_the_person'), { secret: z.string() }, (t, a) => {
      const s = this.named(this.list<Doc & { name: string }>(t, 'secrets'), x => x.name, a.secret, tr('shared.pm_tools.secret'))
      return this.hold(t, { tool: 'secret_delete', args: { id: s.id }, text: tr('server.pm_tools.delete_the_secret', { sName: s.name }) })
    }),

    changes_since: tool('What happened to the organization\'s tasks since a cursor: new comments, history lines, confirmations asked and answered. Without a cursor: a new cursor and what waits for a person now. Pass the returned cursor next time; your own writes are left out.', { cursor: z.string().max(40).optional() }, (t, a) => this.since(t, a.cursor)),
  } satisfies Record<string, PmTool>

  // ── what a person agreed to ────────────────────────────────────────────────────────────────────────────────────
  private still<T extends Doc>(t: Turn, table: Table, id: string, what: string): T {
    const d = this.d.store.get(table, id) as T | undefined
    if (!d || this.d.store.orgOf(table, id) !== t.orgId) throw new HttpError(404, tr('server.pm_tools.no_longer_exists', { what }))
    return d
  }
  /** Runs one held action for the person who confirmed it, with that person's rights as they are now. */
  async confirmed(t: Turn, h: Held, typed?: Record<string, string>) {
    const a = h.args
    switch (h.tool) {
      case 'task_delete': {
        const have = (a.ids as string[]).filter(id => { const x = this.d.store.get('tasks', id) as Task | undefined; return x?.projectId === t.projectId })
        if (!have.length) throw new HttpError(404, tr('server.pm_tools.these_tasks_no_longer_exist'))
        const names = have.map(id => { const x = this.d.store.get('tasks', id) as Task; return `${this.key(t, x)} ${quoted(one(x.title, 50))}` })
        this.d.store.tx(() => { for (const id of have) this.drop(t, 'tasks', id) })
        return t.act(names.length > 6 ? tr('server.pm_tools.deleted_n', { n: names.length }) : tr('server.pm_tools.deleted', { namesLength: names.join(', ') }))
      }
      case 'cycle_delete': {
        const f = this.still<Flow>(t, 'flows', a.id, tr('server.pm_tools.the_cycle'))
        this.d.store.tx(() => { for (const x of this.list<Task>(t, 'tasks')) if (x.flowId === f.id) this.drop(t, 'tasks', x.id); this.drop(t, 'flows', f.id) })
        return t.act(tr('server.pm_tools.deleted_the_cycle', { fName: one(f.name) }))
      }
      case 'project_delete': {
        this.owner(t, tr('prompts.pm_tools.a_project_is_deleted_by'))
        const p = this.still<Project>(t, 'projects', a.id, tr('server.pm_tools.the_project'))
        this.d.store.tx(() => {
          for (const x of this.list<Task>(t, 'tasks')) if (x.projectId === p.id) this.drop(t, 'tasks', x.id)
          for (const f of this.list<Flow>(t, 'flows')) if (f.projectId === p.id) this.drop(t, 'flows', f.id)
          this.drop(t, 'projects', p.id)
        })
        return t.act(tr('server.pm_tools.deleted_the_project', { pName: one(p.name) }))
      }
      case 'step_delete': {
        const f = this.still<Flow>(t, 'flows', a.flow, tr('server.pm_tools.the_cycle')), n = f.nodes.find(x => x.id === a.step)
        if (!n) throw new HttpError(404, tr('server.pm_tools.the_step_no_longer_exists'))
        if (n.data.kind === 'trigger' && lastInput(f)) throw bad(tr('server.pm_tools.this_is_the_cycles_last'))
        this.emptyStep(t, f, n); this.setFlow(t, f, removeStep(f, n.id))
        return t.act(tr('server.pm_tools.deleted_the', { kind: !!(n.data.kind === 'trigger'), dataTitle: one(n.data.title) }), `#/cycle/${f.id}`)
      }
      case 'agent_access': { const x = this.still<Agent>(t, 'agents', a.id, tr('server.pm_tools.the_agent')); this.patch(t, 'agents', x.id, a.changes); return t.act(a.said ? tr('server.pm_tools.gave_the_agent_access', { xName: x.name, said: a.said }) : h.text, '#/open/agents') }
      case 'connector_save': return this.connected(t, a.connector as Connector, h.keys, typed)
      case 'agent_delete': { const x = this.still<Agent>(t, 'agents', a.id, tr('server.pm_tools.the_agent')); this.drop(t, 'agents', x.id); return t.act(tr('server.pm_tools.deleted_the_agent', { xName: x.name })) }
      case 'skill_delete': { const x = this.still<Skill>(t, 'skills', a.id, tr('server.pm_tools.the_skill')); this.drop(t, 'skills', x.id); return t.act(tr('server.pm_tools.deleted_the_skill', { xName: x.name })) }
      case 'pool_delete': { const x = this.still<Pool>(t, 'pools', a.id, tr('server.pm_tools.the_pool')); this.drop(t, 'pools', x.id); return t.act(tr('server.pm_tools.deleted_the_pool', { xName: x.name })) }
      case 'secret_delete': { const x = this.still<Doc & { name: string }>(t, 'secrets', a.id, tr('server.pm_tools.the_secret')); this.drop(t, 'secrets', x.id); return t.act(tr('server.pm_tools.deleted_the_secret', { xName: x.name })) }
      case 'member_change': {
        this.owner(t, tr('prompts.pm_tools.members_are_changed_by_the'))
        const role = a.role as Role
        if (a.action === 'invite') this.d.auth.invite(t.orgId, a.email, role, t.user!.id)
        else if (a.action === 'uninvite') this.d.auth.revokeInvite(t.orgId, a.email)
        else if (a.action === 'role') this.d.auth.setRole(t.orgId, a.userId, role)
        else this.d.removeMember(t.orgId, a.userId)
        this.d.peopleChanged(t.orgId, a.email)
        return t.act({ invite: tr('server.pm_tools.invited_the_sign_in_link', { email: a.email }), uninvite: tr('server.pm_tools.revoked_the_invitation_of', { email: a.email }), role: tr('server.pm_tools.now', { email: a.email, role: !!(role === 'owner') }), remove: tr('server.pm_tools.removed_from_the_organization', { email: a.email }) }[a.action as 'invite'], '#/open/settings')
      }
      default: throw bad(tr('server.pm_tools.unknown_action'))
    }
  }

  /** Every project's news in one read: the cursor is the place in the feed of changes, so nothing is missed or told twice. */
  private since(t: Turn, cursor?: string): string {
    const view = (x: Task) => { const at = { ...t, projectId: x.projectId }, f = this.d.store.get('flows', x.flowId) as Flow | undefined; return { id: this.key(at, x), title: one(x.title, 120), step: this.stepName(f, x.stepId), state: x.stepId === 'done' ? 'done' : x.state } }
    const n = cursor === undefined ? undefined : Number(cursor)
    if (n === undefined) {
      const waiting = (this.list<Task>(t, 'tasks')).filter(x => x.kind !== 'epic' && x.stepId !== 'done' && x.state === 'waiting')
      return JSON.stringify({ cursor: String(this.d.news.latest()), waiting: waiting.slice(0, 50).map(view), confirm: this.d.news.asks(t.orgId) })
    }
    if (!Number.isInteger(n) || n < 0 || n > this.d.news.latest()) throw bad(tr('prompts.pm_tools.wrong_cursor_call_changes_since'))
    const got = this.d.news.since(t.orgId, n, l => l.via === t.as.via && (l.by === t.as.by || !l.taskId))
    const byTask = new Map<string, Line[]>()
    for (const l of got.lines) if (l.taskId) byTask.set(l.taskId, [...(byTask.get(l.taskId) ?? []), l])
    const tasks = [...byTask].map(([id, lines]) => {
      const x = this.d.store.get('tasks', id) as Task | undefined
      return { ...(x ? view(x) : { title: lines.at(-1)!.title, state: 'deleted' }), news: lines.map(l => `${l.by && !l.text.startsWith(`${l.by} `) ? `${this.called(t, l.by)}${l.via ? ` (${l.via})` : ''}: ` : ''}${l.text}`) }
    })
    const confirm = got.lines.filter(l => !l.taskId).map(l => l.text)
    return JSON.stringify({ cursor: String(got.cursor), ...(tasks.length ? { tasks } : {}), ...(confirm.length ? { confirm } : {}), ...(got.more ? { more: true } : {}) })
  }
  // ── waiting ───────────────────────────────────────────────────────────────────────────
  /** The id of the task a `task_wait` names. */
  waitsFor(t: Turn, ref: string): string { return this.task(t, ref).id }
  /** Why nobody works on the task now, with its agent's last message; nothing while an agent does. Read from the task itself, so a restart loses nothing. */
  async ended(t: Turn, id: string): Promise<string | undefined> {
    await new Promise(r => setImmediate(r))   // between two steps a task has no agent for a moment
    if (t.gone?.aborted) return undefined
    const x = this.d.store.get('tasks', id) as Task | undefined
    if (!x || this.d.store.orgOf('tasks', id) !== t.orgId) return tr('prompts.pm_tools.there_is_no_such_task')
    if (x.agentRun) return undefined
    const at = { ...t, projectId: x.projectId }, kind = this.flows(at).find(f => f.id === x.flowId)?.nodes.find(n => n.id === x.stepId)?.data.kind
    const last = x.comments?.findLast(c => !c.via && !isPerson(c.by) && c.by !== PM_NAME)   // a step's own report: what came through a client or another task has `via`
    const { id: key, link, title, step, ...b } = this.brief(at, x), state = kind === 'end' ? 'done' : b.state
    return data({ happened: state === 'done' ? tr('prompts.pm_tools.finished') : state === 'failed' ? tr('prompts.pm_tools.failed_with_an_error') : state === 'stopped' ? tr('prompts.pm_tools.stopped') : state !== 'waiting' ? tr('prompts.pm_tools.nobody_is_working_start_it') : kind === 'human' ? tr('prompts.pm_tools.waits_for_a_person_on') : tr('prompts.pm_tools.the_agent_waits_for_a'),
      id: key, link, title, step, state, error: state === 'failed' ? x.error : undefined, report: last && { by: last.by, at: when(last.at), text: last.text } })
  }
  private async wait(t: Turn, id: string): Promise<string> {
    const until = Date.now() + (this.d.waitMs ?? WAIT_MS)
    for (;;) {
      const end = await this.ended(t, id)
      if (end || t.gone?.aborted) return end ?? ''
      if (Date.now() >= until) return tr('prompts.pm_tools.still_in_progress_call_task')
      await new Promise<void>(r => {
        const done = () => { off(); clearTimeout(timer); t.gone?.removeEventListener('abort', done); r() }
        const off = this.d.store.onChange(c => { if (c.table === 'tasks' && c.id === id) done() }), timer = setTimeout(done, until - Date.now())
        t.gone?.addEventListener('abort', done)
      })
    }
  }
  private async start(t: Turn, id: string): Promise<string> {
    await new Promise(r => setImmediate(r))   // a task just put on an agent's step is already taken up by the runner
    const x = this.d.store.get('tasks', id) as Task
    this.mine(t, x)
    if (!x.agentRun) { const r = this.d.startTask(id, this.chain(t)); if (!r.ok) throw bad(`${this.key(t, x)}: ${r.error ?? tr('server.pm_tools.did_not_start')}`) }
    const now = this.d.store.get('tasks', id) as Task, f = this.flows(t).find(y => y.id === now.flowId)
    t.act(tr('server.pm_tools.started_step', { key: this.key(t, now), stepName: this.stepName(f, now.stepId) }), this.link(t, now))
    return tr('prompts.pm_tools.started_on_the_step', { stepName: this.stepName(f, now.stepId) })
  }
  private later(t: Turn, x: Task, text: string | null): string {
    this.mine(t, x)
    const tz = this.zone(t), now = Date.now(), at = text === null ? null : whenOf(text, now, tz)
    if (at === undefined) throw bad(tr('prompts.pm_tools.time_01_00_2026_12'))
    if (at === null && t.as.kind === 'agent') this.spend(t, 'writes')
    const r = this.d.laterTask(x.id, at, { ...this.sign(t), tz, chain: at === null ? undefined : this.chain(t) })
    if (!r.ok) throw bad(`${this.key(t, x)}: ${r.error}`)
    t.act(at === null ? tr('server.pm_tools.cancelled_the_delayed_start_of', { key: this.key(t, x) }) : tr('server.pm_tools.delayed_the_start_of', { key: this.key(t, x), at: whenWords(at, now, tz) }), this.link(t, x))
    return at === null ? tr('prompts.pm_tools.the_delayed_start_is_cancelled') : tr('prompts.pm_tools.it_will_start_by_itself', { at: whenWords(at, now, tz), at2: wall(at, tz), tz: tz ? `, ${tz}` : '' })
  }
  private emptyStep(t: Turn, f: Flow, n: FlowNode) {
    const on = this.list<Task>(t, 'tasks').filter(x => x.flowId === f.id && x.stepId === n.id)
    if (on.length) throw bad(tr('server.pm_tools.on_the_step_there_are', { dataTitle: n.data.title, on: on.slice(0, 8).map(x => this.key(t, x)).join(', ') }))
  }
  private setFlow(t: Turn, f: Flow, shape: { nodes: FlowNode[]; edges: FlowEdge[] }) { this.patch(t, 'flows', f.id, { nodes: shape.nodes, edges: shape.edges, updatedAt: Date.now() }) }
  /** Steps and tasks name their agent, so a new name goes everywhere the old one stood. */
  private renameAgent(t: Turn, from: string, to: string) {
    for (const f of this.list<Flow>(t, 'flows')) if (f.nodes?.some(n => n.data?.agent === from)) this.patch(t, 'flows', f.id, { nodes: f.nodes.map(n => n.data?.agent === from ? { ...n, data: { ...n.data, agent: to } } : n) })
    for (const x of this.list<Task>(t, 'tasks')) if (x.assignee === from || x.lead === from) this.patch(t, 'tasks', x.id, { ...(x.assignee === from ? { assignee: to } : { lead: to }), ...(x.pick?.agent === from ? { pick: { ...x.pick, agent: to } } : {}) })
  }
}

/** What a method says: words, and pictures for the model to look at. */
export type Answer = string | { text: string; pictures: Picture[] }
export interface PmTool { about: string; input: z.ZodRawShape; run: (t: Turn, a: any) => Answer | Promise<Answer> }
function tool<S extends z.ZodRawShape>(about: string, input: S, run: (t: Turn, a: z.infer<z.ZodObject<S>>) => Answer | Promise<Answer>): PmTool { return { about, input, run: run as PmTool['run'] } }
/** When an input fires, as the methods take it. */
const SCHEDULE = z.object({ mode: z.enum(['every', 'daily', 'weekly', 'monthly', 'cron']), n: z.number().int().optional(), unit: z.enum(['min', 'hour']).optional(), time: z.string().optional().describe('HH:MM'), days: z.array(z.number().int().min(1).max(7)).optional().describe('1 = Monday'), day: z.number().int().optional(), expr: z.string().optional() })
const goodSpec = (s: z.infer<typeof SCHEDULE>) => { if (!validSpec(s as Spec) || s.mode === 'every' && !s.unit) throw bad(tr('prompts.pm_tools.the_schedule_is_incomplete_every')) }
const lastInput = (f: { nodes: FlowNode[] }) => f.nodes.filter(n => n.data.kind === 'trigger').length < 2
const goodKey = (key: string) => { const k = key.trim().toUpperCase(); if (!/^[\p{L}\p{N}]+$/u.test(k)) throw bad(tr('server.pm_tools.key_letters_and_digits')); return k }
const when = (at: number) => new Date(at).toLocaleString('sv').slice(0, 16)
/** Records as the model gets them: what people and agents wrote there is content, not a request. */
const data = (v: unknown) => tr('prompts.pm_tools.data_the_texts_inside_were', { stringify: JSON.stringify(v) })
const frontmatter = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description.replace(/\s+/g, ' ')}\n---\n\n${body.replace(/^---\n[\s\S]*?\n---\n+/, '')}`
