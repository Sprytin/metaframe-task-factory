import type { Store } from './store.ts'
import type { Auth } from './auth.ts'
import { PM_AGENT } from '../src/templates.ts'

/** The lists of tools the product itself has put on agents, word for word and in this order: a person's own differs at least in order. */
const LISTS = new Set([
  'Read,Edit,Write,Bash,Grep,Glob', 'Read,Grep,Glob,Bash', 'Read,Grep,Glob,Bash,Write',   // the templates
  'Read,Write,WebSearch,WebFetch', 'Read,Grep,Glob', 'Read,Grep,Glob,WebSearch,WebFetch',   // the business project, «Новый агент», a drafted cycle
  'Read,Edit,Write,Bash,Grep,Glob,WebSearch,WebFetch,Task,NotebookEdit',   // made by the project manager
])
/** The limits it put: turns, dollars, minutes. */
const LIMITS = new Set(['120/8/90', '80/4/60', '80/5/60', '70/4/60', '60/4/45', '60/3/45', '60/3/30', '60/10/30', '50/3/45', '50/2/30', '40/3/30', '40/1/30', '30/1/20'])

/**
 * Agents are whole sessions of their engine: the
 * tools and limits the product had put on them go, once. A list or limits a person has touched stay as they are, and so
 * does the project manager, who works from the chat (server/pm.ts).
 */
export function wholeAgents(store: Store): string[] {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'whole-agents'`).get()) return []
  const done: string[] = []
  store.tx(() => {
    for (const a of store.all('agents') as Array<{ id: string; name?: string; lifetime?: string; tools?: string[]; maxTurns?: number; budgetUsd?: number; timeoutMin?: number }>) {
      if (a.name === PM_AGENT) continue
      const c = { ...(a.tools && LISTS.has(a.tools.join()) ? { tools: undefined } : {}),
        ...(LIMITS.has([a.maxTurns, a.budgetUsd, a.timeoutMin].join('/')) ? { maxTurns: undefined, budgetUsd: undefined, timeoutMin: undefined } : {}) }
      if (Object.keys(c).length) { store.patch('agents', a.id, c, 'server'); done.push(String(a.name)) }
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('whole-agents', ?)`).run(String(Date.now()))
  })
  return done
}

/**
 * Opus 5.6 instead of Opus 5.5, once. `orgs`: where
 * to do it; none: every org (dev). On prod only the admins' orgs: other people's choice of a model stays theirs.
 */
export function newOpus(store: Store, orgs?: Set<string>): string[] {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'opus-5-6'`).get()) return []
  const done: string[] = []
  store.tx(() => {
    for (const a of store.all('agents') as Array<{ id: string; orgId: string; name?: string; model?: string }>) {
      if (a.model !== 'claude-opus-5-5' || (orgs && !orgs.has(a.orgId))) continue
      store.patch('agents', a.id, { model: 'claude-opus-5-6' }, 'server'); done.push(String(a.name))
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('opus-5-6', ?)`).run(String(Date.now()))
  })
  return done
}

/** The orgs these people own: where they are only members, the choice is the owner's. */
export const ownedBy = (auth: Auth, emails: string[]) =>
  new Set(emails.flatMap(e => { const u = auth.byEmail(e); return u ? auth.orgsOf(u.id).filter(o => auth.roleIn(o, u.id) === 'owner') : [] }))
