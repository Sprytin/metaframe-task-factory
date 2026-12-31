/**
 * A cycle open on the canvas is also changed elsewhere: by the project manager, another person, another tab. The canvas
 * keeps its own copy, so it takes such a change in here instead of writing its older copy over it.
 */
type Item = { id: string }
export interface Shape<N extends Item = Item, E extends Item = Item> { nodes: N[]; edges: E[] }

const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** Deep equality where a field set to undefined is the same as no field: the server's JSON drops those. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  return obj(a) && obj(b) && [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => same(a[k], b[k]))
}

/** Field by field, `data` one level deeper: what I changed since `base` is mine, the rest is theirs. */
function fields<T extends object>(base: T, mine: T, theirs: T): T {
  const b = base as Record<string, unknown>, m = mine as Record<string, unknown>, t = theirs as Record<string, unknown>, out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(m), ...Object.keys(t)])) {
    out[k] = same(m[k], b[k]) ? t[k] : k === 'data' && obj(b[k]) && obj(m[k]) && obj(t[k]) ? fields(b[k], m[k], t[k]) : m[k]
  }
  return out as T
}

/** The order counts too: tasks go by a step's first arrow. It is theirs unless I changed it; what only one side has goes after its neighbour there. */
function items<T extends Item>(base: T[], mine: T[], theirs: T[]): T[] {
  const map = (xs: T[]) => new Map(xs.map(x => [x.id, x])), b = map(base), m = map(mine), t = map(theirs)
  const kept = (x: T) => b.has(x.id) ? m.has(x.id) && t.has(x.id) : true
  const old = (xs: T[]) => xs.filter(x => b.has(x.id) && kept(x)).map(x => x.id)
  const [lead, rest] = same(old(mine), old(base)) ? [theirs, mine] : [mine, theirs]
  const out = lead.filter(kept).map(x => x.id)
  let at = 0
  for (const { id } of rest.filter(kept)) { const i = out.indexOf(id); if (i < 0) out.splice(at++, 0, id); else at = i + 1 }
  return out.map(id => { const was = b.get(id), x = m.get(id), now = t.get(id); return was && x && now ? fields(was, x, now) : (x ?? now)! })
}

/** Both sides' changes since `base`; on the same field mine stays, what either side deleted is gone, and no edge is left without its ends. */
export function mergeShape<N extends Item, E extends Item & { source: string; target: string }>(base: Shape<N, E>, mine: Shape<N, E>, theirs: Shape<N, E>): Shape<N, E> {
  const nodes = items(base.nodes, mine.nodes, theirs.nodes), ids = new Set(nodes.map(n => n.id))
  return { nodes, edges: items(base.edges, mine.edges, theirs.edges).filter(e => ids.has(e.source) && ids.has(e.target)) }
}
