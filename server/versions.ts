import { rec } from './lang.ts'
import type { Change, Doc, Store } from './store.ts'
import { same } from '../src/flow-merge.ts'

type Node = { id: string; position?: unknown; data: Record<string, unknown> & { kind?: string; channel?: string; disabled?: boolean } }
type Edge = { id?: string; source: string; target: string }
interface Shape { nodes: Node[]; edges: Edge[] }
type Row = { id: number; at: number; by: string | null; via: string | null; name: string | null; back: number | null }

/** Edits of one author with a shorter pause between them are one version. */
const PAUSE = 2 * 60_000
/** How many versions a cycle keeps; those with a name stay beyond it. */
const KEEP = 100
const UPDATE = rec('events.versions.template_update')
const COLS = 'id, at, by, via, name, back'

const shapeOf = (d?: Doc): Shape | undefined => d && Array.isArray(d.nodes) && Array.isArray(d.edges) ? { nodes: d.nodes as Node[], edges: d.edges as Edge[] } : undefined
/** What of a scheme is its content: a canvas also writes the same cards in another order, or an arrow with its drawing. The order of a step's arrows counts: its tasks go by the first. */
const content = (s: Shape) => [
  Object.fromEntries(s.nodes.map(n => [n.id, { position: n.position, data: n.data }])),
  Object.fromEntries(s.nodes.map(n => [n.id, s.edges.filter(e => e.source === n.id).map(e => e.target)])),
]
const equal = (a: Shape, b: Shape) => same(content(a), content(b))
const brings = (n?: Node) => n?.data?.kind === 'trigger' && (n.data.channel ?? 'chat') !== 'chat'

/**
 * The versions of a cycle's scheme. Every write of its steps comes here from the store, whoever made it: a person, the
 * project manager, a program, a template update. A version is the scheme as those edits left it, so the newest one is the
 * scheme now. `inputs` (a webhook's address) are not part of it. Not in the feed: the page asks for them.
 */
export class Versions {
  private store: Store
  constructor(store: Store) {
    this.store = store
    store.db.exec(`CREATE TABLE IF NOT EXISTS flow_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, flow_id TEXT NOT NULL, at INTEGER NOT NULL,
      by TEXT, via TEXT, name TEXT, back INTEGER, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS flow_versions_flow ON flow_versions (flow_id, id)`)
    store.onChange(c => { if (c.table === 'flows') this.wrote(c) })
  }

  private last(flowId: string, skip = 0) {
    return this.store.db.prepare(`SELECT ${COLS}, data FROM flow_versions WHERE flow_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?`).get(flowId, skip) as Row & { data: string } | undefined
  }
  private add(flowId: string, s: Shape, v: { at: number; by?: string; via?: string; back?: number }) {
    this.store.db.prepare(`INSERT INTO flow_versions (flow_id, at, by, via, back, data) VALUES (?, ?, ?, ?, ?, ?)`).run(flowId, v.at, v.by ?? null, v.via ?? null, v.back ?? null, JSON.stringify(s))
  }
  /** A scheme older than its history: how it stood is the first version, by nobody known. */
  private first(f: Doc, s: Shape) { if (!this.last(f.id)) this.add(f.id, s, { at: Number(f.updatedAt) > 1e12 ? Number(f.updatedAt) : Date.now() }) }

  private wrote(c: Change) {
    const { db } = this.store
    if (c.op === 'delete') { db.prepare(`DELETE FROM flow_versions WHERE flow_id = ?`).run(c.id); return }
    const now = shapeOf(c.doc), was = shapeOf(c.prev), at = Date.now()
    if (!now || was && equal(was, now)) return
    if (was) this.first(c.prev!, was)
    const { by, back } = c.who ?? {}, via = c.who ? c.who.via : c.prev && UPDATE
    const v = this.last(c.id)
    if (v && back === undefined && v.back === null && !v.name && v.by === (by ?? null) && v.via === (via ?? null) && (by || via) && at - v.at < PAUSE) {
      const before = this.last(c.id, 1)
      // taken back by its own author: nothing was changed after all
      if (before && equal(JSON.parse(before.data), now)) db.prepare(`DELETE FROM flow_versions WHERE id = ?`).run(v.id)
      else db.prepare(`UPDATE flow_versions SET at = ?, data = ? WHERE id = ?`).run(at, JSON.stringify(now), v.id)
      return
    }
    this.add(c.id, now, { at, by, via, back })
    db.prepare(`DELETE FROM flow_versions WHERE flow_id = ? AND name IS NULL AND id NOT IN (SELECT id FROM flow_versions WHERE flow_id = ? AND name IS NULL ORDER BY id DESC LIMIT ${KEEP})`).run(c.id, c.id)
  }

  /** Newest first, without the schemes themselves. */
  list(flowId: string): Row[] {
    const f = this.store.get('flows', flowId), s = shapeOf(f)
    if (s) this.first(f!, s)
    return this.store.db.prepare(`SELECT ${COLS} FROM flow_versions WHERE flow_id = ? ORDER BY id DESC`).all(flowId) as unknown as Row[]
  }

  get(flowId: string, id: number): (Row & Shape) | undefined {
    const r = this.store.db.prepare(`SELECT ${COLS}, data FROM flow_versions WHERE flow_id = ? AND id = ?`).get(flowId, id) as Row & { data: string } | undefined
    if (!r) return undefined
    const { data, ...row } = r
    return { ...row, ...JSON.parse(data) as Shape }
  }

  name(flowId: string, id: number, name: string) { this.store.db.prepare(`UPDATE flow_versions SET name = ? WHERE flow_id = ? AND id = ?`).run(name || null, flowId, id) }

  /**
   * The scheme is this version again, and that is a new version. Steps keep their ids, so the tasks stay where they are.
   * An entry that brings tasks by itself comes back switched off unless the same one is at work now.
   */
  restore(flowId: string, id: number, by: string) {
    const v = this.get(flowId, id), f = this.store.get('flows', flowId)
    if (!v || !f) return
    const now = new Map((shapeOf(f)?.nodes ?? []).map(n => [n.id, n]))
    const nodes = v.nodes.map(n => { const cur = now.get(n.id); return brings(n) && !(brings(cur) && cur!.data.channel === n.data.channel && !cur!.data.disabled) ? { ...n, data: { ...n.data, disabled: true } } : n })
    this.store.patch('flows', flowId, { nodes, edges: v.edges, updatedAt: Date.now() }, 'server', { by, back: v.at })
  }
}
