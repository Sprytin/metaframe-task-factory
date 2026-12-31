import { tr } from './i18n.ts'
import type { DBCore, DBCoreMutateRequest, DBCoreTable } from 'dexie'
import { db } from './db'
import { mergeThread } from './thread'

/**
 * The server is the source of truth; Dexie is its local cache, so every page keeps reading with useLiveQuery.
 * - Writes: a DBCore middleware sees every add/put/update/delete and sends it to the server (POST /api/ops), batched,
 *   retried, and kept in this tab's sessionStorage until the server took it, so a reload loses nothing typed offline.
 * - Reads: the leader tab of this browser (Web Lock) loads a snapshot of the user's orgs and then follows the server's
 *   change feed (SSE), applying each change in a transaction marked remote, which the middleware does not send back.
 * - The server sends every change back to its writer too (it may have changed it, e.g. a secret's value taken out);
 *   what this tab has not sent yet stays on top of it.
 */
export const SYNCED = ['orgs', 'projects', 'flows', 'tasks', 'agents', 'skills', 'subscriptions', 'pools', 'secrets', 'service', 'runs', 'connectors', 'people', 'runtimes'] as const
const SYNCED_SET = new Set<string>(SYNCED)
const SERVER_ONLY = new Set(['runs', 'people', 'runtimes'])
const QUEUE_KEY = 'sdlc-sync-queue'
export const USER_KEY = 'sdlc-synced-user'
const CLIENT_KEY = 'sdlc-client'

/** patch: `changes` sets key paths, `unset` removes them (JSON has no undefined). */
export type Op = { table: string; op: 'put' | 'patch' | 'delete'; id: string; doc?: unknown; changes?: Record<string, unknown>; unset?: string[] }
export type User = { id: string; email: string; name: string; photo?: string; tz?: string /* their time zone, as the server knows it */; lang?: string }
export type SyncState = { online: boolean; pending: number; error?: string }

const client = localStorage.getItem(CLIENT_KEY) ?? (() => { const id = crypto.randomUUID(); localStorage.setItem(CLIENT_KEY, id); return id })()
/** One for the page: the database may stay open over a hot update with the old module's middleware in it, which has to know
 *  the new module's snapshot from a person's edit. Otherwise clearing the cache would go to the server as deletions. */
const page = globalThis as { sdlcSync?: (to: (op: Op) => void) => void; sdlcRemote?: WeakSet<object> }
const remoteTx = page.sdlcRemote ??= new WeakSet<object>()
// per tab (sessionStorage): survives a reload of the tab, and tabs never overwrite each other's queue
let queue: Op[] = (() => { try { return JSON.parse(sessionStorage.getItem(QUEUE_KEY) ?? '[]') as Op[] } catch { return [] } })()
let state: SyncState = { online: true, pending: queue.length }
const listeners = new Set<(s: SyncState) => void>()
const setState = (s: Partial<SyncState>) => { state = { ...state, ...s }; for (const l of listeners) l(state) }
export const onSyncState = (fn: (s: SyncState) => void) => { listeners.add(fn); fn(state); return () => { listeners.delete(fn) } }

/** An op as it may be shown: a secret's value never reaches the console. */
function redact(op: Op): Op {
  if (op.table !== 'secrets') return op
  const hide = (o?: Record<string, unknown>) => o && ('value' in o ? { ...o, value: '•••' } : o)
  return { ...op, doc: hide(op.doc as Record<string, unknown> | undefined), changes: hide(op.changes) }
}

/** The server is not there (the proxy before it answers 502 to 504) rather than refused: it is worth asking again. */
export const away = (e: unknown) => { const s = (e as { status?: number }).status; return s === 0 || s === 502 || s === 503 || s === 504 }

export async function api<T = unknown>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const res = await fetch(path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-sdlc': '1' }, body: body === undefined ? undefined : JSON.stringify(body) })
    .catch(() => { throw Object.assign(new Error(tr('ui.admin_page.no_connection_to_the_server')), { status: 0 }) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error((data as { error?: string }).error ?? (away(res) ? tr('ui.login.the_server_is_not_responding_2') : `HTTP ${res.status}`)), { status: res.status })
  return data as T
}

// --- writes: the middleware ---

const isPropModification = (v: unknown) => typeof v === 'object' && v !== null && (v as object).constructor?.name === 'PropModification'

function record(table: string, req: DBCoreMutateRequest, before?: unknown[]) {
  const ops: Op[] = []
  if (req.type === 'add' || req.type === 'put') {
    const updates = req.type === 'put' ? req.updates : undefined
    req.values.forEach((v, i) => {
      const id = (v as { id: string }).id
      // Table.update gives what it changed as `changeSpec`: only that goes, a whole doc would take back what others changed meanwhile
      const spec = updates?.changeSpecs[i] ?? (req.type === 'put' && req.changeSpec || undefined)
      if (spec && !Object.values(spec).some(isPropModification)) {
        const changes: Record<string, unknown> = {}, unset: string[] = []
        for (const [k, x] of Object.entries(spec)) if (x === undefined) unset.push(k); else changes[k] = x
        ops.push({ table, op: 'patch', id, changes, ...(unset.length ? { unset } : {}) })
      } else ops.push({ table, op: 'put', id, doc: v })
    })
  } else if (req.type === 'delete') for (const k of req.keys) ops.push({ table, op: 'delete', id: String(k) })
  else if (req.type === 'deleteRange') for (const k of before ?? []) ops.push({ table, op: 'delete', id: String(k) })
  for (const op of ops) push(op)
}

/** A write that is not in the local cache: the feed brings it. A task's `comments` are only the new or changed messages. */
export function push(op: Op) { if (heir) return heir(op); queue.push(op); persist(); schedule() }
const showing = new Set<string>()
/**
 * The same for a text saved on every key, shown from the cache at once. The cache takes what is still owed when its turn comes,
 * one write at a time, and sends nothing: a write per key lagged for seconds and sent the older texts over the newest.
 */
export function pushShown(op: Op) {
  push(op)
  const key = `${op.table}/${op.id}`; if (showing.has(key)) return
  showing.add(key)
  db.transaction('rw', db.table(op.table), async tx => {
    remoteTx.add(tx.idbtrans); showing.delete(key)
    const cur = await db.table(op.table).get(op.id), mine = queue.filter(q => q.table === op.table && q.id === op.id)
    if (cur && mine.length && mine.every(q => q.op === 'patch')) await db.table(op.table).put(mine.reduce((d, q) => patched(d, q), cur))
  }).catch(e => { showing.delete(key); console.error('[sync] show', e) })
}
const FED_KEY = 'sdlc-sync-fed'
let owed = 0   // the server's number of the last write it took from this tab
const fedTo = new Set<() => void>()
const tellFed = () => { for (const fn of fedTo) fn() }
/** The cache has the feed up to here. Every tab reads the one cache, so every tab has to know. */
const fed = (seq: number) => { try { localStorage.setItem(FED_KEY, String(seq)) } catch { /* full */ } tellFed() }
const took = (seq = 0) => { owed = Math.max(owed, seq); tellFed() }
window.addEventListener('storage', e => { if (e.key === FED_KEY) tellFed() })
/** All this tab wrote has come back with the feed: another text in the cache is someone else's, not a late one of its own. */
export const caughtUp = () => !queue.length && Number(localStorage.getItem(FED_KEY)) >= owed
export const onFed = (fn: () => void) => { fedTo.add(fn); return () => { fedTo.delete(fn) } }
const sentTo = new Set<(op: Op, error?: string) => void>()
/** Hears of every write the server took, or why it refused. */
export const onSent = (fn: (op: Op, error?: string) => void) => { sentTo.add(fn) }
const answered = (op: Op, error?: string) => { for (const fn of sentTo) fn(op, error) }

const persist = () => { if (heir) return; try { sessionStorage.setItem(QUEUE_KEY, JSON.stringify(queue)) } catch { /* full: kept in memory */ } setState({ pending: queue.length }) }

db.use({
  stack: 'dbcore', name: 'sync',
  create(down: DBCore): DBCore {
    return {
      ...down,
      table(name: string): DBCoreTable {
        const t = down.table(name)
        if (!SYNCED_SET.has(name) || SERVER_ONLY.has(name)) return t
        return {
          ...t,
          async mutate(req) {
            const remote = remoteTx.has(req.trans as object)
            let before: unknown[] | undefined
            if (!remote && req.type === 'deleteRange') before = await t.query({ trans: req.trans, values: false, query: { index: t.schema.primaryKey, range: req.range } }).then(r => r.result)
            const res = await t.mutate(req)
            if (!remote && (enabled || heir)) record(name, req, before)
            return res
          },
        }
      },
    }
  },
})

let enabled = false
let heir: ((op: Op) => void) | undefined   // the module that took over from this one
let timer: number | undefined
let sending = false
let backoff = 500
let followTimer: number | undefined
function schedule(ms = 60) { if (enabled && timer === undefined) timer = window.setTimeout(() => { timer = undefined; flush() }, ms) }
/** A reconnect attempt that does nothing once signed out; only one is pending at a time. */
function followLater(ms: number, pre?: () => Promise<unknown>) {
  window.clearTimeout(followTimer)
  followTimer = window.setTimeout(() => {
    followTimer = undefined
    if (!enabled) return
    ;(pre ? pre() : Promise.resolve()).then(() => { if (enabled) follow() }).catch(e => { if (!enabled) return; if (e?.status === 401) window.dispatchEvent(new Event('sdlc-logout')); else followLater(3000) })
  }, ms)
}

type Failed = { i: number; error: string }
/** Puts the server's version of the docs behind refused ops back into the local cache (or removes them), without sending anything. */
async function rollback(ops: Op[]) {
  if (!enabled || !ops.length) return
  try {
    const snap = await getSnapshot()
    if (!enabled) return
    const seen = new Set<string>()
    await remote(async () => {
      for (const o of ops) {
        const key = `${o.table}/${o.id}`
        if (seen.has(key) || !SYNCED_SET.has(o.table) || SERVER_ONLY.has(o.table)) continue
        seen.add(key)
        const server = snap.tables[o.table]?.find(d => d.id === o.id)
        // what this tab still owes for the doc stays on top of the server's copy
        const mine = queue.filter(q => q.table === o.table && q.id === o.id)
        if (mine.some(q => q.op !== 'patch')) continue
        if (!server) await db.table(o.table).delete(o.id)
        else await db.table(o.table).put(mine.reduce((d, q) => patched(d, q), server))
      }
    })
  } catch (e) { console.error('[sync] rollback', e) }
}

/** Sends the queue in order; on a network error keeps it and retries with backoff. */
export async function flush(): Promise<void> {
  if (!enabled || sending || !queue.length) return
  sending = true
  const batch = queue.slice(0, 200)
  try {
    const res = await api<{ failed: Failed[]; seq?: number }>('/api/ops', { client, ops: batch })
    if (!enabled) { sending = false; return }
    queue = queue.slice(batch.length); persist()
    batch.forEach((op, i) => answered(op, res.failed.find(f => f.i === i)?.error)); took(res.seq)
    if (res.failed.length) {
      console.warn('[sync] refused', res.failed.map(f => ({ ...redact(batch[f.i]), error: f.error }))); setState({ error: res.failed[0].error })
      await rollback(res.failed.map(f => batch[f.i]).filter(Boolean))
    }
    backoff = 500
    setState({ online: true })
  } catch (e) {
    if (!enabled) { sending = false; return }
    const status = (e as { status?: number }).status
    if (status === 401) { sending = false; window.dispatchEvent(new Event('sdlc-logout')); return }
    if (status && status < 500) {
      // a 4xx for the batch: send the ops one by one so only the refused one is dropped (not retried forever)
      const dropped: Op[] = []
      let net = false
      for (const op of batch) {
        if (!enabled) break
        try {
          const one = await api<{ failed: Failed[]; seq?: number }>('/api/ops', { client, ops: [op] })
          queue = queue.slice(1); persist(); answered(op, one.failed[0]?.error); took(one.seq)
          if (one.failed.length) { dropped.push(op); console.warn('[sync] refused', { ...redact(op), error: one.failed[0].error }); setState({ error: one.failed[0].error }) }
        } catch (e2) {
          const s2 = (e2 as { status?: number }).status
          if (s2 === 401) { sending = false; window.dispatchEvent(new Event('sdlc-logout')); return }
          if (s2 && s2 < 500) { queue = queue.slice(1); persist(); answered(op, (e2 as Error).message); dropped.push(op); console.warn('[sync] refused', { ...redact(op), error: (e2 as Error).message }); setState({ error: (e2 as Error).message }) }
          else { net = true; break }
        }
      }
      if (enabled) await rollback(dropped)
      if (net) { setState({ online: false }); backoff = Math.min(backoff * 2, 15_000) }
    } else { setState({ online: false }); backoff = Math.min(backoff * 2, 15_000) }
    sending = false
    schedule(backoff); return
  }
  sending = false
  if (queue.length) schedule(0)
}

/** Resolves when every write this tab made has reached the server (or after maxMs, so a dead server cannot hang a caller). */
export async function settled(maxMs = 8000): Promise<void> {
  const end = Date.now() + maxMs
  flush()
  while ((queue.length || sending) && Date.now() < end) await new Promise(r => setTimeout(r, 50))
}

// --- reads: snapshot and feed ---

/** Runs fn in a transaction the middleware will not send back. */
async function remote(fn: () => Promise<void>) {
  await db.transaction('rw', SYNCED.map(t => db.table(t)), async tx => { remoteTx.add(tx.idbtrans); await fn() })
}

/** `runIds`: `runs` has only those changed since the ones this browser has, these are all that should be here. */
type Snapshot = { seq: number; tables: Record<string, Array<{ id: string }>>; runIds?: string[] }
/**
 * The cache has every run up to here; not set when it may have missed one. The runs are nearly the whole snapshot, 65 of 67 MB, and only
 * the server writes them: taken anew on every reconnect, so after every release, they froze the board for a second and more.
 */
const RUNS_KEY = 'sdlc-sync-runs'
const runsTo = (seq?: number) => { try { if (seq) localStorage.setItem(RUNS_KEY, String(seq)); else localStorage.removeItem(RUNS_KEY) } catch { /* full: the older mark brings more, not less */ } }
async function getSnapshot(): Promise<Snapshot> {
  const from = localStorage.getItem(RUNS_KEY)
  if (from) {
    const s = await api<Snapshot>(`/api/snapshot?runs=${from}`)
    const have = new Set([...await db.runs.toCollection().primaryKeys(), ...(s.tables.runs ?? []).map(r => r.id)])
    if (!s.runIds || s.runIds.every(id => have.has(id))) return s   // else an organization just joined: its runs are older than the mark
  }
  return api<Snapshot>('/api/snapshot')
}
async function applySnapshot(s: Snapshot) {
  await remote(async () => {
    for (const t of SYNCED) {
      const table = db.table(t), docs = s.tables[t] ?? []
      if (t === 'runs' && s.runIds) { const all = new Set(s.runIds); await table.bulkDelete((await table.toCollection().primaryKeys()).filter(id => !all.has(id as string))) }
      else await table.clear()
      for (let i = 0; i < docs.length; i += 25) await table.bulkPut(docs.slice(i, i + 25))   // the page draws between the parts
    }
    // what this tab wrote and the server has not taken yet stays on top of the snapshot
    for (const q of queue) {
      const table = db.table(q.table)
      if (q.op === 'delete') await table.delete(q.id)
      else if (q.op === 'put') await table.put(q.doc)
      else { const cur = await table.get(q.id); if (cur) await table.put(patched(cur, q)) }
    }
  })
  fed(s.seq); runsTo(s.seq)
}

type Event = { seq: number; table: string; op: 'put' | 'delete'; id: string; doc?: { id: string } }
let pendingEvents: Event[] = []
let applying = false
async function applyEvents() {
  if (applying) return
  applying = true
  while (pendingEvents.length) {
    const batch = pendingEvents; pendingEvents = []
    await remote(async () => {
      for (const e of batch) {
        if (!SYNCED_SET.has(e.table)) continue
        // what this tab is still sending stays on top of the server's copy
        const mine = queue.filter(q => q.table === e.table && q.id === e.id)
        if (mine.some(q => q.op !== 'patch')) continue
        if (e.op === 'delete') await db.table(e.table).delete(e.id)
        else if (e.doc) await db.table(e.table).put(mine.reduce((d, q) => patched(d, q), e.doc))
      }
    }).then(() => { const to = batch[batch.length - 1].seq; fed(to); if (localStorage.getItem(RUNS_KEY)) runsTo(to) }).catch(err => { runsTo(); console.error('[sync] apply', err) })
  }
  applying = false
}

function patched<T extends object>(doc: T, op: Op): T {
  const out = structuredClone(doc) as Record<string, unknown>
  const set = (path: string, v: unknown) => {
    const keys = path.split('.'); let at = out
    for (const k of keys.slice(0, -1)) { if (typeof at[k] !== 'object' || at[k] === null) at[k] = {}; at = at[k] as Record<string, unknown> }
    if (v === undefined) delete at[keys[keys.length - 1]]; else at[keys[keys.length - 1]] = v
  }
  for (const [k, v] of Object.entries(op.changes ?? {})) set(k, op.table === 'tasks' && k === 'comments' ? mergeThread((out.comments ?? []) as Array<{ id: string }>, v as Array<{ id: string }>) : v)
  for (const k of op.unset ?? []) set(k, undefined)
  return out as T
}

/** The feed says «read your account again» (an invitation, a role, a membership); src/account.ts listens. */
export const ACCOUNT_EVENT = 'sdlc:account'

let source: EventSource | null = null
/** Set while this tab follows the feed: a fresh snapshot that holds the feed's events back until it is in. */
let reload: (() => Promise<void>) | null = null
/** Leader: flush what is owed, take a snapshot, then follow the feed; on a broken feed, the same again. */
async function follow(): Promise<void> {
  if (!enabled) return
  await flush()
  if (!enabled) return
  let buffered: Event[] = []
  let ready = false
  let loading: Promise<void> = Promise.resolve()
  const load = async () => {
    ready = false; pendingEvents = []   // the snapshot asked for now has them
    const snap = await getSnapshot().catch(e => { ready = true; throw e })
    if (!enabled) return
    await applySnapshot(snap)
    ready = true
    pendingEvents.push(...buffered.filter(e => e.seq > snap.seq)); buffered = []; applyEvents()
  }
  source?.close()
  source = new EventSource(`/api/events?client=${encodeURIComponent(client)}`)
  let warned = false
  source.onmessage = m => {
    let e: Event
    try { e = JSON.parse(m.data) as Event } catch { if (!warned) { warned = true; console.warn('[sync] malformed feed frame ignored') } return }
    if (!enabled) return
    if ((e as { account?: boolean }).account) { window.dispatchEvent(new Event(ACCOUNT_EVENT)); return }
    if (ready) { pendingEvents.push(e); applyEvents() } else buffered.push(e)
  }
  source.onerror = () => {
    setState({ online: false })
    source?.close(); source = null; reload = null
    followLater(2000, () => api('/api/me'))
  }
  source.onopen = async () => {
    setState({ online: true })
    try {
      loading = load(); await loading
      reload = () => (loading = loading.catch(() => {}).then(load))
      window.dispatchEvent(new Event(ACCOUNT_EVENT))   // an invitation that came while the feed was down
    } catch (e) {
      // no snapshot, no feed: start over in a moment rather than buffer forever
      console.error('[sync] snapshot', e)
      source?.close(); source = null; reload = null
      followLater(3000)
    }
  }
}

/**
 * Signs this browser's data in: the first time a browser meets an account that has nothing yet, what the browser had
 * (the prototype's own data: cycles, agents, skills a person shaped) is imported as that account's, without the
 * prototype's generated samples; a browser that belonged to someone else starts clean. `me`: the account's /api/me, already
 * asked; true when the browser's data went over, so the account has organizations `me` does not list.
 */
export async function start(user: User, me: { orgs: unknown[] }): Promise<boolean> {
  const owner = localStorage.getItem(USER_KEY)
  let imported = false
  if (owner !== user.id) {
    const local = await db.orgs.count()
    if (!owner && !me.orgs.length && local) {
      const tables: Record<string, unknown[]> = {}
      for (const t of SYNCED) if (!SERVER_ONLY.has(t)) tables[t] = await db.table(t).toArray()
      // the prototype's generated samples stay behind (the server drops them too); a task a person made there comes
      // along held, so no agent starts on it until someone moves it
      tables.tasks = (tables.tasks as Array<Record<string, unknown>>).filter(t => !t.sample).map(t => ({ ...t, hold: true }))
      await api('/api/import', { tables }); imported = true
    }
    queue = []; persist()
    await applySnapshot(await getSnapshot())
    localStorage.setItem(USER_KEY, user.id)
  }
  if (heir) return imported
  enabled = true
  schedule(0)
  // one tab per browser follows the feed; the others read the same IndexedDB
  // (the lock is held for the tab's life: signing in again in the same tab goes on with it, not behind it)
  if (leads || !navigator.locks) void follow()
  else if (!asked) { asked = true; void navigator.locks.request('sdlc-feed', () => new Promise<void>(done => { if (heir) return done(); unlock = done; leads = true; void follow() })) }
  return imported
}
let asked = false, leads = false, unlock = () => {}

/**
 * A release replaces this module in an open page (Vite's hot update) and the old one lives on in it. Two of them would
 * send the same queue and each wipe what the other keeps, so the new one takes over: the queue is in sessionStorage, the
 * old one stops, lets the feed go and hands on what its page still writes.
 */
page.sdlcSync?.(push)
page.sdlcSync = to => { heir = to; halt(); unlock() }

/** Takes a fresh snapshot now, e.g. after this user joined or left an org: what the server no longer lets them see drops out of the local data at once. */
export async function resync(): Promise<void> { if (reload) await reload(); else await applySnapshot(await getSnapshot()) }

function halt() {
  enabled = false
  window.clearTimeout(timer); timer = undefined
  window.clearTimeout(followTimer); followTimer = undefined
  source?.close(); source = null; reload = null
  pendingEvents = []
}

/** Sign-out: this browser forgets the account's data. */
export async function forget() {
  halt()
  queue = []; persist(); owed = 0
  localStorage.removeItem(USER_KEY); localStorage.removeItem(FED_KEY); runsTo()
  await remote(async () => { for (const t of SYNCED) await db.table(t).clear() })
}
