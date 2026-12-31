import { tr } from './i18n'
import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Face } from './who'
import type { Addressee, Person } from './people'

/**
 * A message field where «@» offers the organization's people and agents by name, as in Slack: a person's name has a
 * space in it, so it is picked, not guessed. Arrows move, Enter or Tab takes, Escape closes the list only.
 */
export function MentionBox({ value, onChange, onSend, onEscape, who, people, placeholder, className, ref }: {
  value: string; onChange: (v: string) => void; onSend: () => void; onEscape?: () => void
  who: Addressee[]; people: Person[]; placeholder: string; className: string; ref?: Ref<HTMLTextAreaElement>
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(ref, () => box.current!, [])
  const [at, setAt] = useState<{ from: number; q: string } | null>(null)   // the «@…» being typed
  const [hot, setHot] = useState(0)
  const caret = useRef<number | null>(null)
  const list = at ? who.filter(w => { const n = w.name.toLowerCase(); return n.startsWith(at.q) || !at.q.includes(' ') && n.split(/[\s._-]+/).some(p => p.startsWith(at.q)) }).slice(0, 8) : []

  const look = () => {
    const el = box.current; if (!el) return
    const m = el.selectionStart === el.selectionEnd ? /(?:^|[\s(«"])@([^@\n]{0,60})$/.exec(el.value.slice(0, el.selectionStart)) : null   // i18n: an opening quote
    setAt(m ? { from: el.selectionStart - m[1].length - 1, q: m[1].toLowerCase() } : null); setHot(0)
  }
  const take = (w: Addressee) => {
    if (!at) return
    const head = `${value.slice(0, at.from)}@${w.name} `
    caret.current = head.length
    onChange(head + value.slice(at.from + 1 + at.q.length).replace(/^ /, '')); setAt(null)
  }
  // the caret goes right after the name that was put in
  useLayoutEffect(() => { if (caret.current !== null) { box.current?.focus(); box.current?.setSelectionRange(caret.current, caret.current); caret.current = null } }, [value])

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if (list.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHot(h => (h + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); take(list[hot] ?? list[0]); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAt(null); return }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend() }
    if (e.key === 'Escape' && onEscape) { e.stopPropagation(); onEscape() }
  }
  const r = list.length ? box.current?.getBoundingClientRect() : undefined
  const tall = list.length * 28 + 8, above = !!r && r.top > tall + 16
  return <>
    <textarea ref={box} rows={1} value={value} placeholder={placeholder} className={className} onKeyDown={key} onBlur={() => setAt(null)}
      onChange={e => { onChange(e.target.value); look() }} onSelect={look} aria-autocomplete="list" />
    {r && createPortal(
      <div role="listbox" aria-label={tr('ui.mention_box.to')} className="popover anim-pop fixed z-[100] w-64 rounded-xl p-menu shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15"
        style={{ left: Math.max(8, Math.min(r.left, innerWidth - 264)), ...(above ? { bottom: innerHeight - r.top + 8 } : { top: r.bottom + 8 }) }}>
        {list.map((w, i) => (
          <button key={w.ref} role="option" aria-selected={i === hot} type="button" onMouseDown={e => { e.preventDefault(); take(w) }} onMouseMove={() => setHot(i)}
            className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-zinc-100 ${i === hot ? 'bg-white/[0.09]' : ''}`}>
            <Face who={w.ref} people={people} size={18} /><span className="min-w-0 flex-1 truncate">{w.name}</span>
          </button>
        ))}
      </div>, document.body)}
  </>
}
