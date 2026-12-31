import { num, tr } from './i18n'
import { useState } from 'react'
import { useLive as useLiveQuery } from './live'
import { Activity, ChevronRight, Lock } from 'lucide-react'
import { ALL_TOOLS, db, type Agent, type Connector, type Skill, type StageNode, type Task } from './db'
import { AgentTrace, accountName, buildRuns } from './AgentTrace'
import { sessionsOf } from './sessions'
import { orderedSteps } from './tasks'
import { TOOL_ABOUT, TOOL_TOKENS, TOOLS_MEASURED } from './mcp'
import { InfoHint, Toggle, itemCard } from './ui'
import { useCounter } from './tokens'
import { cycleRules, limitsText, skillAbout, stepEnd } from './cycle'

/**
 * What the runner really gives the agent before its first turn (server/runner.ts run()): the system prompt is the agent's own
 * prompt, then «## Скиллы» listing the agent's skills by name and description, then the «## Цикл» rules; tools and the MCP methods come beside it.
 * Counts are the tokenizer's on the real text. Skills and tools can be left out here (the runner honours `contextOff`);
 * the rest is always passed. The task text, the step's skill and its end exist only at run time (the step's message), so they are
 * shown as a template with placeholders; a skill's whole text reaches the agent there or through skill_get.
 * Nothing is shown that is not passed: no memory or AGENTS.md layers (the runner gives the agent neither).
 */
type Item = { id: string; label: string; about?: string; tokens: number; locked?: boolean; text: string; est?: boolean }
type Layer = { id: string; title: string; color: string; items: Item[] }

const fmtTokens = (n: number) => num(n)
const WINDOW = 200_000
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch']   // as in server/engines.ts
/** What a whole session has beside the tools named here: 21.7k on the first turn against 10.6k with six tools (2.1.350, 2026-12-17). */
const REST: Item = { id: 'tools:rest', label: tr('ui.agent_context.others'), about: tr('ui.agent_context.monitor_schedules_engine_skills_and'), tokens: 5600, est: true, locked: true, text: '' }
/** The three tools our own server gives an agent at work (server/sdlc-mcp.ts short()); their prices come with the connector. */
const SDLC_TOOLS: Record<string, string> = { skill_get: tr('ui.agent_context.full_text_of_a_skill'), call: tr('ui.agent_context.work_with_other_tasks_cycles'), methods: tr('ui.agent_context.details_about_methods_when_the') }
/** The block the runner appends (server/runner.ts cycleBlock), with run-time values as {placeholders}. */
const TASK_BLOCK = cycleRules(tr('ui.agent_context.cycle'), tr('ui.agent_context.cycle_steps'))
const TASK_PROMPT = tr('ui.agent_context.task_step_instruction_of_step', { stepEnd: stepEnd(tr('ui.agent_context.next_step')), limitsLine: limitsText(tr('ui.agent_context.limits')) })

function layers(agent: Agent, skills: Skill[], connectors: Connector[], count: (s: string) => number): Layer[] {
  const readOnly = agent.permissions === 'read-only', whole = !agent.tools && !readOnly
  const tools = (agent.tools ?? ALL_TOOLS).filter(t => !readOnly || READ_TOOLS.includes(t))
  const sdlc = connectors.find(c => c.builtin)
  return [
    { id: 'prompt', title: tr('ui.agent_context.agent_prompt'), color: 'bg-violet-500', items: [
      { id: 'prompt', label: agent.name, about: agent.systemPrompt?.trim() ? tr('ui.agent_context.start_of_the_system_prompt') : tr('ui.agent_context.empty_the_agent_gets_you', { agentName: agent.name }), locked: true,
        tokens: count(agent.systemPrompt?.trim() || tr('prompts.runner.you_are', { agentName: agent.name })), text: agent.systemPrompt || '' },
    ] },
    { id: 'skills', title: tr('ui.agent_context.skills'), color: 'bg-fuchsia-400', items: agent.skills.map(s => {
      const sk = skills.find(x => x.name === s)
      return { id: `skill:${s}`, label: s, about: sk ? tr('ui.agent_context.the_system_prompt_has_only') : tr('ui.agent_context.the_organization_has_no_such'), tokens: sk ? count(`- ${s}: ${skillAbout(sk)}`) : 0, text: sk?.body ?? '' }
    }) },
    { id: 'task', title: tr('ui.agent_context.task_and_cycle'), color: 'bg-teal-400', items: [
      { id: 'task:block', label: tr('ui.agent_context.cycle_section'), about: tr('ui.agent_context.template_the_cycle_and_its'), locked: true, tokens: count(TASK_BLOCK), text: TASK_BLOCK },
      { id: 'task:prompt', label: tr('ui.agent_context.task_text'), about: tr('ui.agent_context.template_of_the_first_message'), locked: true, tokens: count(TASK_PROMPT), text: TASK_PROMPT },
    ] },
    { id: 'tools', title: tr('ui.agent_context.tools'), color: 'bg-amber-400', items: [...tools.map(t => ({
      id: `tool:${t}`, label: t, about: tr('ui.agent_context.toolabout_tooltokens_toolsmeasured_not_measured', { TOOLABOUT: TOOL_ABOUT[t] ?? '', TOOLTOKENS: !!(TOOL_TOKENS[t]), TOOLSMEASURED: (TOOL_TOKENS[t]) ? TOOLS_MEASURED : '' }), tokens: TOOL_TOKENS[t] ?? 400, est: !TOOL_TOKENS[t], text: '',
    })), ...(whole ? [REST] : [])] },
    { id: 'mcp:sdlc', title: 'MCP · sdlc', color: 'bg-orange-400', items: (sdlc?.agent ?? []).map(m => ({
      id: `mcp:sdlc.${m.name}`, label: m.name, about: SDLC_TOOLS[m.name], locked: true, tokens: m.tokens, text: '',
    })) },
    ...agent.mcp.filter(n => n !== 'sdlc').map(name => connectors.find(s => s.name === name && !s.builtin)).filter((s): s is Connector => !!s).map(s => ({
      id: `mcp:${s.name}`, title: `MCP · ${s.name}`, color: 'bg-orange-300', items: (s.methods ?? []).map(m => ({
        id: `mcp:${s.name}.${m.name}`, label: m.name, about: tr('ui.agent_context.about_writes_changes_data', { about: m.about, writes: !!(m.writes) }), locked: true, tokens: m.tokens, text: '',
      })),
    })),
  ]
}

export function AgentContext({ agent, set }: { agent: Agent; hints?: Record<string, string>; set: (p: Partial<Agent>) => void }) {
  const off = new Set(agent.contextOff ?? [])
  const connectors = useLiveQuery(() => db.connectors.where('orgId').equals(agent.orgId).toArray(), [agent.orgId]) ?? []
  const skills = useLiveQuery(() => db.skills.where('orgId').equals(agent.orgId).toArray(), [agent.orgId]) ?? []
  // the agent's latest real run: its first turn is the context as the model actually received it
  const measured = useLiveQuery(async () => (await db.runs.where('orgId').equals(agent.orgId).filter(r => r.agent === agent.name && !!r.turns?.length).sortBy('startedAt')).at(-1), [agent.orgId, agent.name])
  const counter = useCounter()
  const count = counter ?? ((s: string) => Math.ceil(s.length / 3.6))
  const ls = layers(agent, skills, connectors, count)
  const on = (i: Item) => i.locked || !off.has(i.id)
  const flip = (ids: string[], v: boolean) => {
    const n = new Set(off)
    ids.forEach(id => { v ? n.delete(id) : n.add(id) })
    set({ contextOff: [...n] })
  }
  const sum = (l: Layer) => l.items.filter(on).reduce((m, i) => m + i.tokens, 0)
  const total = ls.reduce((m, l) => m + sum(l), 0)
  const [open, setOpen] = useState<Set<string>>(new Set(['rules']))
  const [live, setLive] = useState(false)

  return (
    <div className="space-y-4">
      <div className={`${itemCard} p-4`}>
        <div className="flex items-baseline gap-2">
          <span className="text-xl font-semibold tabular-nums text-zinc-50">{fmtTokens(total)}</span>
          <span className="text-sm text-zinc-500">{tr('ui.agent_context.tokens_come_from_the_runner')}{' '}{((total / WINDOW) * 100).toFixed(1)}{tr('ui.agent_context.of_the_window')}</span>
          {/* how it was counted, behind the «i» */}
          <InfoHint label={tr('ui.agent_context.how_it_is_counted')}>
            <p>{measured?.turns[0]
              ? tr('ui.agent_context.measured_on_the_last_run', { step: measured.step, inTok: fmtTokens(measured.turns[0].inTok + measured.turns[0].cached) })
              : tr('ui.agent_context.this_agent_has_not_run')}</p>
            <p className="mt-1.5">{tr('ui.agent_context.counted_by_a_tokenizer_from')}</p>
          </InfoHint>
          {/* a shot agent lives only inside a task, so its context is seen in that task's audit; a static agent lives on, and its
              one long session is shown here */}
          {agent.lifetime === 'static' && <button onClick={() => setLive(true)} className="ml-auto flex items-center gap-1.5 text-sm font-medium text-violet-400 hover:text-violet-300"><Activity className="h-4 w-4" />{tr('ui.agent_context.live_session')}</button>}
        </div>
        <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
          {ls.map(l => { const t = sum(l); return t ? <span key={l.id} title={`${l.title}: ${fmtTokens(t)}`} className={`${l.color} border-r border-[var(--pane)] last:border-0`} style={{ width: `${(t / total) * 100}%` }} /> : null })}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
          {ls.filter(l => sum(l)).map(l => <span key={l.id} className="flex items-center gap-1.5"><i className={`h-2 w-2 rounded-sm ${l.color}`} />{l.title} {fmtTokens(sum(l))}</span>)}
        </div>
      </div>

      {ls.map(l => {
        const can = l.items.filter(i => !i.locked)
        const allOn = can.length > 0 && can.every(on), anyOn = can.some(on)
        const expanded = open.has(l.id)
        return (
          <section key={l.id} className="overflow-hidden rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/[0.08]">
            <div className="flex items-center gap-3 px-3 py-2.5">
              <button onClick={() => setOpen(s => { const n = new Set(s); n.has(l.id) ? n.delete(l.id) : n.add(l.id); return n })} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                <ChevronRight className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${expanded ? 'rotate-90' : ''}`} />
                <i className={`h-2.5 w-2.5 shrink-0 rounded-sm ${l.color}`} />
                <span className="flex min-w-0 items-center gap-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-0">
                  <span className="max-w-full truncate text-sm font-medium text-zinc-100">{l.title}</span>
                  <span className="shrink-0 text-xs tabular-nums text-zinc-500">{tr('ui.agent_context.of', { itemsLength: l.items.filter(on).length, itemsLength2: l.items.length })}</span>
                </span>
              </button>
              <span className="w-20 text-right text-xs tabular-nums text-zinc-400 max-sm:w-auto">{fmtTokens(sum(l))}</span>
              {can.length ? <Toggle label="" on={anyOn} onChange={() => flip(can.map(i => i.id), !allOn && !anyOn ? true : !anyOn)} /> : <span className="grid w-8 place-items-center"><Lock className="h-3.5 w-3.5 text-zinc-600" /></span>}
            </div>
            {expanded && l.items.length > 0 && (
              <div className="border-t-[0.5px] border-white/[0.07]">
                {l.items.map(i => (
                  <div key={i.id} className={`flex items-center gap-3 py-2 pl-[52px] pr-3 max-sm:pl-3 ${on(i) ? '' : 'opacity-45'}`}>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-sm text-zinc-100">{i.label}</div>
                      {i.about && <div className="truncate text-xs text-zinc-500">{i.about}</div>}
                    </div>
                    <span className="w-20 text-right text-xs tabular-nums text-zinc-500 max-sm:w-auto">{i.est ? '≈ ' : ''}{fmtTokens(i.tokens)}</span>
                    {i.locked ? <span className="grid w-8 place-items-center" title={tr('ui.agent_context.always_in_context')}><Lock className="h-3.5 w-3.5 text-zinc-600" /></span> : <Toggle label="" on={on(i)} onChange={v => flip([i.id], v)} />}
                  </div>
                ))}
              </div>
            )}
            {expanded && !l.items.length && <div className="border-t-[0.5px] border-white/[0.07] py-3 pl-[52px] text-xs text-zinc-500">{tr('ui.agent_context.empty')}</div>}
          </section>
        )
      })}

      {live && <LiveSession agent={agent} onClose={() => setLive(false)} />}
    </div>
  )
}

/** The static agent's one long session: its turns across every task it took, in the task audit view. */
function LiveSession({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const data = useLiveQuery(async () => {
    const [agents, flows, tasks] = await Promise.all([db.agents.where('orgId').equals(agent.orgId).toArray(), db.flows.toArray(), db.tasks.toArray()])
    const byFlow = new Map(flows.map(f => [f.id, orderedSteps(f)]))
    const made = tasks.filter(t => t.sample).flatMap(t => { const steps = byFlow.get(t.flowId); return steps ? buildRuns(t, steps, agents).filter(r => r.agent === agent.name) : [] })
    const real = (await db.runs.where('orgId').equals(agent.orgId).filter(r => r.agent === agent.name).sortBy('startedAt'))
    const subs = await db.subscriptions.where('orgId').equals(agent.orgId).toArray()
    const runs = sessionsOf([...made, ...real.map(r => ({ ...r, account: accountName(r.subscriptionId, subs) }))])
    if (runs.length) return runs
    // no task has reached it yet: its standing session is on duty, waiting
    const duty = { id: 'duty', type: 'stage', position: { x: 0, y: 0 }, data: { kind: 'step', title: tr('ui.agent_context.on_duty'), agent: agent.name, skill: agent.skills?.[0] } } as unknown as StageNode
    const task = { id: `live-${agent.id}`, key: 1, title: tr('ui.agent_context.on_duty'), description: '', projectId: '', flowId: '', stepId: 'duty', state: 'running', priority: 'normal', createdAt: Date.now() - 3 * 3600_000, updatedAt: Date.now() } as unknown as Task
    return sessionsOf(buildRuns(task, [duty], agents).filter(r => r.agent === agent.name))
  }, [agent.id])
  if (!data) return null
  return <AgentTrace title={tr('ui.agent_context.live_session_2', { agentName: agent.name })} runs={data} start={Math.max(0, data.length - 1)} onClose={onClose} />
}
