import { tr } from './lang.ts'
import { PLAIN } from './enrich.ts'
import { validSpec, type Spec } from '../src/cron.ts'
import { skillAbout } from '../src/cycle.ts'
import { granted, has, type CycleDraft, type DraftAgent, type DraftChannel, type DraftSkill, type DraftStep, type Need } from '../src/draft.ts'
import type { Doc, Store } from './store.ts'
import { acceptFor, PM_AGENT } from '../src/templates.ts'
import { usedRepos } from './task-repos.ts'
import { skillsThere, theirsOf, type Machine } from '../src/theirs.ts'

/** A whole cycle from a person's few words: what the helper is told, and what of its answer holds in this org. */
type D = Doc & { description?: string; body?: string; [k: string]: any }
const CHANNELS: DraftChannel[] = ['chat', 'telegram', 'github', 'alert', 'cron', 'webhook']
const TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'WebSearch', 'WebFetch']
export const BOT_SECRET = 'TELEGRAM_BOT_TOKEN'

const line = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const slug = (v: unknown) => (typeof v === 'string' ? v : '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
const list = (v: unknown): any[] => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []
const texts = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/** A skill's or a prompt's text in plain lines: the marks a model adds out of habit are taken off, the words stay. */
export const plain = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\r/g, '').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')
  .filter(l => !/^\s*(```|-{3,}\s*$|={3,}\s*$)/.test(l))
  .map(l => l.replace(/^\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s+)/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trimEnd())
  .join('\n').replace(/\n{2,}/g, '\n').trim().slice(0, max)

interface Org { agents: D[]; skills: D[]; connectors: D[]; secrets: D[]; runtimes: Machine[] }
const read = (store: Store, orgId: string): Org => {
  const all = (t: 'agents' | 'skills' | 'connectors' | 'secrets' | 'runtimes') => store.list(t, [orgId]) as D[]
  return { agents: all('agents').filter(a => a.name !== PM_AGENT), skills: all('skills'), connectors: all('connectors').filter(c => !c.builtin), secrets: all('secrets'), runtimes: all('runtimes').filter(r => r.root) as unknown as Machine[] }
}

const SYSTEM = () => tr('prompts.cycle_draft.a_person_says_in_a', { PLAIN: PLAIN(), TOOLS: TOOLS.join(', ') })

/** `own`: onboarding, where the org has only the template's agents: the cycle takes them where they fit and brings its own for the rest. */
export function cycleAsk(store: Store, orgId: string, text: string, project?: D, own = false): { system: string; prompt: string } {
  const org = read(store, orgId)
  const rows = (title: string, r: string[]) => `${title}:\n${r.length ? r.join('\n') : tr('shared.cycle_draft.none')}`
  const home = store.get('orgs', orgId)?.runtime, at = (a: D) => org.runtimes.find(r => r.id === (a.environment || home))?.name
  const flows = project ? (store.list('flows', [orgId]) as D[]).filter(f => f.projectId === project.id) : []
  const prompt = [
    project ? tr('prompts.cycle_draft.project', { projectName: line(project.name, 80), storeLength: !!(usedRepos(store, orgId, project.id).length) }) : '',
    rows(tr('prompts.cycle_draft.the_organizations_agents'), org.agents.map(a => tr('prompts.cycle_draft.tools', { aName: a.name, role: line(a.role, 160) || tr('shared.cycle_draft.no_description'), tools: a.tools?.join(', ') ?? tr('prompts.cycle_draft.all'), mcpLength: !!(a.mcp?.length), mcp: (a.mcp?.length) ? a.mcp.join(', ') : '', a: !!(at(a)), a2: (at(a)) ? line(at(a), 60) : '', engine: (at(a)) ? a.engine ?? 'claude-code' : '' }))),
    own ? tr('prompts.cycle_draft.these_are_the_templates_agents') : '',
    rows(tr('prompts.cycle_draft.the_organizations_skills'), org.skills.map(s => `${s.name}: ${line(skillAbout(s), 200) || tr('shared.cycle_draft.no_description')}`)),
    ...theirsOf(org.runtimes).filter(x => x.skills.length).map(x => tr('prompts.cycle_draft.skills_on_the_computer_engine', { computer: line(x.computer, 60), engine: x.engine, skills: x.skills.slice(0, 100).join(', ') })),
    rows(tr('prompts.cycle_draft.connected_connectors'), org.connectors.filter(c => c.status === 'connected').map(c => `${c.name}: ${(c.methods ?? []).slice(0, 12).map((m: D) => m.name).join(', ') || line(c.about, 120)}`)),
    rows(tr('prompts.cycle_draft.secrets_names_only'), org.secrets.filter(s => s.set).map(s => s.name)),
    flows.length ? rows(tr('prompts.cycle_draft.this_projects_cycles'), flows.map(f => `${line(f.name, 60)}: ${(f.nodes ?? []).filter((n: D) => n.data?.kind !== 'end').map((n: D) => tr('prompts.cycle_draft.datatitle_agent_agent_kind_person', { dataTitle: n.data.title, agent: !!(n.data.agent), agent2: (n.data.agent) ? n.data.agent : '', kind: !!(!(n.data.agent)) && !!(n.data.kind === 'human') })).join(', ')}`)) : '',
    tr('prompts.cycle_draft.the_persons_words', { text }),
  ].filter(Boolean).join('\n\n')
  return { system: SYSTEM(), prompt }
}

/** What of the answer holds in this org; undefined when no agent's step is left. */
export function cycleAnswer(store: Store, orgId: string, raw: unknown, own = false): CycleDraft | undefined {
  const d = raw as Record<string, any> | undefined
  if (!d || typeof d !== 'object') return undefined
  const org = read(store, orgId)
  const ownAgent = new Map(org.agents.map(a => [String(a.name).toLowerCase(), a.name as string])), ownSkill = new Map([...skillsThere(org.runtimes).keys(), ...org.skills.map(s => s.name as string)].map(n => [n.toLowerCase(), n]))
  // the project manager's name is taken though it is not on offer
  const usedNames = new Set((store.list('agents', [orgId]) as D[]).map(a => String(a.name).toLowerCase()))

  const newAgents = new Map<string, DraftAgent>()
  for (const a of list(d.agents)) {
    const name = slug(a.name), prompt = plain(a.prompt, 3000), role = line(a.role, 160)
    if (!name || usedNames.has(name) || newAgents.has(name) || !(prompt || role)) continue
    const tools = [...new Set(texts(a.tools).filter(t => TOOLS.includes(t)))]
    newAgents.set(name, { name, role, why: line(a.why, 200), prompt: prompt || role, size: a.size === 'small' || a.size === 'big' ? a.size : 'middle', tools: tools.length ? tools : ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'], connectors: [...new Set(texts(a.connectors).map(slug).filter(Boolean))] })
  }
  const newSkills = new Map<string, DraftSkill>()
  for (const s of list(d.skills)) {
    const name = slug(s.name), body = plain(s.body, 6000), description = line(s.description, 200)
    if (name && body && description && !ownSkill.has(name) && !newSkills.has(name)) newSkills.set(name, { name, description, body })
  }

  // in onboarding a name the model used without describing it stands for the agent made in its place
  const made = new Map<string, string>()
  const agentOf = (v: unknown) => typeof v === 'string' ? ownAgent.get(v.trim().toLowerCase()) ?? (newAgents.has(slug(v)) ? slug(v) : made.get(slug(v))) : undefined
  const skillOf = (v: unknown) => typeof v === 'string' ? ownSkill.get(v.trim().toLowerCase()) ?? (newSkills.has(slug(v)) ? slug(v) : undefined) : undefined
  const madeFor = (s: any, title: string, about?: string) => {
    const base = slug(s.agent) || 'helper'
    if (made.has(base)) return made.get(base)!
    let name = base
    for (let i = 2; usedNames.has(name) || newAgents.has(name); i++) name = `${base}-${i}`
    if (slug(s.agent)) made.set(base, name)
    newAgents.set(name, { name, role: title, why: tr('server.cycle_draft.does_the_step', { title }), prompt: about || title, size: 'middle', tools: ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'], connectors: [] })
    return name
  }
  const steps: DraftStep[] = list(d.steps).flatMap((s): DraftStep[] => {
    const title = line(s.title, 60), about = line(s.about, 90) || undefined
    if (!title) return []
    if (s.who === 'person') return [{ kind: 'human', title, about }]
    // in onboarding a step given to nobody the model described gets an agent made from the step, not a stray one
    const agent = s.who === 'agent' ? agentOf(s.agent) ?? (own ? madeFor(s, title, about) : org.agents[0]?.name ?? [...newAgents.keys()][0]) : undefined
    return agent ? [{ kind: 'step', title, about, agent, skill: skillOf(s.skill), ask: plain(s.ask, 1500) || undefined }] : []
  }).slice(0, 12)
  const first = steps.find(s => s.kind === 'step')
  if (!first) return undefined
  // a person accepts the result, whoever else decides on the way; only their own words take it off
  if (d.accept !== false && steps.at(-1)!.kind !== 'human') { const { kind, title, subtitle, icon } = acceptFor(steps); steps.push({ kind, title, about: subtitle, icon }) }

  const agents = [...newAgents.values()].filter(a => steps.some(s => s.agent === a.name)), skills = [...newSkills.values()].filter(s => steps.some(x => x.skill === s.name))

  const channel: DraftChannel = CHANNELS.includes(d.start?.channel) ? d.start.channel : 'chat'
  const given = d.start?.schedule as Spec | undefined
  const start: CycleDraft['start'] = { title: line(d.start?.title, 40) || tr('shared.cycle_draft.inbox'), channel,
    ...(channel === 'cron' ? { schedule: validSpec(given) && !(given!.mode === 'every' && !['min', 'hour'].includes(given!.unit)) ? given : { mode: 'daily', time: '09:00' } as Spec } : {}),
    ...(channel === 'telegram' ? { secret: BOT_SECRET } : {}) }

  const have = { connectors: org.connectors as any[], secrets: org.secrets as any[], agents: [...org.agents, ...agents.map(a => ({ name: a.name, mcp: a.connectors, secrets: [] }))] as any[] }
  const needs: Need[] = []
  const add = (n: Need) => {
    if (needs.some(x => x.kind === n.kind && x.name === n.name && x.agent === n.agent) || has(n, have) && granted(n, have)) return
    needs.push(n)
  }
  if (channel === 'telegram') add({ kind: 'secret', name: BOT_SECRET, title: tr('server.cycle_draft.telegram_bot'), why: tr('server.cycle_draft.tasks_come_through_it_botfather') })
  for (const n of list(d.needs)) {
    const kind = (['connector', 'secret', 'outside'] as const).find(k => k === n.kind)
    const name = kind === 'secret' ? line(n.name, 60).toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '') : slug(n.name)
    const title = line(n.title, 60), why = line(n.why, 300)
    if (!kind || !name || !title || kind === 'secret' && channel === 'telegram' && (name === BOT_SECRET || /TELEGRAM|BOT_TOKEN/.test(name))) continue
    const asked = agentOf(n.agent), agent = asked && steps.some(s => s.agent === asked) ? asked : first.agent
    add(kind === 'outside' ? { kind, name, title, why } : { kind, name, title, why, agent })
  }
  // an agent may name a connector nobody has and forget to say it is missing
  for (const a of agents) for (const c of a.connectors) add({ kind: 'connector', name: c, title: tr('server.cycle_draft.access_to', { c }), why: tr('server.cycle_draft.without_it_will_not_be', { aName: a.name }), agent: a.name })

  const product = line(d.product, 60), example = line(d.example, 120)
  return { name: line(d.name, 60) || tr('shared.cycle_draft.new_cycle'), ...(product ? { product } : {}), ...(example ? { example } : {}), start, steps, agents, skills, needs: needs.slice(0, 8) }
}
