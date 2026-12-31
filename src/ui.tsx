import { tr } from './i18n'
import { isValidElement, createContext, lazy, Suspense, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, Info, MoreHorizontal, PowerOff, Trash2 } from 'lucide-react'
import { useDismiss, usePlacement } from './popover'

/* Apple-like control styles: 28px controls, 6px radius, hairlines instead of boxes. */
/**
 * Controls are capsules: Liquid Glass draws buttons, selects,
 * segmented controls and single-line fields as capsules, which nest in any container; cards and sheets keep the radius scale.
 */
export const catalogItem = 'flex w-full gap-3 rounded-xl p-2.5 text-left'
export const input = 'w-full rounded-full bg-white/[0.06] px-2.5 py-1.5 text-sm text-zinc-100 outline-none ring-[0.5px] ring-white/10 placeholder:text-zinc-500 focus:ring-2 focus:ring-violet-500/70'
export const btnPrimary = 'inline-flex h-7 items-center gap-1.5 rounded-full bg-violet-600 px-3 text-sm font-medium text-[#fff] hover:bg-violet-500 disabled:opacity-40'
export const btnSecondary = 'inline-flex h-7 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm text-zinc-100 ring-[0.5px] ring-white/15 hover:bg-white/15 disabled:opacity-40'
export const btnPlain = 'inline-flex h-7 items-center gap-1.5 rounded-full px-2 text-sm text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
export const btnDanger = 'inline-flex h-7 items-center gap-1.5 rounded-full px-2 text-sm text-rose-400 hover:bg-rose-500/10'
/** A menu over the page and a line in it. */
export const popBox = 'popover anim-pop fixed z-[100] whitespace-nowrap rounded-xl p-menu shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15'
export const menuItem = 'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-white/[0.09]'
export const iconBtn = 'grid h-7 w-7 place-items-center rounded-full text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100'
/**
 * One look per role on every page: the head of a part of
 * a page, a card of a thing in it (an account, a pool, a machine, a secret, a cycle), the thing's name and the line under it.
 */
export const sectionTitle = 'text-xs font-semibold text-zinc-400'
export const itemCard = 'rounded-2xl bg-white/[0.04] ring-[0.5px] ring-white/[0.08]'
export const itemName = 'text-sm font-semibold text-zinc-50'
export const itemHint = 'text-xs text-zinc-500'
/** The head of a part of a page: its name, a line under it if it needs one, and its own action at the right. */
export function SectionHead({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-3 px-1">
      <div className="min-w-0 flex-1"><h2 className={sectionTitle}>{title}</h2>{hint && <p className={`mt-0.5 ${itemHint}`}>{hint}</p>}</div>
      {children}
    </div>
  )
}
/**
 * The one right sheet of the design system:
 * docked to the window's right edge and running off it, rounded on the leading side, 14 px short of top and bottom,
 * layered over the stage, travelling in from beyond the edge. Task, step inspector, project manager all use it.
 */
export const SHEET = 'float-pane sheet anim-sheet fixed bottom-3.5 right-0 top-3.5 z-50 flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-l-2xl bg-[var(--pane)]'
/** The window is at most this wide; 640 and less is a phone. */
export const useUpTo = (px: number) => {
  const q = matchMedia(`(max-width: ${px}px)`)
  return useSyncExternalStore(f => { q.addEventListener('change', f); return () => q.removeEventListener('change', f) }, () => q.matches)
}
/** A sheet that takes the whole screen of a phone. */
export const PHONE_FULL = 'max-sm:!inset-0 max-sm:!w-full max-sm:!max-w-none max-sm:!rounded-none'
/**
 * Of the open sheets the one opened last is on top. `of`: what it shows, another one raises it again; null: not a sheet now.
 * In the order they lie, numbered anew from 50 on each raise, so that however often they trade places they stay under the dialogs (90).
 */
const layers = new Map<string, { of: string; setZ: (z: number) => void }>()
function toTop(id: string, l: { of: string; setZ: (z: number) => void }) {
  layers.delete(id); layers.set(id, l)
  let z = 50
  for (const x of layers.values()) x.setZ(z++)
}
/** Asked for again while it is open: the sheet of this thing comes back on top. False when it is not open or is there already. */
export function raiseSheet(of: string) {
  const all = [...layers], i = all.findIndex(([, l]) => l.of === of)
  if (i < 0 || i === all.length - 1) return false
  toTop(...all[i])
  return true
}
export function useLayer(of: string | null = '') {
  const id = useId(), [z, setZ] = useState(50)
  useLayoutEffect(() => {
    if (of === null) return
    toTop(id, { of, setZ })
    return () => { layers.delete(id) }
  }, [id, of])
  return z
}
export function RightSheet({ width = 468, className = '', of, children }: { width?: 400 | 468; className?: string; of?: string; children: React.ReactNode }) {
  const zIndex = useLayer(of)
  return <aside style={{ zIndex }} className={`${SHEET} ${width === 400 ? 'w-[400px]' : 'w-[468px]'} ${className}`}>{children}</aside>
}

const GlassButton = lazy(() => import('./liquid-glass/glass-button'))
/**
 * The main action of a page in the window toolbar, in Liquid Glass.
 * The glass and its engine load on first use; until then, and for good without WebGL2, it is the plain btnPrimary.
 */
export function ToolbarPrimary({ icon, children, className = '', ...rest }: { icon: ReactNode; children: ReactNode; onClick: (e: MouseEvent) => void; title?: string; disabled?: boolean; className?: string; ref?: Ref<HTMLButtonElement> }) {
  const plain = <button type="button" {...rest} className={`${btnPrimary} [&_svg]:size-3.5 ${className}`}>{icon}{children}</button>
  return (
    <Suspense fallback={plain}>
      <GlassButton {...rest} size="sm" material="tinted" icon={icon} iconPosition="start"
        className={`!h-7 !gap-1.5 !px-3 !text-sm !font-medium bg-violet-600 text-[#fff] hover:bg-violet-500 ${className}`}>{children}</GlassButton>
    </Suspense>
  )
}

/** The window toolbar has a trailing slot; a page puts its actions there with <ToolbarItems>. */
export const ToolbarSlot = createContext<HTMLElement | null>(null)
export const ToolbarLeadSlot = createContext<HTMLElement | null>(null)
/** `lead` puts the items right after the page title instead (a page's own section switch). */
export function ToolbarItems({ children, lead }: { children: ReactNode; lead?: boolean }) {
  const trail = useContext(ToolbarSlot), head = useContext(ToolbarLeadSlot)
  const el = lead ? head : trail
  return el ? createPortal(children, el) : null
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs text-zinc-400">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-snug text-zinc-500">{hint}</span>}
    </label>
  )
}

/**
 * Segmented control: a recessed track and a raised thumb that slides to the chosen segment on a spring, as on iOS
 *. Transform and width only; nothing moves while idle.
 */
export function Segmented<T extends string>({ value, options, onChange, size = 'md' }: {
  value: T; options: Array<[T, string, string?]>; onChange: (v: T) => void; size?: 'sm' | 'md'
}) {
  const track = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ x: number; w: number; ready: boolean }>({ x: 0, w: 0, ready: false })
  const first = useRef(true)
  useLayoutEffect(() => {
    const t = track.current; if (!t) return
    const measure = () => {
      const b = t.querySelector<HTMLElement>(`[data-seg="${CSS.escape(value)}"]`)
      if (b) setThumb({ x: b.offsetLeft, w: b.offsetWidth, ready: true })
    }
    measure()
    const ro = new ResizeObserver(measure); ro.observe(t); return () => ro.disconnect()
  }, [value, options.length])
  useEffect(() => { if (thumb.ready) first.current = false }, [thumb.ready])
  return (
    <div ref={track} className="relative flex rounded-full bg-white/[0.07] p-segment">
      {thumb.ready && <span aria-hidden className="seg-thumb pointer-events-none absolute bottom-segment left-0 top-segment rounded-full bg-[var(--seg)] shadow-[0_1px_2px_rgba(0,0,0,.25)]"
        style={{ width: thumb.w, transform: `translateX(${thumb.x}px)`, transition: first.current ? 'none' : undefined }} />}
      {options.map(([v, label, sub]) => (
        <button key={v} type="button" data-seg={v} onClick={() => onChange(v)}
          className={`relative flex-1 whitespace-nowrap rounded-full px-2.5 transition-colors ${size === 'sm' ? 'h-[22px] text-xs' : sub ? 'py-1.5 text-sm' : 'h-6 text-sm'} ${
            v === value ? `text-zinc-50 ${thumb.ready ? '' : 'bg-[var(--seg)]'}` : 'text-zinc-400 hover:text-zinc-100'}`}>
          <div>{label}</div>
          {sub && <div className={`text-xs ${v === value ? 'text-zinc-400' : 'text-zinc-500'}`}>{sub}</div>}
        </button>
      ))}
    </div>
  )
}

/** macOS switch: accent when on. */
/** The one switch drawing; the button around it carries the click and the name. */
export function SwitchTrack({ on }: { on: boolean }) {
  return (
    <span className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${on ? 'bg-violet-600' : 'bg-white/15'}`}>
      <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-[#fff] shadow transition-all ${on ? 'left-[16px]' : 'left-[2px]'}`} />
    </span>
  )
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="flex items-center gap-2.5 text-sm text-zinc-200">
      <SwitchTrack on={on} />
      {label}
    </button>
  )
}

/** A colored rounded-square glyph tile, as in System Settings. */
/** corner: 'lg' where the tile sits in a card's corner, so the two corners are concentric */
export function Tile({ color, children, size = 20, corner = 'md' }: { color: string; children: ReactNode; size?: number; corner?: 'md' | 'lg' }) {
  // an emoji brings its own colours: it sits on a quiet tile instead of the coloured one
  const emoji = isValidElement(children) && !!(children.type as { isEmoji?: boolean }).isEmoji
  return (
    <span className={`grid shrink-0 place-items-center ${corner === 'lg' ? 'rounded-lg' : 'rounded-md'} text-[#fff] [&_svg]:h-[62%] [&_svg]:w-[62%] ${emoji ? 'bg-white/[0.08] ring-[0.5px] ring-white/10' : ''}`}
      style={{ width: size, height: size, background: emoji ? undefined : color, fontSize: Math.round(size * 0.66) }}>
      {children}
    </span>
  )
}

/** System Settings–style grouped list: rows separated by inset hairlines. */
export function SettingsGroup({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section>
      {title && <div className={`mb-2 px-1 ${sectionTitle}`}>{title}</div>}
      <div className="rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/[0.08] [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/[0.08]">{children}</div>
      {footer && <div className="mt-1.5 px-1 text-xs leading-snug text-zinc-500">{footer}</div>}
    </section>
  )
}

/** One settings row: label (and an optional hint) leading, control trailing. */
export function SettingsRow({ label, hint, children, block, lead }: { label: string; hint?: string; children?: ReactNode; block?: boolean; lead?: ReactNode }) {
  return (
    <div className={`mx-3 py-2.5 ${block ? 'space-y-2' : `flex items-center max-sm:flex-wrap max-sm:gap-y-2 ${lead ? 'gap-3' : 'gap-4'}`}`}>
      {lead}
      <div className={block ? '' : 'min-w-0 flex-1 max-sm:min-w-24'}>
        <div className="text-sm text-zinc-100 [overflow-wrap:anywhere]">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-snug text-zinc-500 [overflow-wrap:anywhere]">{hint}</div>}
      </div>
      {children && <div className={block ? '' : 'shrink-0 max-sm:max-w-full'}>{children}</div>}
    </div>
  )
}

/** macOS-style stepper: a number with − and + beside it. */
export function Stepper({ value, onChange, min = 1, max = 99 }: { value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  const btn = 'grid h-7 w-7 place-items-center text-zinc-300 hover:bg-white/10 disabled:opacity-30'
  return (
    <div className="inline-flex items-center overflow-hidden rounded-lg bg-white/[0.06] ring-[0.5px] ring-white/10">
      <button type="button" className={btn} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} aria-label={tr('ui.ui.less')}>−</button>
      <span className="w-10 text-center text-sm tabular-nums text-zinc-100">{value}</span>
      <button type="button" className={btn} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} aria-label={tr('ui.ui.more')}>+</button>
    </div>
  )
}

/**
 * A row or a card that is pressed anywhere and has buttons of its own cannot be a button. The first thing in it is this one,
 * over all of it: Tab stands on it, Enter presses it, and the press goes on to the row's own `onClick`.
 */
export const RowButton = ({ label, keys }: { label: string; keys?: string }) => <button type="button" data-row-button aria-label={label} aria-keyshortcuts={keys} className="row-button" />

/** A row's "⋯" menu: shows on hover, opens a small macOS menu. It stands beside the row's button, never in it. */
export function RowMenu({ items, className = '' }: { className?: string; items: Array<{ label: string; icon?: ReactNode; danger?: boolean; onClick: () => void }> }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const pos = usePlacement(open, btn, pop, 180)
  useDismiss(open, () => setOpen(false), [btn, pop])
  return (
    <>
      <button ref={btn} type="button" title={tr('ui.ui.actions')} aria-expanded={open}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
        className={`grid h-5 w-5 shrink-0 place-items-center rounded text-zinc-500 hover:bg-white/10 hover:text-zinc-100 ${open ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100'} ${className}`}>
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {open && createPortal(
        <div ref={pop} className={`${popBox} min-w-48`}
          style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
          {items.map(it => (
            <button key={it.label} onClick={e => { e.stopPropagation(); setOpen(false); it.onClick() }}
              className={`${menuItem} ${it.danger ? 'text-rose-400' : 'text-zinc-100'}`}>
              <span className="grid w-4 place-items-center [&>svg]:h-3.5 [&>svg]:w-3.5">{it.icon}</span>{it.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

/** An «i», or another sign, that keeps a service explanation out of the page: hover shows it with a mouse, a tap or Enter toggles it. */
export function InfoHint({ label, icon, look = 'rounded-full text-zinc-500 hover:text-zinc-200', children }: { label: string; icon?: ReactNode; look?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const hover = useRef(false)
  const id = useId()
  const pos = usePlacement(open, btn, pop, 0, 'center')
  useDismiss(open, () => setOpen(false), [btn, pop])
  const over = (on: boolean) => (e: PointerEvent) => { if (e.pointerType === 'mouse') { hover.current = on; setOpen(on) } }
  return (
    <>
      <button ref={btn} type="button" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
        onPointerEnter={over(true)} onPointerLeave={over(false)} onClick={() => setOpen(o => hover.current || !o)}
        onKeyDown={e => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}
        className={`relative grid h-5 w-5 shrink-0 place-items-center self-center after:absolute after:-inset-2.5 ${look}`}>
        {icon ?? <Info className="h-3.5 w-3.5" />}
      </button>
      {open && createPortal(
        <div ref={pop} id={id} role="tooltip" className="popover anim-pop fixed z-[100] w-72 max-w-[calc(100vw-16px)] rounded-xl px-3 py-2.5 text-xs leading-snug text-zinc-300 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
          style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>{children}</div>,
        document.body,
      )}
    </>
  )
}

/** macOS alert for destructive actions: what will be lost, then Cancel and the red action. */
export function ConfirmDialog({ title, text, action, icon, onConfirm, onClose }: { title: string; text: string; action: string; icon?: ReactNode; onConfirm: () => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-[90] grid anim-fade place-items-center scrim p-4" onMouseDown={onClose}>
      <div role="dialog" onMouseDown={e => e.stopPropagation()} className="anim-pop w-[300px] rounded-2xl bg-[var(--sheet)] p-5 text-center shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15">
        <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl bg-rose-500/15 text-rose-400 [&>svg]:h-5 [&>svg]:w-5">{icon ?? <Trash2 />}</div>
        <div className="text-base font-semibold text-zinc-50">{title}</div>
        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{text}</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button autoFocus onClick={onClose} className="h-8 rounded-lg bg-white/10 text-sm text-zinc-100 hover:bg-white/15">{tr('ui.pm_chat.cancel')}</button>
          <button onClick={() => { onConfirm(); onClose() }} className="h-8 rounded-lg bg-rose-600 text-sm font-medium text-[#fff] hover:bg-rose-500">{action}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** A small form over the page for a change that asks for something first: a password, a typed name. Its error stays in it. */
export function FormDialog({ title, text, action, danger, canSubmit = true, onSubmit, onClose, children }: {
  title: string; text?: ReactNode; action: string; danger?: boolean; canSubmit?: boolean; onSubmit: () => Promise<unknown>; onClose: () => void; children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-[90] grid anim-fade place-items-center scrim p-4" onMouseDown={onClose}>
      <form role="dialog" aria-label={title} onMouseDown={e => e.stopPropagation()} className="anim-pop w-full max-w-[360px] rounded-2xl bg-[var(--sheet)] p-5 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
        onSubmit={async e => { e.preventDefault(); if (busy || !canSubmit) return; setBusy(true); setErr(''); try { await onSubmit(); onClose() } catch (x) { setErr((x as Error).message); setBusy(false) } }}>
        <div className="text-base font-semibold text-zinc-50">{title}</div>
        {text && <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{text}</p>}
        <div className="mt-4 space-y-3">{children}</div>
        {err && <div role="alert" className="mt-3 text-sm text-rose-400">{err}</div>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnSecondary}>{tr('ui.pm_chat.cancel')}</button>
          <button disabled={busy || !canSubmit} className={danger ? `${btnPrimary} !bg-rose-600 hover:!bg-rose-500` : btnPrimary}>{action}</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

/** Copies text; over plain http (a phone on the local network) the clipboard API is missing, so it goes through a selection. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* below */ }
  const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'
  document.body.append(t); t.select()
  try { return document.execCommand('copy') } catch { return false } finally { t.remove() }
}

/** A command for the person's terminal: a press copies it. */
export function Command({ text, phone = true }: { text: string; phone?: boolean }) {
  const [copied, setCopied] = useState(false)
  return <div className="flex items-center gap-2 rounded-xl bg-black/30 p-1.5 pl-3"><code data-command title={text} className="min-w-0 flex-1 select-all truncate font-mono text-xs text-zinc-200">{text || '…'}</code>
    <button type="button" disabled={!text} aria-label={tr('ui.runtimes.copy')} onClick={() => void copyText(text).then(setCopied)} className={btnPrimary}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{phone && <span className="max-sm:hidden">{copied ? tr('ui.runtimes.copied') : tr('ui.runtimes.copy')}</span>}</button></div>
}

/**
 * A number that runs to its new value instead of jumping (pending list, 2026-12-10): 420 ms, eased, only when it changes;
 * the first value shows at once, and reduced motion jumps.
 */
export function Num({ value, format = n => String(Math.round(n)) }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const a = from.current, b = value
    if (a === b || matchMedia('(prefers-reduced-motion: reduce)').matches) { from.current = b; setShown(b); return }
    const t0 = performance.now(); let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 420), e = 1 - (1 - k) ** 3
      const v = a + (b - a) * e; from.current = v; setShown(v)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{format(shown)}</>
}

/** How many tasks wait for the one looking: a pill at a row's right, or solid at the corner of an icon. Nothing waits, nothing is drawn. */
export const WaitCount = ({ n, corner }: { n: number; corner?: boolean }) => n > 0 ? (
  <span title={tr('ui.ui.waiting_for_your_decision', { n })} data-wait-count className={`grid shrink-0 place-items-center rounded-full font-semibold tabular-nums ${corner
    ? 'absolute right-0 top-0 h-3.5 min-w-3.5 bg-amber-400 px-1 text-[10px] leading-none text-black' : 'h-4 min-w-4 bg-amber-400/15 px-1 text-[11px] leading-none text-amber-300'}`}>{n > 99 ? '99+' : n}</span>
) : null

/**
 * The mark of a switched-off step, the same on the board, the list and the scheme: a plain «Выключен» pill, never dimmed itself.
 */
export function OffBadge() {
  return <span className="off-badge inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium"><PowerOff className="h-3 w-3" />{tr('ui.ui.off')}</span>
}
