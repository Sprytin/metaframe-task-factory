import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Task } from './db'
import { keyHolders, taskRef } from './keys'

/**
 * The full page of a task is its address: #/task/ABC-41 in the bar means the page is open, anything else means it is not
 *.
 * The id of the task stands beside it in the history entry; a link just followed has only its words (src/TaskAddress.tsx).
 * Opening it adds a step to the browser's history, so Back returns to the board; leaving it takes that step off again.
 */
export const pageTask = (): string | null => {
  const at = location.hash.match(/^#\/task\/(.+)$/)?.[1]
  if (!at) return null
  const known = (history.state as { task?: string } | null)?.task
  if (known) return known
  try { return decodeURIComponent(at) } catch { return at }
}
const holders = async () => keyHolders(await db.projects.toArray(), await db.orgs.toArray())
/** How an address names a task (src/keys.ts). */
export function useTaskRef(): (t: Task) => string {
  const projects = useLiveQuery(holders, [])
  return t => taskRef(t, projects ?? [])
}
/** A link was followed and its task found: the history entry keeps the id, so the board need not read the number again. */
export async function landed(t: Task) {
  const at = location.hash, to = `#/task/${taskRef(t, await holders())}`
  if (location.hash !== at) return
  const told = pageTask() === t.id
  history.replaceState({ ...history.state, task: t.id }, '', to)
  if (!told) window.dispatchEvent(new HashChangeEvent('hashchange'))
}

/** Another task takes over an open page in place: Back still goes to the board, not through every subtask looked at. */
export function openTaskPage(id: string, ref: string) {
  if (pageTask() === id) return
  const to = `#/task/${ref}`
  if (pageTask()) history.replaceState({ ...history.state, task: id }, '', to)
  else history.pushState({ taskPage: true, task: id }, '', to)
}

let leaving = false
window.addEventListener('popstate', () => { leaving = false })

/** The board listens to hashchange: it closes the page on it, whoever left. */
export function leaveTaskPage() {
  if (!pageTask() || leaving) return   // the browser goes back a moment later: a second call would leave the app
  if ((history.state as { taskPage?: boolean } | null)?.taskPage) { leaving = true; return history.back() }
  history.replaceState(null, '', location.pathname + location.search)   // came by a link: there is no board behind it
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}
