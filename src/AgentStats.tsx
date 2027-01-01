import { said, tr } from './i18n'
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Agent } from './db'
import { CACHE_HINT, runTotals, STATUS } from './AgentTrace'
import { countReturns, metrics, periods } from './metrics'
import { reviewStats } from './reviews'
import { isFailure, outcome } from './sessions'
import { Segmented, itemCard } from './ui'
import { fmtMin, fmtPrice, fmtTokens, fmtWeek, projectKey } from './taskui'

/**
 * An agent's Statistics tab.
 * Every number is counted from the agent's real runs (db.runs, written by the server's runner: status, cost, turns, tokens,
 * tools, timing) and their tasks; nothing is generated. A run is one session on a task: «ok» moved it forward, «returned»
 * sent it back, «failed» ended with an error (`isFailure`).
 */
type Period = '7' | '30' | '90'
const DAY = 86_400_000
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0 }

function useStats(agent: Agent, period: Period) {
  const runs = useLiveQuery(() => db.runs.where('orgId').equals(agent.orgId).toArray(), [agent.orgId])
  const tasks = useLiveQuery(() => db.tasks.toArray(), []) ?? []
  const flows = useLiveQuery(() => db.flows.toArray(), []) ?? []
  const projects = useLiveQuery(() => db.projects.toArray(), []) ?? []
  return useMemo(() => {
    const days = +period
    const now = Date.now(), from = now - days * DAY
    const mine = (runs ?? []).filter(r => r.agent === agent.name && r.startedAt >= from)
    const finished = mine.filter(r => r.status !== 'running')
    const { checked, byRun, returned } = reviewStats(runs ?? [], tasks, agent.name, from, flows)
    const own = new Set((runs ?? []).filter(r => r.agent === agent.name && !r.call).map(r => r.taskId)), back = countReturns(runs ?? [])
    const [done, before] = periods(now, days).map(([a, b]) => metrics(tasks, back, a, b, { agent: agent.name, tasks: own }))
    const daily = Array.from({ length: days }, () => ({ done: 0, back: 0 }))
    for (const { at, back } of checked.values()) {
      const day = Math.max(0, Math.min(days - 1, Math.floor((now - at) / DAY)))
      daily[days - 1 - day][back ? 'back' : 'done']++
    }
    const closed = finished.filter(r => r.status === 'ok').length, failed = finished.filter(isFailure).length
    const prevRuns = (runs ?? []).filter(r => r.agent === agent.name && r.startedAt < from && r.startedAt >= from - days * DAY && r.status === 'ok').length
    const trend = prevRuns ? Math.round(((closed - prevRuns) / prevRuns) * 100) : 0
    const totals = mine.map(runTotals)
    const usd = totals.reduce((a, t) => a + t.usd, 0)
    const week = mine.reduce((a, r) => a + (r.weekPct ?? 0), 0)
    const turns = mine.flatMap(r => r.turns)
    const tokens = totals.reduce((a, t) => a + t.tokens, 0)
    const inTok = turns.reduce((a, t) => a + t.inTok, 0), cachedTok = turns.reduce((a, t) => a + t.cached, 0), outTok = turns.reduce((a, t) => a + t.outTok, 0)
    const mins = finished.filter(r => r.endedAt).map(r => (r.endedAt! - r.startedAt) / 60_000)
    const toolMap = new Map<string, { n: number; err: number }>()
    for (const t of turns) {
      for (const b of t.output) if (b.kind === 'call') toolMap.set(b.tool, { n: (toolMap.get(b.tool)?.n ?? 0) + 1, err: toolMap.get(b.tool)?.err ?? 0 })
      for (const b of t.input) if (b.kind === 'result' && !b.ok) { const e = toolMap.get(b.tool); if (e) e.err++ }
    }
    const tools = [...toolMap].map(([t, v]) => ({ t, n: v.n, err: v.n ? +((v.err / v.n) * 100).toFixed(1) : 0 })).sort((a, b) => b.n - a.n)
    const stepMap = new Map<string, number>()
    for (const r of mine) stepMap.set(r.step, (stepMap.get(r.step) ?? 0) + 1)
    const recent = [...mine].sort((a, b) => b.startedAt - a.startedAt).slice(0, 6).map(r => {
      const t = tasks.find(x => x.id === r.taskId); const p = projects.find(x => x.id === t?.projectId)
      const total = runTotals(r)
      const decision = byRun.get(r.id)
      const status = decision ? decision.back ? 'back' : 'accepted' : outcome(r)
      return { key: t ? `${p ? projectKey(p) : 'T'}-${t.key}` : '—', title: t?.title ?? tr('events.news.the_task_was_deleted'), status, reason: said(decision?.reason),
        min: r.endedAt ? Math.round((r.endedAt - r.startedAt) / 60_000) : null, price: fmtPrice(total.usd, total.priceUnknown), ago: ago(r.startedAt, now) }
    })
    return {
      daily, runs: mine.length, closed, returned, failed, usd, priceUnknown: totals.some(t => t.priceUnknown), week, tokens, trend,
      cache: inTok ? cachedTok / inTok : 0, hasIn: inTok > 0, outShare: inTok + outTok ? outTok / (inTok + outTok) : 0,
      checked: checked.size, done, before,
      first: checked.size ? Math.round((checked.size - returned) / checked.size * 100) : null,
      median: Math.round(pct(mins, 0.5)), longest: mins.length > 1 ? Math.round(Math.max(...mins)) : null,
      perTask: closed ? usd / closed : 0, tokPerTask: closed ? tokens / closed : 0,
      turnsAvg: mine.length ? turns.length / mine.length : 0,
      tools, steps: [...stepMap].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n), recent,
    }
  }, [runs, tasks, projects, flows, agent.name, period])
}

const ago = (t: number, now: number) => { const d = Math.floor((now - t) / DAY); return d <= 0 ? tr('ui.agent_stats.today') : d === 1 ? tr('ui.agent_stats.yesterday') : tr('ui.agent_stats.ago', { d }) }


function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="bg-[var(--card)] px-4 py-3.5">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums leading-7 ${tone ?? 'text-zinc-50'}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs tabular-nums text-zinc-500">{sub}</div>}
    </div>
  )
}

function Card({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`${itemCard} p-4 ${className}`}>
      <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Chart({ daily }: { daily: Array<{ done: number; back: number }> }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...daily.map(d => d.done + d.back))
  const H = 120
  const h = hover !== null ? daily[hover] : null
  return (
    <div>
      <div className="mb-2 flex h-5 items-center gap-4 text-xs text-zinc-500">
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-violet-500" />{tr('ui.agent_stats.accepted')}</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-amber-400" />{tr('ui.agent_stats.returned')}</span>
        {h && <span className="ml-auto tabular-nums text-zinc-300">{daily.length - (hover ?? 0) - 1 === 0 ? tr('ui.admin_page.today') : tr('ui.agent_stats.ago_2', { dailyLength: daily.length - (hover ?? 0) - 1 })}: {h.done} / {h.back}</span>}
      </div>
      <div className="flex items-end gap-1" style={{ height: H }} onMouseLeave={() => setHover(null)}>
        {daily.map((d, i) => (
          <div key={i} onMouseEnter={() => setHover(i)} className="flex h-full flex-1 flex-col justify-end">
            <div className={`flex flex-col overflow-hidden rounded-sm ${hover === i ? 'opacity-100' : 'opacity-85'}`} style={{ height: Math.max(2, ((d.done + d.back) / max) * H) }}>
              <div className="bg-amber-400" style={{ height: `${d.done + d.back ? (d.back / (d.done + d.back)) * 100 : 0}%` }} />
              <div className={`flex-1 ${d.done + d.back ? 'bg-violet-500' : 'bg-white/10'}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Bars({ rows, tone = 'bg-violet-500/70' }: { rows: Array<{ label: string; n: number; note?: string }>; tone?: string }) {
  const max = Math.max(1, ...rows.map(r => r.n))
  return (
    <div className="space-y-2">
      {rows.map(r => (
        <div key={r.label} className="grid grid-cols-[minmax(0,1.7fr)_minmax(40px,1fr)_auto] items-center gap-3 text-sm">
          <span className="truncate text-zinc-300">{r.label}</span>
          <span className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]"><span className={`block h-full rounded-full ${tone}`} style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span className="whitespace-nowrap text-right text-xs tabular-nums text-zinc-400">{r.n}{r.note && <span className="text-zinc-600"> · {r.note}</span>}</span>
        </div>
      ))}
    </div>
  )
}


const RESULT: Record<string, readonly [string, string]> = { ...STATUS, ok: [tr('ui.agent_stats.done'), 'text-zinc-300'], accepted: [tr('ui.agent_stats.accepted'), 'text-emerald-300'], back: [tr('ui.agent_stats.returned'), 'text-amber-300'], returned: [tr('ui.agent_stats.returned_by'), 'text-zinc-300'] }

export function AgentStats({ agent }: { agent: Agent }) {
  const [period, setPeriod] = useState<Period>('30')
  const s = useStats(agent, period)
  const picker = <div className="ml-auto w-[240px]"><Segmented size="sm" value={period} onChange={setPeriod} options={[['7', tr('ui.agent_stats.7_days')], ['30', tr('ui.agent_stats.30_days')], ['90', tr('ui.agent_stats.90_days')]]} /></div>
  const was = (n: number | null) => n === null ? undefined : tr('ui.metrics.was', { was: `${n}%` })
  if (!s.runs && !s.checked) return (
    <div className="space-y-4">
      <div className="flex">{picker}</div>
      <div className={`${itemCard} p-6 text-center text-sm text-zinc-500`}>{tr('ui.agent_stats.the_agent_did_not_run')}</div>
    </div>
  )
  return (
    <div className="space-y-4">
      <div className="flex items-center">
        <span className={`text-xs tabular-nums ${s.trend >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}>{s.trend >= 0 ? '▲' : '▼'} {Math.abs(s.trend)}{tr('ui.agent_stats.vs_previous_period')}</span>
        {picker}
      </div>

      <div className="grid grid-cols-2 gap-px sm:grid-cols-4 overflow-hidden rounded-xl bg-white/[0.08] ring-[0.5px] ring-white/[0.08]">
        <Kpi label={tr('ui.agent_stats.passed_on')} value={String(s.closed)} sub={tr('ui.agent_stats.a_day', { closed: (s.closed / +period).toFixed(1) })} />
        <Kpi label={tr('ui.agent_stats.accepted_first_time')} value={s.first === null ? '—' : `${s.first}%`} sub={s.checked ? tr('ui.agent_stats.of_returned', { checked: s.checked - s.returned, checked2: s.checked, returned: s.returned }) : tr('ui.agent_stats.no_checked_tasks')} tone={s.first === null ? undefined : s.first >= 80 ? 'text-emerald-300' : s.first >= 65 ? 'text-zinc-50' : 'text-amber-300'} />
        <Kpi label={tr('ui.agent_stats.time_per_run')} value={fmtMin(s.median)} sub={s.longest === null ? tr('ui.agent_stats.from_one_run') : tr('ui.agent_stats.longest', { longest: fmtMin(s.longest) })} />
        <Kpi label={tr('ui.agent_stats.spent')} value={fmtPrice(s.usd, s.priceUnknown)} sub={[fmtWeek(s.week), !s.priceUnknown && s.closed > 0 && tr('ui.agent_stats.per_task', { perTask: fmtPrice(s.perTask) })].filter(Boolean).join(' · ')} tone="text-emerald-300" />
        <Kpi label={tr('ui.agent_stats.runs')} value={String(s.runs)} sub={tr('ui.agent_stats.failures', { failed: s.failed })} tone={s.failed ? 'text-amber-300' : undefined} />
        <Kpi label={tr('ui.agent_stats.turns_per_run')} value={s.turnsAvg.toFixed(1)} sub={tr('ui.agent_stats.on_average')} />
        <Kpi label={tr('ui.metrics.asked')} value={s.done.askedShare === null ? '—' : `${s.done.askedShare}%`} sub={s.done.askedShare === null ? tr('ui.metrics.no_data') : was(s.before.askedShare)} />
        <Kpi label={tr('ui.metrics.broken')} value={s.done.brokenShare === null ? '—' : `${s.done.brokenShare}%`} sub={s.done.brokenShare === null ? tr('ui.metrics.no_data') : was(s.before.brokenShare)} tone={s.done.brokenShare ? 'text-amber-300' : undefined} />
      </div>

      <Card title={tr('ui.agent_stats.checked_tasks_by_day')}><Chart daily={s.daily} /></Card>

      <div className="grid grid-cols-2 gap-4">
        <Card className="col-span-2" title={tr('ui.agent_stats.tokens')}>
          <div className="flex items-baseline gap-2"><span className="text-xl font-semibold tabular-nums text-zinc-50">{fmtTokens(s.tokens)}</span><span className="text-xs text-zinc-500">{fmtTokens(Math.round(s.tokPerTask))}{' '}{tr('ui.agent_stats.per_task_2')}</span></div>
          <div className="mt-3 flex h-2 overflow-hidden rounded-full">
            <span className="bg-sky-400" style={{ width: `${s.cache * 100 * (1 - s.outShare)}%` }} />
            <span className="bg-violet-500" style={{ width: `${(1 - s.cache) * 100 * (1 - s.outShare)}%` }} />
            <span className="flex-1 bg-zinc-500" />
          </div>
          <div className="mt-2 flex gap-4 text-xs text-zinc-500">
            <span className="flex items-center gap-1.5" title={CACHE_HINT}><i className="h-2 w-2 rounded-sm bg-sky-400" />{tr('ui.agent_stats.cache', { hasIn: s.hasIn ? `${Math.round(s.cache * 100)}%` : '—' })}</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-violet-500" />{tr('ui.agent_stats.new')}</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-zinc-500" />{tr('ui.agent_stats.reply')}</span>
          </div>
        </Card>
        <Card title={tr('ui.agent_stats.where_it_worked')}><Bars rows={s.steps} /></Card>
        <Card title={tr('ui.agent_context.tools')}>
          {s.tools.length ? <Bars rows={s.tools.slice(0, 5).map(t => ({ label: t.t, n: t.n, note: t.err ? tr('ui.agent_stats.failures_2', { err: t.err }) : undefined }))} tone="bg-sky-400/70" /> : <div className="text-sm text-zinc-500">{tr('ui.agent_stats.no_tools_were_called')}</div>}
        </Card>
      </div>

      <Card title={tr('ui.agent_stats.recent_runs')}>
        <div className="-mx-1 divide-y-[0.5px] divide-white/[0.07]">
          {s.recent.map((r, i) => (
            <div key={i} className="grid grid-cols-[56px_minmax(0,1fr)_64px_52px_104px_76px] items-center gap-3 px-1 py-2 text-sm">
              <span className="text-xs tabular-nums text-zinc-500">{r.key}</span>
              <div className="min-w-0"><div className="truncate text-zinc-100">{r.title}</div>{r.reason && <div className="line-clamp-2 text-xs text-zinc-400" title={r.reason}>{r.reason}</div>}</div>
              <span className={`text-xs ${RESULT[r.status]?.[1] ?? 'text-zinc-400'}`}>{RESULT[r.status]?.[0] ?? r.status}</span>
              <span className="text-right text-xs tabular-nums text-zinc-400">{r.min === null ? '…' : fmtMin(r.min)}</span>
              <span className="text-right text-xs tabular-nums text-emerald-300">{r.price}</span>
              <span className="text-right text-xs text-zinc-500">{r.ago}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
