/**
 * The values of the secrets a run was given, kept out of its journal: an agent may print one. What the engine says is
 * read through here before anything of it is cut, shown or stored.
 */
export const HIDDEN = '[secret hidden]'
/** Names, not words of the agent: the reader goes by them, whatever a secret's value is. Only in the engine's own frame (`FRAME`): in what a tool was given or gave back the same names are the agent's. */
const NAMES = new Set(['type', 'subtype', 'event', 'step_type', 'state', 'status', 'role', 'id', 'uuid', 'session_id', 'thread_id', 'conversation_id', 'tool_use_id', 'parent_tool_use_id', 'task_id', 'timestamp', 'written_at'])
/** What the engine's own frame is made of; anything under another name is data, and nothing of it is spared. */
const FRAME = new Set(['message', 'content', 'event', 'item', 'step_update', 'tool_info', 'content_block', 'tasks', 'mcp_servers'])
/** The engine's own counts: no word of the agent is in them. */
const COUNTS = new Set(['usage', 'modelUsage', 'model_usage_since_last_result', 'compact_metadata', 'rate_limits', 'rate_limit_info'])

export interface Hide {
  text(s: string): string
  /** A line of JSON: only what it says, not how it is built. */
  line(s: string): string
  /** The next line of an engine's output, as the lines to read instead: a value may come in pieces, one line each. */
  next(s: string): string[]
}
const NOTHING: Hide = { text: s => s, line: s => s, next: s => [s] }

/** A value of any length is hidden, wherever it stands. Of a value in several lines (a private key) each long one is hidden too: tools number them. */
export function hiding(values: string[] = []): Hide {
  const all = values.flatMap(v => [v, v.trim(), ...(v.includes('\n') ? v.split('\n').map(l => l.trim()).filter(l => l.length >= 8) : [])]).filter(v => v.trim())
  const forms = [...new Set(all.flatMap(v => [v, JSON.stringify(v).slice(1, -1)]))].sort((a, b) => b.length - a.length)
  if (!forms.length) return NOTHING
  // the mark itself first: what is hidden already stays as it is, however short a value is
  const any = new RegExp([HIDDEN, ...forms].map(f => f.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('|'), 'g')
  const text = (s: string) => s.replace(any, HIDDEN)
  const data = (x: unknown): unknown => typeof x === 'string' ? text(x) : typeof x === 'number' ? text(String(x)) === String(x) ? x : HIDDEN
    : Array.isArray(x) ? x.map(data) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [text(k), data(y)])) : x
  const frame = (x: any): unknown => Array.isArray(x) ? x.map(frame) : !x || typeof x !== 'object' ? typeof x === 'string' ? text(x) : x
    : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, COUNTS.has(k) || typeof y === 'number' || typeof y === 'string' && NAMES.has(k) ? y
      : FRAME.has(k) && x.type !== 'tool_result' || k === 'result' && x.event === 'result' /* Antigravity's last word */ ? frame(y) : data(y)]))
  const line = (s: string) => { try { return JSON.stringify(frame(JSON.parse(s))) } catch { return text(s) } }
  /** Where the end of `s` may be the beginning of a value. */
  const open = (s: string) => { let from = s.length; for (const f of forms) for (let n = Math.min(f.length - 1, s.length); n > s.length - from; n--) if (s.endsWith(f.slice(0, n))) { from = s.length - n; break } return from }
  let held: { step: unknown; text: string } | undefined
  const next = (s: string): string[] => {
    // Claude Code says the whole text again in a line of its own, and nobody reads its pieces
    if (s.includes('"content_block_delta"')) try { if (JSON.parse(s).event?.type === 'content_block_delta') return ['{"type":"stream_event","event":{"type":"content_block_delta"}}'] } catch { /* not an event */ }
    // Antigravity's pieces are its text: the end of one that may begin a value waits for the next
    let d: any
    if (held || s.includes('"text_delta"')) try { d = JSON.parse(s) } catch { /* not an event */ }
    const step = d?.event === 'step_update' ? d.step_update : undefined, out: string[] = []
    if (held && step?.step_index !== held.step) { out.push(JSON.stringify({ event: 'step_update', step_update: { step_index: held.step, text_delta: text(held.text) } })); held = undefined }
    if (typeof step?.text_delta !== 'string') return [...out, line(s)]
    const said = text((held?.text ?? '') + step.text_delta), cut = open(said)
    held = cut < said.length ? { step: step.step_index, text: said.slice(cut) } : undefined
    return [...out, line(JSON.stringify({ ...d, step_update: { ...step, text_delta: said.slice(0, cut) } }))]
  }
  return { text, line, next }
}
