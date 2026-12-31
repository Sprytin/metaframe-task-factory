import { tr } from './i18n'
import { useRef, useState } from 'react'
import { Check, ChevronRight, X } from 'lucide-react'
import { onePicture, type Ask } from './cycle'
import type { Attached } from './db'
import { AttachButton, Carousel, FileRow, Shown, useUploads } from './files'
import { editDraft, useDraft } from './keep'
import { Markdown } from './Markdown'
import { MentionBox } from './MentionBox'
import type { Addressee, Person } from './people'
import { answersText } from './question-text'
import { salute } from './salute'
import { btnPlain } from './ui'
import { Face } from './who'
import { Send } from './Send'

/** A button with the answer's whole text: a long one takes a second line, it is never cut. */
const pill = 'disabled:opacity-40 inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-3xl px-4 py-1.5 text-left text-sm font-medium [overflow-wrap:anywhere] max-sm:min-h-11'
const tone = (good?: boolean) => good ? 'bg-violet-600 text-[#fff] hover:bg-violet-500' : 'bg-white/10 text-zinc-100 hover:bg-white/15'
type Act = { label: string; run: (said?: string, files?: Attached[]) => void; cheer?: string[] }

/**
 * What the task waits for from a person, as a line of a talk: the agent's words with what it shows, and the answers under them. The advised one is filled.
 * Several questions go one by one; `last` is what comes after them, accepting the work or sending it on.
 */
export function Question({ who, people, addressees, orgId, spot, asks: said, text, about, files, busy, last, own, onMore, onAnswer }: {
  who?: string; people: Person[]; addressees: Addressee[]; orgId?: string
  spot: string                      // the draft of one's own answer
  asks: Ask[]; text?: string        // the questions; what to say when there are none, or after them
  about?: string                    // the rest of the agent's message: what it did and why it asks
  files: Attached[]; busy?: boolean
  last?: { yes: Act; no?: Act; remark?: boolean }   // remark: «no» asks what is wrong first
  own?: boolean                     // one's own words answer it
  onMore?: () => void; onAnswer: (text: string, files: Attached[]) => void
}) {
  const [at, setAt] = useState(0), [reached, setReached] = useState(0)   // the question in view, the furthest he has come to
  const [picked, setPicked] = useState<Record<number, string[]>>({})
  const [kept, setKept] = useState<Record<number, { text: string; files: Attached[] }>>({})   // own words of the questions he left, for coming back
  const draft = useDraft(spot), [called, setCalled] = useState(false), typing = called || !!draft.text || !!draft.files?.length || !!draft.error
  const setFiles = (change: (l: Attached[]) => Attached[]) => editDraft(spot, d => ({ ...d, files: change(d.files ?? []) }))
  const mine = draft.files ?? [], up = useUploads(orgId, f => setFiles(l => [...l, f]), { have: mine.length + Object.entries(kept).flatMap(([n, k]) => +n === at ? [] : k.files).length })
  const box = useRef<HTMLTextAreaElement>(null), asks = said.map(onePicture)   // older questions may still have one picture on each answer
  const count = asks.length + (last || !asks.length ? 1 : 0), ask = asks[at] as Ask | undefined, ends = !ask
  const taken = new Set(asks.flatMap(a => [...a.files ?? [], ...a.options.flatMap(o => o.file ?? [])])), loose = files.filter(f => !taken.has(f.id))
  const shown = ask ? [...files.filter(f => ask.files?.includes(f.id)), ...(at === 0 && !last ? loose : [])] : loose
  const pictured = ask?.options.filter(o => files.some(f => f.id === o.file)) ?? [], worded = ask?.options.filter(o => !pictured.includes(o)) ?? []

  const words = draft.text.trim(), typed = !!words || mine.length > 0
  const clear = (next: { text: string; files?: Attached[] } = { text: '' }) => { for (const u of up.uploads) u.stop(); up.clear(); editDraft(spot, () => next); setCalled(false) }
  const go = (n: number) => { if (n === at) return; setKept(k => ({ ...k, [at]: { text: draft.text, files: mine } })); clear(kept[n]); setAt(n) }
  // an answer is what stands under its question now, the chosen and his own words and files: changed on coming back, it goes changed
  const chosenAt = (n: number) => picked[n] ?? (asks[n]?.many ? asks[n].options.filter(o => o.good).map(o => o.text) : [])
  const ownAt = (n: number) => n === at ? { text: words, files: mine } : kept[n] ?? { text: '', files: [] }
  const replyAt = (n: number, chosen = chosenAt(n)) => [asks[n]?.options.filter(o => chosen.includes(o.text)).map(o => o.text).join(', '), ownAt(n).text.trim()].filter(Boolean).join('\n')
  const chosen = chosenAt(at), blank = asks.findIndex((_, n) => !replyAt(n) && !ownAt(n).files.length), open = blank < 0 ? reached : Math.min(reached, blank)
  const allFiles = () => [...asks.flatMap((_, n) => ownAt(n).files), ...(ends ? mine : [])]
  const answer = (pressed = chosen) => {
    if (up.busy) return
    if (at + 1 < count) { setPicked(p => ({ ...p, [at]: pressed })); setReached(Math.max(reached, at + 1)); go(at + 1); return }
    onAnswer(asks.length ? answersText(asks, asks.map((_, n) => replyAt(n, n === at ? pressed : undefined))) : words, allFiles()); setCalled(false)
  }
  const finish = (act: Act) => {
    if (up.busy) return
    act.run([asks.length ? answersText(asks, asks.map((_, n) => replyAt(n))) : '', words].filter(Boolean).join('\n\n') || undefined, allFiles()); clear()
  }
  const send = () => {
    if (!typed || up.busy) return
    if (ends && last?.remark) finish(last.no!)
    else answer()
  }
  const write = () => { setCalled(true); requestAnimationFrame(() => box.current?.focus()) }
  const press = (text: string) => {
    const on = chosen.includes(text)
    if (on || ask!.many) setPicked(p => ({ ...p, [at]: on ? chosen.filter(x => x !== text) : [...chosen, text] }))
    else answer([text])
  }
  const option = (o: Ask['options'][number], wide = '') => {
    const on = chosen.includes(o.text)
    return <button key={o.text} type="button" disabled={!ask!.many && up.busy} aria-pressed={ask!.many || chosen.length ? on : undefined} onClick={() => press(o.text)}
      className={`${pill} ${tone(ask!.many || chosen.length ? on : o.good)} ${wide}`}>{on && <Check className="h-3.5 w-3.5 shrink-0" />}{o.text}</button>
  }

  return <section data-testid="now" data-now="ask" aria-label={tr('ui.question.question')} className={`flex gap-2.5 py-1 ${busy ? 'pointer-events-none opacity-50' : ''}`}>
    {(ask || text || about || shown.length > 0) && <Face who={who} people={people} size={24} />}
    <div className="min-w-0 flex-1 space-y-2.5">
      {(ask || text || about || shown.length > 0) && <div className="w-fit max-w-full space-y-3 rounded-2xl rounded-tl-sm bg-white/[0.08] px-4 py-3">
        {count > 1 && <div className="-my-1 flex min-w-40 gap-1">{Array.from({ length: count }, (_, n) => <button key={n} type="button" disabled={n > open || up.busy} aria-label={tr('ui.question.question_of', { n: n + 1, count })} aria-current={n === at || undefined} onClick={() => go(n)} className="flex-1 py-2">
          <span className={`block h-1 rounded-full ${n === at ? 'bg-zinc-300' : n < open ? 'bg-violet-500' : 'bg-white/10'}`} /></button>)}</div>}
        {about && <Markdown text={about} className="text-sm text-zinc-300" />}
        {(ask?.text ?? text) && <button type="button" onClick={onMore} title={tr('ui.question.open_in_the_discussion')} className="group flex w-full items-start gap-1.5 text-left text-lg font-medium text-zinc-50 [overflow-wrap:anywhere]">
          <span className="min-w-0 flex-1">{ask?.text ?? text}</span><ChevronRight className="mt-1 h-4 w-4 shrink-0 text-zinc-500 group-hover:text-zinc-200" /></button>}
        <Shown files={shown} />
        {pictured.length > 0 && <Carousel each="w-[72%] @lg:w-[30%] @lg:grow">
          {pictured.map(o => <div key={o.text} className="flex flex-col items-center justify-end gap-2">
            <Shown files={files.filter(f => f.id === o.file)} />{option(o, 'w-full justify-center text-center')}</div>)}
        </Carousel>}
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        {worded.map(o => option(o))}
        {ask?.many && <button type="button" disabled={!chosen.length && !typed || up.busy} onClick={() => answer()} className={`${pill} bg-zinc-100 text-zinc-950`}>{tr('ui.agent_stats.done')}</button>}
        {ends && last && <button type="button" disabled={up.busy} onClick={e => { if (last.yes.cheer && !up.busy) salute(e.currentTarget, last.yes.cheer); finish(last.yes) }} className={`${pill} ${tone(!own)}`}>{last.yes.label}</button>}
        {ends && last?.no && <button type="button" onClick={() => last.remark ? write() : finish(last.no!)} className={`${pill} ${tone()}`}>{last.no.label}</button>}
        {(ask || own) && !typing && <button type="button" onClick={write} className={`${btnPlain} min-h-9 px-3 max-sm:min-h-11`}>{tr('ui.question.own_answer')}</button>}
      </div>
      {typing && <div {...up.bind} data-over={up.over || undefined} className="rounded-2xl bg-white/[0.06] p-2 pl-3.5 ring-[0.5px] ring-white/10 focus-within:ring-2 focus-within:ring-violet-500/70">
        {up.input}<FileRow files={mine} uploads={up.uploads} onRemove={id => setFiles(l => l.filter(f => f.id !== id))} className="pb-2.5 pr-2 pt-2" />
        <div className="flex items-end gap-2">
          <MentionBox ref={box} value={draft.text} onChange={v => editDraft(spot, d => ({ ...d, text: v }))} onSend={send} onEscape={() => clear()} who={addressees} people={people} placeholder={ends && last?.remark ? tr('ui.question.what_to_fix') : tr('ui.question.own_answer_2')}
            className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-sm text-zinc-100 outline-none [field-sizing:content] placeholder:text-zinc-500" />
          <AttachButton onClick={up.pick} />
          <button type="button" onClick={() => clear()} title={tr('ui.question.cancel_esc')} className="grid h-6 w-6 place-items-center rounded-full text-zinc-500 hover:bg-white/10 hover:text-zinc-200"><X className="h-3.5 w-3.5" /></button>
          <Send small onClick={send} disabled={!typed || up.busy} title={tr('ui.question.send_answer')} />
        </div>
        {draft.error && <div role="alert" className="mt-1.5 px-1 text-xs text-rose-400">{tr('ui.question.not_sent')}{' '}{draft.error}</div>}
      </div>}
    </div>
  </section>
}
