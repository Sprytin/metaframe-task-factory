/**
 * When a task put off starts. Shared by the interface and the server, no imports; `tz` is the person's zone
 * (IANA), without one it is the zone of the machine that runs this: the browser's or the server's.
 */
import { date, tr } from './i18n.ts'
export type StartAt = { at: number; by?: string; tz?: string; chain?: number }

const MIN = 60_000, DAY = 86_400_000
export const LATER_MAX = 366 * DAY
export const goodZone = (tz: unknown): tz is string => { if (typeof tz !== 'string' || !tz || tz.length > 64) return false; try { new Intl.DateTimeFormat('sv', { timeZone: tz }); return true } catch { return false } }
/** «2026-12-24 01:00», as the clock on the wall there shows it. */
export const wall = (at: number, tz?: string) => new Date(at).toLocaleString('sv', { timeZone: tz }).slice(0, 16)
/** That wall time as an instant; the second pass is for a day when the clocks change. */
function instant(day: string, time: string, tz?: string) {
  const asUtc = (s: string) => Date.parse(`${s.replace(' ', 'T')}:00Z`), want = asUtc(`${day} ${time}`)
  let at = want
  for (let i = 0; i < 2; i++) at += want - asUtc(wall(at, tz))
  return at
}
const dayAfter = (day: string, n = 1) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
/** The nearest such time ahead. */
export function next(time: string, now: number, tz?: string) {
  const today = wall(now, tz).slice(0, 10), at = instant(today, time, tz)
  return at > now ? at : instant(dayAfter(today), time, tz)
}
/** That time on the next day, however early it is now. */
export const tomorrow = (time: string, now: number, tz?: string) => instant(dayAfter(wall(now, tz).slice(0, 10)), time, tz)

/** «+90m», «+2h», «01:00» (the nearest), «2026-12-24 01:00» on the person's clock, or an instant with its own offset. */
export function whenOf(text: string, now: number, tz?: string): number | undefined {
  const s = text.trim(), plus = /^\+(\d{1,6})\s*(m|h)$/.exec(s), clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s)
  if (plus) return now + Number(plus[1]) * (plus[2] === 'h' ? 60 : 1) * MIN
  if (clock) return next(`${clock[1].padStart(2, '0')}:${clock[2]}`, now, tz)
  const full = /^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.exec(s)
  if (!full || Number.isNaN(Date.parse(full[1])) || dayAfter(full[1], 0) !== full[1]) return undefined
  return full[4] ? Date.parse(s.replace(' ', 'T')) : instant(full[1], `${full[2]}:${full[3]}`, tz)
}

/** «сегодня в 17:45», «завтра в 01:00», «25 дек. в 14:30». */
export function whenWords(at: number, now: number, tz?: string) {
  const [day, time] = wall(at, tz).split(' '), today = wall(now, tz).slice(0, 10)
  return day === today ? tr('shared.start_at.today_at', { time }) : day === dayAfter(today) ? tr('shared.start_at.tomorrow_at', { time }) : dateWords(at, tz)
}
/** The same for the history, which is read on another day; no year, a start is put off for one at most. */
export const dateWords = (at: number, tz?: string) => tr('shared.start_at.at', { toLocaleDateString: date(at, { timeZone: tz, day: 'numeric', month: 'short' }), at: wall(at, tz).slice(11) })
