/**
 * When a schedule fires, read by both the server (it fires) and the builder (it shows the next time). Local time of the
 * machine that asks: the server's zone fires, so the server is the one that should run in the team's zone.
 * No imports: the server loads this file as is.
 */
/** What a schedule card shows before anyone picks a time; the server fires the same when nothing is stored. */
export const DEFAULT_SPEC = { mode: 'daily', time: '03:00' } as const

export type Spec =
  | { mode: 'every'; n: number; unit: 'min' | 'hour' }
  | { mode: 'daily'; time: string }
  | { mode: 'weekly'; days: number[]; time: string }   // 1 = Mon … 7 = Sun
  | { mode: 'monthly'; day: number; time: string }
  | { mode: 'cron'; expr: string }

const hm = (t: string): [number, number] => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t ?? '').trim())
  return m ? [Math.min(23, +m[1]), Math.min(59, +m[2])] : [-1, -1]
}

/** One cron field: `*`, `a`, `a-b`, `a,b`, `* /n`, `a-b/n`; null when it does not parse. */
function field(src: string, lo: number, hi: number): Set<number> | null {
  const out = new Set<number>()
  for (const part of src.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part.trim())
    if (!m) return null
    const step = m[4] ? +m[4] : 1
    const a = m[1] === '*' ? lo : +m[2], b = m[1] === '*' ? hi : m[3] !== undefined ? +m[3] : m[4] ? hi : a
    if (step < 1 || a < lo || b > hi || a > b) return null
    for (let i = a; i <= b; i += step) out.add(i)
  }
  return out
}

/** A five-field cron line (minute hour day-of-month month day-of-week, 0 or 7 = Sunday); null when it does not parse. */
export function parseCron(expr: string) {
  const f = String(expr ?? '').trim().split(/\s+/)
  if (f.length !== 5) return null
  const [min, hour, dom, mon, dow] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 7)]
  if (!min || !hour || !dom || !mon || !dow) return null
  if (dow.has(7)) dow.add(0)
  return { min, hour, dom, mon, dow, anyDom: f[2] === '*', anyDow: f[4] === '*' }
}

export const validSpec = (s?: Spec): boolean => {
  if (!s || typeof s !== 'object') return false
  switch (s.mode) {
    case 'every': return Number.isFinite(s.n) && s.n >= 1
    case 'daily': return hm(s.time)[0] >= 0
    case 'weekly': return Array.isArray(s.days) && s.days.length > 0 && hm(s.time)[0] >= 0
    case 'monthly': return s.day >= 1 && s.day <= 31 && hm(s.time)[0] >= 0
    case 'cron': return !!parseCron(s.expr)
    default: return false
  }
}

/** Does the schedule fire in the minute `d` stands in (local time)? */
export function firesAt(s: Spec, d: Date): boolean {
  const H = d.getHours(), M = d.getMinutes()
  switch (s.mode) {
    case 'every': {
      const mins = Math.floor(d.getTime() / 60_000)
      return s.unit === 'hour' ? M === 0 && Math.floor(mins / 60) % Math.max(1, s.n) === 0 : mins % Math.max(1, s.n) === 0
    }
    case 'daily': { const [h, m] = hm(s.time); return H === h && M === m }
    case 'weekly': { const [h, m] = hm(s.time); const wd = d.getDay() || 7; return H === h && M === m && s.days.includes(wd) }
    case 'monthly': {
      const [h, m] = hm(s.time)
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
      return H === h && M === m && d.getDate() === Math.min(s.day, last)   // the 31st fires on the last day of a short month
    }
    case 'cron': {
      const c = parseCron(s.expr)
      if (!c || !c.min.has(M) || !c.hour.has(H) || !c.mon.has(d.getMonth() + 1)) return false
      const dom = c.dom.has(d.getDate()), dow = c.dow.has(d.getDay())
      return c.anyDom && c.anyDow ? true : c.anyDom ? dow : c.anyDow ? dom : dom || dow
    }
    default: return false
  }
}

/** The first minute after `from` the schedule fires in, looking at most `days` ahead. */
export function nextFire(s: Spec | undefined, from: number, days = 400): number | undefined {
  if (!s || !validSpec(s)) return undefined
  let t = Math.floor(from / 60_000) * 60_000 + 60_000
  for (let i = 0; i < days * 1440; i++, t += 60_000) if (firesAt(s, new Date(t))) return t
  return undefined
}
