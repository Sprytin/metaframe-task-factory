import { date, said, tr } from './i18n'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, Eye, KeyRound, Loader2, MessagesSquare, Plug, RotateCcw, Square, TriangleAlert, X } from 'lucide-react'
import { db, PROVIDERS, type Attached, type Org, type PmKey, type PmMessage, type Project, type Subscription } from './db'
import { AttachButton, FileRow, useUploads } from './files'
import { MicButton } from './voice'
import { Markdown } from './Markdown'
import { Editable } from './Editable'
import { editDraft, useDraft } from './keep'
import { type PmHome, type PmModel, type PmPlace, pmAsk, pmClear, pmConfirm, pmModel, pmStop, pmUnwatch } from './ai'
import { clock, measuredOf, signedOut } from './limits'
import { spentUntil } from './queue'
import { LiveLine } from './Receipt'
import { freshFirst, modelLabel } from './models'
import { connectAction, ENGINES, HERE, Lost, MachineIcon, openRuntimes, placeOptions, pmLack, useHere, useMachines } from './runtime'
import { Select } from './Select'
import { Send } from './Send'
import { pmAsked } from './taskui'
import { PM_AGENT } from './templates'
import { btnPrimary, btnSecondary, ConfirmDialog, iconBtn, input } from './ui'

const Avatar = ({ size = 24, live }: { size?: number; live?: boolean }) => <span className={`${live ? 'live-face ' : ''}grid shrink-0 place-items-center rounded-md bg-white/[0.08]`} style={{ width: size, height: size, fontSize: size * 0.6 }}>🧑‍💼</span>
const ASKS = [tr('ui.pm_chat.what_is_waiting_for_me'), tr('ui.pm_chat.what_is_stuck'), tr('ui.pm_chat.create_a_task'), tr('ui.pm_chat.how_much_did_we_spend')]
const ORG_ASKS = [tr('ui.pm_chat.what_is_waiting_for_me'), tr('ui.pm_chat.what_is_stuck'), tr('ui.pm_chat.create_a_project'), tr('ui.pm_chat.how_much_did_we_spend')]
const openSubs = () => { location.hash = '#/open/subs' }

/**
 * The project manager: one standing conversation per project that runs it: tasks, cycles, agents, skills
 *. An organization has one more, over all its projects, in `org.pm`. The server owns the conversation (server/pm.ts): this page sends a message and shows
 * `project.pm`, so a reload or a closed sheet loses nothing. Only the words being written now come straight here.
 */
export function PmChat({ of, compact }: { of: Project | Org; compact?: boolean }) {
  const project = 'orgId' in of, orgId = project ? of.orgId : of.id, home: PmHome = `${project ? 'projects' : 'orgs'}/${of.id}`
  const noAccount = useLiveQuery(async () => !(await db.subscriptions.where('orgId').equals(orgId).toArray()).some(s => s.provider === 'anthropic' || s.provider === 'openai'), [orgId])
  const log = of.pm ?? [], last = log.findLast(m => !m.ask?.from)   // a question from outside the chat is not a turn of it
  // what he types is kept; what he sent is kept too until the server's log has it, and comes back to the field if it never does
  const spot = `pm:${project ? '' : 'org:'}${of.id}`, draft = useDraft(spot)
  const [sent, setSent] = useState<{ text: string; after?: string; files?: Attached[] } | null>(null)   // my message until the server's log has it
  const [shown, setShown] = useState('')
  const [failed, setFailed] = useState('')
  const [clearing, setClearing] = useState(false)
  const sending = useRef(false)   // a second Enter before the re-render must not ask twice
  const pending = sent && sent.after === last?.id ? sent : null
  const busy = !!sent || !!last?.busy
  const text = sent ? draft.text : [draft.sent?.text, draft.text].filter(Boolean).join('\n\n')
  const setText = (v: string) => editDraft(spot, d => ({ ...d, text: v, ...(sent ? {} : { sent: undefined }) }))
  // files as in a task's thread: kept with the draft until they are sent
  const files = draft.files ?? [], setFiles = (change: (l: Attached[]) => Attached[]) => editDraft(spot, d => ({ ...d, files: change(d.files ?? []) }))
  const up = useUploads(orgId, f => setFiles(l => [...l, f]), { have: files.length })
  const came = !!draft.sent && log.slice(log.findIndex(m => m.id === draft.sent!.after) + 1).some(m => m.by === 'you' && m.text === draft.sent!.text)
  useEffect(() => { if (came) editDraft(spot, d => ({ text: d.text, files: d.files })) }, [came, spot])
  const people = new Set(log.map(m => m.who).filter(Boolean)).size
  const engine = useModel(home, orgId, `${last?.id}:${!!last?.busy}`)
  const at = engine.now?.at, own = !!at?.id && at.id !== HERE && !at.cloud && !at.lack   // a connected computer works by its own sign-in
  const machines = useMachines(orgId), here = useHere(orgId), places = here && machines.ready ? placeOptions(machines, here, pmLack) : []
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [log.length, shown, pending, last?.acts?.length, last?.busy, !!last?.ask])

  const ask = async (q: string, given = files) => {
    if ((!q.trim() && !given.length) || sending.current || busy || up.busy) return
    sending.current = true; setFailed(''); setShown(''); setSent({ text: q.trim(), after: last?.id, files: given })
    const own = q === text   // a ready question leaves what is in the field
    editDraft(spot, d => ({ text: own ? '' : d.text, sent: { text: q.trim(), after: last?.id }, ...(given === files ? {} : { files: d.files }) }))
    try { await pmAsk(home, q.trim(), given, d => setShown(x => d === null ? '' : x + d)); editDraft(spot, d => ({ text: d.text, files: d.files })) }
    catch (e) { setFailed((e as Error).message); editDraft(spot, d => ({ ...d, files: [...given, ...d.files ?? []] })) }
    finally { sending.current = false; setSent(null) }
  }
  // a key was typed: the manager goes on by itself, unless the question came from outside this chat
  const answer = async (m: PmMessage, yes: boolean, keys?: Record<string, string>) => { const r = await pmConfirm(home, m.id, yes, keys); if (yes && m.ask?.keys && !m.ask.from && !r.error) void ask(tr('ui.pm_chat.connected'), []) }
  const act = (f: Promise<unknown>) => { setFailed(''); f.catch(e => setFailed((e as Error).message)) }

  return (
    <div className="flex h-full flex-col" {...up.bind}>
      <div role="region" aria-label={tr('ui.pm_chat.conversation')} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto max-w-2xl space-y-5 ${compact ? 'px-5 py-4' : 'px-6 py-8'}`}>
          {!log.length && !pending && (
            <div className={`text-center ${compact ? 'pt-6' : 'pt-dialog'}`}>
              <div className="mx-auto w-fit"><Avatar size={48} /></div>
              <div className="mt-3 text-lg font-semibold text-zinc-50"><Editable value={of.name} className="line-clamp-2 [overflow-wrap:anywhere]" /></div>
              {noAccount && !own && <button onClick={openSubs} className={`${btnSecondary} mt-3`}>{tr('ui.pm_chat.connect_subscription')}</button>}
            </div>
          )}
          {log.map(m => m.by === 'you'
            ? <You key={m.id} text={m.text} files={m.files} who={people > 1 ? m.who : undefined} />
            : <Reply key={m.id} m={m} lack={at?.lack} shown={m === last && m.busy ? shown : ''} onAnswer={(yes, keys) => { const f = answer(m, yes, keys); act(f); return f }} />)}
          {pending && <><You text={pending.text} files={pending.files} /><Reply m={{ id: 'next', at: 0, by: 'pm', text: '', busy: true }} shown={shown} /></>}
          <div ref={end} />
        </div>
      </div>
      <div className={`mx-auto w-full max-w-2xl ${compact ? 'px-4 pb-4' : 'px-6 pb-6'}`}>
        {failed && <div role="alert" className="mb-2 flex items-center gap-2 px-1 text-xs text-rose-400"><TriangleAlert className="h-3.5 w-3.5 shrink-0" /><span className="flex-1">{failed}</span>
          {aboutSubs(failed) && <button onClick={openSubs} className="shrink-0 text-zinc-200 underline underline-offset-2">{tr('ui.app.subscriptions')}</button>}</div>}
        {!failed && !at?.lack && <AccountLine engine={engine} />}
        {!log.length && !busy && <div className="mb-2 flex flex-wrap gap-1.5">
          {(project ? ASKS : ORG_ASKS).map(a => <button key={a} onClick={() => ask(a)} className="rounded-full px-3 py-1 text-xs text-zinc-300 ring-[0.5px] ring-white/15 hover:bg-white/[0.07]">{a}</button>)}
        </div>}
        {!!of.watches?.length && <ul aria-label={tr('ui.pm_chat.watches')} className="mb-2 max-h-32 space-y-1 overflow-y-auto">
          {of.watches.map(w => <li key={w.id} className="flex items-center gap-2 rounded-xl bg-white/[0.04] py-1 pl-3 pr-1 text-sm">
            <Eye className="h-3.5 w-3.5 shrink-0 text-zinc-400" /><span title={w.title} className="min-w-0 flex-1 truncate text-zinc-200">{w.title}</span>
            {!!(w.at ?? w.until) && <span className="shrink-0 text-xs text-zinc-500">{w.at ? tr('ui.pm_chat.will_check', { wAt: clock(w.at) }) : tr('shared.pm_watch.until', { until: clock(w.until!) })}</span>}
            <button onClick={() => act(pmUnwatch(home, w.id))} title={tr('ui.pm_chat.stop_watching')} aria-label={tr('ui.pm_chat.stop_watching_2', { wTitle: w.title })} className={iconBtn}><X className="h-3.5 w-3.5" /></button></li>)}
        </ul>}
        {at && (at.lack || places.length < 2) && <PlaceLine at={at} />}
        <div data-voice="own" className={`rounded-2xl bg-white/[0.06] p-2 ring-[0.5px] focus-within:ring-2 focus-within:ring-violet-500/70 ${up.over ? 'ring-2 ring-violet-500/70' : 'ring-white/10'}`}>
          {up.input}<FileRow files={files} uploads={up.uploads} onRemove={id => setFiles(l => l.filter(f => f.id !== id))} className="max-h-40 overflow-y-auto px-1.5 pb-2.5 pt-2" />
          <textarea ref={box} rows={1} value={text} onChange={e => setText(e.target.value)} placeholder={tr('ui.pm_chat.write_to_the_manager')} aria-label={tr('ui.pm_chat.message_to_the_manager')}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text) } }}
            className="block max-h-32 min-h-[28px] w-full resize-none bg-transparent px-1.5 py-1 text-sm text-zinc-100 outline-none [field-sizing:content] placeholder:text-zinc-500" />
          {/* three names and four buttons are too much for a narrow column: the buttons go under them */}
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className={`flex min-w-0 items-center gap-1 ${places.length > 1 ? 'max-w-full flex-auto' : 'flex-1'}`}><ModelPick engine={engine} onFail={setFailed} />{places.length > 1 && <PlacePick engine={engine} places={places} onFail={setFailed} />}</div>
            <div className="ml-auto flex items-end gap-2">
            {!!log.length && !busy && <button onClick={() => setClearing(true)} title={tr('ui.pm_chat.new_conversation')} className="grid h-7 w-7 place-items-center rounded-full text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"><RotateCcw className="h-3.5 w-3.5" /></button>}
            <MicButton field={box} />
            <AttachButton onClick={up.pick} className="h-7 w-7" />
            {busy
              ? <button onClick={() => act(pmStop(home))} title={tr('ui.pm_chat.stop')} className="grid h-7 w-7 place-items-center rounded-full bg-white/15 text-zinc-100 hover:bg-white/25"><Square className="h-3 w-3 fill-current" /></button>
              : <Send onClick={() => ask(text)} disabled={(!text.trim() && !files.length) || up.busy} title={tr('ui.new_cycle.send')} />}
            </div>
          </div>
        </div>
      </div>
      {clearing && <ConfirmDialog title={tr('ui.pm_chat.start_a_new_conversation')} text={tr('ui.pm_chat.the_conversation_with_the_manager')} action={tr('ui.pm_chat.start')}
        onConfirm={() => act(pmClear(home))} onClose={() => setClearing(false)} />}
    </div>
  )
}

const Asked = () => <i title={tr('ui.app.waiting_for_approval')} className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />

/** The chat with its head, the same in the right sheet and in the column beside the board. */
export const PmPane = ({ of, close, icon, onClose }: { of: Project; close: string; icon: ReactNode; onClose: () => void }) => <>
  <div className="flex items-center px-5 pb-1 pt-4"><span className="flex-1 text-sm font-semibold text-zinc-100">{tr('events.pm_tools.project_manager')}</span>
    <button onClick={onClose} title={close} className={iconBtn}>{icon}</button></div>
  <div className="min-h-0 flex-1"><PmChat key={of.id} of={of} compact /></div>
</>

/** The toolbar button that shows the manager. */
export const PmButton = ({ of, on, short, onClick }: { of: Project; on?: boolean; short?: boolean; onClick: () => void }) => (
  <button onClick={onClick} title={tr('events.pm_tools.project_manager')} className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm ring-[0.5px] ring-white/15 hover:bg-white/[0.07] ${on ? 'bg-white/10 text-zinc-50' : 'text-zinc-300'}`}>
    <MessagesSquare className="h-3.5 w-3.5" /><span>{tr('events.pm_tools.manager')}{!short && <span className="max-sm:hidden">{' '}{tr('ui.pm_chat.of_the_project')}</span>}</span>{pmAsked(of) && <Asked />}
  </button>
)

/** Under the board where a column does not fit, a phone or a small tablet: the manager's last words; a press opens the chat. */
export function PmBar({ of, onClick }: { of: Project; onClick: () => void }) {
  const last = of.pm?.findLast(m => m.by === 'pm'), said = last?.busy ? tr('ui.agent_trace.thinking_4') : last?.wait ? tr('ui.pm_chat.waiting_for_the_runtime') : last?.text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#]/g, '')
  return (
    <button onClick={onClick} className="pm-bar mx-2 mb-2 flex shrink-0 items-center gap-3 rounded-2xl bg-white/[0.06] px-3 py-2 text-left ring-[0.5px] ring-white/10 hover:bg-white/[0.1]">
      <Avatar live={last?.busy} /><span className="min-w-0 flex-1">{said && <span className="block truncate text-xs text-zinc-400">{said}</span>}<span className="block text-sm text-zinc-100">{tr('ui.pm_chat.write_to_the_manager')}</span></span>{pmAsked(of) && <Asked />}
    </button>
  )
}

/** Which account and model answer next. They are the agent `pm`'s, so its page and every manager of the organization show the same; the server says it, since it picks the account. */
function useModel(home: PmHome, orgId: string, turn: string) {
  const [now, setNow] = useState<PmModel>()
  const asked = useRef(0)   // only the last answer counts: an earlier one may come after it
  const subs = useLiveQuery(() => db.subscriptions.where('orgId').equals(orgId).filter(s => s.provider === 'anthropic' || s.provider === 'openai').toArray(), [orgId]) ?? []
  // what the server's pick depends on
  const from = useLiveQuery(async () => {
    const [org, agents, subs, pools, runtimes] = await Promise.all([db.orgs.get(orgId), db.agents.where('orgId').equals(orgId).toArray(), db.subscriptions.where('orgId').equals(orgId).toArray(), db.pools.where('orgId').equals(orgId).toArray(), db.runtimes.where('orgId').equals(orgId).toArray()])
    const pm = agents.find(a => a.name === PM_AGENT)
    return JSON.stringify([org?.assistant, pm?.model, pm?.engine, pm?.subscriptionId, subs.map(s => [s.id, s.status, s.configDir, s.models, s.limit5h, s.limitWeek, s.refusal]), pools.map(p => p.members),
      org?.runtime, pm?.environment, runtimes.map(r => [r.id, r.name, r.online, r.paused, !!r.root, r.engines.map(e => [e.engine, e.login])])])
  }, [orgId])
  const load = (to?: Parameters<typeof pmModel>[1]) => { const n = ++asked.current; return pmModel(home, to).then(r => { if (n === asked.current) setNow(r) }) }
  useEffect(() => { if (from) load().catch(() => { /* offline: what was known stays */ }) }, [home, from, turn]) // eslint-disable-line react-hooks/exhaustive-deps
  return { now, load, subs, sub: subs.find(s => s.id === now?.sub), chosen: subs.find(s => s.id === now?.insteadOf) }
}

/** What keeps an account from answering, as «Подписки» says it; the manager works down to the last percent (server/assist.ts). */
const stopOf = (s?: Subscription) => {
  if (!s) return undefined
  return said(s.refusal?.reason) ?? (signedOut(s) ? tr('events.accounts.not_signed_in') : spentWords(s))
}
const spentWords = (s: Subscription) => { const spent = spentUntil(s, Date.now(), 1); return spent ? tr('shared.pm_chat.used_up_until', { spent: clock(spent) }) : undefined }
/** An error that «Подписки» can answer: it names them. */
const aboutSubs = (error: string) => error.toLowerCase().includes(tr('ui.pm_chat.subscription_stem'))
/** The same inside a sentence: «у «Claude» просрочена оплата». */
const whyOf = (s: Subscription, stop: string) => tr('ui.pm_chat.sname_stop', { sName: s.name, spent: stop === spentWords(s), stop: stop.replace(/^./, c => c.toLowerCase()) })

/** Over the field: the manager's account does not answer, and who answers instead. */
function AccountLine({ engine: { sub, chosen } }: { engine: ReturnType<typeof useModel> }) {
  const off = chosen ?? sub, stop = stopOf(off) ?? (chosen && tr('ui.pm_chat.no_answer'))
  if (!off || !stop) return null
  const why = whyOf(off, stop)
  return <div role="status" className="mb-2 flex items-center gap-2 px-1 text-xs text-amber-300"><TriangleAlert className="h-3.5 w-3.5 shrink-0" />
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{chosen && sub ? tr('ui.pm_chat.answers', { subName: sub.name, why }) : tr('ui.pm_chat.the_manager_will_not_answer', { why })}</span>
    <button onClick={openSubs} className="shrink-0 text-zinc-200 underline underline-offset-2">{tr('ui.app.subscriptions')}</button></div>
}

const LACK: Record<NonNullable<PmPlace['lack']>, [line: (name: string, engine: string) => string, reply: string]> = {
  none: [() => tr('shared.pm.no_runtime_the_manager_is'), tr('ui.pm_chat.i_will_answer_when_you')],
  cloud: [() => tr('ui.pm_chat.the_runtime_is_being_prepared'), tr('ui.pm_chat.i_will_answer_when_the')],
  offline: [n => tr('ui.pm_chat.is_offline', { n }), tr('ui.pm_chat.i_will_answer_when_the_2')],
  paused: [n => tr('ui.pm_chat.is_paused', { n }), tr('ui.pm_chat.i_will_answer_when_you_2')],
  noengine: [n => tr('ui.pm_chat.has_no_claude_code_or', { n }), tr('ui.pm_chat.i_will_answer_when_the')],
  nologin: [(n, e) => tr('ui.pm_chat.is_not_signed_in_to', { n, e }), tr('ui.pm_chat.i_will_answer_when_the_3')],
}

/** Over the field: the runtime the manager works on, or why it does not. */
function PlaceLine({ at }: { at: PmPlace }) {
  const { lack, name = '', engine = 'claude-code' } = at
  if (!lack) return <div aria-label={tr('ui.pm_chat.managers_runtime')} className="mb-2 flex items-center gap-2 px-1 text-xs text-zinc-400"><MachineIcon r={at.id === HERE ? undefined : at} className="h-3.5 w-3.5 shrink-0" />
    <span className="min-w-0 truncate">{tr('ui.pm_chat.works_on', { name })}</span><i className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" /></div>
  const words = LACK[lack][0](name, ENGINES[engine])
  return <div role="status" aria-label={tr('ui.pm_chat.managers_runtime')} className="mb-2 flex items-center gap-2 px-1 text-xs text-amber-300"><TriangleAlert className="h-3.5 w-3.5 shrink-0" />
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{lack === 'offline' ? <Lost r={at} words={words} /> : words}</span>
    {lack !== 'cloud' && <button onClick={lack === 'none' ? connectAction.onClick : openRuntimes} className="shrink-0 text-zinc-200 underline underline-offset-2">{lack === 'none' ? connectAction.label : tr('ui.app.runtimes')}</button>}</div>
}

const EVERYWHERE = tr('ui.pm_chat.one_manager_for_all_projects')
/** After the model, when there is more than one place: where the manager works. */
function PlacePick({ engine: { now, load }, places, onFail }: { engine: ReturnType<typeof useModel>; places: ReturnType<typeof placeOptions>; onFail: (s: string) => void }) {
  const id = now?.at?.id
  return <div role="group" aria-label={tr('ui.pm_chat.managers_runtime')} className="flex min-w-0"><Select variant="plain" wide value={id} options={places} placeholder={tr('ui.pm_chat.runtime')} action={connectAction}
    onChange={v => { if (v && v !== id) { onFail(''); load({ runtime: v }).catch(e => onFail((e as Error).message)) } }} footer={<div className="w-0 min-w-full px-2 py-1 text-xs text-zinc-500">{EVERYWHERE}</div>} /></div>
}

function ModelPick({ engine: { now, load, subs, sub }, onFail }: { engine: ReturnType<typeof useModel>; onFail: (s: string) => void }) {
  if (!now?.model) return null
  const take = (to: Parameters<typeof pmModel>[1]) => { onFail(''); load(to).catch(e => onFail((e as Error).message)) }
  const stop = stopOf(sub)
  // w-0 min-w-full: the words wrap to the list's width, they do not set it
  const foot = (stale?: string) => <div className="w-0 min-w-full space-y-1 px-2 py-1 text-xs text-zinc-500">{stale && <div className="text-amber-300">{stale}</div>}<div>{EVERYWHERE}</div></div>
  const stale = sub?.modelsError && tr('ui.pm_chat.modelsat_the_list_is_from', { modelsAt: !!(sub.modelsAt), toLocaleDateString: (sub.modelsAt) ? date(sub.modelsAt, { day: 'numeric', month: 'long' }) : '', stop: stop ? whyOf(sub, stop) : sub.modelsError })
  return <div className="flex min-w-0 items-center">
    {sub && <div role="group" aria-label={tr('ui.pm_chat.managers_subscription')} className="flex min-w-0"><Select variant="plain" wide value={sub.id} mark={stop && <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
      options={subs.map(s => { const stop = stopOf(s); return { value: s.id, label: s.name, off: signedOut(s), icon: <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PROVIDERS[s.provider].color }} />,
        hint: stop ? <span className="text-amber-300">{stop}</span> : measuredOf(s) ? tr('ui.pm_chat.left', { min: Math.min(s.limit5h ?? 100, s.limitWeek ?? 100) }) : undefined } })}
      onChange={v => { if (v && v !== sub.id) take({ sub: v }) }} footer={foot()} /></div>}
    <div role="group" aria-label={tr('ui.pm_chat.managers_model')} className={`flex shrink-0 ${sub ? 'max-w-[60%]' : ''}`}><Select variant="plain" wide value={now.model} options={freshFirst(now.models).map(m => ({ value: m, label: modelLabel(m) }))}
      onChange={m => { if (m && m !== now.model) take({ model: m }) }} footer={foot(stale)} /></div>
  </div>
}

const You = ({ text, files, who }: { text: string; files?: Attached[]; who?: string }) => (
  <div className="ml-auto w-fit max-w-[80%]">
    {who && <div className="mb-0.5 text-right text-xs text-zinc-500">{who}</div>}
    <FileRow files={files} className="mb-1.5 justify-end" />
    {text && <div className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-violet-600 px-3.5 py-2 text-sm text-[#fff] [overflow-wrap:anywhere]">{text}</div>}
  </div>
)

/** One answer: its words, what was really done (each a link to the changed thing), and the question that waits for a person. */
function Reply({ m, shown, lack, onAnswer }: { m: PmMessage; shown: string; lack?: PmPlace['lack']; onAnswer?: (yes: boolean, keys?: Record<string, string>) => Promise<void> }) {
  const [now, setNow] = useState(Date.now)
  const left = m.ask?.state === 'open' ? m.ask.until - now : 0
  useEffect(() => { if (left <= 0) return; const t = setTimeout(() => setNow(Date.now()), left + 50); return () => clearTimeout(t) }, [left])
  const text = m.text || shown
  return (
    <div className="flex gap-3">{m.ask?.from ? <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-white/[0.08] text-zinc-400"><Plug className="h-3.5 w-3.5" /></span> : <Avatar live={m.busy} />}
      <div className="min-w-0 flex-1 space-y-2 pt-0.5">
        {m.ask?.from && <div className="text-xs text-zinc-400">{m.ask.from}</div>}
        {m.watch && <div className="flex items-center gap-1.5 text-xs text-zinc-500"><Eye className="h-3 w-3 shrink-0" /><span className="min-w-0 truncate">{m.watch.title}</span></div>}
        {text && <Markdown text={m.busy ? text + ' ▍' : text} />}
        {!!m.acts?.length && <ul className="space-y-1 text-sm">
          {m.acts.map((a, i) => <li key={i} className="flex gap-2"><Check className="mt-[3px] h-3.5 w-3.5 shrink-0 text-emerald-400" />
            {a.link ? <a href={a.link} className="min-w-0 text-zinc-200 underline decoration-white/20 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-current">{a.text}</a> : <span className="min-w-0 text-zinc-200 [overflow-wrap:anywhere]">{a.text}</span>}</li>)}
        </ul>}
        {/* the same line as in a task's thread: at 0 the server has not taken the message yet */}
        {m.busy && !text && (m.at ? <LiveLine text={m.acts?.length ? tr('ui.pm_chat.continues') : tr('ui.pm_chat.received_thinking')} live since={m.at} /> : <LiveLine text={tr('ui.pm_chat.sent')} />)}
        {m.wait && <div className="text-sm text-zinc-400">{lack ? LACK[lack][1] : tr('ui.pm_chat.answering_now')}</div>}
        {m.ask && m.ask.state !== 'done' && <div className="rounded-xl bg-white/[0.04] p-3 text-sm ring-[0.5px] ring-white/10">
          {m.ask.items.map((s, i) => <div key={i} className={`[overflow-wrap:anywhere] ${m.ask!.keys ? 'text-xs text-zinc-500' : left > 0 ? 'text-zinc-100' : 'text-zinc-500'}`}>{s}</div>)}
          {left > 0 ? m.ask.keys ? <Keys keys={m.ask.keys} onAnswer={onAnswer} />
            : <div className="mt-2.5 flex gap-2"><button onClick={() => onAnswer?.(true)} className={btnPrimary}>{tr('shared.runner.confirm')}</button><button onClick={() => onAnswer?.(false)} className={btnSecondary}>{tr('ui.pm_chat.cancel')}</button></div>
            : <div className="mt-1 text-xs text-zinc-500">{m.ask.state === 'cancelled' ? tr('ui.pm_chat.cancelled') : tr('shared.pm.the_question_is_out_of')}</div>}
        </div>}
        {m.error && <div className="text-sm text-rose-400">{said(m.error)}{aboutSubs(said(m.error)) && <> <button onClick={openSubs} className="text-zinc-200 underline underline-offset-2">{tr('ui.app.subscriptions')}</button></>}</div>}
      </div>
    </div>
  )
}

/** A connector's keys: they go from here straight to «Секреты», the manager never sees them. */
function Keys({ keys, onAnswer }: { keys: PmKey[]; onAnswer?: (yes: boolean, keys?: Record<string, string>) => Promise<void> }) {
  const [typed, setTyped] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false)
  const go = async (yes: boolean) => { setBusy(true); try { await onAnswer?.(yes, yes ? typed : undefined) } catch { /* said above the field */ } finally { setBusy(false) } }
  return (
    <form className="mt-2.5 space-y-2.5" onSubmit={e => { e.preventDefault(); void go(true) }}>
      {keys.map(k => <div key={k.name}>
        <div className="mb-1.5 flex items-center gap-2"><KeyRound className="h-3.5 w-3.5 shrink-0 text-zinc-400" /><span className="min-w-0 flex-1 text-zinc-200 [overflow-wrap:anywhere]">{k.title}</span>
          {k.where && <a href={k.where} target="_blank" rel="noreferrer" title={k.where} className="shrink-0 text-xs text-zinc-400 underline underline-offset-2 hover:text-zinc-200">{tr('ui.pm_chat.where_to_get_it')}</a>}</div>
        <input type="password" autoComplete="off" disabled={busy} value={typed[k.name] ?? ''} onChange={e => setTyped(t => ({ ...t, [k.name]: e.target.value }))} aria-label={k.title} placeholder={k.set ? tr('ui.pm_chat.saved') : k.name} className={`${input} font-mono text-sm`} />
      </div>)}
      <div className="flex gap-2"><button disabled={busy || keys.some(k => !k.set && !typed[k.name]?.trim())} className={btnPrimary}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{tr('ui.add_subscription.connect')}</button>
        <button type="button" disabled={busy} onClick={() => void go(false)} className={btnSecondary}>{tr('ui.pm_chat.cancel')}</button></div>
    </form>
  )
}

/** Asks the organization's manager for a connector: what is typed there already stays. */
export const draftConnector = (orgId: string, what = '') => editDraft(`pm:org:${orgId}`, d => d.text ? d : { ...d, text: tr('ui.pm_chat.connect_the_connector', { what }) })

/** The organization's manager over a sheet that must not close. */
export function PmOver({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const org = useLiveQuery(() => db.orgs.get(orgId), [orgId])
  return createPortal(
    <div className="fixed inset-0 z-50 !m-0 grid anim-fade place-items-center scrim p-4" onMouseDown={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div role="dialog" aria-label={tr('events.pm_tools.manager')} className="flex h-[min(640px,100%)] w-full max-w-md flex-col overflow-hidden rounded-2xl anim-pop bg-[var(--sheet)] shadow-2xl">
        <div className="flex items-center px-5 pb-1 pt-4"><span className="flex-1 text-sm font-semibold text-zinc-100">{tr('events.pm_tools.manager')}</span><button onClick={onClose} title={tr('ui.app.close')} className={iconBtn}><X className="h-4 w-4" /></button></div>
        <div className="min-h-0 flex-1">{org && <PmChat of={org} compact />}</div>
      </div>
    </div>, document.body)
}
