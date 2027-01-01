import { date, said, tr } from './i18n'
import { ready, signedOut, spentUntil } from './limits'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLive as useLiveQuery } from './live'
import { nextAccount } from './queue'
import { onPlaces } from './places'
import { ChevronLeft, Copy, Layers, Plus, Trash2, Workflow } from 'lucide-react'
import {
  ALL_SKILLS, ALL_TOOLS, ENGINES, PROVIDERS, db, renameWorker, uid,
  type Agent, type Engine, type Flow, type Pool, type Secret, type Subscription,
} from './db'
import { assigneeOf } from './taskui'
import { catalogItem, ConfirmDialog, RowMenu, Segmented, SectionHead, SettingsGroup, SettingsRow, Tile, Toggle, btnDanger, input, itemCard } from './ui'
import { Editable } from './Editable'
import { Select, type Option } from './Select'
import { HERE, HERE_NAME, MachineIcon, connectAction, lackOf, placeOf, placeOptions, useHere, useMachines } from './runtime'
import { MarkdownField } from './Markdown'
import { useHelper } from './Helper'
import { IconPicker, agentGlyph } from './icons'
import { byOrder, saveOrder, useReorder } from './reorder'
import { MultiPicker } from './MultiPicker'
import { useAssistant } from './ai'
import { LogoMark } from './Logo'
import { AgentStats } from './AgentStats'
import { engineProvider, fallbackModels, freshFirst, LEVEL_NAMES, levelOf, levelsOf, modelLabel, pairFits } from './models'
import { AgentContext } from './AgentContext'
import { api } from './sync'
import { freeName } from './keys'

type Tab = 'overview' | 'prompt' | 'context' | 'abilities' | 'access' | 'stats'
const TABS: Array<[Tab, string]> = [['overview', tr('ui.agents.overview')], ['prompt', tr('ui.agents.prompt')], ['context', tr('ui.agent_trace.context')], ['abilities', tr('ui.agents.capabilities')], ['access', tr('ui.agents.access')], ['stats', tr('ui.agents.statistics')]]
const PERMS: Record<string, string> = { 'read-only': tr('shared.runner.read_only'), ask: tr('shared.runner.asks'), auto: tr('shared.runner.auto'), bypass: tr('shared.runner.no_limits') }
const ENGINE_NAME = Object.fromEntries(ENGINES) as Record<Engine, string>

export function Agents({ orgId }: { orgId: string }) {
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray().then(l => l.sort(byOrder)), [orgId])
  const subs = useLiveQuery(() => db.subscriptions.where('orgId').equals(orgId).sortBy('createdAt'), [orgId])
  const secrets = useLiveQuery(() => db.secrets.where('orgId').equals(orgId).sortBy('createdAt'), [orgId]) ?? []
  const skills = useLiveQuery(() => db.skills.where('orgId').equals(orgId).sortBy('createdAt'), [orgId])
  const pools = useLiveQuery(() => db.pools.where('orgId').equals(orgId).sortBy('createdAt'), [orgId]) ?? []
  const flows = useLiveQuery(async () => {
    const pids = (await db.projects.where('orgId').equals(orgId).toArray()).map(p => p.id)
    return db.flows.where('projectId').anyOf(pids).toArray()
  }, [orgId]) ?? []
  const running = useLiveQuery(() => db.tasks.filter(t => t.state === 'running').toArray(), []) ?? []
  // who is busy right now: a running task on a step this agent holds (or the task's executor)
  const busy = (name: string) => running.filter(t => t.stepId !== 'done' && assigneeOf(t, flows.find(f => f.id === t.flowId)?.nodes.find(n => n.id === t.stepId), []) === name).length
  const [selId, setSelId] = useState<string | null>(null)
  const agent = selId === MF ? undefined : agents?.find(a => a.id === selId) ?? agents?.[0]
  const assistant = useAssistant(orgId)
  useEffect(() => onPlaces(id => {
    const a = id.startsWith('agent:') ? agents?.find(x => x.name === id.slice(6)) : undefined
    if (a) setSelId(a.id)
    return !!a
  }), [agents])
  // what it names was deleted: the account the server gives it now, or none
  const onNow = (a: Agent): Agent => !a.subscriptionId || [...pools, ...subs ?? []].some(x => x.id === a.subscriptionId) ? a : { ...a, subscriptionId: nextAccount(a, subs ?? [], s => ready(s, secrets))?.id }

  const free = async (name: string) => freeName(name, (await db.agents.where('orgId').equals(orgId).toArray()).map(a => a.name))
  const add = async () => {
    // an account that can run it: the first one signed in, through its pool when it has one
    const sub = subs?.find(s => ready(s, secrets)) ?? subs?.[0], home = pools.find(p => sub && p.members.includes(sub.id))
    const a: Agent = {
      id: uid(), orgId, name: await free(tr('ui.agents.new_agent')), lifetime: 'task', subscriptionId: home?.id ?? sub?.id, model: sub?.models[0] ?? '',
      engine: sub?.provider === 'openai' ? 'codex' : 'claude-code',
      thinking: 'medium', skills: [], mcp: [], permissions: 'ask', isolation: 'worktree',
      memory: { project: true, own: false }, systemPrompt: '', createdAt: Date.now(),
    }
    await db.agents.add(a); setSelId(a.id)
  }
  const reorder = useReorder('agent', agents ?? [], saveOrder(db.agents))
  // every list entity: create, rename, reorder, duplicate, delete with a confirm
  const [doomed, setDoomed] = useState<Agent | null>(null)
  const duplicate = async (a: Agent) => { const c = { ...a, id: uid(), name: await free(tr('ui.agents.copy', { aName: a.name })), createdAt: Date.now(), order: (a.order ?? 0) + 0.5 }; await db.agents.add(c); setSelId(c.id) }
  const usedIn = (name: string) => flows.flatMap(f => f.nodes.filter(n => n.data.agent === name).map(n => ({ flow: f, step: n.data.title })))

  return (
    <div className="flex h-full">
      {/* on a phone one at a time: the list, then the agent with a way back */}
      <div className={`w-72 shrink-0 space-y-1 overflow-y-auto px-3 py-3 max-sm:w-full ${selId ? 'max-sm:hidden' : ''}`}>
        <button onClick={e => { if (e.detail < 2) void add() /* not the second press of a double click */ }} className="!mb-3 flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-violet-400 hover:bg-violet-500/10">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-violet-500/15"><Plus className="h-3.5 w-3.5" strokeWidth={2.5} /></span>{' '}{tr('ui.agents.new_agent')}
        </button>
        {/* MetaFrame's own agent, pinned first */}
        <button onClick={() => setSelId(MF)}
          className={`${catalogItem} items-center ${selId === MF ? 'bg-white/10' : 'hover:bg-white/[0.04]'}`}>
          <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg bg-white/[0.06]"><LogoMark size={22} /></span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-zinc-100">{tr('ui.agents.metaframe_agent')}</div>
            <div className="mt-0.5 truncate text-xs text-zinc-500">{assistant ? prettyModel(assistant.model) : tr('ui.agents.not_chosen')}</div>
          </div>
        </button>
        <div className="h-3" />
        {agents?.map(a => {
          const AIcon = agentGlyph(a)
          const sub = subs?.find(s => s.id === a.subscriptionId) ?? subs?.find(s => s.id === pools.find(p => p.id === a.subscriptionId)?.members[0])
          const b = busy(a.name)
          return (
            <div key={a.id} className="group relative">
              <button onClick={() => setSelId(a.id)} {...reorder.props(a.id)}
                className={`relative ${catalogItem} items-center !pr-11 ${reorder.dim(a.id)} ${a.id === agent?.id ? 'bg-white/10' : 'group-hover:bg-white/[0.04]'}`}>
                {reorder.line(a.id)}
                <Tile color={sub ? PROVIDERS[sub.provider].color : '#8e8e93'} size={34}><AIcon /></Tile>
                <div className="min-w-0 flex-1">
                  <Editable value={a.name} to={`agent:${a.id}`} onSave={n => renameWorker('agent', orgId, a.id, n)} className="block truncate text-sm font-medium text-zinc-100" />
                  {/* model and whether it works now, not a count of steps */}
                  <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-zinc-500">
                    {b > 0 && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />}
                    <span className="truncate">{b > 0 ? <span className="text-sky-300">{b > 1 ? tr('ui.agents.working_on', { b }) : tr('ui.admin_page.running')}</span> : prettyModel(a.model) || tr('ui.agents.no_model')}</span>
                  </div>
                </div>
              </button>
              <RowMenu className="absolute right-2.5 top-1/2 -translate-y-1/2" items={[
                { label: tr('ui.agents.duplicate'), icon: <Copy />, onClick: () => duplicate(a) },
                { label: tr('ui.agents.delete_agent'), icon: <Trash2 />, danger: true, onClick: () => setDoomed(a) },
              ]} />
            </div>
          )
        })}
      </div>
      <div className={`relative min-w-0 flex-1 overflow-y-auto ${selId ? '' : 'max-sm:hidden'}`}>
        <button onClick={() => setSelId(null)} className="ml-3 mt-3 flex h-7 items-center gap-1 rounded-lg bg-white/[0.06] pl-1.5 pr-2.5 text-sm font-medium text-zinc-100 sm:hidden"><ChevronLeft className="h-4 w-4" />{tr('ui.agents.agents')}</button>
        {selId === MF && subs && <MetaFrameAgent orgId={orgId} subs={subs.filter(s => s.provider === 'anthropic')} />}
        {agent && subs && <AgentPage key={agent.id} agent={onNow(agent)} subs={subs} pools={pools} secrets={secrets}
          skillNames={skills?.map(x => x.name) ?? ALL_SKILLS} skillHints={Object.fromEntries((skills ?? []).map(x => [x.name, x.description]))}
          usedIn={usedIn(agent.name)} onDelete={() => setDoomed(agent)} />}
      </div>
      {doomed && <ConfirmDialog title={tr('ui.agents.delete_agent_2', { doomedName: doomed.name })} action={tr('ui.agents.delete')} onClose={() => setDoomed(null)}
        text={usedIn(doomed.name).length ? tr('ui.agents.it_is_on_the_steps', { doomedName: usedIn(doomed.name).map(u => u.step).join(', '), some: !!(agents?.some(a => a.id !== doomed.id && a.name === doomed.name)), doomedName2: (agents?.some(a => a.id !== doomed.id && a.name === doomed.name)) ? doomed.name : '' }) : tr('ui.agents.it_is_not_used_anywhere')}
        onConfirm={async () => { await db.agents.delete(doomed.id); if (selId === doomed.id) setSelId(null) }} />}
    </div>
  )
}

const MF = 'metaframe'

/**
 * The agent MetaFrame itself runs on: «Улучшить», a cycle or a skill from words, the project manager.
 * Only which subscription and model; it is not one of the cycle agents.
 */
function MetaFrameAgent({ orgId, subs }: { orgId: string; subs: Subscription[] }) {
  const assistant = useAssistant(orgId)
  const set = (subscriptionId: string, model: string) => db.orgs.update(orgId, { assistant: { subscriptionId, model } })
  return (
    <div className="page-read">
      <div className="flex items-center gap-3.5">
        <span className="grid h-12 w-12 place-items-center rounded-xl bg-white/[0.06]"><LogoMark size={32} /></span>
        <h1 className="text-xl font-semibold text-zinc-50">{tr('ui.agents.metaframe_agent')}</h1>
      </div>
      <div className="mt-8 grid grid-cols-2 gap-3">
        <label className="block"><div className="mb-1.5 text-xs text-zinc-500">{tr('shared.pm_tools.subscription')}</div>
          <Select value={assistant?.sub.id ?? ''} placeholder={tr('shared.pm_tools.subscription')} onChange={v => { const s = subs.find(x => x.id === v); if (s) set(s.id, s.models[0]) }}
            footer={subs.some(signedOut) && addSub}
            options={subs.map(s => ({ value: s.id, label: s.name, off: signedOut(s), hint: signedOut(s) ? tr('events.accounts.not_signed_in') : undefined, icon: <span className="block h-2 w-2 shrink-0 rounded-full" style={{ background: PROVIDERS[s.provider].color }} /> }))} /></label>
        <label className="block"><div className="mb-1.5 text-xs text-zinc-500">{tr('shared.pm_tools.model')}</div>
          <Select value={assistant?.model ?? ''} placeholder={tr('shared.pm_tools.model')} mono onChange={v => v && assistant && set(assistant.sub.id, v)}
            options={freshFirst(assistant?.sub.models ?? []).map(m => ({ value: m, label: m }))} /></label>
      </div>
    </div>
  )
}

/** A fact in the summary header: small label above, value below; clicking it opens the tab where it is edited. */
/** claude-opus-5-6 → Opus 5.6; other ids stay as they are. */
const prettyModel = (m?: string) => m && modelLabel(m)

function Fact({ label, value, onClick, warn }: { label: string; value: ReactNode; onClick: () => void; warn?: boolean }) {
  return (
    <button onClick={onClick} className="min-w-0 rounded-lg px-3 py-2 text-left hover:bg-white/[0.05]">
      <div className="text-xs text-zinc-500">{label}</div>
      <div title={typeof value === "string" ? value : undefined} className={`mt-0.5 line-clamp-2 text-base font-semibold leading-5 ${warn ? 'text-amber-300' : 'text-zinc-100'}`}>{value}</div>
    </button>
  )
}

const leftOf = (s: Subscription, now: number) => s.limit5h == null || (s.reset5hAt != null && s.reset5hAt <= now) ? 100 : s.limit5h
const spentOf = (s: Subscription, now: number) => spentUntil(s, now) !== undefined
const when = (t?: number) => t ? date(t, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

/**
 * The account the next task would run on, by the runner's rule: a pool gives the member of
 * the engine's provider with most of the 5-hour limit left (or the first, 'in-order'); a subscription is that one alone.
 * The note is only for a problem: a working account needs no line under the facts.
 */
function accountFact(agent: Agent, engine: string, subs: Subscription[], pool?: Pool): { value: string; warn: boolean; note: string } {
  const now = Date.now()
  const provider = engineProvider(engine) ?? 'anthropic'
  if (pool) {
    const members = pool.members.map(id => subs.find(s => s.id === id)).filter((s): s is Subscription => !!s && s.provider === provider)
    const usable = members.filter(s => !signedOut(s) && !spentOf(s, now))
    const next = pool.strategy === 'in-order' ? usable[0] : usable.reduce<Subscription | undefined>((b, s) => !b || leftOf(s, now) > leftOf(b, now) ? s : b, undefined)
    if (!next) return { value: !members.length ? tr('ui.agents.no_accounts') : members.every(signedOut) ? tr('events.accounts.not_signed_in') : tr('ui.agents.all_used_up'), warn: true, note: members.length ? members.every(signedOut) ? tr('ui.agents.no_account_in_pool_is', { poolName: pool.name }) : tr('ui.agents.pool_has_no_signed_in', { poolName: pool.name }) : tr('ui.agents.pool_has_no_accounts_for', { poolName: pool.name, engine }) }
    return { value: next.name, warn: false, note: '' }
  }
  const sub = subs.find(s => s.id === agent.subscriptionId)
  if (!sub) return { value: tr('ui.agents.not_chosen_2'), warn: true, note: tr('ui.agents.choose_a_subscription_or_a') }
  if (sub.provider !== provider) return { value: tr('ui.agents.does_not_fit'), warn: true, note: tr('ui.agents.subscription_does_not_serve_the', { subName: sub.name, engine }) }
  if (signedOut(sub)) return { value: tr('events.accounts.not_signed_in'), warn: true, note: tr('ui.agents.subscription_is_not_signed_in', { subName: sub.name }) }
  if (spentOf(sub, now)) {
    const at = spentUntil(sub, now)
    return { value: tr('ui.agents.limit_until', { at: when(at) }), warn: true, note: tr('ui.agents.subscription_used_up_its_limit', { subName: sub.name }) }
  }
  return { value: sub.name, warn: false, note: '' }
}

const accountsOf = (id: string | undefined, subs: Subscription[], pools: Pool[]) => { const ids = pools.find(p => p.id === id)?.members ?? [id]; return subs.filter(s => ids.includes(s.id)) }
const openSubs = () => window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'subs' }))
const addSub = <button onClick={openSubs} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-violet-400 hover:bg-white/[0.07]"><Plus className="h-3.5 w-3.5" />{tr('ui.agents.add_subscription')}</button>

function AgentPage({ agent, subs, pools, secrets, skillNames, skillHints, usedIn, onDelete }: {
  agent: Agent; subs: Subscription[]; pools: Pool[]; secrets: Secret[]; skillNames: string[]; skillHints: Record<string, string>
  usedIn: Array<{ flow: Flow; step: string }>; onDelete: () => void
}) {
  const mcpNames = (useLiveQuery(() => db.connectors.where('orgId').equals(agent.orgId).toArray(), [agent.orgId]) ?? []).map(c => c.name)
  const [tab, setTab] = useState<Tab>('overview')
  const set = (patch: Partial<Agent>) => db.agents.update(agent.id, patch)
  const ownTools = useRef<string[]>(ALL_TOOLS)   // the list a look at «Все» must not lose
  const level = levelOf(agent.model, agent.thinking)
  const roleHelper = useHelper({ orgId: agent.orgId, field: 'role', spot: `role:${agent.id}`, value: agent.role ?? '', onChange: v => void set({ role: v }), at: { agentId: agent.id } })
  const promptHelper = useHelper({ orgId: agent.orgId, field: 'prompt', spot: `prompt:${agent.id}`, value: agent.systemPrompt ?? '', onChange: v => void set({ systemPrompt: v }), at: { agentId: agent.id } })
  const pool = pools.find(p => p.id === agent.subscriptionId)
  const sub = subs.find(s => s.id === agent.subscriptionId) ?? subs.find(s => s.id === pool?.members[0])
  const engine = agent.engine ?? (sub?.provider === 'openai' ? 'codex' : 'claude-code')
  const machines = useMachines(agent.orgId), hereNow = useHere(agent.orgId)
  // by the default another engine may have another place
  const placeBy = (e: Engine, environment = agent.environment) => placeOf({ environment, engine: e }, machines)
  const ours = (id: string) => id === HERE || !!machines.list.find(r => r.id === id)?.cloud   // under the subscriptions here
  const place = placeBy(engine), away = !ours(place), runtime = machines.list.find(r => r.id === place)
  // only what runs together can be taken: an engine with a signed-in account, an account of the engine's kind, a model of
  // that account; the rest is grey and says why
  const serving = (id: string | undefined, e: string) => accountsOf(id, subs, pools).filter(s => s.provider === engineProvider(e) && ready(s, secrets))
  // on another machine the engines are its own, under its own sign-in: no account of this server is needed or asked
  const whyThere = (e: Engine) => {
    const r = machines.list.find(x => x.id === placeBy(e))
    return r ? lackOf(r, e) : tr('ui.agents.runtime_disconnected')
  }
  const agyHere = hereNow ? lackOf(hereNow, 'antigravity') : tr('ui.agents.checking')
  // Antigravity without a Google subscription runs on this computer's own sign-in, as before Google subscriptions
  const google = subs.some(s => s.provider === 'google' && ready(s, secrets)), ownLogin = away || engine === 'antigravity' && !google && place === HERE
  const why = (e: Engine) => !engineProvider(e) ? tr('ui.agents.not_working_yet') : !ours(placeBy(e)) ? whyThere(e) : e === 'antigravity' && !accountFor(e) && placeBy(e) === HERE ? agyHere : subs.some(s => s.provider === engineProvider(e) && ready(s, secrets)) ? undefined : tr('ui.agents.add_a_subscription_first')
  const whyAccount = (id: string) => serving(id, engine).length ? undefined : accountsOf(id, subs, pools).some(s => s.provider === engineProvider(engine)) ? tr('events.accounts.not_signed_in') : tr('ui.agents.not_for', { ENGINENAME: ENGINE_NAME[engine] })
  // which models that sign-in has is not known here: every one of the engine's provider is offered
  const theirs = (e: string) => e === 'antigravity' ? ['agy-auto'] : [...new Set([...subs.filter(s => s.provider === engineProvider(e)).flatMap(s => s.models), ...fallbackModels(engineProvider(e) ?? '')])].filter(m => pairFits(e, m))
  const on = ownLogin ? [] : serving(agent.subscriptionId, engine), open = new Set(ownLogin ? theirs(engine) : on.flatMap(s => s.models))
  const known = ownLogin ? [] : accountsOf(agent.subscriptionId, subs, pools).filter(s => s.provider === engineProvider(engine)).flatMap(s => s.models)
  const modelOptions = (cur?: string) => freshFirst([...open, ...known, ...(open.size || known.length ? [] : fallbackModels(engineProvider(engine) ?? '')), ...(cur ? [cur] : [])]).map(m => ({
    value: m, label: modelLabel(m), off: !open.has(m) && !(ownLogin && pairFits(engine, m)), hint: open.has(m) || ownLogin && pairFits(engine, m) ? undefined : !pairFits(engine, m) ? tr('ui.agents.not_for', { ENGINENAME: ENGINE_NAME[engine] }) : on.length ? tr('ui.agents.not_in_the_subscription') : tr('events.accounts.not_signed_in') }))
  /** The engine, the account and the models change together, so no half of an impossible pair is ever saved. */
  const fit = (e: Engine, account: string | undefined, more: Partial<Agent> = {}) => {
    const got = [...new Set(serving(account, e).flatMap(s => s.models))], keep = (m?: string) => !!m && pairFits(e, m) && (!got.length || got.includes(m))
    set({ ...more, engine: e, subscriptionId: account, model: keep(agent.model) ? agent.model : got[0] ?? fallbackModels(engineProvider(e) ?? '')[0] ?? agent.model, ...(agent.fallbackModel && !keep(agent.fallbackModel) ? { fallbackModel: '' } : {}) })
  }
  const accountFor = (e: Engine) => serving(agent.subscriptionId, e).length ? agent.subscriptionId : [...pools, ...subs].find(x => serving(x.id, e).length)?.id
  // When two machines share no engine, neither half of the new pair can be picked separately.
  const engineOptions = ENGINES.flatMap<Option<string> & { engine: Engine; environment?: string }>(([e, label]) => {
    const reason = why(e)
    const choices = []
    if (reason && engineProvider(e)) {
      if (away && (e === 'antigravity' ? !agyHere : accountFor(e))) choices.push({ id: HERE, name: HERE_NAME })
      choices.push(...machines.list.filter(r => !lackOf(r, e) && (!r.cloud || accountFor(e))))
    }
    return [
      ...!choices.length || engine === e ? [{ value: e, label, hint: reason, engine: e, off: !!reason }] : [],
      ...choices.map(r => ({ value: `${e}:${r.id}`, label, hint: r.name, engine: e, environment: r.id })),
    ]
  })
  const takeEngine = (value: string) => {
    const choice = engineOptions.find(o => o.value === value)
    if (!choice || choice.off) return
    const { engine: e, environment } = choice
    const move = environment ? { environment } : {}
    if ((e !== 'antigravity' || accountFor(e)) && ours(placeBy(e, environment))) return fit(e, accountFor(e), move)
    const keep = (m?: string) => !!m && pairFits(e, m)   // the account chosen here stays for the way back
    set({ ...move, engine: e, model: keep(agent.model) ? agent.model : theirs(e)[0] ?? agent.model, ...(agent.fallbackModel && !keep(agent.fallbackModel) ? { fallbackModel: '' } : {}) })
  }
  /** Back on this computer the engine needs an account here again, and a model that account has. */
  const takeRuntime = (id: string) => (engine !== 'antigravity' || accountFor(engine)) && ours(placeBy(engine, id)) && away && accountFor(engine) ? fit(engine, accountFor(engine), { environment: id || undefined }) : set({ environment: id || undefined })
  const broken = !engineProvider(engine) ? tr('ui.agents.does_not_work_yet_choose', { ENGINENAME: ENGINE_NAME[engine] ?? engine })
    : !pairFits(engine, agent.model) ? tr('ui.agents.does_not_work_with_choose', { model: modelLabel(agent.model), ENGINENAME: ENGINE_NAME[engine] })
    : runtime && whyThere(engine) ? tr('ui.agents.runtime_lacks_tasks_wait', { runtimeName: runtime.name, some: runtime.engines.some(x => x.engine === engine) ? tr('ui.agents.sign_in', { ENGINENAME: ENGINE_NAME[engine] }) : ENGINE_NAME[engine] }) : ''
  const num = `${input} w-24 text-right`
  // none by default; numbers with no switch are from before it, and they hold
  const limited = agent.limitsOn ?? !!(agent.budgetUsd || agent.maxTurns || agent.timeoutMin)
  const limit = (k: 'budgetUsd' | 'maxTurns' | 'timeoutMin', step?: string) => <input type="number" min="0" step={step} placeholder={tr('ui.agents.no')} className={num} value={agent[k] || ''} onChange={e => set({ limitsOn: true, [k]: +e.target.value || undefined })} />
  // which account would take its next task, read from the subscriptions, zero tokens: no paid probe on open or on
  // click; a click re-reads login and limits from the accounts
  const [checking, setChecking] = useState(false)
  const recheck = async () => {
    setChecking(true)
    try { await api(`/api/orgs/${encodeURIComponent(agent.orgId)}/subscriptions/status?fresh=1`) } catch { /* offline: the docs keep the last read */ } finally { setChecking(false) }
  }
  const acc = accountFact(agent, engine, subs, pool)

  return (
    <div className="page-read">
      {/* Summary header: who it is and the five facts that matter */}
      <div className="flex items-center gap-4">
        {(() => { const I = agentGlyph(agent); const c = sub ? PROVIDERS[sub.provider].color : '#8e8e93'
          return <IconPicker value={agent.icon} color={c} onChange={k => set({ icon: k })}><Tile color={c} size={48}><I /></Tile></IconPicker> })()}
        <div className="min-w-0 flex-1">
          <Editable once id={`agent:${agent.id}`} value={agent.name} onSave={n => renameWorker('agent', agent.orgId, agent.id, n)} label={tr('shared.enrich.agent_name')}
            className="-mx-1 block truncate px-1 text-xl font-semibold leading-7 text-zinc-50" />
          {roleHelper.offer ?? <div className="-mx-1 flex items-end gap-2 rounded-lg hover:bg-white/[0.03] focus-within:bg-white/[0.05]">
            <input value={agent.role ?? ''} onChange={e => set({ role: e.target.value })} placeholder={tr('ui.agents.add_a_role_description')}
              className="h-[26px] min-w-0 flex-1 bg-transparent px-1 text-sm text-zinc-400 outline-none placeholder:text-zinc-600" />
            {roleHelper.star}
          </div>}
        </div>
      </div>

      <div className={`mt-4 grid grid-cols-[repeat(auto-fit,minmax(100px,1fr))] ${itemCard} p-group`}>
        <Fact label={tr('ui.agents.where_it_works')} value={machines.name(place)} warn={away && !runtime?.online} onClick={() => setTab('overview')} />
        <Fact label={tr('shared.pm_tools.model')} value={prettyModel(agent.model) || tr('ui.agents.not_chosen_3')} warn={!!broken} onClick={() => setTab('overview')} />
        <Fact label={tr('ui.agent_trace.permissions')} value={PERMS[agent.permissions ?? 'ask']} warn={agent.permissions === 'bypass'} onClick={() => setTab('access')} />
        <Fact label={tr('ui.agents.task_budget')} value={limited && agent.budgetUsd ? tr('ui.agents.up_to', { budgetUsd: agent.budgetUsd }) : tr('ui.agents.no_limit')} onClick={() => setTab('access')} />
        {!ownLogin && <Fact label={tr('ui.agent_trace.account')} value={checking ? tr('ui.agents.checking_2') : acc.value} warn={!checking && acc.warn} onClick={() => { if (!checking) void recheck() }} />}
      </div>
      {(broken || !ownLogin && acc.note) && <div className={`mt-2 px-1 text-xs ${broken ? 'text-amber-300' : 'text-zinc-500'}`}>{said(broken || acc.note)}</div>}

      <div className="mt-6 flex justify-center">
        <div className="w-[640px] max-w-full overflow-x-auto rounded-full"><div className="w-max min-w-full"><Segmented size="sm" value={tab} onChange={setTab} options={TABS} /></div></div>
      </div>

      <div className="mt-6 space-y-6">
        {tab === 'overview' && <>
          <SettingsGroup title={tr('ui.agents.model_and_run')}>
            <SettingsRow label={tr('ui.agents.where_it_works')}>
              <div className="w-56 max-sm:w-40"><Select value={agent.environment ?? ''} onChange={takeRuntime} allowEmpty={engine === 'antigravity' && agyHere && placeBy(engine, '') === HERE ? undefined : tr('ui.agents.default', { engine: placeBy(engine, '') === HERE ? HERE_NAME.toLowerCase() : machines.name(placeBy(engine, '')) })}
                placeholder={machines.name(place)} emptyIcon={<MachineIcon r={machines.list.find(r => r.id === place)} className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
                options={placeOptions(machines, hereNow, engine)} action={connectAction} wide /></div>
            </SettingsRow>
            <SettingsRow label={tr('ui.agents.engine')} hint={tr('ui.agents.native_harness_tools_sessions_cache')}>
              <div className="w-56 max-sm:w-40"><Select value={engine} footer={ENGINES.some(([e]) => why(e) === tr('ui.agents.add_a_subscription_first')) && addSub}
                options={engineOptions} onChange={takeEngine} wide /></div>
            </SettingsRow>
            {!ownLogin && <SettingsRow label={tr('ui.agents.pool_or_subscription')}>
              <div className="w-56 max-sm:w-40"><Select value={agent.subscriptionId ?? ''}
                options={[
                  ...pools.map(p => ({ value: p.id, label: p.name, off: !!whyAccount(p.id), hint: whyAccount(p.id) ?? tr('ui.agents.pool'), icon: <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" /> })),
                  ...subs.map(s => ({ value: s.id, label: s.name, off: !!whyAccount(s.id), hint: whyAccount(s.id) ?? PROVIDERS[s.provider].label,
                    icon: <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PROVIDERS[s.provider].color }} /> })),
                ]}
                // the agent's model stays his choice; another one only when the new account has no such model
                onChange={v => v && fit(engine, v)} footer={addSub} /></div>
            </SettingsRow>}
            <SettingsRow label={tr('shared.pm_tools.model')}>
              <div className="w-56 max-sm:w-40"><Select value={agent.model} onChange={v => v && set({ model: v })} options={modelOptions(agent.model)} footer={!ownLogin && !on.length && addSub} /></div>
            </SettingsRow>
            {level && <SettingsRow label={tr('ui.agents.reasoning')}>
              <div className="w-[330px] max-w-full overflow-x-auto rounded-full"><Segmented size="sm" value={level} onChange={v => set({ thinking: v })} options={levelsOf(agent.model).map(l => [l, LEVEL_NAMES[l]])} /></div>
            </SettingsRow>}
            <SettingsRow label={tr('ui.agent_trace.session')} hint={agent.lifetime === 'static' ? tr('ui.agents.every_task_continues_one_long') : tr('ui.agents.one_session_leads_the_task')}>
              <div className="w-56"><Segmented size="sm" value={agent.lifetime ?? 'task'} onChange={v => set({ lifetime: v })} options={[['task', tr('ui.agents.per_task')], ['static', tr('shared.runner.one_for_everything')]]} /></div>
            </SettingsRow>
            <SettingsRow label={tr('ui.agents.fallback_model')} hint={tr('ui.agents.if_the_limit_is_used')}>
              <div className="w-56 max-sm:w-40"><Select value={agent.fallbackModel ?? ''} placeholder={tr('ui.agents.not_set')} allowEmpty={tr('ui.agents.not_set')} onChange={v => set({ fallbackModel: v })} options={modelOptions(agent.fallbackModel)} /></div>
            </SettingsRow>
          </SettingsGroup>

          <SettingsGroup title={tr('ui.agents.on_which_steps')} footer={usedIn.length ? undefined : tr('ui.agents.assign_the_agent_to_a')}>
            {usedIn.length ? usedIn.map((u, i) => (
              <div key={i} className="mx-3 flex items-center gap-2.5 py-2.5 text-sm">
                <Workflow className="h-4 w-4 shrink-0" style={{ color: u.flow.color }} />
                <span className="text-zinc-100">{u.flow.name}</span>
                <span className="text-zinc-500">{tr('ui.agents.step', { step: u.step })}</span>
              </div>
            )) : <div className="mx-3 py-2.5 text-sm text-zinc-500">{tr('ui.agents.not_in_any_cycle_yet')}</div>}
          </SettingsGroup>
        </>}

        {tab === 'prompt' && (
          // the shared markdown field, the same as task descriptions
          <section>
            <SectionHead title={tr('ui.agent_trace.system_prompt')} />
            {promptHelper.offer ?? <MarkdownField value={agent.systemPrompt} saved={() => db.agents.get(agent.id).then(a => a?.systemPrompt)} onChange={v => set({ systemPrompt: v })} minRows={16} placeholder={tr('ui.agents.you_are_a_developer')} action={promptHelper.star} />}
            <div className="mt-1.5 px-1 text-xs leading-snug text-zinc-500">{tr('ui.agents.give_the_agent_a_role')}</div>
          </section>
        )}

        {tab === 'context' && <AgentContext agent={agent} hints={skillHints} set={set} />}
        {tab === 'abilities' && <>
          <SettingsGroup title={tr('ui.agent_context.skills')}>
            <div className="p-3"><MultiPicker all={skillNames} hints={skillHints} value={agent.skills} onChange={v => set({ skills: v })} addLabel={tr('ui.agents.add_skill')} empty={tr('ui.agents.no_skills')} /></div>
          </SettingsGroup>
          <SettingsGroup title={tr('ui.agents.mcp_servers')}>
            <div className="p-3"><MultiPicker all={mcpNames} value={agent.mcp} onChange={v => set({ mcp: v })} addLabel={tr('ui.agents.connect_a_server')} empty={tr('ui.agents.no_servers')} /></div>
          </SettingsGroup>
          <SettingsGroup title={tr('ui.agents.engine_tools')}>
            <SettingsRow label={tr('ui.agents.what_is_available')}>
              <div className="w-56"><Segmented size="sm" value={agent.tools ? 'own' : 'all'} options={[['all', tr('ui.agents.all')], ['own', tr('ui.agents.own_list')]]}
                onChange={v => { if ((v === 'own') === !!agent.tools) return; if (agent.tools) ownTools.current = agent.tools; set({ tools: v === 'own' ? ownTools.current : undefined }) }} /></div>
            </SettingsRow>
            {agent.tools && <div className="p-3"><MultiPicker all={ALL_TOOLS} value={agent.tools} onChange={v => set({ tools: v })} addLabel={tr('ui.agents.allow_a_tool')} empty={tr('ui.agents.no_tools')} /></div>}
          </SettingsGroup>
        </>}

        {tab === 'access' && <>
          <SettingsGroup title={tr('ui.agent_trace.permissions')} footer={agent.permissions === 'bypass' ? tr('ui.agents.the_agent_runs_any_command') : undefined}>
            <SettingsRow label={tr('ui.agents.allowed_without_you')}>
              <div className="w-80 max-w-full overflow-x-auto rounded-full"><Segmented size="sm" value={agent.permissions ?? 'ask'} onChange={v => set({ permissions: v })}
                options={[['read-only', tr('ui.agents.reading')], ['ask', tr('ui.agents.ask')], ['auto', tr('shared.runner.auto')], ['bypass', tr('ui.agents.everything')]]} /></div>
            </SettingsRow>
            <SettingsRow block label={tr('ui.agents.secrets')} hint={tr('ui.agents.go_to_the_agent_as')}>
              <MultiPicker all={secrets.map(x => x.name)} value={secrets.filter(x => agent.secrets?.includes(x.id)).map(x => x.name)}
                onChange={names => set({ secrets: secrets.filter(x => names.includes(x.name)).map(x => x.id) })} addLabel={tr('ui.agents.share_a_secret')} empty={tr('ui.agents.no_access_to_secrets')} />
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title={tr('ui.agents.memory')}>
            <SettingsRow label={tr('ui.agents.project_memory')} hint={tr('ui.agents.decisions_adrs_and_pitfalls_shared')}><Toggle label="" on={agent.memory?.project ?? true} onChange={v => set({ memory: { project: v, own: agent.memory?.own ?? false } })} /></SettingsRow>
            <SettingsRow label={tr('ui.agents.own_memory')}><Toggle label="" on={agent.memory?.own ?? false} onChange={v => set({ memory: { project: agent.memory?.project ?? true, own: v } })} /></SettingsRow>
          </SettingsGroup>
          {/* one switch: on — the limits are there and set; off — none */}
          <SettingsGroup>
            <SettingsRow label={tr('ui.agents.limits_for_one_task')}><Toggle label="" on={limited} onChange={v => set({ limitsOn: v })} /></SettingsRow>
            {limited && <>
            <SettingsRow label={tr('ui.agents.budget')}>{limit('budgetUsd', '0.5')}</SettingsRow>
            <SettingsRow label={tr('ui.agents.turns_at_most')}>{limit('maxTurns')}</SettingsRow>
            <SettingsRow label={tr('ui.agents.timeout_min')}>{limit('timeoutMin')}</SettingsRow>
            </>}
          </SettingsGroup>
          <div className="flex justify-center">
            <button onClick={onDelete} className={btnDanger}><Trash2 className="h-3.5 w-3.5" />{' '}{tr('ui.agents.delete_agent')}</button>
          </div>
        </>}

        {tab === 'stats' && <AgentStats agent={agent} />}
      </div>
      <p className="sr-only">{ENGINE_NAME[engine]}</p>
    </div>
  )
}
