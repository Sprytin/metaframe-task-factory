import { date, quoted, said, tr } from './i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Controls, MarkerType, ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { X } from 'lucide-react'
import type { Flow, SkillEdge, StageNode } from './db'
import type { Person } from './people'
import { CountsContext, edgeTypes, nodeTypes } from './canvas'
import { Editable } from './Editable'
import { RightSheet, btnPrimary, iconBtn } from './ui'
import { api, settled } from './sync'
import { Face, nameOf } from './who'

type Version = { id: number; at: number; by: string | null; via: string | null; name: string | null; back: number | null }
type Seen = Version & { nodes: StageNode[]; edges: SkillEdge[] }

const marker = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#8e8e93' }
const when = (t: number) => date(t, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const NO_COUNTS = {}

/** A version as a picture of the canvas: it moves and zooms, and nothing on it can be pressed or reached by the keyboard. */
function Picture({ v }: { v: Seen }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { for (const e of box.current!.querySelectorAll<HTMLElement>('.react-flow__nodes, .react-flow__edges, .react-flow__edgelabel-renderer')) e.inert = true }, [])
  return (
    <div ref={box} data-version={v.id} className="h-full [&_[data-add-step]]:hidden">
      <CountsContext.Provider value={NO_COUNTS}><ReactFlowProvider>
        <ReactFlow defaultNodes={v.nodes} defaultEdges={v.edges.map(e => ({ ...e, type: 'skill', markerEnd: marker }))} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false} deleteKeyCode={null} minZoom={0.1}
          fitView fitViewOptions={{ padding: '56px', maxZoom: 1 }} proOptions={{ hideAttribution: true }}>
          <Controls position="bottom-left" showInteractive={false} />
        </ReactFlow>
      </ReactFlowProvider></CountsContext.Provider>
    </div>
  )
}

/** «История» of a scheme in the place of its canvas: the versions, the chosen one to look at, «Вернуть». The canvas itself is away meanwhile, so a look saves nothing. */
export function SchemeHistory({ flow, people, onClose }: { flow: Flow; people: Person[]; onClose: () => void }) {
  const [list, setList] = useState<Version[]>([]), [picked, setPicked] = useState<number>(), [seen, setSeen] = useState<Seen>()
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const at = `/api/flows/${encodeURIComponent(flow.id)}/versions`
  const fail = (e: unknown) => setError((e as Error).message)

  const load = useCallback(async () => {
    await settled()   // an edit made a moment ago is a version too
    setList(await api<Version[]>(at)); setError('')
  }, [at])
  useEffect(() => { load().catch(fail) }, [load, flow.nodes, flow.edges])

  const v = list.find(x => x.id === picked) ?? list[0]
  useEffect(() => {
    if (!v) return
    let on = true
    api<Seen>(`${at}/${v.id}`).then(s => { if (on) { setSeen(s); setError('') } }).catch(e => { if (on) fail(e) })
    return () => { on = false }
  }, [at, v?.id, v?.at]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const restore = async (id: number) => {
    setBusy(true)
    try { await settled(); await api(`${at}/${id}/restore`, {}); await load(); setPicked(undefined) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const rename = (id: number, name: string) => api(`${at}/${id}`, { name }, 'PATCH').then(load).catch(e => { fail(e); return false })
  const backTo = (t: number) => tr('ui.scheme_history.return_to', { find: (x => x?.name ? quoted(x.name) : when(t))(list.find(x => x.at === t)) })

  return <>
    <div className="absolute inset-0 sm:right-[400px] max-sm:bottom-[45dvh]">{seen && <Picture key={`${seen.id} ${seen.at}`} v={seen} />}</div>
    <RightSheet width={400} className="max-sm:top-auto max-sm:h-[45dvh]">
      <div className="flex h-12 shrink-0 items-center gap-2 pl-5 pr-3">
        <span className="flex-1 text-xs text-zinc-400">{tr('ui.builder.history')}</span>
        <button onClick={onClose} title={tr('ui.app.close')} className={iconBtn}><X className="h-4 w-4" /></button>
      </div>
      {error && <p role="alert" className="px-5 pb-2 text-xs text-rose-400">{error}</p>}
      <ol aria-label={tr('ui.scheme_history.versions')} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-3">
        {list.map((x, i) => {
          const on = x.id === v.id, who = x.by ? nameOf(people, x.by) : said(x.via ?? undefined) ?? tr('ui.scheme_history.original')
          return (
            <li key={x.id} className={`rounded-xl ${on ? 'bg-white/[0.09]' : 'hover:bg-white/[0.045]'}`}>
              <button type="button" aria-current={on || undefined} onClick={() => setPicked(i ? x.id : undefined)} className="flex w-full items-start gap-2.5 px-2.5 py-2 text-left">
                <Face who={x.by ?? undefined} people={people} />
                <span className="min-w-0 flex-1 text-sm leading-5">
                  <span className="block truncate text-zinc-100">{who}</span>
                  {x.by && x.via && <span className="block truncate text-xs text-zinc-400">{said(x.via)}</span>}
                  {x.back !== null && <span className="block truncate text-xs text-zinc-400">{backTo(x.back)}</span>}
                  {x.name && !on && <span className="block truncate text-xs font-medium text-zinc-300">{x.name}</span>}
                </span>
                <span className="shrink-0 text-right text-xs leading-5 tabular-nums text-zinc-500">{when(x.at)}{i === 0 && <span className="block text-violet-400">{tr('ui.runtimes.now')}</span>}</span>
              </button>
              {on && <div className="flex min-h-9 items-center gap-3 pb-2 pl-10 pr-2.5">
                <Editable once value={x.name ?? ''} onSave={n => rename(x.id, n)} label={tr('ui.scheme_history.version_name')} className="-mx-1 min-w-0 flex-1 truncate px-1 text-sm font-medium text-zinc-100 empty:before:font-normal empty:before:text-zinc-500 empty:before:content-[attr(aria-label)]" />
                {i > 0 && <button type="button" disabled={busy} onClick={() => void restore(x.id)} className={btnPrimary}>{tr('ui.scheme_history.restore')}</button>}
              </div>}
            </li>
          )
        })}
      </ol>
    </RightSheet>
  </>
}
