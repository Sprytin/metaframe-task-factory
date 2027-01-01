import { tr } from './i18n.ts'
import Dexie, { type EntityTable } from 'dexie'

/*
 * TARGET STORAGE: everything must end up as plain folders, and this
 * IndexedDB is only a stand-in for the prototype. The hierarchy:
 *
 *   metaframe/                         top folder
 *     <org>/                           an organization
 *       skills/<skill>/SKILL.md        skills live at the org level, shared by its projects
 *       agents/<agent>.yaml
 *       subscriptions/, secrets/       (secrets stay in a secret store, the folder holds refs)
 *       projects/<project>/
 *         flows/<flow>.json            life cycles
 *         tasks/…
 *
 * Folders are the source of truth; a SQLite index may sit on top for the queue and search.
 */
import type { Edge, Node } from '@xyflow/react'
import type { Person } from './people'
import { freeName, nextKey, type Named } from './keys'
import type { Turn } from './queue'
import type { Ask } from './cycle'
import { fallbackModels, helperSub, type Level } from './models'
import { has, type CycleDraft, type Need } from './draft'
import { templateSkills } from './templates'
import { templateDraft, type CycleTemplate } from './cycle-templates'
import { defaultFlows, e, endStep, missingTemplates, n, newProject, serviceFlow, settle, skillDoc, templateAgents, uid, withEnd, type Channel, type StageData, type StageKind } from './new-project'
export { uid, withEnd, type Channel, type StageData, type StageKind }

/** Old kinds from earlier drafts; read as a step. */
export const normalizeKind = (k: string): StageKind => k === 'trigger' || k === 'human' || k === 'end' ? k : 'step'

export type Schedule = 'hourly' | 'nightly' | 'weekly' | 'monthly'
export const CHANNELS: Array<[Channel, string]> = [
  ['chat', tr('ui.task_panel.chat')], ['telegram', 'Telegram'], ['github', 'GitHub issue'],
  ['alert', tr('ui.task_panel.monitoring_alert')], ['cron', tr('ui.task_panel.on_schedule')], ['webhook', 'Webhook'],
]

export type SkillEdgeData = { skill?: string }

export type StageNode = Node<StageData, 'stage'>
export type SkillEdge = Edge<SkillEdgeData>

export interface Org {
  id: string; name: string; createdAt: number
  /** a small data: image in place of the letter; its owner's to change, like the name */
  photo?: string
  /** the one organization with sample tasks, stub secrets and made-up limits (src/tasks.ts openDemo); set when it is made */
  demo?: boolean
  /** deleted projects that had tasks: their keys and last numbers; only the server writes them */
  gone?: Named[]
  /** the runtime agents work on when nothing else is chosen; unset: this computer. Only the server writes it */
  runtime?: string
  /** the model that helps people in the interface: enrich a task, draft a skill or a cycle, the project manager */
  assistant?: { subscriptionId: string; model: string }
  /** the conversation with the organization's manager and what it follows, as a project has its own; only the server writes them */
  pm?: PmMessage[]
  watches?: PmWatch[]
}
export interface Project {
  id: string; orgId: string; name: string; createdAt: number; order?: number; key?: string; icon?: string
  /** keys it had before a rename, so old links find its tasks; only the server writes them */
  pastKeys?: string[]
  /** the highest task number given when a task was last deleted (nextKey in src/keys.ts) */
  lastKey?: number
  /** the project manager's standing conversation */
  pm?: PmMessage[]
  /** what the manager follows by itself; only the server writes it (server/pm-watch.ts) */
  watches?: PmWatch[]
  /** what every agent at work in the project gets after its own system prompt (server/runner.ts) */
  prompt?: string
}
export interface PmWatch { id: string; title: string; tasks: string[]; at?: number; until?: number; who: string }
/** A key a connector needs, set: «Секреты» have it already. */
export interface PmKey { name: string; title: string; where?: string; set?: boolean }
/** One message of the manager's chat; only the server writes them (server/pm.ts). */
export interface PmMessage {
  id: string; at: number; by: 'you' | 'pm'; who?: string; text: string; files?: Attached[]
  first?: boolean                         // the project's first task, from the onboarding: the server tells the manager what to do with it
  acts?: Array<{ text: string; link?: string }>                                            // what was done, with a link to the changed thing
  ask?: { items: string[]; state: 'open' | 'done' | 'cancelled'; until: number; from?: string; keys?: PmKey[] }   // what waits for «Подтвердить»; keys: a connector's, typed under it; from: an agent or an outside client asks, not the manager
  error?: string; busy?: boolean
  wait?: boolean                          // no runtime to answer from yet: it is answered by itself once there is one
  watch?: { id: string; title: string }   // said by itself: this watch woke it
}
export interface Flow {
  id: string
  projectId: string
  name: string
  fresh?: boolean                    // made by a person: no sample tasks are seeded into it
  icon?: string                      // a GLYPHS key; else guessed from the name
  color: string
  nodes: StageNode[]
  edges: SkillEdge[]
  updatedAt: number
  order?: number
  prompt?: string                    // what its agents get after their own prompt and the project's, never instead (server/runner.ts)
  columns?: string[]                 // the board's columns, left to right, when not as in the scheme; the look only, no task goes by it
  // how agents take its tasks, read through takes() (src/queue.ts)
  manual?: boolean                   // «Вручную»: the two below count; «По умолчанию» keeps them for later
  turn?: Turn[]                      // which rule decides first who goes next
  parallel?: number                  // how many of its tasks agents work at once; unset = as many as its pools give
  /** what each trigger card last did, by node id: written by the server only */
  inputs?: Record<string, { token?: string; lastAt?: number; lastTask?: string; note?: string; error?: string; channel?: string; repo?: string /* GitHub: the code it follows */ }>
}

export type Provider = 'anthropic' | 'openai' | 'google' | 'xai' | 'openrouter' | 'local'
export type Engine = 'claude-code' | 'codex' | 'antigravity' | 'opencode'
export const ENGINES: Array<[Engine, string]> = [['claude-code', 'Claude Code'], ['codex', 'Codex'], ['antigravity', 'Antigravity'], ['opencode', 'OpenCode']]

/** A named secret the platform injects into allowed agents as an env var. */
export interface Secret {
  id: string; orgId: string; name: string
  /** typed here and sent to the server, which seals it and never returns it: synced rows carry '' */
  value: string
  set?: boolean; tail?: string                      // server: a value is stored, and its last 4 characters
  scope: 'org' | 'project'; projectId?: string
  note?: string
  createdAt: number; order?: number; icon?: string
}

export type Thinking = Level

/**
 * An account an agent runs on. A 'plan' is an engine login (anthropic → Claude Code, openai → Codex) living in `configDir`
 * (CLAUDE_CONFIG_DIR / CODEX_HOME; empty = nobody has signed in yet, and nothing runs on it); an 'api' one is a key held in the org's
 * secrets under `secretName`. The server owns status, limits and usageAt: read from the login's own usage answer (no
 * model call) and from runs.
 */
export interface Subscription {
  id: string; orgId: string; name: string; provider: Provider
  kind: 'plan' | 'api'
  demo?: boolean                // the demo organization's: made-up limits, no login (the server takes it only there)
  plan?: string                 // Max 20x, Pro…, as the user names it
  models: string[]              // the engine's list (server/models.ts); src/models.ts fallback until it answers
  modelsFrom?: 'api' | 'cli' | 'fallback'; modelsAt?: number; modelsError?: string   // server-owned
  configDir?: string            // plan: the folder of its own login, set by the server at sign-in; empty = not signed in
  own?: boolean                 // plan: works under the sign-in of the program itself on the server's computer (server/programs.ts); the server keeps no login
  secretName?: string           // api: the secret holding the key, e.g. ANTHROPIC_API_KEY
  slots?: number                // how many agents set on it directly work at once; unset = 4 (src/queue.ts)
  note?: string                 // free text, e.g. the price the user pays
  limit5h?: number; limitWeek?: number   // percent left, as the account last reported it (unset = no data)
  reset5hAt?: number; resetWeekAt?: number           // when the limits refill
  limitWeekMins?: number                             // the long window's length when the account names it (a free ChatGPT plan: 30 days)
  usageAt?: number                                   // when the limits were measured
  usageError?: string                                // why the last read of the limits failed (server-written)
  refusal?: { reason: string; retryAt: number }
  accountKey?: string                                // a hash of the account behind the login (server-owned): one account is one subscription
  renewsAt?: number                                  // legacy, unused
  status?: 'connected' | 'attention' | 'expired'
  shared?: boolean                                   // whole org may use it, else personal
  createdAt: number; order?: number; icon?: string
}
/** Somebody has signed in to this plan, on the page or in the program itself. */
export const hasSignIn = (s: Pick<Subscription, 'configDir' | 'own'>) => !!s.configDir?.trim() || !!s.own

/** Another machine agents work on; written by the server only (server/runtimes.ts). */
export interface Runtime { id: string; orgId: string; name: string; host: string; os: string; engines: Array<{ engine: Exclude<Engine, 'opencode'>; version: string; login: boolean; plan?: string; skills?: string[]; mcp?: string[] /* what the person has there: names only */ }>; slots?: number; paused?: boolean; box?: boolean /* a container */; cloud?: boolean /* ours, made by the server (server/cloud.ts); no `root` yet: being made */; root?: string; noGit?: 'apt' | 'dnf' | 'apk' | 'zypper' | 'pacman' | 'xcode' | 'other' /* no Git there, and what installs it */; admin?: boolean /* the program is root there */; cpu?: number; online?: boolean; seenAt?: number; createdAt: number }
/** A smart pool: several subscriptions shared by agents under one routing policy. */
export interface Pool {
  id: string; orgId: string; name: string
  members: string[]                                   // subscription ids, in preference order
  strategy: 'most-left' | 'in-order'                  // evenly (most left first) or top to bottom
  slots: number                                       // parallel agent runs
  createdAt: number; order?: number; icon?: string
}

export interface Agent {
  id: string; orgId: string; name: string
  role?: string
  engine?: Engine
  /**
   * Where the agent runs: 'server' is the machine of this server, unset the
   * organization's default, anything else the id of a runtime.
   */
  environment?: string
  secrets?: string[]                                 // secret ids this agent may read
  lifetime?: 'static' | 'task'                       // static: one long session resumed; task (default): one session per task across its steps
  subscriptionId?: string; model: string; thinking: Thinking
  fallbackModel?: string
  skills: string[]; mcp: string[]
  tools?: string[]                                   // the engine's tools a person left it; none named = all of them, a new one too
  permissions?: 'read-only' | 'ask' | 'auto' | 'bypass'
  isolation?: 'none' | 'worktree' | 'container'
  memory?: { project: boolean; own: boolean }
  contextOff?: string[]                              // context items left out: 'rules:AGENTS.md', 'skill:/x', 'tool:Bash', 'mcp:github.pr_create', 'task:thread'
  limitsOn?: boolean                                 // per-task limits switched on; unset = on; a limit with no number is none
  maxTurns?: number
  budgetUsd?: number                                 // per task
  timeoutMin?: number
  systemPrompt: string
  createdAt: number
  order?: number
  icon?: string        // glyph key from icons.tsx
}

export const ALL_TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'Task', 'NotebookEdit']
export const ALL_SKILLS = ['market-research', 'customer-research', 'competitive-brief', 'pricing', 'launch', 'cohort-analysis', 'simplify', 'improve', 'check', 'ab-testing', 'security-review', 'ship', 'frontend-design', 'implement', 'gc']

/** A project's housekeeping agent run on a schedule (garbage collection, refactoring…). */
export interface ServiceAgent {
  id: string; projectId: string; name: string; agent: string
  schedule: Schedule
  instruction: string; enabled: boolean; createdAt: number
}

/** A task moving through a cycle: it sits on one step (node id) or is done. */
export interface Task {
  stepTime?: import('./stepTime').StepTime
  spent?: import('./stepTime').Spent
  id: string; projectId: string; flowId: string
  key: number                        // short human number, per project
  kind?: 'epic' | 'story' | 'task'   // legacy; since v17 every task is just a task
  parentId?: string                  // a task's parent task; any depth
  order?: number                     // hand order within its step, set by dropping between cards («Вручную»)
  autoClose?: boolean                // finish this parent when all its children are finished
  fixes?: string                     // the finished task whose breakage this one repairs (src/metrics.ts)
  title: string; description?: string
  summary?: string                   // a short plain retelling for a person, shown over the description written for agents
  checklist?: Array<{ text: string; done?: boolean }>   // the parts of a large task, kept by its agent, who makes no subtasks
  files?: Attached[]                 // the description's files; the bytes are on the server (server/files.ts)
  /** the code it is about, found by its agent or chosen by a person: a folder on the server or a git URL */
  repo?: string
  stepId: string                     // node id, or 'done'
  runtime?: string                   // where this task alone is worked: 'server' (this computer) or a runtime's id; unset = as its agent
  assignee?: string                  // who does it now: an agent's name (works every step that is not pinned), or a person's user id (people.ts); unset = the step's agent
  lead?: string                      // the agent chosen on the task, while a person is the assignee (people.ts `leadOf`)
  pick?: import('./people').Pick     // how its executor works this task: the level of thinking, a hint, and why this one; holds while that agent leads it (people.ts `pickOf`)
  state: 'queued' | 'running' | 'waiting' | 'failed' | 'stopped'   // stopped: a person pressed «Стоп», the task stays on its step
  error?: string   // why the last run failed, set with state 'failed'
  priority: 'low' | 'normal' | 'high' | 'urgent'
  costUsd: number
  priceUnknown?: boolean
  workMin?: number                   // agent time spent
  limitPct?: number; weekPct?: number   // its own share of the subscription's 5-hour and week limits, an estimate (server/plan-share.ts); unset = not measured
  tokens?: number                    // tokens spent
  log?: Array<{ at: number; text: string; by?: string; via?: string; for?: string; whom?: string }>   // what happened, newest last; by: an agent's name or a person's id; via: the person's token or the agent's task it came through; for: whom the manager acted for; whom: the one the line is about, shown by their name as it is now
  comments?: TaskComment[]           // the thread agents and people talk in; agents never message each other directly
  sample?: boolean                   // a generated example: no agent runs it, its audit and PR are made up
  chain?: number                     // how many starts by agents led here; a person's start clears it (server-owned)
  chosenAt?: string                  // the step whose agent chose the executor; returned work passes it again (server-owned)
  returnTo?: string                  // returned work on its way through that step: the step it goes to after it (server-owned)
  came?: Record<string, number>      // when it first queued on each step: its turn there stays its own (server-owned)
  back?: { step: string; asks?: boolean }   // on «На мне»: the step it came from; asks: its agent waits for an answer (server-owned)
  look?: string                      // what a person should look at, said by the agent that sent it to «Посмотреть» (server-written)
  startAt?: import('./start-at').StartAt   // put off: it starts by itself then (server-owned)
  hold?: boolean                     // waits for a person to move it before any agent starts (agents' tasks, imported tasks)
  source?: { channel: Channel; trigger: string; ref?: string; url?: string; chat?: string; from?: string }   // where it came from, when not a person (server-owned)
  outside?: string                   // made by an agent working on a stranger's text: the card that text came by (server-owned)
  agentRun?: { step: string; status: 'queued' | 'running'; runId?: string; runtimeId?: string; retries?: number; why?: string
    first?: true   // a person interrupted its run and it goes on at once, before the whole queue (server-owned)
    turn?: number   // put in its turn by hand: these go before the rest, the lower first (server-owned)
    call?: { agent: string; comment: string }   // an agent called in the thread answers; the task stays on its step
    /** why a queued run has not started yet: no account free (limits, key) or no free place in its pool (server-owned) */
    wait?: { kind: 'account' | 'slots'; note: string; reason?: 'login' | 'key' | 'limit' | 'unset' | 'engine' | 'slots' | 'sub' | 'cycle' | 'server' | 'offline' | 'paused' | 'gone' | 'nogit' | 'noengine' | 'nologin' | 'runtime' | 'noserver' | 'none' | 'cloud'; agent?: string; subId?: string; until?: number; poolId?: string; subIds?: string[]; runtimeId?: string; runtime?: string; at: number
      busy?: number; of?: number; place?: number /* 'slots': how many work, the number they may be, and its turn among those waiting for the same number */ } }   // the server's run owed or going (server-owned)
  calls?: Array<{ agent: string; comment: string }>   // agents called in the thread who answer once the task is free (server-written)
  createdAt: number; updatedAt: number
}

/** One message in a task's thread: who wrote it, whom it addresses (a person by id, an agent by name), and what it answers. */
export interface TaskComment { id: string; at: number; by: string; via?: string; for?: string; to?: string; replyTo?: string; thread?: string /* the message whose thread it is in */; text: string; files?: Attached[]; ask?: Ask[] /* an agent's questions, with their answers */; gone?: boolean }   // gone: only on its way to the server, it takes the message out
/** A file of a description or a message. `type` only for pictures and videos the server knew by their bytes; `frames`: how many pictures of a video an agent gets. */
export interface Attached { id: string; name: string; size: number; type?: string; w?: number; h?: number; frames?: number }

/** A skill: a folder at the org level holding SKILL.md (frontmatter + body). */
export interface Skill { id: string; orgId: string; name: string; description: string; body: string; createdAt: number; order?: number; icon?: string }

/** An org's MCP connector; the server connects it and fills status, server and methods from tools/list. */
export interface ConnectorMethod { name: string; about: string; tokens: number; args: string; writes?: boolean; who?: Array<'agent' | 'pm' | 'client'>; whole?: boolean; asks?: boolean }   // who…: only our own server's, see server/sdlc-mcp.ts
export interface Connector {
  id: string; orgId: string; name: string; about?: string
  transport: 'stdio' | 'http'
  command?: string; args?: string[]; url?: string
  env?: Record<string, string>; headers?: Record<string, string>   // values may be `secret:NAME`
  builtin?: boolean
  status?: 'new' | 'connecting' | 'connected' | 'error'
  error?: string; checkedAt?: number
  server?: { name?: string; version?: string }
  methods?: ConnectorMethod[]
  agent?: Array<{ name: string; tokens: number }>   // only our own server: what stands in every agent's context
  createdAt: number; order?: number; icon?: string
}

/** One run of an agent on a task's step, written by the server's runner; src/sessions.ts puts the runs of one session together. */
export interface RunDoc {
  id: string; orgId: string; taskId: string; flowId: string; stepId: string; agent: string; step: string; engine?: string
  status: 'ok' | 'running' | 'returned' | 'failed' | 'stopped'; error?: string; excused?: import('./sessions').Excused; summary?: string; call?: boolean /* an answer in the thread, not the step's work */; waiting?: boolean /* its question waits for the answer */
  config: { model: string; thinking: string; permissions: string; environment: string; lifetime: string; systemPrompt: string; tools: string[]; whole?: boolean /* every tool of the engine, `tools` is empty */; mcp: string[]; skills: string[]; off: string[]; sandbox?: string }
  entries: Array<{ at: number; why: string; took?: string[] /* the thread messages its prompt carried, and those it read at work */; read?: Record<string, number> /* when it read the latter */; told?: string /* src/told.ts */; news?: boolean; thinking?: string /* the level this call worked at */ }>
  turns: import('./sessions').Turn[]
  startedAt: number; endedAt?: number; usd?: number; sessionId?: string; resumes?: string /* the session it continues, from its start */; after?: string; fresh?: boolean
  subscriptionId?: string                            // the subscription that served this run
  limitPct?: number; weekPct?: number                // as on the task
}

export const db = new Dexie('metaframe-sdlc') as Dexie & {
  runs: EntityTable<RunDoc, 'id'>
  connectors: EntityTable<Connector, 'id'>
  people: EntityTable<Person, 'id'>
  runtimes: EntityTable<Runtime, 'id'>
  skills: EntityTable<Skill, 'id'>
  service: EntityTable<ServiceAgent, 'id'>
  tasks: EntityTable<Task, 'id'>
  orgs: EntityTable<Org, 'id'>
  projects: EntityTable<Project, 'id'>
  flows: EntityTable<Flow, 'id'>
  subscriptions: EntityTable<Subscription, 'id'>
  pools: EntityTable<Pool, 'id'>
  agents: EntityTable<Agent, 'id'>
  secrets: EntityTable<Secret, 'id'>
}

db.version(1).stores({
  orgs: 'id, createdAt',
  projects: 'id, orgId, createdAt',
  flows: 'id, projectId, updatedAt',
})
const H = 3600_000, D = 24 * H
function mockDates(i: number): Pick<Subscription, 'reset5hAt' | 'resetWeekAt' | 'renewsAt'> {
  const now = Date.now()
  return { reset5hAt: now + (1 + i) * H + 20 * 60_000, resetWeekAt: now + (2 + i * 2) * D, renewsAt: now + (12 + i * 9) * D }
}
// i18n:off old browser databases: the words their upgrades look for
// Skill names lose their leading slash: agents' skills and the skill of each step and edge.
const unslash = (x?: string) => x?.replace(/^\//, '')
// who the organizations' people are: name and photo by user id, written by the server only (people.ts)
// the running runs by their status: a run's every update would read all of them, 35 MB, otherwise
db.version(22).stores({ runs: 'id, taskId, orgId, status' })
db.version(21).stores({ runtimes: 'id, orgId, createdAt' })
db.version(20).stores({ people: 'id, orgId' })
// the server's tables: agent runs and MCP connectors (synced, see sync.ts)
db.version(19).stores({ runs: 'id, taskId, orgId', connectors: 'id, orgId, createdAt' })
db.version(18).stores({}).upgrade(async tx => {
  await tx.table<Agent>('agents').toCollection().modify(a => { a.skills = (a.skills ?? []).map(x => unslash(x)!) })
  await tx.table<Flow>('flows').toCollection().modify(f => {
    for (const n of f.nodes as Array<{ data?: { skill?: string } }>) if (n.data?.skill) n.data.skill = unslash(n.data.skill)
    for (const e of f.edges as Array<{ data?: { skill?: string } }>) if (e.data?.skill) e.data.skill = unslash(e.data.skill)
  })
})
db.version(17).stores({}).upgrade(async tx => {
  const flows = await tx.table<Flow>('flows').toArray()
  const tasks = tx.table<Task>('tasks')
  for (const f of flows) {
    const list = await tasks.where('flowId').equals(f.id).toArray()
    if (list.some(t => t.kind)) await tasks.bulkPut(flatten(f, list))
  }
})
db.version(16).stores({}).upgrade(async tx => {
  await tx.table<Flow>('flows').toCollection().modify(f => { const g = withEnd(f); f.nodes = g.nodes; f.edges = g.edges })
})
db.version(15).stores({}).upgrade(async tx => {
  // Design pass 2026-12-10: one language in the interface; English step names from the seeds become Russian.
  const names: Record<string, string> = { 'Todo': 'К работе', 'In progress': 'В работе', 'Check': 'Проверка', 'Done': 'Готово', 'Input': 'Входящие', 'Go / No-go': 'Делаем или нет' }
  await tx.table<Flow>('flows').toCollection().modify(f => {
    for (const n of f.nodes) {
      if (names[n.data.title]) n.data.title = names[n.data.title]
      if (n.data.subtitle === 'Ты решаешь, идём ли дальше') n.data.subtitle = 'Вы решаете, идти ли дальше'
      if (n.data.subtitle === 'Выкатка и всё, что после') n.data.subtitle = 'Выпуск и всё, что после'
    }
  })
})
db.version(14).stores({ tasks: 'id, flowId, projectId, parentId, updatedAt' }).upgrade(async tx => {
  // tasks can form a hierarchy (epic → story → subtask). Give existing mock tasks one.
  const tasks = tx.table<Task>('tasks')
  for (const f of await tx.table<Flow>('flows').toArray()) {
    const list = await tasks.where('flowId').equals(f.id).toArray()
    if (list.length) await tasks.bulkPut(withHierarchy(f, list))
  }
})
db.version(12).stores({}).upgrade(async tx => {
  // a generic constructor, nothing specific to our voice system.
  await tx.table<Flow>('flows').toCollection().modify(f => {
    for (const n of f.nodes) if ((n.data.channel as string) === 'voice') { n.data.channel = 'chat'; if (n.data.subtitle === 'Идея голосом') n.data.subtitle = 'Идея' }
  })
  const rename: Record<string, string> = {
    'Барж-ин быстрее 300 мс': 'Вход через Google', 'Кеш префикса для шотов': 'Экспорт отчёта в PDF',
    'Экран подписок: лимиты': 'Пагинация в списке заказов', 'Ретраи без выжженного лимита': 'Падает оплата на iOS',
    'Голос: латентность первого слова': 'Тёмная тема', 'Тёмная тема в админке': 'Уведомления на почту',
    'Голосовой ассистент для стоматологий': 'Онлайн-запись для стоматологий', 'Рефакторинг: очередь TTS': 'Рефакторинг: модуль оплаты',
  }
  await tx.table<Task>('tasks').toCollection().modify(t => { if (rename[t.title]) t.title = rename[t.title] })
  await tx.table('pools').toCollection().modify((p: Record<string, unknown>) => { delete p.reservePct })
})
db.version(13).stores({}).upgrade(async tx => {
  await tx.table('pools').toCollection().modify((p: Record<string, unknown>) => { delete p.heavyAtNight; if (p.strategy === 'cheapest') p.strategy = 'in-order' })
})
db.version(11).stores({ pools: 'id, orgId, createdAt' }).upgrade(async tx => {
  for (const org of await tx.table<Org>('orgs').toArray()) {
    const subs = await tx.table<Subscription>('subscriptions').where('orgId').equals(org.id).sortBy('createdAt')
    await tx.table('pools').bulkAdd(seedPools(org.id, subs))
  }
})
db.version(10).stores({ tasks: 'id, flowId, projectId, updatedAt' })
db.version(9).stores({}).upgrade(async tx => {
  // no separate service agents; one «Сервисный цикл» among the life cycles.
  const flows = tx.table<Flow>('flows')
  for (const p of await tx.table<Project>('projects').toArray())
    if (!await flows.where('projectId').equals(p.id).filter(f => f.name === serviceFlow().name).count())
      await flows.add({ ...withEnd(serviceFlow()), id: uid(), projectId: p.id, updatedAt: Date.now() })
  await tx.table('service').clear()
})
db.version(8).stores({ service: 'id, projectId, createdAt' }).upgrade(async tx => {
  for (const p of await tx.table<Project>('projects').toArray()) await seedService(p.id, tx.table('service'))
})
db.version(7).stores({ skills: 'id, orgId, createdAt' }).upgrade(async tx => {
  for (const org of await tx.table<Org>('orgs').toArray()) await seedSkills(org.id, tx.table('skills'))
})
db.version(6).stores({}).upgrade(async tx => {
  const agents = tx.table<Agent>('agents'), subs = tx.table<Subscription>('subscriptions')
  for (const org of await tx.table<Org>('orgs').toArray()) {
    const own = await subs.where('orgId').equals(org.id).toArray()
    const have = new Set((await agents.where('orgId').equals(org.id).toArray()).map(a => a.name))
    await agents.bulkAdd(businessAgents(org.id, own).filter(a => !have.has(a.name)))
  }
  const flows = tx.table<Flow>('flows')
  for (const p of await tx.table<Project>('projects').toArray()) {
    if (!await flows.where('projectId').equals(p.id).filter(f => f.name === BUSINESS_FLOW.name).count())
      await flows.add({ ...withEnd(structuredClone(BUSINESS_FLOW)), id: uid(), projectId: p.id, updatedAt: Date.now() })
  }
})
db.version(5).stores({}).upgrade(async tx => {
  let i = 0
  await tx.table<Subscription>('subscriptions').toCollection().modify(s => { Object.assign(s, s.kind === 'api' ? { renewsAt: mockDates(i).renewsAt } : mockDates(i)); i++ })
})
db.version(4).stores({ secrets: 'id, orgId, createdAt' }).upgrade(async tx => {
  for (const org of await tx.table<Org>('orgs').toArray()) await seedSecrets(org.id, tx.table('secrets'))
})
db.version(3).stores({}).upgrade(async tx => {
  // keep one life cycle while designing.
  await tx.table<Flow>('flows').filter(f => f.name !== 'Разработка').delete()
})
db.version(2).stores({
  subscriptions: 'id, orgId, createdAt',
  agents: 'id, orgId, createdAt',
}).upgrade(async tx => {
  for (const org of await tx.table<Org>('orgs').toArray()) await seedOrgResources(org.id, tx.table('subscriptions'), tx.table('agents'))
// i18n:on
})

export const PROVIDERS: Record<Provider, { label: string; color: string }> = {
  anthropic:  { label: 'Anthropic',  color: '#d97757' },
  openai:     { label: 'OpenAI',     color: '#10a37f' },
  google:     { label: 'Google',     color: '#4285f4' },
  xai:        { label: 'xAI',        color: '#8e8e93' },
  openrouter: { label: 'OpenRouter', color: '#8b5cf6' },
  local:      { label: tr('ui.db.local'),   color: '#a1a1aa' },
}

// i18n:off the demo organization
function seedPools(orgId: string, subs: Subscription[]): Pool[] {
  const plans = subs.filter(s => s.kind === 'plan').map(s => s.id)
  const api = subs.filter(s => s.kind === 'api').map(s => s.id)
  const now = Date.now()
  return [
    { id: uid(), orgId, name: 'Основной', members: plans, strategy: 'most-left', slots: 4, createdAt: now },
    ...(api.length ? [{ id: uid(), orgId, name: 'Дешёвый', members: api, strategy: 'in-order' as const, slots: 8, createdAt: now + 1 }] : []),
  ]
}

async function seedService(projectId: string, service = db.service) {
  const now = Date.now()
  await service.bulkAdd([
    { id: uid(), projectId, name: 'Сборщик мусора', agent: 'ops', schedule: 'nightly', enabled: true, createdAt: now,
      instruction: 'Найди мёртвый код, старые ветки и задачи старше месяца. Удали или заведи задачу на удаление.' },
    { id: uid(), projectId, name: 'Рефакторинг', agent: 'dev', schedule: 'weekly', enabled: true, createdAt: now + 1,
      instruction: 'Найди самое запутанное место за неделю и упрости его без изменения поведения. Тесты должны остаться зелёными.' },
  ])
}
// i18n:on

// i18n:off the demo organization
/** Placeholder playbooks of the business cycle's agents (the demo organization only). */
const BUSINESS_SKILLS: Array<[string, string, string]> = [
  ['market-research', 'Рынок: размер, рост, конкуренты, тренды, с источниками', 'Оцени рынок сверху вниз и снизу вверх…'],
  ['customer-research', 'Интервью клиентов: скрипт, боли, цитаты', 'Не спрашивай про будущее, спрашивай про прошлое поведение…'],
  ['pricing', 'Модель цены и упаковка тарифов', 'Цена от ценности для сегмента, не от себестоимости…'],
  ['launch', 'Лендинг, оплата и первые пользователи', 'Одна страница, одно действие…'],
  ['cohort-analysis', 'Когорты: удержание и выручка по неделям', 'Разбей пользователей по неделе прихода…'],
]
async function seedSkills(orgId: string, skills = db.skills) {
  const now = Date.now()
  const have = new Set((await skills.where('orgId').equals(orgId).toArray()).map(s => s.name))
  await skills.bulkAdd(templateSkills().filter(t => !have.has(t.name)).map((t, i) => skillDoc(orgId, t.name, t.description, t.body, now + i)))
}
async function seedBusinessSkills(orgId: string) {
  const now = Date.now()
  const have = new Set((await db.skills.where('orgId').equals(orgId).toArray()).map(s => s.name))
  await db.skills.bulkAdd(BUSINESS_SKILLS.filter(([n]) => !have.has(n)).map(([n, d, b], i) => skillDoc(orgId, n, d, `# ${n}\n\n${b}`, now + i)))
}

export async function seedSecrets(orgId: string, secrets = db.secrets) {
  const now = Date.now()
  await secrets.bulkAdd([
    { id: uid(), orgId, name: 'GITHUB_TOKEN', value: 'ghp_mock000000000000000000000000', scope: 'org', note: 'Пуш и PR', createdAt: now },
    { id: uid(), orgId, name: 'SENTRY_AUTH_TOKEN', value: 'sntrys_mock0000000000', scope: 'org', note: 'Алерты для мониторинга', createdAt: now + 1 },
    { id: uid(), orgId, name: 'DATABASE_URL', value: 'postgres://mock@localhost/app', scope: 'project', note: 'Стейджинг', createdAt: now + 2 },
  ])
}

async function seedOrgResources(orgId: string, subs = db.subscriptions, agents = db.agents, demo = false) {
  const now = Date.now(), H = 3600_000
  const shown = (limit5h: number, limitWeek: number) => ({ demo, limit5h, limitWeek, reset5hAt: now + 3 * H, resetWeekAt: now + 96 * H, usageAt: now })
  // only the demo has subscriptions from the start; a person connects their own, and the server gives the first one to the agents (server/first-sub.ts)
  const made: Subscription[] = demo ? [
    { id: uid(), orgId, name: 'Claude', provider: 'anthropic', kind: 'plan', models: fallbackModels('anthropic'), createdAt: now, ...shown(62, 41) },
    { id: uid(), orgId, name: 'ChatGPT', provider: 'openai', kind: 'plan', models: fallbackModels('openai'), createdAt: now + 1, ...shown(88, 73) },
  ] : []
  await subs.bulkAdd(made)
  await agents.bulkAdd(templateAgents(orgId, made, now))
}


/** Idea to launch, same three kinds of cards. */
export const BUSINESS_FLOW: Pick<Flow, 'name' | 'color' | 'nodes' | 'edges'> = {
  name: 'Бизнес: от идеи до запуска', color: '#10b981',
  nodes: [
    n('in', 0, 0, { kind: 'trigger', title: 'Входящие', channel: 'chat', subtitle: 'Идея' }),
    n('market', 300, 0, { kind: 'step', title: 'Ресёрч рынка', subtitle: 'Размер, конкуренты, тренды', agent: 'researcher', skill: 'market-research',
      prompt: 'Оцени рынок: размер, рост, конкуренты, тренды. Отчёт с источниками.' }),
    n('interviews', 600, 0, { kind: 'step', title: 'Интервью клиентов', subtitle: 'Боли и цитаты', agent: 'researcher', skill: 'customer-research',
      prompt: 'Скрипт интервью, 10 респондентов, сведи боли и прямые цитаты.' }),
    n('offer', 900, 0, { kind: 'step', title: 'Оффер и цена', subtitle: 'Сегмент, ценность, модель цены', agent: 'strategist', skill: 'pricing',
      prompt: 'Сформулируй ценностное предложение для одного сегмента и модель цены.' }),
    n('go', 1200, 0, { kind: 'human', title: 'Делаем или нет', subtitle: 'Вы решаете, идти ли дальше' }),
    n('spec', 0, 240, { kind: 'step', title: 'Спека MVP', subtitle: 'Минимум, который проверит гипотезу', agent: 'dev',
      prompt: 'Опиши MVP на одну страницу: зачем он человеку, что он увидит, чего не делаем, в каком порядке.' }),
    n('build', 300, 240, { kind: 'step', title: 'Сборка MVP', subtitle: 'Пилим по спеке', agent: 'dev', skill: 'frontend-design' }),
    n('check', 600, 240, { kind: 'step', title: 'Проверка', subtitle: 'Независимый агент сверяет со спекой', agent: 'checker', skill: 'check', pinned: true }),
    n('launch', 900, 240, { kind: 'step', title: 'Лендинг и запуск', subtitle: 'Страница, оплата, первый трафик', agent: 'marketer', skill: 'launch' }),
    n('metrics', 1200, 240, { kind: 'step', title: 'Метрики', subtitle: 'Конверсия, удержание, выручка', agent: 'analyst', skill: 'cohort-analysis' }),
    n('decide', 1500, 240, { kind: 'human', title: 'Масштаб или пивот', subtitle: 'Ты решаешь по цифрам' }),
  ],
  edges: [e('in', 'market'), e('market', 'interviews'), e('interviews', 'offer'), e('offer', 'go'), e('go', 'spec'),
    e('spec', 'build'), e('build', 'check'), e('check', 'launch'), e('launch', 'metrics'), e('metrics', 'decide')],
}

function businessAgents(orgId: string, subs: Subscription[]): Agent[] {
  const now = Date.now(), on = (model: string) => settle(subs, { engine: 'claude-code', model })
  const base = { orgId, thinking: 'medium' as Thinking, mcp: ['metaframe'], lifetime: 'task' as const,
    permissions: 'auto' as const, isolation: 'worktree' as const,
    memory: { project: true, own: true } }
  return [
    { ...base, id: uid(), name: 'researcher', ...on('claude-sonnet-5-5'), skills: ['market-research', 'customer-research', 'competitive-brief'],
      systemPrompt: 'Ты исследователь рынка. Только факты с источниками.', createdAt: now + 10 },
    { ...base, id: uid(), name: 'strategist', ...on('claude-opus-5-6'), skills: ['pricing'],
      systemPrompt: 'Ты продуктовый стратег. Один сегмент, одна боль, ясный оффер.', createdAt: now + 11 },
    { ...base, id: uid(), name: 'marketer', ...on('claude-sonnet-5-5'), skills: ['launch'],
      systemPrompt: 'Ты маркетолог запуска. Лендинг, оплата, первые пользователи.', createdAt: now + 12 },
    { ...base, id: uid(), name: 'analyst', ...on('claude-sonnet-5-5'), skills: ['cohort-analysis'],
      systemPrompt: 'Ты аналитик. Считай конверсию, удержание и выручку, делай вывод.', createdAt: now + 13 },
  ]
}

// i18n:on
/**
 * Epics and stories become plain tasks. A former epic was never on a step, so it goes to
 * the step of its least advanced child, or to «done» when every child is done.
 */
export function flatten(flow: Pick<Flow, 'nodes'>, list: Task[]): Task[] {
  const order = [...flow.nodes].sort((a, b) => a.position.x - b.position.x).map(n => n.id)
  const rank = (id: string) => id === 'done' ? 1e9 : Math.max(0, order.indexOf(id))
  const out = list.map(t => ({ ...t }))
  const kidsOf = (id: string): Task[] => out.filter(t => t.parentId === id).flatMap(k => [k, ...kidsOf(k.id)])
  for (const t of out) {
    if (t.kind === 'epic' || !t.stepId) {
      const steps = kidsOf(t.id).filter(k => k.kind !== 'epic' && k.stepId).map(k => k.stepId)
      t.stepId = steps.length ? steps.sort((a, b) => rank(a) - rank(b))[0] : order.find(id => flow.nodes.find(n => n.id === id)?.data.kind === 'step') ?? 'done'
    }
  }
  for (const t of out) delete t.kind
  return out
}

// i18n:off the demo organization
/** Group a flow's mock tasks under parent tasks by title, adding the parents and a couple of subtasks. */
export function withHierarchy(flow: Pick<Flow, 'id' | 'projectId' | 'name' | 'nodes'>, list: Task[]): Task[] {
  if (list.some(t => t.parentId)) return list
  const plan: Record<string, Array<[string, string[]]>> = {
    'Разработка': [
      ['Оплата и вход', ['Вход через Google', 'Падает оплата на iOS', 'Пагинация в списке заказов']],
      ['Уведомления', ['Уведомления на почту', 'Логи агента в реальном времени']],
    ],
    'Бизнес: от идеи до запуска': [['Новые направления', ['Кофейня с подпиской', 'Онлайн-запись для стоматологий', 'Курс по геймдизайну']]],
  }
  const groups = plan[flow.name]
  if (!groups) return list
  const now = Date.now()
  let key = list.reduce((m, t) => Math.max(m, t.key), 0)
  const out: Task[] = list.map(t => ({ ...t, kind: t.kind ?? 'task' }))
  for (const [epicTitle, titles] of groups) {
    const epic: Task = { id: uid(), projectId: flow.projectId, flowId: flow.id, key: ++key, kind: 'epic', title: epicTitle, stepId: '',
      state: 'queued', priority: 'normal', costUsd: 0, createdAt: now - 7 * 86400_000, updatedAt: now - 3600_000, sample: true }
    out.push(epic)
    for (const t of out) if (titles.includes(t.title)) { t.parentId = epic.id; t.kind = 'story' }
  }
  // two subtasks under the email story, so the third level shows up
  const story = out.find(t => t.title === 'Уведомления на почту')
  const first = flow.nodes.find(n => n.data.kind === 'step')
  if (story && first) for (const [i, title] of ['Шаблон письма', 'Отписка в один клик'].entries())
    out.push({ id: uid(), projectId: flow.projectId, flowId: flow.id, key: ++key, kind: 'task', parentId: story.id, title,
      stepId: i === 0 ? 'done' : first.id, state: 'queued', priority: 'normal', costUsd: i === 0 ? 0.4 : 0, createdAt: now - 86400_000, updatedAt: now - (i + 1) * 3600_000, sample: true })
  return flatten(flow, out)
}
// i18n:on

export async function createOrg(name: string, demo = false) {
  const org: Org = { id: uid(), name, createdAt: Date.now(), ...(demo ? { demo } : {}) }
  await db.transaction('rw', [db.orgs, db.subscriptions, db.agents, db.skills, db.pools], async () => {
    await db.orgs.add(org)
    // a clean start: template agents and skills; no subscriptions nobody connected, no placeholder secrets, no samples
    await seedOrgResources(org.id, db.subscriptions, db.agents, demo)
    if (demo) await db.pools.bulkAdd(seedPools(org.id, await db.subscriptions.where('orgId').equals(org.id).sortBy('createdAt')))
    await seedSkills(org.id)
  })
  return org
}

/** «Новый проект»; the manager's `project_create` makes the same one on the server (src/new-project.ts). */
export async function createProject(orgId: string, name: string) {
  const { project, flows } = newProject(orgId, name)
  await db.transaction('rw', [db.projects, db.flows, db.agents, db.subscriptions, db.skills], async () => {
    await addTemplateAgents(orgId)
    await db.projects.add(project)
    await db.flows.bulkAdd(flows)
  })
  return project
}

/** A template cycle added to a project, under the name a person gave it (its agents and skills are the org's templates). */
export async function createFlowFromTemplate(projectId: string, template: 'development' | 'service', name?: string) {
  const t = template === 'service' ? serviceFlow() : defaultFlows()[0]
  const flow: Flow = { ...withEnd(t), name: name?.trim() || t.name, id: uid(), projectId, updatedAt: Date.now() }
  await db.transaction('rw', [db.projects, db.flows, db.agents, db.subscriptions, db.skills], async () => {
    const orgId = (await db.projects.get(projectId))?.orgId
    if (orgId) await addTemplateAgents(orgId)
    await db.flows.add(flow)
  })
  return flow
}

/**
 * An org made before the template changed gets the template agents and skills it lacks when a person adds a template
 * cycle or project, so the new cycle's steps have their agents; agents it already has, and its old cycles, stay as they are.
 */
async function addTemplateAgents(orgId: string) {
  const { agents, skills } = missingTemplates(orgId, { agents: await db.agents.where('orgId').equals(orgId).toArray(),
    skills: await db.skills.where('orgId').equals(orgId).toArray(), subs: await db.subscriptions.where('orgId').equals(orgId).toArray() })
  await db.agents.bulkAdd(agents)
  await db.skills.bulkAdd(skills)
}

/** A cycle from the template store (src/cycle-templates.ts) with the agents its steps name: all of it or nothing. */
export async function createFromStore(orgId: string, projectId: string, t: CycleTemplate, name: string): Promise<Flow> {
  if (t.scheme) return createFlowFromTemplate(projectId, t.scheme, name)
  return db.transaction('rw', [db.flows, db.agents, db.skills, db.subscriptions, db.pools, db.orgs, db.secrets, db.connectors], async () => {
    if (t.section === 'development') await addTemplateAgents(orgId)
    const names = (await db.agents.where('orgId').equals(orgId).toArray()).map(a => a.name)
    return createDrafted(orgId, projectId, name, templateDraft(t, names))
  })
}

/** The business cycle with the agents it needs (analyst, researcher…), added to a project once. */
export async function addBusinessCycle(orgId: string, projectId: string) {
  await db.transaction('rw', [db.agents, db.subscriptions, db.flows, db.skills], async () => {
    await seedBusinessSkills(orgId)
    const subs = await db.subscriptions.where('orgId').equals(orgId).toArray()
    const have = new Set((await db.agents.where('orgId').equals(orgId).toArray()).map(a => a.name.toLowerCase()))
    await db.agents.bulkAdd(businessAgents(orgId, subs).filter(a => !have.has(a.name.toLowerCase())))
    if (!await db.flows.where('projectId').equals(projectId).filter(f => f.name === BUSINESS_FLOW.name).count())
      await db.flows.add({ ...withEnd(structuredClone(BUSINESS_FLOW)), id: uid(), projectId, updatedAt: Date.now() })
  })
}

/** «Пустая схема»: the entry and the end, the steps between them a person adds on the scheme. */
export async function createFlow(projectId: string, name: string) {
  const flow: Flow = {
    id: uid(), projectId, name, color: '#a1a1aa', updatedAt: Date.now(), fresh: true,
    nodes: [n('trigger', 0, 120, { kind: 'trigger', title: tr('shared.cycle_draft.inbox'), channel: 'chat' }), n('done', 380, 149, endStep())], edges: [e('trigger', 'done')],
  }
  await db.flows.add(flow)
  return flow
}

/**
 * A cycle drafted from words, with the agents and skills it brings: all of it or nothing.
 * A name taken since the draft was made gets a number. It starts on at once: what it still lacks, its agent asks for in
 * the task (a person does not think about a start that is off).
 */
export async function createDrafted(orgId: string, projectId: string, name: string, d: CycleDraft): Promise<Flow> {
  const flow = await db.transaction('rw', [db.flows, db.agents, db.skills, db.subscriptions, db.pools, db.orgs, db.secrets, db.connectors], async () => {
    const of = <T extends { id: string }>(t: EntityTable<T, 'id'>): Promise<T[]> => t.where('orgId').equals(orgId).toArray()
    const [agents, skills, subs, pools, secrets, connectors, org] = await Promise.all([of(db.agents), of(db.skills), of(db.subscriptions), of(db.pools), of(db.secrets), of(db.connectors), db.orgs.get(orgId)])
    const free = (want: string, taken: Set<string>) => { const n = freeName(want, [...taken], '-'); taken.add(n); return n }
    const skillNames = new Set(skills.map(s => s.name)), agentNames = new Set(agents.map(a => a.name))
    const skillAs = new Map(d.skills.map(s => [s.name, free(s.name, skillNames)])), agentAs = new Map(d.agents.map(a => [a.name, free(a.name, agentNames)]))
    const now = Date.now()

    // a new agent works where most of the org's Claude agents do, else on the helper's own account; an account nobody
    // signed in to is no place to work (an org on ChatGPT alone still has the server's Claude without a login)
    const out = (id: string) => subs.some(s => s.id === id && s.kind === 'plan' && (!hasSignIn(s) || s.status === 'attention' || s.status === 'expired'))
    const used = agents.filter(a => (a.engine ?? 'claude-code') === 'claude-code' && a.subscriptionId && !out(a.subscriptionId)).map(a => a.subscriptionId!)
    const common = used.sort((a, b) => used.filter(x => x === b).length - used.filter(x => x === a).length)[0]
    const account = common ?? helperSub(subs.sort((a, b) => a.createdAt - b.createdAt), org?.assistant?.subscriptionId, s => s.kind !== 'plan' || hasSignIn(s))?.id
    const sub = subs.find(s => s.id === account) ?? subs.find(s => s.provider === 'anthropic' && pools.find(p => p.id === account)?.members.includes(s.id))
    const codex = sub?.provider === 'openai', models = sub?.models.length ? sub.models : fallbackModels(sub?.provider ?? 'anthropic')
    const model = (size: CycleDraft['agents'][number]['size']) => models.find(m => m.includes(size === 'big' ? 'opus' : size === 'small' ? 'haiku' : 'sonnet')) ?? models[0]

    await db.skills.bulkAdd(d.skills.map((s, i) => skillDoc(orgId, skillAs.get(s.name)!, s.description, s.body, now + i)))
    await db.agents.bulkAdd(d.agents.map((a, i): Agent => ({
      id: uid(), orgId, name: agentAs.get(a.name)!, role: a.role, subscriptionId: account, model: model(a.size), thinking: 'medium',
      skills: [...new Set(d.steps.filter(s => s.agent === a.name && s.skill).map(s => skillAs.get(s.skill!) ?? s.skill!))], mcp: a.connectors, systemPrompt: a.prompt, createdAt: now + i,
      lifetime: 'task', engine: codex ? 'codex' : 'claude-code', permissions: 'auto', isolation: 'worktree', memory: { project: true, own: true },
    })))

    const needs = d.needs.map(n => ({ ...n, ...(n.agent ? { agent: agentAs.get(n.agent) ?? n.agent } : {}) }))
    // what is there already is opened to its agent: the sheet said so above the button
    for (const n of needs) if (has(n, { connectors, secrets, agents })) await grant(orgId, n)
    const start: StageData = { kind: 'trigger', title: d.start.title, channel: d.start.channel, ...(d.start.schedule ? { schedule: d.start.schedule } : {}), ...(d.start.secret ? { secret: d.start.secret } : {}) }
    const data: StageData[] = [start, ...d.steps.map((s): StageData => s.kind === 'human' ? { kind: 'human', title: s.title, subtitle: s.about, ...(s.icon ? { icon: s.icon } : {}) }
      : { kind: 'step', title: s.title, subtitle: s.about, agent: agentAs.get(s.agent!) ?? s.agent, prompt: s.ask, ...(s.skill ? { skill: skillAs.get(s.skill) ?? s.skill } : {}), ...(s.pinned ? { pinned: true } : {}), ...(s.fresh ? { fresh: true } : {}) })]
    const ids = data.map(() => uid())
    const flow: Flow = withEnd({
      id: uid(), projectId, name, color: '#a1a1aa', updatedAt: now, fresh: true,
      nodes: data.map((x, i) => n(ids[i], i * 300, 120, x)), edges: ids.slice(1).map((id, i) => e(ids[i], id)),
    })
    await db.flows.add(flow)
    return flow
  })
  return flow
}

/** Lets the agent that needs an access use it. */
export async function grant(orgId: string, need: Need) {
  if (!need.agent || need.kind === 'outside') return
  const a = (await db.agents.where('orgId').equals(orgId).toArray()).find(x => x.name === need.agent)
  const secret = need.kind === 'secret' ? (await db.secrets.where('orgId').equals(orgId).toArray()).find(s => s.name === need.name)?.id : undefined
  if (a && need.kind === 'connector' && !a.mcp.includes(need.name)) await db.agents.update(a.id, { mcp: [...a.mcp, need.name] })
  if (a && secret && !a.secrets?.includes(secret)) await db.agents.update(a.id, { secrets: [...(a.secrets ?? []), secret] })
}

/** Deletes tasks of one project; their numbers are not given again. The server keeps `lastKey` too, here it is known at once. */
export async function deleteTasks(ids: string[]) {
  await db.transaction('rw', db.tasks, db.projects, async () => {
    const t = (await db.tasks.bulkGet(ids)).find(x => x), p = t && await db.projects.get(t.projectId)
    if (p) await db.projects.update(p.id, { lastKey: nextKey(p, await db.tasks.where('projectId').equals(p.id).toArray()) - 1 })
    await db.tasks.bulkDelete(ids)
  })
}

/** Deletes a cycle with its tasks. */
export async function deleteFlow(flowId: string) {
  await db.transaction('rw', db.flows, db.tasks, db.projects, async () => {
    await deleteTasks(await db.tasks.where('flowId').equals(flowId).primaryKeys())
    await db.flows.delete(flowId)
  })
}

export async function renameProject(id: string, name: string) { await db.projects.update(id, { name }) }
export async function renameFlow(id: string, name: string) { await db.flows.update(id, { name }) }
export async function setStep(flowId: string, stepId: string, changes: Partial<StageNode['data']>) {
  const f = await db.flows.get(flowId)
  if (f) await db.flows.update(flowId, { nodes: f.nodes.map(n => n.id === stepId ? { ...n, data: { ...n.data, ...changes } } : n), updatedAt: Date.now() })
}
export const renameStep = (flowId: string, stepId: string, title: string) => setStep(flowId, stepId, { title })
/** Steps, tasks and agents hold an agent or a skill by its name, so a new one goes everywhere the old one stood; false: the name is taken. */
export async function renameWorker(kind: 'agent' | 'skill', orgId: string, id: string, name: string) {
  const table = kind === 'agent' ? db.agents : db.skills, all: Array<{ id: string; name: string }> = await table.where('orgId').equals(orgId).toArray()
  const from = all.find(x => x.id === id)?.name
  if (kind === 'agent') name = freeName(name, all.filter(x => x.id !== id).map(x => x.name))
  if (!from || name === from || all.some(x => x.id !== id && x.name === name)) return false
  await db.transaction('rw', [db.agents, db.skills, db.flows, db.tasks, db.projects], async () => {
    await (table as typeof db.agents).update(id, { name })
    const pids = await db.projects.where('orgId').equals(orgId).primaryKeys()
    for (const f of await db.flows.where('projectId').anyOf(pids).toArray()) if (f.nodes.some(n => n.data[kind] === from))
      await db.flows.update(f.id, { nodes: f.nodes.map(n => n.data[kind] === from ? { ...n, data: { ...n.data, [kind]: name } } : n) })
    if (kind === 'agent') for (const t of await db.tasks.where('projectId').anyOf(pids).filter(t => t.assignee === from || t.lead === from).toArray()) await db.tasks.update(t.id, { ...(t.assignee === from ? { assignee: name } : { lead: name }), ...(t.pick?.agent === from ? { pick: { ...t.pick, agent: name } } : {}) })
    else for (const a of await db.agents.where('orgId').equals(orgId).toArray()) if (a.skills.includes(from)) await db.agents.update(a.id, { skills: a.skills.map(s => s === from ? name : s) })
  })
  return true
}
