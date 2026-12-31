import { useState, type DragEvent } from 'react'

/**
 * Drag-to-reorder for plain lists (agents, skills, projects, cycles): press and drag a row,
 * a blue line shows where it lands.
 * Each list keeps its own `order` field; items without it fall back to creation time.
 */
export type Orderable = { id: string; order?: number; createdAt?: number }

export const byOrder = <T extends Orderable>(a: T, b: T) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0)

export function useReorder<T extends Orderable>(kind: string, items: T[], save: (ids: string[]) => void) {
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null)
  const mime = `reorder/${kind}`

  const props = (id: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => { e.stopPropagation(); e.dataTransfer.setData(mime, id); e.dataTransfer.effectAllowed = 'move'; setDrag(id) },
    onDragEnd: () => { setDrag(null); setOver(null) },
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(mime)) return
      e.preventDefault(); e.stopPropagation()
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
      const after = e.clientY > r.top + r.height / 2
      if (over?.id !== id || over.after !== after) setOver({ id, after })
    },
    onDrop: (e: DragEvent) => {
      const from = e.dataTransfer.getData(mime)
      if (!from) return
      e.preventDefault(); e.stopPropagation()
      const ids = items.map(i => i.id).filter(x => x !== from)
      const at = ids.indexOf(id) + (over?.after ? 1 : 0)
      ids.splice(at < 0 ? ids.length : at, 0, from)
      setDrag(null); setOver(null)
      save(ids)
    },
  })
  /** The insertion line for a row: render inside a `relative` row. */
  const line = (id: string) => over?.id === id && drag !== id
    ? <span className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-violet-500 ${over.after ? '-bottom-px' : '-top-px'}`} />
    : null
  const dim = (id: string) => drag === id ? 'opacity-40' : ''
  return { props, line, dim }
}

/** Writes 0..n-1 into `order` for the given ids. */
export const saveOrder = (table: { update: (id: string, patch: { order: number }) => unknown }) =>
  (ids: string[]) => { ids.forEach((id, i) => table.update(id, { order: i })) }
