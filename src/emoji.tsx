import { tr } from './i18n'
import { forwardRef, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Search } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useDismiss, usePlacement } from './popover'

/**
 * Emoji as the user's own icons, picked as in Slack: search, categories, recently used
 *.
 * Data: emojibase-data (MIT), Russian names and tags plus Slack shortcodes, loaded after the first screen, or when the picker opens.
 */
type E = { u: string; label: string; tags: string; code: string; group: number }

const GROUPS: Array<[number, string, string]> = [
  [0, '😀', tr('ui.emoji.smileys')], [1, '👋', tr('ui.canvas.people')], [3, '🐱', tr('ui.emoji.nature')], [4, '🍎', tr('ui.emoji.food')], [5, '✈️', tr('ui.emoji.places')],
  [6, '⚽', tr('ui.emoji.activities')], [7, '💡', tr('ui.emoji.objects')], [8, '❤️', tr('ui.emoji.symbols')], [9, '🏁', tr('ui.emoji.flags')],
]

let cache: Promise<E[]> | null = null
function loadEmoji(): Promise<E[]> {
  cache ??= Promise.all([
    import('emojibase-data/ru/data.json').then(m => m.default as Array<{ emoji: string; label: string; tags?: string[]; group?: number; hexcode: string; order?: number; version: number }>),
    import('emojibase-data/en/shortcodes/iamcal.json').then(m => m.default as Record<string, string | string[]>),
  ]).then(([list, codes]) => list
    // Unicode 14 and older only: newer ones show as empty boxes in Windows and older macOS fonts
    .filter(x => x.group != null && x.group !== 2 && x.version <= 14)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(x => {
      const c = codes[x.hexcode]
      return { u: x.emoji, label: x.label, tags: (x.tags ?? []).join(' '), code: Array.isArray(c) ? c.join(' ') : c ?? '', group: x.group! }
    }))
  return cache
}

/** True when a stored icon value is an emoji rather than one of the built-in glyph keys. */
export const isEmoji = (v?: string) => !!v && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(v)

/** An emoji that can stand wherever a Lucide icon component is expected; sized from its h-* class or its tile. */
const made = new Map<string, LucideIcon>()
export function emojiIcon(e: string): LucideIcon {
  let C = made.get(e)
  if (!C) {
    C = forwardRef<HTMLSpanElement, { className?: string; style?: React.CSSProperties }>(({ className = '', style }, ref) => {
      const h = className.match(/(?:^|\s)h-(\d+(?:\.\d+)?)(?:\s|$)/)?.[1]
      return <span ref={ref} data-emoji="" aria-hidden className={`inline-grid shrink-0 place-items-center leading-none ${className}`}
        style={{ fontSize: h ? `${+h * 0.25 * 1.02}rem` : 'inherit', ...style }}>{e}</span>
    }) as unknown as LucideIcon
    ;(C as unknown as { isEmoji: boolean }).isEmoji = true
    made.set(e, C)
  }
  return C
}

const RECENT = 'emojiRecent'
const HEAD = 28, CELL = 32
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) ?? '[]') } catch { return [] } }

/** Warm the data while the browser is idle, so the picker opens instantly. */
export function preloadEmoji() {
  const go = () => { loadEmoji() }
  'requestIdleCallback' in window ? (window as unknown as { requestIdleCallback: (f: () => void) => void }).requestIdleCallback(go) : setTimeout(go, 1500)
}

/** The footer preview owns its own state, so hovering re-renders only it, never the 1 900-cell grid. */
function Preview({ bind }: { bind: (set: (e: E | null) => void) => void }) {
  const [e, setE] = useState<E | null>(null)
  useEffect(() => bind(setE), [bind])
  return e ? <>
    <span className="text-[24px] leading-none">{e.u}</span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-xs font-medium text-zinc-100">{e.label}</span>
      {e.code && <span className="block truncate text-xs text-zinc-500">:{e.code.split(' ')[0]}:</span>}
    </span>
  </> : <span className="flex-1 text-xs text-zinc-500">{tr('ui.emoji.choose_an_emoji')}</span>
}

const cellCls = 'grid h-8 w-8 place-items-center rounded-md text-[20px] leading-none hover:bg-white/10'
const Cells = ({ list, value }: { list: E[]; value?: string }) => <>{list.map(e =>
  <button key={e.u} data-u={e.u} title={e.label} className={value === e.u ? `${cellCls} bg-violet-500/25 ring-1 ring-violet-500` : cellCls}>{e.u}</button>)}</>

/**
 * The picker as a popover at any anchor. «Как было» resets to the automatic icon.
 * Fast by construction: data preloaded on idle, the grid is
 * windowed (only rows in view exist), clicks and hovers go by delegation, and the pane is solid, not a blurred material.
 */
export function EmojiPicker({ anchor, value, onChange, onClose }: {
  anchor: RefObject<HTMLElement | null> | DOMRect; value?: string; onChange: (v: string | undefined) => void; onClose: () => void
}) {
  const pop = useRef<HTMLDivElement>(null)
  const pos = usePlacement(true, anchor as never, pop, 340)
  useDismiss(true, onClose, 'current' in anchor ? [anchor as never, pop] : [pop])
  const [all, setAll] = useState<E[] | null>(null)
  const [q, setQ] = useState('')
  // focus once placed: a hidden (unplaced) input cannot take focus, so autoFocus would miss
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { if (pos.ready) search.current?.focus() }, [pos.ready])
  const grid = useRef<HTMLDivElement>(null)
  const setHover = useRef<(e: E | null) => void>(() => {})
  const bind = useMemo(() => (f: (e: E | null) => void) => { setHover.current = f }, [])
  useEffect(() => { let live = true; loadEmoji().then(d => { if (live) setAll(d) }); return () => { live = false } }, [])

  const byU = useMemo(() => new Map((all ?? []).map(e => [e.u, e])), [all])
  const found = useMemo(() => {
    if (!all || !q.trim()) return null
    const words = q.toLowerCase().replace(/:/g, '').split(/\s+/).filter(Boolean)
    return all.filter(e => { const hay = `${e.label} ${e.tags} ${e.code}`.toLowerCase(); return words.every(w => hay.includes(w)) }).slice(0, 180)
  }, [all, q])

  // a windowed grid: rows of 9 at fixed heights, only the rows in view are in the DOM
  //
  type Row = { y: number; h: number; head?: string; group?: number; cells?: E[] }
  const rows = useMemo(() => {
    const out: Row[] = []; let y = 0
    const section = (name: string, list: E[], group?: number) => {
      if (!list.length) return
      out.push({ y, h: HEAD, head: name, group }); y += HEAD
      for (let k = 0; k < list.length; k += 9) { out.push({ y, h: CELL, cells: list.slice(k, k + 9), group }); y += CELL }
    }
    if (!all) return { out, total: 0 }
    if (found) section(tr('ui.emoji.found'), found)
    else {
      section(tr('ui.emoji.recent'), recent().map(u => byU.get(u)).filter(Boolean) as E[], -1)
      for (const [g, , name] of GROUPS) section(name, all.filter(e => e.group === g), g)
    }
    return { out, total: y + 8 }
  }, [all, found, byU])
  const [top, setTop] = useState(0)
  useEffect(() => { grid.current?.scrollTo({ top: 0 }); setTop(0) }, [found])
  const VIEW = 264
  const shown = rows.out.filter(r => r.y + r.h > top - 64 && r.y < top + VIEW + 64)
  const current = [...rows.out].reverse().find(r => r.head && r.y <= top)

  const target = (ev: React.SyntheticEvent) => (ev.target as HTMLElement).closest<HTMLElement>('[data-u]')?.dataset.u
  const pick = (u: string) => {
    localStorage.setItem(RECENT, JSON.stringify([u, ...recent().filter(x => x !== u)].slice(0, 18)))
    onChange(u); onClose()
  }
  const jump = (g: number) => { const r = rows.out.find(x => x.head && x.group === g); if (r) grid.current?.scrollTo({ top: r.y }) }

  return createPortal(
    <div ref={pop} onMouseDown={e => e.stopPropagation()}
      className="popover anim-pop fixed z-[100] flex w-[340px] flex-col overflow-hidden rounded-xl shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
      <div className="flex items-center gap-2 px-3 py-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
        <input ref={search} data-voice="off" value={q} onChange={e => setQ(e.target.value)} placeholder={tr('ui.emoji.find_rocket_bug_rocket')}
          className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500" />
      </div>
      {!found && (
        <div className="flex items-center justify-between px-1.5 py-1">
          {GROUPS.map(([g, icon, name]) => (
            <button key={g} onClick={() => jump(g)} title={name} className="grid h-7 w-7 place-items-center rounded-md text-[15px] grayscale-[60%] hover:bg-white/10 hover:grayscale-0">{icon}</button>
          ))}
        </div>
      )}
      <div className="relative">
        {current && top > 0 && <div className="pointer-events-none absolute inset-x-0 top-0 z-[1] bg-[var(--sheet)] px-3 pb-1 pt-2 text-xs font-medium text-zinc-400">{current.head}</div>}
        <div ref={grid} className="h-[264px] overflow-y-auto overscroll-contain px-2" onScroll={e => setTop(e.currentTarget.scrollTop)}
          onClick={ev => { const u = target(ev); if (u) pick(u) }}
          onMouseOver={ev => { const u = target(ev); setHover.current(u ? byU.get(u) ?? null : null) }}>
          {!all ? <div className="grid h-full place-items-center text-xs text-zinc-500">{tr('ui.emoji.loading_emoji')}</div>
            : found && !found.length ? <div className="grid h-full place-items-center text-xs text-zinc-500">{tr('ui.multi_picker.nothing_found')}</div>
            : <div className="relative" style={{ height: rows.total }}>
                {shown.map(r => r.head
                  ? <div key={`h${r.y}`} className="absolute inset-x-0 px-1 pb-1 pt-2 text-xs font-medium text-zinc-400" style={{ top: r.y, height: r.h }}>{r.head}</div>
                  : <div key={`r${r.y}`} className="absolute inset-x-0 grid grid-cols-9" style={{ top: r.y, height: r.h }}><Cells list={r.cells!} value={value} /></div>)}
              </div>}
        </div>
      </div>
      <div className="flex h-11 items-center gap-2.5 px-3">
        <Preview bind={bind} />
        {value && <button onClick={() => { onChange(undefined); onClose() }} title={tr('ui.emoji.restore_the_default_icon')}
          className="h-7 shrink-0 rounded-md px-2 text-xs text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100">{tr('ui.emoji.remove_emoji')}</button>}
      </div>
    </div>,
    document.body,
  )
}

/**
 * Prettier defaults than generated glyphs for the things in Agents, Skills, Subscriptions and Secrets
 *: an emoji guessed from the name; the user can always pick another.
 */
const rule = (list: Array<[RegExp, string]>, fallback: string) => (...texts: string[]) => {
  for (const t of texts) { const hit = list.find(([re]) => re.test(t)); if (hit) return hit[1] }   // the name decides before the description
  return fallback
}
export const defaultAgentEmoji = rule([
  [/check|провер|review|qa|ревью/i, '🕵️'], [/research|ресёрч|ресерч|аналит/i, '🔭'], [/strateg|стратег|product|продукт/i, '🧭'],   // i18n: people name these themselves
  [/design|дизайн/i, '🎨'], [/market|маркет/i, '📣'], [/sonnet/i, '🛠️'], [/opus|dev|разраб|code|код/i, '🧑‍💻'],   // i18n: people name these themselves
  [/haiku|fast|быстр/i, '⚡'], [/ops|deploy|ship|выкат/i, '🚀'], [/write|текст|doc/i, '✍️'],   // i18n: people name these themselves
], '🤖')
export const defaultSkillEmoji = rule([
  [/spec/i, '📐'], [/check|review|провер/i, '✅'], [/ship|release|deploy/i, '🚀'], [/simplif|refactor|рефактор/i, '✂️'],   // i18n: people name these themselves
  [/test/i, '🧪'], [/research|market|рынок/i, '🔎'], [/interview|customer|клиент/i, '🎤'], [/pric|цен/i, '🏷️'],   // i18n: people name these themselves
  [/cohort|metric|ab-|analy/i, '📊'], [/design|ui/i, '🎨'], [/bug|fix/i, '🐞'], [/doc|write|prd/i, '📝'], [/security|secur/i, '🔒'],
  [/onboard|signup|paywall/i, '🚪'], [/churn/i, '🧲'], [/plan|task/i, '🗂️'], [/repro|воспроизв/i, '🔁'], [/triage|алерт|incident/i, '🚑'],   // i18n: people name these themselves
  [/launch|лендинг|запуск/i, '🎉'], [/competit|конкурент/i, '🥊'],   // i18n: people name these themselves
], '✨')
export const defaultSubEmoji = (provider: string, kind?: string) =>
  kind === 'api' ? '🔌' : ({ anthropic: '🟠', openai: '🟢', google: '🔵', openrouter: '🟣', xai: '⚫' } as Record<string, string>)[provider] ?? '💳'
export const defaultSecretEmoji = rule([
  [/github|git/i, '🐙'], [/stripe|pay|billing/i, '💳'], [/db|database|postgres|pg_|mysql|redis/i, '🗄️'], [/openai|anthropic|claude|llm|api_key/i, '🧠'],
  [/aws|gcp|azure|cloud|s3/i, '☁️'], [/slack|telegram|tg_|discord/i, '💬'], [/mail|smtp|sendgrid/i, '✉️'], [/sentry|log/i, '🚨'],
], '🔑')
