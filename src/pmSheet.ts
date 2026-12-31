import { useSyncExternalStore } from 'react'

/** Which project's manager chat is open in the right sheet; one sheet for the whole app. */
let open: string | null = null
const subs = new Set<() => void>()
export const usePmSheet = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => open)
export function setPmSheet(projectId: string | null) { open = projectId; subs.forEach(f => f()) }
