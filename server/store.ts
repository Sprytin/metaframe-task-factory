import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { clocked } from './spent.ts'

/**
 * The server's one database: SQLite in WAL mode. The UI's entities are JSON documents in `docs`, keyed by table and id,
 * each tagged with the org it belongs to, so every read and every change in the feed is filtered by membership.
 * Accounts, sessions, memberships and secret values live in their own tables and never reach the feed.
 */
export const SYNCED = ['orgs', 'projects', 'flows', 'tasks', 'agents', 'skills', 'subscriptions', 'pools', 'secrets', 'service', 'runs', 'connectors', 'people', 'runtimes'] as const
export type Table = typeof SYNCED[number]
export const isTable = (t: string): t is Table => (SYNCED as readonly string[]).includes(t)
/** Written only by the server; a client write to them is refused. */
export const SERVER_ONLY: ReadonlySet<Table> = new Set(['runs', 'people', 'runtimes'])

export type Doc = Record<string, unknown> & { id: string }
/** origin: the client id that wrote it, or 'runner', 'agent', 'import', 'server'; moved: the runner moved a task to another step. */
export interface Change { seq: number; table: Table; id: string; orgId: string; op: 'put' | 'delete'; doc?: Doc; prev?: Doc; origin?: string; moved?: boolean; who?: Who }
/** Who changed it: a person's id, what they did it through, and the time of the version a cycle went back to (server/versions.ts). */
export interface Who { by: string; via?: string; back?: number }

/** A write that may start a step: a task made, moved to another step, or «Повторить» on a failed one. */
export const arrives = (c: Pick<Change, 'table' | 'doc' | 'prev' | 'origin' | 'moved'>) => c.table === 'tasks' && !!c.doc && c.origin !== 'import' && (c.origin !== 'runner' || !!c.moved)
  && (!c.prev || c.prev.stepId !== c.doc.stepId || c.prev.state === 'failed' && c.doc.state === 'queued')

export class Store {
  readonly db: DatabaseSync
  private listeners = new Set<(c: Change) => void>()
  /** Changes made inside `tx`, told to listeners only once it commits: a rolled-back write never reaches a feed or the runner. */
  private held: Change[] | undefined
  private statements = new Map<string, StatementSync>()

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(dir, 'sdlc.db'))
    this.db.exec(`
      PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS docs (tbl TEXT NOT NULL, id TEXT NOT NULL, org_id TEXT NOT NULL, data TEXT NOT NULL,
        updated_at INTEGER NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (tbl, id));
      CREATE INDEX IF NOT EXISTS docs_org ON docs (org_id, tbl);
      CREATE INDEX IF NOT EXISTS docs_task ON docs (tbl, org_id, json_extract(data, '$.taskId'));
      CREATE INDEX IF NOT EXISTS docs_parent ON docs (tbl, org_id, json_extract(data, '$.parentId'));
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        pass TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS members (org_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL, PRIMARY KEY (org_id, user_id));
      CREATE TABLE IF NOT EXISTS invites (org_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (org_id, email));
      CREATE TABLE IF NOT EXISTS secret_values (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, box TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS run_tokens (token TEXT PRIMARY KEY, task_id TEXT NOT NULL, run_id TEXT NOT NULL, org_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS arrivals (task_id TEXT PRIMARY KEY, change TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS answer_reads (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, answer TEXT NOT NULL,
        PRIMARY KEY (user_id, answer));
    `)
    // threads written before anyone's reading was kept count as read
    this.db.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('reads_from', ?)`).run(String(Date.now()))
    // columns added after the first release; a database made before gets them here, its rows untouched
    const add = (table: string, col: string, type: string) => {
      if (!(this.db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>).some(c => c.name === col)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`)
    }
    add('users', 'tz', 'TEXT')                // the person's time zone, as their browser says it
    const spoken = (this.db.prepare(`SELECT name FROM pragma_table_info('users')`).all() as Array<{ name: string }>).some(c => c.name === 'lang')
    add('users', 'lang', 'TEXT')              // the language they have chosen, or their browser's when they signed up
    if (!spoken) this.db.exec(`UPDATE users SET lang = 'ru'`)   // whoever was here before the others came worked in Russian
    add('users', 'photo', 'TEXT')             // a small data: image, or null
    add('invites', 'token', 'TEXT')           // the secret part of the invitation's link
    add('invites', 'invited_by', 'TEXT')      // user id
  }

  /** One prepared statement per SQL text, reused. */
  private q(sql: string): StatementSync {
    let st = this.statements.get(sql)
    if (!st) { st = this.db.prepare(sql); this.statements.set(sql, st) }
    return st
  }

  private seq(): number {
    const row = this.q(`SELECT v FROM meta WHERE k = 'seq'`).get() as { v: string } | undefined
    const next = (row ? Number(row.v) : 0) + 1
    this.q(`INSERT INTO meta (k, v) VALUES ('seq', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`).run(String(next))
    return next
  }

  get(table: Table, id: string): Doc | undefined {
    const row = this.q(`SELECT data FROM docs WHERE tbl = ? AND id = ?`).get(table, id) as { data: string } | undefined
    return row ? JSON.parse(row.data) as Doc : undefined
  }

  orgOf(table: Table, id: string): string | undefined {
    const row = this.q(`SELECT org_id FROM docs WHERE tbl = ? AND id = ?`).get(table, id) as { org_id: string } | undefined
    return row?.org_id
  }

  /** The number of the last change of a document; 0 when there is none. */
  seqOf(table: Table, id: string): number {
    return (this.q(`SELECT seq FROM docs WHERE tbl = ? AND id = ?`).get(table, id) as { seq: number } | undefined)?.seq ?? 0
  }

  /** `after`: only those changed since that change. */
  list(table: Table, orgIds: string[], after = -1): Doc[] {
    if (!orgIds.length) return []
    const rows = this.db.prepare(`SELECT data FROM docs WHERE tbl = ? AND seq > ? AND org_id IN (${orgIds.map(() => '?').join(',')})`)
      .all(table, after, ...orgIds) as Array<{ data: string }>
    return rows.map(r => JSON.parse(r.data) as Doc)
  }

  ids(table: Table, orgIds: string[]): string[] {
    if (!orgIds.length) return []
    return (this.db.prepare(`SELECT id FROM docs WHERE tbl = ? AND org_id IN (${orgIds.map(() => '?').join(',')})`)
      .all(table, ...orgIds) as Array<{ id: string }>).map(r => r.id)
  }

  /** Every document of one table, whatever its org: the runner's sweep. */
  all(table: Table): Doc[] {
    return (this.q(`SELECT data FROM docs WHERE tbl = ?`).all(table) as Array<{ data: string }>).map(r => JSON.parse(r.data) as Doc)
  }

  put(table: Table, doc: Doc, orgId: string, origin?: string, moved = false, who?: Who): Change {
    const prev = this.get(table, doc.id)
    if (table === 'tasks') doc = clocked(doc, prev)
    // before the task itself: a server killed in between finds a mark of a move that was not, which starts nothing
    if (arrives({ table, doc, prev, origin, moved })) this.q(`INSERT OR REPLACE INTO arrivals (task_id, change) VALUES (?, ?)`).run(doc.id, JSON.stringify({ prev, origin, moved }))
    const seq = this.seq()
    this.q(`INSERT INTO docs (tbl, id, org_id, data, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (tbl, id) DO UPDATE SET org_id = excluded.org_id, data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq`)
      .run(table, doc.id, orgId, JSON.stringify(doc), Date.now(), seq)
    const c: Change = { seq, table, id: doc.id, orgId, op: 'put', doc, prev, origin, moved, who }
    this.emit(c)
    return c
  }

  /** The runner has dealt with a task's arrival. */
  arrived(id: string) { this.q(`DELETE FROM arrivals WHERE task_id = ?`).run(id) }
  /** Arrivals the last server was killed before dealing with, each with its task as it is now. */
  arrivals(): Change[] {
    return (this.q(`SELECT task_id, change FROM arrivals`).all() as Array<{ task_id: string; change: string }>)
      .map(r => ({ ...JSON.parse(r.change), seq: 0, table: 'tasks', id: r.task_id, orgId: this.orgOf('tasks', r.task_id) ?? '', op: 'put', doc: this.get('tasks', r.task_id) }) as Change)
  }

  /** Applies a patch of key paths (`a.b` sets a nested field, undefined removes it) to a stored document. */
  patch(table: Table, id: string, changes: Record<string, unknown>, origin?: string, who?: Who): Change | undefined {
    const cur = this.get(table, id)
    const orgId = this.orgOf(table, id)
    if (!cur || !orgId) return undefined
    return this.put(table, applyPatch(cur, changes), orgId, origin, false, who)
  }

  delete(table: Table, id: string, origin?: string): Change | undefined {
    const orgId = this.orgOf(table, id)
    if (!orgId) return undefined
    const prev = this.get(table, id)
    this.q(`DELETE FROM docs WHERE tbl = ? AND id = ?`).run(table, id)
    const c: Change = { seq: this.seq(), table, id, orgId, op: 'delete', prev, origin }
    this.emit(c)
    return c
  }

  /** Runs `fn` as one transaction; nested calls join the outer one. Listeners hear its changes after COMMIT, none after ROLLBACK. */
  tx<T>(fn: () => T): T {
    if (this.held) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    const held: Change[] = this.held = []
    let r: T
    try { r = fn(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e } finally { this.held = undefined }
    for (const c of held) this.emit(c)
    return r
  }

  /**
   * Documents of one org's table whose `field` (a dotted path: `source.ref`) equals `value`, newest write first.
   * Always within one org: a lookup by a client-written field must not reach another org's documents.
   */
  find(table: Table, field: string, value: string | number | undefined, orgId: string | undefined): Doc[] {
    if (!/^\w+(\.\w+)*$/.test(field)) throw new Error(`bad field ${field}`)
    if (value === undefined || !orgId) return []
    const rows = this.q(`SELECT data FROM docs WHERE tbl = ? AND org_id = ? AND json_extract(data, '$.${field}') = ? ORDER BY seq DESC`)
      .all(table, orgId, value) as Array<{ data: string }>
    return rows.map(r => JSON.parse(r.data) as Doc)
  }

  onChange(fn: (c: Change) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  private emit(c: Change) {
    if (this.held) { this.held.push(c); return }
    for (const fn of this.listeners) { try { fn(c) } catch (e) { console.error('listener', e) } }
  }

  close() { this.db.close() }
}

export function applyPatch<T extends Record<string, unknown>>(doc: T, changes: Record<string, unknown>): T {
  const out = structuredClone(doc) as Record<string, unknown>
  for (const [path, value] of Object.entries(changes)) {
    const keys = path.split('.')
    if (keys.some(k => k === '__proto__' || k === 'constructor' || k === 'prototype')) continue
    let at = out
    for (const k of keys.slice(0, -1)) {
      if (typeof at[k] !== 'object' || at[k] === null) at[k] = {}
      at = at[k] as Record<string, unknown>
    }
    const last = keys[keys.length - 1]
    if (value === undefined) delete at[last]; else at[last] = value
  }
  return out as T
}
