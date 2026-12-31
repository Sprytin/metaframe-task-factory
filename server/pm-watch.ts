import { inLang, quoted, tr } from './lang.ts'
import type { Change, Doc, Table } from './store.ts'
import { shortId } from './flow-edit.ts'
import { HttpError, type User } from './auth.ts'
import type { PmTools, ToolDeps, Turn } from './pm-tools.ts'

/**
 * What the project manager follows: an order like «когда обе выпустят, запусти третью» outlives the answer it
 * was given in. A watch keeps the order, its tasks and their last seen state; server/pm.ts wakes the manager when one of
 * them changes or the time comes. An event stays in the watch until a turn has dealt with it, so a restart, a spent
 * plan or a person who writes in the middle loses nothing.
 */
/** Where a conversation of a manager is kept: the project's record, or the organization's for «org/<id>» (no id of a record has a slash). */
export const homeOf = (id: string): [Table, string] => id.startsWith('org/') ? ['orgs', id.slice(4)] : ['projects', id]

interface Seen { sig: string; name: string; words: string }
export interface Watch {
  /** projectId: whose manager follows, as `homeOf` reads it */
  id: string; projectId: string; orgId: string; userId: string; title: string; plan: string
  tasks: string[]; seen: Record<string, Seen>; at?: number
  until?: number; maxWakes?: number; maxUsd?: number                // only what the person asked for: there are none by default
  news: string[]; due?: number; retry?: number                      // due: when the collected news wakes the manager; retry: not before
  did: Array<{ text: string; link?: string }>                       // done by a turn that was cut before it could say so
  quiet?: Array<{ text: string }>                                   // run or looked at in turns that had nothing to say: shown with the next words
  wakes: number; usd: number; fails: number; ended?: boolean
}
export interface WatchOrder { id?: string; title?: string; plan?: string; tasks?: string[]; check_in_min?: number | null; days?: number | null; max_wakes?: number | null; max_usd?: number | null }

const DAY = 86_400_000, MAX_WATCHES = 10
/** The tightest of the limits that are set. */
export const least = (l: Array<number | undefined>) => { const n = l.filter(x => x !== undefined); return n.length ? Math.min(...n) : undefined }
const when = (at: number) => new Date(at).toLocaleString('sv').slice(0, 16)
const line = (s: string, max = 120) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t }
type Task = Doc & { key: number; title: string; stepId: string; state: string; flowId: string; projectId: string; error?: string }

export class Watches {
  private d: Pick<ToolDeps, 'store' | 'auth'> & { tools: PmTools; windowMs: number }
  private all = new Map<string, Watch>()
  private acting = new Map<string, number>()   // tasks a call of a manager is changing right now
  private callers: string[] = []               // and whose calls those are: what one manager does is news to another
  constructor(deps: Watches['d']) {
    this.d = deps
    deps.store.db.exec(`CREATE TABLE IF NOT EXISTS pm_watches (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL)`)
    for (const r of deps.store.db.prepare(`SELECT data FROM pm_watches ORDER BY rowid`).all() as Array<{ data: string }>) { const w = JSON.parse(r.data) as Watch; this.all.set(w.id, w) }
    deps.store.onChange(c => this.hear(c))
  }

  of(projectId: string) { return [...this.all.values()].filter(w => w.projectId === projectId) }
  list() { return [...this.all.values()] }
  has(w: Watch) { return this.all.get(w.id) === w }
  get(id: string) { return this.all.get(id) }
  user(w: Watch): User | undefined { return (this.d.auth.members(w.orgId).users as unknown as User[]).find(u => u.id === w.userId) }

  // ── what happens to the tasks ──────────────────────────────────────────────────────────────────────────────────
  private hear(c: Change) {
    if ((c.table === 'projects' || c.table === 'orgs') && c.op === 'delete') for (const w of this.of(c.table === 'orgs' ? `org/${c.id}` : c.id)) this.remove(w)
    if (c.table !== 'tasks' || this.acting.has(c.id)) return
    this.look(c.id, c.origin === 'pm' ? w => !this.callers.length || this.callers.includes(w.projectId) : undefined)
  }
  /** Compares a task with what each watch saw last. `own`: its manager did it, it is no news to it. */
  private look(id: string, own?: (w: Watch) => boolean) {
    for (const w of this.all.values()) {
      if (!w.tasks.includes(id)) continue
      const was = w.seen[id], lang = this.d.auth.langOf(w.userId), now = inLang(lang, () => this.state(w, id))
      if (was?.sig === now.sig) continue
      w.seen[id] = now
      // an agent taking the task up where it stands is the work going on
      const quiet = own?.(w) || !was || now.sig.endsWith('|work') && was.sig.split('|')[0] === now.sig.split('|')[0]
      if (!quiet) this.news(w, [inLang(lang, () => tr('server.pm_watch.was_now', { nowName: now.name, words: was.words, words2: now.words }))])
      this.save(w)
    }
  }
  news(w: Watch, lines: string[], at = Date.now() + this.d.windowMs) { w.news = [...w.news, ...lines].slice(-50); w.due ??= at }
  private turn(w: Pick<Watch, 'orgId' | 'projectId'>): Turn { return { as: { kind: 'pm', by: '' }, orgId: w.orgId, projectId: w.projectId.startsWith('org/') ? '' : w.projectId, chat: w.projectId.startsWith('org/') ? w.projectId : undefined, act: () => {}, hold: () => {} } }
  private state(w: Pick<Watch, 'orgId' | 'projectId'> & { seen?: Watch['seen'] }, id: string): Seen {
    const x = this.d.store.get('tasks', id) as Task | undefined, t = this.turn(w)
    if (!x || (t.chat ? this.d.store.orgOf('tasks', id) !== w.orgId : x.projectId !== w.projectId)) return { sig: 'gone', name: w.seen?.[id]?.name ?? id, words: tr('server.pm_watch.deleted') }
    const f = this.d.tools.flows(t).find(y => y.id === x.flowId), kind = f?.nodes.find(n => n.id === x.stepId)?.data.kind, name = `${this.d.tools.key(t, x)} ${quoted(line(x.title))}`
    if (x.stepId === 'done' || kind === 'end') return { sig: 'done', name, words: tr('server.pm_watch.done') }
    const state = x.state === 'queued' || x.state === 'running' ? 'work' : x.state
    const words = { work: tr('shared.pm_watch.in_progress'), waiting: kind === 'human' ? tr('server.pm_watch.waits_for_a_person') : tr('server.pm_watch.the_agent_waits_for_a'), failed: tr('server.pm_watch.failed', { error: x.error ? `: ${line(x.error, 300)}` : '' }), stopped: tr('prompts.pm_tools.stopped') }[state] ?? state
    return { sig: `${x.stepId}|${state}`, name, words: `${quoted(this.d.tools.stepName(f, x.stepId))}, ${words}` }
  }
  private over(w: Watch) { return w.tasks.every(id => ['done', 'gone'].includes(this.state(w, id).sig)) }
  /** A call of the manager: what it does to the tasks it names does not wake it. */
  async own<T>(caller: string, ids: string[], run: () => Promise<T>): Promise<T> {
    this.callers.push(caller)
    for (const id of ids) this.acting.set(id, (this.acting.get(id) ?? 0) + 1)
    try { return await run() } finally {
      this.callers.splice(this.callers.indexOf(caller), 1)
      for (const id of ids) { const n = this.acting.get(id)! - 1; if (n) this.acting.set(id, n); else this.acting.delete(id); this.look(id, w => w.projectId === caller) }
    }
  }

  // ── what the manager orders ────────────────────────────────────────────────────────────────────────────────────
  /** `during`: the watches this turn was woken by; what it starts then shares their limits, or a watch could renew itself for ever. */
  put(t: Turn, a: WatchOrder, during?: Watch[]): string {
    const home = t.chat ?? t.projectId, old = a.id ? this.of(home).find(w => w.id === a.id) : undefined, now = Date.now()
    if (a.id && !old) throw new HttpError(404, tr('prompts.pm_watch.there_is_no_watch', { aId: a.id }))
    if (!old && this.of(home).length >= MAX_WATCHES) throw new HttpError(409, tr('prompts.pm_watch.there_are_already_watches_end', { MAXWATCHES: MAX_WATCHES }))
    const title = line(a.title ?? old?.title ?? '', 80), plan = (a.plan ?? old?.plan ?? '').trim()
    if (!title || !plan) throw new HttpError(400, tr('prompts.pm_watch.title_and_plan_are_needed'))
    const at = a.check_in_min === null ? undefined : a.check_in_min ? now + a.check_in_min * 60_000 : old?.at, tasks = [...new Set(a.tasks ?? old?.tasks ?? [])]
    const w: Watch = { id: old?.id ?? shortId(), projectId: home, orgId: t.orgId, title, plan, tasks, at, news: old?.news ?? [], due: old?.due, did: old?.did ?? [], fails: 0,
      userId: t.user!.id,   // its turns act with the rights of whoever wrote the order last
      seen: Object.fromEntries(tasks.map(id => [id, old?.seen[id] ?? this.state({ orgId: t.orgId, projectId: home }, id)])),
      until: a.days ? now + a.days * DAY : a.days === null ? undefined : old?.until, maxWakes: a.max_wakes === null ? undefined : a.max_wakes ?? old?.maxWakes, maxUsd: a.max_usd === null ? undefined : a.max_usd ?? old?.maxUsd, wakes: 0, usd: 0 }
    if (during?.length) Object.assign(w, { until: least([w, ...during].map(x => x.until)), maxWakes: least([w, ...during].map(x => x.maxWakes)), maxUsd: least([w, ...during].map(x => x.maxUsd)), wakes: Math.max(...during.map(x => x.wakes)), usd: Math.max(...during.map(x => x.usd)) })
    if (w.at === undefined && this.over(w)) throw new HttpError(400, tasks.length ? tr('prompts.pm_watch.these_tasks_are_already_done') : tr('prompts.pm_watch.tasks_or_check_in_min'))
    const keep = old ? Object.assign(old, w, { ended: undefined, retry: undefined }) : w
    this.all.set(keep.id, keep); this.save(keep); this.show(home)
    t.act(old ? tr('server.pm_watch.changed_the_watch', { title }) : tr('server.pm_watch.watching', { title }))
    return tr('prompts.pm_watch.watch', { keepId: keep.id, about: this.about(keep) })
  }
  end(t: Turn, id: string, during?: Watch[]): string {
    const w = this.of(t.chat ?? t.projectId).find(x => x.id === id)
    if (!w) throw new HttpError(404, tr('prompts.pm_watch.there_is_no_watch_2', { id }))
    // the turn it woke is still at work: it goes when the turn has said what it did
    if (during?.includes(w)) { w.ended = true; return tr('prompts.pm_watch.ended') }
    this.remove(w); t.act(tr('server.pm_watch.no_longer_watching', { wTitle: w.title }))
    return tr('prompts.pm_watch.ended')
  }
  private about(w: Watch) { return tr('prompts.pm_watch.wtitle_taskslength_tasks_tasks_wat', { wTitle: w.title, tasksLength: !!(w.tasks.length), tasks: (w.tasks.length) ? w.tasks.map(id => this.state(w, id).name).join(', ') : '', wAt: !!(w.at), wAt2: (w.at) ? when(w.at) : '', limits: this.limits(w) || tr('prompts.pm_watch.no_limit') }) }
  private limits(w: Watch) { return [w.maxWakes ? tr('prompts.pm_watch.wake_ups_of', { wakes: w.wakes, maxWakes: w.maxWakes }) : '', w.maxUsd ? tr('prompts.pm_watch.of', { usd: w.usd.toFixed(2), maxUsd: w.maxUsd }) : '', w.until ? tr('shared.pm_watch.until', { until: when(w.until) }) : ''].filter(Boolean).join(', ') }
  /** For the manager's message: what it follows now. */
  lines(projectId: string) { return this.of(projectId).map(w => tr('prompts.pm_watch.asked_by', { wId: w.id, about: this.about(w), userName: line(this.user(w)?.name ?? '?'), plan: line(w.plan, 2000) })) }
  /** For the turn a watch woke. */
  event(w: Watch): string {
    const last = (w.at === undefined || w.at <= Date.now()) && this.over(w)
    return [tr('prompts.pm_watch.watch_request', { wId: w.id, wTitle: w.title, plan: w.plan }),
      ...(w.news.length ? [tr('prompts.pm_watch.it_happened', { news: w.news.join('; ') })] : []), ...(w.at && w.at <= Date.now() ? [tr('prompts.pm_watch.the_time_of_the_check')] : []),
      ...(w.tasks.length ? [tr('prompts.pm_watch.the_tasks_now', { tasks: w.tasks.map(id => { const s = this.state(w, id); return `${s.name}: ${s.words}` }).join('; ') })] : []),
      ...(w.did.length ? [tr('prompts.pm_watch.already_done_by_you_in', { did: w.did.map(d => d.text).join('; ') })] : []),
      ...(last ? [tr('prompts.pm_watch.this_watch_will_not_wake')] : []),
      ...(this.limits(w) ? [tr('prompts.pm_watch.the_persons_limit', { limits: this.limits(w) })] : [])].join('\n')
  }

  // ── when ───────────────────────────────────────────────────────────────────────────────────────────────────────
  ready(w: Watch) { const now = Date.now(); return (w.retry ?? 0) <= now && (w.news.length > 0 && (w.due ?? 0) <= now || !!w.at && w.at <= now) }
  /** Why it stops by itself, if it does. An event not dealt with yet gets its turn first, unless the turns fail. */
  stops(w: Watch): string | undefined {
    if (!this.user(w)) return tr('server.pm_watch.the_person_who_asked_is')
    if (w.maxWakes && w.wakes >= w.maxWakes) return tr('server.pm_watch.i_have_already_woken_times', { wakes: w.wakes })
    if (w.maxUsd && w.usd >= w.maxUsd) return tr('server.pm_watch.i_have_spent_that_is', { usd: w.usd.toFixed(2) })
    const pending = w.news.length > 0 || !!w.at && w.at <= Date.now()
    if (w.until && w.until <= Date.now() && (!pending || w.fails)) return tr('server.pm_watch.the_time_is_up')
  }
  /** A turn has dealt with the first `told` of the news and this time; true when nothing can wake the watch any more. */
  done(w: Watch, told: number, at?: number): boolean {
    w.news = w.news.slice(told); w.due = w.news.length ? Date.now() + this.d.windowMs : undefined
    if (at && w.at === at && at <= Date.now()) w.at = undefined
    w.did = []; w.fails = 0; w.retry = undefined
    return !!w.ended || !w.news.length && w.at === undefined && this.over(w)
  }

  // ── kept ───────────────────────────────────────────────────────────────────────────────────────────────────────
  save(w: Watch) { if (this.has(w)) this.d.store.db.prepare(`INSERT INTO pm_watches (id, project_id, data) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data`).run(w.id, w.projectId, JSON.stringify(w)) }
  remove(w: Watch) { this.all.delete(w.id); this.d.store.db.prepare(`DELETE FROM pm_watches WHERE id = ?`).run(w.id); this.show(w.projectId) }
  /** What people see of the watches, in the project's or the organization's record. */
  show(projectId: string) {
    const at = homeOf(projectId), p = this.d.store.get(...at) as (Doc & { watches?: unknown }) | undefined
    const view = this.of(projectId).map(w => ({ id: w.id, title: w.title, tasks: w.tasks, ...(w.at ? { at: w.at } : {}), ...(w.until ? { until: w.until } : {}), who: this.user(w)?.name ?? '' }))
    if (p && JSON.stringify(p.watches ?? []) !== JSON.stringify(view)) this.d.store.patch(...at, { watches: view }, 'server')
  }
  /** The server is up again: what changed while it was down is news, and a turn it cut may run again. */
  start() {
    for (const w of this.all.values()) { w.ended = undefined; for (const id of w.tasks) this.look(id) }
    for (const p of this.d.store.all('projects')) this.show(p.id)
    for (const o of this.d.store.all('orgs')) this.show(`org/${o.id}`)
  }
}
