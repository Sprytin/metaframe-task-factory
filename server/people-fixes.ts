import type { Store } from './store.ts'
import { withoutYou } from '../src/people.ts'

/**
 * Until 2026-12-12 a person was stored as the word «Вы», whoever was looking. Those lines become the person of the
 * organization (`whose`: its owner, the only one there was); returns how many tasks changed.
 */
export function nameYou(store: Store, whose: (orgId: string) => string | undefined): number {
  let n = 0
  const owners = new Map<string, string | undefined>()
  for (const t of store.all('tasks')) {
    const orgId = store.orgOf('tasks', t.id)!
    if (!owners.has(orgId)) owners.set(orgId, whose(orgId))
    const who = owners.get(orgId), next = who && withoutYou(t, who)
    if (next) { store.put('tasks', next, orgId, 'server'); n++ }
  }
  return n
}
