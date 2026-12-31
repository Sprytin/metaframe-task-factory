import { tr, rec } from './lang.ts'
import type { Change, Store } from './store.ts'

/**
 * What happened to the tasks, line by line, for a client that asks «what is new since…» (`changes_since`). Each new
 * comment, history line, deletion, and question to confirm with its answer is kept with its place in the feed of changes. The place is
 * the cursor: a line's own time is written by whichever tab made it, and by time a late one would be missed.
 */
export interface Line { seq: number; taskId?: string; title?: string; by?: string; via?: string; text: string }
type Said = { id?: string; at?: number; by?: string; via?: string; text?: string }
type Ask = { id: string; ask?: { items: string[]; state: string; until: number; from?: string } }

const KEEP_MS = 30 * 86_400_000
const PAGE = 100, CLIP = 1500

export class News {
  private store: Store
  constructor(store: Store) {
    this.store = store
    store.db.exec(`CREATE TABLE IF NOT EXISTS news (seq INTEGER NOT NULL, org_id TEXT NOT NULL, task_id TEXT, title TEXT, by TEXT, via TEXT, text TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS news_org ON news (org_id, seq);`)
    store.db.prepare(`DELETE FROM news WHERE at < ?`).run(Date.now() - KEEP_MS)
    store.onChange(c => this.keep(c))
  }

  private keep(c: Change) {
    if (c.origin === 'import') return
    if (c.table === 'orgs' && c.op === 'delete') { this.store.db.prepare(`DELETE FROM news WHERE org_id = ?`).run(c.id); return }
    const add = (text: string, l: { taskId?: string; title?: string; by?: string; via?: string } = {}) => this.store.db.prepare(`INSERT INTO news (seq, org_id, task_id, title, by, via, text, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(c.seq, c.orgId, l.taskId ?? null, l.title ?? null, l.by ?? null, l.via ?? null, text.slice(0, CLIP), Date.now())
    if (c.table === 'tasks') {
      const title = String((c.doc ?? c.prev)?.title ?? '')
      if (c.op === 'delete') { add(rec('events.news.the_task_was_deleted'), { taskId: c.id, title }); return }
      for (const [field, key] of [['comments', x => String(x.id)], ['log', x => `${x.at} ${x.text}`]] as Array<[string, (x: Said) => string]>) {
        const lines = (d?: Record<string, unknown>) => (Array.isArray(d?.[field]) ? d[field] as Said[] : []).filter(x => x && typeof x === 'object')
        const had = new Set(lines(c.prev).map(key))
        for (const x of lines(c.doc)) if (!had.has(key(x))) add(String(x.text ?? ''), { taskId: c.id, title, by: x.by, via: x.via })
      }
    }
    if (c.table === 'projects' && c.op === 'put') {
      const asks = (d?: Record<string, unknown>) => (Array.isArray(d?.pm) ? d.pm as Ask[] : []).filter(m => m.ask?.from)
      const was = new Map(asks(c.prev).map(m => [m.id, m.ask!.state]))
      for (const m of asks(c.doc)) if (m.ask!.state === 'open' && !was.has(m.id)) add(tr('prompts.news.waits_for_confirmation', { from: m.ask!.from, items: m.ask!.items.join('; ') }), { via: m.ask!.from })
      for (const m of asks(c.doc)) if (m.ask!.state !== 'open' && was.get(m.id) === 'open') add(tr('prompts.news.state_confirmed_declined_items', { state: !!(m.ask!.state === 'done'), items: m.ask!.items.join('; ') }))
    }
  }

  /** The newest place in the feed. */
  latest(): number { return Number((this.store.db.prepare(`SELECT v FROM meta WHERE k = 'seq'`).get() as { v: string } | undefined)?.v ?? 0) }

  /** The org's lines after `seq`, oldest first, without those `own` names; `more` when the page ended before the news did. */
  since(orgId: string, seq: number, own: (l: Line) => boolean): { lines: Line[]; cursor: number; more: boolean } {
    const rows = this.store.db.prepare(`SELECT seq, task_id AS taskId, title, by, via, text FROM news WHERE org_id = ? AND seq > ? ORDER BY seq, rowid LIMIT ?`).all(orgId, seq, PAGE + 1) as unknown as Array<Record<keyof Line, string | number | null>>
    const all = rows.map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)) as unknown as Line)
    // a page ends between two changes: lines of one change share its place and are told together
    const cut = all.length > PAGE ? all[PAGE].seq : undefined
    const page = cut === undefined ? all : all.some(l => l.seq < cut) ? all.filter(l => l.seq < cut) : all
    return { lines: page.filter(l => !own(l)), cursor: cut === undefined ? this.latest() : page.at(-1)!.seq, more: cut !== undefined }
  }

  /** Confirmations a person has not answered yet. */
  asks(orgId: string): string[] {
    return this.store.list('projects', [orgId]).flatMap(p => (Array.isArray(p.pm) ? p.pm as Ask[] : [])).filter(m => m.ask?.from && m.ask.state === 'open' && m.ask.until > Date.now()).flatMap(m => m.ask!.items)
  }
}
