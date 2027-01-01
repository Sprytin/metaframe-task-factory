/**
 * Exit motion for everything that opens with motion: when React removes a sheet, a
 * popover or a modal, a copy of it stays for a moment and plays the way out, then goes. React keeps conditional
 * rendering as it is; nothing is held in state, and the copy takes no clicks.
 * A sheet replaced by another (the next task) or torn off into a window just goes, so two never pass each other.
 */
const SHEET = '.anim-sheet, .anim-side', ANIM = `${SHEET}, .anim-pop`
const SHEET_MS = 280, POP_MS = 150

function exitKind(n: Element): 'sheet' | 'pop' | null {
  const own = n.matches(ANIM) ? n : [...n.children].find(c => c.matches(ANIM))
  if (!own) return null
  // only what floats over the page: an in-flow copy would push the layout around while it fades
  const floats = /\b(fixed|absolute|popover|sheet)\b/.test(n.className) || (own !== n && /\bfixed\b/.test(n.className))
  if (!floats) return null
  return own.matches(SHEET) ? 'sheet' : 'pop'
}

export function startExitMotion() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  new MutationObserver(records => {
    const added = records.flatMap(r => [...r.addedNodes]).filter((n): n is Element => n instanceof Element && !n.classList.contains('exiting'))
    const sheetCame = added.some(n => n.matches('.float-pane') || n.querySelector?.('.float-pane'))
    for (const r of records) {
      r.removedNodes.forEach(n => {
        if (!(n instanceof HTMLElement) || n.classList.contains('exiting') || !r.target.isConnected) return
        const kind = exitKind(n)
        if (!kind || (kind === 'sheet' && sheetCame)) return
        const ghost = n.cloneNode(true) as HTMLElement
        ghost.classList.add('exiting', `exit-${kind}`)
        ghost.setAttribute('aria-hidden', 'true')
        ghost.removeAttribute('id')
        r.target.insertBefore(ghost, r.nextSibling && r.nextSibling.parentNode === r.target ? r.nextSibling : null)
        setTimeout(() => ghost.remove(), kind === 'sheet' ? SHEET_MS : POP_MS)
      })
    }
  }).observe(document.body, { childList: true, subtree: true })
}
