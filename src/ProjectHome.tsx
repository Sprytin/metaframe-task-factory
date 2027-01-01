import { byName, tr } from './i18n'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, renameFlow, type Flow, type Project } from './db'
import { Editable } from './Editable'
import { orderedSteps } from './tasks'
import { flowIcon } from './icons'
import { fmtMin, workStats } from './taskui'
import { Settings2 } from 'lucide-react'
import { Num, SectionHead, ToolbarItems, itemHint, itemName } from './ui'
import { PmButton } from './PmChat'
import { setPmSheet, usePmSheet } from './pmSheet'
import { ProjectMetrics } from './ProjectMetrics'

/**
 * A project's home: its cycles with where the work stands, what it cost, how well it goes (ProjectMetrics), and the project manager beside them
 * (a click on a project opens its dashboard, not one of its cycles).
 */
export function ProjectHome({ project, onOpenFlow, onSettings }: { project: Project; onOpenFlow: (f: Flow) => void; onSettings: () => void }) {
  const pm = usePmSheet() === project.id
  const flows = useLiveQuery(() => db.flows.where('projectId').equals(project.id).toArray()
    .then(l => l.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || byName(a.name, b.name))), [project.id]) ?? []
  const tasks = useLiveQuery(() => db.tasks.where('projectId').equals(project.id).toArray(), [project.id]) ?? []
  const work = tasks.filter(t => t.kind !== 'epic')
  const sum = work.map(workStats).reduce((a, s) => ({ usd: a.usd + s.usd, min: a.min + s.minutes }), { usd: 0, min: 0 })
  const open = work.filter(t => t.stepId !== 'done')
  const waiting = open.filter(t => t.state === 'waiting').length
  const usd = (n: number) => `$${n.toFixed(2)}`
  const facts: Array<[string, number, string | undefined, ((n: number) => string)?]> = [
    [tr('ui.project_home.open'), open.length, undefined],
    [tr('ui.project_home.waiting_for_a_decision'), waiting, waiting ? 'text-amber-300' : undefined],
    [tr('ui.project_home.agents_working'), open.filter(t => t.state === 'running').length, 'text-sky-300'],
    [tr('ui.project_home.spent_in_total'), sum.usd, 'text-emerald-300', usd],
    [tr('ui.board.agents_time'), sum.min, undefined, n => fmtMin(Math.round(n))],
  ]
  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto">
        {/* one centred column, not stretched edge to edge */}
        <div className="page-dash space-y-8">
          {/* counters: separate glass tiles, not one strip cut by seams */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {facts.map(([l, v, tone, f]) => (
              <div key={l} className="rounded-2xl bg-[var(--card)] px-4 pb-3.5 pt-3 max-sm:last:col-span-2">
                <div className="truncate text-xs text-zinc-400">{l}</div>
                <div className={`mt-1.5 text-xl font-semibold tabular-nums leading-none ${tone ?? 'text-zinc-50'}`}><Num value={v} format={f} /></div>
              </div>
            ))}
          </div>

          <ProjectMetrics tasks={tasks} />

          <section>
            <SectionHead title={tr('ui.project_home.cycles')} />
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {flows.map(f => {
                const steps = orderedSteps(f).filter(s => s.data.kind !== 'trigger')
                const mine = work.filter(t => t.flowId === f.id)
                const done = mine.filter(t => t.stepId === 'done').length
                const usd = mine.reduce((a, t) => a + workStats(t).usd, 0)
                const FI = flowIcon(f)
                return (
                  <button key={f.id} onClick={() => onOpenFlow(f)} className="rounded-2xl bg-[var(--card)] p-4 text-left hover:bg-[var(--card-hover)]">
                    <div className="flex items-center gap-3">
                      {/* the cycle's mark on a tile of its own colour; 16 card corner − 16 padding → the tile's 8 */}
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${f.color} 22%, transparent)` }}>
                        <FI className="h-[18px] w-[18px]" style={{ color: f.color }} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`flex ${itemName}`}><Editable value={f.name} to={`flow:${f.id}`} onSave={n => renameFlow(f.id, n)} className="truncate" /></span>
                        <span className={`block ${itemHint}`}>{tr('ui.project_home.stepslength_step_steps', { stepsLength: steps.length })}</span>
                      </span>
                      <span className="text-sm font-medium tabular-nums text-zinc-300">${usd.toFixed(2)}</span>
                    </div>
                    {/* the cycle's steps in order, each filled by the tasks standing on it */}
                    <div className="mt-4 flex gap-1">
                      {steps.map(s => {
                        const n = mine.filter(t => t.stepId === s.id).length
                        const tone = s.data.kind === 'end' ? 'bg-emerald-400' : s.data.kind === 'human' ? 'bg-amber-400' : 'bg-violet-400'
                        return <div key={s.id} title={`${s.data.title}: ${n}`} style={{ flex: mine.length ? Math.max(n, 0.35) : 1 }}
                          className={`h-1.5 rounded-full ${n ? tone : 'bg-white/[0.08]'}`} />
                      })}
                    </div>
                    <div className="mt-2.5 text-xs text-zinc-400">
                      {mine.length ? tr('ui.project_home.of_finished', { done, mineLength: mine.length }) : tr('ui.project_home.no_tasks')}
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        </div>
      </div>
      <ToolbarItems>
        {/* on a phone only the gear and «Менеджер»: the header has no room for more */}
        <button onClick={onSettings} title={tr('ui.app.project_settings')} className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm text-zinc-300 ring-[0.5px] ring-white/15 hover:bg-white/[0.07] max-sm:px-2"><Settings2 className="h-3.5 w-3.5" /><span className="max-sm:hidden">{tr('ui.project_home.settings')}</span></button>
        <PmButton of={project} on={pm} onClick={() => setPmSheet(pm ? null : project.id)} />
      </ToolbarItems>
    </div>
  )
}
