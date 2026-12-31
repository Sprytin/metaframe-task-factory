import { tr } from './i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Marked } from 'marked'
import { Code2, Eye } from 'lucide-react'
import { TokenCount } from './tokens'
import { caughtUp, onFed } from './sync'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
/** GitHub-flavoured markdown; raw HTML is shown as text and only web, mail and the app's own #/ links are kept, so a description cannot run code. */
const md = new Marked({ gfm: true, breaks: true }, {
  renderer: {
    html: ({ text }) => esc(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens)
      if (/^#\/(task|cycle|open)\/[\p{L}\p{N}_/-]+$/u.test(href)) return `<a href="${esc(href)}">${label}</a>`
      return /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noreferrer noopener">${label}</a>` : label
    },
    image: ({ text }) => esc(text),
  },
})

export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  const html = useMemo(() => md.parse(text, { async: false }) as string, [text])
  return <div className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />
}

/**
 * A markdown description field: grows with its text (no inner scrollbar, no resize grip), padded,
 * with a code / preview switch (the bare field with a native grip looked bad).
 */
export function MarkdownField({ value, onChange, placeholder, label, autoFocus, onDone, minRows = 3, action, saved, calm }: {
  value: string; onChange: (v: string) => void; placeholder?: string; label?: string; autoFocus?: boolean; onDone?: (back?: boolean) => void; minRows?: number; action?: ReactNode
  /** The text in the local cache this moment, for a field saved as it is typed; undefined: not to be taken now. */
  saved?: () => Promise<string | undefined>
  /** `onChange` hears of the text when he pauses or leaves, not on every key: for a page that is heavy to redraw. It has to keep the text at once. */
  calm?: boolean
}) {
  // no «Маркдаун» label; the token count sits in the field's own footer
  const [preview, setPreview] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // while he types the field shows his own words: `value` may come back late from the database, and an older one would take
  // letters away and throw the caret to the end
  const [own, setOwn] = useState<string>(), shown = own ?? value
  const passed = useRef(new Set<string>())   // what the field has shown since he began: any other `value` is a new text from outside («Вернуть»)
  const held = useRef<{ timer: number; save: () => void }>(undefined)   // typed and not handed on yet
  const hand = () => { const h = held.current; if (!h) return; held.current = undefined; clearTimeout(h.timer); h.save() }
  const hold = (save: () => void) => { clearTimeout(held.current?.timer); held.current = { save, timer: window.setTimeout(hand, 500) } }
  useEffect(() => { addEventListener('pagehide', hand); return () => { removeEventListener('pagehide', hand); hand() } }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (held.current) passed.current.add(value); else if (own !== undefined && !passed.current.has(value)) setOwn(undefined) }, [value, own])
  // one of those texts may also be someone's: they put the older one back. Once all of his own has come back, the cache decides
  const read = useRef(saved); useEffect(() => { read.current = saved })
  useEffect(() => {
    if (own === undefined || !read.current) return
    let on = true
    const look = async () => {
      if (held.current || !caughtUp()) return
      const text = await read.current?.()
      if (on && text !== undefined && text !== own && !held.current && caughtUp()) { passed.current.add(text); setOwn(text) }
    }
    const off = onFed(() => void look()); void look()
    return () => { on = false; off() }
  }, [own])
  const free = () => { hand(); passed.current.clear(); setOwn(undefined) }
  // measured at its smallest, with its box held as tall as it was: a page that got shorter for a moment would lose its scroll
  const fit = () => {
    const el = ref.current, box = el?.parentElement; if (!el || !box) return
    const min = box.style.minHeight; box.style.minHeight = `${box.offsetHeight}px`
    el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; box.style.minHeight = min
  }
  useLayoutEffect(fit, [shown, preview])
  // another width wraps the text otherwise, and a field drawn on a hidden page has none until it is shown
  useEffect(() => {
    const el = ref.current; if (!el) return
    let w = el.clientWidth
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit() } }); ro.observe(el); return () => ro.disconnect()
  }, [preview])
  useEffect(() => { if (autoFocus) { const el = ref.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length) } }, [autoFocus])
  return (
    <div className="relative rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/10 focus-within:ring-2 focus-within:ring-violet-500/60" onPointerDownCapture={hand}
      onBlur={e => { const to = e.relatedTarget as Element | null; if (onDone && !e.currentTarget.contains(to) && !to?.closest('[data-star-window]')) onDone() }}>
      {preview
        ? <div className="py-3 pl-3.5 pr-[84px]" style={{ minHeight: minRows * 20 + 24 }}>{value.trim() ? <Markdown text={value} /> : <span className="text-sm text-zinc-500">{tr('ui.agent_context.empty')}</span>}</div>
        : <textarea ref={ref} rows={minRows} value={shown} placeholder={placeholder} aria-label={label} spellCheck={false}
            onChange={e => { if (document.activeElement === e.target) { passed.current.add(value).add(e.target.value); setOwn(e.target.value) } const v = e.target.value; if (calm) hold(() => onChange(v)); else onChange(v) }} onBlur={free}
            onKeyDown={e => { if (e.key === 'Escape' && onDone) { e.stopPropagation(); clearTimeout(held.current?.timer); held.current = undefined; onDone(true) } }}
            className="block w-full resize-none overflow-hidden bg-transparent py-3 pl-3.5 pr-[84px] text-sm text-zinc-200 outline-none placeholder:text-zinc-500" />}
      {/* code / preview as an icon segmented control in the top-right corner; after the text in the
          order of Tab, so Tab from the title lands in the text */}
      <div className="absolute right-2 top-2 z-10 flex rounded-lg bg-white/[0.06] p-0.5 ring-[0.5px] ring-white/10">
        {([[false, Code2, tr('ui.markdown.code')], [true, Eye, tr('ui.markdown.preview')]] as const).map(([v, I, t]) => (
          <button key={t} type="button" title={t} onMouseDown={e => e.preventDefault()} onClick={() => { free(); setPreview(v) }}
            className={`grid h-6 w-7 place-items-center rounded-md ${preview === v ? 'bg-white/[0.14] text-zinc-50' : 'text-zinc-500 hover:text-zinc-200'}`}>
            <I className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2 p-1.5 pl-3.5 text-xs text-zinc-500">
        <TokenCount text={shown} /><span className="flex-1" />
        {action}
      </div>
    </div>
  )
}
