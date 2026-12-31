import { said, tr } from './i18n'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Sparkles } from 'lucide-react'
import { enrich, useAssistant } from './ai'
import { Send } from './Send'
import { lineDiff } from './diff'
import { useDismiss, usePlacement } from './popover'
import type { Around, Helped } from './fields'

/**
 * The helper's one button (docs/design-system.md «Star»): a star in the bottom right corner of a field. Pressed, it opens a
 * small window over itself: what to change, if he wants to say it, and «Улучшить». What the helper answers instead of a
 * text (`said`) stands in the same window. While it writes, the star itself is lit.
 */
export function Star({ open, onOpen, words, onWords, onPress, busy, can = true, hint = tr('ui.helper.what_to_change_can_be'), said, failed, label, title, ref }: {
  open: boolean; onOpen: (v: boolean) => void; words: string; onWords: (v: string) => void; onPress: () => void
  busy?: boolean; can?: boolean; hint?: string; said?: string; failed?: boolean; label?: string; title?: string; ref?: RefObject<HTMLButtonElement | null>
}) {
  const own = useRef<HTMLButtonElement>(null), btn = ref ?? own, pop = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null)
  const from = useRef<HTMLElement | null>(null)   // where the cursor was: it goes back there
  const pos = usePlacement(open, btn, pop, 0, 'above')
  useDismiss(open, () => onOpen(false), [btn, pop])
  // an answer opens the window by itself and leaves the cursor where he types
  useEffect(() => { if (open && pos.ready && from.current) input.current?.focus({ preventScroll: true }) }, [open, pos.ready])
  useEffect(() => { if (!open) from.current = null }, [open])
  const close = () => { const el = from.current; onOpen(false); (el?.isConnected && el !== document.body ? el : btn.current)?.focus({ preventScroll: true }) }
  const press = () => { if (can) { close(); onPress() } }
  const name = busy ? tr('ui.helper.writing') : label ?? tr('ui.helper.improve'), tip = label || busy ? name : tr('ui.helper.improve_the_text')
  return <>
    <button ref={btn} type="button" data-star aria-label={name} title={title && !busy ? `${tip}: ${title}` : tip} aria-haspopup="dialog" aria-expanded={open} aria-busy={busy || undefined}
      onMouseDown={e => e.preventDefault()}   // the press leaves the cursor in the text until the window takes it
      onClick={() => { if (busy) return; if (open) close(); else { from.current = document.activeElement as HTMLElement; onOpen(true) } }}
      className={`nokey relative flex h-[26px] min-w-[26px] shrink-0 items-center justify-center gap-1.5 rounded-lg text-xs font-medium max-sm:before:absolute max-sm:before:-inset-2 ${label ? 'px-2' : ''} ${
        busy ? 'bg-violet-600 text-[#fff]' : failed ? 'bg-red-400/15 text-red-400' : `text-violet-400 hover:bg-violet-500/25 ${open ? 'bg-violet-500/25' : 'bg-violet-500/15'}`}`}>
      <Sparkles className={`h-3.5 w-3.5 ${busy ? 'animate-pulse' : ''}`} />{label && name}
    </button>
    {open && createPortal(
      <div ref={pop} data-star-window role="dialog" aria-label={tr('ui.helper.improve')} onMouseDown={e => e.stopPropagation()}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); close() }
          if (e.key === 'Enter' && e.target === input.current && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); press() }
        }}
        className="popover nokey anim-pop fixed z-[100] w-[328px] max-w-[calc(100vw-16px)] rounded-xl p-menu shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15"
        style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
        {said && <p role={failed ? 'alert' : 'status'} className={`line-clamp-3 break-words px-2 pb-1.5 pt-0.5 text-xs ${failed ? 'text-red-400' : 'text-zinc-400'}`}>{said}</p>}
        <div className="flex items-center gap-1.5">
          <input ref={input} value={words} onChange={e => onWords(e.target.value)} maxLength={1000} placeholder={hint} aria-label={tr('ui.helper.request_to_the_assistant')}
            className="h-[26px] min-w-0 flex-1 rounded-md bg-white/[0.06] px-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-500" />
          <Send small onClick={press} disabled={!can} title={tr('ui.helper.improve')} />
        </div>
      </div>, document.body)}
  </>
}

/**
 * The helper beside a text written for an agent. What it proposes stands
 * in the field's place against his text, and nothing is replaced until he accepts.
 *
 *   const h = useHelper({ orgId, field: 'skill', spot: `skill:${id}`, value, onChange, at: { skillId: id } })
 *   {h.offer ?? <MarkdownField … action={h.star} />}
 *
 * `spot` names the one text it stands at: another spot drops what was asked for the last one. `onSubtasks`: the field may
 * get subtasks with the text; it gives back how to take them away.
 */
interface State { spot: string; words: string; open?: boolean; asking?: boolean; offer?: { text: string; subtasks: string[] }; same?: boolean; error?: string }

/** What an accepted proposal replaced, until the page is reloaded: a panel closed and opened again still gives it back. */
const taken = new Map<string, { before: string; after: string; back?: () => void }>()

export function useHelper({ orgId, field, spot, value, onChange, at, onSubtasks }: {
  orgId?: string; field: Helped; spot: string; value: string; onChange: (v: string) => void; at: Around; onSubtasks?: (titles: string[]) => () => void
}): { star: ReactNode; offer: ReactNode } {
  const assistant = useAssistant(orgId)
  const [state, setState] = useState<State>({ spot, words: '' })
  if (state.spot !== spot) setState({ spot, words: '' })
  const s = state.spot === spot ? state : { spot, words: '' } as State
  const put = (patch: Partial<State>) => setState(x => x.spot === spot ? { ...x, ...patch } : x)
  const call = useRef<AbortController | null>(null), now = useRef(value), btn = useRef<HTMLButtonElement>(null), held = useRef(false)
  useEffect(() => { now.current = value })
  // he went to another text or away: nobody reads the answer, the paid call stops
  useEffect(() => () => call.current?.abort(), [spot])

  // the star he pressed from the keyboard is drawn again under the proposal: the cursor stays on it
  useLayoutEffect(() => { if (held.current) { held.current = false; btn.current?.focus({ preventScroll: true }) } }, [s.offer])

  const words = s.words.trim(), known = value.trim() || words || at.title?.trim() || at.parent?.trim() || at.agentId || at.skillId
  const press = async () => {
    if (s.asking || !known) return
    const c = call.current = new AbortController()
    put({ asking: true, error: undefined, same: false })
    try {
      // over a proposal the word is about the proposal, without one it is another try; what is shown stays a difference with his own text
      const r = await enrich(orgId, { field, text: words && s.offer ? s.offer.text : value, ask: words, at, subtasks: !!onSubtasks }, c.signal)
      const same = r.text.trim() === now.current.trim() && !r.subtasks.length
      held.current = document.activeElement === btn.current
      put({ asking: false, words: '', same, open: same, offer: same ? undefined : r })
    } catch (e) { if (!c.signal.aborted) put({ asking: false, open: true, error: (e as Error).message || tr('ui.helper.the_assistant_did_not_answer') }) }
  }
  const take = () => {
    if (!s.offer) return
    taken.set(spot, { before: value, after: s.offer.text, back: s.offer.subtasks.length ? onSubtasks?.(s.offer.subtasks) : undefined })
    onChange(s.offer.text); setState({ spot, words: '' })
  }
  const last = taken.get(spot), undo = last?.after === value && !s.offer ? last : undefined
  const back = () => { if (!undo) return; taken.delete(spot); undo.back?.(); onChange(undo.before) }

  const quiet = 'h-[26px] shrink-0 px-1 text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-40'
  const button = <Star ref={btn} open={!!s.open} onOpen={open => put({ open })} words={s.words} onWords={words => put({ words })} onPress={() => void press()}
    busy={s.asking} can={!!known} hint={value.trim() ? undefined : tr('ui.helper.what_should_it_be_about')} failed={!!s.error} said={said(s.error) ?? (s.same ? tr('ui.helper.nothing_to_change') : undefined)} label={s.offer && tr('ui.helper.again')} title={assistant?.label} />
  const star = (
    <div data-helper={field} className="nokey flex shrink-0 items-center gap-1.5">
      {undo && !s.asking && <button type="button" onMouseDown={e => e.preventDefault()} onClick={back} className={quiet}>{tr('ui.scheme_history.restore')}</button>}
      {button}
    </div>
  )
  const offer = s.offer && (
    <div data-offer={field} className="nokey rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/10">
      <div className="max-h-[45vh] overflow-y-auto py-2 text-sm leading-5" style={{ scrollbarGutter: 'auto' }}>
        {lineDiff(value, s.offer.text).map(([kind, text], i) => kind === 'same'
          ? <div key={i} className="whitespace-pre-wrap break-words pl-7 pr-3.5 text-zinc-300">{text || ' '}</div>
          : kind === 'del'
            ? <del key={i} className="relative block whitespace-pre-wrap break-words bg-red-400/[0.08] pl-7 pr-3.5 text-zinc-400 no-underline before:absolute before:left-3 before:text-red-400 before:content-['−']">{text || ' '}</del>
            : <ins key={i} className="relative block whitespace-pre-wrap break-words bg-emerald-400/[0.1] pl-7 pr-3.5 text-zinc-100 no-underline before:absolute before:left-3 before:text-emerald-400 before:content-['+']">{text || ' '}</ins>)}
        {s.offer.subtasks.length > 0 && <div className="mt-2 pl-7 pr-3.5 text-zinc-300">
          <div className="text-xs text-zinc-500">{tr('ui.helper.subtasks')}</div>
          {s.offer.subtasks.map((t, i) => <div key={i} className="relative break-words before:absolute before:-left-4 before:text-emerald-400 before:content-['+']">{t}</div>)}
        </div>}
      </div>
      <div data-helper={field} className="flex flex-wrap items-center gap-x-2 gap-y-1 p-1.5">
        <button type="button" onClick={take} disabled={s.asking} className="h-[26px] shrink-0 rounded-lg bg-violet-600 px-2.5 text-xs font-medium text-[#fff] hover:bg-violet-500 disabled:opacity-40">{tr('shared.runner.accept')}</button>
        <button type="button" onClick={() => setState({ spot, words: '' })} disabled={s.asking} className={quiet}>{tr('ui.helper.no_need')}</button>
        <div className="ml-auto">{button}</div>
      </div>
    </div>
  )
  return { star, offer }
}
