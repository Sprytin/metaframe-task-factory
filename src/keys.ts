// A task's number as people, agents and MCP clients all see it: one function for the page and the server.

/** Short project key, as in Jira: DataFrame → DF, «Разработка» → RAZ. */
const TR: Record<string, string> = { а: 'A', б: 'B', в: 'V', г: 'G', д: 'D', е: 'E', ё: 'E', ж: 'ZH', з: 'Z', и: 'I', й: 'I', к: 'K', л: 'L', м: 'M', н: 'N', о: 'O', п: 'P', р: 'R', с: 'S', т: 'T', у: 'U', ф: 'F', х: 'H', ц: 'C', ч: 'CH', ш: 'SH', щ: 'SCH', ы: 'Y', э: 'E', ю: 'YU', я: 'YA' }
export function projectKey(p?: { name?: string; key?: string }): string {
  if (!p) return 'TSK'
  if (p.key) return p.key
  const name = p.name ?? '', words = name.split(/[\s_-]+/).filter(Boolean)
  const caps = name.match(/[A-ZА-Я]/g) ?? []   // i18n: letters of a Russian keyboard too
  const latin = (s: string) => [...s.toLowerCase()].map(ch => TR[ch] ?? (/[a-z0-9]/.test(ch) ? ch.toUpperCase() : '')).join('')
  if (words.length > 1) return latin(words.slice(0, 3).map(w => w[0]).join('')) || 'TSK'
  if (caps.length >= 2) return latin(caps.slice(0, 3).join(''))
  return latin(name).slice(0, 3) || 'TSK'
}
export const taskId = (p: Parameters<typeof projectKey>[0], t: { key: number }) => `${projectKey(p)}-${t.key}`
/** Whether a number's prefix names this project. A project without its own key was «T» to its agents, and their old words stand. */
export const isKey = (p: Parameters<typeof projectKey>[0], prefix: string) => { const w = prefix.toUpperCase(); return w === projectKey(p).toUpperCase() || (!p?.key && w === 'T') }

/** The number of a project's next task: never one a deleted task had, or a link to it would open another task. */
export const nextKey = (p: { id: string; lastKey?: number }, tasks: Array<{ projectId: string; key: number }>) =>
  tasks.reduce((m, t) => t.projectId === p.id ? Math.max(m, Number(t.key) || 0) : m, p.lastKey ?? 0) + 1

/** The name itself, or with the next number while another has it: steps, `@name` and a run's environment find agents and secrets by name. `dev` and `DEV` are one: `@name` does not tell them apart. */
export function freeName(want: string, taken: string[], gap = ' '): string {
  const has = new Set(taken.map(t => t.toLowerCase()))
  let name = want
  for (let i = 2; has.has(name.toLowerCase()); i++) name = `${want}${gap}${i}`
  return name
}

/** A project as its task numbers know it; an organization keeps the deleted ones in `gone`, so that another one with the key is not taken for them. */
export type Named = { id: string; name?: string; key?: string; pastKeys?: string[]; lastKey?: number }
export const keyHolders = <P extends Named>(projects: P[], orgs: Array<{ gone?: Named[] }>): Named[] => [...projects, ...orgs.flatMap(o => o.gone ?? [])]
type Numbered = { id: string; key: number; projectId: string }
const keysOf = (p: Named) => [projectKey(p), ...(p.pastKeys ?? [])].map(k => k.toUpperCase())
/** A task as its address says it, #/task/ABC-41. While another project has, or once had, the same key, the id follows it: ABC-41/7be573bd. */
export function taskRef(t: Numbered, projects: Named[]): string {
  const p = projects.find(x => x.id === t.projectId)
  if (!p) return t.id
  const key = projectKey(p).toUpperCase()
  return projects.some(x => x !== p && keysOf(x).includes(key)) ? `${taskId(p, t)}/${t.id}` : taskId(p, t)
}
/**
 * The tasks an address may mean: by id (the old links), else by number, under a key the project had before too. Not `sure`:
 * several have it, or another project with the key had that number and the task is gone. Then only a person can say which.
 */
export function tasksAt<T extends Numbered>(ref: string, tasks: T[], projects: Named[]): { found: T[]; sure: boolean } {
  const [name, id] = ref.split('/'), exact = tasks.find(t => t.id === (id ?? name))
  if (exact || id) return { found: exact ? [exact] : [], sure: !!exact }
  const [, key, num] = /^(.+)-(\d+)$/.exec(name) ?? [], n = Number(num)
  const named = key ? projects.filter(p => keysOf(p).includes(key.toUpperCase())) : []
  const found = tasks.filter(t => t.key === n && named.some(p => p.id === t.projectId))
  return { found, sure: found.length === 1 && named.every(p => p.id === found[0].projectId || nextKey(p, tasks) <= n) }
}
