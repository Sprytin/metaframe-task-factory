import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

/**
 * An engine outside the server: it writes to files in a folder of its own, and the
 * server reads them, so the server may go and come back. The folder: `pid`, `out`, `err`, `exit` (the engine's code,
 * there once it has ended), `stopped` (which clock ended it); `in.1`, `in.2`… what it is given to read (`feed`); `events`,
 * what its monitors said (`Told`). It is not in
 * the run's own folder, where the agent may write.
 */
export interface Live {
  dir: string
  started: number
  /** The run's SDLC_RUN_DIR: a process that has it in its environment is this run's, not one that got the number since. */
  runDir: string
  /** The engine was started before this server was: nothing is launched, its output is read from the beginning. */
  back?: boolean
  /** The engine works on another machine (server/runtimes.ts), which fills the folder; its clocks run there too. */
  remote?: Remote
}
export interface Remote { start: (c: { cmd: string[]; env: Record<string, string>; input?: string }) => void; alive: () => boolean; stop: () => void }
export type Clock = 'total' | 'idle'
/**
 * What a session of an engine is busy with, from the lines it prints. Claude Code, its turn over and its input open, lives
 * on and wakes by itself when a background command, a monitor or a subagent has something to say, or at an hour it set:
 * such a run is not finished and not silent. `background_tasks_changed` is the whole set each time (2.1.350); what it set
 * the clock for is in none of its events, so that is taken from the calls. Codex prints a command when it begins and when it ends.
 */
export class Waits {
  /** What lives in the background: id → what it is, in the agent's own words. */
  tasks = new Map<string, string>()
  /** Its turn is over. */
  rest = false
  /** Something lived in the background in this session: its news may still be on the way. */
  any = false
  private clocks = new Map<string, { once?: boolean; until?: number; said?: string }>()
  private open = new Set<string>()
  private news = false
  line(d: any) {
    if (!d || typeof d !== 'object') return
    if (d.type === 'system' && d.subtype === 'background_tasks_changed') {
      this.tasks = new Map((d.tasks ?? []).filter((t: any) => !t.ambient).map((t: any) => [String(t.task_id), String(t.description || t.task_type || '')]))
      if (this.tasks.size) this.any = true
    } else if (d.type === 'system' && d.subtype === 'task_notification') this.news = true
    else if (d.type === 'result') { this.rest = true; this.news = false }
    else if (d.type === 'item.started' && d.item?.id) this.open.add(d.item.id)
    else if (d.type === 'item.completed') this.open.delete(d.item?.id)
    else if (/^turn\./.test(d.type ?? '')) this.open.clear()
    // a subagent in the background works on while the session itself rests
    else if (!d.parent_tool_use_id && (d.type === 'assistant' || d.type === 'user' || d.type === 'stream_event' || d.type === 'system' && d.subtype === 'init')) {
      if (this.rest && !this.news) for (const [id, c] of this.clocks) if (c.once) this.clocks.delete(id)   // it was the clock that woke it
      this.rest = false
      for (const c of Array.isArray(d.message?.content) ? d.message.content : []) this.call(c)
    }
  }
  private call(c: any) {
    if (c.type === 'tool_result' && this.clocks.has(c.tool_use_id)) {
      if (c.is_error) this.clocks.delete(c.tool_use_id)
      else this.clocks.get(c.tool_use_id)!.said = JSON.stringify(c.content)
    }
    if (c.type !== 'tool_use') return
    if (c.name === 'ScheduleWakeup' && c.input?.stop) for (const [id, x] of this.clocks) { if (x.until) this.clocks.delete(id) }   // it called its wakeup off
    else if (c.name === 'ScheduleWakeup') this.clocks.set(c.id, { once: true, until: Date.now() + (Number(c.input?.delaySeconds) || 0) * 1000 + 60_000 })
    if (c.name === 'CronCreate') this.clocks.set(c.id, { once: c.input?.recurring === false })
    if (c.name === 'CronDelete') for (const [id, x] of this.clocks) if (c.input?.id && x.said?.includes(c.input.id)) this.clocks.delete(id)
  }
  /** Something will wake it. */
  get waiting() { return this.tasks.size > 0 || [...this.clocks.values()].some(c => !(c.until && c.until < Date.now())) }
  /** It is quiet with a reason: the clock of silence does not count. */
  get quiet() { return this.open.size > 0 || this.rest && this.waiting }
}

/** What a monitor told Claude Code: the stream has only that it spoke, the text is in the session's transcript (2.1.350). */
export interface Told { at: number; of: string; text: string }
function toldIn(line: string): Told | undefined {
  if (!line.includes('"queue-operation"') || !line.includes('<event>')) return undefined
  try {
    const d = JSON.parse(line), text = /^<task-notification>.*?<event>(.*)<\/event>/s.exec(d.operation === 'enqueue' ? d.content : '')?.[1]
    return text === undefined ? undefined : { at: Date.parse(d.timestamp), of: /<summary>[^<]*?"(.*?)"[^"]*<\/summary>/s.exec(d.content)?.[1] ?? '', text }
  } catch { return undefined }
}
/** The file of a Claude Code session, in which it keeps all it was told and did. */
export function transcript(configDir: string | undefined, sessionId: string): string | undefined {
  if (!/^[\w-]+$/.test(sessionId)) return undefined
  const root = join(configDir ?? join(homedir(), '.claude'), 'projects')
  try { return readdirSync(root).map(d => join(root, d, `${sessionId}.jsonl`)).find(f => existsSync(f)) } catch { return undefined }
}
/** The whole lines a file has got since the last call. */
export function tail(file: () => string | undefined): () => string[] {
  let from = 0, rest: Buffer = Buffer.alloc(0)
  return () => {
    const f = file()
    let fd: number
    try { fd = openSync(f!, 'r') } catch { return [] }
    try {
      const size = fstatSync(fd).size
      if (size <= from) return []
      const b = Buffer.alloc(size - from), n = readSync(fd, b, 0, b.length, from)
      from += n; rest = Buffer.concat([rest, b.subarray(0, n)])
    } finally { closeSync(fd) }
    const cut = rest.lastIndexOf(10) + 1, lines = rest.subarray(0, cut).toString('utf8').split('\n').filter(Boolean)
    rest = rest.subarray(cut)
    return lines
  }
}

export interface Running { pid?: number; done: Promise<Ended>; stop: (graceMs?: number) => void; /** The server goes, the engine stays. */ leave: () => void }
/** `at`: when it ended. No code: killed together with its wrapper, or the machine went off. */
export interface Ended { code: number | null; stderr: string; timedOut?: Clock; at: number }

// inline, not a file: a release may replace files under a shell that reads them. TERM to the group reaches the engine, the
// shell stays to write its code (one that came before the engine began keeps it from beginning). 3 is the port systemd may have given the server (server/main.ts)
const WRAPPER = 'd=$1; shift; trap t=1 TERM INT; echo $$ >"$d/pid"; if [ "$t" ]; then (exit 143); '
  // the engine's input stays open while it works: the files of `feed` one after another, an empty one closes it
  // one look a round decides whether a file is there: with a second one, an empty file that came in between passed for a message, and the input stayed open
  // a pipe between the two, not a named one: on a Mac a program that reads a named pipe is never told that it was closed, and waits for ever
  // the engine's side catches TERM as the shell does, so that the end is written only when the engine has ended; it tells the other side by `over`
  + 'elif [ -e "$d/in.1" ]; then (n=1; while [ ! -e "$d/over" ]; do if [ ! -e "$d/in.$n" ]; then sleep .2; elif [ -s "$d/in.$n" ]; then cat "$d/in.$n"; n=$((n+1)); else break; fi; done) 3<&- | '
  + '(trap : TERM INT; "$@" 3<&-; c=$?; : >"$d/over"; exit $c); else "$@" 3<&-; fi; echo $? >"$d/exit.new"; mv "$d/exit.new" "$d/exit"'
const TICK = 100
/** How long an engine that has said its last word, its input closed, may take to end. On a person's Mac Claude Code stayed for good, and its question came only when the 12 minutes of silence were over. */
const LAST_WORD = 5000

const read = (f: string) => { try { return readFileSync(f, 'utf8') } catch { return '' } }
const touched = (f: string) => { try { return statSync(f).mtimeMs } catch { return 0 } }
export const pidOf = (dir: string) => Number(read(join(dir, 'pid'))) || undefined
export const ended = (dir: string) => existsSync(join(dir, 'exit'))
export function alive(l: Pick<Live, 'dir' | 'runDir' | 'remote'>, pid = pidOf(l.dir)): boolean {
  if (l.remote) return l.remote.alive()
  if (!pid || pid === process.pid) return false
  try { process.kill(pid, 0) } catch { return false }
  if (process.platform !== 'linux') return true
  try { return readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').includes(`SDLC_RUN_DIR=${l.runDir}`) } catch { return false }
}

/** What the engine was given to read so far; the last is `''` once its input is closed. */
export function fed(dir: string): string[] {
  const out: string[] = []
  while (existsSync(join(dir, `in.${out.length + 1}`))) out.push(readFileSync(join(dir, `in.${out.length + 1}`), 'utf8'))
  return out
}
/** Gives the engine one more message, or with `''` closes its input: it reads what it has and ends. */
export function feed(dir: string, text: string) {
  const next = join(dir, 'in.new')
  writeFileSync(next, text, { mode: 0o600 }); renameSync(next, join(dir, `in.${fed(dir).length + 1}`))
}

/** The runs whose folders are there, by folder name; no `run`: the server went before it was written, so nothing was started. */
export function keptIn<T extends { docId: string }>(dataDir: string): Array<{ dir: string; run?: T }> {
  const root = join(dataDir, 'live')
  return (existsSync(root) ? readdirSync(root) : []).map(id => { const dir = join(root, id); try { return { dir, run: JSON.parse(read(join(dir, 'run.json'))) as T } } catch { return { dir } } })
}

/**
 * Ends what a run left running once it has ended (a server it started with `&` whose `$!` was a subshell, a watcher), so
 * its scope closes with it and not at systemd's limit. Under systemd its scope is stopped: what it moved to a unit of its
 * own on purpose (systemd-run, a heavy job) is not in it and stays. Else every process of this user with its SDLC_RUN_DIR
 * (one folder per run); with no /proc, its process group, and only right after its end, while the number is still its own.
 * Never for a run at work: only once `exit` is written or its wrapper is gone. A remote run is swept on its own machine.
 */
export function sweep(l: Pick<Live, 'dir' | 'runDir' | 'remote'>, pid = pidOf(l.dir)) {
  if (l.remote) return
  if (process.env.SDLC_AGENTS_SLICE) {
    const c = spawn('systemctl', ['--user', '--no-block', 'stop', `sdlc-run-${basename(l.dir)}.scope`], { stdio: 'ignore', detached: true })
    c.on('error', () => { /* no systemd here: nothing was started in a scope either */ })
    return void c.unref()
  }
  const fresh = Date.now() - touched(join(l.dir, 'exit')) < 60_000
  const left = process.platform === 'linux' ? () => carrying(l.runDir) : () => pid && fresh ? [-pid] : []
  const hit = (s: NodeJS.Signals) => { for (const p of left()) try { process.kill(p, s) } catch { /* gone */ } }
  hit('SIGTERM')
  setTimeout(() => hit('SIGKILL'), 5000).unref()
}
const carrying = (runDir: string) => readdirSync('/proc').filter(p => /^\d+$/.test(p) && Number(p) !== process.pid).filter(p => {
  try { return readFileSync(`/proc/${p}/environ`, 'latin1').split('\0').includes(`SDLC_RUN_DIR=${runDir}`) } catch { return false }
}).map(Number)

/** Starts a command that outlives this process; under systemd (SDLC_AGENTS_SLICE) in a scope of its own, or a restart of the service would end it. */
function launch(l: Live, cmd: string[], cwd: string, env: Record<string, string>, maxMs: number | undefined, input?: string): number | undefined {
  const own = ['/bin/sh', '-c', WRAPPER, 'sdlc-run', l.dir, ...cmd], slice = process.env.SDLC_AGENTS_SLICE, bus = process.env.XDG_RUNTIME_DIR
  // the last resort, for a server that never comes back: its own clocks are in follow()
  const [bin, ...args] = slice ? ['systemd-run', '--user', '--scope', '--quiet', '--collect', `--slice=${slice}`, `--unit=sdlc-run-${basename(l.dir)}`, '-p', 'TimeoutStopSec=10', ...(maxMs ? ['-p', `RuntimeMaxSec=${Math.round(maxMs / 1000) + 600}`] : []), ...(env.XDG_RUNTIME_DIR ? [] : ['env', '-u', 'XDG_RUNTIME_DIR']), ...own] : own
  mkdirSync(l.dir, { recursive: true, mode: 0o700 })
  if (input !== undefined) feed(l.dir, input)
  const fds = [openSync('/dev/null', 'r'), openSync(join(l.dir, 'out'), 'a', 0o600), openSync(join(l.dir, 'err'), 'a', 0o600)]
  try {
    const child = spawn(bin, args, { cwd, env: slice && bus ? { XDG_RUNTIME_DIR: bus, ...env } : env, stdio: fds, detached: true })
    child.on('error', e => writeFileSync(join(l.dir, 'err'), String(e), { flag: 'a' }))
    child.unref()
    return child.pid
  } finally { fds.forEach(fd => closeSync(fd)) }
}

/**
 * Runs a command in `l.dir`, or goes on reading one already there. `onLines` gets the new whole lines; `old`: they were
 * written before this server read them for the first time, all in one go. No `timeoutMs`: it works for as long as it needs.
 * `settings`: it is Claude Code with this folder of settings, and what its monitors say goes to `events`, through `hide`.
 */
export function outlive(l: Live, o: { cmd: () => { cmd: string[]; env: Record<string, string>; input?: string }; cwd: string; timeoutMs?: number; idleMs: number; settings?: { dir?: string }; hide?: (s: string) => string; onLines: (lines: string[], old: boolean) => void }): Running {
  const file = (n: string) => join(l.dir, n)
  let pid: number | undefined
  if (l.back) pid = pidOf(l.dir)
  else if (l.remote) { const c = o.cmd(); mkdirSync(l.dir, { recursive: true, mode: 0o700 }); if (c.input !== undefined) feed(l.dir, c.input); l.remote.start(c) }
  else { const c = o.cmd(); pid = launch(l, c.cmd, o.cwd, c.env, o.timeoutMs, c.input) }
  // this process's own clock: a computer that slept did not let the agent work
  const now = () => performance.now(), since = (at: number) => now() - Math.max(0, Date.now() - at)
  const began = since(l.started)
  let heard = l.back ? since(Math.max(touched(file('out')), l.started)) : began
  const waits = new Waits()
  let session = '', record: string | undefined, kept = l.back ? read(file('events')).split('\n').length - 1 : 0
  const said = tail(() => record ??= transcript(o.settings?.dir, session))
  const listen = () => {
    if (!o.settings || l.remote || !session) return
    // a resumed session's file begins with what it was told in the runs before; what is kept already is not written twice
    for (const t of said().map(toldIn)) if (t && t.at >= l.started && kept-- <= 0) appendFileSync(file('events'), JSON.stringify(o.hide ? { ...t, of: o.hide(t.of), text: o.hide(t.text) } : t) + '\n', { mode: 0o600 })
  }
  let from = 0, rest: Buffer = Buffer.alloc(0), first = !!l.back, hard: NodeJS.Timeout | undefined
  const take = (last = false) => {
    let fd: number
    try { fd = openSync(file('out'), 'r') } catch { return }
    let b: Buffer
    try { b = Buffer.alloc(Math.max(0, fstatSync(fd).size - from)); b = b.subarray(0, b.length && readSync(fd, b, 0, b.length, from)) } finally { closeSync(fd) }
    if (b.length) { from += b.length; if (!first) heard = now(); rest = rest.length ? Buffer.concat([rest, b]) : b }
    const cut = last ? rest.length : rest.lastIndexOf(10) + 1
    const lines = rest.subarray(0, cut).toString('utf8').split('\n').filter(Boolean)
    rest = rest.subarray(cut)
    for (const line of lines) if (!line.includes('"content_block_delta"')) try { const d = JSON.parse(line); waits.line(d); if (d.type === 'system' && d.subtype === 'init') session = String(d.session_id) } catch { /* not an event */ }
    listen()
    if (waits.quiet) heard = now()
    if (lines.length) o.onLines(lines, first)
    first = false
  }
  // the number may be someone else's by now: only this run's own process is signalled
  const signal = (s: NodeJS.Signals) => { if (!ended(l.dir) && alive(l, pid)) try { process.kill(-pid!, s) } catch { /* gone */ } }
  const stop = (graceMs = 10_000) => {
    if (l.remote) return l.remote.stop()
    if (!pid || hard) return
    signal('SIGTERM')
    // between the shell's fork and the engine's first moment a TERM is lost
    if (now() - began < 1000) setTimeout(() => signal('SIGTERM'), 500).unref()
    hard = setTimeout(() => signal('SIGKILL'), graceMs)
    hard.unref()
  }
  let timer: NodeJS.Timeout | undefined
  const done = new Promise<Ended>((resolve, reject) => {
    const tick = () => {
      try {
        // looked at before the reading: what was written by then is read
        const over = ended(l.dir) || !alive(l, pid)
        take(over)
        if (over) {
          clearInterval(timer); clearTimeout(hard)
          sweep(l, pid)
          const code = read(file('exit')).trim()
          return resolve({ code: code ? Number(code) : null, stderr: read(file('err')).slice(-4000), timedOut: (read(file('stopped')) || undefined) as Clock | undefined, at: touched(file('exit')) || Date.now() })
        }
        if (l.remote) return
        const silent = now() - heard, done = silent > LAST_WORD && waits.rest && !waits.waiting && fed(l.dir).at(-1) === ''
        const late: Clock | undefined = o.timeoutMs && now() - began > o.timeoutMs ? 'total' : done || silent > o.idleMs ? 'idle' : undefined
        if (late && !hard) { if (!existsSync(file('stopped'))) writeFileSync(file('stopped'), late); stop() }
      } catch (e) { clearInterval(timer); reject(e) }
    }
    timer = setInterval(tick, TICK)
    if (l.back) setImmediate(tick)
  })
  return { pid, done, stop, leave: () => { clearInterval(timer); clearTimeout(hard) } }
}
