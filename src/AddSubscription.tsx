import { tr } from './i18n'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, KeyRound, Loader2, SquareTerminal } from 'lucide-react'
import { useLive as useLiveQuery } from './live'
import { db, uid, type Provider, type Subscription } from './db'
import { Select } from './Select'
import { AccountDialog, Connected, SignIn, dropSignIn } from './SignIn'
import { fallbackModels } from './models'
import { defaultSubEmoji, emojiIcon } from './emoji'
import { Command, Tile, btnPlain, btnPrimary, input } from './ui'
import { useMe } from './account'
import { ENGINES } from './runtime'
import { api } from './sync'

/** What can be connected: only providers whose engine the runner has (Claude Code, Codex, Antigravity). A new engine is a line here; `key`: it works on an API key too. */
export const OFFERS: Array<{ provider: Provider; title: string; hint: string; key?: { title: string; secret: string; hint: string } }> = [
  { provider: 'anthropic', title: 'Claude', hint: tr('ui.add_subscription.pro_or_max_subscription'), key: { title: 'Claude API', secret: 'ANTHROPIC_API_KEY', hint: 'sk-ant-…' } },
  { provider: 'openai', title: 'ChatGPT', hint: tr('ui.add_subscription.plus_or_pro_subscription'), key: { title: 'OpenAI API', secret: 'OPENAI_API_KEY', hint: 'sk-…' } },
  { provider: 'google', title: 'Google', hint: tr('ui.add_subscription.ai_pro_or_ultra_subscription') },
]
export type Offer = (typeof OFFERS)[number]
type By = 'plan' | 'key'

/** An engine to connect, one look in the onboarding and in «Подключить аккаунт»; `sub` is what is connected already. */
export function OfferRow({ offer, sub, name, state, canSignIn = true, brief, below, children, onPick }: { offer: Offer; sub?: Subscription; name?: string; state?: ReactNode; canSignIn?: boolean; brief?: boolean /* the key as its icon alone */; below?: ReactNode; children?: ReactNode; onPick: (by: By) => void }) {
  const I = emojiIcon(sub?.icon ?? defaultSubEmoji(offer.provider, sub?.kind ?? 'plan')), title = name ?? sub?.name ?? offer.title, key = sub?.kind === 'api' && sub.secretName ? tr('ui.add_subscription.change_key') : tr('ui.add_subscription.key')
  return (
    <div role="group" aria-label={title} className="rounded-2xl bg-white/[0.04] px-3.5 py-3 ring-[0.5px] ring-white/10">
      <div className="flex items-center gap-3">
        <Tile color="" size={34}><I /></Tile>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-zinc-100">{title}</div>
          <div className="mt-0.5 text-xs text-zinc-500">{state ?? offer.hint}</div>
        </div>
        {offer.key && <button type="button" onClick={() => onPick('key')} title={brief ? key : undefined} aria-label={brief ? key : undefined} className={`${btnPlain} shrink-0`}><KeyRound className="h-3.5 w-3.5" />{!brief && key}</button>}
        {canSignIn && <button type="button" onClick={() => onPick('plan')} className={`${btnPrimary} shrink-0`}>{tr('ui.add_subscription.sign_in')}</button>}
        {children}
      </div>
      {below && <div className="mt-2.5">{below}</div>}
    </div>
  )
}

/** A program on the server's computer, as it says of itself (server/programs.ts). */
type Program = { engine: 'claude-code' | 'codex' | 'antigravity'; state: 'ready' | 'login' | 'absent'; open: boolean; command?: string }
const OF = { 'claude-code': 'anthropic', codex: 'openai', antigravity: 'google' } as const

/** What the programs here say, asked every 3 s while it is looked at: a sign-in made in a terminal shows by itself. Not the computer's owner: none. */
export function usePrograms(orgId: string | undefined, live = true) {
  const [list, setList] = useState<Program[]>()
  useEffect(() => {
    if (!orgId || !live) return
    let stop = false, wait = 500, t: ReturnType<typeof setTimeout>
    const ask = async () => {
      try { const r = await api<{ programs: Program[] }>(`/api/orgs/${encodeURIComponent(orgId)}/programs`, {}); if (!stop) setList(r.programs); wait = 3000 } catch { /* the last answer stays; a team made this second is not on the server yet */ }
      if (!stop) t = setTimeout(ask, wait)
    }
    void ask()
    return () => { stop = true; clearTimeout(t) }
  }, [orgId, live])
  return list
}

/** The programs agents work through and the way in to each: a terminal window, or its command where no window can be opened; beside them a key. */
export function ProgramRows({ orgId, programs, subs, onKey }: { orgId: string; programs?: Program[]; subs: Subscription[]; onKey: (offer: Offer, sub?: Subscription) => void }) {
  const [failed, setFailed] = useState<Record<string, string>>({})
  if (!programs) return <div className="grid h-24 place-items-center"><Loader2 className="h-4 w-4 animate-spin text-zinc-500" /></div>
  const open = (p: Program) => void api(`/api/orgs/${encodeURIComponent(orgId)}/programs/${p.engine}`, {}).then(() => setFailed({}), e => setFailed({ [p.engine]: (e as Error).message }))
  const line = 'flex items-center gap-1.5', good = (text: string) => <span className={`${line} text-emerald-300`}><Check className="h-3.5 w-3.5" />{text}</span>
  return <>{OFFERS.map(offer => {
    const p = programs.find(x => OF[x.engine] === offer.provider), keyed = subs.find(s => s.provider === offer.provider && s.kind === 'api' && s.secretName)
    if (!p && !offer.key) return null
    const window = p?.state === 'login' && p.open && !failed[p.engine]
    return <OfferRow key={offer.provider} offer={offer} sub={keyed} name={p ? ENGINES[p.engine] : undefined} canSignIn={false} brief={window} onPick={() => onKey(offer, keyed)}
      state={p?.state === 'ready' ? good(tr('ui.programs.ready')) : keyed ? good(tr('ui.onboarding.works_with_a_key')) : p && (failed[p.engine] ?? (p.state === 'login' ? tr('ui.programs.sign_in_needed') : tr('ui.programs.not_installed')))}
      below={p?.command && !window && !keyed && <Command text={p.command} />}>
      {window && <button type="button" onClick={() => open(p)} className={`${btnPrimary} shrink-0`}><SquareTerminal className="h-3.5 w-3.5" />{tr('ui.programs.open_terminal')}</button>}
    </OfferRow>
  })}</>
}

/**
 * Connecting an account: what, then signing in, then done, in one window. A plan's card appears once its sign-in is done. `start`: the engine is
 * picked already, in the onboarding's own list; with `sub`, that subscription is the one signed in to or given a key.
 */
export function AddSubscription({ orgId, start, onClose }: { orgId: string; start?: { offer: Offer; by: By; sub?: Subscription }; onClose: () => void }) {
  const [pick, setPick] = useState<{ offer: Offer; by: By; id: string; sub?: Subscription } | null>(() => start ? { ...start, id: start.sub?.id ?? uid() } : null)
  const [done, setDone] = useState(false), own = !!useMe()?.own
  const programs = usePrograms(orgId, own && !pick), subs = useLiveQuery(() => db.subscriptions.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  const drop = useCallback(() => { if (pick?.by === 'plan' && !done) dropSignIn(pick.id, pick.sub ? undefined : { orgId, provider: pick.offer.provider }) }, [pick, done, orgId])
  const choose = async (offer: Offer, by: By) => {
    // a card of this kind nobody has signed in to yet is the one he means: a second one beside it would stay empty
    const empty = by === 'plan' ? (await db.subscriptions.where('orgId').equals(orgId).sortBy('createdAt')).find(s => s.kind === 'plan' && s.provider === offer.provider && !s.configDir) : undefined
    setPick({ offer, by, id: empty?.id ?? uid(), sub: empty })
  }
  return (
    <AccountDialog title={!pick ? tr('ui.add_subscription.connect_account') : pick.by === 'key' ? pick.offer.key!.title : pick.offer.title} onClose={() => { drop(); onClose() }} onBack={pick && !start && !done ? () => { drop(); setPick(null) } : undefined}>
      {!pick ? <div className="space-y-2.5">{own ? <ProgramRows orgId={orgId} programs={programs} subs={subs} onKey={(offer, sub) => setPick({ offer, by: 'key', id: sub?.id ?? uid(), sub })} /> : OFFERS.map(o => <OfferRow key={o.provider} offer={o} onPick={by => void choose(o, by)} />)}</div>
        : done ? <Connected id={pick.id} onClose={onClose} />
        : pick.by === 'plan'
          ? <SignIn key={pick.id} id={pick.id} provider={pick.offer.provider} draft={pick.sub ? undefined : { orgId }} onDone={() => setDone(true)} />
          : <KeyForm orgId={orgId} id={pick.id} provider={pick.offer.provider} offer={pick.offer.key!} sub={pick.sub} onDone={() => setDone(true)} />}
    </AccountDialog>
  )
}

/** An API account: a key pasted here goes into «Секреты», or one that is there already is chosen. A `sub` moves to it, its agents stay bound to it; the key it had is replaced. */
function KeyForm({ orgId, id, provider, offer, sub, onDone }: { orgId: string; id: string; provider: Provider; offer: NonNullable<Offer['key']>; sub?: Subscription; onDone: () => void }) {
  const secrets = useLiveQuery(() => db.secrets.where('orgId').equals(orgId).toArray(), [orgId])
  const [chosen, setChosen] = useState<string>()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  if (!secrets) return null
  const NEW = ''
  const own = sub?.kind === 'api' ? sub.secretName : undefined
  const secret = chosen ?? (own ? NEW : undefined) ?? secrets.find(s => s.name === offer.secret && s.set)?.name ?? NEW
  const save = async () => {
    setBusy(true)
    let name = secret
    if (!name) {
      name = own ?? offer.secret
      for (let n = 2; !own && secrets.some(s => s.name === name && s.set); n++) name = `${offer.secret}_${n}`
      const have = secrets.find(s => s.name === name)
      if (have) await db.secrets.update(have.id, { value: key.trim() })
      else await db.secrets.add({ id: uid(), orgId, name, value: key.trim(), scope: 'org', note: tr('ui.add_subscription.key_2', { offerTitle: offer.title }), createdAt: Date.now() })
    }
    if (sub) await db.subscriptions.update(id, { kind: 'api', secretName: name, ...(own ? {} : { name: offer.title }) })
    else await db.subscriptions.add({ id, orgId, name: offer.title, provider, kind: 'api', models: fallbackModels(provider), secretName: name, createdAt: Date.now() })
    onDone()
  }
  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (secret || key.trim()) void save() }}>
      {secrets.length > 0 && <Select value={secret} onChange={setChosen}
        options={[{ value: NEW, label: tr('ui.add_subscription.new_key'), icon: <KeyRound className="h-3.5 w-3.5 shrink-0 text-zinc-400" /> }, ...secrets.map(s => ({ value: s.name, label: s.name, hint: s.set ? `…${s.tail ?? ''}` : tr('ui.add_subscription.no_value') }))]} />}
      {!secret && <input autoFocus type="password" aria-label={tr('ui.add_subscription.key_2', { offerTitle: offer.title })} autoComplete="off" spellCheck={false} placeholder={offer.hint} value={key} onChange={e => setKey(e.target.value)} className={`${input} font-mono`} />}
      <div className="px-1 text-xs leading-snug text-zinc-500">{tr('ui.add_subscription.the_key_is_kept_in')}</div>
      <div className="flex justify-end pt-1"><button disabled={busy || !secret && !key.trim()} className={btnPrimary}>{tr('ui.add_subscription.connect')}</button></div>
    </form>
  )
}
