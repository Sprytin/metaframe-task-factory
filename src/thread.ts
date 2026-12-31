/**
 * Messages join a task's thread by id, so two people, two tabs and an agent writing at the same moment never erase each
 * other, and a message sent twice stands once. `gone` takes its message out. No imports: the server reads it too.
 */
export function mergeThread<T extends { id: string; gone?: boolean }>(have: T[], came: T[]): T[] {
  const by = new Map(came.map(c => [c.id, c])), known = new Set(have.map(c => c.id))
  return [...have.map(c => by.get(c.id) ?? c), ...[...by.values()].filter(c => !known.has(c.id))].filter(c => !c.gone)
}
