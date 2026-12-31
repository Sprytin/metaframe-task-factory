import { closeSync, fstatSync, globSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * What a Claude Code session has cost, from its own transcript. The CLI ends every call with a line
 * `{"type":"cost-state","totalCostUSD":…}`, the session's running total, also when SIGTERM stops it and no `result` is
 * printed (measured 2026-12-13 on 2.1.346); `--resume` counts on from it. After SIGKILL there is no line, and the next
 * total leaves that call out.
 */
export { transcript } from './outlive.ts'

export const sizeOf = (file: string | undefined): number => { try { return file ? statSync(file).size : 0 } catch { return 0 } }

/** The session's totals in order, each with the time of the line before it: the line itself has none. `from`: skip what was there before. */
export function costStates(file: string | undefined, from = 0): Array<{ at: number; usd: number }> {
  const out: Array<{ at: number; usd: number }> = []
  let at = 0
  for (const line of readFrom(file, from).split('\n')) {
    let d: { type?: string; timestamp?: string; totalCostUSD?: unknown }
    try { d = JSON.parse(line) } catch { continue }
    if (d.type === 'cost-state' && typeof d.totalCostUSD === 'number') out.push({ at, usd: d.totalCostUSD })
    else at = Date.parse(d.timestamp ?? '') || at
  }
  return out
}

/** The level the model last worked at: Claude Code writes `effort` on every reply, Codex on every `turn_context`. */
export function workedAt(file: string | undefined, from = 0): string | undefined {
  for (const line of readFrom(file, from).split('\n').reverse()) {
    if (!line.includes('"effort"')) continue
    let d: { type?: string; effort?: unknown; payload?: { effort?: unknown } }
    try { d = JSON.parse(line) } catch { continue }
    const level = d.type === 'assistant' ? d.effort : d.type === 'turn_context' ? d.payload?.effort : undefined
    if (typeof level === 'string') return level
  }
}

function readFrom(file: string | undefined, from: number): string {
  if (!file) return ''
  try {
    if (!from) return readFileSync(file, 'utf8')
    const fd = openSync(file, 'r')
    try { const b = Buffer.alloc(Math.max(0, fstatSync(fd).size - from)); return b.toString('utf8', 0, readSync(fd, b, 0, b.length, from)) } finally { closeSync(fd) }
  } catch { return '' }
}


export function rollout(home: string | undefined, sessionId: string): string | undefined {
  if (!/^[\w-]+$/.test(sessionId)) return
  try { return globSync(join(home ?? join(homedir(), '.codex'), 'sessions', `*/*/*/rollout-*-${sessionId}.jsonl`))[0] } catch { return }
}

/** What an agent did that Codex started itself: the parent's events name it and no more, its own session file has each step. */
export type ChildStep = { id: string; kind: 'call' | 'text' | 'result'; tool: string; body: string }
export function codexChild(home: string | undefined, id: string) {
  let offset = 0, n = 0
  return (): ChildStep[] => {
    const file = rollout(home, id)
    if (sizeOf(file) <= offset) return []
    const data = readFrom(file, offset), complete = data.slice(0, data.lastIndexOf('\n') + 1), out: ChildStep[] = []
    offset += Buffer.byteLength(complete)
    for (const line of complete.split('\n')) {
      let p
      try { const d = JSON.parse(line); if (d.type !== 'response_item') continue; p = d.payload } catch { continue }
      const text = (x: unknown) => typeof x === 'string' ? x : JSON.stringify(x ?? '')
      if (/_call$/.test(p?.type)) out.push({ id: p.call_id ?? `n${n++}`, kind: 'call', tool: p.name ?? p.type, body: text(p.arguments ?? p.input ?? p.action) })
      else if (/_call_output$/.test(p?.type)) out.push({ id: p.call_id, kind: 'result', tool: '', body: text(p.output) })
      else if (p?.type === 'message' && p.role === 'assistant') out.push({ id: `n${n++}`, kind: 'text', tool: '', body: (p.content ?? []).map((c: { text?: string }) => c.text ?? '').join('') })
    }
    return out
  }
}

/** Codex appends token_count to its session file, even when exec never prints turn.completed.
 * Skip the old part on resume (`from`: where this run began in it, for a server that came after) and keep a partial last line for the next read. */
export function codexRollout(home: string | undefined, resume?: string, from?: number) {
  const find = (id: string) => rollout(home, id)
  let file = resume && find(resume), offset = from ?? sizeOf(file)
  return (id: string, receive: (payload: { info?: { total_token_usage?: Record<string, number>; last_token_usage?: Record<string, number> } }) => void) => {
    if (resume && id !== resume) { file = undefined; offset = 0; resume = id }
    file ??= find(id)
    if (sizeOf(file) <= offset) return
    const data = readFrom(file, offset)
    const complete = data.slice(0, data.lastIndexOf('\n') + 1)
    offset += Buffer.byteLength(complete)
    for (const line of complete.split('\n')) {
      if (!line.includes('"token_count"')) continue
      let d
      try { d = JSON.parse(line) } catch { continue }
      if (d?.type === 'event_msg' && d.payload?.type === 'token_count') receive(d.payload)
    }
  }
}
