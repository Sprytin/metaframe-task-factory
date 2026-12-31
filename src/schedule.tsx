import { tr } from './i18n'
import { Clock } from 'lucide-react'
import { Select } from './Select'
import { input } from './ui'
import { DEFAULT_SPEC } from './cron'

/** One schedule spec, read by both the card and the side panel. */
export type ScheduleSpec =
  | { mode: 'every'; n: number; unit: 'min' | 'hour' }
  | { mode: 'daily'; time: string }
  | { mode: 'weekly'; days: number[]; time: string }   // 1 = Mon … 7 = Sun
  | { mode: 'monthly'; day: number; time: string }
  | { mode: 'cron'; expr: string }

const DAYS = [tr('ui.schedule.mon'), tr('ui.schedule.tue'), tr('ui.schedule.wed'), tr('ui.schedule.thu'), tr('ui.schedule.fri'), tr('ui.schedule.sat'), tr('ui.schedule.sun')]

export const PRESETS: Array<[string, ScheduleSpec]> = [
  ['every-15m', { mode: 'every', n: 15, unit: 'min' }],
  ['hourly', { mode: 'every', n: 1, unit: 'hour' }],
  ['nightly', { mode: 'daily', time: '03:00' }],
  ['weekdays', { mode: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' }],
  ['weekly', { mode: 'weekly', days: [7], time: '04:00' }],
  ['monthly', { mode: 'monthly', day: 1, time: '09:00' }],
]

/** Older drafts kept a preset name; read it as a spec. */
export function toSpec(v: unknown): ScheduleSpec | undefined {
  if (!v) return undefined
  if (typeof v === 'string') return PRESETS.find(p => p[0] === v)?.[1]
  return v as ScheduleSpec
}

export function scheduleLabel(s?: ScheduleSpec): string {
  if (!s) return ''
  switch (s.mode) {
    case 'every': return s.unit === 'hour' ? (s.n === 1 ? tr('ui.schedule.every_hour') : tr('ui.schedule.every_h', { n: s.n })) : tr('ui.schedule.every_min', { n: s.n })
    case 'daily': return tr('ui.schedule.every_day_at', { time: s.time })
    case 'weekly': {
      const d = [...s.days].sort()
      const days = d.join() === '1,2,3,4,5' ? tr('ui.schedule.on_weekdays') : d.join() === '6,7' ? tr('ui.schedule.on_weekends') : d.map(x => DAYS[x - 1]).join(', ')
      return tr('ui.schedule.weekly_at', { days: days[0].toUpperCase() + days.slice(1), time: s.time })
    }
    case 'monthly': return tr('ui.schedule.on_day_of_the_month', { day: s.day, time: s.time })
    case 'cron': return s.expr ? `cron: ${s.expr}` : 'cron'
  }
}

const same = (a?: ScheduleSpec, b?: ScheduleSpec) => JSON.stringify(a) === JSON.stringify(b)

/** Compact picker for the card: presets, plus the current custom value when it is not a preset. */
export function SchedulePicker({ value, onChange, className, variant }: { value?: ScheduleSpec; onChange: (s: ScheduleSpec) => void; className?: string; variant?: 'popup' | 'token' }) {
  const custom = value && !PRESETS.some(p => same(p[1], value))
  const options = [
    ...PRESETS.map(([k, s]) => ({ value: k, label: scheduleLabel(s) })),
    ...(custom ? [{ value: 'custom', label: scheduleLabel(value) }] : []),
  ].map(o => ({ ...o, icon: <Clock className="h-3.5 w-3.5 shrink-0 text-sky-400" /> }))
  const cur = custom ? 'custom' : PRESETS.find(p => same(p[1], value))?.[0] ?? ''
  return (
    <Select size="sm" variant={variant} value={cur} placeholder={tr('ui.schedule.when')} className={className} options={options}
      emptyIcon={<Clock className="h-3.5 w-3.5 shrink-0 text-zinc-500" />}
      onChange={k => { const p = PRESETS.find(x => x[0] === k); if (p) onChange(structuredClone(p[1])) }} />
  )
}

/** Full editor for the side panel: every mode with its own fields. */
export function ScheduleEditor({ value, onChange }: { value?: ScheduleSpec; onChange: (s: ScheduleSpec) => void }) {
  const s: ScheduleSpec = value ?? DEFAULT_SPEC
  const time = 'time' in s ? s.time : '09:00'
  const modes: Array<[ScheduleSpec['mode'], string]> = [['every', tr('ui.schedule.interval')], ['daily', tr('ui.schedule.every_day')], ['weekly', tr('ui.schedule.by_days_of_the_week')], ['monthly', tr('ui.schedule.once_a_month')], ['cron', 'Cron']]
  const switchMode = (m: string) => {
    if (m === s.mode) return
    onChange(m === 'every' ? { mode: 'every', n: 1, unit: 'hour' } : m === 'daily' ? { mode: 'daily', time }
      : m === 'weekly' ? { mode: 'weekly', days: [1], time } : m === 'monthly' ? { mode: 'monthly', day: 1, time } : { mode: 'cron', expr: '0 3 * * *' })
  }
  return (
    <div className="space-y-3">
      <Select value={s.mode} onChange={switchMode} options={modes.map(([value, label]) => ({ value, label }))} />

      {s.mode === 'every' && (
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          {tr('ui.schedule.every')}
          <input type="number" min={1} className={`${input} w-20`} value={s.n} onChange={e => onChange({ ...s, n: Math.max(1, +e.target.value) })} />
          <div className="w-28"><Select value={s.unit} onChange={u => u && onChange({ ...s, unit: u as 'min' | 'hour' })}
            options={[{ value: 'min', label: tr('ui.schedule.minutes') }, { value: 'hour', label: tr('ui.schedule.hours') }]} /></div>
        </div>
      )}

      {s.mode === 'weekly' && (
        <div className="flex gap-1">
          {DAYS.map((d, i) => {
            const on = s.days.includes(i + 1)
            return (
              <button key={d} type="button" onClick={() => onChange({ ...s, days: on ? s.days.filter(x => x !== i + 1) : [...s.days, i + 1] })}
                className={`h-8 flex-1 rounded-md border text-xs ${on ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-zinc-800 text-zinc-500 hover:text-zinc-300'}`}>
                {d}
              </button>
            )
          })}
        </div>
      )}

      {s.mode === 'monthly' && (
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          {tr('ui.schedule.day')}
          <input type="number" min={1} max={31} className={`${input} w-20`} value={s.day} onChange={e => onChange({ ...s, day: Math.min(31, Math.max(1, +e.target.value)) })} />
        </div>
      )}

      {(s.mode === 'daily' || s.mode === 'weekly' || s.mode === 'monthly') && (
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          {tr('ui.schedule.at')}
          <input type="time" className={`${input} w-32 [color-scheme:dark]`} value={s.time} onChange={e => onChange({ ...s, time: e.target.value })} />
        </div>
      )}

      {s.mode === 'cron' && (
        <input className={`${input} font-mono`} placeholder="0 3 * * *" value={s.expr} onChange={e => onChange({ ...s, expr: e.target.value })} />
      )}

      <div className="text-xs text-zinc-500">{scheduleLabel(s)}</div>
    </div>
  )
}
