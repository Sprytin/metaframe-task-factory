import { tr } from './i18n'
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, KeyRound, PenLine, Plus, ShieldCheck, SquareTerminal, Trash2, Unplug } from 'lucide-react'
import type { Connector, ConnectorMethod } from './db'
import { SDLC_ABOUT, SDLC_GROUPS } from './mcp'
import { api } from './sync'
import { ago, fmtTokens } from './taskui'
import { Face, nameOf, usePeople } from './who'
import { ConfirmDialog, Field, FormDialog, RowMenu, Segmented, SettingsGroup, btnPrimary, btnSecondary, copyText, input, sectionTitle } from './ui'

/**
 * This server's own MCP, whole: every method, who may call it,
 * which ones wait for a person, and the access given to programs outside. The list is the server's (server/sdlc-mcp.ts).
 */
type Who = 'agent' | 'pm' | 'client'
const WHO: Record<Who, string> = { agent: tr('ui.agents.agents'), pm: tr('events.pm_tools.manager'), client: tr('ui.sdlc_mcp.from_outside') }

export function SdlcPage({ c }: { c: Connector }) {
  const [who, setWho] = useState<Who | 'any'>('any')
  const all = c.methods ?? [], shown = all.filter(m => who === 'any' || m.who?.includes(who))
  const groups = SDLC_GROUPS.map(([title, names]) => [title, shown.filter(m => names.includes(m.name))] as const)
  const rest = shown.filter(m => !SDLC_GROUPS.some(([, names]) => names.includes(m.name)))
  return <>
    <div className="mt-6 grid grid-cols-3 gap-3">
      {([[tr('ui.mcp_page.methods'), String(all.length)], [tr('ui.mcp_page.change_data'), String(all.filter(m => m.writes).length)], [tr('ui.sdlc_mcp.in_the_agents_context'), fmtTokens((c.agent ?? []).reduce((n, x) => n + x.tokens, 0))]] as const).map(([l, v]) => (
        <div key={l} className="rounded-2xl bg-[var(--card)] px-4 py-3"><div className="text-xs text-zinc-400">{l}</div><div className="mt-1 text-lg font-semibold tabular-nums text-zinc-50">{v}</div></div>
      ))}
    </div>
    <OutsideAccess key={c.orgId} orgId={c.orgId} />
    <div className="mb-3 mt-8 flex flex-wrap items-center gap-3">
      <h2 className={`px-1 ${sectionTitle}`}>{tr('ui.mcp_page.methods_2')}</h2>
      <Segmented size="sm" value={who} onChange={setWho} options={[['any', tr('ui.agents.all')], ['agent', WHO.agent], ['pm', WHO.pm], ['client', WHO.client]]} />
    </div>
    <div className="space-y-5">
      {[...groups, [tr('ui.sdlc_mcp.other'), rest] as const].filter(([, ms]) => ms.length).map(([title, ms]) => (
        <SettingsGroup key={title} title={title}>{ms.map(m => <Method key={m.name} m={m} who={who} />)}</SettingsGroup>
      ))}
    </div>
  </>
}

function Method({ m, who }: { m: ConnectorMethod; who: Who | 'any' }) {
  return (
    <div className="grid grid-cols-[170px_minmax(0,1fr)_auto] items-start gap-4 px-4 py-2.5 max-sm:grid-cols-1 max-sm:gap-1">
      <span className="flex items-center gap-1.5 font-mono text-sm leading-5 text-zinc-100">{m.name}{m.writes && <PenLine className="h-3 w-3 shrink-0 text-amber-300" aria-label={tr('ui.mcp_page.changes_data')} />}</span>
      <span className="min-w-0">
        <span className="block text-sm text-zinc-300">{SDLC_ABOUT[m.name] ?? m.about}</span>
        {m.args !== '{}' && <span className="mt-0.5 block truncate font-mono text-xs text-zinc-500" title={m.args}>{m.args}</span>}
      </span>
      <span className="flex flex-wrap items-center justify-end gap-1.5 text-xs text-zinc-400 max-sm:justify-start">
        {m.asks && <span className="flex items-center gap-1 text-amber-300"><ShieldCheck className="h-3.5 w-3.5" />{tr('ui.sdlc_mcp.with_confirmation')}</span>}
        {who === 'any' && (m.who ?? []).map(w => <span key={w} className="rounded-full bg-white/[0.07] px-2 py-0.5" title={w === 'client' && m.whole ? tr('ui.sdlc_mcp.token_for_the_whole_project') : undefined}>{WHO[w]}</span>)}
        {who === 'client' && m.whole && <span className="rounded-full bg-white/[0.07] px-2 py-0.5">{tr('ui.sdlc_mcp.whole_project')}</span>}
      </span>
    </div>
  )
}

type Scope = 'work' | 'all'
interface Token { id: string; userId: string; name: string; scope: Scope; createdAt: number; usedAt?: number; client?: true }
const SCOPE: Record<Scope, string> = { work: tr('ui.sdlc_mcp.tasks'), all: tr('ui.sdlc_mcp.whole_project') }
/** A program signs in through the browser: the address, then our page. Codex opens it as soon as the address is added.
 * «;»: signing in again after «Отключить» is the same line, and there the address is already added. */
const SIGN_IN = [
  ['Claude Code', `claude mcp add -t http -s user sdlc ${location.origin}/api/mcp; claude mcp login sdlc`],
  ['Codex', `codex mcp add sdlc --url ${location.origin}/api/mcp`],
] as const
/** Keeps the token out of the command, the shell's history and Claude Code's settings: they name the file it lies in. */
const connectLine = (file: string) => `claude mcp add-json -s user sdlc '${JSON.stringify({ type: 'http', url: `${location.origin}/api/mcp`, headersHelper: `printf '{"Authorization":"Bearer %s"}' "$(cat ${file})"` }).replaceAll("'", `'"'"'`)}'`
const TOKEN_FILE = '~/.sdlc-token'

/** Programs that signed in through the browser, and personal access tokens: made, shown once, revoked. */
function OutsideAccess({ orgId }: { orgId: string }) {
  const people = usePeople(orgId)
  const [list, setList] = useState<Token[] | null>(null)
  const [err, setErr] = useState('')
  const [making, setMaking] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const [gone, setGone] = useState<Token | null>(null)
  const load = useCallback(() => api<Token[]>(`/api/tokens?org=${encodeURIComponent(orgId)}`).then(x => { setList(x); setErr('') }, e => setErr((e as Error).message)), [orgId])
  useEffect(() => { void load() }, [load])
  return <section className="mt-8">
    <div className="mb-2 flex items-center gap-3"><h2 className={`flex-1 px-1 ${sectionTitle}`}>{tr('ui.sdlc_mcp.outside_access')}</h2>
      <button onClick={() => setMaking(true)} className={btnSecondary}><Plus className="h-3.5 w-3.5" />{tr('ui.sdlc_mcp.create_token')}</button></div>
    <div className="mb-4 space-y-3">{SIGN_IN.map(([label, line]) => <Copied key={label} label={label} text={line} />)}</div>
    {err && <p role="alert" className="mb-2 text-sm text-rose-400">{err}</p>}
    {!!list?.length && <SettingsGroup>{list.map(t => (
      <div key={t.id} className="group flex items-center gap-3 px-4 py-2.5">
        {t.client ? <SquareTerminal className="h-4 w-4 shrink-0 text-zinc-500" /> : <KeyRound className="h-4 w-4 shrink-0 text-zinc-500" />}
        <span className="min-w-0 flex-1"><span className="block truncate text-sm text-zinc-100">{t.name}</span>
          <span className="block truncate text-xs text-zinc-500">{SCOPE[t.scope]} · {t.usedAt ? tr('ui.sdlc_mcp.worked', { usedAt: ago(t.usedAt) }) : tr('ui.sdlc_mcp.not_used_yet')}</span></span>
        <span className="flex items-center gap-1.5 text-xs text-zinc-400"><Face who={t.userId} people={people} size={16} />{nameOf(people, t.userId)}</span>
        {t.client ? <button className={btnSecondary} onClick={() => setGone(t)}>{tr('ui.runtimes.disconnect')}</button>
          : <RowMenu items={[{ label: tr('ui.sdlc_mcp.revoke'), icon: <Trash2 />, danger: true, onClick: () => setGone(t) }]} />}
      </div>))}</SettingsGroup>}
    {list && !list.length && <p className="rounded-xl bg-white/[0.04] px-4 py-6 text-center text-sm text-zinc-400">{tr('ui.sdlc_mcp.nobody_is_connected_yet')}</p>}
    {making && <NewToken orgId={orgId} onClose={() => setMaking(false)} onMade={t => { setMade(t); void load() }} />}
    {made && <Once token={made} onClose={() => setMade(null)} />}
    {gone && <ConfirmDialog title={tr('ui.sdlc_mcp.client_disconnect_revoke_gonename', { client: !!(gone.client), goneName: gone.name })} text={gone.client ? tr('ui.sdlc_mcp.the_program_will_lose_access') : tr('ui.sdlc_mcp.the_program_with_this_token')} action={gone.client ? tr('ui.runtimes.disconnect') : tr('ui.sdlc_mcp.revoke')} icon={gone.client ? <Unplug /> : undefined} onClose={() => setGone(null)}
      onConfirm={() => { api(`/api/tokens/${gone.id}`, undefined, 'DELETE').then(load, e => setErr((e as Error).message)); setGone(null) }} />}
  </section>
}

function NewToken({ orgId, onClose, onMade }: { orgId: string; onClose: () => void; onMade: (token: string) => void }) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState<Scope>('work')
  return <FormDialog title={tr('ui.sdlc_mcp.new_token')} action={tr('ui.sdlc_mcp.create')} canSubmit={!!name.trim()} onClose={onClose}
    onSubmit={async () => onMade((await api<{ token: string }>('/api/tokens', { orgId, name: name.trim(), scope })).token)}>
    <Field label={tr('ui.sdlc_mcp.who_will_work')}><input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder="MetaFrame" className={input} /></Field>
    <Field label={tr('ui.agents.what_is_available')} hint={scope === 'all' ? tr('ui.consent.also_cycles_agents_skills_and') : undefined}><Segmented value={scope} onChange={setScope} options={[['work', tr('ui.consent.tasks')], ['all', tr('ui.consent.whole_project')]]} /></Field>
  </FormDialog>
}

/** The only time a token is seen. A click beside the dialog does not close it: the token would be lost. */
function Once({ token, onClose }: { token: string; onClose: () => void }) {
  return <div className="fixed inset-0 z-[90] grid anim-fade place-items-center scrim p-4">
    <div role="dialog" aria-label={tr('ui.sdlc_mcp.token')} className="anim-pop w-full max-w-[460px] rounded-2xl bg-[var(--sheet)] p-5 shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15">
      <div className="text-base font-semibold text-zinc-50">{tr('ui.sdlc_mcp.the_token_is_shown_once')}</div>
      <div className="mt-4 space-y-3">
        <Copied label={tr('ui.sdlc_mcp.save_it_in', { TOKENFILE: TOKEN_FILE })} text={token} />
        <Copied label={tr('ui.sdlc_mcp.connect_claude_code')} text={connectLine(TOKEN_FILE)} />
      </div>
      <div className="mt-5 flex justify-end"><button onClick={onClose} className={btnPrimary}>{tr('ui.agent_stats.done')}</button></div>
    </div>
  </div>
}
function Copied({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false)
  return <div>
    <div className="mb-1 text-xs text-zinc-400">{label}</div>
    <div className="flex items-start gap-2 rounded-xl bg-white/[0.06] p-2 pl-3 ring-[0.5px] ring-white/10">
      <code className="min-w-0 flex-1 self-center font-mono text-xs text-zinc-200 [overflow-wrap:anywhere]">{text}</code>
      <button onClick={async () => setDone(await copyText(text))} className={btnSecondary}>{done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{done ? tr('ui.runtimes.copied') : tr('ui.builder.copy')}</button>
    </div>
  </div>
}
