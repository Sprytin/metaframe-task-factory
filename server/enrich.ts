import { tr } from './lang.ts'
import { HELPED, HELPED_MAX, type Around, type Helped } from '../src/fields.ts'
import type { Store, Doc, Table } from './store.ts'
import { HttpError } from './auth.ts'
import { skillAbout, skillText } from '../src/cycle.ts'

/**
 * What the helper is told for one text a person writes for an agent: what this field
 * is for, what stands around it in the organization, the text as it is now, and the person's word about what to change.
 */
type D = Doc & { description?: string; body?: string; [k: string]: any }
type Step = { id: string; data: { kind: string; title?: string; subtitle?: string; prompt?: string; agent?: string; skill?: string } }

/** How a text for an agent is written here: the same words for every field and for a new skill. */
export const PLAIN = () => tr('prompts.enrich.the_agent_is_smart_write')

const ONE_LINE = new Set<Helped>(['skill_when', 'role', 'step_about'])
const ABOUT: Record<Helped, string> = {
  get task() { return tr('prompts.enrich.this_is_a_tasks_description') },
  get skill() { return tr('prompts.enrich.this_is_the_text_of') },
  get skill_when() { return tr('prompts.enrich.this_is_one_phrase_of') },
  get role() { return tr('prompts.enrich.this_is_one_phrase_of_2') },
  get prompt() { return tr('prompts.enrich.this_is_an_agents_system') },
  get step() { return tr('prompts.enrich.this_is_the_instruction_of') },
  get step_about() { return tr('prompts.enrich.this_is_a_steps_caption') },
  get cycle() { return tr('prompts.enrich.this_is_a_story_of') },
}

/** `head` and `tail` stand around the text and go back as they were: a skill's frontmatter, the last line's end. */
export interface Ask { field: Helped; subtasks: boolean; head: string; tail: string; system: string; prompt: string }

const str = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : ''

export function enrichAsk(store: Store, orgId: string, body: Record<string, unknown>): Ask {
  const field = (body.field ?? 'task') as Helped
  if (!HELPED.includes(field)) throw new HttpError(400, tr('server.enrich.unknown_field'))
  const raw = typeof body.text === 'string' ? body.text : '', ask = str(body.ask, 1000)
  const head = /^\s*/.exec(raw)![0].length === raw.length ? '' : (field === 'skill' && /^---\n[\s\S]*?\n---\n+/.exec(raw) || /^\s*/.exec(raw)!)[0]
  const text = raw.slice(head.length).trim(), tail = text ? /\s*$/.exec(raw)![0] : ''
  if (text.length > HELPED_MAX) throw new HttpError(400, tr('server.enrich.the_text_is_too_long'))
  const at = (body.at && typeof body.at === 'object' ? body.at : {}) as Around
  const around = facts(store, orgId, field, at)
  if (!text && !ask && !around.length) throw new HttpError(400, tr('server.enrich.nothing_to_enrich_write_a'))
  const subtasks = field === 'task' && body.subtasks === true
  const system = tr('prompts.enrich.a_person_is_writing_a', { ABOUT: ABOUT[field], PLAIN: PLAIN(), subtasks: subtasks ? ', "subtasks": string[]' : '', subtasks2: !!(subtasks) })
  const prompt = [
    around.length ? tr('prompts.enrich.what_surrounds_it', { around: around.join('\n') }) : '',
    tr('prompts.enrich.the_text_now', { text: text || tr('prompts.enrich.empty') }),
    tr('prompts.enrich.the_persons_request', { ask: ask || tr('prompts.enrich.none') }),
  ].filter(Boolean).join('\n\n')
  return { field, subtasks, head, tail, system, prompt }
}

/** What came back, ready for the field; undefined when it is not usable. */
export function enrichAnswer(a: Ask, d: unknown): { text: string; subtasks: string[] } | undefined {
  const r = d as { text?: unknown; subtasks?: unknown } | undefined
  let text = typeof r?.text === 'string' ? r.text.trim() : ''
  if (!text) return undefined
  text = ONE_LINE.has(a.field) ? text.replace(/\s+/g, ' ') : a.head + text + a.tail
  const subtasks = a.subtasks && Array.isArray(r?.subtasks) ? r.subtasks.filter((s): s is string => typeof s === 'string' && !!s.trim()).map(s => s.trim().slice(0, 200)).slice(0, 8) : []
  return { text, subtasks }
}

/** The records around the field, a line each. Only this organization's: an id of another one says nothing. */
function facts(store: Store, orgId: string, field: Helped, at: Around): string[] {
  const own = (table: Table, id?: string) => typeof id === 'string' && store.orgOf(table, id) === orgId ? store.get(table, id) as D : undefined
  const all = (table: Table) => store.list(table, [orgId]) as D[]
  const line = (label: string, v: unknown, max = 300) => { const s = str(v, max); return s ? [`${label}: ${s}`] : [] }
  const out: string[] = []

  const flow = own('flows', at.flowId), nodes = (flow?.nodes ?? []) as Step[]
  const order = nodes.filter(n => n.data.kind !== 'end').map(n => tr('prompts.enrich.datatitle_nid_this_step_agent', { dataTitle: n.data.title ?? '', nId: !!(n.id === at.stepId), agent: !!(n.data.agent), agent2: (n.data.agent) ? n.data.agent : '', kind: !!(!(n.data.agent)) && !!(n.data.kind === 'human') }))
  const step = nodes.find(n => n.id === at.stepId)
  if (field === 'task') {
    out.push(...line(tr('shared.enrich.task_title'), at.title))
    const parent = own('tasks', at.parentId)
    out.push(...line(tr('prompts.enrich.inside_the_task'), parent?.title ?? at.parent), ...line(tr('prompts.enrich.its_description'), parent?.description, 1500))
    const project = flow && own('projects', flow.projectId)
    out.push(...line(tr('shared.enrich.project'), project?.name))
    if (order.length) out.push(tr('prompts.enrich.steps_of_the_cycle', { flowName: flow!.name, order: order.join('; ') }))
    return at.title || at.parent || parent ? out : []
  }
  if (field === 'step' || field === 'step_about') {
    if (!step) return line(tr('shared.enrich.step_name'), at.title)
    const agent = all('agents').find(a => a.name === step.data.agent), skill = all('skills').find(s => s.name === step.data.skill)
    out.push(...line(tr('shared.enrich.step_name'), at.title ?? step.data.title), tr('prompts.enrich.steps_of_the_cycle', { flowName: flow!.name, order: order.join('; ') }),
      ...line(tr('prompts.enrich.the_steps_agent', { agentName: agent?.name ?? '' }), agent?.role), ...line(field === 'step' ? tr('prompts.enrich.the_steps_caption') : tr('prompts.enrich.the_steps_instruction'), field === 'step' ? step.data.subtitle : step.data.prompt, 1500))
    if (skill) out.push(tr('prompts.enrich.the_steps_skill', { skillName: skill.name, body: skillText(skill.body ?? '').slice(0, 4000) }))
    return out
  }
  if (field === 'skill' || field === 'skill_when') {
    const skill = own('skills', at.skillId)
    if (!skill) return out
    out.push(...line(tr('prompts.enrich.the_skills_name'), skill.name))
    if (field === 'skill') out.push(...line(tr('prompts.enrich.when_it_is_taken'), skill.description))
    else out.push(tr('prompts.enrich.the_skills_text', { body: skillText(skill.body ?? '').slice(0, 6000) }))
    const agents = all('agents').filter(a => (a.skills ?? []).includes(skill.name)).map(a => `${a.name}${a.role ? ` (${str(a.role, 120)})` : ''}`)
    if (agents.length) out.push(tr('prompts.enrich.agents_that_use_it', { agents: agents.join('; ') }))
    const steps = worked(store, orgId, d => d.skill === skill.name)
    if (steps.length) out.push(tr('prompts.enrich.it_is_on_the_steps', { steps: steps.join('; ') }))
    return out
  }
  if (field === 'role' || field === 'prompt') {
    const agent = own('agents', at.agentId)
    if (!agent) return out
    out.push(...line(tr('shared.enrich.agent_name'), agent.name))
    if (field === 'prompt') out.push(...line(tr('prompts.enrich.who_it_is'), agent.role))
    else if (agent.systemPrompt) out.push(tr('prompts.enrich.its_system_prompt', { systemPrompt: str(agent.systemPrompt, 4000) }))
    const skills = all('skills').filter(s => (agent.skills ?? []).includes(s.name)).map(s => `${s.name}${skillAbout(s) ? ` (${skillAbout(s).slice(0, 160)})` : ''}`)
    if (skills.length) out.push(tr('prompts.enrich.its_skills', { skills: skills.join('; ') }))
    const steps = worked(store, orgId, d => d.agent === agent.name)
    if (steps.length) out.push(tr('prompts.enrich.it_works_on_the_steps', { steps: steps.join('; ') }))
    return out
  }
  // a new cycle: its name, and who there is to do the work
  if (!at.title) return []
  out.push(...line(tr('prompts.enrich.the_cycles_name'), at.title))
  const agents = all('agents').map(a => `${a.name}${a.role ? ` (${str(a.role, 120)})` : ''}`)
  if (agents.length) out.push(tr('prompts.enrich.the_organizations_agents', { agents: agents.join('; ') }))
  return out
}

/** The steps of the organization's cycles that match, «шаг» of «цикл». */
function worked(store: Store, orgId: string, is: (d: Step['data']) => boolean): string[] {
  return (store.list('flows', [orgId]) as D[]).flatMap(f => ((f.nodes ?? []) as Step[]).filter(n => n.data.kind === 'step' && is(n.data)).map(n => tr('prompts.enrich.of_the_cycle', { dataTitle: n.data.title, fName: f.name }))).slice(0, 12)
}
