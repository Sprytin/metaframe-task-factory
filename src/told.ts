/**
 * Which text of a task an agent's session knows: a short mark of its title, description and the description's files. The server writes it when a
 * prompt goes out and when an agent at work has read a newer one (`runs[].entries[].told`); another mark on the task now means
 * the text was changed since.
 *
 * No imports: both the UI and the server use it.
 */
type Text = { title: string; description?: string; files?: Array<{ id: string }> }
export function toldOf(t: Text): string {
  let a = 0x811c9dc5, b = 5381
  for (const c of `${t.title}\n${t.description?.trim() ?? ''}${(t.files ?? []).map(f => `\n${f.id}`).join('')}`) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 16777619); b = Math.imul(b, 33) ^ n }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}
