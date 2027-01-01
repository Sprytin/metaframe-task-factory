import { tr } from './i18n'
import { useState } from 'react'
import { useLive as useLiveQuery } from './live'
import { Check, ChevronDown, ChevronUp, GripVertical, Pencil, Trash2, X } from 'lucide-react'
import { PROVIDERS, db, uid, type Pool, type Subscription } from './db'
import { ConfirmDialog, RowButton, RowMenu, Segmented, Stepper, Tile, input, itemCard, itemHint, itemName } from './ui'
import { Editable } from './Editable'
import { IconPicker } from './icons'
import { emojiIcon } from './emoji'
import { byOrder, useReorder } from './reorder'
import { ready, signedOut } from './limits'
import { partAgents } from './queue'
import { movedText, leftText } from './parting'

const STRATEGY: Record<Pool['strategy'], string> = { 'most-left': tr('ui.pools.evenly'), 'in-order': tr('shared.pm_tools.in_order') }

/** Smart pools as quiet rows; combining subscriptions happens in a popup. */
export function Pools({ orgId, editing, setEditing }: { orgId: string; editing: Pool | 'new' | null; setEditing: (p: Pool | 'new' | null) => void }) {
  const pools = (useLiveQuery(() => db.pools.where('orgId').equals(orgId).toArray(), [orgId]) ?? []).sort(byOrder)
  const [doomed, setDoomed] = useState<Pool | null>(null)
  const subs = useLiveQuery(() => db.subscriptions.where('orgId').equals(orgId).sortBy('createdAt'), [orgId]) ?? []
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  const secrets = useLiveQuery(() => db.secrets.where('orgId').equals(orgId).toArray(), [orgId]) ?? []
  const parting = (p: Pool) => {
    const { to, left } = partAgents(agents.filter(a => a.subscriptionId === p.id), subs, s => ready(s, secrets), p.members)
    return [leftText(left), movedText(to), tr('ui.pools.the_accounts_stay_only_the')].filter(Boolean).join(' ')
  }
  return (
    <>
      {pools.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3">
          {pools.map(p => {
            const members = p.members.flatMap(id => subs.find(s => s.id === id) ?? [])
            const used = agents.filter(a => a.subscriptionId === p.id).length
            const I = emojiIcon(p.icon ?? '🔀')
            return (
              <div key={p.id} onClick={() => setEditing(p)}
                className={`group relative flex cursor-default flex-col gap-3 ${itemCard} p-4 transition-colors hover:bg-white/[0.065]`}>
                <RowButton label={p.name} />
                <div className="flex items-center gap-3">
                  <span onClick={e => e.stopPropagation()}><IconPicker value={p.icon} onChange={k => db.pools.update(p.id, { icon: k })}><Tile color="" size={36} corner="lg"><I /></Tile></IconPicker></span>
                  <div className="min-w-0 flex-1">
                    <div className={`flex ${itemName}`}><Editable value={p.name} onOpen={() => setEditing(null)} onSave={n => db.pools.update(p.id, { name: n })} className="truncate" /></div>
                    <div className={`truncate ${itemHint}`}>{STRATEGY[p.strategy]}{' '}{tr('ui.pools.up_to')}{' '}{p.slots}{' '}{tr('ui.pools.at_once', { used: !!(used), used2: (used) ? used : '', used3: !!((used)) && !!(used === 1), used4: !!((used) && !(used === 1)) && !!(used <= 4) })}</div>
                  </div>
                  <RowMenu items={[
                    { label: tr('ui.account.change'), icon: <Pencil />, onClick: () => setEditing(p) },
                    { label: tr('ui.pools.delete_pool'), icon: <Trash2 />, danger: true, onClick: () => setDoomed(p) },
                  ]} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {members.map((s, i) => (
                    <span key={s.id} className="flex items-center gap-1.5 rounded-full bg-white/[0.07] px-2 py-0.5 text-xs text-zinc-300" title={signedOut(s) ? tr('shared.usage.the_account_is_not_signed') : undefined}>{p.strategy === 'in-order' ? <span className="tabular-nums text-zinc-500">{i + 1}</span> : <span className="h-1.5 w-1.5 rounded-full" style={{ background: PROVIDERS[s.provider].color }} />}<span className={signedOut(s) ? 'text-amber-300' : ''}>{s.name}</span></span>
                  ))}
                  {!members.length && <span className="text-xs text-zinc-500">{tr('ui.pools.add_accounts_to_the_pool')}</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {doomed && <ConfirmDialog title={tr('ui.pools.delete_pool_2', { doomedName: doomed.name })} action={tr('ui.agents.delete')} onClose={() => setDoomed(null)}
        text={parting(doomed)}
        onConfirm={() => db.pools.delete(doomed.id)} />}
      {editing && <PoolDialog orgId={orgId} pool={editing === 'new' ? null : editing} subs={subs} onClose={() => setEditing(null)} onDelete={p => { setEditing(null); setDoomed(p) }} />}
    </>
  )
}

const arrow = 'grid h-6 w-6 place-items-center rounded text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-100 disabled:opacity-25'

function PoolDialog({ orgId, pool, subs, onClose, onDelete }: { orgId: string; pool: Pool | null; subs: Subscription[]; onClose: () => void; onDelete: (p: Pool) => void }) {
  const [d, setD] = useState<Pool>(pool ?? { id: uid(), orgId, name: '', members: [], strategy: 'most-left', slots: 4, createdAt: Date.now() })
  const members = d.members.flatMap(id => subs.find(s => s.id === id) ?? []), rest = subs.filter(s => !d.members.includes(s.id))
  // an order means something only «По порядку»: putting the accounts in order turns it on
  const order = (ids: string[]) => setD(v => ({ ...v, members: ids, strategy: 'in-order' }))
  const move = (i: number, by: number) => { const ids = members.map(s => s.id); ids.splice(i + by, 0, ...ids.splice(i, 1)); order(ids) }
  const reorder = useReorder('pool-member', members, order)
  const toggle = (id: string) => setD(v => ({ ...v, members: v.members.includes(id) ? v.members.filter(x => x !== id) : [...v.members, id] }))
  const row = (s: Subscription, on: boolean) => <>
    <button onClick={() => toggle(s.id)} role="checkbox" aria-checked={on} className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left">
      <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${on ? 'border-violet-500 bg-violet-600 text-[#fff]' : 'border-zinc-600'}`}>{on && <Check className="h-3 w-3" />}</span>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: PROVIDERS[s.provider].color }} />
      <span className="min-w-0 flex-1 truncate">{s.name}</span>
      {signedOut(s) ? <span className="text-xs text-amber-300">{tr('ui.pools.not_signed_in')}</span> : s.usageAt && s.limit5h != null && <span className="text-xs text-zinc-500">{tr('ui.pools.left')}{' '}{s.limit5h}{tr('ui.pools.for_5_h')}</span>}
    </button>
  </>
  const save = async () => { await db.pools.put({ ...d, name: d.name.trim() || tr('shared.pm_tools.pool') }); onClose() }
  return (
    <div className="fixed inset-0 z-[90] !m-0 grid anim-fade place-items-center scrim p-4" onMouseDown={onClose}>
      <div className="w-full max-w-lg overflow-hidden rounded-2xl anim-pop bg-[var(--sheet)] shadow-2xl shadow-black/50 ring-[0.5px] ring-white/15" onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5">
          <div className="text-sm font-medium text-zinc-100">{pool ? tr('shared.pm_tools.pool') : tr('ui.pools.new_pool')}</div>
          <button onClick={onClose} className="rounded-md p-1 text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-5 p-5">
          <input autoFocus className={input} placeholder={tr('ui.pools.name_for_example_main')} value={d.name} onChange={e => setD({ ...d, name: e.target.value })} />

          <div>
            <div className="mb-1.5 text-xs text-zinc-500">{tr('ui.pools.which_subscriptions_to_combine')}</div>
            <div className="space-y-1">
              {members.map((s, i) => (
                <div key={s.id} {...reorder.props(s.id)} data-member={s.id} className={`group/row relative flex items-center gap-2 rounded-lg px-2 text-sm text-zinc-300 hover:bg-white/[0.07] ${reorder.dim(s.id)}`}>
                  {members.length > 1 && <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-zinc-600" />}
                  {d.strategy === 'in-order' && <span className="w-3 shrink-0 text-center text-xs tabular-nums text-zinc-500">{i + 1}</span>}
                  {row(s, true)}
                  {members.length > 1 && <span className="flex shrink-0">
                    <button disabled={!i} onClick={() => move(i, -1)} title={tr('ui.agents_at_once.move_up')} className={arrow}><ChevronUp className="h-3.5 w-3.5" /></button>
                    <button disabled={i === members.length - 1} onClick={() => move(i, 1)} title={tr('ui.agents_at_once.move_down')} className={arrow}><ChevronDown className="h-3.5 w-3.5" /></button>
                  </span>}
                  {reorder.line(s.id)}
                </div>
              ))}
              {rest.map(s => <div key={s.id} className="flex items-center rounded-lg px-2 text-sm text-zinc-300 hover:bg-white/[0.07]">{row(s, false)}</div>)}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs text-zinc-500">{tr('ui.pools.how_to_spread_runs_over')}</div>
            <Segmented value={d.strategy} onChange={v => setD({ ...d, strategy: v })}
              options={[['most-left', tr('ui.pools.evenly_2')], ['in-order', tr('ui.pools.in_order')]]} />
            <div className="mt-1.5 text-xs text-zinc-500">{d.strategy === 'in-order' ? tr('ui.pools.the_first_in_the_list') : tr('ui.pools.the_one_with_the_most')}</div>
          </div>

          <div>
            <div>
              <div className="mb-1.5 text-xs text-zinc-500">{tr('ui.pools.how_many_agents_at_once')}</div>
              <Stepper value={d.slots} onChange={(v: number) => setD({ ...d, slots: v })} />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between px-5 py-3">
          {pool ? <button onClick={() => onDelete(pool)} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-rose-400 hover:bg-rose-500/10"><Trash2 className="h-3.5 w-3.5" />{' '}{tr('ui.agents.delete')}</button> : <span />}
          <div className="flex gap-2">
            <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-200">{tr('ui.pm_chat.cancel')}</button>
            <button onClick={save} disabled={!d.name.trim()} className="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-medium text-[#fff] hover:bg-violet-500 disabled:opacity-40">{tr('ui.cycle_needs.save')}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
