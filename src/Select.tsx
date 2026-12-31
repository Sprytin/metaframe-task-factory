import { tr } from './i18n'
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useDismiss, usePlacement } from './popover'
import { createPortal } from 'react-dom'
import { Check, ChevronsUpDown, Search } from 'lucide-react'

export type Option<T extends string> = { value: T; label: string; hint?: ReactNode; icon?: ReactNode; group?: string; off?: boolean }   // group: options in a row with the same one get its heading; off: shown grey, cannot be taken (the hint says why)

/**
 * Dark popover select. The list renders in a portal at fixed position, so it is not
 * clipped by canvas nodes or scroll containers. Search shows when there are many options.
 * Arrows, Home and End move, Enter takes, Escape closes the list alone and gives the focus back to the button.
 * `nokey`: on a canvas card Escape or Enter belongs to the list, the canvas would open the card's sheet on it.
 */
export function Select<T extends string>({
  value, options, onChange, placeholder = tr('ui.select.choose'), size = 'md', mono, className = '', allowEmpty, emptyIcon, variant = 'popup', footer, action, mark, search, wide,
}: {
  value: T | '' | undefined; options: Option<T>[]; onChange: (v: T | '') => void
  placeholder?: string; size?: 'sm' | 'md'; mono?: boolean; className?: string; allowEmpty?: string
  emptyIcon?: ReactNode
  /** under the list, for a setting that belongs to the choice; using it keeps the list open */
  footer?: ReactNode
  /** the last row: not a choice but a way to make a new one; it closes the list and gets the words searched for */
  action?: { label: string; icon?: ReactNode; onClick: (words: string) => void }
  /** a small sign after the value */
  mark?: ReactNode
  /** a search box with these words in it, however few the options are */
  search?: string
  /** the list is wider than its button: names with a word beside them */
  wide?: boolean
  /** popup: a macOS pop-up button; token: an inline Shortcuts-style parameter chip inside a sentence */
  variant?: 'popup' | 'token' | 'chip' | 'plain'
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hot, setHot] = useState(0)
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const cur = options.find(o => o.value === value)

  const pos = usePlacement(open, btn, list, wide ? 260 : 200)
  useDismiss(open, () => { setOpen(false); setQ('') }, [btn, list])

  const words = q.trim().toLowerCase()
  const shown = options.filter(o => !words || (o.label + ' ' + (o.hint ?? '')).toLowerCase().includes(words))
  // every row the keyboard walks over, «allowEmpty» first; a search is for a name, so that row steps aside
  const none = allowEmpty && !words ? 1 : 0, rows = none + shown.length + (action ? 1 : 0)
  const close = () => { setOpen(false); setQ(''); btn.current?.focus({ preventScroll: true }) }
  const pick = (v: T | '') => { if (options.find(o => o.value === v)?.off) return; onChange(v); close() }
  const act = () => { const words = q.trim(); close(); action?.onClick(words) }
  const searching = search !== undefined || options.length > 7
  // the list takes the keyboard once it is placed, starting from the chosen one
  useEffect(() => {
    if (!open || !pos.ready) return
    setHot(Math.max(0, none + options.findIndex(o => o.value === value)));
    (field.current ?? list.current)?.focus({ preventScroll: true })
  }, [open, pos.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) list.current?.querySelector('[data-hot]')?.scrollIntoView({ block: 'nearest' }) }, [open, hot])
  const key = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || footer && e.key !== 'Escape' && (e.target as HTMLElement).closest('[data-footer]')) return
    const to = { ArrowDown: (hot + 1) % rows, ArrowUp: (hot + rows - 1) % rows, ...(field.current ? {} : { Home: 0, End: rows - 1 }) }[e.key]
    if (to !== undefined) { e.preventDefault(); e.stopPropagation(); if (rows) setHot(to) }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (hot < none) pick(''); else if (shown[hot - none]) pick(shown[hot - none].value); else if (action) act() }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close() }
  }
  const row = (i: number) => ({ id: `${id}-${i}`, role: 'option', 'aria-selected': i === hot, 'data-hot': i === hot || undefined, onMouseMove: () => setHot(i) })
  const pad = size === 'sm' ? 'h-6 px-1.5 text-xs' : 'h-7 px-2.5 text-sm'

  const trigger = variant === 'chip' || variant === 'plain' ? (
    <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
      className={`nodrag nokey inline-flex h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors ${variant === 'chip' ? 'ring-[0.5px] ring-white/15' : ''} ${
        open ? 'bg-white/10' : 'hover:bg-white/[0.07]'} ${cur ? 'text-zinc-100' : 'text-zinc-500'} ${className}`}>
      {cur ? cur.icon : emptyIcon}
      <span className="truncate">{cur?.label ?? placeholder}</span>{mark}
    </button>
  ) : variant === 'token' ? (
    <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
      className={`nodrag nokey inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-px align-baseline text-xs font-medium transition-colors ${
        cur ? 'bg-white/[0.08] text-zinc-100 hover:bg-white/[0.13]' : 'text-zinc-500 outline outline-1 -outline-offset-1 outline-dashed outline-white/25 hover:bg-white/[0.07] hover:text-zinc-300'} ${
        open ? 'ring-2 ring-violet-500/70' : ''} ${className}`}>
      {cur?.icon && <span className="text-zinc-400">{cur.icon}</span>}
      <span className="truncate">{cur?.label ?? placeholder}</span>
    </button>
  ) : null

  return (
    <>
      {trigger ?? <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
        className={`nodrag nokey flex w-full items-center gap-2 rounded-full text-left transition-colors ${pad} ${
          open ? 'bg-white/10 ring-2 ring-violet-500/70' : 'bg-white/[0.06] ring-[0.5px] ring-white/10 hover:bg-white/[0.09]'} ${className}`}>
        {cur ? cur.icon : emptyIcon}
        <span className={`min-w-0 flex-1 truncate ${mono ? 'font-mono' : ''} ${cur ? 'text-zinc-100' : 'text-zinc-500'}`}>{cur?.label ?? placeholder}</span>{mark}
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
      </button>}
      {open && createPortal(
        <div ref={list} tabIndex={-1} onKeyDown={key} onMouseDown={e => e.stopPropagation()}
          className="popover nokey anim-pop fixed z-[100] overflow-hidden outline-none rounded-xl shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15"
          style={{ left: pos.left, top: pos.top, width: pos.width, visibility: pos.ready ? undefined : 'hidden' }}>
          {searching && (
            <div className="flex items-center gap-2 px-3 py-2">
              <Search className="h-3.5 w-3.5 text-zinc-500" />
              <input ref={field} data-voice="off" value={q} onChange={e => { setQ(e.target.value); setHot(0) }} placeholder={search ?? tr('ui.multi_picker.search')}
                role="combobox" aria-expanded aria-controls={id} aria-activedescendant={rows ? `${id}-${hot}` : undefined}
                className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600" />
            </div>
          )}
          <div id={id} role="listbox" className="max-h-72 overflow-y-auto p-menu">
            {none > 0 && (
              <button {...row(0)} tabIndex={-1} onClick={() => pick('')} className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-zinc-400 ${hot === 0 ? 'bg-white/[0.09]' : ''}`}>
                <span className="w-3.5 shrink-0" /><span className="truncate">{allowEmpty}</span>
              </button>
            )}
            {shown.map((o, i) => (<Fragment key={o.value}>
              {o.group && o.group !== shown[i - 1]?.group && <div role="presentation" className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-zinc-500">{o.group}</div>}
              <button {...row(none + i)} tabIndex={-1} aria-disabled={o.off || undefined} onClick={() => pick(o.value)}
                className={`group flex w-full items-center gap-2 rounded-md px-2 text-left text-sm ${o.off && o.hint ? 'py-1' : 'h-7'} ${o.off ? 'text-zinc-500' : 'text-zinc-100'} ${hot === none + i ? o.off ? 'bg-white/[0.04]' : 'bg-white/[0.09]' : ''}`}>
                <Check className={`h-3.5 w-3.5 shrink-0 text-zinc-200 ${o.value === value ? '' : 'invisible'}`} />
                {o.icon}
                {/* a grey row says why under its name: beside it the reason squeezed the name out */}
                <span className={`min-w-0 flex-1 truncate ${mono ? 'font-mono text-sm' : ''}`}>{o.label}{o.off && o.hint && <span className="block whitespace-normal text-xs">{o.hint}</span>}</span>
                {o.hint && !o.off && <span className="shrink-0 text-xs text-zinc-500/70">{o.hint}</span>}
              </button>
            </Fragment>))}
            {!shown.length && <div className="px-2 py-3 text-center text-xs text-zinc-600">{tr('ui.multi_picker.nothing_found')}</div>}
          </div>
          {action && <div className="border-t-[0.5px] border-white/10 p-menu">
            <button {...row(rows - 1)} tabIndex={-1} onClick={e => { e.stopPropagation(); act() }} className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-violet-400 ${hot === rows - 1 ? 'bg-white/[0.09]' : ''}`}>
              {action.icon}<span className="truncate">{action.label}</span>
            </button>
          </div>}
          {footer && <div data-footer className="border-t-[0.5px] border-white/10 p-menu">{footer}</div>}
        </div>,
        document.body,
      )}
    </>
  )
}
