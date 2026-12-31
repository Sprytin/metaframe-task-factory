/**
 * Where «Запустить» on a task's card begins: the step the task stands on when an agent works there, else the next step of
 * the cycle with an agent. A step a person owns, the end, or nobody ahead: nothing to start.
 *
 * No imports: both the UI and the server use it.
 */
type N = { id: string; data: { kind: string; disabled?: boolean } }

export function startStep<T extends N>(nodes: T[], edges: Array<{ source: string; target: string }>, stepId: string, works: (n: T) => boolean): T | undefined {
  const seen = new Set<string>()
  let n = nodes.find(x => x.id === stepId)
  while (n && !seen.has(n.id)) {
    seen.add(n.id)
    if (n.data.kind === 'step' && !n.data.disabled && works(n)) return n
    if (n.data.kind === 'human' || n.data.kind === 'end') return undefined
    const e = edges.find(x => x.source === n!.id && nodes.some(m => m.id === x.target && m.data.kind !== 'trigger'))
    n = e && nodes.find(x => x.id === e.target)
  }
  return undefined
}
