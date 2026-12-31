import { tr } from './i18n'
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as Press, type SyntheticEvent } from 'react'
import { flushSync } from 'react-dom'

const NEAR = 8, TWICE = 500, HOLD = 450   // px, ms: what is the same place, a second press, a held finger

const find = (key: string) => [...document.querySelectorAll<HTMLElement>(`[data-edit="${CSS.escape(key)}"]`)].find(x => x.getClientRects().length)
/** Opens the name shown under this key: a menu's «Переименовать», or the sheet or page a first press has just opened. */
export const editName = (key: string) => void find(key)?.dispatchEvent(new Event('edit'))

/**
 * A name a person gave, edited right where it stands: the same element, so the font and the layout stay. Two presses open it,
 * on a phone a held finger; the first press does what it did before, at once. Enter or a press elsewhere saves, Esc takes back,
 * an empty name is not saved. Without `onSave` it is plain text. A name cut short shows whole in its tooltip.
 */
export function Editable({ value, onSave, className = '', once, id, to, onOpen, clean = v => v, label }: {
  value: string
  onSave?: (v: string) => unknown   // false: the name is refused, the old one comes back
  className?: string
  once?: boolean                    // nothing else happens on a press here: one is enough
  id?: string                       // the key `editName` finds it by
  to?: string                       // the first press covers or leaves this place: the same name there opens instead
  onOpen?: () => void               // or takes back what the first press opened
  clean?: (v: string) => string
  label?: string
}) {
  const el = useRef<HTMLSpanElement>(null), shown = useRef(value), armed = useRef(false)
  const [on, setOn] = useState(false)
  if (!on) shown.current = value   // a name changed elsewhere waits until this edit is over
  const put = (text: string) => { if (el.current && el.current.textContent !== text) el.current.textContent = text }

  const open = () => {
    const e = el.current; if (!e || !onSave) return
    flushSync(() => { onOpen?.(); setOn(true) })   // a phone opens its keyboard only for a focus inside the press itself
    e.focus(); getSelection()?.selectAllChildren(e)
  }
  const save = () => {
    const was = shown.current, text = clean((el.current?.textContent ?? '').replace(/\s+/g, ' ').trim())
    if (!onSave || !text || text === was) { put(was); return }
    put(text)
    void Promise.resolve(onSave(text)).then(ok => { if (ok === false) put(shown.current) })
  }
  const live = useRef({ open, save }); live.current = { open, save }

  // the second press is caught wherever it lands: the first may have put a sheet over the name or left its page
  const arm = (e: Press) => {
    if (!onSave || once || on || armed.current || e.detail === 0) return   // detail 0: Enter on the row
    const x = e.clientX, y = e.clientY, own = el.current!
    armed.current = true
    const off = () => { armed.current = false; clearTimeout(t); removeEventListener('mousedown', second, true); removeEventListener('click', second, true) }
    const t = setTimeout(off, TWICE)
    const second = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - x, ev.clientY - y) > NEAR) return off()
      const here = own.contains(ev.target as Node)
      if (!here) { ev.preventDefault(); ev.stopPropagation() }
      if (ev.type !== 'click') return
      off(); armed.current = true   // until this press is over: it is the second one, not the first of the next two
      setTimeout(() => {
        armed.current = false
        // a sheet still sliding in is measured where it will stand
        const sheet = to && find(to)?.closest<HTMLElement>('.anim-sheet'), under = !here || !!sheet && x >= sheet.offsetLeft
        if (!under || own.isConnected && onOpen) live.current.open(); else if (to) editName(to)
      })
    }
    // this very press is still on its way up
    setTimeout(() => { if (armed.current) { addEventListener('mousedown', second, true); addEventListener('click', second, true) } })
  }

  const can = !!onSave
  useEffect(() => {
    const e = el.current; if (!e || !can) return
    const open = () => live.current.open()
    e.addEventListener('edit', open)
    if (once) return () => e.removeEventListener('edit', open)
    let at: Touch | null = null, t = 0
    const drop = () => { at = null; clearTimeout(t); delete e.dataset.held }
    const start = (ev: TouchEvent) => { drop(); if (e.isContentEditable || ev.touches.length > 1) return; at = ev.touches[0]; t = window.setTimeout(() => { e.dataset.held = '' }, HOLD) }
    const move = (ev: TouchEvent) => { if (at && Math.hypot(ev.touches[0].clientX - at.clientX, ev.touches[0].clientY - at.clientY) > NEAR) drop() }
    const end = (ev: TouchEvent) => { const held = 'held' in e.dataset; drop(); if (held) { ev.preventDefault(); open() } }
    const mine = (ev: Event) => { if (at) ev.preventDefault() }   // the system's own long press: a menu, or the row picked up
    const row = e.closest('[draggable=true]')
    e.addEventListener('touchstart', start, { passive: true }); e.addEventListener('touchmove', move, { passive: true })
    e.addEventListener('touchend', end); e.addEventListener('touchcancel', drop); e.addEventListener('contextmenu', mine); row?.addEventListener('dragstart', mine)
    return () => {
      drop(); e.removeEventListener('edit', open); e.removeEventListener('touchstart', start); e.removeEventListener('touchmove', move)
      e.removeEventListener('touchend', end); e.removeEventListener('touchcancel', drop); e.removeEventListener('contextmenu', mine); row?.removeEventListener('dragstart', mine)
    }
  }, [can, once])

  useEffect(() => {
    if (!on) return
    // the mouse selects text in it instead of carrying its row
    const row = el.current?.closest<HTMLElement>('[draggable=true]'); if (row) row.draggable = false
    return () => { if (row) row.draggable = true }
  }, [on])
  // its page went away in the middle of the edit: what is written is kept
  const busy = useRef(on); busy.current = on
  useEffect(() => { const e = el.current; return () => { if (busy.current && e) { el.current = e; live.current.save() } } }, [])

  const keys = (e: KeyboardEvent) => {
    if (!on) return
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') { e.preventDefault(); el.current!.blur() }
    else if (e.key === 'Escape') { e.preventDefault(); put(shown.current); el.current!.blur() }
    // inside a button a space presses the button
    else if (e.key === ' ') { e.preventDefault(); document.execCommand('insertText', false, ' ') }
  }
  const mine = (e: SyntheticEvent) => { if (on) e.stopPropagation() }
  const edits = can && (once || on)
  const hint = can && !once && !on ? tr('ui.editable.double_click_to_edit') : undefined
  return (
    <span ref={el} data-edit={can ? id : undefined} data-on={on || undefined} title={hint}
      contentEditable={edits ? 'plaintext-only' : undefined} suppressContentEditableWarning spellCheck={edits ? false : undefined}
      role={edits ? 'textbox' : undefined} aria-label={edits ? label ?? tr('ui.app.name') : undefined} enterKeyHint={edits ? 'done' : undefined}
      className={`${className} ${can ? 'editable' : ''} ${on ? 'nodrag nopan' : ''}`}
      onPointerEnter={e => { const s = e.currentTarget; if (!on) s.title = s.scrollWidth > s.clientWidth || s.scrollHeight > s.clientHeight + 1 ? shown.current : hint ?? '' }}
      onFocus={() => { if (edits) setOn(true) }} onBlur={() => { if (on) { save(); setOn(false) } }}
      onClick={e => { if (on) { e.stopPropagation(); e.preventDefault() } else arm(e) }}
      onKeyDown={keys} onKeyUp={e => { if (on) { e.stopPropagation(); if (e.key === ' ') e.preventDefault() } }}
      onPointerDown={mine} onMouseDown={mine} onDoubleClick={mine}>{shown.current}</span>
  )
}
