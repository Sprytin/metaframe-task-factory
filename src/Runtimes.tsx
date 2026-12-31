import { tr } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronLeft, ChevronRight, Pause, Pencil, Play, Plus, Square, TriangleAlert, Unplug, X } from 'lucide-react'
import { db, type Agent, type Runtime, type Task } from './db'
import { slotsOf } from './queue'
import { ENGINES, HERE, HERE_NAME, Lost, MachineIcon, connecting, lackOf, lostWords, placeOf, placeOptions, preparing, setHereSlots, useHere, useMachines, type Here, type Machines } from './runtime'
import { Audit, Tools, useSetup } from './RuntimeSetup'
import { Select } from './Select'
import { StepClock } from './taskui'
import { Face, usePeople } from './who'
import { FormDialog, PHONE_FULL, RightSheet, RowMenu, SectionHead, SettingsGroup, SettingsRow, Stepper, SwitchTrack, Tile, ToolbarItems, ToolbarPrimary, btnPrimary, btnSecondary, Command, iconBtn, input, itemCard, itemHint, itemName, raiseSheet } from './ui'
import { api } from './sync'
import { editDraft } from './keep'

type Kind = 'machine' | 'box'
type Place = { id: string; name: string; r?: Runtime; engines: Runtime['engines']; slots?: number; cpu?: number; on: boolean; paused: boolean; work: Machines['work'] }
const BLUE = '#0a84ff', GREY = '#8e8e93'   // the tile colours of the sidebar
/** The page is open at an address no other machine can reach, so the command would not work there. */
const ONLY_HERE = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
const change = (id: string, b: object) => api(`/api/runtimes/${id}`, b, 'PATCH')
const plans = (l: Runtime['engines']) => l.map(e => e.login ? e.plan : tr('ui.pools.not_signed_in')).filter(Boolean).join(' · ')

/** The machines agents work on: this one first, then those connected with one command. */
export function Runtimes({ orgId }: { orgId: string }) {
  const m = useMachines(orgId), here = useHere(orgId, true), people = usePeople(orgId)
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  const subs = useLiveQuery(() => db.subscriptions.where('orgId').equals(orgId).count(), [orgId])
  const [cpu, setCpu] = useState<number>(), [open, setOpen] = useState<string>(), [adding, setAdding] = useState(false), [err, setErr] = useState('')
  useEffect(() => { if (connecting.wanted) { connecting.wanted = false; setAdding(true) } }, [])
  useEffect(() => {
    const read = () => void api<{ cpu?: number }>('/api/runtimes/here/cpu').then(r => setCpu(r.cpu), () => {})
    read(); const t = setInterval(read, 10_000); return () => clearInterval(t)
  }, [])
  const tell = (p: Promise<unknown>) => void p.then(() => setErr(''), e => setErr((e as Error).message))
  // a server for people from outside runs nobody's agent itself
  const places: Place[] = [...here?.maxRuns === 0 || !here && m.list.some(r => r.cloud) ? [] : [{ id: HERE, name: HERE_NAME, engines: here?.engines ?? [], slots: here?.maxRuns, cpu, on: true, paused: false, work: m.at(HERE) }],
    ...m.list.map(r => ({ id: r.id, name: r.name, r, engines: r.engines, slots: slotsOf(r), cpu: r.cpu, on: !!r.online || preparing(r), paused: !!r.paused, work: m.at(r.id) }))]
  const card = places.find(p => p.id === open)

  return (
    <div className="page-fill space-y-3">
      <ToolbarItems><ToolbarPrimary disabled={!m.ready} onClick={() => setAdding(true)} icon={<Plus strokeWidth={2.5} />}>{tr('ui.add_subscription.connect')}</ToolbarPrimary></ToolbarItems>
      {/* whether this computer is a place is known only with `here`: until then nothing, so the page comes once */}
      {m.ready && here && <>
      <SectionHead title={tr('ui.onboarding.where_agents_work')} />
      {err && <div role="alert" className="text-sm text-rose-400">{err}</div>}
      {places.map(p => <Row key={p.id} p={p} active={p.id === open} people={people} plan={p.r && !p.r.cloud ? plans(p.engines) : subs ? tr('ui.runtimes.subs_subscription_subscriptions', { subs, subs2: !!(subs % 10 === 1 && subs % 100 !== 11), subs3: !!(!(subs % 10 === 1 && subs % 100 !== 11)) && !!(subs % 10 > 1 && subs % 10 < 5 && (subs % 100 < 10 || subs % 100 > 20)) }) : ''} onOpen={() => { setOpen(p.id); raiseSheet(p.id) }} />)}
      {!places.length && <button type="button" onClick={() => setAdding(true)} className="block w-full rounded-xl border border-dashed border-white/20 px-4 py-8 text-center hover:bg-white/[0.04]">
        <span className="block text-sm font-medium text-zinc-100">{tr('ui.runtimes.connect_your_first_runtime')}</span><span className="mt-1 block text-xs text-zinc-400">{tr('ui.runtimes.agents_will_work_on_it')}</span></button>}
      </>}
      {card && <Card key={card.id} orgId={orgId} p={card} m={m} here={here} agents={agents} people={people} tell={tell} onClose={() => setOpen(undefined)} />}
      {/* the same window as in onboarding: another computer; a container only where no other machine can reach the page */}
      {adding && <Connect machineOnly={!ONLY_HERE} orgId={orgId} m={m} agents={agents} onClose={() => setAdding(false)} />}
    </div>
  )
}

const HOT = 85
function Row({ p, active, people, plan, onOpen }: { p: Place; active: boolean; people: ReturnType<typeof usePeople>; plan: string; onOpen: () => void }) {
  const first = p.work[0]
  return (
    <button type="button" data-runtime={p.name} onClick={onOpen}
      className={`flex w-full flex-wrap items-center gap-x-3 gap-y-2 ${itemCard} p-4 text-left lg:grid lg:grid-cols-[36px_1.15fr_1.1fr_2fr_140px_16px] ${active ? '!bg-white/[0.09]' : 'hover:bg-white/[0.065]'}`}>
      <Tile color={p.on && !p.paused ? BLUE : GREY} size={36} corner="lg"><MachineIcon r={p.r} /></Tile>
      <span className="min-w-0 flex-1">
        <span className={`flex items-center gap-2 ${itemName}`}><span className="truncate">{p.name}</span><Dot p={p} /></span>
        <span className="block h-4 truncate text-xs"><State p={p} /></span>
      </span>
      <span className="min-w-0 text-sm text-zinc-300 max-lg:hidden">
        <span className="block truncate">{p.engines.map(e => ENGINES[e.engine]).join(', ') || (p.r && !p.r.cloud ? <span className="text-amber-300">{tr('ui.runtimes.no_engines')}</span> : '')}</span>
        {plan && <span className={`block h-4 truncate ${itemHint}`}>{plan}</span>}
      </span>
      <span className="flex min-w-0 items-center gap-2 text-sm max-lg:order-last max-lg:basis-full max-lg:pl-11">
        {first ? <><Doer t={first.t} people={people} /><span className="min-w-0 truncate text-zinc-200"><span className="text-zinc-500">{first.id}</span> {first.t.title}</span>
          {p.work.length > 1 && <span className="shrink-0 rounded-full bg-white/10 px-1.5 text-xs tabular-nums text-zinc-300">+{p.work.length - 1}</span>}</> : <span className="text-zinc-500">{tr('ui.runtimes.free')}</span>}
      </span>
      <Load n={p.work.length} of={p.slots} lost={!p.on} />
      <ChevronRight className="h-4 w-4 text-zinc-500" />
    </button>
  )
}

const Dot = ({ p }: { p: Place }) => <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${!p.on || preparing(p.r) ? 'bg-amber-400' : p.paused ? 'bg-zinc-500' : 'bg-emerald-400'}`} />
const State = ({ p }: { p: Place }) => preparing(p.r) ? <span className="text-zinc-400">{tr('ui.runtimes.preparing')}</span> : !p.on ? <span className="lowercase"><Lost r={p.r!} /></span> : p.paused ? <span className="text-zinc-400">{tr('ui.runtimes.paused')}</span>
  : <span className={`tabular-nums ${(p.cpu ?? 0) >= HOT ? 'text-amber-300' : 'text-zinc-500'}`}>{p.cpu === undefined ? tr('ui.runtimes.online') : tr('ui.runtimes.cpu', { cpu: p.cpu })}</span>
/** Who does a run: the agent called in the thread, or the one its session is by. */
function Doer({ t, people }: { t: Task; people: ReturnType<typeof usePeople> }) {
  const by = useLiveQuery(async () => t.agentRun?.call?.agent ?? (await db.runs.where('status').equals('running').filter(r => r.taskId === t.id).first())?.agent, [t.id, t.agentRun?.runId, t.agentRun?.call?.agent])
  return <Face who={by} people={people} size={20} />
}
const Load = ({ n, of, lost }: { n: number; of?: number; lost: boolean }) => <span className="flex shrink-0 items-center gap-2 text-sm tabular-nums text-zinc-400">
  {!!of && of <= 12 && <span aria-hidden className={`flex gap-0.5 ${of > 4 ? 'max-sm:hidden' : ''}`}>{Array.from({ length: Math.max(of, n) }, (_, i) => <i key={i} className={`h-2.5 w-1 rounded-full ${i >= n ? 'bg-white/15' : lost ? 'bg-amber-400' : 'bg-violet-500'}`} />)}</span>}
  {of ? tr('ui.runtimes.of', { n, of }) : ''}</span>

const Switch = ({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) => <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} className="flex shrink-0"><SwitchTrack on={on} /></button>

/** One machine: what it does now, how much it takes, its engines and its agents. */
function Card({ orgId, p, m, here, agents, people, tell, onClose }: { orgId: string; p: Place; m: Machines; here?: Here; agents: Agent[]; people: ReturnType<typeof usePeople>; tell: (x: Promise<unknown>) => void; onClose: () => void }) {
  const [naming, setNaming] = useState<string>(), [leaving, setLeaving] = useState(false), busy = naming !== undefined || leaving
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [onClose, busy])
  const target = p.r ?? (here && { id: HERE, orgId, name: HERE_NAME, engines: here.engines, online: true })
  const setup = useSetup(target)
  const { r } = p, isDef = m.def === p.id, mine = agents.filter(a => placeOf(a, m) === p.id)
  // moved off a machine an agent goes by the default; off the default one, to this computer
  const move = (a: Agent, on: boolean) => db.agents.update(a.id, { environment: on ? isDef ? undefined : p.id : isDef ? HERE : undefined })
  return <RightSheet width={400} className={PHONE_FULL} of={p.id}>
    <div className="flex items-center gap-2.5 px-4 pb-2 pt-3" data-card={p.name}>
      <button type="button" aria-label={tr('ui.new_cycle.back')} onClick={onClose} className={`${iconBtn} -ml-2 sm:hidden`}><ChevronLeft className="h-5 w-5" /></button>
      <Tile color={p.on && !p.paused ? BLUE : GREY} size={32}><MachineIcon r={r} /></Tile>
      <div className="min-w-0 flex-1"><div className="truncate text-base font-semibold text-zinc-50">{p.name}</div><div className="flex items-center gap-1.5 text-xs"><Dot p={p} /><State p={p} /></div></div>
      {r && <button type="button" onClick={() => tell(change(r.id, { paused: !p.paused }))} aria-label={p.paused ? tr('ui.onboarding.continue') : tr('ui.runtimes.pause')} title={p.paused ? tr('ui.runtimes.take_tasks_again') : tr('ui.runtimes.take_no_new_tasks_finish')} className={btnSecondary}>
        {p.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}<span className="max-sm:hidden">{p.paused ? tr('ui.onboarding.continue') : tr('ui.runtimes.pause')}</span></button>}
      {r && <div className="[&>button]:!h-7 [&>button]:!w-7 [&>button]:!opacity-100"><RowMenu items={[{ label: tr('ui.app.rename'), icon: <Pencil className="h-3.5 w-3.5" />, onClick: () => setNaming(r.name) }, { label: tr('ui.runtimes.disconnect'), icon: <Unplug className="h-3.5 w-3.5" />, danger: true, onClick: () => setLeaving(true) }]} /></div>}
      <button type="button" aria-label={tr('ui.app.close')} onClick={onClose} className={`${iconBtn} max-sm:hidden`}><X className="h-4 w-4" /></button>
    </div>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-6 pt-2">
      <SettingsGroup title={tr('ui.runtimes.now')}>
        {p.work.map(({ t, id }) => <div key={t.id} className="mx-3 flex items-center gap-2.5 py-2.5 text-sm"><Doer t={t} people={people} />
          <a href={`#/task/${id}`} className="min-w-0 flex-1 truncate text-zinc-100 hover:text-violet-200"><span className="text-zinc-500">{id}</span> {t.title}</a>
          {p.on && <span className="shrink-0 [&>div]:mt-0 [&_.text-zinc-400]:hidden"><StepClock task={t} /></span>}
          <button type="button" aria-label={tr('ui.run_button.stop')} title={tr('ui.runtimes.stop_the_agent')} onClick={() => tell(api(`/api/tasks/${t.id}/stop`, {}))} className={iconBtn}><Square className="h-3 w-3" fill="currentColor" /></button></div>)}
        {!p.work.length && <div className="mx-3 py-2.5 text-sm text-zinc-500">{tr('ui.runtimes.free')}</div>}
      </SettingsGroup>
      <SettingsGroup title={tr('ui.project_home.settings')}>
        {r && <SettingsRow label={tr('ui.runtimes.tasks_at_once')}><Stepper value={slotsOf(r)} onChange={slots => tell(change(r.id, { slots }))} /></SettingsRow>}
        {!r && p.slots && <SettingsRow label={tr('ui.runtimes.tasks_at_once')} hint={here?.fits && p.slots > here.fits ? tr('ui.runtimes.memory_is_enough_for', { fits: here.fits }) : undefined}><Stepper value={p.slots} onChange={n => tell(setHereSlots(orgId, n))} /></SettingsRow>}
        <SettingsRow label={tr('ui.runtimes.default_for_agents')}><Switch on={isDef} label={tr('ui.runtimes.default_for_agents')} onClick={() => {
          if (r) tell(change(r.id, { default: !isDef })); else if (!isDef) tell(change(m.def, { default: false })) }} /></SettingsRow>
      </SettingsGroup>
      {target && !r?.cloud && <Tools r={target} s={setup} card command={text => <Command text={text} phone={false} />} />}
      {r && !r.cloud && <Theirs r={r} />}
      <section><SectionHead title={tr('ui.agents.agents')} />
        <div className="flex flex-wrap items-center gap-1.5">
          {mine.map(a => <span key={a.id} className="flex h-7 items-center gap-1.5 rounded-full bg-white/[0.06] pl-1 pr-2.5 text-sm text-zinc-200 ring-[0.5px] ring-white/10"><Face who={a.name} people={people} size={20} />{a.name}
            {r && <button type="button" aria-label={tr('ui.runtimes.remove', { aName: a.name })} onClick={() => void move(a, false)} className="-mr-1 text-zinc-500 hover:text-zinc-100"><X className="h-3 w-3" /></button>}</span>)}
          {mine.length < agents.length && <Select variant="chip" value="" placeholder="+" onChange={id => { const a = agents.find(x => x.id === id); if (a) void move(a, true) }}
            options={agents.filter(a => !mine.includes(a)).map(a => { const lacks = lackOf(r ?? p, a.engine)
              return { value: a.id, label: a.name, icon: <Face who={a.name} people={people} size={18} />, off: !!lacks, hint: lacks } })} />}
        </div></section>
      <Audit log={setup.log} people={people} />
    </div>
    {r && naming !== undefined && <FormDialog title={tr('ui.app.name')} action={tr('ui.cycle_needs.save')} canSubmit={!!naming.trim()} onSubmit={() => change(r.id, { name: naming })} onClose={() => setNaming(undefined)}>
      <input autoFocus aria-label={tr('ui.app.name')} className={input} value={naming} onChange={e => setNaming(e.target.value)} /></FormDialog>}
    {r && leaving && <Leave r={r} m={m} here={here} agents={mine.length} work={p.work.length} onClose={() => setLeaving(false)} onDone={onClose} />}
  </RightSheet>
}

/** What the person has there for each engine: its agents on this machine work with it by themselves. The manager puts more. */
function Theirs({ r }: { r: Runtime }) {
  const put = () => { editDraft(`pm:org:${r.orgId}`, d => d.text ? d : { ...d, text: tr('ui.runtimes.put_on', { rName: r.name }) }); window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'manager' })) }
  const engines = r.engines.filter(e => e.engine !== 'antigravity' && e.skills)
  if (!engines.length) return null
  return <section data-theirs><SectionHead title={tr('ui.runtimes.skills_and_mcp')}><button type="button" onClick={put} className={btnSecondary}><Plus className="h-3.5 w-3.5" />{tr('ui.runtimes.install')}</button></SectionHead>
    <div className="space-y-3">{engines.map(e => <div key={e.engine} data-engine={e.engine}><SettingsGroup>
      <SettingsRow label={ENGINES[e.engine]} />
      <Names label={tr('ui.agent_context.skills')} names={e.skills ?? []} /><Names label="MCP" names={e.mcp ?? []} />
    </SettingsGroup></div>)}</div></section>
}
function Names({ label, names }: { label: string; names: string[] }) {
  const [all, setAll] = useState(false), shown = all ? names : names.slice(0, 12), chip = 'flex h-7 max-w-full items-center rounded-full bg-white/[0.06] px-2.5 text-sm ring-[0.5px] ring-white/10'
  return <div className="mx-3 flex gap-3 py-2.5"><div className="w-14 shrink-0 pt-1 text-sm text-zinc-500">{label}</div>
    <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
      {shown.map(n => <span key={n} title={n} className={`${chip} text-zinc-200`}><span className="truncate">{n}</span></span>)}
      {names.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${chip} text-zinc-400 hover:text-zinc-100`}>{tr('ui.new_task.more')}{' '}{names.length - shown.length}</button>}
      {!names.length && <span className="pt-1 text-sm text-zinc-500">{tr('ui.agents.no')}</span>}
    </div></div>
}

/** Nothing is lost with the machine: its agents get another place, its tasks start again there. */
function Leave({ r, m, here, agents, work, onClose, onDone }: { r: Runtime; m: Machines; here?: Here; agents: number; work: number; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState<string>(here?.maxRuns === 0 ? m.list.find(x => x.id !== r.id)?.id ?? HERE : HERE), places = placeOptions(m, here).filter(o => o.value !== r.id)
  return <FormDialog title={tr('ui.runtimes.disconnect_2', { rName: r.name })} action={tr('ui.runtimes.disconnect')} danger onSubmit={() => api(`/api/runtimes/${r.id}`, { to }, 'DELETE').then(onDone)} onClose={onClose}>
    {agents + work > 0 && <div className="rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/[0.08] [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/[0.08]">
      {agents > 0 && places.length > 0 && <SettingsRow label={tr('ui.runtimes.agents', { agents })}><div className="w-44"><Select value={to} onChange={v => v && setTo(v)} options={places} wide /></div></SettingsRow>}
      {work > 0 && <SettingsRow label={tr('ui.runtimes.tasks_in_progress', { work })}><span className="text-xs text-zinc-400">{tr('ui.runtimes.will_start_over')}</span></SettingsRow>}
    </div>}
  </FormDialog>
}

const Dots = ({ children }: { children: ReactNode }) => <span className="flex items-center gap-2"><span className="queue-dots" aria-hidden><i /><i /><i /></span>{children}</span>
const Tick = ({ ok, children }: { ok: boolean; children: ReactNode }) => <span className={`flex items-center gap-1 text-xs ${ok ? 'text-zinc-400' : 'text-amber-300'}`}>{ok ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <TriangleAlert className="h-3.5 w-3.5" />}{children}</span>

const KINDS: Array<[Kind, string, string]> = [['machine', tr('ui.runtimes.another_computer'), tr('ui.runtimes.takes_some_of_the_tasks')], ['box', tr('ui.runtimes.container_here'), tr('ui.runtimes.agents_apart_from_your_files')]]
if (ONLY_HERE) KINDS.reverse()   // what works at once goes first

/** Where the command goes on each system. */
type Os = 'mac' | 'win' | 'linux'
const OSES: Array<[Os, string, string]> = [
  ['mac', 'macOS', tr('ui.runtimes.open_terminal_and_paste_the')],
  ['win', 'Windows', tr('ui.runtimes.install_wsl_in_powershell_as')],
  ['linux', 'Linux', tr('ui.runtimes.open_a_terminal_and_paste')],
]
const guessOs = (): Os => /Win/i.test(navigator.userAgent) ? 'win' : /Linux|X11/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent) ? 'linux' : 'mac'
function OsSteps({ os, onOs }: { os: Os; onOs: (o: Os) => void }) {
  return <div className="space-y-2.5">
    <div role="tablist" aria-label={tr('ui.runtimes.system')} className="flex gap-1 rounded-xl bg-white/[0.04] p-1 ring-[0.5px] ring-white/[0.08]">{OSES.map(([id, name]) =>
      <button key={id} type="button" role="tab" aria-selected={id === os} onClick={() => onOs(id)} className={`h-7 flex-1 rounded-lg text-xs font-medium transition-colors ${id === os ? 'bg-white/[0.12] text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'}`}>{name}</button>)}</div>
    <div className="px-0.5 text-sm text-zinc-300">{OSES.find(o => o[0] === os)![2]}</div>
  </div>
}

/** The server's wait for a machine's word (SDLC_RUNTIME_SILENT_MS, server/runtimes.ts): one that joined and stayed silent longer is lost. */
const FIRST_WORD_MS = 15_000
/** One command; the window sees the machine come, says what it lacks, and asks who works there. */
export function Connect({ orgId, m, agents, onClose, machineOnly }: { orgId: string; m: Machines; agents: Agent[]; onClose: () => void; machineOnly?: boolean }) {
  const [before] = useState(() => new Set(m.list.map(r => r.id))), came = m.list.find(r => !before.has(r.id))
  const [kind, setKind] = useState<Kind>(ONLY_HERE && !machineOnly ? 'box' : 'machine'), [os, setOs] = useState<Os>(guessOs), [code, setCode] = useState<{ code: string; expiresAt: number }>(), [err, setErr] = useState(''), [lack, setLack] = useState<string[]>([]), [now, setNow] = useState(Date.now)
  const people = usePeople(orgId)
  useEffect(() => { void api<{ code: string; expiresAt: number }>(`/api/orgs/${encodeURIComponent(orgId)}/runtimes`, {}).then(setCode, e => setErr((e as Error).message)) }, [orgId])
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [onClose])
  useEffect(() => {
    if (!code || came) return
    const t = setInterval(() => { setNow(Date.now()); void api<{ missing: string[] }>(`/api/orgs/${encodeURIComponent(orgId)}/runtimes/lack`, { code: code.code }).then(r => setLack(r.missing), () => {}) }, 2500)
    return () => clearInterval(t)
  }, [code, !!came, orgId])
  const at = window.location.origin, alone = kind === 'machine' && ONLY_HERE
  const command = code ? `curl -fsS ${at}/r/${code.code}${kind === 'box' ? '/box' : ''} | sh` : ''
  const setup = useSetup(came), [on, setOn] = useState(false)
  // its first word comes a second or two after the join: till then it is not lost, but only for as long as the server waits for a word
  const [cameAt, setCameAt] = useState<number>(), starting = !!came && !came.online && !came.seenAt && (!cameAt || now - cameAt < FIRST_WORD_MS)
  useEffect(() => { if (came && !cameAt) { setCameAt(Date.now()); setNow(Date.now()) } }, [came, cameAt])
  useEffect(() => { if (!starting) return; const t = cameAt && setTimeout(() => setNow(Date.now()), cameAt + FIRST_WORD_MS - now); return () => clearTimeout(t) }, [starting, cameAt, now])
  const ready = !!came && !came.noGit && came.engines.some(e => e.login), whole = ready && !setup.lacks.length && came.engines.every(e => e.login), choose = ready && (on || whole)
  const left = code ? Math.max(0, Math.floor((code.expiresAt - now) / 60_000)) : 0
  const tell = (p: Promise<unknown>) => void p.then(() => setErr(''), e => setErr((e as Error).message))
  return createPortal(
    <div className="fixed inset-0 z-[90] grid grid-cols-1 anim-fade place-items-center scrim p-4 max-sm:place-items-end max-sm:p-0" onMouseDown={onClose}>
      <div role="dialog" aria-label={tr('ui.add_subscription.connect')} onMouseDown={e => e.stopPropagation()} className="anim-pop w-full max-w-[460px] rounded-2xl bg-[var(--sheet)] p-5 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15 max-sm:max-w-none max-sm:rounded-b-none">
        <div className="flex items-center gap-3">
          {came && <Tile color={BLUE} size={32}><MachineIcon r={came} /></Tile>}
          <div className="min-w-0 flex-1"><div className="truncate text-base font-semibold text-zinc-50">{came ? came.name : machineOnly ? tr('ui.runtimes.connect_a_computer') : tr('ui.add_subscription.connect')}</div>
            {came && <div className={`text-xs ${came.online || starting ? 'text-emerald-300' : 'text-amber-300'}`}>{!came.online ? starting ? tr('ui.runtimes.connected') : lostWords(came.seenAt) : ready ? tr('ui.runtimes.ready') : tr('ui.runtimes.connected')}</div>}</div>
          <button type="button" aria-label={tr('ui.app.close')} onClick={onClose} className={iconBtn}><X className="h-4 w-4" /></button>
        </div>
        {err && <div role="alert" className="mt-3 text-sm text-rose-400">{err}</div>}
        {!came && <div className="mt-4 space-y-4">
          {!machineOnly && <div role="radiogroup" aria-label={tr('ui.runtimes.what_to_connect')} className="space-y-2">{KINDS.map(([id, name, why]) => { const on = id === kind, shut = id === 'machine' && ONLY_HERE
            return <button key={id} type="button" role="radio" aria-checked={on} onClick={() => setKind(id)} className={`flex w-full items-center gap-3 rounded-xl p-3 text-left ring-[0.5px] ${on ? 'bg-violet-500/15 ring-violet-400/60' : 'bg-white/[0.04] ring-white/[0.08] hover:bg-white/[0.07]'}`}>
              <MachineIcon r={{ box: id === 'box' }} className={`h-5 w-5 shrink-0 ${on ? 'text-violet-300' : 'text-zinc-400'}`} />
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-zinc-100">{name}</span><span className={`block text-xs ${shut ? 'text-amber-300' : 'text-zinc-400'}`}>{shut ? tr('ui.runtimes.not_possible_yet_the_board') : why}</span></span>
              {on && <Check className="h-4 w-4 shrink-0 text-violet-300" />}</button> })}</div>}
          {alone ? <div className="text-sm text-zinc-300">{tr('ui.runtimes.give_the_board_a_network')}</div> : <>
            {kind === 'machine' && <OsSteps os={os} onOs={setOs} />}
            <Command text={command} />
            {lack.includes('node') && <Tick ok={false}>{tr('ui.runtimes.no_node_js_22_18')}</Tick>}
            <div className="flex items-center justify-between text-xs text-zinc-400"><Dots>{lack.includes('node-coming') ? tr('ui.runtimes.installing_node') : kind === 'box' ? tr('ui.runtimes.waiting_for_the_container') : tr('ui.runtimes.waiting_for_the_computer')}</Dots>{code && <span title={tr('ui.runtimes.how_long_the_command_is')} className="tabular-nums text-zinc-500">{left}{' '}{tr('ui.runtimes.min')}</span>}</div></>}
        </div>}
        {came && !choose && <div className="mt-4 space-y-4" data-missing>
          <Tools r={came} s={setup} command={text => <Command text={text} phone={false} />} />
          <div className="flex justify-end gap-2">{!ready && <button type="button" onClick={onClose} className={btnSecondary}>{tr('ui.onboarding.later')}</button>}
            {ready && <button type="button" disabled={setup.busy} onClick={() => setOn(true)} className={btnPrimary}>{tr('ui.onboarding.next')}</button>}</div>
        </div>}
        {came && choose && <div className="mt-4 space-y-4">
          <SettingsGroup title={tr('ui.runtimes.who_works_here')}><div className="max-h-[40dvh] overflow-y-auto [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/[0.08]">{agents.map(a => {
            const lacks = lackOf(came, a.engine), on = placeOf(a, m) === came.id
            return <SettingsRow key={a.id} label={a.name} lead={<Face who={a.name} people={people} size={20} />}>{lacks ? <span className="text-xs text-zinc-500">{lacks}</span>
              : <Switch on={on} label={a.name} onClick={() => void db.agents.update(a.id, { environment: on ? undefined : came.id })} />}</SettingsRow> })}</div></SettingsGroup>
          <div className="flex items-center justify-between px-3 text-sm text-zinc-100">{tr('ui.runtimes.tasks_at_once')}<Stepper value={slotsOf(came)} onChange={slots => tell(change(came.id, { slots }))} /></div>
          <div className="flex justify-end"><button type="button" onClick={onClose} className={btnPrimary}>{tr('ui.agent_stats.done')}</button></div>
        </div>}
      </div>
    </div>, document.body)
}
