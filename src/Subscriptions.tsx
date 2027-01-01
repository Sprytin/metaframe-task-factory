import { isNamed, quoted, said, tr } from './i18n'
import { useCallback, useContext, useEffect, useState } from 'react'
import { useLive as useLiveQuery } from './live'
import { AddSubscription } from './AddSubscription'
import { SignInDialog } from './SignIn'
import { Meters, clock, isDemo, longLabel, measuredOf, ready, spentUntil, until } from './limits'
import { Pools } from './Pools'
import { Layers, Loader2, LogIn, Plus, RefreshCw, Unplug, X } from 'lucide-react'
import { ConfirmDialog, RightSheet, RowButton, SectionHead, itemCard, itemHint, itemName, SettingsGroup, SettingsRow, Stepper, Tile, ToolbarItems, ToolbarPrimary, ToolbarSlot, btnDanger, btnPrimary, btnSecondary, iconBtn, raiseSheet } from './ui'
import { Editable } from './Editable'
import { IconPicker } from './icons'
import { defaultSubEmoji, emojiIcon } from './emoji'
import { byOrder } from './reorder'
import { PROVIDERS, db, hasSignIn, type Agent, type Pool, type Subscription } from './db'
import { api } from './sync'
import { useMe } from './me'
import { onPlaces } from './places'
import { agentsOn, partAgents, slotsOf } from './queue'
import { leftText, movedText } from './parting'

const MIN = 60_000
const ago = (t: number) => { const m = Math.floor((Date.now() - t) / MIN); return m < 1 ? tr('ui.subscriptions.just_now') : m < 60 ? tr('ui.subscriptions.min_ago', { m }) : m < 24 * 60 ? tr('ui.subscriptions.h_ago', { floor: Math.floor(m / 60) }) : tr('ui.subscriptions.d_ago', { floor: Math.floor(m / 1440) }) }

/** What disconnecting does to the agents: who is left with nothing, by name, or where they all go on. */
function partingText(gone: Subscription, { all, left }: { all: Agent[]; left: Agent[] }, pools: Pool[], subs: Subscription[], can: (s: Subscription) => boolean) {
  const own = partAgents(all.filter(a => a.subscriptionId === gone.id), subs.filter(s => s.id !== gone.id), can)   // the agents on it directly
  const none = left.filter(a => a.subscriptionId !== gone.id || own.left.includes(a))
  if (none.length) return leftText(none)
  if (!all.length) return tr('ui.subscriptions.no_agent_uses_it')
  const names = pools.filter(p => all.some(a => a.subscriptionId === p.id)).map(p => quoted(p.name))
  return [names.length ? tr('ui.subscriptions.agents_will_go_on_with', { namesLength: !!(names.length === 1), names: names.join(', ') }) : '', movedText(own.to)].filter(Boolean).join(' ')
}

type Status = { loggedIn: boolean; method?: string; account?: string; error?: string; checkedAt: number }
type State = { tone: 'ok' | 'warn' | 'bad' | 'idle'; label: string }

/** One word for the card: ready, no login, expired; the reason lives in the sheet. Until the check has answered it says so, never «Нет входа». */
function stateOf(s: Subscription, st: Status | undefined, checking: boolean): State {
  if (isDemo(s)) return { tone: 'idle', label: tr('ui.subscriptions.sample') }
  if (s.refusal) return { tone: isNamed('events.engines.sign_in_needed', s.refusal.reason) ? 'warn' : 'bad', label: said(s.refusal.reason) }
  if (s.status === 'expired') return { tone: 'bad', label: tr('ui.subscriptions.expired') }
  if (s.kind === 'plan' && !hasSignIn(s)) return { tone: 'warn', label: tr('events.accounts.not_signed_in') }   // nobody has signed in to it yet
  if (st && !st.loggedIn) return { tone: 'warn', label: s.kind === 'api' ? tr('ui.subscriptions.no_key') : tr('events.accounts.not_signed_in') }
  // signed in is not ready: a spent window keeps runs off it, as the runner decides
  const spent = s.kind === 'plan' ? spentUntil(s) : undefined
  if (spent) return { tone: 'bad', label: tr('shared.pm_chat.used_up_until', { spent: clock(spent) }) }
  if (st) return { tone: 'ok', label: s.kind === 'api' ? tr('ui.subscriptions.key_in_place') : tr('ui.subscriptions.ready') }
  if (checking) return { tone: 'idle', label: tr('ui.agents.checking') }
  return s.status === 'attention' ? { tone: 'warn', label: tr('events.accounts.not_signed_in') } : { tone: 'idle', label: tr('ui.subscriptions.not_checked') }
}
const TONE: Record<State['tone'], string> = { ok: 'text-emerald-400', warn: 'text-amber-300', bad: 'text-rose-400', idle: 'text-zinc-500' }
const DOT: Record<State['tone'], string> = { ok: 'bg-emerald-400', warn: 'bg-amber-300', bad: 'bg-rose-400', idle: 'bg-zinc-500' }

function StatePill({ state }: { state: State }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs ${TONE[state.tone]}`}><span className={`h-1.5 w-1.5 rounded-full ${DOT[state.tone]}`} />{state.label}</span>
}

function SubTile({ s, size = 36 }: { s: Subscription; size?: number }) {
  const I = emojiIcon(s.icon ?? defaultSubEmoji(s.provider, s.kind))
  return <Tile color="" size={size} corner="lg"><I /></Tile>
}

/** The card carries only what he decides by: whose it is, can agents run on it, how much is left. */
function SubCard({ s, st, state, used, direct, onOpen, onLogin }: { s: Subscription; st?: Status; state: State; used: number; direct: boolean; onOpen: () => void; onLogin: () => void }) {
  const blocked = state.tone === 'warn' || s.status === 'expired'
  return (
    <div onClick={onOpen}
      className={`group relative flex min-h-[148px] cursor-default flex-col ${itemCard} p-4 transition-colors hover:bg-white/[0.065]`}>
      <RowButton label={s.name} />
      <div className="flex items-center gap-3">
        <SubTile s={s} />
        <div className="min-w-0 flex-1">
          <div className={`flex ${itemName}`}><Editable value={s.name} to={`sub:${s.id}`} onSave={n => db.subscriptions.update(s.id, { name: n })} className="truncate" /></div>
          <div className={`truncate ${itemHint}`}>{direct && tr('ui.subscriptions.up_to_at_once', { s: slotsOf(s) })}{st?.account ?? (used ? tr('ui.subscriptions.agents', { n: used }) : tr('ui.subscriptions.no_agents_yet'))}</div>
        </div>
        <StatePill state={state} />
      </div>
      <div className="mt-auto pt-4">
        {blocked && s.kind === 'plan'
          ? <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-xs leading-snug text-zinc-400">{hasSignIn(s) ? tr('ui.subscriptions.signed_out_agents_are_waiting') : tr('ui.subscriptions.sign_in_to_the_account')}</span>
              <button onClick={e => { e.stopPropagation(); onLogin() }} className={btnPrimary}><LogIn className="h-3.5 w-3.5" />{tr('ui.add_subscription.sign_in')}</button>
            </div>
          : s.kind === 'api'
            ? <div className="text-xs text-zinc-500">{tr('ui.subscriptions.pay_per_token_no_limit')}</div>
            : <Meters s={s} />}
      </div>
    </div>
  )
}

const Names = ({ items }: { items: string[] }) => (
  <div className="flex flex-wrap gap-1.5">{items.map(n => <span key={n} className="rounded-full bg-white/[0.07] px-2 py-0.5 text-xs text-zinc-300">{n}</span>)}</div>
)

/** Everything else about an account, one level deeper. */
function SubSheet({ s, st, state, checking, onRecheck, onLogin, onDisconnect, onClose }: {
  s: Subscription; st?: Status; state: State; checking: boolean
  onRecheck: () => void; onLogin: () => void; onDisconnect: () => void; onClose: () => void
}) {
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(s.orgId).filter(a => a.subscriptionId === s.id).toArray(), [s.orgId, s.id]) ?? []
  const pools = useLiveQuery(() => db.pools.where('orgId').equals(s.orgId).filter(p => p.members.includes(s.id)).toArray(), [s.orgId, s.id]) ?? []
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const measured = measuredOf(s)
  const p = PROVIDERS[s.provider]
  const blocked = state.tone === 'warn' || s.status === 'expired'
  return (
    <RightSheet width={400} of={s.id}>
      <div className="flex h-12 shrink-0 items-center gap-1 pl-5 pr-3">
        <span className="flex-1 text-xs text-zinc-400">{tr('ui.agent_trace.account')}</span>
        <button onClick={onRecheck} disabled={checking} title={tr('ui.subscriptions.check_the_sign_in_and')} className={iconBtn}>{checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}</button>
        <button onClick={onClose} title={tr('ui.app.close')} className={iconBtn}><X className="h-4 w-4" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-6">
        <div className="flex items-center gap-3">
          <IconPicker value={s.icon} onChange={k => db.subscriptions.update(s.id, { icon: k })}><SubTile s={s} size={44} /></IconPicker>
          <div className="min-w-0 flex-1">
            <Editable key={s.id} once id={`sub:${s.id}`} value={s.name} onSave={n => db.subscriptions.update(s.id, { name: n })}
              className="-ml-1 block truncate px-1 text-lg font-semibold text-zinc-50" />
            <StatePill state={state} />
          </div>
        </div>

        {blocked && s.kind === 'plan' && (
          <div className="rounded-xl bg-amber-400/[0.08] p-3.5 ring-[0.5px] ring-amber-300/20">
            <div className="text-sm text-zinc-100">{tr('ui.subscriptions.sign_in_to_the_account_2', { provider: s.provider === 'openai' ? 'ChatGPT' : s.provider === 'google' ? 'Google' : 'Claude' })}</div>
            {st?.error && !said(st.error).startsWith(tr('events.accounts.not_signed_in')) && <div className="mt-1 text-xs leading-snug text-zinc-400">{said(st.error)}</div>}
            <button onClick={onLogin} className={`${btnPrimary} mt-3`}><LogIn className="h-3.5 w-3.5" />{tr('ui.add_subscription.sign_in')}</button>
          </div>
        )}

        {s.kind === 'plan' && s.provider !== 'google' && !blocked && (measured || !s.own) && (
          <SettingsGroup title={tr('ui.subscriptions.limits')} footer={s.usageError ? tr('ui.subscriptions.could_not_read', { usageError: s.usageError }) : measured ? tr('ui.subscriptions.numbers_from_the_account_no', { usageAt: ago(s.usageAt!) }) : tr('ui.subscriptions.reading_limits')}>
            {(!measured || s.limit5h != null) && <SettingsRow label={tr('ui.subscriptions.5_hours')} hint={s.reset5hAt ? tr('ui.subscriptions.resets', { reset5hAt: until(s.reset5hAt) }) : undefined}><span className="text-sm tabular-nums text-zinc-200">{measured && s.limit5h != null ? tr('ui.subscriptions.left', { limit5h: s.limit5h }) : '—'}</span></SettingsRow>}
            {(!measured || s.limitWeek != null) && <SettingsRow label={longLabel(s)} hint={s.resetWeekAt ? tr('ui.subscriptions.resets_2', { resetWeekAt: until(s.resetWeekAt) }) : undefined}><span className="text-sm tabular-nums text-zinc-200">{measured && s.limitWeek != null ? tr('ui.subscriptions.left_2', { limitWeek: s.limitWeek }) : '—'}</span></SettingsRow>}
          </SettingsGroup>
        )}

        <SettingsGroup title={tr('ui.subscriptions.connection')}>
          <SettingsRow label={tr('ui.subscriptions.provider')}><span className="flex items-center gap-1.5 text-sm text-zinc-300"><span className="h-1.5 w-1.5 rounded-full" style={{ background: p.color }} />{p.label}</span></SettingsRow>
          <SettingsRow label={tr('ui.subscriptions.method')}><span className="text-sm text-zinc-300">{s.kind === 'plan' ? (s.provider === 'openai' ? tr('ui.subscriptions.chatgpt_subscription') : tr('ui.subscriptions.claude_subscription')) : tr('ui.subscriptions.api_key')}</span></SettingsRow>
          {st?.account && <SettingsRow label={tr('ui.agent_trace.account')}><span className="text-sm text-zinc-300">{st.account}</span></SettingsRow>}
          {st?.method && st.method !== 'none' && <SettingsRow label={tr('ui.subscriptions.sign_in')}><span className="text-sm text-zinc-300">{st.method}</span></SettingsRow>}
          {s.kind === 'api' && <SettingsRow label={tr('shared.pm_tools.secret')}><span className="font-mono text-xs text-zinc-400">{s.secretName ?? '—'}</span></SettingsRow>}
          {st && <SettingsRow label={tr('ui.subscriptions.checked')}><span className="text-sm text-zinc-400">{ago(st.checkedAt)}</span></SettingsRow>}
        </SettingsGroup>

        <SettingsGroup title={tr('ui.subscriptions.where_it_is_used')}>
          {agents.length || pools.length ? <>
            {pools.length > 0 && <SettingsRow label={tr('ui.subscriptions.pools')} block><Names items={pools.map(x => x.name)} /></SettingsRow>}
            {agents.length > 0 && <SettingsRow label={tr('ui.agents.agents')} block><Names items={agents.map(a => a.name)} /></SettingsRow>}
            {agents.length > 0 && <SettingsRow label={tr('ui.subscriptions.agents_at_once')} hint={pools.length ? tr('ui.subscriptions.no_pool') : undefined}><Stepper value={slotsOf(s)} onChange={slots => void db.subscriptions.update(s.id, { slots })} /></SettingsRow>}
          </> : <SettingsRow label={tr('ui.subscriptions.nowhere_yet')} hint={tr('ui.subscriptions.an_agent_chooses_a_subscription')} />}
        </SettingsGroup>

        {s.note && <SettingsGroup title={tr('ui.subscriptions.note')}><SettingsRow label={s.note} /></SettingsGroup>}

        <div className="flex flex-wrap gap-2 pt-1">
          {s.kind === 'plan' && !blocked && !s.own && <button onClick={onLogin} className={btnSecondary}><LogIn className="h-3.5 w-3.5" />{tr('ui.subscriptions.sign_in_with_another_account')}</button>}
          <button onClick={onDisconnect} className={btnDanger}><Unplug className="h-3.5 w-3.5" />{tr('ui.runtimes.disconnect')}</button>
        </div>
      </div>
    </RightSheet>
  )
}

export function Subscriptions({ orgId }: { orgId: string }) {
  const subs = useLiveQuery(() => db.subscriptions.where('orgId').equals(orgId).toArray(), [orgId])?.sort(byOrder)
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId])
  const pools = useLiveQuery(() => db.pools.where('orgId').equals(orgId).toArray(), [orgId])
  const secrets = useLiveQuery(() => db.secrets.where('orgId').equals(orgId).toArray(), [orgId])
  const usersOf = (s: Subscription) => agentsOn(s, agents ?? [], pools ?? [], (subs ?? []).filter(x => ready(x, secrets ?? [])))
  const [adding, setAdding] = useState(false), own = !!useMe()?.own
  const [pool, setPool] = useState<Pool | 'new' | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [doomed, setDoomed] = useState<Subscription | null>(null)
  const [login, setLogin] = useState<Subscription | null>(null)
  const [status, setStatus] = useState<Record<string, Status>>({})
  const [checking, setChecking] = useState(false)
  const check = useCallback(async (fresh: boolean) => {
    setChecking(true)
    try { setStatus(await api<Record<string, Status>>(`/api/orgs/${encodeURIComponent(orgId)}/subscriptions/status${fresh ? '?fresh=1' : ''}`)) } catch { /* offline: the card keeps what the server last wrote */ }
    setChecking(false)
  }, [orgId])
  const forget = (id: string) => setStatus(v => { const { [id]: _, ...rest } = v; return rest })   // its answer is from before the sign-in
  // the server reads each login's limits from the account, zero tokens; an open page asks again every 2 minutes
  useEffect(() => { void check(false); const t = setInterval(() => void check(false), 2 * MIN); return () => clearInterval(t) }, [check])
  // asked for from a waiting task: the window with its number opens; the hidden copy App warms up has no toolbar and lets it pass
  const shown = !!useContext(ToolbarSlot)
  useEffect(() => onPlaces(id => { if (shown) void db.pools.get(id).then(p => p ? setPool(p) : (setOpen(id), raiseSheet(id))); return shown }), [shown])
  const opened = subs?.find(s => s.id === open)
  const none = subs?.length === 0

  return (
    <div className="page-fill space-y-8">
      {!none && <ToolbarItems>
        <button onClick={() => void check(true)} disabled={checking} title={tr('ui.subscriptions.check_sign_in')} className={iconBtn}>{checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}</button>
        <ToolbarPrimary onClick={() => setAdding(true)} icon={<Plus strokeWidth={2.5} />}>{tr('ui.add_subscription.connect')}</ToolbarPrimary>
      </ToolbarItems>}
      {login && <SignInDialog id={login.id} name={login.name} provider={login.provider} onClose={() => { setLogin(null); forget(login.id); void check(false) }} />}
      {adding && <AddSubscription orgId={orgId} onClose={() => { setAdding(false); void check(false) }} />}

      {none ? (
        <div className="grid min-h-[70vh] place-items-center p-8 text-center">
          <div>
            <div className="text-base font-semibold text-zinc-100">{tr('ui.subscriptions.no_subscriptions_yet')}</div>
            <div className="mt-1 text-sm text-zinc-500">{tr('ui.subscriptions.connect_claude_chatgpt_or_google')}</div>
            <button onClick={() => setAdding(true)} className={`${btnPrimary} mt-4`}><Plus className="h-4 w-4" />{tr('ui.add_subscription.connect')}</button>
          </div>
        </div>
      ) : <>
        <section>
          <SectionHead title={tr('ui.subscriptions.accounts')} />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3">
            {subs?.map(s => {
              const st = status[s.id]
              return <SubCard key={s.id} s={s} st={st} state={stateOf(s, st, checking)} used={usersOf(s).all.length} direct={!!agents?.some(a => a.subscriptionId === s.id)}
                onOpen={() => { setOpen(s.id); raiseSheet(s.id) }} onLogin={() => own ? setAdding(true) : setLogin(s)} />
            })}
          </div>
        </section>

        {!(own && !pools?.length) && <section>
          <SectionHead title={tr('ui.subscriptions.pools')} hint={tr('ui.subscriptions.an_agent_on_a_pool')}>
            {!own && <button onClick={() => setPool('new')} className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-violet-400 hover:bg-violet-500/10"><Layers className="h-3.5 w-3.5" />{tr('ui.pools.new_pool')}</button>}
          </SectionHead>
          <Pools orgId={orgId} editing={pool} setEditing={setPool} />
        </section>}
      </>}

      {opened && <SubSheet s={opened} st={status[opened.id]} state={stateOf(opened, status[opened.id], checking)} checking={checking}
        onRecheck={() => void check(true)} onLogin={() => own ? setAdding(true) : setLogin(opened)} onDisconnect={() => setDoomed(opened)} onClose={() => setOpen(null)} />}
      {doomed && <ConfirmDialog title={tr('ui.subscriptions.disconnect', { doomedName: doomed.name })} action={tr('ui.runtimes.disconnect')} onClose={() => setDoomed(null)}
        text={partingText(doomed, usersOf(doomed), pools ?? [], subs ?? [], s => ready(s, secrets ?? []))}
        onConfirm={async () => {
          setOpen(null)
          await db.subscriptions.delete(doomed.id)
        }} />}
    </div>
  )
}
