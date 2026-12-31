import { isNamed, tr } from './lang.ts'
import { randomUUID } from 'node:crypto'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import { configDirOf, engineOf, pageLogin, providerOf, serverLogin, type Pool, type Sub } from './accounts.ts'
import type { Doc, Store } from './store.ts'
import { FALLBACK_MODELS, fitTo } from '../src/models.ts'
import { templateTeam } from '../src/templates.ts'

/**
 * A new org has no subscriptions until a person connects one. Its agents are there from the start, so the first one connected goes to them and to the main pool by itself.
 */
type Worker = Doc & { name: string; engine?: string; model: string; subscriptionId?: string }
type OnSubs = (agent: Doc) => boolean   // `Runtimes.onSubs` where it works

/** Somebody connected it: signed in to the plan (or to its program on this computer, `pageLogin`), or gave it a key. */
export const connected = (s: Sub): boolean => !!engineOf(s.provider) && (s.kind === 'api' ? !!s.secretName : pageLogin() ? !!configDirOf(s) : s.status === 'connected' && !s.demo)

/** The org's first connected subscription; a second one is the person's to hand out. */
export function giveFirst(store: Store, onSubs: OnSubs, id: string) {
  const s = store.get('subscriptions', id) as Sub | undefined
  if (!s || !connected(s) || store.get('orgs', s.orgId)?.demo) return
  if ((store.list('subscriptions', [s.orgId]) as Sub[]).some(x => x.id !== id && connected(x))) return
  give(store, onSubs, s.orgId, [s])
}

/** Agents and the main pool with no subscription get one of `ready`; a choice that is there stays. */
export function give(store: Store, onSubs: OnSubs, orgId: string, ready: Sub[]) {
  store.tx(() => {
    const had = store.list('pools', [orgId]) as Pool[], empty = had.find(p => isNamed('server.first_sub.main', p.name) && !p.members.length), members = [ready[0].id]
    if (empty) store.patch('pools', empty.id, { members }, 'server')
    else if (!had.length && pageLogin()) store.put('pools', { id: randomUUID().slice(0, 8), orgId, name: tr('server.first_sub.main'), members, strategy: 'most-left', slots: 4, createdAt: Date.now() }, orgId, 'server')
    const pools = store.list('pools', [orgId]) as Pool[], subs = store.list('subscriptions', [orgId]) as Sub[]
    for (const a of store.list('agents', [orgId]) as Worker[]) {
      const engine = a.engine ?? 'claude-code', provider = providerOf(engine)
      const ids = pools.find(p => p.id === a.subscriptionId)?.members ?? [a.subscriptionId], on = subs.filter(s => ids.includes(s.id))
      if (on.some(s => s.provider === provider)) continue
      const s = on.length ? ready.find(r => ids.includes(r.id)) : ready.find(r => r.provider === provider) ?? ready[0]
      // Antigravity and an agent on another machine work under that machine's sign-in: their engine stays
      if (!s || s.provider !== provider && (engine === 'antigravity' || !onSubs(a))) continue
      store.patch('agents', a.id, { ...(on.length ? {} : { subscriptionId: s.id }), ...(s.provider === provider ? {} : fitTo(s.provider, s.models ?? [], { engine, model: a.model })) }, 'server')
    }
  })
}

/** The provider has told its models for the first time (ChatGPT after its first run): the template agents leave the fallback ones for theirs. */
export function refit(store: Store, s: Sub) {
  if (s.provider !== 'openai' || !s.models?.length) return
  const refs = [s.id, ...(store.list('pools', [s.orgId]) as Pool[]).filter(p => p.members.includes(s.id)).map(p => p.id)]
  for (const a of store.list('agents', [s.orgId]) as Worker[]) {
    const t = templateTeam().find(x => x.name === a.name)
    if (!t || providerOf(a.engine ?? '') !== 'openai' || !FALLBACK_MODELS.openai.includes(a.model) || !refs.includes(a.subscriptionId ?? '')) continue
    const { model } = fitTo(s.provider, s.models, t)
    if (model !== a.model) store.patch('agents', a.id, { model }, 'server')
  }
}

/** What the record of a new org carried, the server's own marks included; anything more was put there by a person. */
const SEEDED = new Set(['id', 'orgId', 'name', 'provider', 'kind', 'models', 'createdAt', 'status', 'modelsFrom', 'modelsAt', 'modelsError'])
const SEEDED_NAME: Record<string, string> = { anthropic: 'Claude', openai: 'ChatGPT' }

/**
 * Once: the «Claude» and «ChatGPT» every org used to be made with go where nobody signed in to them, ran on them or
 * changed them. The database is copied into `dir` before that.
 */
export function dropSeeded(store: Store, onSubs: OnSubs, dir: string): { dropped: number; copy?: string } {
  if (serverLogin() || store.db.prepare(`SELECT v FROM meta WHERE k = 'no-seeded-subs'`).get()) return { dropped: 0 }
  const gone = (store.all('subscriptions') as Sub[]).filter(s => s.kind === 'plan' && s.name === SEEDED_NAME[s.provider] && Object.keys(s).every(k => SEEDED.has(k))
    && !store.find('runs', 'subscriptionId', s.id, s.orgId).length
    && (store.get('orgs', s.orgId)?.assistant as { subscriptionId?: string } | undefined)?.subscriptionId !== s.id)
  const copy = gone.length ? join(dir, `sdlc-before-no-seeded-subs-${Date.now()}.db`) : undefined
  if (copy) { store.db.prepare('VACUUM INTO ?').run(copy); chmodSync(copy, 0o600) }
  store.tx(() => {
    for (const s of gone) {
      for (const p of store.list('pools', [s.orgId]) as Pool[]) if (p.members.includes(s.id)) store.patch('pools', p.id, { members: p.members.filter(m => m !== s.id) }, 'server')
      for (const a of store.list('agents', [s.orgId]) as Worker[]) if (a.subscriptionId === s.id) store.patch('agents', a.id, { subscriptionId: undefined }, 'server')
      store.delete('subscriptions', s.id, 'server')
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('no-seeded-subs', ?)`).run(String(Date.now()))
  })
  for (const orgId of new Set(gone.map(s => s.orgId))) {
    const ready = (store.list('subscriptions', [orgId]) as Sub[]).filter(connected).sort((a, b) => Number(a.createdAt) - Number(b.createdAt))
    if (ready.length) give(store, onSubs, orgId, ready)
  }
  return { dropped: gone.length, copy }
}
