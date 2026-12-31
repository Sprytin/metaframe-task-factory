/**
 * Carrying a task by hand: the element itself follows the pointer, no copy and no placeholder; its old place closes up
 * and the place it would land opens, the neighbours sliding apart. Everything moves by transform only, so nothing reflows
 * while carrying; the data changes once, on release, after the element has glided into its slot.
 *
 * Zones are containers marked data-drop (the step id) whose direct children matching `item` are the movable elements.
 */
interface Opts {
  root: HTMLElement
  item: string                                  // selector of movable children inside a zone
  gap: number                                   // vertical space between items, px
  scroller?: HTMLElement | null                 // auto-scrolled near its edges
  axis?: 'x' | 'y'                              // auto-scroll direction
  onZone?: (zone: HTMLElement | null) => void   // the zone under the pointer changed
  onDrop: (stepId: string, index: number) => Promise<unknown> | void
  hold?: boolean                                // a finger holds it first: one that moves at once scrolls the page
  onRelease?: () => void                        // released after carrying, before the click that follows
  line?: Line                                   // its own zone is a queue: there it lands among these, not over the whole zone
}
/**
 * A queue inside the carried element's own zone. `list`: everything there that gives way, in order, nested or not,
 * the carried one too; it lands at `from`…`to` among the others. Over its own place it stays; with `up` below it too.
 * onSlot: the place opened for it, from the top of the zone.
 */
export interface Line { list: () => HTMLElement[]; from: number; to: number; up?: boolean; onSlot: (slot: { index: number; top: number; height: number } | null) => void
}

const EASE = 'transform 200ms cubic-bezier(.2,.8,.2,1)'

export function carry(e: { clientX: number; clientY: number; button: number; pointerType: string }, el: HTMLElement, o: Opts) {
  if (e.button !== 0) return
  const sx = e.clientX, sy = e.clientY
  let started = false, x = sx, y = sy, raf = 0
  let zones: HTMLElement[] = [], items = new Map<HTMLElement, HTMLElement[]>(), rects = new Map<HTMLElement, DOMRect>()
  let r0: DOMRect, h = 0, home: HTMLElement | null = null, sl0 = 0, st0 = 0
  let target: HTMLElement | null = null, index = -1, stays = false, zone0 = 0

  const scroll = () => ({ dx: (o.scroller?.scrollLeft ?? 0) - sl0, dy: (o.scroller?.scrollTop ?? 0) - st0 })
  // where an item sits once the carried one has left its place (start-of-drag coordinates)
  const topOf = (z: HTMLElement, it: HTMLElement) => rects.get(it)!.top - (z === home && isAfter(it) ? h + o.gap : 0)
  const isAfter = (it: HTMLElement) => !!(el.compareDocumentPosition(it) & Node.DOCUMENT_POSITION_FOLLOWING)
  const others = (z: HTMLElement) => (items.get(z) ?? []).filter(it => it !== el)

  const zoneAt = () => {
    const hit = document.elementFromPoint(x, y)?.closest('[data-drop]') as HTMLElement | null
    return hit && o.root.contains(hit) ? hit : null
  }
  const indexIn = (z: HTMLElement) => {
    const py = y + scroll().dy
    return others(z).filter(it => topOf(z, it) + rects.get(it)!.height / 2 < py).length
  }
  const inLine = () => {
    const py = y + scroll().dy
    stays = py >= r0.top && (!!o.line!.up || py <= r0.bottom)
    return stays ? o.line!.list().indexOf(el) : Math.max(o.line!.from, Math.min(o.line!.to, indexIn(home!)))
  }
  // the top of the place opened in a zone (start-of-drag coordinates)
  const slotTop = (list: HTMLElement[]) => index < list.length ? topOf(target!, list[index]) : topOf(target!, list[list.length - 1]) + rects.get(list[list.length - 1])!.height + o.gap
  const layout = () => {
    for (const z of zones) others(z).forEach((it, i) => {
      const dy = (z === home && isAfter(it) ? -(h + o.gap) : 0) + (z === target && i >= index ? h + o.gap : 0)
      const t = dy ? `translate3d(0, ${dy}px, 0)` : ''
      if (it.style.transform !== t) it.style.transform = t
    })
  }
  const place = () => {
    const s = scroll()
    el.style.transform = `translate3d(${x - sx + s.dx}px, ${y - sy + s.dy}px, 0)`
  }
  const hover = () => {
    const z = zoneAt(), zi = z && items.has(z) ? z : null
    const own = !!o.line && zi === home, was = stays
    if (!own) stays = false
    const i = !zi ? -1 : own ? inLine() : indexIn(zi)
    if (zi !== target || i !== index || was !== stays) {
      target = zi; index = i; layout()
      const list = own ? others(home!) : []
      o.line?.onSlot(own && !stays ? { index, top: (list.length ? slotTop(list) : r0.top) - zone0, height: h } : null)
    }
    o.onZone?.(own ? null : z)
  }
  const edge = () => {
    if (!o.scroller) return
    const b = o.scroller.getBoundingClientRect()
    const v = o.axis === 'y' ? (y < b.top + 60 ? -12 : y > b.bottom - 60 ? 12 : 0) : (x < b.left + 70 ? -14 : x > b.right - 70 ? 14 : 0)
    if (v) { if (o.axis === 'y') o.scroller.scrollTop += v; else o.scroller.scrollLeft += v; place(); hover() }
    raf = requestAnimationFrame(edge)
  }
  const begin = () => {
    started = true
    sl0 = o.scroller?.scrollLeft ?? 0; st0 = o.scroller?.scrollTop ?? 0
    r0 = el.getBoundingClientRect(); h = r0.height
    zones = [...o.root.querySelectorAll<HTMLElement>('[data-drop]')]
    for (const z of zones) {
      const list = [...z.children].filter(c => (c as HTMLElement).matches(o.item)) as HTMLElement[]
      if (list.length || z.dataset.key && !z.dataset.key.startsWith('end:')) items.set(z, list)
      list.forEach(it => rects.set(it, it.getBoundingClientRect()))
      if (list.includes(el)) home = z
    }
    if (o.line && (home = el.closest<HTMLElement>('[data-drop]'))) {
      const list = o.line.list()
      items.set(home, list); list.forEach(it => rects.set(it, it.getBoundingClientRect())); zone0 = home.getBoundingClientRect().top
    }
    for (const list of items.values()) list.forEach(it => { if (it !== el) it.style.transition = EASE })
    el.classList.add('carried'); el.style.transition = 'none'
    document.body.classList.add('carrying')
    raf = requestAnimationFrame(edge)
  }
  const move = (ev: PointerEvent) => {
    x = ev.clientX; y = ev.clientY
    if (!started) { if (Math.hypot(x - sx, y - sy) < 5) return; if (held) return off(); begin() }
    place(); hover()
  }
  const reset = () => {
    for (const list of items.values()) list.forEach(it => { it.style.transition = 'none'; it.style.transform = '' })
    el.classList.remove('carried'); el.style.transition = ''; el.style.transform = ''
    requestAnimationFrame(() => { for (const list of items.values()) list.forEach(it => { it.style.transition = '' }) })
  }
  const held = o.hold && e.pointerType === 'touch' ? setTimeout(begin, HOLD) : undefined
  const off = () => { clearTimeout(held); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up) }
  const up = async () => {
    off()
    cancelAnimationFrame(raf); document.body.classList.remove('carrying'); o.onZone?.(null)
    if (!started) return
    o.onRelease?.(); o.line?.onSlot(null)
    const z = zoneAt(), step = z?.dataset.drop
    if (!step) {                                     // dropped nowhere: glide home
      target = null; index = -1; layout()
      el.style.transition = EASE; el.style.transform = ''
      setTimeout(reset, 220); return
    }
    // glide into the opened slot, then change the data, then drop the transforms once the new order is drawn
    if (target) {
      const list = others(target), s = scroll(), own = o.line && target === home
      const top = list.length ? slotTop(list) : own ? r0.top : target.getBoundingClientRect().top + s.dy + 4
      const left = own ? r0.left : list.length ? rects.get(list[0])!.left : target.getBoundingClientRect().left + s.dx + 8
      el.style.transition = EASE
      el.style.transform = `translate3d(${left - r0.left}px, ${top - r0.top}px, 0)`
      el.classList.remove('carried'); el.classList.add('settling')
      await new Promise(r => setTimeout(r, 200))
    }
    const at = target ? index : Number.MAX_SAFE_INTEGER
    if (!stays) await o.onDrop(step, at)
    // hold every transform until the new order is in the DOM, then drop them all in the same frame, before it paints:
    // a fixed delay let a frame of the old order through, the flip on release
    // moved to another column, React drops this node and mounts a new one in place: that counts as landed too (waiting
    // for this node held the old transforms on a re-laid board for 800 ms, the jump between columns)
    const landed = () => { if (!el.isConnected || stays) return true; if (o.line && target === home) return o.line.list().indexOf(el) === index; const z = el.parentElement; if (!z || (target && z !== target)) return false
      return !target || [...z.children].filter(c => (c as HTMLElement).matches(o.item)).indexOf(el) === index }
    // a mutation observer fires right after React moves the node, before anything paints; the frame loop is the fallback
    await new Promise<void>(res => {
      let done = false
      const finish = () => { if (done) return; done = true; mo.disconnect(); el.classList.remove('settling'); reset(); res() }
      const mo = new MutationObserver(() => { if (landed()) finish() })
      for (const z of new Set([home, target, el.parentElement].filter(Boolean) as HTMLElement[])) mo.observe(z, { childList: true })
      mo.observe(o.root, { childList: true, subtree: true })
      const t0 = performance.now(); const tick = () => { if (done) return; if (landed() || performance.now() - t0 > 800) finish(); else requestAnimationFrame(tick) }
      tick()
    })
  }
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up)
}

const HOLD = 450   // ms: a held finger, as for a name (Editable.tsx)

/**
 * Carrying a whole column of the board by its head: every [data-cols] row under `root` has a cell of it, and they move as
 * one, sideways only. A mouse picks it up by moving, a finger by holding: a finger that moves at once scrolls the board.
 */
export function carryColumn(e: { clientX: number; clientY: number; button: number; pointerType: string }, root: HTMLElement, from: number,
  o: { gap: number; scroller: HTMLElement; onDrop: (to: number) => unknown }) {
  if (e.button !== 0 || root.querySelector('.col-carried')) return
  const touch = e.pointerType === 'touch', sx = e.clientX, sy = e.clientY
  let on = false, x = sx, raf = 0, to = from, scroll0 = 0
  let head: Element | undefined, cols: HTMLElement[][] = [], at: DOMRect[] = []
  const shift = (i: number, dx: number) => { for (const c of cols[i]) c.style.transform = dx ? `translate3d(${dx}px, 0, 0)` : '' }

  const place = () => {
    const last = at[at.length - 1], me = at[from]
    const dx = Math.max(at[0].left - me.left, Math.min(x - sx + o.scroller.scrollLeft - scroll0, last.right - me.right))
    shift(from, dx)
    // a neighbour gives way once the carried edge passes its middle, so a wide column and a narrow one pass each other alike
    const past = (r: DOMRect, i: number) => i > from ? me.right + dx > r.left + r.width / 2 : me.left + dx < r.left + r.width / 2
    const now = from + at.filter((r, i) => i > from && past(r, i)).length - at.filter((r, i) => i < from && past(r, i)).length
    if (now === to) return
    to = now
    const room = me.width + o.gap
    at.forEach((_, i) => { if (i !== from) shift(i, i > from && i <= to ? -room : i < from && i >= to ? room : 0) })
  }
  const edge = () => {
    const b = o.scroller.getBoundingClientRect()
    // only towards where it is carried: a column picked up near an edge does not run off by itself
    const v = x < b.left + 70 && x < sx - 8 ? -14 : x > b.right - 70 && x > sx + 8 ? 14 : 0
    if (v) { o.scroller.scrollLeft += v; place() }
    raf = requestAnimationFrame(edge)
  }
  const begin = () => {
    on = true; scroll0 = o.scroller.scrollLeft
    const rows = [...root.querySelectorAll('[data-cols]')]
    head = rows[0]; at = [...head.children].map(c => c.getBoundingClientRect())
    cols = at.map((_, i) => rows.map(r => r.children[i] as HTMLElement))
    cols.forEach((cells, i) => { for (const c of cells) if (i === from) c.classList.add('col-carried'); else c.style.transition = EASE })
    document.body.classList.add('carrying')
    raf = requestAnimationFrame(edge)
  }
  const held = touch ? setTimeout(begin, HOLD) : undefined
  const move = (ev: PointerEvent) => {
    x = ev.clientX
    if (!on) {
      if (Math.hypot(x - sx, ev.clientY - sy) < 5) return
      if (touch) return off()
      begin()
    }
    place()
  }
  const off = () => {
    clearTimeout(held); cancelAnimationFrame(raf); document.body.classList.remove('carrying')
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up)
  }
  const up = async (ev: PointerEvent) => {
    off()
    if (!on) return
    if (ev.type === 'pointercancel') { to = from; at.forEach((_, i) => { if (i !== from) shift(i, 0) }) }
    // glide into the opened place, then change the order, and drop every transform in the frame that draws it
    for (const c of cols[from]) c.style.transition = EASE
    shift(from, to > from ? at[to].right - at[from].right : at[to].left - at[from].left)
    await new Promise(r => setTimeout(r, 200))
    if (to !== from) await new Promise<void>(res => {
      const mo = new MutationObserver(() => done()), t = setTimeout(() => done(), 800), done = () => { mo.disconnect(); clearTimeout(t); res() }
      mo.observe(head!, { childList: true })
      o.onDrop(to)
    })
    for (const c of cols.flat()) { c.classList.remove('col-carried'); c.style.transition = ''; c.style.transform = '' }
  }
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up)
}
