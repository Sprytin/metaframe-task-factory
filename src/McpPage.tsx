import { said, tr } from './i18n'
import { useState } from 'react'
import { useLive as useLiveQuery } from './live'
import { ChevronLeft, Loader2, PenLine, Plug, Plus, Trash2, Wrench } from 'lucide-react'
import { settled } from './sync'
import { db, type Connector, type ConnectorMethod } from './db'
import { TOOL_ABOUT, TOOL_TOKENS } from './mcp'
import { agentGlyph } from './icons'
import { fmtTokens } from './taskui'
import { SdlcPage } from './SdlcMcp'
import { draftConnector } from './PmChat'
import { ConfirmDialog, RowMenu, btnPrimary, btnSecondary, sectionTitle } from './ui'

/**
 * Tools: what an agent can call, opened to show what is inside. The agent's own built-in tools first, then the MCP servers. Servers are connected, not created, and the manager does it from words; its methods come from the server itself.
 * Which of them reach an agent's context is chosen on that agent's «Контекст» tab.
 */
const BUILTIN: Connector = { id: tr('ui.mcp_page.built_in'), name: tr('ui.mcp_page.built_in'), orgId: '', createdAt: 0, about: tr('ui.mcp_page.the_agents_own_tools_files'), transport: 'stdio', status: 'connected',
  methods: Object.keys(TOOL_TOKENS).map(n => ({ name: n, about: TOOL_ABOUT[n] ?? '', tokens: TOOL_TOKENS[n], args: '', writes: ['Edit', 'Write', 'Bash'].includes(n) })) }

const STATUS: Record<NonNullable<Connector['status']>, [string, string]> = {
  new: [tr('ui.mcp_page.not_connected'), 'bg-white/[0.08] text-zinc-400'], connecting: [tr('ui.mcp_page.connecting'), 'bg-amber-400/15 text-amber-300'],
  connected: [tr('ui.mcp_page.connected'), 'bg-emerald-400/15 text-emerald-300'], error: [tr('shared.assist.error'), 'bg-rose-400/15 text-rose-300'],
}
const target = (c: Connector) => c.transport === 'http' ? c.url ?? '' : [c.command, ...(c.args ?? [])].filter(Boolean).join(' ')

/** Asks the server to connect; the updated connector arrives back through sync. */
export async function connectOnServer(id: string): Promise<string | null> {
  try {
    // a connector just added exists on the server only once its write has gone through
    await settled()
    const go = () => fetch(`/api/connectors/${encodeURIComponent(id)}/connect`, { method: 'POST', headers: { 'x-sdlc': '1' }, credentials: 'same-origin' })
    let r = await go()
    if (r.status === 404) { await settled(); await new Promise(res => setTimeout(res, 400)); r = await go() }
    if (r.ok) return null
    return (await r.json().catch(() => null))?.error ?? tr('ui.mcp_page.error', { status: r.status })
  } catch (e) { return e instanceof Error ? e.message : tr('ui.admin_page.no_connection_to_the_server') }
}

export function McpPage({ orgId }: { orgId: string }) {
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  const connectors = useLiveQuery(() => db.connectors.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  // the builtin one is in no agent's list: the server gives it to every run
  const users = (c: Connector) => c.builtin ? agents : agents.filter(a => a.mcp.includes(c.name))
  const [busy, setBusy] = useState<string | null>(null)
  const [fail, setFail] = useState<string | null>(null)
  const [del, setDel] = useState<Connector | null>(null)
  const all = connectors
  const servers = [...all].sort((a, b) => users(b).length - users(a).length)
  const [sel, setSel] = useState<string | null>(null)   // our own server is open first: it is what every agent works through
  const s = sel === BUILTIN.id ? BUILTIN : all.find(x => x.id === sel) ?? all.find(x => x.builtin) ?? BUILTIN
  const builtin = s === BUILTIN
  const methods: ConnectorMethod[] = s.methods ?? []
  const total = (x: ConnectorMethod[]) => x.reduce((m, y) => m + y.tokens, 0)
  const connect = async (id: string) => { setBusy(id); setFail(null); const e = await connectOnServer(id); setBusy(null); if (e) setFail(e) }
  const st = s.status ?? 'new'
  const row = (x: Connector, icon: React.ReactNode, sub: string) => (
    <div key={x.id} className="group relative">
    <button onClick={() => setSel(x.id)} className={`flex w-full items-center gap-3 rounded-xl py-2.5 pl-2.5 text-left ${x !== BUILTIN && !x.builtin ? 'pr-11' : 'pr-2.5'} ${x.id === s.id ? 'bg-white/10' : 'group-hover:bg-white/[0.04]'}`}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm text-zinc-100 ${x === BUILTIN ? '' : 'font-mono'}`}>{x === BUILTIN ? tr('ui.mcp_page.built_in_2') : x.name}</span>
        <span className="mt-0.5 block truncate text-xs text-zinc-500">{sub}</span>
      </span>
    </button>
      {x !== BUILTIN && !x.builtin && <RowMenu className="absolute right-2.5 top-1/2 -translate-y-1/2" items={[{ label: tr('ui.agents.delete'), icon: <Trash2 />, danger: true, onClick: () => setDel(x) }]} />}
    </div>
  )
  return (
    <div className="flex h-full">
      {/* on a phone one at a time, as «Скиллы»: the list, then the connector with a way back */}
      <div className={`w-72 shrink-0 space-y-1 overflow-y-auto px-3 py-3 max-sm:w-full ${sel ? 'max-sm:hidden' : ''}`}>
        <button onClick={() => { draftConnector(orgId); window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'manager' })) }} className="mb-3 flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-violet-400 hover:bg-violet-500/10">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-violet-500/15"><Plus className="h-3.5 w-3.5" strokeWidth={2.5} /></span>{' '}{tr('ui.mcp_page.add_connector')}
        </button>
        {row(BUILTIN, <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg bg-sky-400/15 text-sky-300"><Wrench className="h-4 w-4" /></span>, tr('ui.mcp_page.methodslength_tool_tools', { methodsLength: BUILTIN.methods!.length }))}
        <div className={`px-2.5 pb-1 pt-4 ${sectionTitle}`}>{tr('ui.mcp_page.mcp_connectors')}</div>
        {servers.map(x => {
          const n = users(x).length
          return row(x, <span className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg ${n || x.builtin ? 'bg-orange-400/15 text-orange-300' : 'bg-white/[0.06] text-zinc-500'}`}><Plug className="h-4 w-4" /></span>,
            x.status === 'error' ? tr('shared.assist.error') : x.builtin ? (x.methods?.length ? tr('ui.mcp_page.all_agents', { methodsLength: x.methods.length, methodsLength2: !!(x.methods.length === 1), methodsLength3: !!(!(x.methods.length === 1)) && !!(x.methods.length < 5) }) : tr('ui.mcp_page.all_agents_2')) : !x.methods?.length ? tr('ui.mcp_page.not_connected') : n ? tr('ui.mcp_page.n_agent_agents', { n, n2: !!(n === 1), n3: !!(!(n === 1)) && !!(n < 5) }) : tr('ui.mcp_page.not_used'))
        })}
      </div>
      <div className={`min-w-0 flex-1 overflow-y-auto ${sel ? '' : 'max-sm:hidden'}`}>
        <button onClick={() => setSel(null)} className="ml-3 mt-3 flex h-7 items-center gap-1 rounded-lg bg-white/[0.06] pl-1.5 pr-2.5 text-sm font-medium text-zinc-100 sm:hidden"><ChevronLeft className="h-4 w-4" />{tr('ui.mcp_page.connectors')}</button>
        <div className="page-fill">
          <div className="flex items-baseline gap-3">
            <h1 className={`text-xl font-semibold text-zinc-50 ${builtin ? '' : 'font-mono'}`}>{builtin ? tr('ui.mcp_page.built_in_tools') : s.name}</h1>
            <span className="shrink-0 text-sm text-zinc-500">{builtin ? tr('ui.mcp_page.in_the_agent') : s.transport}</span>
            {!builtin && !s.builtin && <div className="ml-auto flex items-center gap-2 self-center">
              <button disabled={busy === s.id || st === 'connecting'} onClick={() => connect(s.id)} className={st === 'connected' ? btnSecondary : btnPrimary}>
                {(busy === s.id || st === 'connecting') && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{st === 'connected' ? tr('ui.mcp_page.check') : tr('ui.add_subscription.connect')}
              </button>
            </div>}
          </div>
          {builtin ? <p className="mt-1 text-sm text-zinc-400">{s.about}</p> : <>
            <p className="mt-1 truncate font-mono text-sm text-zinc-400">{s.builtin ? location.origin + target(s) : target(s)}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[st][1]}`}>{STATUS[st][0]}</span>
              {st === 'connected' && s.server?.name && <span className="text-xs text-zinc-500">{s.server.name}{s.server.version ? ` ${s.server.version}` : ''}</span>}
              {st === 'error' && s.error && <span className="text-xs text-rose-300">{said(s.error)}</span>}
              {fail && <span className="text-xs text-rose-300">{fail}</span>}
            </div>
          </>}

          {s.builtin ? <SdlcPage c={s} /> : <>
          {methods.length > 0 && <div className="mt-6 grid grid-cols-3 gap-3 max-sm:grid-cols-2">
            {([[builtin ? tr('ui.mcp_page.tools') : tr('ui.mcp_page.methods'), String(methods.length)], [tr('ui.mcp_page.change_data'), String(methods.filter(m => m.writes).length)], [tr('ui.mcp_page.in_context'), fmtTokens(total(methods))]] as const).map(([l, v]) => (
              <div key={l} className="rounded-2xl bg-[var(--card)] px-4 py-3"><div className="text-xs text-zinc-400">{l}</div><div className="mt-1 text-lg font-semibold tabular-nums text-zinc-50">{v}</div></div>
            ))}
          </div>}

          <h2 className={`mb-2 mt-8 px-1 ${sectionTitle}`}>{builtin ? tr('ui.agent_context.tools') : tr('ui.mcp_page.methods_2')}</h2>
          {!methods.length && <p className="rounded-xl bg-white/[0.04] px-4 py-6 text-center text-sm text-zinc-400">{st === 'connected' ? tr('ui.mcp_page.no_methods') : tr('ui.mcp_page.connect_the_connector_to_see')}</p>}
          <div className="overflow-hidden rounded-xl bg-white/[0.04] ring-[0.5px] ring-white/[0.08] [&>*+*]:border-t-[0.5px] [&>*+*]:border-white/[0.07] empty:hidden">
            {methods.map(m => (
              <div key={m.name} className="grid grid-cols-[180px_minmax(0,1fr)_64px] items-start gap-4 px-4 py-3 max-sm:grid-cols-1 max-sm:gap-1">
                <span className="flex items-center gap-1.5 font-mono text-sm text-zinc-100">{m.name}{m.writes && <PenLine className="h-3 w-3 text-amber-300" aria-label={tr('ui.mcp_page.changes_data')} />}</span>
                <span className="min-w-0">
                  <span className="block text-sm text-zinc-300">{m.about}</span>
                  {m.args && <span className="mt-0.5 block truncate font-mono text-xs text-zinc-500">{m.args}</span>}
                </span>
                <span className="text-right text-xs tabular-nums text-zinc-500 max-sm:text-left">{fmtTokens(m.tokens)}</span>
              </div>
            ))}
          </div>

          {!builtin && <><h2 className={`mb-2 mt-8 px-1 ${sectionTitle}`}>{tr('ui.mcp_page.connected_to_agents')}</h2>
          {users(s).length ? (
            <div className="flex flex-wrap gap-2">
              {users(s).map(a => { const G = agentGlyph(a); const off = (a.contextOff ?? []).filter(x => x.startsWith(`mcp:${s.name}.`)).length; return (
                <span key={a.id} className="flex items-center gap-2 rounded-lg bg-white/[0.05] px-2.5 py-1.5 text-sm text-zinc-100 ring-[0.5px] ring-white/10">
                  <G className="h-4 w-4" />{a.name}<span className="text-xs text-zinc-500">{off ? tr('ui.mcp_page.of', { methodsLength: methods.length - off, methodsLength2: methods.length }) : tr('ui.mcp_page.all_methods')}</span>
                </span>
              ) })}
            </div>
          ) : <p className="text-sm text-zinc-500">{tr('ui.mcp_page.none')}</p>}</>}
          </>}
        </div>
      </div>
      {del && <ConfirmDialog title={tr('ui.mcp_page.delete', { delName: del.name })} text={tr('ui.mcp_page.the_connector_will_disappear_from')} action={tr('ui.agents.delete')} onClose={() => setDel(null)}
        onConfirm={() => { void db.connectors.delete(del.id); setDel(null); if (sel === del.id) setSel(null) }} />}
    </div>
  )
}
