import { said, tr } from './i18n'
import { useCallback, useEffect, useState } from 'react'
import { ArrowDownToLine, Check, Loader2, RefreshCw, KeyRound, TriangleAlert } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Runtime } from './db'
import { ENGINES, HERE, refreshHere } from './runtime'
import { MachineSignIn } from './SignIn'
import { ago } from './taskui'
import { Face, type usePeople } from './who'
import { RowMenu, SettingsGroup, SettingsRow, btnPrimary, btnSecondary } from './ui'
import { api } from './sync'
import { useMe } from './account'

type Target = Pick<Runtime, 'id' | 'orgId' | 'name' | 'engines' | 'online' | 'admin' | 'noGit' | 'box'> & { host?: string }
type Engine = Runtime['engines'][number]['engine']
type Act = { act: string; state: 'wait' | 'run' | 'ok' | 'fail'; line?: string; error?: string }
type Asked = { id: string; act: string; user: string; at: number; state: 'ok' | 'fail' | 'stop' | null }
const available = Object.keys(ENGINES) as Engine[]
/** Git comes with the system, so only its administrator can put it there. The words are written here: a machine only names its kind. */
const GIT: Record<NonNullable<Runtime['noGit']>, string> = { apt: 'sudo apt-get install -y git', dnf: 'sudo dnf install -y git', apk: 'sudo apk add git', zypper: 'sudo zypper install -y git', pacman: 'sudo pacman -S git', xcode: 'xcode-select --install', other: '' }
/** The sign-in as a person starts it on that machine, which may have no browser. */
const LOGIN: Record<Engine, string> = { 'claude-code': 'claude auth login', codex: 'codex login --device-auth', antigravity: 'agy login --no-browser' }
const going = (a?: Act) => a?.state === 'wait' || a?.state === 'run'

/** What was asked of a machine and how it goes, read while it is looked at. */
export function useSetup(r: Target | undefined) {
  const id = r?.id, org = r?.orgId, path = id === HERE ? `here/${org}` : id
  const [latest, setLatest] = useState<Partial<Record<Engine, string>>>({})
  useEffect(() => { if (id) void api<typeof latest>('/api/runtimes/latest').then(setLatest, () => {}) }, [id])
  const [got, setGot] = useState<{ acts: Act[]; log: Asked[] }>({ acts: [], log: [] }), [err, setErr] = useState('')
  const read = useCallback(() => { if (path) void api<typeof got>(`/api/runtimes/${path}/acts`).then(setGot, () => {}) }, [path])
  useEffect(() => { read(); const t = setInterval(read, 1000); return () => clearInterval(t) }, [read])
  const ask = async (acts: string[]) => { setErr(''); try { for (const act of acts) setGot(await api<typeof got>(`/api/runtimes/${path}/acts`, { act })) } catch (e) { setErr((e as Error).message) } }
  const of = (x: string) => got.acts.findLast(a => a.act === `install:${x}` || a.act === `update:${x}`)
  const completed = got.log.find(l => l.state === 'ok')?.id
  useEffect(() => { if (id === HERE && org && completed) refreshHere(org) }, [id, org, completed])
  const needed = useLiveQuery(async () => {
    if (!org) return []
    const def = (await db.orgs.get(org))?.runtime
    const agents = await db.agents.where('orgId').equals(org).toArray()
    return agents.filter(a => (a.environment || def || HERE) === id).map(a => a.engine ?? 'claude-code')
  }, [org, id])
  const lacks = r ? [...r.noGit ? ['git'] : [], ...available.filter(e => needed?.includes(e) && !r.engines.some(x => x.engine === e))] : []
  return { ...got, latest, path, err, ask, of, lacks, busy: got.acts.some(a => going(a) && !a.act.startsWith('login:')) }
}
export type Setup = ReturnType<typeof useSetup>

const Line = ({ a }: { a: Act }) => <div data-progress title={a.line} className="mt-0.5 truncate font-mono text-xs text-zinc-500">{a.state === 'wait' ? tr('ui.board.in_queue') : a.line ?? tr('ui.runtime_setup.starting')}</div>

/** Git, Node and the engines of a machine: what is there, what will be put there, and the sign-ins. `card`: also updates and another sign-in. */
export function Tools({ r, s, card, command }: { r: Target; s: Setup; card?: boolean; command: (text: string) => React.ReactNode }) {
  const [signIn, setSignIn] = useState<Engine>(), off = !r.online
  const local = r.id === HERE, own = !!useMe()?.own
  const more = available.filter(x => !r.engines.some(e => e.engine === x))
  const can = s.lacks.filter(x => x !== 'git' || r.admin), row = (x: string, name: string, e?: Runtime['engines'][number]) => {
    const a = s.of(x), run = going(a), gone = x === 'git' ? !!r.noGit : x !== 'node' && !e, failed = a?.state === 'fail' && (gone || a.act.startsWith('update:')), byHand = x === 'git' && gone && !r.admin
    const latest = e && s.latest[e.engine]
    const outdated = e && latest && latest.localeCompare(e.version, 'en', { numeric: true }) > 0
    const login = e && (!local || e.engine === 'antigravity') && !own
    const lead = run ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" /> : gone || e && !e.login || failed ? <TriangleAlert className="h-4 w-4 shrink-0 text-amber-300" /> : <Check className="h-4 w-4 shrink-0 text-emerald-300" />
    return <div key={x} data-tool={x} className="mx-3 py-2.5">
      <div className="flex min-h-7 flex-wrap items-center gap-2">{lead}
        <div className="min-w-24 flex-1"><div className="text-sm text-zinc-100">{name}</div>{run && <Line a={a!} />}{failed && !run && <div role="alert" className="mt-0.5 text-xs text-rose-300 [overflow-wrap:anywhere]">{said(a.error)}</div>}</div>
        {!run && <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {failed ? <button type="button" disabled={off} onClick={() => void s.ask([a.act])} className={btnSecondary}><RefreshCw className="h-3.5 w-3.5" />{tr('ui.cycle_needs.repeat')}</button>
            : byHand ? <span className="text-xs text-amber-300">{tr('ui.runtime_setup.an_administrator_is_needed')}</span>
            : gone ? <button type="button" disabled={off} className={btnSecondary} onClick={() => void s.ask([`install:${x}`])}>{tr('ui.runtime_setup.install')}</button>
            : <span className="text-xs text-zinc-500">{[e && !login && !e.login ? tr('events.accounts.not_signed_in') : e?.login && e.plan, e?.version].filter(Boolean).join(' · ')}</span>}
          {outdated && !failed && <button type="button" disabled={off} title={tr('ui.runtime_setup.to_version', { latest })} onClick={() => void s.ask([`update:${x}`])} className={btnSecondary}>{tr('ui.runtime_setup.update')}</button>}
          {login && !e.login && <button type="button" disabled={off} onClick={() => setSignIn(e.engine)} className={btnPrimary}>{tr('ui.add_subscription.sign_in')}</button>}
          {card && login && e.login && !off && <div className="[&>button]:!h-7 [&>button]:!w-7 [&>button]:!opacity-100"><RowMenu items={[{ label: tr('ui.runtime_setup.sign_in_again'), icon: <KeyRound className="h-3.5 w-3.5" />, onClick: () => setSignIn(e.engine) }]} /></div>}
        </div>}
      </div>
      {own && e && !e.login && !run && !local && (!r.box || r.host) && <div className="mt-2">{command(`${r.box ? `docker exec -it ${r.host} ` : ''}${LOGIN[e.engine]}`)}</div>}
      {byHand && GIT[r.noGit!] && (!r.box || r.host) && <div className="mt-2">{command(r.box ? `docker exec -u root ${r.host} sh -c '${GIT[r.noGit!].replace('sudo apt-get', 'apt-get update && apt-get').replace('sudo ', '')}'` : GIT[r.noGit!])}</div>}
    </div>
  }
  return <div className="space-y-3" data-tools>
    <SettingsGroup title={card ? tr('ui.runtime_setup.engines') : undefined}>
      {(!card || r.noGit) && row('git', 'Git')}
      {!card && row('node', 'Node')}
      {r.engines.map(e => row(e.engine, ENGINES[e.engine], e))}
      {more.map(x => row(x, ENGINES[x]))}
    </SettingsGroup>
    {s.err && <div role="alert" className="text-sm text-rose-400">{s.err}</div>}
    {can.length > 0 && <button type="button" disabled={off || s.busy} onClick={() => void s.ask(can.map(x => `install:${x}`))} className={card ? btnSecondary : btnPrimary}><ArrowDownToLine className="h-3.5 w-3.5" />{s.busy ? tr('ui.runtime_setup.installing') : tr('ui.runtime_setup.install_what_is_missing')}</button>}
    {signIn && <MachineSignIn runtime={s.path!} name={r.name} engine={signIn} onClose={() => setSignIn(undefined)} />}
  </div>
}

const DID = { install: tr('ui.runtime_setup.installation'), update: tr('ui.runtime_setup.update_2'), login: tr('ui.subscriptions.sign_in'), put: tr('ui.runtime_setup.installation') }, WHAT: Record<string, string> = { git: 'Git', ...ENGINES }
/** Who asked this machine for what. */
export function Audit({ log, people }: { log: Asked[]; people: ReturnType<typeof usePeople> }) {
  const [all, setAll] = useState(false)
  if (!log.length) return null
  return <SettingsGroup title={tr('ui.agent_trace.audit')}>
    {log.slice(0, all ? undefined : 4).map(l => { const [did, what, thing] = l.act.split(':')
      return <SettingsRow key={l.id} lead={<Face who={l.user} people={people} size={20} />} label={`${DID[did as 'login']}: ${thing ? `${thing}, ` : ''}${WHAT[what]}`}>
        <span className="flex items-center gap-2 text-xs tabular-nums text-zinc-500">{l.state === 'fail' ? <span className="text-amber-300">{tr('ui.runtime_setup.did_not_work')}</span> : l.state === 'stop' && tr('ui.runtime_setup.cancelled')}{ago(l.at)}</span></SettingsRow> })}
    {log.length > 4 && !all && <button type="button" onClick={() => setAll(true)} className="w-full px-3 py-2.5 text-left text-sm text-zinc-400 hover:text-zinc-100">{tr('ui.new_task.more')}{' '}{log.length - 4}</button>}
  </SettingsGroup>
}
