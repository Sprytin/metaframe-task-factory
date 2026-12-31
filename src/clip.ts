/**
 * Steps on their way from one scheme to another: the clipboard and the exported file are the same JSON, read here field
 * by field, since a file comes from anywhere. Nothing is cut short or counted: what was cut from a scheme must all come
 * back, and the only limit is the server's on a cycle. No import from the interface's db, so the tests load this file as is.
 */
import { tr } from './i18n.ts'
export interface ClipNode { id: string; type?: string; position: { x: number; y: number }; data: Record<string, unknown> & { kind: string; title: string } }
export interface ClipEdge { source: string; target: string }
export interface Clip {
  nodes: ClipNode[]; edges: ClipEdge[]
  /** the cycle they were copied from */
  from?: string
  /** they were cut: pasted back there, they are the same steps and not doubles */
  cut?: boolean
}

const KINDS = ['trigger', 'step', 'human', 'end'], CHANNELS = ['chat', 'telegram', 'github', 'alert', 'cron', 'webhook']
const TEXT = ['title', 'subtitle', 'agent', 'person', 'prompt', 'skill', 'secret', 'allow', 'label', 'repo', 'icon'], FLAG = ['disabled', 'trusted', 'fresh', 'pinned']
/** What names one's people, accounts and machine: a file goes to anyone, so it has none of it. */
const PRIVATE = ['person', 'secret', 'allow', 'repo']

const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** A schedule the card can draw; half typed, it is still the person's. */
function schedule(s: unknown): boolean {
  if (!obj(s)) return false
  const time = typeof s.time === 'string'
  switch (s.mode) {
    case 'every': return typeof s.n === 'number' && (s.unit === 'min' || s.unit === 'hour')
    case 'daily': return time
    case 'weekly': return time && Array.isArray(s.days) && s.days.length > 0 && s.days.every(d => Number.isInteger(d) && d >= 1 && d <= 7)
    case 'monthly': return time && typeof s.day === 'number'
    case 'cron': return typeof s.expr === 'string'
    default: return false
  }
}
function settings(d: Record<string, unknown>): ClipNode['data'] {
  const out: ClipNode['data'] = { kind: KINDS.includes(d.kind as string) ? d.kind as string : 'step', title: '' }
  for (const k of TEXT) if (typeof d[k] === 'string' && d[k]) out[k] = d[k]
  for (const k of FLAG) if (d[k] === true) out[k] = true
  if (CHANNELS.includes(d.channel as string)) out.channel = d.channel
  if (schedule(d.schedule)) out.schedule = d.schedule
  if (!out.title) out.title = tr('shared.pm_tools.step')
  return out
}

/** These steps with the arrows between them. */
export function take(s: { nodes: ClipNode[]; edges: ClipEdge[] }, ids: Set<string>, from?: string, cut?: boolean): Clip {
  return {
    ...(from ? { from } : {}), ...(cut ? { cut } : {}),
    nodes: s.nodes.filter(n => ids.has(n.id)).map(n => ({ id: n.id, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, data: settings(n.data) })),
    edges: s.edges.filter(e => ids.has(e.source) && ids.has(e.target)).map(({ source, target }) => ({ source, target })),
  }
}

export const write = (c: Clip) => JSON.stringify({ sdlc: 'steps', ...c }, null, 2)
/** The same for a file: without what is one's own. */
export const writeFile = ({ nodes, edges }: Clip) =>
  write({ nodes: nodes.map(n => ({ ...n, data: Object.fromEntries(Object.entries(n.data).filter(([k]) => !PRIVATE.includes(k))) as ClipNode['data'] })), edges })

/** The steps in a text; nothing when it is some other text. */
export function read(text: string): Clip | undefined {
  let v: unknown
  try { v = JSON.parse(text) } catch { return undefined }
  if (!obj(v) || v.sdlc !== 'steps' || !Array.isArray(v.nodes) || !Array.isArray(v.edges)) return undefined
  const nodes: ClipNode[] = []
  for (const n of v.nodes) {
    if (!obj(n) || typeof n.id !== 'string' || nodes.some(x => x.id === n.id) || !obj(n.position) || !Number.isFinite(n.position.x) || !Number.isFinite(n.position.y) || !obj(n.data)) return undefined
    nodes.push({ id: n.id, position: { x: n.position.x as number, y: n.position.y as number }, data: settings(n.data) })
  }
  const ids = new Set(nodes.map(n => n.id))
  const edges = v.edges.filter(obj).filter(e => ids.has(e.source as string) && ids.has(e.target as string)).map(e => ({ source: e.source as string, target: e.target as string }))
  return nodes.length ? { nodes, edges, ...(typeof v.from === 'string' ? { from: v.from } : {}), ...(v.cut === true ? { cut: true } : {}) } : undefined
}

const W = 260, H = 180   // a card with both its pickers, and some air
/**
 * The steps as they come into the cycle `flow`. In the one they were copied from they stand by the originals, in another
 * around `spot`, and `here` (a place pointed at) in either; never on top of a card, the next free place below. They keep their names and settings and get new ids,
 * except steps cut from this very cycle: the tasks left on them find them again. An entry that brings tasks by itself
 * comes switched off, or the double would bring each of them twice.
 */
export function land(clip: Clip, cur: ClipNode[], flow: string, spot: { x: number; y: number }, newId: () => string, here = false): { nodes: ClipNode[]; edges: ClipEdge[] } {
  const home = clip.from === flow, taken = new Set(cur.map(n => n.id))
  const xs = clip.nodes.map(n => n.position.x), ys = clip.nodes.map(n => n.position.y)
  const by = home && !here ? { x: 0, y: 0 } : { x: Math.round(spot.x - (Math.min(...xs) + Math.max(...xs) + W) / 2), y: Math.round(spot.y - (Math.min(...ys) + Math.max(...ys) + H) / 2) }
  const hits = () => clip.nodes.some(n => cur.some(c => Math.abs(c.position.x - n.position.x - by.x) < W && Math.abs(c.position.y - n.position.y - by.y) < H))
  while (hits()) by.y += H
  const ids = new Map(clip.nodes.map(n => [n.id, clip.cut && home && !taken.has(n.id) ? n.id : newId()]))
  return {
    nodes: clip.nodes.map(n => ({
      id: ids.get(n.id)!, type: 'stage', position: { x: n.position.x + by.x, y: n.position.y + by.y },
      data: { ...n.data, ...(n.data.kind === 'trigger' && (n.data.channel ?? 'chat') !== 'chat' ? { disabled: true } : {}) },
    })),
    edges: clip.edges.map(e => ({ source: ids.get(e.source)!, target: ids.get(e.target)! })),
  }
}
