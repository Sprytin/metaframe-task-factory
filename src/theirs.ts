/** A connected computer; the server reads this file too, so it does not import the browser's database. */
export interface Machine { id: string; name: string; engines: Array<{ engine: 'claude-code' | 'codex' | 'antigravity'; skills?: string[]; mcp?: string[] }> }
/** What people already have on their connected computers, by engine: names only. */
export interface Theirs { id: string; computer: string; engine: 'claude-code' | 'codex'; skills: string[]; mcp: string[] }
export const theirsOf = (list: Machine[]): Theirs[] => list.flatMap(r => r.engines.flatMap(e =>
  e.engine !== 'antigravity' && (e.skills?.length || e.mcp?.length) ? [{ id: r.id, computer: r.name, engine: e.engine, skills: e.skills ?? [], mcp: e.mcp ?? [] }] : []))
/** Each skill that is on some computer, with the names of those computers. */
export const skillsThere = (list: Machine[]) => {
  const at = new Map<string, string[]>()
  for (const x of theirsOf(list)) for (const s of x.skills) at.set(s, [...new Set([...at.get(s) ?? [], x.computer])])
  return at
}
