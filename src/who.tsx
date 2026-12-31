import { isNamed, tr } from './i18n'
import { useMemo, useSyncExternalStore } from 'react'
import { liveQuery } from 'dexie'
import { db } from './db'
import { useMe } from './account'
import { Avatar } from './identity'
import { agentGlyph } from './icons'
import { isPerson, present, refName, type Addressee, type Person } from './people'
import type { Option } from './Select'

/** Every person of the organizations open in this browser, kept ready: a name is there on the first frame of any screen. */
let known: Person[] = []
const subs = new Set<() => void>()
let live = false
const subscribe = (f: () => void) => {
  if (!live) { live = true; liveQuery(() => db.people.toArray()).subscribe({ next: l => { known = l; subs.forEach(s => s()) }, error: () => { live = false } }) }
  subs.add(f); return () => { subs.delete(f) }
}
/** The people of one organization, those who left included (their names stay on what they did). */
export function usePeople(orgId?: string): Person[] {
  const all = useSyncExternalStore(subscribe, () => known)
  // until the organization is known, each person once: a name is the same in all of them
  return useMemo(() => all.filter((p, i) => orgId ? p.orgId === orgId : all.findIndex(x => x.userId === p.userId) === i), [all, orgId])
}
export const useMyId = () => useMe()?.user.id

/** What to call whoever a task names; undefined stays undefined. The manager's name is the system's own, stored in the language of records. */
export const nameOf = (people: Person[], who?: string) => who && (isNamed('events.pm_tools.manager', who) ? tr('events.pm_tools.manager') : refName(people, who))

/** The face of whoever a task names: a person is round with their photo or initials, an agent is its emoji on a square. */
export function Face({ who, people, size = 20 }: { who?: string; people: Person[]; size?: number }) {
  if (isPerson(who)) { const p = people.find(x => x.userId === who); return <Avatar user={{ id: who, name: refName(people, who), photo: p?.photo }} size={size} /> }
  const G = who ? agentGlyph({ name: who }) : null
  return <span aria-hidden className="grid shrink-0 place-items-center rounded-md bg-white/[0.09] text-[10px] font-semibold text-zinc-400" style={{ width: size, height: size }}>
    {G ? <G style={{ fontSize: Math.round(size * 0.6) }} /> : '·'}</span>
}

/** Who can be chosen: people first, the one looking at the top of them, then agents. */
export function whoOptions(people: Person[], agents: string[], me: string | undefined, hint?: (ref: string) => string | undefined, agentsTitle = tr('ui.agents.agents')): Option<string>[] {
  const here = present(people, me)
  return [...here.map(p => ({ value: p.userId, label: p.name, group: tr('ui.canvas.people'), hint: hint?.(p.userId), icon: <Face who={p.userId} people={people} size={18} /> })),
    ...[...agents].sort((a, b) => a.localeCompare(b)).map(a => ({ value: a, label: a, group: agentsTitle, hint: hint?.(a), icon: <Face who={a} people={people} size={18} /> }))]
}
/** Nobody chosen on the task: every step has its own agent. */
export const AS_CYCLE = tr('ui.who.same_as_in_the_cycle')
/** Who «@» can address, in the same order. */
export const addressees = (people: Person[], agents: string[], me?: string): Addressee[] =>
  [...present(people, me).map(p => ({ ref: p.userId, name: p.name })), ...agents.map(a => ({ ref: a, name: a }))]
