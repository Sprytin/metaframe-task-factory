import { rec } from './lang.ts'
import type { Doc, Store } from './store.ts'
import { originOf, REMOTE, repoName } from './repocheck.ts'

/**
 * Which code a task is about. Only the task keeps it; what a board or an organization
 * works on is read from its tasks, so one task about other code never moves the rest.
 */
export type Coded = Doc & { projectId: string; key: number; title: string; parentId?: string; sample?: boolean
  repo?: string       // a folder on the server or an address
  repoBy?: string     // the person or the agent who named it; absent: taken by default
  repoNot?: string[]  // what a person said it is not
}
export type Used = { repo: string; tasks: number }

/** The log line of a named code: a person's message older than it has been heard. */
export const CODE_IS = rec('events.app.code_is', { repo: '' })

/** The code of a board's tasks (or of a whole organization's), the most used first, the fresher on a tie. */
export function usedRepos(store: Store, orgId: string, projectId?: string, last = Infinity): Used[] {
  const tasks = (store.list('tasks', [orgId]) as Coded[]).filter(t => t.repo && !t.sample && (!projectId || t.projectId === projectId))
    .sort((a, b) => projectId ? b.key - a.key : Number(b.createdAt) - Number(a.createdAt)).slice(0, last)
  const n = new Map<string, number>()
  for (const t of tasks) n.set(t.repo!, (n.get(t.repo!) ?? 0) + 1)
  return [...n].map(([repo, tasks]) => ({ repo, tasks })).sort((a, b) => b.tasks - a.tasks)
}

/** Another organization works on it, none of its owners is one here, and this one has not worked on it yet. */
export function othersRepo(store: Store, repo: string, orgId: string): boolean {
  const name = repoName(repo)
  if (usedRepos(store, orgId).some(u => repoName(u.repo) === name)) return false
  const owners = (org: string) => (store.db.prepare(`SELECT user_id FROM members WHERE org_id = ? AND role = 'owner'`).all(org) as Array<{ user_id: string }>).map(m => m.user_id)
  const here = owners(orgId), orgs = new Set((store.all('tasks') as Coded[]).filter(t => t.repo && repoName(t.repo) === name).map(t => store.orgOf('tasks', t.id)!))
  return [...orgs].some(org => org !== orgId && !owners(org).some(u => here.includes(u)))
}

/** What the code is not, once `was` gave way to `now`, or to a new search. */
export function notThese(before: string[] = [], was?: string, now?: string): string[] | undefined {
  const all = [...new Set([...before, ...(was ? [was] : [])])].filter(r => r !== now)
  return all.length ? all : undefined
}

/** `owner/name` of a repository that is, or comes from, one on GitHub. */
export async function githubOf(repo: string): Promise<string | undefined> {
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(REMOTE.test(repo) ? repo : await originOf(repo).catch(() => undefined) ?? '')
  return m ? `${m[1]}/${m[2]}` : undefined
}

/**
 * Until 2026-12-13 a project kept one repository for all its tasks. Its tasks get it, done ones too (a new task begins from
 * what the board's last ones were about), its GitHub cards go on following it, and the project forgets it.
 * Returns a line per project with what it had: the way back.
 */
export function moveRepos(store: Store): string[] {
  return store.tx(() => (store.all('projects') as Array<Doc & { repo?: string; repoNot?: string[] }>).filter(p => 'repo' in p || 'repoNot' in p).map(p => {
    const orgId = store.orgOf('projects', p.id)!, repo = p.repo?.trim(), not = p.repoNot?.length ? p.repoNot : undefined
    let n = 0
    for (const t of store.find('tasks', 'projectId', p.id, orgId) as Coded[]) {
      if (t.sample || t.repo) continue
      const changes = { ...(repo ? { repo } : {}), ...(not && t.stepId !== 'done' ? { repoNot: not } : {}) }
      if (Object.keys(changes).length) { store.patch('tasks', t.id, changes, 'server'); n++ }
    }
    if (repo) for (const f of store.find('flows', 'projectId', p.id, orgId) as Array<Doc & { nodes?: Array<{ id: string; data?: { channel?: string } }> }>)
      for (const c of f.nodes ?? []) if (c.data?.channel === 'github') store.patch('flows', f.id, { [`inputs.${c.id}.repo`]: repo }, 'server')
    store.patch('projects', p.id, { repo: undefined, repoNot: undefined }, 'server')
    return `${p.id}: repo ${repo ?? 'none'}${not ? `, not ${not.join(', ')}` : ''} → ${n} tasks`
  }))
}
