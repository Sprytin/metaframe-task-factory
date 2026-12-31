import { appendFileSync, readFileSync, readdirSync, renameSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * How the server itself is doing, for «Админка»: the disk, the memory, the nightly copy, the last failures and
 * restarts. Only what this process may read by itself: no root, no journal, no service outside.
 *
 * `starts.log` in the data folder, a line each: `<ms> start <release>` and `<ms> stop` from server/main.ts, `<ms> fail <why>`
 * from systemd once a failed process is gone (ExecStopPost, $SERVICE_RESULT). A start with neither before
 * it: the machine went down. `failed.log` beside the copies, `<ms> <why>`, is from the backup script, which names a
 * copy only after it passed integrity_check: a copy with its name is a whole one.
 * What could not be read is `null`, and the page says so; it is never taken for good.
 */
export type Space = { free: number; total: number; bad: boolean }
export type ProdEvent = { at: number; kind: 'release' | 'restart' | 'fail' | 'copy'; what?: string; back?: number /* ms until it was up again */; bad?: boolean }
export type Copy = { at?: number; state: 'ok' | 'old' | 'none' | 'failed' | 'damaged' }
export type ProdState = { since: number; disk: Space | null; memory: Space | null; copy: Copy | null; events: ProdEvent[] | null; bad: boolean }

const HOUR = 3600_000, DAY = 24 * HOUR
const OLD = 26 * HOUR      // the copy is made at 03:30 and a bit: a day and two hours is late
const LITTLE = 0.1, PLENTY = 10 * 2 ** 30   // less than this share free is bad, unless it is still many GB of a big disk
const SHOWN = 5, KEPT = 1000
const log = (dataDir: string) => join(dataDir, 'starts.log')
const attempt = <T>(f: () => T): T | null => { try { return f() } catch { return null } }
const space = (free: number, total: number): Space | null => total > 0 && free >= 0 ? { free, total, bad: free / total < LITTLE && free < PLENTY } : null
/** `<ms> <word> <rest>` lines; a torn one is skipped. */
const lines = (file: string) => readFileSync(file, 'utf8').split('\n').map(l => /^(\d{13}) (\S+) ?(.*)$/.exec(l)).filter(m => !!m).map(m => ({ at: Number(m[1]), word: m[2], rest: m[3] }))

/** The release is the name of its folder on prod (/opt/sdlc-outside/releases/<sha>). */
function release() {
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
  return basename(dirname(root)) === 'releases' ? basename(root) : ''
}

/** Notes that the server started or was asked to stop. Never in its way: a full disk must not keep it down. */
export function noteServer(dataDir: string, what: 'start' | 'stop') {
  attempt(() => {
    if (what === 'start') {
      const old = attempt(() => readFileSync(log(dataDir), 'utf8').split('\n')) ?? []
      if (old.length > KEPT) { writeFileSync(`${log(dataDir)}.new`, old.slice(-KEPT).join('\n')); renameSync(`${log(dataDir)}.new`, log(dataDir)) }
    }
    appendFileSync(log(dataDir), `${Date.now()} ${what === 'start' ? `start ${release()}`.trim() : 'stop'}\n`)
  })
}

/** Starts as a person reads them: failures in a row until the next start are one. */
function serverEvents(dataDir: string): ProdEvent[] {
  const out: ProdEvent[] = []
  let last: string | undefined, down: { at: number; why?: string } | undefined
  for (const l of lines(log(dataDir))) {
    if (l.word === 'stop') down ??= { at: l.at }
    else if (l.word === 'fail') { if (!down) down = { at: l.at, why: l.rest }; else down.why ??= l.rest }
    else if (l.word === 'start') {
      if (down?.why !== undefined) out.push({ at: down.at, kind: 'fail', what: down.why, back: l.at - down.at, bad: true })
      else if (!down && last !== undefined) out.push({ at: l.at, kind: 'fail', what: 'power', bad: true })
      if (l.rest !== last && l.rest) out.push({ at: l.at, kind: 'release', what: l.rest.slice(0, 7) })
      else if (down && down.why === undefined) out.push({ at: l.at, kind: 'restart' })
      last = l.rest; down = undefined
    }
  }
  return out
}

/** The newest copy by its folder's name, 20261218-033412 in UTC, and the failures noted beside. */
function readCopies(dir: string, now: number): { copy: Copy; failed: ProdEvent[] } {
  const names = readdirSync(dir)
  const failed = names.includes('failed.log') ? lines(join(dir, 'failed.log')).map((l): ProdEvent => ({ at: l.at, kind: 'copy', what: l.word, bad: true })) : []
  const name = names.filter(n => /^\d{8}-\d{6}$/.test(n)).sort().at(-1), miss = failed.at(-1)
  const at = name && Date.parse(name.replace(/^(....)(..)(..)-(..)(..)(..)$/, '$1-$2-$3T$4:$5:$6Z'))
  if (name && !statSync(join(dir, name, 'sdlc.db')).size) return { copy: { at: at || undefined, state: 'damaged' }, failed }
  const missed = !!miss && miss.at > (at || 0)
  if (missed && miss.what === 'damaged') return { copy: { at: at || undefined, state: 'damaged' }, failed }
  return { copy: at ? { at, state: now - at > OLD ? 'old' : missed ? 'failed' : 'ok' } : { state: 'none' }, failed }
}

export function prodState(dataDir: string, backups: string | undefined, now = Date.now()): ProdState {
  const disk = attempt(() => { const s = statfsSync(dataDir); return space(s.bavail * s.bsize, s.blocks * s.bsize) })
  const memory = attempt(() => space(freemem(), totalmem()))   // on Linux «free» is MemAvailable
  const copies = backups ? attempt(() => readCopies(backups, now)) : null
  const server = attempt(() => serverEvents(dataDir))
  // releases are many a day: a failure of the last day stays in the list, and lights the mark, whatever came after it
  const fresh = (e: ProdEvent) => !!e.bad && now - e.at < DAY
  const events = server && [...server, ...copies?.failed ?? []].sort((a, b) => b.at - a.at).filter((e, i) => i < SHOWN || fresh(e)).slice(0, 20)
  return { since: Math.round(now - process.uptime() * 1000), disk, memory, copy: copies?.copy ?? null, events,
    bad: !!disk?.bad || !!memory?.bad || (!!copies && copies.copy.state !== 'ok') || !!events?.some(fresh) }
}
