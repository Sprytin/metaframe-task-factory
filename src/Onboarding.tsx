import { isNamed, locale, said, tr } from './i18n'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowUp, Check, Cloud, FolderGit2, Loader2, Monitor, RotateCcw } from 'lucide-react'
import { createDrafted, createFlowFromTemplate, createOrg, createProject, db, deleteFlow, type Flow, type Subscription } from './db'
import { draftCycle, pmAsk } from './ai'
import { createTask, orderedSteps } from './tasks'
import { isTemplateCycle } from './templates'
import { api, flush, type User } from './sync'
import { Brand, LogoMark } from './Logo'
import { draftText, dropDraft, editDraft, useDraft } from './keep'
import { inviteToken, rememberOrg, signOut, useMe } from './account'
import { Avatar, OrgMark } from './identity'
import { useHelper } from './Helper'
import { flowIcon } from './icons'
import { Tile, btnPlain, btnPrimary, btnSecondary } from './ui'
import { dockTask } from './floating'
import { AddSubscription, OFFERS, OfferRow, ProgramRows, usePrograms, type Offer } from './AddSubscription'
import { Connect } from './Runtimes'
import { preparing, useHere, useMachines } from './runtime'
import { Promo, fetchPromo } from './Promo'
import { MicButton } from './voice'

/**
 * A new organization: from its name to an agent working its first task. Linear's 2026 flow: one small mandatory form, progress dots, Skip on every
 * optional screen, and the product itself at the end instead of a tour. We ask only what an agent needs to run:
 *   1 Организация — its name, made from his own («Студия Кости»); its one project comes at «Цикл» (no «Пример» beside it);
 *   2 Модели — a subscription the agents run on: the team signs in to its Claude / ChatGPT / Google account, or gives an API key;
 *   3 Рантайм — our cloud already works; his own computer if the agents need his files;
 *   4 Цикл — a chat: he says what he does, the helper names his project and builds its cycle and agents; or the template;
 *   5 Как работает цикл — a promo over the whole window, the camera going over the real screens (src/Promo.tsx);
 *   6 Первая задача — one title, and the board opens with it, where the step's agent picks it up.
 * Each screen speaks as the agent's message.
 * Not asked here: the person (their account comes before any organization, src/Login.tsx), teammates (Настройки
 * организации), photo (Мой аккаунт), appearance, newsletters. The same screens make a second organization later.
 * Progress lives in localStorage, so a reload continues where it stopped; the org exists from step 1 on, as Linear's does.
 * «Назад» goes back a step at a time and shows what was given; going on again makes nothing twice. Who has another
 * organization may leave for it from any step («Выйти»), the first one is to be set up.
 */
export const ONBOARD_KEY = 'onboarding'
/** `v`: the mark goes once the app is open in the organization; `from`: the organization they came from; `said`, `built`: the chat of the step «Цикл», its answers and the cycle made from them; `sent`: the first task the manager is putting in its cycle. */
type Progress = { v?: 2; orgId: string; step: Step; from?: string; projectId?: string; said?: string[]; built?: Built; example?: string; sent?: Sent }
type Sent = { text: string; flowId: string; since: number }
type Built = { flowId: string; name: string; agents: string[]; chain: string[]; product?: string; example?: string }
type Step = 'team' | 'models' | 'runtime' | 'cycles' | 'tour' | 'task'
const STEPS: Step[] = ['team', 'models', 'runtime', 'cycles', 'tour', 'task']
/** The org whose set-up was left half-way in this browser, if this account has it (another account's leftover is dropped). */
export async function onboardingPending(hasOrg: (id: string) => Promise<boolean>) {
  const p = load(); if (!p) return undefined
  // a mark from before `onboardingOver` may be of an organization he already works in: the app keeps the project and the page
  // picked there, the set-up does not; who has another organization may have been in the app with neither. Then the app opens
  const worked = p.v !== 2 && localStorage.getItem('orgId') === p.orgId && (!!localStorage.getItem('projectId') || !!localStorage.getItem('view') || await db.orgs.count() > 1)
  if (!worked && await hasOrg(p.orgId)) return p.orgId
  localStorage.removeItem(ONBOARD_KEY); return undefined
}
/** The app is open in this organization: its set-up is over, whatever step it was left at; what is missing the pages say. */
export const onboardingOver = (orgId: string) => { if (load()?.orgId === orgId) localStorage.removeItem(ONBOARD_KEY) }
const load = (): Progress | null => { try { return JSON.parse(localStorage.getItem(ONBOARD_KEY) ?? 'null') } catch { return null } }
const save = (p: Progress) => localStorage.setItem(ONBOARD_KEY, JSON.stringify({ ...p, v: 2 }))
/** The set-up goes on: a reload opens it again, «Выйти» leads to the organization it was opened from. */
const resume = () => {
  const p = load(), from = localStorage.getItem('orgId')
  if (p && from !== p.orgId) { if (from) save({ ...p, from }); rememberOrg(p.orgId) }
  return load()
}

/**
 * The steps in the browser's history, so its «Назад» walks them too: an entry each, over the page the set-up was opened
 * from when there is one to go back to (`onOut`). A set-up continued in a new tab gets the entries of the steps before.
 */
type Mark = { onboard?: Step; i?: number }
const mark = () => (history.state ?? {}) as Mark
function useSteps(step: Step, onStep: (s: Step) => void, onOut?: () => void) {
  const moving = useRef(false), leaving = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (mark().onboard === step) return
    const under = onOut ? 1 : 0
    STEPS.slice(0, STEPS.indexOf(step) + 1).forEach((s, n) => { const i = n + under, m: Mark = { onboard: s, i }; if (i) history.pushState(m, ''); else history.replaceState(m, '') })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => {
      moving.current = false
      if (leaving.current) return leaving.current()
      const to = mark().onboard
      if (to) onStep(to)
      else if (!inviteToken()) onOut?.()
    }
    window.addEventListener('popstate', on); return () => window.removeEventListener('popstate', on)
  })
  return {
    push: (s: Step) => { if (mark().onboard !== s) history.pushState({ onboard: s, i: (mark().i ?? 0) + 1 } satisfies Mark, '') },
    back: () => { if (!moving.current) { moving.current = true; history.back() } },   // two quick clicks are one step
    /** Out of the set-up: its entries are stepped over first, so the app's own «Назад» does not go through them. */
    leave: (then: () => void) => {
      const end = () => { leaving.current = null; if (mark().onboard) history.replaceState(null, ''); then() }
      const i = mark().i; if (!i) return end()
      leaving.current = end; history.go(-i)
    },
  }
}

/** The page every first-run screen stands on: the mark, the question on the left, the organization taking shape on the right. */
export function OnboardShell({ step, children, aside, foot, onExit }: { step?: number; children: ReactNode; aside?: ReactNode; foot?: ReactNode; onExit?: () => void }) {
  return (
    <div className="onboard relative grid min-h-dvh grid-cols-1 text-zinc-100 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-h-dvh flex-col px-8 py-7 sm:px-14">
        <Brand />
        <div className="flex flex-1 items-center min-[1100px]:justify-center">
          <div className="w-full max-w-[420px] py-10">
            {step !== undefined && (
              <div className="mb-7 flex gap-1.5" aria-label={tr('ui.onboarding.step_of', { step: step + 1, STEPSLength: STEPS.length })}>
                {STEPS.map((_, i) => <span key={i} className={`h-1.5 rounded-full transition-all duration-500 ${i === step ? 'w-6 bg-violet-400' : i < step ? 'w-1.5 bg-violet-400/60' : 'w-1.5 bg-white/15'}`} />)}
              </div>
            )}
            {children}
          </div>
        </div>
        {foot}
      </div>
      {aside && <div className="relative hidden min-[1100px]:block">{aside}</div>}
      {onExit && <button type="button" className={`${btnPlain} absolute right-6 top-7 z-10`} onClick={onExit}>{tr('ui.account.sign_out')}</button>}
    </div>
  )
}

/** The last row of every step: the way back on the left, the way on on the right. */
const Foot = ({ onBack, back = tr('ui.new_cycle.back'), children }: { onBack?: () => void; back?: string; children?: ReactNode }) => (
  <div className="mt-7 flex items-center gap-2 pl-10">
    {onBack && <button type="button" className={`${btnPlain} -ml-2`} onClick={onBack}>{back}</button>}
    <span className="flex-1" />
    {children}
  </div>
)

/** Title, one line under it, the fields, and the way on. Enter is «Продолжить». */
function Screen({ title, hello, lead, children, onNext, next = tr('ui.onboarding.continue'), busy, canNext = true, onBack, back, onSkip, skip = tr('ui.onboarding.skip') }: {
  title: string; hello?: boolean; lead: ReactNode | ReactNode[]; children?: ReactNode; onNext: () => void | Promise<void>; next?: string; busy?: boolean; canNext?: boolean
  onBack?: () => void; back?: string; onSkip?: () => void; skip?: string
}) {
  const inFlight = useRef(false)   // two Enters in one tick must not make two orgs
  const submit = (e: FormEvent) => {
    e.preventDefault(); if (!canNext || busy || inFlight.current) return
    inFlight.current = true; void Promise.resolve(onNext()).finally(() => { inFlight.current = false })
  }
  return (
    <form onSubmit={submit} className="anim-step">
      <h1 className={hello ? 'mb-7 text-[26px] font-semibold leading-tight tracking-[-0.015em] text-zinc-50' : 'sr-only'}>{title}</h1>
      <div className="space-y-1.5">{(Array.isArray(lead) ? lead : [lead]).map((l, i) => <Said key={i} quiet={i > 0}>{l}</Said>)}</div>
      {children && <div className="mt-6 space-y-3 pl-10">{children}</div>}
      <Foot onBack={onBack} back={back}>
        {onSkip && <button type="button" className={btnPlain} onClick={onSkip}>{skip}</button>}
        <button className={`${btnPrimary} h-9 px-4`} disabled={!canNext || busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}{next}
        </button>
      </Foot>
    </form>
  )
}

/** `fresh`: a new organization, not the one whose set-up was left half-way. */
export function Onboarding({ fresh, onDone, onBack, onExit }: { fresh: boolean; onDone: () => void; onBack: () => void; onExit: (orgId?: string) => void }) {
  const [p, setP] = useState<Progress | null>(fresh ? null : resume)
  const me = useMe()
  const step = p?.step ?? 'team'
  const orgId = p?.orgId
  // what is saved is added to, not what this render saw: a cycle may come when its step is already left
  const keep = (more: Partial<Progress>) => { const was = load(); if (!was) return; const n = { ...was, ...more }; save(n); setP(n) }
  // what is typed and not given yet waits in this browser, over a reload too (src/keep.ts)
  const spot = (field: 'team' | 'chat' | 'task') => `onboard:${orgId ?? 'new'}:${field}`
  const write = (field: 'team' | 'chat' | 'task', text: string) => editDraft(spot(field), d => ({ ...d, text }))
  const chat = useDraft(spot('chat')).text, task = useDraft(spot('task')).text
  // «Выйти»: to the organization they came from, the one other there is, or the list to choose from
  const others = me?.orgs.filter(o => o.id !== orgId) ?? []
  const exit = () => { dropDraft(spot('team')); const from = p?.from ?? localStorage.getItem('orgId'); onExit((others.find(o => o.id === from) ?? (others.length === 1 ? others[0] : undefined))?.id) }
  const out = others.length ? exit : me?.invites.length ? onBack : undefined
  const { push, back, leave } = useSteps(step, s => { if (p) keep({ step: s }) }, out)
  const go = (s: Step, more: Partial<Progress> = {}) => { keep({ ...more, step: s }); push(s) }
  const onExitClick = others.length ? () => leave(exit) : undefined
  const org = useLiveQuery(() => orgId ? db.orgs.get(orgId) : undefined, [orgId])
  const subs = useLiveQuery(() => orgId ? db.subscriptions.where('orgId').equals(orgId).sortBy('createdAt') : [], [orgId]) ?? []
  const project = useLiveQuery(() => p?.projectId ? db.projects.get(p.projectId) : undefined, [p?.projectId])
  const flows = useLiveQuery(() => p?.projectId ? db.flows.where('projectId').equals(p.projectId).sortBy('updatedAt').then(l => l.reverse()) : [], [p?.projectId]) ?? []
  const first = firstName(me?.user.name)
  const [status, recheck] = useLoginStatus(orgId, step === 'models')
  const [team, setTeam] = useState('')
  useEffect(fetchPromo, [])

  const finish = (target: { flowId?: string; taskId?: string }) => leave(() => {
    if (!p) return
    localStorage.setItem('orgId', p.orgId)
    if (p.projectId) localStorage.setItem('projectId', p.projectId)
    if (target.flowId) { localStorage.setItem('flowId', target.flowId); localStorage.setItem('view', 'flow'); localStorage.setItem('flowMode', 'board') }
    else localStorage.setItem('view', 'project')
    if (p.projectId) localStorage.setItem('openProjects', p.projectId)
    localStorage.removeItem(ONBOARD_KEY); dropDraft(spot('chat')); dropDraft(spot('task'))
    // the board opens with the new task in its side sheet, the cycle in view behind it: where it landed and who has it
    if (target.taskId) dockTask(target.taskId)
    onDone()
  })

  // The project manager puts the first task in the cycle it fits;
  // it could not, or asked back: the task goes where the cycle takes new ones, so the first task is never lost.
  // After a reload the answer already going on at the server is waited for, and asked for only if the message never got there.
  const making = useRef(false)
  const make = async (sent: Sent, asked: boolean) => {
    if (making.current) return
    making.current = true
    try {
      const flow = await db.flows.get(sent.flowId) ?? flows[0], { projectId } = flow, { title, desc } = parts(sent.text)
      const chat = async () => (await db.projects.get(projectId))?.pm ?? []
      const ask = () => pmAsk(`projects/${projectId}`, sent.text, [], () => {}, true).catch(() => {})
      const made = async () => {
        for (let quiet = 0; quiet < 10; quiet++) {   // three seconds after the manager is done, for its records to come
          if ((await chat()).some(m => m.busy)) quiet = 0
          else { const [task] = (await db.tasks.where('projectId').equals(projectId).toArray()).filter(t => t.createdAt >= sent.since).sort((a, b) => a.createdAt - b.createdAt); if (task) return task }
          await new Promise(r => setTimeout(r, 300))
        }
      }
      if (!asked) await ask()
      let task = await made()
      if (!task && asked && !(await chat()).some(m => m.by === 'you')) { await ask(); task = await made() }
      if (task) return finish({ flowId: task.flowId, taskId: task.id })
      finish({ flowId: flow.id, taskId: await createTask(flow, title, desc, 'normal', undefined, landing(flow)?.id) })
    } catch { write('task', sent.text); keep({ sent: undefined }) } finally { making.current = false }
  }
  const waits = step === 'task' && flows.length > 0 ? p?.sent : undefined
  useEffect(() => { if (waits) void make(waits, true) }, [!waits]) // eslint-disable-line react-hooks/exhaustive-deps

  // before the first task, the promo of the cycle, over the whole window
  if (step === 'tour') return <Promo onNext={() => go('task')} onBack={back} onExit={onExitClick} />

  const i = STEPS.indexOf(step)
  const aside = <Preview photo={org?.photo} team={step === 'team' ? team : org?.name ?? team} subs={subs} status={status} project={project?.name ?? ''} flows={flows} step={i} />
  return (
    <OnboardShell step={i} aside={aside} onExit={onExitClick}>
      {step === 'team' && (!orgId || org) && <OrgStep was={draftText(spot('team')) || (org?.name ?? studioOf(first))} first={first} user={me?.user} onName={setTeam} onType={v => write('team', v)}
        onBack={others.length ? undefined : () => leave(me?.invites.length ? onBack : () => void signOut())} back={me?.invites.length ? undefined : tr('ui.account.sign_out_of_the_account')}
        onNext={async name => {
          if (org) { if (name !== org.name) await db.orgs.update(org.id, { name }); dropDraft(spot('team')); return go('models') }
          const from = localStorage.getItem('orgId') ?? undefined, o = await createOrg(name); dropDraft(spot('team'))
          const n: Progress = { orgId: o.id, step: 'models', from }; save(n); setP(n); push('models'); rememberOrg(o.id)
        }} />}
      {step === 'models' && orgId && me?.own && <ProgramsStep orgId={orgId} subs={subs} onBack={back} onNext={() => go('runtime')} />}
      {step === 'models' && orgId && !me?.own && <ModelsStep orgId={orgId} subs={subs} status={status} recheck={recheck} onBack={back} onNext={() => go('runtime')} />}
      {step === 'runtime' && orgId && <RuntimeStep orgId={orgId} onBack={back} onNext={() => go('cycles')} />}
      {step === 'cycles' && orgId && <ChatStep orgId={orgId} projectId={p?.projectId} user={me?.user} onBack={back}
        text={chat} onText={v => write('chat', v)} said={p?.said ?? []} built={p?.built} onKeepChat={keep}
        onKeep={async () => {
          const projectId = p?.projectId ?? (await createProject(orgId, tr('ui.onboarding.my_project'))).id
          // the ready cycles went when one of his own was made, and that one he took back
          if (!await db.flows.where('projectId').equals(projectId).filter(f => isTemplateCycle(f.name)).count()) await createFlowFromTemplate(projectId, 'development')
          go('tour', { projectId, example: undefined })
        }}
        onBuilt={async ({ flowId, example }) => {
          for (const f of await db.flows.where('projectId').equals(p!.projectId!).toArray()) if (f.id !== flowId && isTemplateCycle(f.name)) await deleteFlow(f.id)
          go('tour', { example })
        }} />}
      {step === 'task' && <TaskStep user={me?.user} orgId={orgId} flows={flows} example={p?.example} text={task} onText={v => write('task', v)} onBack={back} onSkip={() => finish({})} sent={p?.sent?.text} onNext={(flow, text) => {
        const sent = { text, flowId: flow.id, since: Date.now() }
        void make(sent, false); keep({ sent })
      }} />}
    </OnboardShell>
  )
}

/** «Костя» → «Студия Кости»: a Russian first name in the genitive, any other as it is. */
// i18n:off the genitive of a Russian name, in the Russian interface alone
export function studioOf(first?: string) {
  if (!first) return ''
  if (locale() !== 'ru' || !/^[А-ЯЁа-яё-]+$/.test(first)) return tr('ui.onboarding.s_studio', { first })
  const g = /[гкхжчшщ]а$/i.test(first) ? first.slice(0, -1) + 'и' : /а$/i.test(first) ? first.slice(0, -1) + 'ы'
    : /[яь]$/i.test(first) ? first.slice(0, -1) + 'и' : /й$/i.test(first) ? first.slice(0, -1) + 'я' : first + 'а'
  return `Студия ${g}`
}
// i18n:on
const firstName = (name?: string) => name?.trim().split(/\s+/)[0] || undefined

function OrgStep({ was, first, user, onBack, back, onName, onType, onNext }: { was: string; first?: string; user?: User; onBack?: () => void; back?: string; onName: (s: string) => void; onType: (s: string) => void; onNext: (name: string) => Promise<void> }) {
  const [name, setName] = useState(was)
  const [busy, setBusy] = useState(false)
  useEffect(() => onName(name), [name]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Screen title={first ? tr('ui.onboarding.hello', { first }) : tr('ui.onboarding.hello_2')} hello onBack={onBack} back={back} lead={tr('ui.onboarding.what_shall_we_call_your')}
      canNext={!!name.trim()} busy={busy} onNext={async () => { setBusy(true); try { await onNext(name.trim()) } finally { setBusy(false) } }}>
      <Reply user={user}>
        <input autoFocus aria-label={tr('ui.onboarding.organization_name')} onFocus={e => e.target.select()} className={typed} value={name} onChange={e => { setName(e.target.value); onType(e.target.value) }} placeholder={tr('ui.onboarding.for_example_your_companys_name')} maxLength={60} />
      </Reply>
    </Screen>
  )
}

/** Whether the server's engines are signed in, per subscription; asked every 4 s while the step is open. */
type Login = { loggedIn: boolean; method?: string; error?: string }
function useLoginStatus(orgId: string | undefined, live: boolean) {
  const [s, setS] = useState<Record<string, Login> | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!orgId || !live) return
    let stop = false
    const ask = async () => {
      try { await flush(); const r = await api<Record<string, Login>>(`/api/orgs/${encodeURIComponent(orgId)}/subscriptions/status`); if (!stop) setS(r) }
      catch { if (!stop) setS(v => v ?? {}) }
    }
    void ask(); const t = setInterval(ask, 4000)
    return () => { stop = true; clearInterval(t) }
  }, [orgId, live, tick])
  return [s, () => setTick(n => n + 1)] as const
}

const isOn = (s: Subscription, st: Record<string, Login> | null) => st?.[s.id]?.loggedIn ?? s.status === 'connected'

function ModelsStep({ orgId, subs, status, recheck, onBack, onNext }: { orgId: string; subs: Subscription[]; status: Record<string, Login> | null; recheck: () => void; onBack: () => void; onNext: () => void }) {
  // a row for every engine from the start; a subscription is there only once its person has signed in or given a key
  const shown = OFFERS.flatMap(offer => {
    const own: Array<Subscription | undefined> = subs.filter(s => s.provider === offer.provider)
    return (own.length ? own : [undefined]).map((sub, i) => ({ key: `${offer.provider}${i}`, offer, sub }))   // one key before and after: its open window stays
  })
  const any = shown.some(r => r.sub && isOn(r.sub, status))
  return (
    <Screen title={tr('ui.onboarding.connect_models')} lead={tr('ui.onboarding.agents_think_on_your_subscription')}
      onBack={onBack} onNext={onNext} canNext={any}>
      {shown.map(({ key, offer, sub }) => <ModelRow key={key} orgId={orgId} offer={offer} sub={sub} login={sub && status?.[sub.id]} checked={!sub || status !== null} onSaved={recheck} />)}
    </Screen>
  )
}

/** The same step where people sign in to the programs themselves, not here. */
function ProgramsStep({ orgId, subs, onBack, onNext }: { orgId: string; subs: Subscription[]; onBack: () => void; onNext: () => void }) {
  const programs = usePrograms(orgId), [key, setKey] = useState<{ offer: Offer; by: 'key'; sub?: Subscription }>()
  const any = programs?.some(p => p.state === 'ready') || subs.some(s => s.kind === 'api' && s.secretName)
  return (
    <Screen title={tr('ui.onboarding.connect_models')} lead={programs?.length === 0 ? tr('ui.programs.agents_work_on_your_key') : tr('ui.programs.agents_work_through')} onBack={onBack} onNext={onNext} canNext={!!any}>
      <ProgramRows orgId={orgId} programs={programs} subs={subs} onKey={(offer, sub) => setKey({ offer, by: 'key', sub })} />
      {key && <AddSubscription orgId={orgId} start={key} onClose={() => setKey(undefined)} />}
    </Screen>
  )
}

function ModelRow({ orgId, offer, sub, login, checked, onSaved }: { orgId: string; offer: Offer; sub?: Subscription; login?: Login; checked: boolean; onSaved: () => void }) {
  const [start, setStart] = useState<{ offer: Offer; by: 'plan' | 'key'; sub?: Subscription }>()
  const keyed = sub?.kind === 'api' && !!sub.secretName, on = login?.loggedIn ?? sub?.status === 'connected'
  const line = 'flex items-center gap-1.5'
  const state = !checked ? <span className={line}><Loader2 className="h-3 w-3 animate-spin" />{tr('ui.onboarding.checking_the_sign_in')}</span>
    : on ? <span className={`${line} text-emerald-300`}><Check className="h-3.5 w-3.5" />{keyed ? tr('ui.onboarding.works_with_a_key') : tr('ui.onboarding.signed_in')}</span>
    : login?.error && !said(login.error).startsWith(tr('events.accounts.not_signed_in')) ? <span className="block truncate" title={said(login.error)}>{tr('ui.onboarding.not_signed_in')}{' '}{said(login.error)}</span>
    : keyed ? tr('events.accounts.not_signed_in') : undefined
  return <>
    <OfferRow offer={offer} sub={sub} state={state} canSignIn={checked && !on && !keyed} onPick={by => setStart({ offer, by, sub })} />
    {start && <AddSubscription orgId={orgId} start={start} onClose={() => { setStart(undefined); onSaved() }} />}
  </>
}

/**
 * Where the agents work: our cloud from the start, so nothing waits on this; his own computer if they need his files
 *.
 */
function RuntimeStep({ orgId, onBack, onNext }: { orgId: string; onBack: () => void; onNext: () => void }) {
  const m = useMachines(orgId), here = useHere(orgId), ours = m.list.find(r => r.cloud), own = m.list.filter(r => !r.cloud)
  // a container that did not come is not here at all: then the way is the person's own computer
  const cloud = ours ? preparing(ours) || !ours.online ? 'making' : 'works' : undefined, local = !ours && !!here?.maxRuns
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  const [adding, setAdding] = useState(false)
  const row = 'flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3.5 py-3 ring-[0.5px] ring-white/10'
  return (
    <Screen title={tr('ui.onboarding.where_agents_work')} onBack={onBack} onNext={onNext} next={tr('ui.onboarding.next')}
      lead={cloud === 'making' ? tr('ui.onboarding.preparing_your_cloud_usually_under')
        : cloud ? tr('ui.onboarding.the_cloud_is_ready_agents')
        : local ? tr('ui.onboarding.agents_work_here')
        : m.ready && here ? tr('ui.onboarding.agents_work_on_your_computer') : ''}>
      {cloud && <div className={row}><Tile color="#0a84ff" size={34}><Cloud className="h-4 w-4" /></Tile>
        <span className="flex-1 text-sm font-semibold text-zinc-100">{tr('shared.cloud.metaframe_cloud')}</span>
        {cloud === 'works' ? <span className="flex items-center gap-1.5 text-xs text-emerald-300"><Check className="h-3.5 w-3.5" />{tr('ui.admin_page.running')}</span>
          : <span className="flex items-center gap-1.5 text-xs text-zinc-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />{tr('ui.onboarding.preparing')}</span>}</div>}
      {local && <div className={row}><Tile color="#0a84ff" size={34}><Monitor className="h-4 w-4" /></Tile>
        <span className="flex-1 text-sm font-semibold text-zinc-100">{tr('shared.runner.this_computer')}</span>
        <span className="flex items-center gap-1.5 text-xs text-emerald-300"><Check className="h-3.5 w-3.5" />{tr('ui.admin_page.running')}</span></div>}
      {own.map(r => <div key={r.id} className={`${row} anim-step`}><Tile color={r.online ? '#0a84ff' : '#8e8e93'} size={34}><Monitor className="h-4 w-4" /></Tile>
        <span className="flex-1 truncate text-sm font-semibold text-zinc-100">{r.name}</span>
        <span className={`text-xs ${r.online ? 'text-emerald-300' : 'text-zinc-500'}`}>{r.online ? tr('ui.onboarding.online') : tr('ui.onboarding.offline')}</span></div>)}
      <button type="button" className={`${btnPlain} -ml-2`} disabled={!m.ready} onClick={() => setAdding(true)}><Monitor className="h-3.5 w-3.5" />{local ? tr('ui.onboarding.connect_another_computer') : tr('ui.onboarding.connect_your_computer')}</button>
      {adding && <Connect machineOnly orgId={orgId} m={m} agents={agents} onClose={() => setAdding(false)} />}
    </Screen>
  )
}

/**
 * The cycle from a conversation: he says what he does, the helper on his own
 * subscription builds the cycle and its agents, and the template cycles make way for it.
 * When it cannot, it says why, and the template cycles stay. The talk is kept: who comes back finds the cycle made, or,
 * if none was, his words in the field.
 */
function ChatStep({ orgId, projectId, user, text: typedBefore, onText, said: saidBefore, built, onKeepChat, onBack, onBuilt, onKeep }: {
  orgId: string; projectId?: string; user?: User; text: string; onText: (s: string) => void; said: string[]; built?: Built
  onKeepChat: (more: Pick<Progress, 'projectId' | 'said' | 'built'>) => void; onBack: () => void; onBuilt: (b: Built) => Promise<void>; onKeep: () => Promise<void>
}) {
  const [text, setText] = useState(() => built ? '' : [...saidBefore, typedBefore].filter(Boolean).join('\n'))
  const [said, setSaid] = useState<string[]>(built ? saidBefore : [])
  const [state, setState] = useState<{ at: 'ask' } | { at: 'busy' } | { at: 'built' } & Built | { at: 'failed'; why: string }>(built ? { at: 'built', ...built } : { at: 'ask' })
  useEffect(() => onText(text), [text]) // eslint-disable-line react-hooks/exhaustive-deps
  // his words are back in the field: kept as said too, they would come twice the next time
  useEffect(() => { if (!built && saidBefore.length) onKeepChat({ said: [] }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [going, setGoing] = useState(false)
  const stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px` } }, [text])
  // a new answer instead of the one given: the cycle made from it goes, the words come back to edit
  const redo = async () => {
    if (state.at !== 'built') return
    await deleteFlow(state.flowId); onKeepChat({ said: [], built: undefined })
    setText(said.join('\n')); setSaid([]); setState({ at: 'ask' })
  }
  const send = async (e?: FormEvent) => {
    e?.preventDefault(); const t = text.trim(); if (!t || state.at === 'busy' || state.at === 'built') return
    const all = said.concat(t)
    setSaid(all); setText(''); setState({ at: 'busy' }); onKeepChat({ said: all })
    const c = new AbortController(); stop.current = c
    try {
      // his project is made from what he says: first under a plain name, then under the product's
      const pid = projectId ?? (await createProject(orgId, tr('ui.onboarding.my_project'))).id
      if (!projectId) onKeepChat({ projectId: pid })
      // the org has only the template's agents yet: the cycle gets its own
      const d = await draftCycle(orgId, pid, all.join('\n'), c.signal, true)
      if (d.product) await db.projects.update(pid, { name: d.product })
      const flow = await createDrafted(orgId, pid, d.name, d)
      const made: Built = { flowId: flow.id, name: flow.name, agents: d.agents.map(a => a.name), chain: d.steps.map(s => s.title), product: d.product, example: d.example }
      onKeepChat({ said: all, built: made }); setState({ at: 'built', ...made })
    } catch (err) { if (!c.signal.aborted) setState({ at: 'failed', why: (err as Error).message || tr('ui.onboarding.the_assistant_did_not_answer') }) }
  }
  const [keeping, setKeeping] = useState(false)
  return (
    <div className="anim-step space-y-5">
      <h1 className="sr-only">{tr('shared.pm_tools.cycle')}</h1>
      <Said>{tr('ui.onboarding.what_are_you_working_on')}</Said>
      {said.map((t, i) => <div key={i} className="anim-step ml-12 flex flex-col items-end">
        <Told user={user}>{t}</Told>
        {i === said.length - 1 && state.at === 'built' && <button type="button" onClick={() => void redo()} disabled={going} className={`${btnPlain} mr-8 mt-1 h-7 text-xs`}><RotateCcw className="h-3 w-3" />{tr('ui.onboarding.change_the_answer')}</button>}
      </div>)}
      {state.at === 'busy' && <Said><span className="flex items-center gap-2 text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" />{tr('ui.onboarding.building_the_cycle_and_agents')}</span></Said>}
      {state.at === 'failed' && <Said>
{tr('ui.onboarding.could_not_build_it')}{' '}{state.why}{tr('ui.onboarding.put_it_another_way_or')}</Said>}
      {state.at === 'built' && <Said>
        {state.product ? <>{tr('ui.onboarding.created_the_project', { name: state.product })}{' '}</> : null}{tr('ui.onboarding.built_the_cycle', { stateName: state.name, agentsLength: !!(state.agents.length), agentsLength2: !!((state.agents.length)) && !!(state.agents.length === 1), agents: (state.agents.length) ? state.agents.join(', ') : '' })}
        <div className="mt-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 text-sm text-zinc-400 ring-[0.5px] ring-white/10">{state.chain.join(' → ')}</div>
      </Said>}
      {(state.at === 'ask' || state.at === 'failed') && (
        <form onSubmit={send} className="pl-10"><Reply user={user}><div data-voice="own" className="flex items-end gap-2 p-1.5">
          <textarea ref={area} autoFocus rows={1} aria-label={tr('ui.agent_stats.reply')} value={text} onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) void send(e) }}
            placeholder={tr('ui.onboarding.for_example_a_running_app')} className={`${typed} max-h-40 flex-1 resize-none py-1 pl-2.5 pr-0`} />
          <MicButton field={area} size={32} />
          <button aria-label={tr('ui.new_cycle.send')} className={sendBtn} disabled={!text.trim()}><ArrowUp className="h-4 w-4" /></button>
        </div></Reply></form>
      )}
      <Foot onBack={onBack}>
        {(state.at === 'ask' || state.at === 'failed') && <button type="button" className={btnPlain} onClick={() => { setKeeping(true); void onKeep().finally(() => setKeeping(false)) }} disabled={keeping}>{tr('ui.onboarding.take_a_ready_made_cycle')}</button>}
        {state.at === 'built' && <button type="button" className={`${btnPrimary} h-9 px-4`} disabled={going} onClick={() => { setGoing(true); void onBuilt(state).finally(() => setGoing(false)) }}>
          {going && <Loader2 className="h-4 w-4 animate-spin" />}{tr('ui.onboarding.next')}</button>}
      </Foot>
    </div>
  )
}
/** The agent's message: its mark, then the words; `quiet`: the next message of the same turn, without the mark again. */
const Said = ({ children, quiet }: { children: ReactNode; quiet?: boolean }) => (
  <div className="anim-step flex items-start gap-2.5"><span className={`mt-5 shrink-0 ${quiet ? 'invisible' : ''}`}><LogoMark size={28} /></span>
    <div className="min-w-0 flex-1">{!quiet && <div className="mb-1 px-1 text-[11px] font-medium text-zinc-500">MetaFrame</div>}
      <div className={`rounded-3xl bg-white/[0.06] px-4 py-2.5 text-[15px] leading-relaxed text-zinc-100 ring-[0.5px] ring-white/10 ${quiet ? '' : 'rounded-tl-md'}`}>{children}</div></div></div>
)

/** His answer, sent. */
const Told = ({ user, children }: { user?: User; children: ReactNode }) => (
  <div className="flex items-start justify-end gap-2.5">
    <div className="min-w-0 whitespace-pre-wrap rounded-3xl rounded-tr-md bg-violet-500/25 px-4 py-2.5 text-[15px] leading-relaxed text-zinc-50 ring-[0.5px] ring-violet-300/25">{children}</div>
    {user && <span className="shrink-0"><Avatar user={user} /></span>}
  </div>
)
/** His answer, typed straight into his own bubble: the field is the message he is about to send. */
const Reply = ({ user, children }: { user?: User; children: ReactNode }) => (
  <div className="anim-step flex items-start gap-2.5">
    <div className="min-w-0 flex-1 rounded-3xl rounded-tr-md bg-violet-500/25 ring-[0.5px] ring-violet-300/25 transition-shadow focus-within:ring-violet-300/60">{children}</div>
    {user && <span className="shrink-0"><Avatar user={user} /></span>}
  </div>
)
/** A round send button: btnPrimary's own height would make it an oval and squeeze the arrow. */
const sendBtn = 'grid size-8 shrink-0 place-items-center rounded-full bg-violet-600 text-[#fff] transition-colors hover:bg-violet-500 disabled:opacity-40'
const typed = 'block w-full min-w-0 bg-transparent px-4 py-2.5 text-[15px] leading-relaxed text-zinc-50 outline-none placeholder:text-violet-100/40'

/** Where a first task goes: the first step an agent works (a task in «Входящие» waits there for a person to move it). */
function landing(flow: Flow) {
  const steps = orderedSteps(flow).filter(s => s.data.kind === 'step' && !s.data.disabled)
  return steps.find(s => s.data.agent) ?? steps[0]
}

/** The first line of the message is the task's name, the rest its details. */
function parts(text: string) {
  const cut = text.indexOf('\n')
  return { title: (cut < 0 ? text : text.slice(0, cut)).trim().slice(0, 200), desc: cut < 0 ? '' : text.slice(cut + 1).trim() }
}

/**
 * The first task, as a message to the agent: the first line its name, the rest the details. Enter sends it, as in the chat
 * before it; Shift+Enter is a new line. No choice of a cycle: it goes
 * to the one just made, and the project manager moves it if it belongs elsewhere. `sent`: it is being made, also after a reload.
 */
function TaskStep({ user, orgId, flows, example, text, sent, onText: setText, onBack, onSkip, onNext }: { user?: User; orgId?: string; flows: Flow[]; example?: string; text: string; sent?: string; onText: (s: string) => void; onBack: () => void; onSkip: () => void; onNext: (flow: Flow, text: string) => void }) {
  const flow = flows.find(f => isNamed('templates.cycle_templates.development', f.name)) ?? flows[0]
  const at = flow ? landing(flow) : undefined
  const cut = text.indexOf('\n'), title = (cut < 0 ? text : text.slice(0, cut)).trim(), desc = cut < 0 ? '' : text.slice(cut + 1)
  const helper = useHelper({ orgId, field: 'task', spot: 'first-task', value: desc, onChange: d => setText(`${title}\n${d}`), at: { title, flowId: flow?.id, stepId: at?.id } })
  const send = (e: FormEvent) => { e.preventDefault(); if (title && flow) onNext(flow, text.trim()) }
  return (
    <div className="anim-step">
      <h1 className="sr-only">{tr('ui.onboarding.first_task')}</h1>
      <Said>{tr('ui.onboarding.what_should_be_done_first')}</Said>
      {sent !== undefined ? <div className="mt-5 space-y-5">
        <div className="anim-step ml-12"><Told user={user}>{sent}</Told></div>
        <Said><span role="status" className="flex items-center gap-2 text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" />{tr('ui.onboarding.creating_the_first_task')}</span></Said>
      </div> : <form onSubmit={send} className="mt-6 pl-10">{helper.offer ?? <Reply user={user}><div className="flex items-end gap-2 p-1.5">
        <textarea autoFocus rows={Math.min(8, Math.max(3, text.split('\n').length))} aria-label={tr('ui.agent_trace.task')} value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e) }}
          placeholder={tr('ui.onboarding.for_example', { example: example ? example[0].toLowerCase() + example.slice(1) : tr('ui.onboarding.add_sign_in_with_google') })} className={`${typed} flex-1 resize-none py-1 pl-2.5 pr-0`} />
        {helper.star}
        <button aria-label={tr('ui.onboarding.give_to_the_agent')} className={sendBtn} disabled={!title}><ArrowUp className="h-4 w-4" /></button>
      </div></Reply>}</form>}
      <Foot onBack={onBack}><button type="button" className={`${btnSecondary} h-9 px-4`} onClick={onSkip}>{tr('ui.onboarding.later')}</button></Foot>
    </div>
  )
}

/**
 * The right half: the sidebar of the organization being made, filling in as he answers — the name as he types it, the
 * models lighting up when a login is found, the project, then its cycles. Nothing to read twice: it is what he will see.
 */
function Preview({ team, photo, subs, status, project, flows, step }: {
  team: string; photo?: string; subs: Subscription[]; status: Record<string, Login> | null; project: string; flows: Flow[]; step: number
}) {
  const shownSubs = subs.filter(s => OFFERS.some(o => o.provider === s.provider))
  return (
    <div className="onboard-aside absolute inset-3 flex items-center justify-center overflow-hidden rounded-3xl">
      <div className="onboard-preview w-[340px] rounded-3xl p-3">
        <div className="flex items-center gap-2.5 px-2 py-1.5">
          <OrgMark name={team} photo={photo} />
          <span className={`truncate text-sm font-semibold ${team.trim() ? 'text-zinc-100' : 'text-zinc-600'}`}>{team.trim() || tr('ui.consent.organization')}</span>
        </div>
        {step >= 1 && shownSubs.length > 0 && (
          <div className="anim-step mt-3 px-2">
            <div className="mb-1.5 text-xs font-medium text-zinc-500">{tr('ui.onboarding.models')}</div>
            <div className="flex flex-wrap gap-1.5">
              {shownSubs.map(s => { const on = isOn(s, status); return (
                <span key={s.id} className={`flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs ring-[0.5px] ${on ? 'bg-emerald-400/10 text-emerald-200 ring-emerald-300/25' : 'text-zinc-500 ring-white/10'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-400' : 'bg-zinc-600'}`} />{s.name}
                </span>
              ) })}
            </div>
          </div>
        )}
        {step >= 3 && project.trim() && (
          <div className="anim-step mt-4 px-2">
            <div className="mb-1 text-xs font-medium text-zinc-500">{tr('ui.app.projects')}</div>
            <div className="flex items-center gap-2 rounded-lg py-1 text-sm">
              <FolderGit2 className="h-4 w-4 text-zinc-400" />
              <span className={`truncate ${project.trim() ? 'text-zinc-100' : 'text-zinc-600'}`}>{project.trim() || tr('shared.enrich.project')}</span>
            </div>
            <div className="mt-1 space-y-0.5 pl-3">
              {flows.map(f => { const I = flowIcon(f); return (
                <div key={f.id} className="anim-step flex items-center gap-2 rounded-lg px-1 py-1 text-sm text-zinc-300"><I className="h-3.5 w-3.5" style={{ color: f.color }} />{f.name}</div>
              ) })}
            </div>
          </div>
        )}
        <div className="mt-4 space-y-1.5 px-2 pb-1">
          {[0, 1, 2].map(k => <div key={k} className="h-2 rounded-full bg-white/[0.05]" style={{ width: `${80 - k * 18}%` }} />)}
        </div>
      </div>
    </div>
  )
}
