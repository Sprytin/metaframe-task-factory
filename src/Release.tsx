import { date } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from './sync'

type Live = { version: string; commit?: string; at?: number }
let last: Live | null = null   // shown at once on the next open; asked again each time, a release may have come
/** What runs here: the version, and the date and short hash of its commit, empty when they are not known (Docker). */
export function Release({ children }: { children: (version: string, date: string, commit: string) => ReactNode }) {
  const [r, setR] = useState(last)
  useEffect(() => { let on = true; api<Live>('/api/release').then(x => { last = x; if (on) setR(x) }, () => {}); return () => { on = false } }, [])
  return r && children(r.version, r.at ? date(r.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '', r.commit ?? '')
}
