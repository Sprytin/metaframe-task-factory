import { useEffect, useSyncExternalStore } from 'react'

/** Appearance: kept in localStorage, shared by the app shell (applies them) and Settings (changes them). */
const subs = new Set<() => void>()
const read = (key: string) => localStorage.getItem(key)
function write(key: string, v: string) { localStorage.setItem(key, v); subs.forEach(f => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const useKey = (key: string) => useSyncExternalStore(subscribe, () => read(key))

export type Appearance = 'system' | 'light' | 'dark'
export function useAppearance() {
  // dark glass by default
  const v = (useKey('appearance') ?? 'dark') as Appearance
  return [v, (x: Appearance) => write('appearance', x)] as const
}
/** Puts the chosen appearance on <html> (the palette is always «Стекло», fixed in index.html), following the system when asked to. */
export function useApplyAppearance() {
  const [pref] = useAppearance()
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = pref === 'system' ? (mq.matches ? 'dark' : 'light') : pref }
    apply(); mq.addEventListener('change', apply); return () => mq.removeEventListener('change', apply)
  }, [pref])
}
