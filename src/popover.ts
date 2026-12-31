import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

const M = 8 // keep popovers this far from the window edges
/** `above`: over the anchor, their right edges together; below it only when there is no room. */
type Align = 'start' | 'center' | 'above'

/**
 * Where a popover goes next to its anchor: below it, or above when there is no room below;
 * always fully inside the window.
 */
export function place(anchor: DOMRect, w: number, h: number, align: Align = 'start') {
  const vw = window.innerWidth, vh = window.innerHeight
  let left = align === 'center' ? anchor.left + anchor.width / 2 - w / 2 : align === 'above' ? anchor.right - w : anchor.left
  left = Math.max(M, Math.min(left, vw - w - M))
  const below = anchor.bottom + 4, above = anchor.top - 4 - h
  const top = (align !== 'above' && below + h <= vh - M) || above < M ? Math.max(M, Math.min(below, vh - h - M)) : above
  return { left, top }
}

/** Positions a popover after it renders, using its real size. Over its anchor it also has `bottom`: held by it, a popover that grows later never covers the anchor. */
export function usePlacement(open: boolean, anchor: RefObject<HTMLElement | null> | DOMRect | null, pop: RefObject<HTMLElement | null>, minWidth = 0, align: Align = 'start') {
  const [pos, setPos] = useState<{ left: number; top: number; bottom?: number; width?: number; ready: boolean }>({ left: -9999, top: -9999, ready: false })
  useLayoutEffect(() => {
    if (!open) { setPos(p => ({ ...p, ready: false })); return }
    const r = anchor instanceof DOMRect ? anchor : anchor?.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.max(r.width, minWidth)
    const el = pop.current
    const h = el?.offsetHeight ?? 280, w = Math.max(el?.offsetWidth ?? width, width)
    const at = place(r, w, h, align)
    setPos({ ...at, bottom: at.top + h <= r.top ? window.innerHeight - at.top - h : undefined, width, ready: true })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return pos
}

/**
 * Closes a popover the way macOS menus close: a click outside, Escape, or when what is under it moves —
 * scrolling, wheel-zooming or panning the canvas, resizing the window
 *.
 */
/** Only one popover at a time: opening one closes the others. */
let openSeq = 0
export function useDismiss(open: boolean, close: () => void, inside: Array<RefObject<HTMLElement | null>>) {
  useEffect(() => {
    if (!open) return
    const me = ++openSeq
    window.dispatchEvent(new CustomEvent('popover:open', { detail: me }))
    const other = (e: Event) => { if ((e as CustomEvent).detail !== me) close() }
    window.addEventListener('popover:open', other)
    const isInside = (t: EventTarget | null) => inside.some(r => r.current?.contains(t as Node))
    const down = (e: MouseEvent) => { if (!isInside(e.target)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    const moved = (e: Event) => { if (!isInside(e.target)) close() }
    const gone = () => close()
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', key)
    window.addEventListener('wheel', moved, { capture: true, passive: true })
    window.addEventListener('scroll', moved, true)
    window.addEventListener('resize', gone)
    window.addEventListener('builder:viewport', gone)
    return () => {
      document.removeEventListener('mousedown', down, true)
      window.removeEventListener('popover:open', other)
      document.removeEventListener('keydown', key)
      window.removeEventListener('wheel', moved, { capture: true })
      window.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', gone)
      window.removeEventListener('builder:viewport', gone)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
}
