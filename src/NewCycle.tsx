import { tr } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { BookOpen, BriefcaseBusiness, Bug, CalendarClock, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Code2, Dumbbell, Gift, GraduationCap, Hammer, HeartPulse, Loader2, Mail, Newspaper, Package, PackageCheck,
  PartyPopper, Plane, Plus, Presentation, Receipt, Rocket, Search, Send as PaperPlane, ShoppingCart, Soup, Sparkles, SquarePlus, Swords, Telescope, UserSearch, Wallet, Wand2, Workflow, Wrench, X, type LucideIcon } from 'lucide-react'
import { KINDS } from './canvas'
import { CHANNELS, createDrafted, createFlow, createFromStore, db, PROVIDERS, type Flow } from './db'
import { findTemplates, sectionName, SECTIONS, type CycleTemplate } from './cycle-templates'
import { agentGlyph } from './icons'
import { draftCycle, useAssistant } from './ai'
import { NeedRows, useHave } from './CycleNeeds'
import { signedOut } from './limits'
import { fallbackModels, freshFirst, helperModel, modelLabel } from './models'
import { scheduleLabel } from './schedule'
import { Select } from './Select'
import { Send } from './Send'
import { MicButton } from './voice'
import type { CycleDraft, DraftStep } from './draft'
import { Tile, btnPrimary, btnSecondary, iconBtn, input, sectionTitle } from './ui'

/** A template's glyph and its section's colour in the store. */
const GLYPH: Record<string, LucideIcon> = { cart: ShoppingCart, food: Soup, hammer: Hammer, box: Package, clean: Sparkles, receipt: Receipt, plane: Plane, health: HeartPulse, party: PartyPopper, gift: Gift,
  study: GraduationCap, sport: Dumbbell, wallet: Wallet, job: BriefcaseBusiness, research: Search, article: Newspaper, posts: PaperPlane, mail: Mail, slides: Presentation, meeting: CalendarClock, hire: UserSearch, rivals: Swords,
  feature: SquarePlus, bug: Bug, refactor: Wand2, ship: Rocket, review: ClipboardCheck, docs: BookOpen, scout: Telescope, deps: PackageCheck, code: Code2, service: Wrench }
const COLOR: Record<CycleTemplate['section'], string> = { home: 'var(--color-amber-400)', life: 'var(--color-emerald-500)', work: 'var(--color-sky-400)', development: 'var(--color-violet-500)' }
const Glyph = ({ t, size }: { t: CycleTemplate; size: number }) => { const I = GLYPH[t.icon] ?? Workflow; return <Tile color={COLOR[t.section]} size={size} corner={size > 30 ? 'lg' : 'md'}><I /></Tile> }

/** Where a new cycle opens: on its scheme, on its first task with a hint of what to write, or as the person left the view. */
export type Opens = { on: 'scheme' } | { on: 'task'; stepId?: string; hint: { title: string; desc: string } } | undefined

/** One message to the agent, and what it had made of it when the next one came. */
interface Turn { text: string; got?: string }
/** The cycle as it stands, in words: «Отзывы: Новый отзыв, Ответ (Готовит ответ), Решение». */
const inWords = (name: string, d: CycleDraft) => `${name}: ${[d.start.title, ...d.steps.map(s => s.about ? `${s.title} (${s.about})` : s.title)].join(', ')}`

/**
 * New cycle opens as a sheet, like New task. On the right a chat with the agent: the process in your words, and it
 * answers with the whole cycle; the next message changes it. Under the words, whose
 * account and which model answer. On the left an empty scheme and the template store (src/cycle-templates.ts):
 * a template shows its steps in the chat's place.
 */
export function NewCycle({ projectId, orgId, onCreated, onClose }: { projectId: string; orgId?: string; onCreated: (flow: Flow, opens?: Opens) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<CycleTemplate | null>(null)
  const [title, setTitle] = useState('')   // the picked template's name, his to change
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState<CycleDraft | null>(null)
  const [asking, setAsking] = useState(false)
  const [creating, setCreating] = useState(false)
  const [failed, setFailed] = useState('')
  const [chosen, setChosen] = useState<Engine>()
  const call = useRef<AbortController | null>(null), named = useRef('')   // the name the draft gave, replaced by the next draft's
  const have = useHave(orgId)
  const box = useRef<HTMLTextAreaElement>(null), pane = useRef<HTMLDivElement>(null), last = useRef<HTMLDivElement>(null)
  const cycleName = name.trim() || tr('shared.cycle_draft.new_cycle'), busy = asking || creating
  useEffect(() => { box.current?.focus(); return () => call.current?.abort() }, [])
  useEffect(() => { last.current?.scrollIntoView({ block: 'start' }) }, [turns.length, asking])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const build = async () => {
    const said = text.trim()
    if (busy || !said) return
    const c = call.current = new AbortController(), before = turns
    setTurns([...before.map((t, i) => draft && i === before.length - 1 ? { ...t, got: inWords(cycleName, draft) } : t), { text: said }])
    setText(''); setAsking(true); setFailed('')
    try {
      const d = await draftCycle(orgId, projectId, draft ? tr('ui.new_cycle.change_only_this_in_the', { said, cycleName: inWords(cycleName, draft), before: before.map(t => t.text).join('\n') }) : said, c.signal, false, chosen)
      setDraft(d)
      if (!name.trim() || name === named.current) { setName(d.name); named.current = d.name }
    } catch (e) { if (!c.signal.aborted) { setFailed((e as Error).message); setTurns(before); setText(t => t || said) } }
    if (!c.signal.aborted) setAsking(false)
  }
  const make = async (fn: () => Promise<Flow>, opens?: (f: Flow) => Opens) => {
    if (busy) return
    setCreating(true); setFailed('')
    try { const f = await fn(); onCreated(f, opens?.(f)); onClose() }
    catch (e) { setFailed((e as Error).message); setCreating(false) }
  }
  const create = (edit = false) => draft && orgId && make(() => createDrafted(orgId, projectId, cycleName, draft), () => edit ? { on: 'scheme' } : undefined)
  const take = (t: CycleTemplate, edit = false) => orgId && make(() => createFromStore(orgId, projectId, t, title.trim() || t.name), f => {
    if (edit || !t.first) return { on: 'scheme' }
    // the first task goes straight to the agent that starts the work; a cycle with a queue takes it as any other
    const first = f.nodes.find(n => n.id === f.edges.find(e => e.source === f.nodes[0].id)?.target)
    return { on: 'task', hint: t.first, ...(first?.data.agent ? { stepId: first.id } : {}) }
  })
  const pick = (t: CycleTemplate | null) => { setPicked(t); setTitle(t?.name ?? ''); setFailed(''); pane.current?.scrollTo(0, 0) }
  const found = findTemplates(q), alone = !!picked || !!turns.length   // on a phone the store steps aside
  const works = !!draft?.steps.some(s => s.kind === 'step')
  const row = (on: boolean) => `flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left ${on ? 'bg-white/10' : 'hover:bg-white/[0.05]'}`
  const words = (name: string, about: string) => <span className="min-w-0"><span className="block truncate text-sm font-medium text-zinc-50">{name}</span><span className="block truncate text-xs text-zinc-500">{about}</span></span>
  const error = failed && <div role="alert" className="mt-3 break-words text-sm text-rose-300">{failed}</div>

  return (
    <div className="fixed inset-0 z-[90] grid grid-cols-[minmax(0,920px)] anim-fade place-items-start justify-center scrim dialog-inset" onMouseDown={draft || busy ? undefined : onClose}>
      <div data-new-cycle className="flex h-[min(680px,84vh)] w-[920px] max-w-full flex-col overflow-hidden rounded-2xl anim-pop bg-[var(--sheet)] shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15 max-sm:h-[calc(100dvh-24px)]" onMouseDown={e => e.stopPropagation()}>
        <div className="flex shrink-0 items-center border-b-[0.5px] border-white/10 px-5 py-3">
          {picked && <button onClick={() => pick(null)} title={tr('ui.new_cycle.back')} className={`${iconBtn} -ml-2 mr-1`}><ChevronLeft className="h-4 w-4" /></button>}
          <span className="text-base font-semibold text-zinc-50">{tr('shared.cycle_draft.new_cycle')}</span>
          <button onClick={onClose} title={tr('ui.app.close')} className={`${iconBtn} ml-auto`}><X className="h-4 w-4" /></button>
        </div>
        {/* wide: the store on the left, the chat or the picked template on the right; a phone has the words first, the store under them, and the chat or a template alone */}
        <div className="flex min-h-0 flex-1 max-sm:flex-col-reverse">
          <div className={`flex w-[300px] shrink-0 flex-col border-white/10 px-3 pt-3 max-sm:min-h-0 max-sm:w-full max-sm:flex-1 sm:border-r-[0.5px] ${alone ? 'max-sm:hidden' : ''}`}>
            <div className="relative shrink-0"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input data-voice="off" value={q} onChange={e => setQ(e.target.value)} placeholder={tr('ui.new_cycle.find')} aria-label={tr('ui.new_cycle.find_a_template')} className={`${input} pl-8`} /></div>
            <div data-store className="mt-2 min-h-0 flex-1 overflow-y-auto pb-3">
              {!q.trim() && <button onClick={() => void make(() => createFlow(projectId, tr('shared.cycle_draft.new_cycle')), () => ({ on: 'scheme' }))} disabled={busy} className={row(false)}>
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-dashed border-white/25 text-zinc-300"><Plus className="h-4 w-4" /></span>
                {words(tr('ui.new_cycle.empty_flow'), tr('ui.new_cycle.you_add_the_steps_yourself'))}
              </button>}
              {SECTIONS.map(s => { const list = found.filter(t => t.section === s); return list.length > 0 && <div key={s}>
                <div className={`px-1 pb-1 pt-3 ${sectionTitle}`}>{sectionName(s)}</div>
                {list.map(t => <button key={t.name} data-template={t.name} aria-pressed={picked === t} onClick={() => pick(t)} className={row(picked === t)}><Glyph t={t} size={28} />{words(t.name, t.about)}</button>)}
              </div> })}
              {!found.length && <div className="px-1 pt-4 text-sm text-zinc-500">{tr('ui.new_cycle.nothing_found_describe_it_in')}</div>}
            </div>
          </div>
          <div className={`flex min-w-0 flex-col sm:flex-1 ${alone ? 'max-sm:min-h-0 max-sm:flex-1' : 'max-sm:shrink-0'}`}>
            {picked ? <>
              <div ref={pane} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
                <div className="mb-5 flex items-center gap-3.5">
                  <Glyph t={picked} size={48} />
                  <div className="min-w-0 flex-1">
                    <input value={title} onChange={e => setTitle(e.target.value)} aria-label={tr('ui.app.name')} placeholder={picked.name}
                      className="h-8 w-full bg-transparent text-xl font-semibold leading-8 text-zinc-50 outline-none placeholder:text-zinc-600" />
                    <div className="text-sm text-zinc-400">{picked.about}</div>
                  </div>
                </div>
                <div data-template-steps>{picked.steps.map((s, i) => <Step key={`${picked.name}:${i}`} s={s} last={i === picked.steps.length - 1} />)}</div>
                {error}
              </div>
              <div className="flex shrink-0 items-center gap-2 px-5 py-3">
                <button onClick={() => void take(picked)} disabled={busy || !orgId} className={btnPrimary}>{tr('ui.new_cycle.create_cycle')}</button>
                {picked.first && <button onClick={() => void take(picked, true)} disabled={busy || !orgId} className={btnSecondary}>{tr('ui.new_cycle.change_steps')}</button>}
              </div>
            </> : <>
              <div ref={pane} className={`min-h-0 flex-1 overflow-y-auto px-5 pt-5 ${turns.length ? '' : 'grid place-items-center'}`}>
                {!turns.length && <div className="text-center text-xl font-semibold text-zinc-50">{tr('ui.new_cycle.what_should_the_cycle_do')}</div>}
                {turns.map((t, i) => <div key={i} ref={i === turns.length - 1 ? last : undefined} className="scroll-mt-5 pb-5">
                  <div className="ml-auto w-fit max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-violet-600 px-3.5 py-2 text-sm text-[#fff] [overflow-wrap:anywhere]">{t.text}</div>
                  {t.got && i < turns.length - 1 && <div className="mt-5 max-w-[80%] text-sm text-zinc-500">{t.got}</div>}
                </div>)}
                {asking ? <div role="status" className="flex items-center gap-2 pb-5 text-sm text-zinc-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />{tr('ui.new_cycle.building')}</div>
                  : draft && have && orgId && <div className="pb-5">
                    <input value={name} onChange={e => setName(e.target.value)} aria-label={tr('ui.app.name')} placeholder={tr('shared.cycle_draft.new_cycle')} className="h-7 w-full bg-transparent text-base font-semibold text-zinc-50 outline-none placeholder:text-zinc-600" />
                    <Preview draft={draft} onDrop={i => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })} />
                    {draft.needs.length > 0 && <Group title={tr('ui.new_cycle.missing')}><div data-draft-needs className="divide-y-[0.5px] divide-white/10"><NeedRows draft orgId={orgId} needs={draft.needs} have={have}
                      onNeed={(was, now) => setDraft(d => d && { ...d, needs: d.needs.map(n => n === was ? now : n),
                        agents: d.agents.map(a => was.kind === 'connector' && a.name === was.agent ? { ...a, connectors: a.connectors.map(c => c === was.name ? now.name : c) } : a) })} /></div></Group>}
                    <div className="mt-4 flex items-center gap-2">
                      <button onClick={() => void create()} disabled={busy || !works} className={btnPrimary}>{tr('ui.new_cycle.create_cycle')}</button>
                      <button onClick={() => void create(true)} disabled={busy || !works} className={btnSecondary}>{tr('ui.new_cycle.change_steps')}</button>
                    </div>
                  </div>}
              </div>
              <div className="shrink-0 px-5 pb-4">
                {error}
                <div data-voice="own" className="mt-3 rounded-2xl bg-white/[0.06] p-2 ring-[0.5px] ring-white/10 focus-within:ring-2 focus-within:ring-violet-500/70">
                  <textarea ref={box} rows={2} value={text} onChange={e => setText(e.target.value)} aria-label={tr('ui.new_cycle.message_to_the_agent')}
                    placeholder={draft ? tr('ui.new_cycle.what_to_change') : tr('ui.new_cycle.for_example_check_reviews_every')}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void build() } }}
                    className="block max-h-40 min-h-12 w-full resize-none bg-transparent px-1.5 py-1 text-sm text-zinc-100 outline-none [field-sizing:content] placeholder:text-zinc-500" />
                  <div className="mt-2 flex items-end gap-2">
                    <div className="min-w-0 flex-1"><EnginePick orgId={orgId} chosen={chosen} onPick={setChosen} /></div>
                    <MicButton field={box} />
                    <Send title={tr('ui.new_cycle.send')} onClick={() => void build()} disabled={busy || !text.trim()} />
                  </div>
                </div>
              </div>
            </>}
          </div>
        </div>
      </div>
    </div>
  )
}

type Engine = { subscriptionId: string; model: string }
/** Whose account and which model build the cycle: the person's choice, else what the server takes by itself. */
function EnginePick({ orgId, chosen, onPick }: { orgId?: string; chosen?: Engine; onPick: (to: Engine) => void }) {
  const own = useAssistant(orgId, 'cycle')
  const subs = useLiveQuery(async () => (orgId ? await db.subscriptions.where('orgId').equals(orgId).sortBy('createdAt') : []).filter(s => s.provider === 'anthropic' || s.provider === 'openai'), [orgId]) ?? []
  const sub = subs.find(s => s.id === (chosen?.subscriptionId ?? own?.sub.id)), model = chosen?.model ?? own?.model
  if (!sub || !model) return null
  return <div className="flex min-w-0 items-center">
    <div role="group" aria-label={tr('shared.pm_tools.subscription')} className="flex min-w-0"><Select variant="plain" wide value={sub.id}
      options={subs.map(s => ({ value: s.id, label: s.name, off: signedOut(s), hint: signedOut(s) ? tr('events.accounts.not_signed_in') : undefined, icon: <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PROVIDERS[s.provider].color }} /> }))}
      onChange={id => { const s = subs.find(x => x.id === id), m = s && helperModel(s.models, s.provider, undefined, 'cycle'); if (s && m && s !== sub) onPick({ subscriptionId: s.id, model: m }) }} /></div>
    <div role="group" aria-label={tr('shared.pm_tools.model')} className="flex max-w-[60%] shrink-0"><Select variant="plain" wide value={model}
      options={freshFirst(sub.models.length ? sub.models : fallbackModels(sub.provider)).map(m => ({ value: m, label: modelLabel(m) }))}
      onChange={m => { if (m) onPick({ subscriptionId: sub.id, model: m }) }} /></div>
  </div>
}

const Group = ({ title, children }: { title?: string; children: React.ReactNode }) => (
  <div className="mt-4">
    {title && <div className="mb-1.5 px-1 text-xs text-zinc-400">{title}</div>}
    <div className="overflow-hidden rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/10">{children}</div>
  </div>
)
const New = () => <span className="rounded bg-violet-500/20 px-1 text-xs text-violet-200">{tr('ui.new_cycle.new')}</span>

/** The drafted cycle top to bottom: the start, then who does each step and with which skill; a row opens to the texts the agent will read. */
function Preview({ draft, onDrop }: { draft: CycleDraft; onDrop: (i: number) => void }) {
  const { channel, schedule, title } = draft.start, T = KINDS.trigger
  return (
    <div data-draft-steps className="mt-3">
      <Line color={T.color} icon={<T.icon />} last={!draft.steps.length}>
        <div className="text-sm font-medium leading-6 text-zinc-100">{title}</div>
        <div className="text-xs text-zinc-400">{channel === 'cron' ? scheduleLabel(schedule) : channel === 'chat' ? tr('ui.new_cycle.you_create_the_tasks') : channel === 'webhook' ? tr('ui.new_cycle.event_from_another_program') : CHANNELS.find(([c]) => c === channel)?.[1]}</div>
      </Line>
      {draft.steps.map((s, i) => <Step key={`${i}:${s.title}`} s={s} draft={draft} last={i === draft.steps.length - 1} onDrop={() => onDrop(i)} />)}
    </div>
  )
}

/** One stop of the cycle, joined to the next by a line. */
const Line = ({ color, icon, last, children, ...rest }: { color: string; icon: React.ReactNode; last: boolean; children: React.ReactNode; 'data-step'?: string }) => (
  <div className="group flex gap-3" {...rest}>
    <div className="flex flex-col items-center"><Tile color={color} size={24}>{icon}</Tile>{!last && <i className="my-1 w-px flex-1 bg-white/15" />}</div>
    <div className={`min-w-0 flex-1 ${last ? '' : 'pb-4'}`}>{children}</div>
  </div>
)

/** A step of a draft, or of a template when there is no `draft`: that one says only what is done and asked. */
function Step({ s, draft, last, onDrop }: { s: DraftStep; draft?: CycleDraft; last: boolean; onDrop?: () => void }) {
  const [open, setOpen] = useState(false)
  const k = KINDS[s.kind], agent = draft?.agents.find(a => a.name === s.agent), skill = draft?.skills.find(x => x.name === s.skill)
  const I = draft && s.agent ? agentGlyph({ name: s.agent, role: agent?.role }) : k.icon, more = !!(s.ask || agent || skill)
  return (
    <Line color={k.color} icon={<I />} last={last} data-step={s.title}>
      <div className="flex items-start gap-3">
        <button disabled={!more} aria-expanded={more ? open : undefined} onClick={() => setOpen(o => !o)} className="min-w-0 flex-1 text-left">
          <span className="flex items-center gap-1 text-sm font-medium leading-6 text-zinc-100">{s.title}{more && (open ? <ChevronDown className="h-3.5 w-3.5 text-zinc-500" /> : <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />)}</span>
          {s.about && <span className="block text-xs leading-snug text-zinc-400">{s.about}</span>}
          {draft && <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300">
            {s.kind === 'human' ? tr('ui.board.a_person_decides') : <span className="flex items-center gap-1">{s.agent}{agent && <New />}</span>}
            {s.skill && <span className="flex items-center gap-1"><span className="text-zinc-500">{tr('ui.new_cycle.skill')}</span>{s.skill}{skill && <New />}</span>}
          </span>}
        </button>
        {onDrop && <button onClick={onDrop} title={tr('ui.new_cycle.remove_step')} className="grid h-6 w-6 shrink-0 place-items-center rounded text-zinc-500 opacity-0 hover:text-zinc-100 focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100"><X className="h-3.5 w-3.5" /></button>}
      </div>
      {open && <div className="mt-2 space-y-3 text-sm leading-snug text-zinc-300">
        {agent && <Text title={tr('ui.new_cycle.agent', { agentName: agent.name })} about={agent.why} body={agent.prompt} />}
        {skill && <Text title={tr('ui.new_cycle.skill_2', { skillName: skill.name })} about={skill.description} body={skill.body} />}
        {s.ask && <Text title={draft ? tr('ui.new_cycle.what_it_hands_in') : tr('ui.new_cycle.what_the_agent_will_do')} body={s.ask} />}
      </div>}
    </Line>
  )
}
const Text = ({ title, about, body }: { title: string; about?: string; body: string }) => (
  <div><div className="text-xs text-zinc-500">{title}</div>{about && <div className="text-zinc-400">{about}</div>}<div className="mt-1 whitespace-pre-wrap break-words">{body}</div></div>
)
