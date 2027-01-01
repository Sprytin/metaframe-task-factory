import { quoted, rec, tr } from './lang.ts'
import { estimateLine } from '../src/stepTime.ts'
import type { ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codexUsd, hasCodexPrice, tokensUsd, type Level } from '../src/models.ts'   // USD per million tokens: estimates until the engine reports the total
import { codexChild, codexRollout, costStates, rollout, transcript, workedAt, type ChildStep } from './cost-state.ts'
import type { Picture } from './files.ts'
import { hiding } from './hide.ts'
import { fed, feed, outlive, tail, Waits, type Clock, type Ended, type Live, type Told } from './outlive.ts'
import { binOf, GIT_ROOTS, HOME_MARK, NESTED_HOOK, nestedHook, type EngineId } from './runtime-lib.ts'
import { gitRoots, sandboxArgs, sandboxReady, type SandboxSpec } from './sandbox.ts'

/** The audit's shapes, the same as the UI's AgentTrace (src/AgentTrace.tsx). */
export type Block =
  | { kind: 'system' | 'user' | 'thinking' | 'text'; body: string }
  | { kind: 'call'; tool: string; body: string }
  | { kind: 'result'; tool: string; body: string; ok: boolean }
export interface Turn { n: number; at: number; ms: number; inTok: number; cached: number; outTok: number; usd: number; priceUnknown?: boolean; input: Block[]; output: Block[]; live?: boolean; entry: number
  compacted?: number }   // no work: the session at rest was summed up to so many tokens

export interface EngineRun {
  engine: EngineId
  cwd: string
  model: string
  systemPrompt: string
  prompt: string
  images?: Picture[]                // go with the prompt, in the order its «[картинка N]» marks name them
  tools?: string[]                      // native tools allowed; no list: the whole set of the engine, a new tool too
  without?: string[]                    // of the whole set, what a person took away
  root?: boolean                        // the engine runs as root, where Claude Code has no mode that asks nobody
  guarded?: boolean                     // a stranger's text: Codex, which has no list of tools, goes without its shell too
  readOnly: boolean
  bypass: boolean
  maxTurns?: number
  budgetUsd?: number
  thinking?: Level                      // as `levelOf` (src/models.ts) gives it; undefined: the model has no levels
  mcp: Record<string, McpLaunch>        // name → how to start it
  env: Record<string, string>
  secrets?: string[]                    // values its journal never shows (server/hide.ts)
  resume?: string                      // engine session id to continue
  before?: SessionTotal                 // what that session had counted when its last call ended
  timeoutMs?: number                    // none: it works for as long as it needs
  idleMs?: number                       // no output for this long: the run is stopped (default 12 min, over the CLIs' 10-minute command cap)
  sandbox?: SandboxSpec                 // run inside bubblewrap (server/sandbox.ts) when the host has it
  onLimits?: (l: Limits) => void        // the engine reported how much of the account's limits is left
  transcriptFrom?: number               // the size of the resumed session's transcript before this call
  news?: (given: string[]) => Promise<News | undefined>   // the task's text and a person's messages this session has not been told; `given`: the marks of what is on its way to it
  heard?: (told: string) => boolean     // the engine has read it; false: that was known
  compacted?: () => void                // the session's context is a summary now: texts given before are not word for word in it
  compact?: boolean                     // no work: the session is only summed up, the prompt is its `/compact` command
  away?: boolean                        // it works on another machine (server/runtimes.ts)
  skills?: string                       // a folder of the run with the agent's skills as the engine's own (`laySkills`)
}

/** A skill as the org keeps it: its SKILL.md whole, and the files beside it (a script, a template), by path within its folder. */
export interface SkillFiles { name: string; body: string; description?: string; files?: Array<{ path: string; text: string }> }

/**
 * The skills as the engine's own: in `home`, a folder of the run, never the task's code nor the shared login
 * folder, so they reach no commit and no other org and go with the run. Claude Code reads `<home>/.claude/skills` of a
 * folder given with --add-dir, Codex `~/.agents/skills` with its HOME there. Returns `home`, or nothing when none was laid.
 */
export function laySkills(home: string, engine: EngineId, skills: SkillFiles[]): string | undefined {
  if (engine === 'antigravity') return undefined
  let laid = 0
  for (const s of skills) {
    if (!/^[\w-][\w.-]*$/.test(s.name)) continue
    const dir = join(home, engine === 'codex' ? '.agents' : '.claude', 'skills', s.name)
    for (const f of filesOf(s)) try {
      const to = join(dir, f.path)
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
      writeFileSync(to, f.text, { mode: f.text.startsWith('#!') ? 0o700 : 0o600 })
    } catch { /* a file where another one's folder is: the rest of the skill still goes */ }
    laid++
  }
  return laid ? home : undefined
}
/** A skill as the files of its folder, SKILL.md first. */
export function filesOf(s: SkillFiles): Array<{ path: string; text: string }> {
  const head = /^---\n[\s\S]*?\n---\n/.test(s.body) ? '' : `---\nname: ${s.name}\ndescription: ${JSON.stringify((s.description ?? '').replace(/\s+/g, ' ').trim() || s.name)}\n---\n\n`
  return [{ path: 'SKILL.md', text: head + s.body }, ...(s.files ?? []).flatMap(f => { const path = skillPath(f.path); return path ? [{ path, text: f.text }] : [] })]
}
/** A file's path within its skill's folder, or nothing when it would lead out of it or take the place of SKILL.md. */
export function skillPath(p: string): string | undefined {
  const n = normalize(p.replace(/\\/g, '/')).replace(/^\.\//, '')
  return n && !n.startsWith('/') && !n.endsWith('/') && !n.split('/').includes('..') && n !== '.' && n.split('/')[0] !== 'SKILL.md' ? n : undefined
}
/** What is new in the task for an agent at work; `told`: its mark, the text's own (src/told.ts) and the messages it carries. */
export interface News { text: string; told: string }
/** A person types a text a letter at a time, each one saved, and writes several messages in a row: it is told once they have paused for this long. */
const SETTLE = Number(process.env.SDLC_NEWS_MS ?? 3000)
/** How long what it left in the background may live in silence before the agent is asked whether it is still needed. */
const ASK = Number(process.env.SDLC_ASK_MS ?? 10 * 60_000)
const stillLive = (what: string[]) => tr('prompts.engines.still_alive_in_the_background', { what: what.join(', ') })

/** What an engine said about the account's rate-limit windows: percent LEFT and when each refills (ms epoch). Only what was reported. */
export interface Limits { limit5h?: number; reset5hAt?: number; limitWeek?: number; resetWeekAt?: number }
const pctLeft = (usedFraction: unknown) => typeof usedFraction === 'number' && Number.isFinite(usedFraction) ? Math.max(0, Math.min(100, Math.round((1 - usedFraction) * 100))) : undefined
const epochMs = (t: unknown) => typeof t === 'number' && Number.isFinite(t) && t > 0 ? (t < 1e11 ? Math.round(t * 1000) : Math.round(t)) : undefined

/**
 * Claude Code's stream-json `rate_limit_event`: rate_limit_info carries the window it is about (rateLimitType
 * five_hour / seven_day) with `utilization` (0..1 used) and `resetsAt` (epoch seconds), and `unifiedWindows` has both windows.
 * A window the event does not give is left out, never guessed.
 */
export function parseClaudeRateLimit(d: any): Limits | undefined {
  const info = d?.type === 'rate_limit_event' ? d.rate_limit_info : undefined
  if (!info || typeof info !== 'object') return undefined
  const out: Limits = {}
  const take = (w: any, type: unknown) => {
    if (!w || typeof w !== 'object') return
    const left = pctLeft(w.utilization) ?? (w.status === 'rejected' ? 0 : undefined)
    const at = epochMs(w.resetsAt)
    if (left === undefined) return
    if (type === 'five_hour') { out.limit5h = left; if (at) out.reset5hAt = at }
    else if (type === 'seven_day') { out.limitWeek = left; if (at) out.resetWeekAt = at }
  }
  for (const [k, w] of Object.entries(info.unifiedWindows ?? {})) take(w, k)
  take(info, info.rateLimitType)
  return Object.keys(out).length ? out : undefined
}

/**
 * Codex's rate_limits: `primary` and `secondary` windows with used_percent and window_minutes, refilling at `resets_at`
 * (epoch seconds) or in `resets_in_seconds` / `resets_after_seconds`. Looked for at the event's top level or one level in
 * (the rollout's token_count carries it as payload.rate_limits); a 5-hour-ish window is the 5h limit, a weekly-ish one the week's.
 */
/** Only the category goes on the subscription. A provider's raw error may contain account details. */
export function accountRefusal(message = ''): string | undefined {
  if (/payment is past due|past.due payment/i.test(message)) return rec('events.engines.payment_is_overdue')
  if (/billing|payment required|credit balance|insufficient.credit|\b402\b/i.test(message)) return rec('events.engines.payment_is_needed')
  if (/not (?:logged|signed) in|please (?:run )?\/?login|sign in again|unauthorized|authentication|invalid[ _-](?:api.key|token)|login required|refresh token|please log in|(?:token|credentials?).*(?:expired|revoked)|\b401\b/i.test(message)) return rec('events.engines.sign_in_needed')
  if (/rate.limit|quota|too many requests|\b429\b/i.test(message)) return rec('events.engines.limit_used_up')
  if (/\b(?:account|organization|subscription) (?:is |was |has been )?(?:temporarily |permanently )?locked\b/i.test(message)) return rec('events.engines.no_access')
  if (/forbidden|access denied|permission_error|(?:account|subscription|organization|plan).*(?:disabled|suspended|deactivated|expired|blocked|denied|restricted|not allowed|not active|inactive|revoked|banned|not supported|does not include)|can.t use your .*subscription|does not have access|\b403\b/i.test(message)) return rec('events.engines.no_access')
}

/**
 * An engine that stopped because the account is out of its limit says so in words, not in a rate_limits event: Codex
 * «You've hit your usage limit… try again at Jan 1st, 2027 1:53 PM» (the same day: «at 6:50 PM»), Claude Code «Claude AI
 * usage limit reached|<epoch>», «You've hit your limit · resets 7pm» or «… weekly limit · resets Nov 17, 9am». The
 * account counts as empty until then (a reset more than 5 hours away is the week's), or for 5 hours when no time is given.
 * `now`: when it said so. The time has no seconds, so it may have just passed by then: the limit refills this minute.
 */
export function parseLimitError(msg: string | undefined, now = Date.now()): Limits | undefined {
  const m = String(msg ?? '')
  if (!/usage limit|hit your (?:[\w-]+ )?limit|limit reached|out of (?:usage|credits)/i.test(m)) return undefined
  let at: number | undefined
  const epoch = /limit reached\|(\d{9,13})/i.exec(m)
  const when = /try again (?:at|after) ([a-z][^.]+?\d{1,2}:\d{2}\s*[AP]M)/i.exec(m)
  const resets = /(?:resets|try again at)\s+(?:at\s+)?(?:([a-z]{3}) (\d{1,2}),? (?:at )?)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)?/i.exec(m)
  if (epoch) at = epochMs(Number(epoch[1]))
  else if (when) { const t = Date.parse(when[1].replace(/(\d)(st|nd|rd|th)\b/, '$1').replace(/\bat\b/, '')); if (Number.isFinite(t)) at = t }
  else if (resets) {
    const [, month, day, hour, min, half] = resets
    const d = month ? new Date(`${month} ${day}, ${new Date(now).getFullYear()}`) : new Date(now)
    d.setHours(half ? +hour % 12 + (half.toLowerCase() === 'pm' ? 12 : 0) : +hour, +(min ?? 0), 0, 0)
    // long past: the next day's, or the next year's
    const past = now - d.getTime()
    if (month && past > 180 * 24 * 3_600_000) d.setFullYear(d.getFullYear() + 1)
    else if (!month && past > 3_600_000) d.setDate(d.getDate() + 1)
    at = d.getTime()
  }
  if (!at) at = now + 5 * 3_600_000
  else if (at <= now) at = now + 60_000
  // the message names its window («5-hour limit», «weekly limit») where it can; else a reset beyond 5 hours is the week's
  const week = /week|7-day|seven.day/i.test(m) ? true : /5-hour|five.hour/i.test(m) ? false : at - now > 5 * 3_600_000 + 60_000
  return week ? { limitWeek: 0, resetWeekAt: at } : { limit5h: 0, reset5hAt: at }
}

export function parseCodexRateLimits(d: any, now = Date.now()): Limits | undefined {
  const rl = d?.rate_limits ?? d?.msg?.rate_limits ?? d?.payload?.rate_limits ?? d?.item?.rate_limits ?? d?.info?.rate_limits
  if (!rl || typeof rl !== 'object') return undefined
  const out: Limits = {}
  const wins = [rl.primary, rl.secondary]
  wins.forEach((w, i) => {
    if (!w || typeof w !== 'object' || typeof w.used_percent !== 'number') return
    const left = Math.max(0, Math.min(100, Math.round(100 - w.used_percent)))
    const mins = typeof w.window_minutes === 'number' ? w.window_minutes : undefined
    const five = mins !== undefined ? mins <= 24 * 60 : i === 0
    const rel = w.resets_in_seconds ?? w.resets_after_seconds
    const at = epochMs(w.resets_at) ?? (typeof rel === 'number' ? now + rel * 1000 : undefined)
    if (five) { out.limit5h = left; if (at) out.reset5hAt = at } else { out.limitWeek = left; if (at) out.resetWeekAt = at }
  })
  return Object.keys(out).length ? out : undefined
}
export type McpLaunch = { type: 'stdio'; command: string; args: string[]; env?: Record<string, string>; from?: Record<string, string> /* its variable → the engine's own that has the value (`veiled`) */ } | { type: 'http'; url: string; headers?: Record<string, string> }

/**
 * The connectors for another machine with their keys apart: a server's settings are written on a disk or stand in a command
 * line, so the values go by the engine's environment. Claude Code fills `${NAME}` in, Codex starts the server through a
 * shell that does (`from`); its headers go by the environment anyway. `keys`: the fields of a connector that hold a secret.
 */
export function veiled(engine: EngineId, mcp: Record<string, McpLaunch>, keys: Record<string, string[]>): { mcp: Record<string, McpLaunch>; env: Record<string, string> } {
  const env: Record<string, string> = {}
  const out = Object.entries(mcp).map(([n, m]): [string, McpLaunch] => {
    const mine = keys[n] ?? [], codex = engine === 'codex', all = (m.type === 'http' ? m.headers : m.env) ?? {}
    if (!mine.length || codex && m.type === 'http') return [n, m]
    const from: Record<string, string> = {}
    for (const k of mine) { from[k] = `SDLC_KEY_${Object.keys(env).length}`; env[from[k]] = all[k] }
    const rest = Object.fromEntries(Object.entries(all).flatMap(([k, v]) => !from[k] ? [[k, v]] : codex ? [] : [[k, `\${${from[k]}}`]]))
    return [n, m.type === 'http' ? { ...m, headers: rest } : { ...m, env: rest, ...(codex ? { from } : {}) }]
  })
  return { mcp: Object.fromEntries(out), env }
}

/**
 * What an engine has counted over a whole session: Claude Code `{usd}`, Codex `{input, cached, output}`. Both report the
 * running total when a session is continued (measured 2026-12-12: `claude -p --resume` total_cost_usd, `codex exec resume`
 * turn.completed usage), so a call's own share is the difference from the total before it.
 */
export type SessionTotal = Record<string, number>
/** This call's share of a session's running total. A total below the last one is a new count and is taken whole. */
export function ownShare<T extends SessionTotal>(total: T, before?: SessionTotal): T {
  if (!before || Object.keys(total).some(k => total[k] < (before[k] ?? 0))) return total
  return Object.fromEntries(Object.entries(total).map(([k, v]) => [k, v - (before[k] ?? 0)])) as T
}

/** `usd` and `tokens` are this call's own; `total` is the session's, absent when the engine ended without leaving it. */
/** `level`: how hard the model thought, as the engine's own session file says. */
export interface EngineResult { ok: boolean; level?: string; error?: string; sessionId?: string; usd: number; tokens: number; total?: SessionTotal; turns: number; text: string
  /** The session was summed up: the tokens it had and has now, the summary, what the model counted for it. */
  compact?: { to: number; summary: string; inTok: number; cached: number; outTok: number } }

const CLIP = 4000
const clip = (s: string, n = CLIP) => s.length > n ? tr('server.engines.characters_hidden', { s: s.slice(0, n), sLength: s.length - n }) : s


/**
 * Collects the audit as the engine works: the first turn's input is what the agent was given; every model reply is a
 * numbered turn with its thinking, text and tool calls; tool results are the input of the turn that follows them.
 */
export class TurnLog {
  estimates: number[] = []
  turns: Turn[] = []
  private pending: Block[] = []
  private lastAt = Date.now()
  private byCall = new Map<string, string>()
  private byKey = new Map<string, Turn>()   // Claude Code streams one reply as several events with one message id, and a subagent's come in between
  private current: { key: string; turn: Turn } | null = null
  private model: string
  entry: number
  base: number

  constructor(model: string, input: Block[], entry = 0, base = 0) {
    this.model = model; this.pending = input; this.entry = entry; this.base = base
    this.openLive()
  }

  /** The turn in flight: input sent, output not back yet. */
  private openLive() {
    const turn: Turn = { n: this.base + this.turns.length + 1, at: Date.now(), ms: 0, inTok: 0, cached: 0, outTok: 0, usd: 0, input: this.pending, output: [], live: true, entry: this.entry }
    this.pending = []
    this.turns.push(turn)
    this.current = { key: '', turn }
  }

  /** One part of a model reply; parts of the same reply share a key. */
  reply(key: string, blocks: Block[], usage?: { input?: number; cached?: number; written?: number; output?: number }) {
    for (const block of blocks) if (block.kind === 'text') {
      for (const match of block.body.matchAll(estimateLine)) this.estimates.push(Number(match[1]))
    }
    // the rest of a reply already logged (parallel tool calls: the first call's result may arrive before the second call's event):
    // it belongs to that turn, not to a new one, or one model call is counted twice
    const same = this.byKey.get(key)
    if (same) { same.output.push(...blocks); this.account(same, usage); for (const b of blocks) if (b.kind === 'call') this.byCall.set((b as { id?: string }).id ?? '', b.tool); return }
    let turn = this.current?.turn
    if (!turn || (this.current!.key && this.current!.key !== key)) { this.openLive(); turn = this.current!.turn }
    this.current!.key = key
    this.byKey.set(key, turn)
    turn.output.push(...blocks)
    turn.live = false
    const now = Date.now()
    turn.ms = now - this.lastAt + turn.ms
    this.lastAt = now
    this.account(turn, usage)
    for (const b of blocks) if (b.kind === 'call') this.byCall.set((b as { id?: string }).id ?? '', b.tool)
  }

  private account(turn: Turn, usage?: { input?: number; cached?: number; written?: number; output?: number }) {
    if (!usage) return
    const inTok = (usage.input ?? 0) + (usage.cached ?? 0) + (usage.written ?? 0)
    turn.inTok = Math.max(turn.inTok, inTok); turn.cached = Math.max(turn.cached, usage.cached ?? 0); turn.outTok = Math.max(turn.outTok, usage.output ?? 0)
    turn.usd = tokensUsd(this.model, usage)
  }

  /** The reply's final count: its events carry only what had been written when it began. */
  counted(key: string, usage: { input?: number; cached?: number; written?: number; output?: number }) { const turn = this.byKey.get(key); if (turn) this.account(turn, usage) }

  /** What the turns cost so far. */
  get usd() { return this.turns.reduce((m, t) => m + t.usd, 0) }

  call(id: string, tool: string) { this.byCall.set(id, tool) }

  /** A tool's answer: it opens the next turn. */
  result(id: string, body: string, ok: boolean) { this.give({ kind: 'result', tool: this.byCall.get(id) ?? 'tool', body: clip(body), ok }) }
  /** A message that came while the agent worked: the next turn answers it. */
  told(body: string) { this.give({ kind: 'user', body }) }
  private give(b: Block) {
    if (this.current && !this.current.turn.live) { this.current = null; this.pending = [] }
    if (!this.current) this.openLive()
    this.current!.turn.input.push(b)
    this.lastAt = Date.now()
  }

  /** Read again after a restart of the server: the turns the one before it had written. They keep their times, and a text Codex was told, which is not in its output. */
  was: Turn[] = []
  seen() { this.turns.forEach((t, i) => { const was = this.was[i]; if (was) { t.at = was.at; if (was.ms) t.ms = was.ms; if (i && !t.input.some(b => b.kind === 'user')) t.input.push(...was.input.filter(b => b.kind === 'user')) } }) }
  /** Codex's count has no turns in it, so one read again stands on the last turn whole: the others take back what was theirs. */
  share() {
    const all = this.turns.find(t => t.inTok || t.outTok), keys = ['inTok', 'cached', 'outTok', 'usd'] as const
    if (!all) return
    this.was.forEach((was, i) => {
      const t = this.turns[i]
      if (!t || t === all || keys.some(k => was[k] > all[k] + 1e-9)) return
      for (const k of keys) { t[k] = was[k]; all[k] = Math.max(0, all[k] - was[k]) }
      if (was.priceUnknown) t.priceUnknown = true
    })
  }

  /** Scales the estimated dollars to the engine's own total, and closes the turn in flight. */
  finish(totalUsd?: number) {
    this.turns = this.turns.filter(t => !(t.live && !t.input.length && !t.output.length && !t.inTok && !t.outTok))
    for (const t of this.turns) t.live = false
    const est = this.usd
    if (totalUsd !== undefined) {
      if (est > 0) for (const t of this.turns) t.usd *= totalUsd / est
      else if (this.turns.length) this.turns[this.turns.length - 1].usd = totalUsd
    }
  }
}

/** `died`: ended with no code of its own: killed whole, or the machine went off. `at`: when it ended. */
export interface Running { pid?: number; done: Promise<EngineResult & { at: number; died: boolean }>; stop: (graceMs?: number) => void; leave: () => void; /** The task may have another text now: the engine is given it (`news`). */ changed: () => void }

/** SIGTERM to the engine's process group, SIGKILL if it is still there after the grace. */
export function stopGroup(child: ChildProcess, graceMs = 10_000) {
  const pid = child.pid
  if (!pid) return
  try { process.kill(-pid, 'SIGTERM') } catch { return }
  const hard = setTimeout(() => { try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } }, graceMs)
  hard.unref()
  child.once('close', () => clearTimeout(hard))
}

export function startEngine(run: EngineRun, live: Live, log: TurnLog, onUpdate: () => void): Running {
  if (run.engine === 'antigravity') return startAntigravity(run, live, log, onUpdate)
  return run.engine === 'codex' ? startCodex(run, live, log, onUpdate) : startClaude(run, live, log, onUpdate)
}

const CLAUDE_TOOLS = new Set(['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'Task', 'NotebookEdit', 'TodoWrite'])
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'])
const NESTED_AGENTS = ['claude', 'codex', 'agy', 'gemini', 'opencode'].map(c => `Bash(${c}:*)`).join(',')
/** The hook that refuses a shell command starting another agent, in Claude Code and Codex runs alike. */
const HERE = nestedHook(fileURLToPath(new URL('.', import.meta.url)))
const hookOf = (run: Pick<EngineRun, 'away'>) => run.away ? NESTED_HOOK : HERE

/**
 * The environment Claude Code gets: the run's own, minus what a parent Claude Code session (the one that may have started
 * this server) hands down: CLAUDECODE, CLAUDE_CODE_* (session, messaging socket and token, feature switches), CLAUDE_AGENT_SDK_*,
 * CLAUDE_PID, CLAUDE_EFFORT, AI_AGENT. They change how the CLI behaves and carry a live session's credentials. Login and
 * provider variables (CLAUDE_CONFIG_DIR, CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CODE_USE_*, ANTHROPIC_*) stay. The CLI's own
 * auto-memory is off: a run's memory is the task's thread, not a folder in the host user's ~/.claude.
 */
const CLAUDE_KEEP = /^(CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_\w+|CLAUDE_CODE_SKIP_\w+_AUTH)$/
const CLAUDE_INHERITED = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT|CLAUDE_AGENT_SDK_\w+|CLAUDE_CODE_\w+)$/
export function claudeEnv(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  out.CLAUDE_CODE_PROMPT_CACHE_TTL = '5m'   // $5 a million on Opus and not the hour's $8: the calls of a run follow closer
  for (const [k, v] of Object.entries(env)) if (CLAUDE_KEEP.test(k) || !CLAUDE_INHERITED.test(k)) out[k] = v
  out.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
  out.CLAUDE_CODE_FORWARD_SUBAGENT_TEXT = '1'   // else it is silent about what a subagent of a subagent does (2.1.350); not the flag: an older CLI would refuse to start
  out.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '200000'   // compacted near 167 000 tokens; left alone it grows to about 367 000, paid for with every call
  return out
}

/** The engine's command line as the audit shows it: the prompt texts are shown apart, so they stand here as placeholders. */
export function engineCommand(run: EngineRun): string {
  const q = (a: string) => /^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`
  const P = tr('server.engines.first_message'), S = tr('server.engines.system_prompt'), K = tr('server.engines.skills')
  if (run.away && run.skills) run = { ...run, skills: K }   // there it is a folder of that machine, not this one
  if (run.engine === 'antigravity') return ['agy', ...agyArgs(run).map(q), `< ${P}`].join(' ')
  if (run.engine === 'codex') {
    const a = run.resume ? ['codex', 'exec', 'resume', run.resume, '--json', '-m', run.model] : ['codex', 'exec', '--json', '-C', run.cwd, '-m', run.model]
    return [...(run.skills ? [`HOME=${run.skills === K ? K : q(run.skills)}`] : []), ...a.map(q), ...(run.images ?? []).map((_, i) => tr('server.engines.i_picture', { i: i + 1 })), `mcp: ${Object.keys(run.mcp).join(', ')}`, run.resume ? P : `${S}\\n---\\n${P}`].join(' ')
  }
  return ['claude', ...claudeArgs({ ...run, systemPrompt: S }, '<mcp.json>').map(x => x === S || x === K || x === '<mcp.json>' ? x : q(x)), tr('server.engines.p_imageslength_and_pictures_imageslength', { P, imagesLength: !!(run.images?.length), imagesLength2: (run.images?.length) ? run.images.length : '' })].join(' ')
}

/** The hook by which a shell command that starts another agent is refused. */
const hooked = (command: string) => ['--settings', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|Monitor', hooks: [{ type: 'command', command }] }] } })]
/** For root, where the CLI refuses to work unasked: what it may do without asking, by name. */
const ROOT_TOOLS = [...CLAUDE_TOOLS, 'Agent', 'Monitor', 'TaskOutput', 'TaskStop', 'ToolSearch', 'Skill', 'CronCreate', 'CronList', 'CronDelete', 'ScheduleWakeup', 'EnterWorktree', 'ExitWorktree', 'LSP']
/**
 * A whole session of Claude Code: every tool the CLI has, a new one too, with nobody to ask. A rare tool costs its name
 * until the agent looks it up (ToolSearch, on by itself when no list is given).
 * Not another agent from the shell, not RemoteTrigger: it works in the account owner's cloud, unseen here; and not
 * Workflow: what its agents do is in none of the session's events (2.1.350), a subagent does the same in sight.
 */
export const wholeSession = (o: { hook?: string; without?: string[]; root?: boolean; mcp?: string[] } = {}) => [
  ...(o.root ? ['--permission-mode', 'acceptEdits', '--allowedTools', [...ROOT_TOOLS, ...o.mcp ?? []].join(',')] : ['--permission-mode', 'bypassPermissions']),
  '--disallowedTools', [NESTED_AGENTS, 'RemoteTrigger', 'Workflow', ...o.without ?? []].join(','), ...hooked(o.hook ?? HERE)]

/** What of the CLI's own tools a run has, the server's `servers` beside them: a task's, and the manager's on its runtime. */
export function claudeTools(run: Pick<EngineRun, 'tools' | 'readOnly' | 'without' | 'root' | 'bypass' | 'compact' | 'away'>, servers: string[]): string[] {
  if (!run.tools && !run.readOnly) return wholeSession({ hook: hookOf(run), without: run.without, root: run.root, mcp: servers })
  // a person's own list, or «Только чтение»: allowedTools only pre-approves, --tools is what exists; the CLI's own
  // commands go too, except in a compaction, which is one of them (the cached prefix is the same, measured 2026-12-14)
  const tools = [...run.tools ?? READ_TOOLS].filter(t => CLAUDE_TOOLS.has(t) && (!run.readOnly || READ_TOOLS.has(t)) && !run.without?.includes(t))
  return ['--allowedTools', [...tools, ...servers].join(','), '--tools', tools.join(','), ...(run.compact ? [] : ['--disable-slash-commands']),
    '--permission-mode', run.bypass ? 'bypassPermissions' : 'acceptEdits',
    '--disallowedTools', run.readOnly ? 'Edit,Write,Bash,NotebookEdit' : NESTED_AGENTS, ...(run.readOnly ? [] : hooked(hookOf(run)))]
}

export function claudeArgs(run: EngineRun, mcpFile: string): string[] {
  const servers = Object.keys(run.mcp).map(n => `mcp__${n}__*`)
  // messages come on stdin (`claudeInput`), so that one more can come while it works; each is said back when it is read
  const args = ['-p', '--input-format', 'stream-json', '--replay-user-messages', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', run.model,
    '--append-system-prompt', run.systemPrompt, '--mcp-config', mcpFile, '--strict-mcp-config',
    '--setting-sources', 'project,local', ...(run.skills ? ['--add-dir', run.skills] : [])]
  // no agent of its own outside the run: what a nested claude or codex does never reaches the audit. The CLI
  // holds deny rules in bypass mode too and checks each part of `a && b; c` and `X=1 claude` (tried 2026-12-16);
  // the rules see a command by its start only; the hook reads it whole: `command claude`, `bash -c "claude …"`, `$(…)`
  args.push(...claudeTools(run, servers))
  if (run.thinking) args.push('--effort', run.thinking)   // MAX_THINKING_TOKENS does nothing on today's models: every level went as medium (2026-12-14)
  if (run.maxTurns) args.push('--max-turns', String(run.maxTurns))
  if (run.budgetUsd) args.push('--max-budget-usd', String(run.budgetUsd))
  if (run.resume) args.push('--resume', run.resume)
  return args
}

/** A message with its pictures, each under its number, for `--input-format stream-json`. `told`: ours, the CLI passes it over. */
const claudeInput = (text: string, images: Picture[] = [], told?: string) => JSON.stringify({ type: 'user', told, message: { role: 'user', content: [{ type: 'text', text },
  ...images.flatMap((p, i) => [{ type: 'text', text: tr('prompts.engines.picture', { i: i + 1 }) }, { type: 'image', source: { type: 'base64', media_type: p.type, data: p.data.toString('base64') } }])] } }) + '\n'

/** Whether runs on this host go inside the sandbox (the run's config shows it). */
export const sandboxed = (run: Pick<EngineRun, 'sandbox'>) => !!run.sandbox && sandboxReady()

interface Command { cmd: string; args: string[]; env: Record<string, string>; input?: string }
/** `onLine`: false when the line has nothing to show; `old`: written before this server came, read again. */
function spawnLines(command: () => Command, run: EngineRun, live: Live, onLine: (l: string, old: boolean) => void | false, onUpdate: () => void, finish: (e: Ended) => EngineResult): Omit<Running, 'changed'> {
  let timer: NodeJS.Timeout | undefined
  const hide = hiding(run.secrets)
  const running = outlive(live, {
    cwd: run.engine === 'antigravity' ? live.runDir : run.cwd, timeoutMs: run.timeoutMs, idleMs: run.idleMs ?? 12 * 60_000,
    ...(run.engine === 'claude-code' ? { settings: { dir: claudeEnv(run.env).CLAUDE_CONFIG_DIR } } : {}),
    cmd: () => { const { cmd, args, env, input } = command(); return { env: live.remote && run.secrets?.length ? { ...env, SDLC_HIDE: JSON.stringify(run.secrets) /* server/veil.ts */ } : env, input, cmd: sandboxed(run) ? ['bwrap', ...sandboxArgs(run.engine, cmd, run.cwd, env, { ...run.sandbox!, skills: run.skills }), cmd, ...args] : [cmd, ...args] } },
    onLines: (lines, old) => {
      let show = false
      for (const l of lines.flatMap(hide.next)) try { if (onLine(l, old) !== false) show = true } catch { /* a line we cannot read is skipped */ }
      if (show) timer ??= setTimeout(() => { timer = undefined; onUpdate() }, 500)
    },
  })
  return { ...running, leave: () => { running.leave(); clearTimeout(timer) }, done: running.done.then(e => { clearTimeout(timer); return { ...finish({ ...e, stderr: hide.text(e.stderr) }), at: e.at, died: e.code === null && !e.timedOut } }) }
}

/** Why a run was stopped by the server's own clocks. */
const stopped = (why: Clock, run: EngineRun) => why === 'idle'
  ? rec('events.engines.the_agent_printed_nothing_for', { round: Math.round((run.idleMs ?? 12 * 60_000) / 60_000) })
  : rec('events.engines.the_agents_time_is_up', { round: Math.round((run.timeoutMs ?? 0) / 60_000) })

/** Claude Code's result subtypes in words a person reads on the task. */
function endError(subtype: string | undefined, text: string | undefined, run: EngineRun): string {
  if (subtype === 'error_max_turns') return rec('events.engines.the_agent_reached_the_limit', { maxTurns: run.maxTurns ? ` (${run.maxTurns})` : '' })
  if (subtype === 'error_max_budget_usd') return rec('events.engines.the_agent_reached_the_budget', { budgetUsd: run.budgetUsd ? ` $${run.budgetUsd}` : '' })
  if (subtype === 'error_during_execution') return rec('events.engines.the_engine_failed_during_the', { text: text ? `: ${text}` : '' })
  return text || subtype || tr('shared.assist.error')
}

/** Whether the agent has one of these tools: by its list, or all of them but what was taken away. */
const has = (run: EngineRun, ...names: string[]) => names.some(t => run.tools ? run.tools.includes(t) : !run.without?.includes(t))

function agyArgs(run: EngineRun) {
  const allow = Object.keys(run.mcp).map(name => `mcp(${name}/*)`)
  const deny = [...!run.readOnly && has(run, 'Bash') ? [] : ['command(*)'], ...!run.readOnly && has(run, 'Edit', 'Write') ? [] : ['write_file(*)']]
  return ['--input-format', 'stream-json', '--output-format', 'stream-json', ...(run.tools || run.readOnly ? ['--disable-slash-commands'] : []),
    '--add-dir', run.cwd, '--settings', JSON.stringify({ permissions: { allow, deny } }),
    ...(run.bypass ? ['--dangerously-skip-permissions'] : ['--mode', run.readOnly ? 'plan' : 'auto']),
    ...(run.thinking ? ['--effort', run.thinking] : []), ...(run.resume ? ['--conversation', run.resume] : [])]
}

/** Workspace here is the private run directory. The checkout is an additional folder so its git tree never gets MCP credentials. */
function startAntigravity(run: EngineRun, live: Live, log: TurnLog, onUpdate: () => void): Running {
  let sessionId: string | undefined, text = '', tokens = 0, success = false, error: string | undefined
  const command = () => {
    const dir = `${run.env.SDLC_RUN_DIR}/.agents`
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const mcpServers = Object.fromEntries(Object.entries(run.mcp).map(([name, m]) => [name, m.type === 'http'
      ? { serverUrl: m.url, headers: m.headers } : { command: m.command, args: m.args, env: m.env }]))
    writeFileSync(`${dir}/mcp_config.json`, JSON.stringify({ mcpServers }), { mode: 0o600 })
    const content = [run.systemPrompt, tr('prompts.engines.work_folder', { cwd: run.cwd }), run.prompt].filter(Boolean).join('\n\n')
    return { cmd: binOf('antigravity'), args: agyArgs(run), env: run.env, input: JSON.stringify({ event: 'user', message: { content } }) + '\n' }
  }
  const count = (usage: { input_tokens?: number; output_tokens?: number; cache_read_tokens?: number }) => {
    const turn = log.turns.at(-1)!
    turn.inTok = usage.input_tokens ?? 0
    turn.cached = usage.cache_read_tokens ?? 0
    turn.outTok = usage.output_tokens ?? 0
  }
  const running = spawnLines(command, run, live, line => {
    const d = JSON.parse(line)
    if (d.event === 'init') sessionId = d.conversation_id
    if (d.event === 'step_update') {
      const s = d.step_update, key = String(s.step_index), info = s.tool_info
      if (s.step_type === 'tool' && info && ['DONE', 'ERROR'].includes(s.state)) {
        const tool = info.name ?? s.tool_name
        log.reply(key, [{ kind: 'call', tool, body: clip(JSON.stringify(info.parameters ?? {}, null, 2)) }])
        if (s.usage) count(s.usage)
        log.call(key, tool)
        log.result(key, typeof info.output === 'string' ? info.output : JSON.stringify(info.output ?? ''), s.state === 'DONE')
      } else {
        if (s.text_delta) log.reply(key, [{ kind: 'text', body: s.text_delta }])
        if (s.usage) count(s.usage)
      }
    }
    if (d.event === 'result') {
      const r = d.result
      sessionId = r.conversation_id ?? sessionId
      text = r.response ?? ''
      success = r.status === 'SUCCESS'
      error = r.error
      if (text && !log.turns.at(-1)?.output.some(b => b.kind === 'text')) log.reply('final', [{ kind: 'text', body: text }])
      tokens = r.usage?.total_tokens ?? 0
      if (r.usage && !log.turns.some(t => t.inTok || t.outTok)) count(r.usage)
    }
    log.turns.at(-1)!.priceUnknown = true
  }, onUpdate, ({ code, timedOut }) => {
    log.finish()
    const ok = success && code === 0 && !timedOut
    return { ok, error: ok ? undefined : timedOut ? stopped(timedOut, run) : error || rec('events.engines.antigravity_returned_no_result'), sessionId, usd: 0, tokens, turns: log.turns.length, text }
  })
  if (!live.back) feed(live.dir, '')
  return { ...running, changed: () => {} }
}

function startClaude(run: EngineRun, live: Live, log: TurnLog, onUpdate: () => void): Running {
  const lived = new Map<string, string>()   // the names of what has ended: its news comes after it left the set
  const env = claudeEnv(run.env)
  let result: { usd: number; sessionId?: string; error?: string; text: string; turns: number; tokens: number } = { usd: 0, text: '', turns: 0, tokens: 0 }
  let compact: EngineResult['compact']
  let sessionId: string | undefined, gotResult = false, lost: string | undefined, total: SessionTotal | undefined, open = ''
  const dir = env.CLAUDE_CONFIG_DIR, was = run.transcriptFrom ?? 0
  const waits = new Waits(), called = new Map<string, string>(), asked = new Set<string>(), named = new Set<string>()
  let over = false, settle: NodeJS.Timeout | undefined, nap: NodeJS.Timeout | undefined
  let telling = Promise.resolve()
  /** What is new goes to the engine, which takes it between two calls. At the end of its work (`last`) there is either something or the end. One at a time, or two would give the same. */
  const tell = (last = false, more = true) => telling = telling.catch(() => {}).then(async () => {
    const given = fed(live.dir)
    if (over || !given.at(-1)) return   // closed already, or begun by a server from before this one, with its whole message on the command line
    const news = more ? await run.news?.(given.map(l => JSON.parse(l).told).filter(Boolean)).catch(() => undefined) : undefined
    if (over) return
    if (news) feed(live.dir, claudeInput(news.text, [], news.told))
    else if (last) feed(live.dir, '')
  })
  const changed = () => { clearTimeout(settle); if (!over) settle = setTimeout(() => void tell().catch(() => { /* its folder is gone */ }), SETTLE) }
  const leave = () => { over = true; clearTimeout(settle); clearTimeout(nap) }
  /**
   * Its turn is over and its input open: it waits for what is new in the task, or for the end. While something of its own
   * lives in the background it is left to wait, the CLI wakes it itself. What has lived so for long may be forgotten (a dev
   * server), so the agent is asked about it, once.
   */
  const resting = () => {
    clearTimeout(nap)
    if (over || !waits.rest) return
    const end = (last: boolean) => void tell(last, !result.error).catch(() => { /* its folder is gone */ })
    if (result.error || !waits.waiting && !waits.any) return end(true)
    if (!waits.waiting) { nap = setTimeout(() => { if (waits.rest && !waits.waiting) end(true) }, SETTLE); return }   // the news of the last one may be on its way
    end(false)
    nap = setTimeout(() => {
      const left = [...waits.tasks].filter(([id]) => !asked.has(id))
      if (!over && waits.rest && left.length && fed(live.dir).at(-1)) { left.forEach(([id]) => asked.add(id)); feed(live.dir, claudeInput(stillLive(left.map(([, what]) => what)))) }
      resting()
    }, ASK)
  }
  const command = () => {
    const mcpFile = `${run.env.SDLC_RUN_DIR}/mcp.json`
    const servers = Object.fromEntries(Object.entries(run.mcp).map(([n, m]) => [n, { ...(m.type === 'stdio' ? { type: 'stdio', command: m.command, args: m.args, env: m.env ?? {} } : { type: 'http', url: m.url, headers: m.headers ?? {} }), ...(n === 'sdlc' ? { alwaysLoad: true } : {}) }]))
    writeFileSync(mcpFile, JSON.stringify({ mcpServers: servers }), { mode: 0o600 })
    return { cmd: process.env.SDLC_CLAUDE_BIN || 'claude', args: claudeArgs(run, mcpFile), env, input: claudeInput(run.prompt, run.images) }
  }
  const hide = hiding(run.secrets), events = tail(() => `${live.dir}/events`), untold: Told[] = [], read = new Set<number>()   // which of its messages it has said back: two may have the same words
  /** What its monitors said before this moment, so that a run read again has it in the same turn. */
  const heard = (by: number) => {
    untold.push(...events().map(l => JSON.parse(hide.line(l)) as Told))
    while (untold.length && untold[0].at <= by) { const t = untold.shift()!; log.told(tr('server.engines.background_event', { of: t.of ? ` ${quoted(t.of)}` : '', tText: clip(t.text) })) }
  }
  const running = spawnLines(command, run, live, (line, old) => {
    const d = JSON.parse(line), at = Date.parse(d.timestamp ?? d.written_at ?? '')
    if (at) heard(at)
    const task = waits.tasks.get(d.task_id)
    waits.line(d)
    if (d.type === 'system' && d.subtype === 'background_tasks_changed') { setImmediate(resting); for (const [id, what] of waits.tasks) lived.set(id, what); return false }
    if (d.type === 'system' && d.subtype === 'task_notification') log.told(tr('server.engines.background', { task: task ?? lived.get(d.task_id) ? ` ${quoted(task ?? lived.get(d.task_id))}` : '', String: clip(String(d.summary || d.status || '')) }))
    else if (d.type === 'system' && d.subtype === 'init') {
      sessionId = d.session_id
      // without its task server the agent can neither read the task nor move it: stop now rather than let it guess
      const down = (d.mcp_servers ?? []).filter((s: { name?: string; status?: string }) => s.name && run.mcp[s.name] && s.status === 'failed').map((s: { name: string }) => s.name)
      if (down.length && !lost) { lost = rec('events.engines.the_mcp_server_did_not', { down: down.join(', ') }); setImmediate(() => running.stop()) }
    }
    else if (d.type === 'system' && d.subtype === 'compact_boundary') { run.compacted?.(); compact = { to: d.compact_metadata?.post_tokens ?? 0, summary: '', inTok: d.compact_metadata?.pre_tokens ?? 0, cached: 0, outTok: 0 } }
    else if (compact && d.type === 'user' && !d.isReplay && typeof d.message?.content === 'string') compact.summary ||= d.message.content
    else if (d.type === 'rate_limit_event') { const l = parseClaudeRateLimit(d); if (l && !old) run.onLimits?.(l) }
    else if (d.type === 'stream_event') {
      // the parts of a reply as it is written: only its final token count is taken
      const e = d.event ?? {}, u = e.usage ?? {}
      if (d.parent_tool_use_id) return false
      if (e.type === 'message_start') open = e.message?.id ?? ''
      if (e.type !== 'message_delta') return false
      log.counted(open, { input: u.input_tokens, cached: u.cache_read_input_tokens, written: u.cache_creation_input_tokens, output: u.output_tokens })
    } else if (d.type === 'assistant') {
      const m = d.message
      const blocks: Block[] = [], of = d.parent_tool_use_id
      if (of && !named.has(m.id)) { named.add(m.id); blocks.push({ kind: 'text', body: tr('server.engines.subagent', { get: called.get(of) ? ` ${quoted(called.get(of))}` : '' }) }) }
      for (const c of m.content ?? []) {
        if (c.type === 'tool_use' && c.input?.description) called.set(c.id, String(c.input.description))
        if (c.type === 'text' && c.text) blocks.push({ kind: 'text', body: c.text })
        else if (c.type === 'thinking' && c.thinking) blocks.push({ kind: 'thinking', body: c.thinking })
        else if (c.type === 'tool_use') { log.call(c.id, c.name); blocks.push({ kind: 'call', tool: c.name, body: clip(JSON.stringify(c.input, null, 2)) }) }
      }
      const u = m.usage ?? {}
      log.reply(m.id, blocks, { input: u.input_tokens, cached: u.cache_read_input_tokens, written: u.cache_creation_input_tokens, output: u.output_tokens })
    } else if (d.type === 'user' && d.isReplay) {
      // it has read a message: the first one, or what was new in the task
      const text = [d.message?.content].flat()[0]?.text
      const all = fed(live.dir), i = all.findIndex((l, i) => i > 0 && !!l && !read.has(i) && hide.text(JSON.parse(l).message.content[0].text) === text)
      if (i < 0) return false
      const sent = JSON.parse(all[i]); read.add(i)
      log.told(text)
      if (sent.told) { run.heard?.(sent.told); changed() }
    } else if (d.type === 'user') {
      for (const c of d.message?.content ?? []) if (c.type === 'tool_result') {
        const body = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x: { text?: string }) => x.text ?? '').join('\n')
        log.result(c.tool_use_id, body, !c.is_error)
      }
    } else if (d.type === 'result') {
      const u = d.usage ?? {}
      if (d.total_cost_usd > 0) total = { usd: d.total_cost_usd }
      // a compaction has no turn and no usage of its own, only this
      const spent = Object.values(d.model_usage_since_last_result ?? {}) as Array<Record<string, number>>, count = (k: string) => spent.reduce((n, x) => n + (x[k] ?? 0), 0)
      if (compact && run.compact && spent.length) Object.assign(compact, { cached: count('cacheReadInputTokens'), inTok: count('inputTokens') + count('cacheReadInputTokens') + count('cacheCreationInputTokens'), outTok: count('outputTokens') })
      result = { usd: total ? ownShare(total, run.before).usd : 0, sessionId: d.session_id, text: d.result ?? '', turns: result.turns + (d.num_turns ?? 0),
        tokens: result.tokens + (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0),
        error: d.is_error || d.subtype !== 'success' ? endError(d.subtype, d.result || (Array.isArray(d.errors) ? d.errors.join('; ') : undefined), run) : undefined }
      gotResult = true
      setImmediate(resting)   // after the lines that came with this one
    }
  }, onUpdate, ({ code, stderr, timedOut }) => {
    leave(); heard(Infinity)
    const sid = result.sessionId ?? sessionId
    // stopped in the middle, it says nothing, but leaves its total in the transcript; killed, not even that: its tokens tell
    const atRest = waits.rest && !waits.waiting
    if ((!gotResult || !waits.rest) && sid) {
      const left = costStates(transcript(dir, sid), was).at(-1)
      if (left) total = { usd: left.usd }
      result.usd = total ? ownShare(total, run.before).usd : log.usd
    }
    log.finish(result.usd)
    // it had said its last word and only waited for its input to be closed (the server was away), or did not end after that: how it went then does not matter
    const error = lost ?? (atRest ? result.error : timedOut ? stopped(timedOut, run) : result.error ?? (code !== 0 ? rec('events.engines.the_engine_ended_with_code', { code, stderr: stderr.trim().slice(-600) })
      : !gotResult ? rec('events.engines.the_engine_ended_without_a', { stderr: stderr.trim() ? `: ${stderr.trim().slice(-600)}` : '' }) : undefined))
    return { ok: !error, error, level: sid && workedAt(transcript(dir, sid), was), sessionId: sid, usd: result.usd, tokens: result.tokens, total, turns: result.turns, text: result.text, compact }
  })
  return { ...running, changed, leave: () => { leave(); running.leave() } }
}

/**
 * `codex exec` takes no second message, but runs a hook after each command and before it ends: the hook hands over the
 * run's `news` file (from when it may be told, its mark, the text as JSON) and leaves it as `news.read`. Before the end it
 * does not wait. A subagent is not told. On the command line, not in a file: the hook runs outside the engine's sandbox.
 */
const HOOK = 'i=$(cat); f=$SDLC_RUN_DIR/news; [ -e "$f" ] || exit 0; case $i in *\\"agent_id\\":*) exit 0;; esac; read -r at <"$f"; '
  + '[ "$1" = Stop ] || [ "$(date +%s)" -ge "$at" ] || exit 0; mv "$f" "$f.read" 2>/dev/null || exit 0; { read -r at; read -r told; IFS= read -r text; } <"$f.read"; '
  + 'if [ "$1" = Stop ]; then printf "{\\"decision\\":\\"block\\",\\"reason\\":%s}" "$text"; else printf "{\\"hookSpecificOutput\\":{\\"hookEventName\\":\\"$1\\",\\"additionalContext\\":%s}}" "$text"; fi'
const codexHooks = (run: EngineRun) => [...['PostToolUse', 'Stop'].flatMap(e => ['-c', `hooks.${e}=[{hooks=[{type="command",command=${JSON.stringify(`sh -c '${HOOK}' sh ${e}`)}}]}]`]),
  // no agent of its own outside the run; node and the server's code are in the sandbox (server/sandbox.ts)
  '-c', `hooks.PreToolUse=[{hooks=[{type="command",command=${JSON.stringify(hookOf(run))}}]}]`]

/** Codex without its shell, its own settings and connectors, image and browser tools: it answers with text and the MCP it is given. */
export const codexBare = (web = false) => ['--ignore-user-config', ...['shell_tool', 'unified_exec', 'view_image', 'browser_use', 'in_app_browser', 'apps', 'multi_agent', 'image_generation'].flatMap(f => ['-c', `features.${f}=false`]),
  '-c', `web_search=${JSON.stringify(web ? 'cached' : 'disabled')}`]

export function codexCommand(run: EngineRun): Command {
  // its shell is also how it reads: a list without Bash, Edit and Write leaves it reading
  const sandbox = run.readOnly || !has(run, 'Bash', 'Edit', 'Write') ? 'read-only' : run.bypass ? 'danger-full-access' : 'workspace-write'
  // `exec resume` takes neither -C nor -s: the process runs in the folder already, and the sandbox goes as a config key
  const args = run.resume
    ? ['exec', 'resume', run.resume, '--json', '--skip-git-repo-check', '-m', run.model, '-c', `sandbox_mode=${JSON.stringify(sandbox)}`]
    : ['exec', '--json', '--skip-git-repo-check', '-C', run.cwd, '-m', run.model, '-s', sandbox]
  // the run's own folder is where an agent puts a picture for its report; git's are what a commit on its branch writes;
  // without the network even a port of its own on 127.0.0.1 and Chromium are refused
  if (sandbox === 'workspace-write') args.push('-c', `sandbox_workspace_write.writable_roots=${JSON.stringify([...(run.env.SDLC_RUN_DIR ? [run.env.SDLC_RUN_DIR] : []), ...(run.away ? [GIT_ROOTS] : gitRoots(run.cwd))])}`, '-c', 'sandbox_workspace_write.network_access=true')
  // its own settings may hold connectors nobody gave the agent; `cached` never opens the address it is told
  args.push(...(run.guarded ? codexBare(!!run.tools?.includes('WebSearch'))
    : ['-c', `web_search=${JSON.stringify(has(run, 'WebSearch', 'WebFetch') ? 'live' : 'disabled')}`, ...(has(run, 'Task') ? [] : ['-c', 'features.multi_agent=false'])]))
  args.push('--dangerously-bypass-hook-trust', ...codexHooks(run))   // ours has no person to approve it; a repository's own are not read
  const env = { ...run.env }
  // its skills are found in its HOME: the run's folder there, its login and the agent's commands keep the machine's own
  const home = run.skills && (run.away ? HOME_MARK : env.HOME ?? homedir())
  if (home) {
    if (!run.away) env.CODEX_HOME ??= join(home, '.codex')   // another machine sets it itself (server/runtime-agent.ts)
    env.HOME = run.skills!
    args.push('-c', `shell_environment_policy.set.HOME=${JSON.stringify(home)}`)
  }
  for (const [n, m] of Object.entries(run.mcp)) {
    // a person gave the agent this server, as with Claude's --allowedTools; without it exec cancels every call that writes
    args.push('-c', `mcp_servers.${n}.default_tools_approval_mode="approve"`)
    if (m.type === 'stdio') {
      // a key goes by the environment, under a name of ours until the server itself starts: its own could change Codex's sign-in
      const from = Object.entries(m.from ?? {}), names = from.map(([, v]) => v)
      const [cmd, ...rest] = [...(from.length ? ['/bin/sh', '-c', `export ${from.map(([k, v]) => `${k}="$${v}"`).join(' ')}; unset ${names.join(' ')}; exec "$0" "$@"`] : []), m.command, ...m.args]
      args.push('-c', `mcp_servers.${n}.command=${JSON.stringify(cmd)}`, '-c', `mcp_servers.${n}.args=${JSON.stringify(rest)}`, ...(names.length ? ['-c', `mcp_servers.${n}.env_vars=${JSON.stringify(names)}`] : []))
      for (const [k, v] of Object.entries({ ...(home ? { HOME: home } : {}), ...m.env })) args.push('-c', `mcp_servers.${n}.env.${k}=${JSON.stringify(v)}`)
    } else {
      args.push('-c', `mcp_servers.${n}.url=${JSON.stringify(m.url)}`)
      // a header's value goes by the environment: the command line is every process's to read
      Object.entries(m.headers ?? {}).forEach(([k, v], i) => { const name = `SDLC_MCP_TOKEN_${n.toUpperCase().replace(/\W/g, '_')}_${i}`; env[name] = v; args.push('-c', `mcp_servers.${n}.env_http_headers.${/^[\w-]+$/.test(k) ? k : JSON.stringify(k)}=${JSON.stringify(name)}`) })
    }
  }
  // an older Codex keeps variables named like a key from its shell, and such are the ones the agent was given
  if (run.secrets?.length && !run.guarded) args.push('-c', 'shell_environment_policy.ignore_default_excludes=true')
  if (run.thinking) args.push('-c', `model_reasoning_effort=${JSON.stringify(run.thinking)}`)
  // codex exec has no system prompt flag: the rules ride in the first message; a resumed session already has them
  // `-i` takes every argument after it, so the prompt stands behind `--`
  ;(run.images ?? []).forEach((p, i) => { const f = `${run.env.SDLC_RUN_DIR}/picture-${i + 1}.${p.type.slice(6)}`; writeFileSync(f, p.data, { mode: 0o600 }); args.push('-i', f) })
  if (run.images?.length) args.push('--')
  args.push(run.resume ? run.prompt : `${run.systemPrompt}\n\n---\n\n${run.prompt}`)
  return { cmd: process.env.SDLC_CODEX_BIN || 'codex', args, env }
}

function startCodex(run: EngineRun, live: Live, log: TurnLog, onUpdate: () => void): Running {
  let total: SessionTotal | undefined, text = '', error: string | undefined, sessionId: string | undefined, turns = 0
  const read = codexRollout(run.env.CODEX_HOME, run.resume, run.transcriptFrom)
  const priced = hasCodexPrice(run.model)
  /** `request`: the input of the latest request; the session file has a count after each one, the CLI's final count is of many. */
  function count(u?: Record<string, number>, request?: number) {
    if (!u?.input_tokens || ![u.input_tokens, u.cached_input_tokens ?? 0, u.output_tokens ?? 0].every(n => Number.isSafeInteger(n) && n >= 0) || u.cached_input_tokens > u.input_tokens) return
    const all: SessionTotal = { input: u.input_tokens, cached: u.cached_input_tokens ?? 0, output: u.output_tokens ?? 0 }
    // A final CLI count supersedes a conflicting provisional count.
    if (total && Object.keys(all).some(k => all[k] < total![k])) {
      for (const turn of log.turns) turn.inTok = turn.cached = turn.outTok = turn.usd = 0
      total = undefined
    }
    const delta = ownShare(all, total ?? run.before)
    total = all
    if (!delta.input && !delta.output) return
    // An exec item is not necessarily a model request. Charge the latest reply once per increase.
    const turn = log.turns.findLast(t => !t.live) ?? log.turns[0]
    turn.inTok += delta.input; turn.cached += delta.cached; turn.outTok += delta.output
    if (priced) turn.usd += codexUsd(run.model, { input: delta.input - delta.cached, cached: delta.cached, output: delta.output }, request)
    else turn.priceUnknown = true
  }
  /** The agents it started itself. */
  const hide = hiding(run.secrets), children = new Map<string, () => ChildStep[]>()
  function watch() {
    let some = false
    for (const [id, next] of children) for (const step of next()) {
      const s = { ...step, body: hide.text(step.body) }, key = `${id}-${s.id}`
      some = true
      if (s.kind === 'result') log.result(key, s.body, true)
      else { log.reply(key, [{ kind: 'text', body: tr('server.engines.subagent_2') }, s.kind === 'call' ? { kind: 'call', tool: s.tool, body: clip(s.body) } : { kind: 'text', body: s.body }]); log.call(key, s.tool) }
    }
    return some
  }
  let again = !!live.back   // the first reading after a restart of the server
  function poll() {
    if (!sessionId) return
    read(sessionId, payload => {
      const limits = again ? undefined : parseCodexRateLimits(payload)
      if (limits) run.onLimits?.(limits)
      count(payload.info?.total_token_usage, payload.info?.last_token_usage?.input_tokens)
    })
    if (again) log.share()
    again = false
  }
  let finalUsage: Record<string, number> | undefined, over = false
  const file = `${run.env.SDLC_RUN_DIR}/news`
  const taken = () => { try { return readFileSync(`${file}.read`, 'utf8') } catch { return '' } }
  const changed = () => void (async () => {
    const before = taken(), news = await run.news?.(before ? [before.split('\n')[1]] : [])
    if (over) return
    rmSync(file, { force: true })   // from here on the hook has nothing to take
    if (taken() !== before) return changed()   // it took the last one meanwhile: what that one had is not new
    if (!news) return
    writeFileSync(`${file}.new`, `${Math.ceil((Date.now() + SETTLE) / 1000)}\n${news.told}\n${JSON.stringify(news.text)}\n`, { mode: 0o600 }); renameSync(`${file}.new`, file)
  })().catch(() => { /* its folder is gone */ })
  /** The hook has handed the text over. */
  function heard() {
    try {
      const [, told, text] = taken().split('\n')
      if (!run.heard?.(told)) return false
      log.told(JSON.parse(text)); changed()
      return true
    } catch { return false }
  }
  const running = spawnLines(() => codexCommand(run), run, live, (line, old) => {
    const d = JSON.parse(line)
    const item = d.item ?? {}
    // after a command's own line, before any other: so the text stands between the command and the reply to both
    const command = d.type === 'item.completed' && ['command_execution', 'mcp_tool_call', 'file_change', 'web_search', 'collab_tool_call'].includes(item.type)
    if (command && !old) setImmediate(() => { if (heard()) onUpdate() }); else if (!old) heard()
    const lim = parseCodexRateLimits(d)
    if (lim && !old) run.onLimits?.(lim)
    if (d.type === 'thread.started') sessionId = d.thread_id
    else if (d.type === 'item.completed') {
      turns++
      const key = `codex-${item.id ?? turns}`
      if (item.type === 'agent_message') { text = item.text ?? ''; log.reply(key, [{ kind: 'text', body: item.text ?? '' }]) }
      else if (item.type === 'reasoning') log.reply(key, [{ kind: 'thinking', body: item.text ?? '' }])
      else if (item.type === 'command_execution') {
        log.reply(key, [{ kind: 'call', tool: 'Bash', body: item.command ?? '' }]); log.call(key, 'Bash')
        log.result(key, item.aggregated_output ?? '', (item.exit_code ?? 0) === 0)
      } else if (item.type === 'mcp_tool_call') {
        const tool = `mcp__${item.server}__${item.tool}`
        log.reply(key, [{ kind: 'call', tool, body: clip(JSON.stringify(item.arguments ?? {}, null, 2)) }]); log.call(key, tool)
        log.result(key, clip(JSON.stringify(item.result ?? item.error ?? {}, null, 2)), !item.error)
      } else if (item.type === 'file_change') {
        log.reply(key, [{ kind: 'call', tool: 'Edit', body: (item.changes ?? []).map((c: { kind: string; path: string }) => `${c.kind} ${c.path}`).join('\n') }]); log.call(key, 'Edit')
        log.result(key, item.status ?? 'ok', item.status !== 'failed')
      } else if (item.type === 'web_search') {
        log.reply(key, [{ kind: 'call', tool: 'WebSearch', body: item.query || JSON.stringify(item.action ?? {}) }])
      } else if (item.type === 'collab_tool_call') {
        for (const id of item.receiver_thread_ids ?? []) if (!children.has(id)) children.set(id, codexChild(run.env.CODEX_HOME, id))
        log.reply(key, [{ kind: 'call', tool: item.tool ?? 'Task', body: item.prompt ?? (item.receiver_thread_ids ?? []).join(', ') }]); log.call(key, item.tool ?? 'Task')
        log.result(key, JSON.stringify(item.agents_states ?? item.status ?? 'ok', null, 2), item.status !== 'failed')
      } else if (item.type === 'error' && !/bypass-hook-trust/.test(item.message)) error = item.message   // it warns of the flag at every start
    } else if (d.type === 'turn.completed') {
      finalUsage = d.usage
      error = undefined  // a transient error followed by successful completion was retried
    } else if (d.type === 'turn.failed' || d.type === 'error') error = d.error?.message ?? d.message ?? tr('shared.assist.error')
  }, () => { poll(); watch(); onUpdate() }, ({ code, stderr, timedOut }) => {
    over = true
    clearInterval(timer)
    heard()
    poll()
    watch()
    count(finalUsage)
    log.finish()
    const usage = total && ownShare(total, run.before)
    // what stopped it before its first event stands on stderr as «Error: …», after the CLI's own notes
    const err = timedOut ? stopped(timedOut, run) : error ?? (code !== 0 ? /^Error: ([^]+)/m.exec(stderr)?.[1].trim().slice(0, 600) ?? rec('events.engines.the_engine_ended_with_code', { code, stderr: stderr.trim().slice(-600) }) : undefined)
    return { ok: !err, error: err, level: sessionId && workedAt(rollout(run.env.CODEX_HOME, sessionId), run.transcriptFrom), sessionId, usd: log.usd, tokens: usage ? usage.input + usage.output : 0, total, turns, text }
  })
  const timer = setInterval(() => {
    const previous = total, read = heard()
    poll()
    if (watch() || total !== previous || read) onUpdate()
  }, 1000)
  return { ...running, changed, leave: () => { over = true; clearInterval(timer); running.leave() } }
}

