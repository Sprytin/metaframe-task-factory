import { groupLog } from './history'
import { locale, rec, said, tr } from './i18n'
import { estimateLine } from './stepTime'
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Markdown, MarkdownField } from './Markdown'
import { ArrowDown, ArrowUp, ArrowUpLeft, Check, ChevronDown, ChevronLeft, ChevronRight, CircleUserRound, Code, Download, Maximize2, Minimize2, PanelRight, PictureInPicture2, Plus, Reply, Trash2, X } from 'lucide-react'
import { useTaskRef } from './taskpage'
import { closeWin, dockTask, dragWindow, floatTask, raiseWin, updateWin, type Win } from './floating'
import { AttachButton, FileRow, useUploads } from './files'
import { db, deleteTasks, setStep, uid, type Attached, type Flow, type Project, type RunDoc, type StageNode, type Task, type TaskComment } from './db'
import { api, push, pushShown } from './sync'
import { readAnswers, unseen, useMe } from './me'
import { arrived, descSpot, draftOf, draftText, dropDraft, editDraft, say, useDraft, useDraftPart, useOuts } from './keep'
import { mergeThread } from './thread'
import { LEVEL_NAMES, levelOf, levelsOf, type Level } from './models'
import { PinGlyph, pinNote } from './canvas'
import { accepts, asksStep, loose, onward, workStep } from './steps'
import { ancestors, checksOf, childrenOf, codeNames, createTask, leafProgress, orderedSteps } from './tasks'
import { Select } from './Select'
import { Face, AS_CYCLE, addressees, nameOf, useMyId, usePeople, whoOptions } from './who'
import { Editable } from './Editable'
import { MentionBox } from './MentionBox'
import { MicButton } from './voice'
import { handTo, isJudge, isPerson, leadOf, ledBy, mentions, pickOf, workerOf, type Person } from './people'
import { KIND, PRIORITY, PriorityIcon, ProgressRing, StateGlyph, TypeIcon, StepClock, fmtPrice, fmtTokens, kindOf, taskId, threadOf, workStats, assigneeOf, waitsFor, liveActivity, queueWait, WaitLine, WaitLimits, failure, FailLine } from './taskui'
import { TokenCount } from './tokens'
import { Question } from './Question'
import { aroundOf, plain, questionOf } from './question-text'
import { useHelper } from './Helper'
import { ConfirmDialog, PHONE_FULL, SHEET, Segmented, SwitchTrack, Toggle, btnPrimary, iconBtn, input, sectionTitle, useLayer, useUpTo } from './ui'
import { LaterButton, LaterLine } from './Later'
import { RunButton } from './RunButton'
import { HERE, HERE_NAME, Lost, MachineIcon, RunHere, connectAction, placeOf, placeOptions, useHere, useMachines, useRunMachine } from './runtime'
import { awayWait, waitWords } from './Waiting'
import { Route, Spent, Totals } from './TaskSide'
import { LiveLine, ReceiptLine } from './Receipt'
import { doingNow, receiptsOf, type Receipt } from './receipt-state'
import { agentEmoji, agentGlyph } from './icons'
import { sessionsOf, type Session } from './sessions'
import { AgentTrace, CACHE_HINT, NewSession, sessionTitle, Outcome, accountName, buildRuns, runTotals, turnsWord } from './AgentTrace'
import { Send } from './Send'
import { Whom } from './Whom'

// one formatter each: toLocale…String(locale, options) builds a new one per call, and a long thread redrew hundreds of them on every key
const clockFmt = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const shortDay = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }), longDay = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long' })
const when = (t: number) => {
  const d = new Date(t), today = new Date()
  const time = clockFmt.format(d)
  return d.toDateString() === today.toDateString() ? time : `${shortDay.format(d)}, ${time}`
}

/** A believable history for mock tasks that have none recorded. */
function mockLog(task: Task, steps: StageNode[]): NonNullable<Task['log']> {
  const idx = task.stepId === 'done' ? steps.length : Math.max(0, steps.findIndex(s => s.id === task.stepId))
  const span = Math.max(1, task.updatedAt - task.createdAt)
  const out: NonNullable<Task['log']> = [{ at: task.createdAt, text: rec('events.task_panel.created_in', { dataTitle: steps[0]?.data.title ?? tr('ui.builder.input') }) }]
  steps.slice(1, idx + 1).forEach((s, i) => {
    const at = task.createdAt + (span * (i + 1)) / (idx + 1)
    out.push({ at, text: rec('events.task_panel.moved_to_the_step', { dataTitle: s.data.title }) })
    if (s.data.agent) out.push({ at: at + 60_000, text: rec('events.task_panel.took_the_task', { skill: !!(s.data.skill), skill2: (s.data.skill) ? s.data.skill : '' }), by: s.data.agent })
  })
  if (task.stepId === 'done') out.push({ at: task.updatedAt, text: rec('events.task_panel.task_finished') })
  return out
}

/** What a person's or an agent's words came through: the name of the token, or the agent's own task. */
const Via = ({ via }: { via?: string }) => via ? <span className="text-zinc-500">· {said(via)}</span> : null

function HistBody({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 160
  return <div className="mt-1 rounded-md bg-white/[0.035] px-2.5 py-1.5 text-sm leading-[18px] text-zinc-300">
    <p className={`whitespace-pre-wrap ${long && !open ? 'line-clamp-2' : ''}`}>{text}</p>
    {long && <button onClick={() => setOpen(!open)} className="mt-0.5 text-xs text-violet-300 hover:text-violet-200">{open ? tr('ui.app.collapse') : tr('ui.task_panel.show_in_full')}</button>}
  </div>
}

/**
 * The task's history as one block per step, each headed by the step and who moved it there
 *.
 */
function History({ log, people }: { log: NonNullable<Task['log']>; people: Person[] }) {
  return <ol className="space-y-4">
    {groupLog(log).map((g, k) => (
      <li key={k}>
        {g.step && <div className="mb-2 flex items-center gap-2 text-xs">
          <span className={`rounded-md px-1.5 py-0.5 font-semibold ${g.step === rec('events.flow.done') ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/[0.07] text-zinc-100'}`}>{g.step === rec('events.flow.done') ? tr('shared.flow_edit.done') : g.step}</span>
          {g.by && <span className="flex min-w-0 items-center gap-1.5 text-zinc-400"><Face who={g.by} people={people} size={16} /><span className="truncate">{nameOf(people, g.by)} <Via via={g.via} /></span></span>}
          <span className="h-px flex-1 bg-white/[0.07]" />
          <span className="tabular-nums text-zinc-500">{when(g.at)}</span>
        </div>}
        {g.rows.length > 0 && <ol className="ml-2.5 space-y-2 border-l-[1.5px] border-white/[0.08] pl-3.5">
          {g.rows.map((r, n) => (
            <li key={n} className="flex gap-2.5">
              <Face who={r.by} people={people} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 text-sm leading-5">
                  <span className="min-w-0 flex-1">
                    {r.by && <span className="font-medium text-zinc-100">{nameOf(people, r.by)} </span>}{r.via && <><Via via={r.via} /> </>}
                    <span className={r.by ? 'text-zinc-300' : 'text-zinc-400'}>{r.head}{r.whom && `: ${nameOf(people, r.whom)}`}</span>
                    {r.times > 1 && <span className="ml-1.5 rounded bg-white/[0.07] px-1 text-[11px] text-zinc-400">×{r.times}</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-zinc-500">{when(r.at)}</span>
                </div>
                {r.body && <HistBody text={r.body} />}
              </div>
            </li>
          ))}
        </ol>}
      </li>
    ))}
  </ol>
}

const NOW_TONE = { run: 'bg-violet-500/[0.1] ring-violet-500/40', ask: 'bg-amber-400/[0.07] ring-amber-400/35', fail: 'bg-rose-500/[0.07] ring-rose-500/35', queue: 'bg-white/[0.04] ring-white/10' }
/** What goes on with the task now, or what it needs from a person: one block right under the title, seen without scrolling. */
function NowCard({ tone, who, people, title, note, sign, children }: { tone: keyof typeof NOW_TONE; who?: string; people: Person[]; title: string; note?: React.ReactNode; sign?: React.ReactNode; children?: React.ReactNode }) {
  return <section data-testid="now" data-now={tone} className={`flex gap-3 rounded-xl p-3 ring-[0.5px] ${NOW_TONE[tone]}`}>
    <Face who={who} people={people} size={24} />
    <div className="min-w-0 flex-1">
      <div className="flex min-h-6 items-center gap-2"><span className="min-w-0 truncate text-sm font-semibold text-zinc-50">{title}</span><span className="min-w-0 flex-1 truncate text-xs tabular-nums text-zinc-400">{note}</span>{sign}</div>
      {children}
    </div>
  </section>
}

/** The agent at work: the time and money since it took the step (which one, the route says), its last words and what it does this moment. */
function Working({ r, task, people, doing, onOpen }: { r: Session; task: Task; people: Person[]; doing: string; onOpen: () => void }) {
  const i = r.entries.length - 1, own = r.turns.filter(t => t.entry === i)
  const said = own.flatMap(t => t.output).findLast(b => b.kind === 'text')?.body.replace(estimateLine, '').trim()
  const { runtime, lost } = useRunMachine(task), title = runtime ? `${r.agent} · ${runtime.name}` : r.agent
  // a machine that went away: what its agent did last is not what it does now, and the task can go on here
  if (lost) return <NowCard tone="ask" who={r.agent} people={people} title={title} sign={<RunHere tasks={[task.id]} className={btnPrimary} />}><div className="text-xs"><Lost r={runtime!} /></div></NowCard>
  return <NowCard tone="run" who={r.agent} people={people} title={title} sign={<StateGlyph task={{ ...task, state: 'running' }} />}
    note={fmtPrice(own.reduce((m, t) => m + t.usd, 0), own.some(t => t.priceUnknown))}>
    <StepClock task={task} since={r.entries[i]?.at} />
    <button onClick={onOpen} title={tr('ui.receipt.open_the_work_log')} className="block w-full text-left text-sm text-zinc-300 hover:text-zinc-100">
      {said && <span className="line-clamp-2 break-words">{plain(said)}</span>}
      <span className="text-xs text-zinc-400">{tr('ui.runtimes.now')}{' '}{doing}</span>
    </button>
  </NowCard>
}

/** Why the words are back in the field, or the description is not the one that was typed. */
const NotSent = ({ text, children }: { text: string; children?: React.ReactNode }) => <div role="alert" className="mt-1.5 flex items-center gap-2 px-1 text-xs text-rose-400"><span className="min-w-0 flex-1">{text}</span>{children}</div>

const dayOf = (t: number) => longDay.format(t)
const hm = (t: number) => clockFmt.format(t)
/** The first words of a message, for a quote of it. */
const gist = (m: TaskComment) => plain(m.text) || m.files?.[0]?.name || ''

/**
 * One message of the thread, drawn as messengers do (Telegram, iMessage, WhatsApp): mine on the right in the accent, other people's on the left, each run of bubbles
 * with its face at the foot; an agent's answer is plain text on the pane under its face, name and time. An answer quotes what it answers. `above` and `below` are its neighbours
 * on the screen: the freshest is on top.
 */
/** The message field reads its own text from the draft, so typing redraws the field alone. */
function DraftBox({ spot, ...rest }: { spot: string } & Omit<React.ComponentProps<typeof MentionBox>, 'value' | 'onChange'>) {
  return <MentionBox {...rest} value={useDraft(spot).text} onChange={t => editDraft(spot, d => ({ ...d, text: t }))} />
}

function ChatRow({ m, above, below, quoted, people, me, sending, live, replies, open, noDay, onReply, onQuote, onRemove }: {
  m: TaskComment; above?: TaskComment; below?: TaskComment; quoted?: TaskComment; people: Person[]; me?: string; sending: boolean; live?: React.ReactNode
  replies?: TaskComment[]; open?: boolean; noDay?: boolean   // its thread's answers, and whether the thread stands open beside the feed
  onReply?: () => void; onQuote: (id: string) => void; onRemove: (file: string) => void
}) {
  const mine = m.by === me, day = above ? dayOf(above.at) !== dayOf(m.at) : !noDay
  const start = !above || day || above.by !== m.by, end = !!live || !below || below.by !== m.by || dayOf(below.at) !== dayOf(m.at)
  const to = m.to && m.to !== quoted?.by ? m.to : undefined
  // an agent's answer shows its first paragraph, its gist, and the rest on a press
  // the rest is what the markdown draws past its first block: a list right under the gist is one too
  const [full, setFull] = useState(false), [more, setMore] = useState(false), body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => setMore((body.current?.querySelector('.md-msg')?.childElementCount ?? 0) > 1), [m.text])
  const dayChip = day && <li className="flex justify-center pb-2 pt-3 first:pt-0"><span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-zinc-400">{dayOf(m.at)}</span></li>
  const quote = quoted && <button onClick={() => onQuote(quoted.id)} className={`mb-1.5 block w-full min-w-0 rounded-lg px-2.5 py-1 text-left text-xs ${mine ? 'bg-black/20 hover:bg-black/30' : 'bg-white/[0.07] hover:bg-white/[0.1]'}`}>
    <span className={`block font-semibold ${mine ? 'text-violet-100' : 'text-violet-300'}`}>{quoted.by === me ? tr('shared.task_panel.you') : nameOf(people, quoted.by)}</span>
    <span className={`block truncate ${mine ? 'text-violet-100/80' : 'text-zinc-400'}`}>{gist(quoted)}</span>
  </button>
  // under its message, past the column of faces
  const liveRow = live && <li className={`flex gap-2 ${mine ? 'justify-end' : ''}`}>{!mine && <span className="w-[28px] shrink-0" />}<ol className="mt-1 space-y-1">{live}</ol>{mine && <span className="w-[28px] shrink-0" />}</li>
  // an agent answers in plain text on the pane, as the first-run chat does; people talk in bubbles
  // each answer has its own face, name and time: with no bubble, two answers in a row would read as one
  // and a thread line joins its face to the next one down, so a run of answers reads as separate steps
  // the line runs only between answers of agents on one day; next to a person's bubble 20 stand apart
  const agent = (x?: TaskComment) => !!x && x.by !== me && !isPerson(x.by)
  const thread = !live && !replies?.length && agent(below) && dayOf(below!.at) === dayOf(m.at)
  // the way into the thread stands in one place, under the message, with answers or without
  const chip = !!replies?.length, entry = onReply && <ThreadChip replies={replies ?? []} people={people} open={!!open} onOpen={onReply} />
  // the message whose thread is open is lit in the feed, as Slack does
  const lit = open ? "before:pointer-events-none before:absolute before:-inset-x-2 before:-top-1.5 before:-bottom-1.5 before:rounded-xl before:bg-violet-500/[0.08] before:ring-[0.5px] before:ring-violet-400/25" : ''
  if (!mine && !isPerson(m.by)) return <>
    {dayChip}
    <li data-msg={m.id} data-side="theirs" className={`relative flex scroll-mb-16 items-start gap-2 ${chip ? 'pb-5' : entry ? 'pb-2.5' : thread ? 'pb-7' : below ? 'pb-2' : ''} ${!day && !agent(above) ? 'mt-5' : ''} ${lit} ${lit && entry ? chip ? 'before:!bottom-2' : 'before:!bottom-0.5' : ''}`}>
      {thread && <span aria-hidden data-thread className="absolute bottom-0 left-[13.5px] top-9 w-px bg-white/[0.1]" />}
      <Face who={m.by} people={people} size={28} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere] [&_.md-msg>:first-child]:font-semibold [&_.md-msg>:first-child]:text-zinc-50">
        <div className="mb-0.5 flex min-w-0 items-baseline gap-1.5 text-[11px] tabular-nums text-zinc-500">
          <span className="truncate text-xs font-semibold text-violet-300">{nameOf(people, m.by)}</span>
          {m.via && <span>{said(m.via)} ·</span>}
          {to && <span>→ <span className={to === me ? 'text-amber-300' : ''}>{nameOf(people, to)}</span> ·</span>}
          <span>{hm(m.at)}</span>
        </div>
        <div ref={body}>
          {quote}
          {m.text && <Markdown text={m.text} className={`md-msg ${more && !full ? '[&>:not(:first-child)]:hidden' : ''}`} />}
          {more && <button onClick={() => setFull(v => !v)} className="mt-1 text-xs font-medium text-violet-400 hover:text-violet-300">{full ? tr('ui.app.collapse') : tr('ui.task_panel.details')}</button>}
          <FileRow files={m.files} ask className={m.text ? 'mt-2' : ''} />
        </div>
        {entry}
      </div>
    </li>
    {liveRow}
  </>
  // a run of bubbles: its face and its sharp corner at the foot, the rest round all over
  const shape = mine ? `${end ? 'rounded-br-md' : ''} bg-violet-600 text-[#fff]` : `${end ? 'rounded-bl-md' : ''} bg-white/[0.09]`
  return <>
    {dayChip}
    <li data-msg={m.id} data-side={mine ? 'mine' : 'theirs'} className={`relative flex scroll-mb-16 items-end gap-2 ${mine ? 'flex-row-reverse' : ''} ${start && !day ? 'mt-3' : start ? '' : 'mt-1.5'} ${lit} ${lit && entry ? chip ? 'before:-bottom-10' : 'before:-bottom-7' : ''}`}>
      {end ? <Face who={m.by} people={people} size={28} /> : <span className="w-[28px] shrink-0" />}
      <div className={`min-w-0 max-w-[min(78%,520px)] rounded-2xl px-3 py-1.5 [overflow-wrap:anywhere] max-sm:max-w-[82%] ${shape}`}>
        {start && !mine && <div className="mb-0.5 truncate text-xs font-semibold text-violet-300">{nameOf(people, m.by)}</div>}
        {quote}
        {m.text && <Markdown text={m.text} className={`md-msg ${mine ? 'md-mine' : ''}`} />}
        <FileRow files={m.files} ask onRemove={mine && !sending ? onRemove : undefined} className={m.text ? 'mt-2' : ''} />
        <div className={`mt-0.5 flex justify-end gap-1 text-[11px] tabular-nums ${mine ? 'text-violet-100/70' : 'text-zinc-500'}`}>
          {m.via && <span>{said(m.via)} ·</span>}
          {to && <span>→ <span className={to === me ? 'text-amber-300' : ''}>{nameOf(people, to)}</span> ·</span>}
          <span>{hm(m.at)}</span>
        </div>
      </div>
    </li>
    {entry && <li className={`relative flex ${mine ? 'justify-end' : ''} ${chip ? mine ? 'pr-10' : 'pl-10' : mine ? 'pr-12' : 'pl-12'}`}>{entry}</li>}
    {liveRow}
  </>
}

const answersWord = (n: number) => tr('ui.task_panel.n_reply_replies', { n, n2: !!(n % 10 === 1 && n % 100 !== 11), includes: !!(!(n % 10 === 1 && n % 100 !== 11)) && !!([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) })
const newWord = (n: number) => tr('ui.task_panel.new', { n, n2: !!(n % 10 === 1 && n % 100 !== 11) })

/** Under a message with a thread: who answered, how many, how many of them this person has not seen; it opens the thread. With no answers yet, a quiet «Ответить в треде» in the same place. */
function ThreadChip({ replies, people, open, onOpen }: { replies: TaskComment[]; people: Person[]; open: boolean; onOpen: () => void }) {
  const account = useMe(), fresh = open ? 0 : unseen(account, replies).length
  const all = [...new Set(replies.map(r => r.by).reverse())], faces = all.slice(0, 3).reverse()
  // a finger gets the gap under it too
  if (!replies.length) return <button onClick={onOpen} aria-expanded={open} className="relative flex h-7 w-max items-center gap-1.5 text-xs font-medium text-zinc-400 after:absolute after:-inset-x-2 after:-bottom-2.5 after:top-0 hover:text-zinc-100"><Reply className="h-3.5 w-3.5" />{tr('ui.task_panel.reply_in_the_thread')}</button>
  return <button onClick={onOpen} aria-expanded={open} title={open ? tr('ui.task_panel.thread_is_open') : tr('ui.task_panel.open_the_thread')} data-new={fresh || undefined}
    className={`thread-chip relative mt-1.5 flex h-8 w-max items-center gap-2 rounded-full pl-1 pr-2 text-xs font-semibold ${open ? 'is-open' : ''}`}>
    <span className="isolate flex shrink-0 -space-x-2">
      {faces.map((f, i) => <span key={f} className="thread-face" style={{ zIndex: 3 - i }}><Face who={f} people={people} size={24} /></span>)}
      {all.length > 3 && <span className="thread-face grid h-6 w-6 place-items-center pl-2 text-[10px] text-zinc-300">+{all.length - 3}</span>}
    </span>
    <span className="shrink-0 text-violet-300">{answersWord(replies.length)}</span>
    {fresh > 0 && <span className="flex shrink-0 items-center gap-1.5 text-rose-300"><span className="h-1.5 w-1.5 rounded-full bg-[#ff453a]" />{newWord(fresh)}</span>}
    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
  </button>
}

/**
 * A thread, as in Slack: the message on
 * top, its answers oldest first, the field at the foot. A column of the task on a wide pane, the whole pane on a narrow one.
 */
function ThreadSide({ task, root, replies, people, me, who, orgId, spot, wide, whom, liveOf, onSend, onClose, onRemove }: {
  task: string; root: TaskComment; replies: TaskComment[]; people: Person[]; me: string; who: ReturnType<typeof addressees>; orgId?: string; spot: string
  wide: boolean; whom: React.ReactNode; liveOf: (m: TaskComment) => React.ReactNode[]
  onSend: (text: string, files: Attached[], from: string) => void; onClose: () => void; onRemove: (id: string, file: string) => void
}) {
  const draft = useDraft(spot), { text = '', files = [] } = draft
  const up = useUploads(orgId, f => editDraft(spot, d => ({ ...d, files: [...d.files ?? [], f] })), { have: files.length })
  const write = useRef<HTMLTextAreaElement>(null), body = useRef<HTMLDivElement>(null)
  useEffect(() => { write.current?.focus({ preventScroll: true }) }, [root.id])
  // the freshest answer is in view when the thread opens and when one comes
  const toEnd = () => { const el = body.current; if (el) el.scrollTop = el.scrollHeight }
  useLayoutEffect(toEnd, [root.id])
  // its answers are read while it stands open in a tab that is looked at
  const fresh = unseen(useMe(), replies).map(r => r.id).join(' ')
  useEffect(() => {
    const read = () => { if (!document.hidden && fresh) readAnswers(task, fresh.split(' ')) }
    read(); document.addEventListener('visibilitychange', read); return () => document.removeEventListener('visibilitychange', read)
  }, [task, fresh])
  // Esc closes the thread before the task; in its field the field says it
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement).closest?.('input, textarea, [contenteditable]') || document.querySelector('[role="dialog"]')) return
      e.stopPropagation(); onClose()
    }
    addEventListener('keydown', esc, true); return () => removeEventListener('keydown', esc, true)
  }, [onClose])
  const send = () => { const t = text.trim(); if (!t && !files.length || up.busy) return; onSend(t, files, spot); up.clear() }
  const row = (m: TaskComment, above: TaskComment | undefined, below: TaskComment | undefined) => {
    const live = liveOf(m)
    return <ChatRow key={m.id} m={m} above={above} below={below} noDay={!above} people={people} me={me} sending={false} live={live.length ? live : undefined} onQuote={() => {}} onRemove={f => onRemove(m.id, f)} />
  }
  return <section data-thread-side aria-label={tr('ui.task_panel.thread')} {...up.bind}
    className={wide ? 'anim-fade flex w-[380px] shrink-0 flex-col border-l-[0.5px] border-white/10 bg-white/[0.015] px-5' : 'absolute inset-0 z-20 flex flex-col px-4 pt-[inherit]'}>
    <div className="flex h-11 shrink-0 items-center gap-2">
      {!wide && <button onClick={onClose} className="-ml-1 flex h-7 shrink-0 items-center gap-0.5 rounded-lg pl-1 pr-2 text-sm text-violet-300 hover:bg-white/[0.06]"><ChevronLeft className="h-4 w-4" />{tr('shared.task_panel.discussion')}</button>}
      <span className={`text-sm font-semibold text-zinc-50 ${wide ? '' : 'mx-auto'}`}>{tr('ui.task_panel.thread')}</span>
      {wide && replies.length > 0 && <span className="text-xs tabular-nums text-zinc-500">{answersWord(replies.length)}</span>}
      <button onClick={onClose} title={tr('ui.task_panel.close_the_thread_esc')} aria-label={tr('ui.task_panel.close_the_thread')} className={`${iconBtn} ${wide ? 'ml-auto' : ''}`}><X className="h-4 w-4" /></button>
    </div>
    <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 pt-2 [overflow-anchor:none]">
      <ol data-still>
        {row(root, undefined, undefined)}
        {replies.length > 0 && <li className="mb-1 mt-4 flex items-center gap-2 text-[11px] font-medium text-zinc-500">{answersWord(replies.length)}<span className="h-px flex-1 bg-white/[0.08]" /></li>}
        {replies.map((m, i) => row(m, i ? replies[i - 1] : undefined, replies[i + 1]))}
      </ol>
      <KeepPlace of={root.id} mark={`${replies.length}`} box={body} settle={toEnd} />
    </div>
    <div className="shrink-0 pb-4">
      <div data-over={up.over || undefined} className="rounded-2xl bg-white/[0.06] pb-2 pl-3.5 pr-2 pt-3 ring-[0.5px] ring-white/10 focus-within:ring-2 focus-within:ring-violet-500/70">
        {up.input}<FileRow files={files} uploads={up.uploads} onRemove={id => editDraft(spot, d => ({ ...d, files: d.files?.filter(f => f.id !== id) }))} className="max-h-40 overflow-y-auto pb-2.5 pr-2" />
        <MentionBox ref={write} value={text} onChange={t => editDraft(spot, d => ({ ...d, text: t }))} onSend={send} onEscape={onClose} who={who} people={people}
          placeholder={tr('ui.task_panel.reply_in_the_thread_name')} className="block max-h-32 min-h-[40px] w-full resize-none bg-transparent pr-1.5 text-sm text-zinc-100 outline-none [field-sizing:content] placeholder:text-zinc-500" />
        <div className="mt-1 flex items-center justify-end gap-2 max-md:flex-wrap">
          <div className="flex min-w-0 flex-1 max-md:basis-full">{whom}</div>
          <AttachButton onClick={up.pick} className="h-7 w-7" />
          <Send onClick={send} disabled={!text.trim() && !files.length || up.busy} title={tr('ui.new_cycle.send')} />
        </div>
      </div>
      {draft.error && <NotSent text={tr('ui.task_panel.not_sent', { error: draft.error })} />}
    </div>
  </section>
}

/** One property: its name and its value, the values in one column. */
const Prop = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div role="group" aria-label={label} className="grid min-h-8 grid-cols-[88px_minmax(0,1fr)] items-center">
    <span className="text-xs text-zinc-400">{label}</span>
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-zinc-200">{children}</div>
  </div>
)

const more = <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
/** The head of a part of the task: its name and how many are done. */
const Head = ({ label, count }: { label: string; count?: string }) => <div className="mb-2 flex items-center gap-2"><span className={sectionTitle}>{label}</span>{count && <span className="text-xs tabular-nums text-zinc-500">{count}</span>}</div>


type Held = { el: Element; top: number }
/** What a block is: a status card by its tone, so that its next state slides on instead of fading in; the rest by its words. */
const kindOfBlock = (el: HTMLElement) => el.dataset.now ?? el.textContent
/** The blocks that move as one: children of a `data-still` box, unless they are such a box themselves. */
const blocksOf = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('[data-still] > :not([data-still])')]
/** Slides on their way: a block opens from height `h0` to `h1`, from opacity `o0` to full. */
const slides = new WeakMap<Element, { a: Animation; h0: number; h1: number; o0: number }>()
/** Where each block is seen now, in the middle of a slide too. */
const placesOf = (box: HTMLElement) => new Map(blocksOf(box).map(el => {
  const { top, left, right, height } = el.getBoundingClientRect(), s = slides.get(el), p = s?.a.playState === 'running' ? s.a.effect?.getComputedTiming().progress ?? 1 : 1
  const h = s && p < 1 ? s.h0 + (s.h1 - s.h0) * p : height
  return [el, { top, left, right, h, bottom: top + h, o: s ? s.o0 + (1 - s.o0) * p : 1, kind: kindOfBlock(el) }]
}))
/**
 * Every block slides from where it was seen to its new place, and a new or grown one opens downwards in the same time.
 * All of them keep one pace, so no block lies over another on the way.
 */
function slide(box: HTMLElement, was: ReturnType<typeof placesOf>) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const view = box.getBoundingClientRect()
  for (const el of blocksOf(box)) slides.get(el)?.a.cancel()   // one still on its way: `was` has where it is seen now
  const gone = new Map([...was].filter(([el]) => !el.isConnected).map(([, w]) => [w.kind, w]))
  const blocks = [...placesOf(box)].map(([el, to]) => ({ el, to, from: was.get(el) ?? gone.get(to.kind) }))
  blocks.forEach(({ el, to, from }, i) => {
    // a new block opens from under the one above it, or from over the one below; the side column is no neighbour
    const near = (b: typeof blocks[number]) => b.from && b.to.left < to.right && b.to.right > to.left
    const start = from?.top ?? blocks.slice(0, i).findLast(near)?.from?.bottom ?? blocks.slice(i + 1).find(near)?.from?.top ?? to.top
    const by = start - to.top, h0 = Math.min(from?.h ?? 0, to.h), o0 = from?.o ?? 0
    if (Math.abs(by) < 1 && to.h - h0 < 1 && o0 === 1 || Math.max(to.bottom, start + h0) < view.top - view.height || Math.min(to.top, start) > view.bottom + view.height) return   // a screen past each edge slides too: he may be scrolling
    const clip = (px: number) => to.h - h0 < 1 ? {} : { clipPath: `inset(-20px -20px ${px}px -20px)` }
    const fade = (o: number) => o0 === 1 ? {} : { opacity: o }
    const a = el.animate([{ transform: `translateY(${by}px)`, ...fade(o0), ...clip(to.h - h0) }, { transform: 'none', ...fade(1), ...clip(0) }], { duration: 240, easing: 'cubic-bezier(.32,.72,0,1)' })
    slides.set(el, { a, h0, h1: to.h, o0 })
  })
}
/**
 * Measures before the new messages are drawn and puts the scroll back after: hooks have nothing that runs before the DOM changes.
 * The browser's own scroll anchoring is off there: Safari may have none, and a branch that moves up loses it.
 */
class KeepPlace extends Component<{ of: string; mark: string; box: React.RefObject<HTMLElement | null>; hold?: () => Held | null; settle: (h: Held | null) => void }> {
  getSnapshotBeforeUpdate(was: { of: string; mark: string }) {
    const { of, mark, box, hold } = this.props
    return was.mark === mark ? null : { held: hold?.() ?? null, places: was.of === of && box.current ? placesOf(box.current) : undefined }
  }
  componentDidUpdate(_was: unknown, _: unknown, snap: { held: Held | null; places?: ReturnType<typeof placesOf> } | null) {
    if (!snap) return
    this.props.settle(snap.held)
    if (snap.places && this.props.box.current) slide(this.props.box.current, snap.places)
  }
  render() { return null }
}

/** Task peek: a non-modal pane beside the board, as in Linear; Esc closes it. */
/** A link that opens this task on its own page. */
const taskLink = (ref: string) => `${location.origin}${location.pathname}#/task/${ref}`

export function TaskPanel({ task, all, flow, project, onClose, onOpen, page, onPage, back, win }: {
  task: Task; all: Task[]; flow: Flow; project?: Project; onClose: () => void; onOpen: (id: string) => void
  back?: string   // the view the page returns to, as its button says
  page?: boolean; onPage?: (v: boolean) => void   // page: the task's own full page
  win?: Win                                       // a detached window anywhere on screen
}) {
  const box = useRef<HTMLElement>(null)
  // the header is the handle: pull the right-edge sheet off to detach it, or move a detached window; on a phone it stays put
  const fixed = useUpTo(640) || !!page
  // a window torn off the sheet never fades in: not when it appears under the pointer, and not on release either, when
  // its grab clears (that restarted the fade, the flash on letting go)
  const tornOff = useRef(!!win?.grab)
  const grabHeader = (e: React.PointerEvent) => {
    if (e.button !== 0 || fixed || (e.target as HTMLElement).closest('button, a, input, textarea')) return
    const el = box.current; if (!el) return
    if (win) { raiseWin(task.id); dragWindow(el, e.clientX, e.clientY, { x: win.x, y: win.y }, (x, y) => updateWin(task.id, { x, y }), () => dockTask(task.id)); return }
    const sx = e.clientX, sy = e.clientY
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return
      off()
      const r = el.getBoundingClientRect(), w = 420, h = Math.min(Math.round(r.height), 680, innerHeight - 32)
      const dx = Math.min(Math.max(sx - r.left, 40), w - 40), dy = sy - r.top
      floatTask({ taskId: task.id, x: ev.clientX - dx, y: ev.clientY - dy, w, h, grab: { dx, dy } }, { task, flow, all, project })
      onClose()
    }
    const off = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', off) }
    addEventListener('pointermove', move); addEventListener('pointerup', off)
  }
  // a window pulled off the sheet keeps following the pointer until the button is released
  useEffect(() => {
    const el = box.current
    if (!win?.grab || !el) return
    dragWindow(el, win.x + win.grab.dx, win.y + win.grab.dy, { x: win.x, y: win.y }, (x, y) => updateWin(task.id, { x, y, grab: undefined }), () => dockTask(task.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // remember a window's size after he resizes it by its corner
  useEffect(() => {
    const el = box.current
    if (!win || !el) return
    let t = 0
    const ro = new ResizeObserver(() => { clearTimeout(t); t = window.setTimeout(() => { const w = el.offsetWidth, h = el.offsetHeight; if (w !== win.w || h !== win.h) updateWin(task.id, { w, h }) }, 300) })
    ro.observe(el); return () => { ro.disconnect(); clearTimeout(t) }
  }, [win, task.id])
  const [copied, setCopied] = useState(false), ref = useTaskRef()
  const copy = () => { navigator.clipboard?.writeText(taskLink(ref(task))).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1400) }
  const steps = orderedSteps(flow)
  const chain = ancestors(all, task)
  const parent = chain[chain.length - 1]
  const k = kindOf(task, all)
  // a parent costs what its whole subtree cost
  const subtree = (id: string): Task[] => all.filter(t => t.parentId === id).flatMap(t => [t, ...subtree(t.id)])
  const stats = [task, ...subtree(task.id)].map(workStats).reduce((a, b) => ({ priceUnknown: a.priceUnknown || b.priceUnknown, usd: a.usd + b.usd, minutes: a.minutes + b.minutes, limitPct: a.limitPct + b.limitPct, weekPct: a.weekPct + b.weekPct, tokens: a.tokens + b.tokens }))
  const kids = childrenOf(all, task.id).sort((a, b) => a.key - b.key)
  const prog = leafProgress(all, task.id)
  const isEpic = task.kind === 'epic'
  const [newKid, setNewKid] = useState<string | null>(null)
  const addKid = async () => {
    if (!newKid?.trim()) { setNewKid(null); return }
    await createTask(flow, newKid.trim(), '', 'normal', task.id); setNewKid('')
  }
  const step = steps.find(s => s.id === task.stepId)
  // the page reads the draft's parts, its field the text: a key redraws the field, not the whole thread
  const spot = `task:${task.id}`, files = useDraftPart(spot, d => d.files) ?? [], replyTo = useDraftPart(spot, d => d.replyTo), notSent = useDraftPart(spot, d => d.error)
  const empty = useDraftPart(spot, d => !d.text), blank = useDraftPart(spot, d => !d.text.trim())
  const setComment = (text: string) => editDraft(spot, d => ({ ...d, text }))
  const setFiles = (change: (l: Attached[]) => Attached[]) => editDraft(spot, d => ({ ...d, files: change(d.files ?? []) }))
  // saved at every pause in the typing (the field's `calm`): a save redraws the whole page. What was typed stands in the field until the server has it
  const desc = useDraft(descSpot(task.id)), typed = desc.sent?.text, unsaved = typed && typed !== task.description ? typed : undefined
  const describe = (v: string) => {
    editDraft(descSpot(task.id), () => ({ text: '', sent: { text: v } }))
    pushShown({ table: 'tasks', op: 'patch', id: task.id, changes: { description: v, updatedAt: Date.now() } })   // at once: a reload may come before the cache has it
  }
  const write = useRef<HTMLTextAreaElement>(null)
  const [doomed, setDoomed] = useState(false)
  const [editDesc, setEditDesc] = useState(false)
  const wasDesc = useRef(task.description)   // what Esc brings back
  const openDesc = () => { wasDesc.current = task.description; setEditDesc(true) }
  const [fullDesc, setFullDesc] = useState(!!page)
  useEffect(() => { if (page) setFullDesc(true) }, [page])
  // folded by its real height: the same text is short in a wide column and long on a phone
  const text = useRef<HTMLDivElement>(null), [longDesc, setLongDesc] = useState(false)
  // the description is for agents: a short summary for a person stands over it, the description one press away
  const [whole, setWhole] = useState(false), brief = !!task.summary && !whole
  useEffect(() => setWhole(false), [task.id])
  const orgId = useLiveQuery(() => db.projects.get(flow.projectId).then(p => p?.orgId), [flow.projectId])
  const agents = useLiveQuery(() => orgId ? db.agents.where('orgId').equals(orgId).toArray() : [], [orgId]) ?? []
  // told to the server alone: a whole task saved from here never carries its code, it may be older than the server's
  const setCode = (repo: string) => api('/api/ops', { client: 'code', ops: [{ table: 'tasks', op: 'patch', id: task.id, changes: { repo } }] }).catch(() => {})
  // the code of the organization's tasks: what this one may be about instead
  const codes = useLiveQuery(async () => codeNames(orgId ? await db.tasks.where('projectId').anyOf(await db.projects.where('orgId').equals(orgId).primaryKeys()).toArray() : []), [orgId]) ?? new Map<string, string>()
  const [pane, setPane] = useState<'thread' | 'work' | 'history'>('thread')
  // the agents' own log lives in the task: who ran on it and what went in and out each turn
  // the server's runs of the task; a generated sample that never ran keeps its made-up audit
  const realRuns = useLiveQuery(() => db.runs.where('taskId').equals(task.id).sortBy('startedAt'), [task.id])
  const subs = useLiveQuery(() => orgId ? db.subscriptions.where('orgId').equals(orgId).toArray() : [], [orgId]) ?? []
  // each run names the account that served it (which subscription really ran it)
  const ran: Session[] = realRuns?.length ? realRuns.map((r: RunDoc) => ({ ...r, account: accountName(r.subscriptionId, subs) })) : task.sample ? buildRuns(task, steps, agents) : []
  const runs = sessionsOf(ran, task.log)
  const [trace, setTrace] = useState<{ i: number; run?: string } | null>(null)
  const people = usePeople(orgId), me = useMyId() ?? ''
  const who = addressees(people, agents.map(a => a.name), me)
  const outs = useOuts(task.id), kept = threadOf(task, steps, people)
  const thread = outs.length ? mergeThread(kept, outs.map(o => o.msg)) : kept
  const sending = new Set(outs.filter(o => !o.got).map(o => o.msg.id))
  useEffect(() => arrived(task.comments ?? []), [task.comments, outs.length])
  // the talk in the order it was said, the freshest on top;
  // an answer is a message of its own that quotes what it answers. Only the view is turned: the stored thread stays as written
  // an answer in a thread stands in its thread only, the feed shows how many there are
  const byId = new Map(thread.map(c => [c.id, c])), feed = thread.filter(c => !c.thread || !byId.has(c.thread)), shown = feed.toReversed(), fresh = feed.at(-1)
  const sides = new Map<string, TaskComment[]>()
  for (const c of thread) if (c.thread && byId.has(c.thread)) sides.set(c.thread, [...sides.get(c.thread) ?? [], c])
  const [sideId, setSide] = useState<string | null>(null), sideRoot = sideId ? byId.get(sideId) : undefined
  useEffect(() => setSide(null), [task.id])
  const rootOf = (c: TaskComment) => { let x = c; for (let n = 0; n < 50 && x.replyTo && byId.has(x.replyTo); n++) x = byId.get(x.replyTo)!; return x.id }
  // what became of his messages: the server's records say, the clock only lets «отправлено» pass when nobody answers
  const [now, setNow] = useState(Date.now)
  useEffect(() => { setNow(Date.now()); const t = setTimeout(() => setNow(Date.now()), 4200); return () => clearTimeout(t) }, [thread.length])
  const stepAgent = step?.data.kind === 'step' && !step.data.disabled ? workerOf(step.data, task) : undefined
  // with no agent on the step the one who led the task is asked, unless the message is for someone else
  const asked = task.back?.asks ? realRuns?.findLast(r => !r.call && r.waiting && r.stepId === task.back!.step)?.agent : undefined
  const led = stepAgent ? undefined : asked ?? ledBy(task, realRuns ?? [], steps, agents)
  const receipts = task.sample ? new Map<string, Receipt[]>() : receiptsOf(thread, { task, runs: realRuns ?? [], agents: agents.map(a => a.name), stepAgent, now })
  const openRun = (id?: string) => { const i = runs.findIndex(s => s.entries.some(e => e.run === id)); if (id && i >= 0) setTrace({ i, run: id }) }
  const openRan = (r: Session) => realRuns?.length ? openRun(r.id) : setTrace({ i: ran.indexOf(r) })
  const on = ran.findLast(r => r.status === 'running')
  // whom a message is for: the first one it names besides its author, a person or an agent, by the name everyone sees
  const named = (text: string) => mentions(text, who).find(m => m.ref !== me)?.ref
  const agent = (by: string) => agents.some(a => a.name === by)
  // a checker's word is answered to the one whose work it is, where nobody works the task now; the checker by its name
  const forDoer = (to?: string) => to && led && isJudge(to, steps, agents) ? led : to
  // an answer goes to the agent who wrote the message, else to the agent he talks with in this branch, else to its author
  const replyFor = (root: TaskComment) => {
    const top = rootOf(root)
    return forDoer(agent(root.by) ? root.by : thread.filter(c => (c.id === top || rootOf(c) === top) && agent(c.by)).at(-1)?.by) ?? [root.by, root.to].find(r => r && r !== me)
  }
  // in a thread: to the agent who last spoke there, else the message's agent, else its author
  const threadFor = (root: TaskComment) => forDoer(sides.get(root.id)?.filter(c => agent(c.by)).at(-1)?.by ?? (agent(root.by) ? root.by : undefined)) ?? [root.by, root.to].find(r => r && r !== me)
  // the one a message names, else the one chosen under the field
  const told = (text: string, from: string) => named(text) ?? draftOf(from).to
  // a message for nobody is taken by the step's agent while it works or waits, else by the one who led the task
  const taker = stepAgent ? task.agentRun || task.state === 'waiting' ? stepAgent : undefined : led
  const crew = [...new Set([...(realRuns ?? []).filter(r => !r.call).map(r => r.agent), stepAgent])].filter((n): n is string => !!n && agent(n))
  const whom = (at: string, to?: string) => <Whom spot={at} auto={to ?? taker} crew={crew} agents={agents} people={people} who={who} me={me} />
  const reply = (root: TaskComment, text: string, files: Attached[], from = `${spot}:${root.id}`) => {
    const to = told(text, from) ?? replyFor(root)
    const id = uid(); if (from === spot) wrote.current = id   // answered from the card on top, he stays there
    post({ id, at: Date.now(), by: me, to, replyTo: root.id, text, ...(root.thread && byId.has(root.thread) ? { thread: root.thread } : {}), ...(files.length ? { files } : {}) }, from)
  }
  const inThread = (root: TaskComment, text: string, files: Attached[], from: string) => {
    const to = told(text, from) ?? threadFor(root)
    post({ id: uid(), at: Date.now(), by: me, to, thread: root.id, text, ...(files.length ? { files } : {}) }, from)
  }
  // only the message goes, never the thread as this page knows it: an agent may have written meanwhile
  const post = (msg: TaskComment, from: string) => say({ task: task.id, spot: from, msg, ...(task.comments || !thread.length ? {} : { whole: thread }) })
  const log = task.log ?? (task.sample && task.kind !== 'epic' ? mockLog(task, steps) : [{ at: task.createdAt, text: rec('events.task_panel.task_created') }])
  const set = (patch: Partial<Task>) => db.tasks.update(task.id, { ...patch, updatedAt: Date.now() })
  // the description's files are saved as they arrive, the message's wait for it to be sent
  const own = useUploads(orgId, f => db.tasks.get(task.id).then(t => t && set({ files: [...t.files ?? [], f] })), { keep: true, have: task.files?.length })
  const up = useUploads(orgId, f => setFiles(l => [...l, f]), { have: files.length })
  const without = (l: Attached[] | undefined, id: string) => { const rest = (l ?? []).filter(f => f.id !== id); return rest.length ? rest : undefined }
  // the message here is behind until the server answers: what was just taken off is remembered, or the next one brings it back
  const taken = useRef(new Set<string>())
  // a message that was only this file goes with it, unless someone answered
  const takeOff = (comment: string, id: string) => {
    taken.current.add(id)
    const c = byId.get(comment)!, left = c.files?.filter(f => !taken.current.has(f.id)), files = left?.length ? left : undefined
    push({ table: 'tasks', op: 'patch', id: task.id, changes: { comments: [{ ...c, files, ...(c.text || files || thread.some(r => r.replyTo === c.id) ? {} : { gone: true }) }], updatedAt: Date.now() } })
  }
  const helper = useHelper({ orgId, field: 'task', spot: `task:${task.id}`, value: task.description ?? '', onChange: describe, at: { title: task.title, flowId: task.flowId, stepId: task.stepId, parentId: task.parentId } })
  useLayoutEffect(() => {
    const el = text.current; if (!el) { setLongDesc(false); return }
    const measure = () => setLongDesc(el.offsetHeight > 280)
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect()
  }, [editDesc, !!helper.offer, !!task.description, brief])
  const scroller = useRef<HTMLDivElement>(null)
  // the thread is a column beside the task where the pane is wide (its @3xl), the whole pane where it is not
  const row = useRef<HTMLDivElement>(null), [room, setRoom] = useState({ wide: false })
  useLayoutEffect(() => {
    const el = row.current; if (!el) return
    const measure = () => setRoom(r => r.wide === el.clientWidth >= 860 ? r : { wide: el.clientWidth >= 860 })
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect()
  }, [])
  const list = useRef<HTMLOListElement>(null), composer = useRef<HTMLDivElement>(null)
  const wrote = useRef<string | null>(null)   // the message he has just written
  // the message his next one answers: «Ответить» puts its quote over the field, as in Telegram; it lies in the draft, so a reload keeps it
  const answers = replyTo ? byId.get(replyTo) : undefined
  const setAnswer = (id: string | null) => editDraft(spot, d => ({ ...d, replyTo: id ?? undefined }))
  const msgEl = (id?: string) => id ? list.current?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(id)}"]`) : undefined
  // what he reads or answers stays where it is on the screen when messages come above it or its branch moves up
  const mark = `${task.id} ${thread.length} ${[...receipts.values()].flat().length} ${log.length} ${ran.length} ${task.state} ${on?.turns.length}`
  const hold = (): Held | null => {
    const top = scroller.current?.getBoundingClientRect().top ?? 0, rows = [...list.current?.children ?? []]
    const el = wrote.current ? msgEl(wrote.current) : composer.current?.contains(document.activeElement) && composer.current.getBoundingClientRect().bottom > top ? composer.current : rows.find(x => x.contains(document.activeElement))
      ?? (rows[0]?.getBoundingClientRect().top < top ? rows.find(x => x.getBoundingClientRect().bottom > top) : undefined)
    return el ? { el, top: el.getBoundingClientRect().top } : null
  }
  const settle = (h: Held | null) => {
    const mine = msgEl(wrote.current ?? undefined)
    if (h?.el.isConnected) scroller.current!.scrollTop += h.el.getBoundingClientRect().top - h.top
    else mine?.scrollIntoView({ block: 'nearest' })
    if (mine) wrote.current = null
  }
  // the freshest message until it has been on the screen: a line at the bottom shows it and leads to it
  const seen = useRef<string>(undefined)
  const [missed, setMissed] = useState<{ id: string; above: boolean } | null>(null)
  useEffect(() => {
    if (!fresh || seen.current === fresh.id) return
    const el = msgEl(fresh.id)
    if (!el) { setMissed({ id: fresh.id, above: false }); return }
    let read = 0   // seen once it has stood there a moment: the pane is still growing when it opens
    const io = new IntersectionObserver(([e]) => {
      clearTimeout(read)
      if (e.isIntersecting) { setMissed(null); read = window.setTimeout(() => { seen.current = fresh.id; io.disconnect() }, 600) }
      else setMissed({ id: fresh.id, above: e.boundingClientRect.top < (e.rootBounds?.top ?? 0) })
    }, { root: scroller.current, rootMargin: '0px 0px -80px 0px' })
    io.observe(el); return () => { clearTimeout(read); io.disconnect() }
  }, [fresh?.id, pane])
  const toThread = (id: string) => {
    setPane('thread')
    requestAnimationFrame(() => { const el = byId.get(id)?.replyTo ? msgEl(id) : null; (el ?? composer.current)?.scrollIntoView({ block: el ? 'center' : 'start', behavior: 'smooth' }) })
  }
  // a file dropped anywhere on the pane goes to the message: show where it landed
  useEffect(() => { if (up.uploads.length) { setPane('thread'); requestAnimationFrame(() => composer.current?.scrollIntoView({ block: 'nearest' })) } }, [up.uploads.length])

  const moveTo = (stepId: string, verb?: string) => {
    if (stepId === task.stepId) return
    const s = steps.find(x => x.id === stepId)
    const state: Task['state'] = stepId === 'done' ? 'queued' : s?.data.kind === 'human' ? 'waiting' : s?.data.agent ? 'running' : 'queued'
    set({ stepId, state, log: [...log, { at: Date.now(), by: me, text: verb ?? (stepId === 'done' ? rec('events.board.closes_the_task') : rec('events.board.moves_to', { dataTitle: s?.data.title })) }] })
  }
  const send = () => {
    const text = draftText(spot).trim()
    if (!text && !files.length || up.busy) return
    // a new message goes to the thread; «@имя» addresses it
    if (answers) reply(answers, text, files, spot)
    else { const id = wrote.current = uid(); post({ id, at: Date.now(), by: me, to: told(text, spot), text, ...(files.length ? { files } : {}) }, spot) }
    up.clear()
  }
  // finished work he looked at: it goes back to whoever did it, with what is wrong, in one write: its agent starts at once
  const looks = accepts(flow, task.stepId)
  const giveBack = (said?: string, more: Attached[] = []) => {
    const text = said?.trim() ?? '', to = workStep(flow, task.came), at = Date.now()
    if (!text && !more.length || !to) return
    push({ table: 'tasks', op: 'patch', id: task.id, changes: { stepId: to.id, state: 'queued', comments: [{ id: uid(), at, by: me, text, ...(more.length ? { files: more } : {}) }], log: [...log, { at, by: me, text: rec('events.task_panel.sends_back_for_more_work') }], updatedAt: at } })
  }
  const way = steps.filter(s => s.id === task.stepId || !loose(flow, s.id)), i = way.findIndex(s => s.id === task.stepId)   // a step with no arrows is nobody's next
  const waiting = task.state === 'waiting' && task.stepId !== 'done'
  const awaited = waitsFor(task, step, people)
  // whom to write to with one press: the agents of the steps and the people already in this task
  const near = [...new Set([...steps.map(s => s.data.agent), task.assignee, leadOf(task), awaited, ...thread.map(c => c.by), ...log.map(l => l.by)])]
    .filter((r): r is string => !!r && r !== me && !crew.includes(r) && who.some(w => w.ref === r)).sort((a, b) => Number(isPerson(b)) - Number(isPerson(a)))

  // who leads the task instead of the cycle's own agents: a person, or an agent chosen for every step
  const holder = assigneeOf(task, step, people), held = isPerson(holder) ? holder : undefined, lead = leadOf(task), chosen = held ?? lead
  // how hard the chosen agent thinks on this task: said by the agent that chose it, or here
  // «Принять» fires a burst of emoji with the project's agents' own mixed in
  const cheer = [...new Set(agents.map(agentEmoji))]
  const doer = agents.find(a => a.name === stepAgent), machines = useMachines(orgId), elsewhere = machines.list.length > 0 || !!task.runtime, hereNow = useHere(elsewhere ? orgId : undefined)
  const theirs = placeOf(doer, machines), place = task.runtime ?? theirs
  const picked = pickOf(task), leader = stepAgent && stepAgent === lead && !held ? agents.find(a => a.name === lead) : undefined, levels = leader ? levelsOf(leader.model) : []
  const wait = queueWait(task), fail = failure(task)
  // what an agent last said is what it waits an answer to
  // a thread's answer of an agent called there is no question of the step; the agent that waits asks in a thread too
  const asker = feed.findLast(c => !isPerson(c.by))?.by
  const question = waiting ? thread.findLast(c => !isPerson(c.by) && (!c.thread || !byId.has(c.thread) || c.by === stepAgent || c.by === asker)) : undefined
  const stages = [...steps.filter(s => !s.data.disabled && s.data.kind !== 'trigger' && s.data.kind !== 'end' || s.id === task.stepId).map(s => ({ id: s.id, data: s.data })), ...(task.stepId === 'done' && steps.some(s => s.id === 'done') ? [] : [{ id: 'done', data: steps.find(s => s.id === 'done')?.data }])]
  // its step is gone from the cycle: the card still holds the task, to move it to one that is there
  if (!stages.some(s => s.id === task.stepId)) stages.unshift({ id: task.stepId, data: undefined })
  // «На мне» is on the way only while the task stands there, after the step it came from
  const ask = stages.findIndex(s => s.id === asksStep(flow)?.id), [onAsk] = ask < 0 ? [] : stages.splice(ask, 1)
  if (onAsk?.id === task.stepId) stages.splice(task.back ? stages.findIndex(s => s.id === task.back!.step) + 1 : 0, 0, onAsk)
  const at = stages.findIndex(s => s.id === task.stepId)
  const from = task.stepId === onAsk?.id ? steps.find(s => s.id === task.back?.step) : undefined

  // an answer wakes the agent that asked; on a person's own step the work waits for its «Принять», whatever was answered
  const wakes = !!from && !!task.back?.asks || !from && step?.data.kind !== 'human'
  const answered = question && thread.findLast(c => c.replyTo === question.id && isPerson(c.by)), asks = !(from && !wakes) && !(answered && !wakes) && question?.ask || []
  const reacts = (does: () => unknown) => (said?: string, more: Attached[] = []) => { if (question && (said || more.length)) reply(question, said ?? '', more); does() }
  const turn = wakes && asks.length ? undefined
    : wakes && question && (from || question.by === stepAgent) ? { yes: { label: tr('ui.task_panel.decide_yourself'), run: (said?: string, more: Attached[] = []) => reply(question, [tr('ui.task_panel.decide_yourself'), said].filter(Boolean).join('\n'), more) } }
    : from ? { yes: { label: tr('ui.task_panel.return_to', { dataTitle: from.data.title }), run: () => moveTo(from.id) } }
    : { yes: { label: looks ? tr('shared.runner.accept') : tr('shared.runner.confirm'), cheer: looks ? cheer : undefined, run: reacts(() => moveTo(onward(flow, task.stepId), looks ? rec('events.task_panel.accepts') : rec('events.task_panel.confirms'))) },
      no: looks ? { label: tr('ui.task_panel.send_back'), run: giveBack } : { label: tr('ui.helper.return'), run: reacts(() => moveTo(way[Math.max(0, i - 1)].id, rec('events.task_panel.sends_back_for_more_work'))) }, remark: looks }

  // who has the task now: the person it waits for, else who works the step
  const has = awaited ?? holder, human = step?.data.kind === 'human'
  const pin = () => setStep(flow.id, task.stepId, { pinned: !step?.data.pinned || undefined })
  const closeSide = useCallback(() => setSide(null), [])
  const layer = useLayer(win || page ? null : task.id)

  const liveOf = (m: TaskComment) => sending.has(m.id) ? [<li key={m.id}><LiveLine text={tr('ui.task_panel.sending')} live /></li>] : (receipts.get(m.id) ?? []).map(x => <li key={`${m.id}-${x.agent ?? ''}`}><ReceiptLine r={x} task={task} comment={m.id} stepAgent={stepAgent ?? (m.to ? undefined : led)} onOpen={openRun} /></li>)
  const side = sideRoot && <ThreadSide key={sideRoot.id} task={task.id} root={sideRoot} replies={sides.get(sideRoot.id) ?? []} people={people} me={me} who={who} orgId={orgId} spot={`${spot}:thread:${sideRoot.id}`}
    wide={room.wide} whom={whom(`${spot}:thread:${sideRoot.id}`, threadFor(sideRoot))} liveOf={liveOf} onSend={(text, files, from) => inThread(sideRoot, text, files, from)} onClose={closeSide} onRemove={takeOff} />
  return (
    <>
    {doomed && <ConfirmDialog title={tr('ui.task_panel.delete', { KINDLabel: KIND[k].label.toLowerCase(), taskTitle: task.title })} action={tr('ui.agents.delete')} onClose={() => setDoomed(false)}
      text={kids.length ? tr('ui.task_panel.its_nested_tasks_and_their', { taskIdLength: subtree(task.id).length }) : tr('ui.task_panel.it_will_be_deleted_with')}
      onConfirm={async () => { await deleteTasks([task.id, ...subtree(task.id).map(t => t.id)]); onClose() }} />}
    {trace !== null && <AgentTrace title={`${taskId(project, task)} ${task.title}`} runs={runs} start={trace.i} run={trace.run} onClose={() => setTrace(null)} />}
    <aside ref={box} data-task-pane={!win || undefined} tabIndex={-1} {...up.bind} onPointerDown={win ? () => raiseWin(task.id) : undefined}
      className={`!outline-none ${page ? 'task-page bar-pad relative flex min-w-0 flex-1 flex-col bg-[var(--pane)]'
        : win ? `float-pane sheet task-window ${tornOff.current ? '' : 'anim-fade'} fixed left-0 top-0 z-[60] flex min-h-[240px] min-w-[340px] flex-col overflow-hidden rounded-xl bg-[var(--pane)]`
        : `${SHEET} w-[max(min(1080px,65vw),min(640px,100vw-24px))] ${PHONE_FULL}`} ${side && !room.wide ? '[&>:not([data-thread-side])]:invisible' : ''}`}
      style={win ? { transform: `translate3d(${win.x}px, ${win.y}px, 0)`, width: win.w, height: win.h, zIndex: 60 + (win.z ?? 0) } : page ? undefined : { zIndex: layer }}>
      <div onPointerDown={grabHeader} title={fixed ? undefined : win ? tr('ui.task_panel.drag_to_move') : tr('ui.task_panel.pull_to_undock')}
        className={`flex h-11 shrink-0 items-center gap-2 px-3 ${fixed ? '' : 'cursor-grab active:cursor-grabbing'}`}>
        {page && <button onClick={onClose} title={tr('ui.task_panel.back_esc')} className="flex h-7 shrink-0 items-center gap-1 rounded-lg bg-white/[0.06] pl-1.5 pr-2.5 text-sm font-medium text-zinc-100 hover:bg-white/[0.1]"><ChevronLeft className="h-4 w-4" />{back ?? tr('ui.app.board')}</button>}
        {parent ? (
          <button onClick={() => onOpen(parent.id)} title={tr('ui.task_panel.back', { KINDLabel: KIND[kindOf(parent, all)].label.toLowerCase(), parentTitle: parent.title })}
            className="flex min-w-0 items-center gap-1.5 rounded-lg py-1 pl-1.5 pr-2 text-xs text-zinc-300 ring-[0.5px] ring-white/15 hover:bg-white/[0.07] hover:text-zinc-50">
            <ArrowUpLeft className="h-3.5 w-3.5 shrink-0" /><TypeIcon k={kindOf(parent, all)} size={12} /><span className="truncate">{parent.title}</span>
          </button>
        ) : <span className="flex items-center gap-1.5 pl-1 text-xs text-zinc-500"><TypeIcon k={k} size={13} /><span className={page ? 'max-sm:hidden' : ''}>{KIND[k].label}</span></span>}
        <button onClick={copy} title={tr('ui.task_panel.copy_the_link_to_the')}
          className="flex shrink-0 items-center gap-1 rounded-md px-1 text-xs font-medium tabular-nums text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200">
          {taskId(project, task)}{copied && <span className="flex items-center gap-0.5 font-normal text-emerald-300"><Check className="h-3 w-3" />{tr('ui.task_panel.link_copied')}</span>}
        </button>
        <div className="ml-auto flex items-center">
          <span className="mr-1.5 flex items-center"><RunButton task={task} flow={flow} /><LaterButton task={task} flow={flow} /></span>
          {win ? <button title={tr('ui.task_panel.pin_to_the_right')} onClick={() => dockTask(task.id)} className={iconBtn}><PanelRight className="h-4 w-4" /></button>
            : !fixed && <button title={tr('ui.new_task.undock_to_a_window')} onClick={() => { const w = 420, h = Math.min(innerHeight - 120, 680); floatTask({ taskId: task.id, x: innerWidth - w - 80, y: 80, w, h }); onClose() }} className={iconBtn}><PictureInPicture2 className="h-4 w-4" /></button>}
          {onPage && !win && <button title={page ? tr('ui.task_panel.collapse_to_the_panel') : tr('ui.task_panel.open_as_a_page')} onClick={() => onPage(!page)} className={iconBtn}>{page ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>}
          <button title={tr('ui.task_panel.delete_task')} onClick={() => setDoomed(true)} className={iconBtn}><Trash2 className="h-4 w-4" /></button>
          <button title={win ? tr('ui.task_panel.close_the_window') : tr('ui.task_panel.close_esc')} onClick={win ? () => closeWin(task.id) : onClose} className={`${iconBtn} ${page ? 'max-sm:hidden' : ''}`}><X className="h-4 w-4" /></button>
        </div>
      </div>

      <div ref={row} className="relative flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 flex-col">
      <div ref={scroller} className="@container min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]">
       {/* the previous card's blocks laid out over the wide sheet: the task on the left, its properties on the right, on a narrow one under the title */}
       <div data-still className={`mx-auto grid w-full max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-5 px-5 pb-14 pt-1 @3xl:grid-rows-[auto_1fr] ${side && room.wide ? 'max-w-[860px]' : '@3xl:grid-cols-[minmax(0,1fr)_288px]'}`}>
        <div data-still className="min-w-0 space-y-3">
          <Editable once id={`task:${task.id}`} value={task.title} onSave={v => set({ title: v })} label={tr('shared.enrich.task_title')}
            className="-mx-1 block px-1 text-xl font-semibold text-zinc-50 [overflow-wrap:anywhere] !outline-offset-[-1px]" />
          <LaterLine task={task} now={now} />
          {!isEpic && on && <Working r={on} task={task} people={people} onOpen={() => openRan(on)} doing={realRuns?.length ? doingNow(on) : liveActivity(task, step?.data.skill)} />}
          {!isEpic && !on && task.state === 'running' && task.stepId !== 'done' && <NowCard tone="run" who={stepAgent} people={people} title={stepAgent ?? tr('shared.pm_tools.agent')} sign={<StateGlyph task={task} />} />}
          {!isEpic && fail && <NowCard tone="fail" who={stepAgent} people={people} title={stepAgent ?? tr('shared.pm_tools.agent')}><FailLine t={task} why={fail} full /></NowCard>}
          {/* a task no agent can start says why right here, with the button that helps */}
          {wait && awayWait(wait) && <NowCard tone="ask" who={wait.agent ?? stepAgent} people={people} title={[wait.agent ?? stepAgent, wait.runtime].filter(Boolean).join(' · ')} sign={<RunHere tasks={wait.tasks} className={btnPrimary} />}><div className="text-xs text-amber-300">{waitWords(wait)}</div></NowCard>}
          {wait && !awayWait(wait) && <NowCard tone="queue" who={wait.agent ?? task.agentRun?.call?.agent ?? stepAgent} people={people} title={wait.agent ?? task.agentRun?.call?.agent ?? stepAgent ?? tr('shared.pm_tools.agent')}><WaitLine w={wait} /><StepClock task={task} />{wait.kind === 'account' && <WaitLimits w={wait} />}</NowCard>}
          {waiting && !isEpic && <Question key={question?.id ?? task.stepId} who={question?.by ?? awaited} people={people} addressees={who} orgId={orgId} spot={`${spot}:ask:${question?.id ?? task.stepId}`}
            asks={asks} text={looks && task.look ? task.look : question && questionOf(question.text)}
            about={!(looks && task.look) && question && asks.length < 2 ? aroundOf(question.text, asks.length ? asks.map(a => a.text) : [questionOf(question.text)], asks.map(a => a.options.map(o => o.text).join(' · '))) : undefined} files={question?.files ?? []} busy={wakes && !!answered && now - answered.at < 4000}
            last={turn} own={wakes && !!question} onMore={question && (() => { setPane('thread'); if (question.thread && byId.has(question.thread)) setSide(question.thread); requestAnimationFrame(() => msgEl(question.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' })) })}
            onAnswer={(text, more) => question && reply(question, text, more, `${spot}:ask:${question.id}`)} />}
        </div>

        {/* an open thread takes the properties' place, as Slack's thread closes the channel's details */}
        {!(side && room.wide) && <div data-testid="props" className="min-w-0 space-y-3 @3xl:sticky @3xl:top-1 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:self-start">
          <>
          {isEpic ? <Prop label={tr('ui.task_panel.progress')}><span className="flex items-center gap-2 px-2.5"><ProgressRing p={prog.total ? prog.done / prog.total : 0} size={14} />{tr('ui.task_panel.of', { done: prog.done, total: prog.total })}</span></Prop>
            : <Route task={task} stages={stages} at={at} people={people} runs={realRuns ?? []}
              step={<Select variant="plain" mark={more} className="!px-2 !text-lg !leading-7 font-semibold !text-zinc-50" placeholder={tr('ui.task_panel.step_deleted')} value={task.stepId} onChange={v => v && moveTo(v)}
                options={[...steps.map(s => ({ value: s.id, label: s.data.title })), ...(steps.some(s => s.id === 'done') ? [] : [{ value: 'done', label: tr('shared.flow_edit.done') }])]} />}
              /* the cycle sets who takes the task; another agent can lead it from here on, or a person take it, mid-way */
              why={leader && picked?.why}
              agent={task.stepId !== 'done' && <><Select variant="plain" mark={more} className="!px-2 !text-zinc-100" search={tr('ui.task_panel.person_or_agent')} value={chosen && chosen === has ? chosen : ''} allowEmpty={AS_CYCLE}
                placeholder={nameOf(people, has) ?? (human ? tr('ui.task_panel.person') : AS_CYCLE)} emptyIcon={has ? <Face who={has} people={people} size={18} /> : <CircleUserRound className="h-[18px] w-[18px] shrink-0 text-zinc-500" strokeWidth={1.5} />}
                onChange={v => { if (!v) set(handTo(task))
                  else if (v !== chosen) set({ ...handTo(task, v), log: [...log, { at: Date.now(), by: me, ...(v === me ? { text: rec('events.task_panel.makes_themselves_the_assignee') } : { text: rec('events.task_panel.assigns'), whom: v }) }] }) }}
                options={whoOptions(people, human ? [] : agents.map(a => a.name), me)}
                footer={step?.data.kind === 'step' && step.data.agent && <button type="button" role="switch" aria-checked={!!step.data.pinned} title={pinNote(step.data.pinned, step.data.agent)} onClick={pin}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-zinc-300 hover:text-zinc-100"><span className="grid w-3.5 shrink-0 place-items-center"><PinGlyph on={!!step.data.pinned} /></span><span className="min-w-0 flex-1 truncate">{tr('ui.task_panel.pin')}{' '}{step.data.agent}</span><SwitchTrack on={!!step.data.pinned} /></button>} />
                {leader && levels.length > 0 && <div role="group" aria-label={tr('ui.agent_trace.thoughts')} title={tr('ui.task_panel.how_much_to_think_about')}><Select variant="plain" mark={more} className="!px-2 !text-zinc-400" value={levelOf(leader.model, picked?.level ?? leader.thinking)} options={levels.map(l => ({ value: l, label: LEVEL_NAMES[l] }))}
                  onChange={l => { if (l && l !== levelOf(leader.model, picked?.level ?? leader.thinking)) set({ pick: { agent: leader.name, level: l, hint: picked?.hint, by: me, at: picked?.at ?? Date.now() }, log: [...log, { at: Date.now(), by: me, text: rec('events.task_panel.sets_thinking_to', { LEVELNAMES: LEVEL_NAMES[l as Level] }) }] }) }} /></div>}</>}
              /* only this task goes elsewhere; with one computer there is nothing to choose */
              where={task.stepId !== 'done' && !!doer && elsewhere && <div role="group" aria-label={tr('ui.agents.where_it_works')}><Select variant="plain" mark={more} className="!px-2 !text-zinc-400" value={task.runtime ?? ''} allowEmpty={tr('ui.task_panel.same_as_the_agent', { theirs: theirs === HERE ? HERE_NAME.toLowerCase() : machines.name(theirs) })}
                placeholder={machines.name(place)} emptyIcon={<MachineIcon r={machines.list.find(r => r.id === place)} className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
                onChange={v => { if (v !== (task.runtime ?? '')) set({ runtime: v || undefined }) }} options={placeOptions(machines, hereNow, doer.engine ?? 'claude-code')} action={connectAction} wide /></div>} />}
          <div className="flex min-h-7 flex-wrap items-center justify-between gap-y-1 border-t-[0.5px] border-white/10 pl-0.5 pr-3 pt-2">
            <div role="group" aria-label={tr('ui.board.priority')} className="flex"><Select variant="plain" value={task.priority} onChange={v => v && set({ priority: v as Task['priority'] })}
              options={PRIORITY.map(([p, label]) => ({ value: p, label, icon: <span className="grid w-[18px] place-items-center"><PriorityIcon p={p} /></span> }))} /></div>
            {(stats.priceUnknown || stats.usd > 0 || runs.length > 0) && <Spent s={stats} />}
          </div>
          <Totals tasks={[task, ...subtree(task.id)]} people={people} />
          {(task.source || task.repo && codes.size > 1) && <div className="pl-3">
            {task.source && <Prop label={tr('ui.task_panel.arrived')}>
              <span className="flex min-w-0 items-center gap-1.5 px-2.5"><Download className="h-[18px] w-[18px] shrink-0 p-0.5 text-zinc-500" />{SOURCE_NAME[task.source.channel] ?? task.source.channel}{task.source.from && <span className="truncate text-zinc-500">{task.source.from}</span>}
                {task.source.url && /^https:\/\//.test(task.source.url) && <a href={task.source.url} target="_blank" rel="noreferrer noopener" className="text-violet-300 hover:text-violet-200">{tr('ui.task_panel.open')}</a>}</span>
            </Prop>}
            {task.repo && codes.size > 1 && <Prop label={tr('ui.markdown.code')}>
              {task.state === 'running' ? <span title={task.repo} className="flex min-w-0 items-center gap-1.5 px-2.5"><Code className="h-[18px] w-[18px] shrink-0 p-0.5 text-zinc-500" /><span className="truncate">{codes.get(task.repo)}</span></span>
                : <Select variant="plain" value={task.repo} onChange={v => { if (v && v !== task.repo) void setCode(v) }} options={[...codes].map(([value, label]) => ({ value, label, icon: <Code className="h-[18px] w-[18px] shrink-0 p-0.5 text-zinc-500" /> }))} />}
            </Prop>}
          </div>}
          </>
        </div>}

        <div data-still className="min-w-0 space-y-5">
         <div {...own.bind}>
          {/* the description is markdown: shown rendered, edited as text */}
          {helper.offer ? <div>{helper.offer}</div> : brief && !editDesc ? (
            <div className="text-[15px] leading-relaxed text-zinc-200"><Markdown text={task.summary!} /></div>
          ) : editDesc ? (
            <div><MarkdownField calm action={<><AttachButton onClick={own.pick} />{helper.star}</>} value={typed ?? task.description ?? ''} saved={() => db.tasks.get(task.id).then(t => draftOf(descSpot(task.id)).sent ? undefined : t?.description ?? '')} onChange={describe} autoFocus onDone={back => { if (back) describe(wasDesc.current ?? ''); setEditDesc(false) }}
              placeholder={tr('ui.task_panel.what_to_do_and_how')} /></div>
          ) : !task.description ? (
            <button onClick={openDesc} className="-mx-1 px-1 text-sm text-zinc-500 hover:text-zinc-300">{tr('ui.builder.add_description')}</button>
          ) : (
            <div onClick={e => { if (!(e.target as HTMLElement).closest('a') && getSelection()?.isCollapsed !== false) openDesc() }} title={tr('ui.task_panel.click_to_edit')}
              className={`relative -mx-2 -my-1.5 cursor-text rounded-lg px-2 py-1.5 hover:bg-white/[0.03] ${longDesc && !fullDesc && !task.summary ? 'max-h-[220px] overflow-hidden [mask-image:linear-gradient(#000_60%,transparent)]' : ''}`}>
              <div ref={text}><Markdown text={task.description} /></div>
            </div>
          )}
          {!editDesc && !helper.offer && <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500">
            {task.summary ? <button onClick={() => setWhole(v => !v)} className="font-medium text-violet-400 hover:text-violet-300">{whole ? tr('ui.task_panel.hide_the_full_description') : tr('ui.task_panel.show_the_full_description')}</button>
              : longDesc && <button onClick={() => setFullDesc(v => !v)} className="font-medium text-violet-400 hover:text-violet-300">{fullDesc ? tr('ui.app.collapse') : tr('ui.task_panel.show_in_full')}</button>}
            {task.description && !brief && <TokenCount text={task.description} />}<span className="flex-1" /><AttachButton onClick={own.pick} />{helper.star}</div>}
          {(desc.error || unsaved && !editDesc) && <NotSent text={tr('ui.task_panel.not_saved', { error: desc.error ? `: ${desc.error}` : '' })}>
            {unsaved && <button onClick={() => describe(unsaved)} className="shrink-0 text-violet-300 hover:text-violet-200">{editDesc ? tr('ui.cycle_needs.repeat') : tr('ui.task_panel.put_the_text_back')}</button>}
            <button onClick={() => dropDraft(descSpot(task.id))} title={tr('ui.account.remove')} className="shrink-0 text-zinc-500 hover:text-zinc-200"><X className="h-3.5 w-3.5" /></button>
          </NotSent>}
          {own.input}<FileRow files={task.files} uploads={own.uploads} ask onRemove={id => void set({ files: without(task.files, id) })} className="mt-2" />

         </div>

          {!!task.checklist?.length && (
          <div>
            <Head label={tr('ui.board.checklist')} count={checksOf(task)} />
            <ol className="space-y-1.5">
              {task.checklist.map((i, n) => (
                <li key={n} className={`flex gap-2 text-sm ${i.done ? 'text-zinc-500' : 'text-zinc-200'}`}>
                  <span className="grid h-5 w-4 shrink-0 place-items-center">{i.done ? <Check aria-label={tr('ui.agent_stats.done')} className="h-3.5 w-3.5 text-emerald-300" /> : <span className="h-1 w-1 rounded-full bg-zinc-500" />}</span>
                  <span className="min-w-0 break-words">{i.text}</span>
                </li>
              ))}
            </ol>
          </div>
          )}

          {/* every task can hold subtasks, and so can every subtask */}
          <div>
            {kids.length > 0 && <Head label={isEpic ? tr('ui.task_panel.stories_and_tasks') : tr('ui.helper.subtasks')} count={tr('ui.task_panel.of', { done: prog.done, total: prog.total })} />}
            {kids.length > 0 && (
              <div className="rounded-lg bg-white/[0.04] ring-[0.5px] ring-white/[0.08] [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/[0.08]">
                {kids.map(k => {
                  const sp = leafProgress(all, k.id)
                  return (
                    <button key={k.id} onClick={() => onOpen(k.id)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-white/[0.03]">
                      {/* no type icons: every row is a task */}
                      {k.kind === 'epic' ? <ProgressRing p={sp.total ? sp.done / sp.total : 0} size={14} /> : <StateGlyph task={k} />}
                      <span className="flex min-w-0 flex-1 text-sm"><Editable value={k.title} to={`task:${k.id}`} onSave={v => db.tasks.update(k.id, { title: v, updatedAt: Date.now() })} className={`truncate ${k.stepId === 'done' ? 'text-zinc-500 line-through decoration-zinc-600' : 'text-zinc-100'}`} /></span>
                      {sp.total > 0 && <span className="text-xs text-zinc-500">{sp.done}/{sp.total}</span>}
                      <span className="shrink-0 text-xs text-zinc-500">{steps.find(s => s.id === k.stepId)?.data.title ?? (k.stepId === 'done' ? tr('shared.flow_edit.done') : '')}</span>
                    </button>
                  )
                })}
              </div>
            )}
            {newKid === null ? (
              <button onClick={() => setNewKid('')} className="-mb-1 mt-1.5 flex h-7 items-center gap-1.5 rounded-md text-sm text-violet-400 hover:text-violet-300">
                <Plus className="h-3.5 w-3.5" /> {isEpic ? tr('ui.task_panel.add_story') : tr('ui.new_task.add_subtask')}
              </button>
            ) : (
              <input autoFocus value={newKid} onChange={e => setNewKid(e.target.value)} onBlur={addKid}
                onKeyDown={e => { if (e.key === 'Enter') addKid(); if (e.key === 'Escape') setNewKid(null) }}
                placeholder={tr('ui.task_panel.title_and_enter')} className={`${input} mt-1.5`} />
            )}
            {!isEpic && kids.length > 0 && (
              <div className="mt-3"><Toggle on={!!task.autoClose} onChange={v => set({ autoClose: v })} label={tr('ui.new_task.finish_when_all_subtasks_are')} /></div>
            )}
          </div>

          <div data-still>
          <div className="mb-3 w-[360px] max-w-full"><Segmented value={pane} onChange={setPane}
            options={[['thread', thread.length ? tr('ui.task_panel.discussion', { threadLength: thread.length }) : tr('shared.task_panel.discussion')], ['work', tr('ui.agent_trace.audit')], ['history', tr('ui.builder.history')]]} /></div>
          {pane === 'work' ? (runs.length ? (
            <ol aria-label={tr('ui.task_panel.sessions')} className="overflow-hidden rounded-lg bg-white/[0.04] ring-[0.5px] ring-white/[0.08] [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/[0.08]">
              {runs.map((r, i) => {
                const t = runTotals(r)
                const G = agentGlyph({ name: r.agent })
                return (
                  <li key={r.id}>
                    <button title={sessionTitle(r)} onClick={() => setTrace({ i })} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.03]">
                      <G className="h-5 w-5 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="truncate text-sm font-medium text-zinc-100">{r.agent} <span className="font-normal text-zinc-500">· {r.step}</span></span>
                          {r.change && <NewSession />}
                        </span>
                        <span className="mt-0.5 block text-xs tabular-nums text-zinc-500">{turnsWord(r.turns.length)} · {Math.max(1, Math.round(t.sec / 60))}{' '}{tr('ui.agent_trace.min')}{' '}{fmtTokens(t.tokens)}{' '}{tr('ui.agent_trace.tokens_3')}{' '}{fmtPrice(t.usd, t.priceUnknown)}{t.cache !== null && <span title={CACHE_HINT}>{' '}{tr('ui.agent_trace.cache_2')}{' '}{t.cache}%</span>}{r.account ? ` · ${r.account}` : ''}</span>
                      </span>
                      <Outcome of={r} className="shrink-0 text-xs" />
                    </button>
                  </li>
                )
              })}
            </ol>
          ) : <p className="rounded-lg bg-white/[0.03] px-4 py-5 text-center text-xs text-zinc-500">{tr('ui.task_panel.no_agent_has_taken_it')}</p>)
          : pane === 'thread' ? <>
            <div ref={composer} className="mb-4 scroll-mt-3">
              <div data-over={up.over || undefined} data-voice="own" className="rounded-2xl bg-white/[0.06] pb-2 pl-3.5 pr-2 pt-3 ring-[0.5px] ring-white/10 focus-within:ring-2 focus-within:ring-violet-500/70">
               {answers && <div className="-ml-1.5 mb-2 flex items-center gap-2 rounded-lg bg-white/[0.06] py-1 pl-2.5 pr-1 text-xs">
                 <Reply className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                 <div className="min-w-0 flex-1"><div className="font-semibold text-violet-300">{answers.by === me ? tr('shared.task_panel.you') : nameOf(people, answers.by)}</div><div className="truncate text-zinc-400">{gist(answers)}</div></div>
                 <button onClick={() => setAnswer(null)} title={tr('ui.task_panel.do_not_reply_esc')} aria-label={tr('ui.task_panel.do_not_reply')} className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-zinc-500 hover:bg-white/10 hover:text-zinc-200"><X className="h-3.5 w-3.5" /></button>
               </div>}
               {up.input}<FileRow files={files} uploads={up.uploads} onRemove={id => setFiles(l => l.filter(f => f.id !== id))} className="max-h-40 overflow-y-auto pb-2.5 pr-2" />
               <DraftBox spot={spot} ref={write} onSend={send} onEscape={answers ? () => setAnswer(null) : undefined} who={who} people={people}
                 placeholder={answers ? answers.by === me ? tr('ui.task_panel.add') : tr('ui.task_panel.reply', { people: nameOf(people, answers.by) }) : tr('ui.task_panel.new_message_name_addresses')} className="block max-h-32 min-h-[40px] w-full resize-none bg-transparent pr-1.5 text-sm text-zinc-100 outline-none [field-sizing:content] placeholder:text-zinc-500" />
               <div className="mt-2 flex items-end justify-end gap-2 max-md:flex-wrap">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 max-md:basis-full">
                 {whom(spot, answers && replyFor(answers))}
                 {near.length > 0 && empty && !answers && near.map(p => <button key={p} title={tr('ui.task_panel.write_to', { people: nameOf(people, p) })} onClick={() => { setComment(`@${nameOf(people, p)} `); write.current?.focus() }}
                   className="flex h-6 items-center gap-1.5 rounded-full bg-white/[0.06] pl-1 pr-2.5 text-xs text-zinc-300 ring-[0.5px] ring-white/10 hover:bg-white/10 hover:text-zinc-100"><Face who={p} people={people} size={16} />{nameOf(people, p)}</button>)}
                </div>
                <MicButton field={write} />
                <AttachButton onClick={up.pick} className="h-7 w-7" />
                <Send onClick={send} disabled={blank && !files.length || up.busy} title={tr('ui.new_cycle.send')} />
               </div>
              </div>
              {notSent && <NotSent text={tr('ui.task_panel.not_sent_2', { notSent })} />}
            </div>
            {thread.length ? (
            <ol ref={list} data-still>
              {shown.map((m, n) => {
                const live = liveOf(m)
                return <ChatRow key={m.id} m={m} above={shown[n - 1]} below={shown[n + 1]} quoted={m.replyTo ? byId.get(m.replyTo) : undefined} people={people} me={me} sending={sending.has(m.id)} live={live.length ? live : undefined}
                  replies={sides.get(m.id)} open={sideId === m.id} onReply={() => setSide(m.id)} onQuote={id => msgEl(id)?.scrollIntoView({ block: 'center', behavior: 'smooth' })} onRemove={f => takeOff(m.id, f)} />
              })}
            </ol>
          ) : <p className="rounded-lg bg-white/[0.03] px-4 py-5 text-center text-xs text-zinc-500">{tr('ui.task_panel.quiet_for_now')}</p>}
          </> : (
          <History log={log} people={people} />)}
        </div>
        </div>
       </div>
      </div>

      <KeepPlace of={task.id} mark={`${mark} ${task.stepId} ${task.agentRun?.status} ${wait?.kind} ${!!fail}`} box={scroller} hold={hold} settle={settle} />
      {fresh && fresh.by !== me && missed?.id === fresh.id && (
        <div className="relative z-10"><div className="absolute inset-x-3 bottom-2 mx-auto max-w-[640px]">
          <button onClick={() => toThread(fresh.id)} className="popover anim-fade flex h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15">
            <Face who={fresh.by} people={people} size={18} />
            <span className="shrink-0 font-medium text-zinc-50">{missed.above ? tr('ui.task_panel.newest_first') : nameOf(people, fresh.by)}</span>
            <span className="min-w-0 flex-1 truncate text-zinc-400">{plain(fresh.text) || fresh.files?.[0]?.name}</span>
            {missed.above ? <ArrowUp className="h-3.5 w-3.5 shrink-0 text-zinc-400" /> : <ArrowDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
          </button>
        </div></div>
      )}
      </div>
      {side && room.wide && side}
      </div>
      {side && !room.wide && side}
    </aside>
    </>
  )
}

const SOURCE_NAME: Record<string, string> = { cron: tr('ui.task_panel.on_schedule'), webhook: 'Webhook', alert: tr('ui.task_panel.monitoring_alert'), github: 'GitHub', telegram: 'Telegram', chat: tr('ui.task_panel.chat') }
