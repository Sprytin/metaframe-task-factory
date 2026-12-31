import { said, tr } from './i18n'
import { useState } from 'react'
import { Check, KeyRound, Loader2, Plug, Smartphone } from 'lucide-react'
import { useLive as useLiveQuery } from './live'
import { db, grant, uid, type Connector } from './db'
import { granted, has, type Have, type Need } from './draft'
import { draftConnector, PmOver } from './PmChat'
import { connectOnServer } from './McpPage'
import { btnPrimary, btnSecondary, input } from './ui'

/**
 * What a drafted cycle needs and the organization does not have: one row, one button each,
 * in the new-cycle sheet.
 */
export const useHave = (orgId?: string): Have | undefined => useLiveQuery(async () => {
  const of = (t: 'connectors' | 'secrets' | 'agents') => db[t].where('orgId').equals(orgId ?? '').toArray()
  return { connectors: await of('connectors'), secrets: await of('secrets'), agents: await of('agents') } as Have
}, [orgId])

const ICON = { connector: Plug, secret: KeyRound, outside: Smartphone }

/** `onNeed`: the need changed (done on the person's side, or its connector got another name). `draft`: no cycle yet, an access that is there is opened to its agent when the cycle is created. */
export function NeedRows({ orgId, needs, have, draft, onNeed }: { orgId: string; needs: Need[]; have: Have; draft?: boolean; onNeed: (was: Need, now: Need) => Promise<void> | void }) {
  const [adding, setAdding] = useState(false)
  const [typing, setTyping] = useState<Need | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const key = (n: Need) => `${n.kind}:${n.name}:${n.agent ?? ''}`
  const open = (n: Need) => draft ? undefined : grant(orgId, n)

  const connect = async (n: Need, id: string) => {
    setBusy(key(n)); setErrors(x => ({ ...x, [key(n)]: '' }))
    const bad = await connectOnServer(id)
    setBusy(''); if (bad) setErrors(x => ({ ...x, [key(n)]: bad }))
  }
  const save = async (n: Need) => {
    const v = value.trim(); if (!v) return
    const old = have.secrets.find(s => s.name === n.name)
    if (old) await db.secrets.update(old.id, { value: v })
    else await db.secrets.add({ id: uid(), orgId, name: n.name, value: v, scope: 'org', note: n.title, createdAt: Date.now() })
    setValue(''); setTyping(null)
    await open(n)
  }

  return (
    <>
      {needs.map(n => {
        const I = ICON[n.kind], there = has(n, have), opened = granted(n, have), known = have.connectors.find(c => c.name === n.name) as Connector | undefined, bad = errors[key(n)] || (n.kind === 'connector' && known?.status === 'error' ? said(known.error) : '')
        const ok = there && (opened || draft)
        return (
          <div key={key(n)} data-need={n.name} className="px-3 py-2.5">
            <div className="flex items-start gap-3">
              <I className={`mt-0.5 h-4 w-4 shrink-0 ${ok ? 'text-emerald-300' : 'text-amber-300'}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm text-zinc-100">{n.title}</div>
                <div className="mt-0.5 text-xs leading-snug text-zinc-400">{n.why}</div>
                {bad && !ok && <div className="mt-1 break-words text-xs text-rose-300">{bad}</div>}
              </div>
              {ok ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                : busy === key(n) ? <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin text-zinc-400" />
                : there ? <button onClick={() => void grant(orgId, n)} className={`${btnSecondary} shrink-0`}>{tr('ui.account.open')}{' '}{n.agent}</button>
                : n.kind === 'outside' ? <button onClick={() => void onNeed(n, { ...n, done: true })} className={`${btnSecondary} shrink-0`}>{tr('ui.cycle_needs.done')}</button>
                : n.kind === 'secret' ? typing !== n && <button onClick={() => { setTyping(n); setValue('') }} className={`${btnSecondary} shrink-0`}>{tr('ui.cycle_needs.add_key')}</button>
                : <button onClick={() => known ? void connect(n, known.id) : (draftConnector(orgId, `${n.name}: ${n.why}`), setAdding(true))} className={`${btnSecondary} shrink-0`}>{known ? tr('ui.cycle_needs.repeat') : tr('ui.add_subscription.connect')}</button>}
            </div>
            {typing === n && !ok && <form className="mt-2 flex gap-2 pl-7" onSubmit={e => { e.preventDefault(); void save(n) }}>
              <input autoFocus type="password" autoComplete="off" value={value} onChange={e => setValue(e.target.value)} placeholder={n.name} aria-label={n.title} className={`${input} min-w-0 font-mono text-sm`} />
              <button disabled={!value.trim()} className={`${btnPrimary} shrink-0`}>{tr('ui.cycle_needs.save')}</button>
            </form>}
          </div>
        )
      })}
      {adding && <PmOver orgId={orgId} onClose={() => setAdding(false)} />}
    </>
  )
}
