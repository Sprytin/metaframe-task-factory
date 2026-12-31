/**
 * A mouse's wheel moves what scrolls only sideways, the board first of all. Whatever scrolls down under the
 * pointer, or around it, keeps the wheel: a row of pictures in a talk does not stop the talk. A touchpad's own sideways
 * move, Shift and Ctrl stay the browser's.
 */
export function startSidewaysWheel() {
  window.addEventListener('wheel', e => {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey || e.deltaX || !e.deltaY) return
    let side: Element | undefined
    for (let el = e.target as Element | null; el; el = el.parentElement) {
      const down = el.scrollHeight > el.clientHeight + 1, across = !side && el.scrollWidth > el.clientWidth + 1
      if (!down && !across) continue
      const s = getComputedStyle(el)
      if (down && (/auto|scroll/.test(s.overflowY) || el === document.scrollingElement && s.overflowY === 'visible')) return
      if (across && /auto|scroll/.test(s.overflowX)) side = el
    }
    if (!side) return
    side.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? side.clientWidth : 1)   // Firefox may count in lines
    e.preventDefault()
  }, { passive: false })
}
