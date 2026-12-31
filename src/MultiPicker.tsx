import { tr } from './i18n'
import { useRef, useState } from 'react'
import { useDismiss, usePlacement } from './popover'
import { createPortal } from 'react-dom'
import { Check, Plus, Search, X } from 'lucide-react'

/**
 * Shows only what is chosen, as removable tokens, plus an "Добавить" button that opens a searchable checklist.
 * Replaces walls of every-possible-option chips.
 */
export function MultiPicker({ all, value, onChange, addLabel = tr('ui.multi_picker.add'), empty = tr('ui.multi_picker.nothing_chosen'), hints }: {
  all: string[]; value: string[]; onChange: (v: string[]) => void; addLabel?: string; empty?: string
  hints?: Record<string, string>
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const items = [...new Set([...all, ...value])]
  const shown = items.filter(x => !q || (x + ' ' + (hints?.[x] ?? '')).toLowerCase().includes(q.toLowerCase()))
  const toggle = (x: string) => onChange(value.includes(x) ? value.filter(v => v !== x) : [...value, x])

  const pos = usePlacement(open, btn, list, 288)
  useDismiss(open, () => { setOpen(false); setQ('') }, [btn, list])

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map(x => (
        <span key={x} className="group inline-flex h-6 items-center gap-1 rounded-md bg-white/[0.08] pl-2 pr-1 text-xs text-zinc-200">
          {x}
          <button onClick={() => toggle(x)} title={tr('ui.account.remove')} className="grid h-4 w-4 place-items-center rounded text-zinc-500 hover:bg-white/10 hover:text-zinc-100">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      {!value.length && <span className="text-xs text-zinc-500">{empty}</span>}
      <button ref={btn} onClick={() => setOpen(o => !o)}
        className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-violet-400 hover:bg-violet-500/10">
        <Plus className="h-3 w-3" /> {addLabel}
      </button>
      {open && createPortal(
        <div ref={list} className="popover anim-pop fixed z-[100] w-72 overflow-hidden rounded-xl shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15" style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
          <div className="flex items-center gap-2 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-zinc-500" />
            <input autoFocus data-voice="off" value={q} onChange={e => setQ(e.target.value)} placeholder={tr('ui.multi_picker.search')}
              className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500" />
          </div>
          <div className="max-h-72 overflow-y-auto p-menu">
            {shown.map(x => (
              <button key={x} onClick={() => toggle(x)} className="group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-white/[0.09]">
                <Check className={`h-3.5 w-3.5 shrink-0 text-zinc-200 ${value.includes(x) ? '' : 'invisible'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-zinc-100">{x}</span>
                  {hints?.[x] && <span className="block truncate text-xs text-zinc-500">{hints[x]}</span>}
                </span>
              </button>
            ))}
            {!shown.length && <div className="px-2 py-3 text-center text-xs text-zinc-500">{tr('ui.multi_picker.nothing_found')}</div>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
