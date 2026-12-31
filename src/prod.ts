import { useSyncExternalStore } from 'react'
import { api } from './sync'

/** How the server itself is doing (server/prod.ts says where each part comes from), for its admins only. `null`: could not be read. */
export type Space = { free: number; total: number; bad: boolean }
export type ProdEvent = { at: number; kind: 'release' | 'restart' | 'fail' | 'copy'; what?: string; back?: number; bad?: boolean }
export type ProdState = { since: number; disk: Space | null; memory: Space | null; copy: { at?: number; state: 'ok' | 'old' | 'none' | 'failed' | 'damaged' } | null; events: ProdEvent[] | null; bad: boolean }

let state: ProdState | null | undefined   // undefined: not asked yet, null: no answer
const subs = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
const ask = () => void api<ProdState>('/api/admin/state').catch(() => null).then(s => { state = s; subs.forEach(f => f()) })
const subscribe = (f: () => void) => {
  subs.add(f)
  if (!timer) { ask(); timer = setInterval(ask, 60_000) }
  return () => { subs.delete(f); if (!subs.size) { clearInterval(timer); timer = undefined } }
}
const never = () => () => {}
/** Asked once a minute while anything shows it; `on` is false for everyone but the server's admin. */
export const useProd = (on = true) => useSyncExternalStore(on ? subscribe : never, () => on ? state : undefined)
