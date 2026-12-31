import { useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss, usePlacement } from './popover'

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'

/** The scheme's menu, at the pointer or under its button (`by`). */
export function CanvasMenu({ at, by, items, onClose }: {
  at: DOMRect; by: RefObject<HTMLElement | null>; onClose: () => void
  items: Array<{ label: string; icon: ReactNode; keys?: string; off?: boolean; danger?: boolean; onClick: () => void }>
}) {
  const ref = useRef<HTMLDivElement>(null)
  const pos = usePlacement(true, at, ref, 224)
  useDismiss(true, onClose, [ref, by])
  return createPortal(
    <div ref={ref} role="menu" className="popover anim-pop fixed z-[100] w-56 rounded-xl p-menu shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? undefined : 'hidden' }}>
      {items.map(it => (
        <button key={it.label} type="button" role="menuitem" disabled={it.off} onClick={() => { onClose(); it.onClick() }}
          className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm enabled:hover:bg-white/[0.09] disabled:opacity-40 pointer-coarse:h-9 ${it.danger ? 'text-rose-400' : 'text-zinc-100'}`}>
          <span className="grid w-4 place-items-center [&>svg]:h-3.5 [&>svg]:w-3.5">{it.icon}</span><span className="flex-1">{it.label}</span>
          {it.keys && <span className="text-xs text-zinc-500 pointer-coarse:hidden">{MOD}{it.keys}</span>}
        </button>
      ))}
    </div>,
    document.body,
  )
}
