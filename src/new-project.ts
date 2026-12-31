/**
 * What a new project starts with: the template cycles, and the template agents and skills its organization lacks. One
 * function for «Новый проект» in the interface (src/db.ts `createProject`) and for the manager's `project_create`
 * (server/pm-tools.ts), so both make the same project. Nothing here needs a browser: the server reads this file too.
 */
import { tr } from './i18n.ts'
import type { Spec } from './cron.ts'
import { engineProvider, fitTo } from './models.ts'
import { lookStep, mineStep, templateSkills, templateSteps, templateTeam } from './templates.ts'

/** Three kinds only: one input channel, then uniform agent steps, and a human step. */
export type StageKind = 'trigger' | 'step' | 'human' | 'end'
export type Channel = 'chat' | 'telegram' | 'github' | 'alert' | 'cron' | 'webhook'

export type StageData = {
  kind: StageKind
  title: string
  subtitle?: string
  agent?: string
  person?: string      // human step: who exactly, a user id; unset = whoever leads the task
  prompt?: string
  disabled?: boolean   // stage switched off: tasks skip it
  skill?: string       // skill the agent gets on entering this stage
  channel?: Channel    // trigger only: where tasks come from
  schedule?: Spec  // trigger with channel 'cron'
  channels?: Channel[] // an earlier draft kept several; read the first
  secret?: string      // trigger: the secret with the Telegram bot's or GitHub's token
  allow?: string       // trigger 'telegram': chat ids or @names that may make tasks, comma-separated
  label?: string       // trigger 'github': only issues with this label
  repo?: string        // trigger 'github': which of the organization's code it follows; unset: the first it found (`inputs`)
  trusted?: boolean    // trigger 'github': its issues go straight to agents (default: they wait for a person; anyone can open one); 'webhook', 'alert': agents get files and a terminal
  fresh?: boolean      // step: «Новая сессия», a session of its own instead of the agent's one session on the task
  pinned?: boolean     // step: «Закрепить агента», always worked by its own agent, whoever is chosen on the task
  icon?: string        // glyph key from icons.tsx; guessed from the title when empty
}

/** A scheme as the canvas keeps it, without the canvas's own types. */
type StageNode = { id: string; type: 'stage'; position: { x: number; y: number }; data: StageData }
type SkillEdge = { id: string; source: string; target: string; type?: string; data?: { skill?: string } }
type Scheme = { name: string; color: string; nodes: StageNode[]; edges: SkillEdge[] }
type Engine = 'claude-code' | 'codex' | 'antigravity' | 'opencode'
type SeedSub = { id: string; provider: string; kind?: string; models?: string[]; demo?: boolean; configDir?: string; own?: boolean }

export const uid = () => crypto.randomUUID().slice(0, 8)

/**
 * Every scheme ends in one terminal step, id 'done': finished work lands there, rightmost in the scheme and on the board
 *.
 */
export const endStep = (): StageData => ({ kind: 'end', title: tr('shared.flow_edit.done') })
export function withEnd<F extends Pick<Scheme, 'nodes' | 'edges'>>(f: F): F {
  const end = f.nodes.find(n => n.id === 'done')
  if (end?.data.kind === 'end') return f
  let nodes = f.nodes, edges = f.edges
  if (end) {
    // an older working step that used the id 'done' becomes an ordinary step before the terminal one
    const title = end.data.title === 'Готово' ? tr('templates.promo.release') : end.data.title   // i18n: an older title
    nodes = nodes.map(n => n.id === 'done' ? { ...n, id: 'release', data: { ...n.data, title } } : n)
    edges = edges.map(e => ({ ...e, id: e.id.replace(/(^|-)done($|-)/g, '$1release$2'), source: e.source === 'done' ? 'release' : e.source, target: e.target === 'done' ? 'release' : e.target }))
  }
  const sinks = nodes.filter(n => n.data.kind !== 'trigger' && !edges.some(e => e.source === n.id))
  const maxX = Math.max(0, ...nodes.map(n => n.position.x))
  // centred on the work cards' handles: a work card is ~110px tall, the terminal card ~52px
  const y = (sinks.length ? sinks.reduce((a, n) => a + n.position.y, 0) / sinks.length : 0) + 29
  return { ...f, nodes: [...nodes, { id: 'done', type: 'stage', position: { x: maxX + 300, y }, data: endStep() }],
    edges: [...edges, ...sinks.map(n => ({ id: `${n.id}-done`, source: n.id, target: 'done', type: 'skill', data: {} }))] }
}

export const n = (id: string, x: number, y: number, data: StageData): StageNode => ({ id, type: 'stage', position: { x, y }, data })
export const e = (source: string, target: string, skill?: string, extra: Partial<SkillEdge> = {}): SkillEdge => ({
  id: `${source}-${target}`, source, target, type: 'skill', data: { skill }, ...extra,
})

/** A template cycle step's agent, skill and instruction. */
const step = (cycle: 'development' | 'service', id: string): StageData => {
  const w = templateSteps()[cycle].find(x => x.id === id)!
  return { kind: 'step', title: w.step, agent: w.agent, skill: w.skill, subtitle: w.subtitle, prompt: w.prompt, ...(w.pinned ? { pinned: true } : {}), ...(w.fresh ? { fresh: true } : {}) }
}

/** Housekeeping for the whole project: each job is an input on its own schedule, then a step; one shared check and release. A template a person picks in «Новый цикл»; no project starts with it. */
export const serviceFlow = (): Scheme => ({
  name: tr('templates.cycle_templates.service_cycle'), color: '#64748b',
  nodes: [
    // schedules start switched off: they spend the subscription every night once on
    n('night', 0, 0, { kind: 'trigger', title: tr('shared.cycle_draft.inbox'), channel: 'cron', schedule: { mode: 'daily', time: '03:00' }, disabled: true }),
    n('gc', 300, 0, step('service', 'gc')),
    n('week', 0, 220, { kind: 'trigger', title: tr('shared.cycle_draft.inbox'), channel: 'cron', schedule: { mode: 'weekly', days: [7], time: '04:00' }, disabled: true }),
    n('refactor', 300, 220, step('service', 'refactor')),
    n('check', 620, 110, step('service', 'check')),
    n('release', 920, 110, step('service', 'release')),
    n('look', 1220, 260, lookStep()),
    n('done', 1520, 139, endStep()),
  ],
  edges: [e('night', 'gc'), e('week', 'refactor'), e('gc', 'check'), e('refactor', 'check'), e('check', 'release'), e('release', 'done'), e('release', 'look'), e('look', 'done')],
})

/**
 * The template cycles a new project starts with:
 * work waits in «К работе» until a person moves it on, then build (a large task plans first, in its thread) → review → test → release.
 */
export const defaultFlows = (): Array<Scheme> => [{
  name: tr('templates.cycle_templates.development'), color: '#8b5cf6',
  nodes: [
    n('trigger', 0, 120, { kind: 'trigger', title: tr('shared.cycle_draft.inbox'), channel: 'chat' }),
    n('mine', 150, -80, mineStep()),
    n('todo', 300, 120, { kind: 'step', title: tr('templates.new_project.to_do'), subtitle: tr('templates.new_project.waits_for_a_person_to') }),
    n('inprogress', 600, 120, step('development', 'inprogress')),
    n('review', 900, 120, step('development', 'review')),
    n('test', 1200, 120, step('development', 'test')),
    n('release', 1500, 120, step('development', 'release')),
    n('look', 1800, 270, lookStep()),
    n('done', 2100, 149, endStep()),
  ],
  edges: [e('trigger', 'todo'), e('todo', 'inprogress'), e('inprogress', 'review'), e('review', 'test'), e('test', 'release'), e('release', 'done'), e('release', 'look'), e('look', 'done')],
}]

export const skillDoc = (orgId: string, name: string, description: string, body: string, createdAt: number) =>
  ({ id: uid(), orgId, name, description, createdAt, body: `---\nname: ${name}\ndescription: ${description}\n---\n\n${body.trim()}\n` })

/** The subscription a ready-made agent starts on, with the engine and model it has there; none yet: the agent as written. */
export function settle(subs: SeedSub[], want: { engine: Engine; model: string }): { subscriptionId?: string; engine: Engine; model: string } {
  const provider = engineProvider(want.engine), ready = subs.filter(s => s.demo || s.configDir || s.own || s.kind === 'api')
  const s = ready.find(x => x.provider === provider) ?? ready.find(x => x.provider === 'anthropic' || x.provider === 'openai') ?? subs.find(x => x.provider === provider)
  return s ? { subscriptionId: s.id, ...fitTo(s.provider, s.models ?? [], want) } : want
}

/** The template agents (src/templates.ts), on the organization's subscriptions. */
export function templateAgents(orgId: string, subs: SeedSub[], now = Date.now()) {
  return templateTeam().map((t, i) => ({
    id: uid(), orgId, name: t.name, role: t.role, ...settle(subs, { engine: t.engine, model: t.model }), thinking: t.thinking,
    skills: t.skills, mcp: [], systemPrompt: t.systemPrompt, createdAt: now + i, lifetime: t.lifetime ?? 'task' as const, tools: t.tools,
    permissions: t.permissions, isolation: 'worktree' as const, memory: { project: true, own: true }, maxTurns: t.maxTurns, budgetUsd: t.budgetUsd, timeoutMin: t.timeoutMin,
  }))
}

/** The template agents and skills an organization lacks, so the template cycles' steps have theirs; what it has stays as it is. */
export function missingTemplates(orgId: string, have: { agents: Array<{ name: string }>; skills: Array<{ name: string }>; subs: SeedSub[] }) {
  if (!have.agents.length) return { agents: [], skills: [] }   // a new org is seeded by createOrg
  const now = Date.now(), lacks = (l: Array<{ name: string }>) => { const names = new Set(l.map(x => x.name.toLowerCase())); return (t: { name: string }) => !names.has(t.name.toLowerCase()) }
  return { agents: templateAgents(orgId, have.subs, now).filter(lacks(have.agents)),
    skills: templateSkills().filter(lacks(have.skills)).map((t, i) => skillDoc(orgId, t.name, t.description, t.body, now + i)) }
}

/** A new project with the cycle it starts with. */
export function newProject(orgId: string, name: string) {
  const project = { id: uid(), orgId, name, createdAt: Date.now() }
  return { project, flows: defaultFlows().map((f, i) => ({ ...withEnd(f), id: uid(), projectId: project.id, updatedAt: Date.now() - i })) }
}
