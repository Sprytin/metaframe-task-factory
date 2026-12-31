import { tr } from './i18n'
import { useState, type MouseEvent } from 'react'
import { useLive as useLiveQuery } from './live'
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { db, uid, type Secret } from './db'
import { Select } from './Select'
import { ConfirmDialog, SectionHead, Tile, ToolbarItems, ToolbarPrimary, itemCard, itemHint, itemName } from './ui'
import { IconPicker } from './icons'
import { defaultSecretEmoji, emojiIcon } from './emoji'
import { Editable } from './Editable'
import { freeName } from './keys'
import { byOrder, saveOrder, useReorder } from './reorder'

const mask = (v: string) => v ? v.slice(0, 4) + '•'.repeat(Math.max(4, Math.min(20, v.length - 4))) : ''

export function Secrets({ orgId }: { orgId: string }) {
  const secrets = useLiveQuery(() => db.secrets.where('orgId').equals(orgId).toArray(), [orgId])?.sort(byOrder)
  const reorder = useReorder('secret', secrets ?? [], saveOrder(db.secrets))
  const [doomed, setDoomed] = useState<Secret | null>(null)
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId])
  const [shown, setShown] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const set = (id: string, patch: Partial<Secret>) => db.secrets.update(id, patch)
  const free = async (name: string, but?: string) => freeName(name, (await db.secrets.where('orgId').equals(orgId).toArray()).filter(s => s.id !== but).map(s => s.name), '_')
  const add = async (e: MouseEvent) => {
    if (e.detail > 1) return   // the second press of a double click
    await db.secrets.add({ id: uid(), orgId, name: await free('NEW_SECRET'), value: '', scope: 'org', createdAt: Date.now() })
  }
  const rename = async (s: Secret, to: string) => { const name = await free(to, s.id); if (name === s.name) return false; await set(s.id, { name }) }

  return (
    <div className="page-fill">
      <ToolbarItems><ToolbarPrimary onClick={add} icon={<Plus strokeWidth={2.5} />}>{tr('ui.secrets.new_secret')}</ToolbarPrimary></ToolbarItems>
      <SectionHead title={tr('ui.secrets.environment_variables')} hint={tr('ui.secrets.an_agent_gets_only_the')} />
      <div className={`overflow-hidden ${itemCard}`}>
        <table className="w-full text-sm max-sm:block">
          <thead className="max-sm:hidden border-b-[0.5px] border-white/10 text-xs text-zinc-500">
            <tr className="text-left">
              <th className="px-4 py-2.5 font-medium">{tr('ui.secrets.name')}</th>
              <th className="px-4 py-2.5 font-medium">{tr('ui.secrets.value')}</th>
              <th className="px-4 py-2.5 font-medium">{tr('ui.secrets.scope')}</th>
              <th className="px-4 py-2.5 font-medium">{tr('ui.secrets.agents_with_access')}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="max-sm:block divide-y-[0.5px] divide-white/10">
            {secrets?.map(s => {
              const who = agents?.filter(a => a.secrets?.includes(s.id)) ?? []
              return (
                <tr key={s.id} {...reorder.props(s.id)} className={`group relative max-sm:block max-sm:py-2 hover:bg-white/[0.04] ${reorder.dim(s.id)}`}>
                  <td className="relative px-4 py-2.5 max-sm:block max-sm:py-1 max-sm:pr-12">
                    {reorder.line(s.id)}
                    <div className="flex items-center gap-3">
                      {(() => { const I = emojiIcon(s.icon ?? defaultSecretEmoji(s.name)); return <IconPicker value={s.icon} onChange={k => set(s.id, { icon: k })}><Tile color="" size={36} corner="lg"><span className="grid place-items-center saturate-[.55] brightness-90"><I /></span></Tile></IconPicker> })()}
                      <div className="min-w-0 flex-1">
                        <Editable once value={s.name} label={tr('ui.secrets.secret_name')} clean={v => v.toUpperCase().replace(/[^A-Z0-9_]/g, '_')} onSave={n => rename(s, n)}
                          className={`block w-full truncate outline-none ${itemName}`} />
                        <input value={s.note ?? ''} placeholder={tr('ui.secrets.what_for')} aria-label={tr('ui.legal.what_for')} onChange={e => set(s.id, { note: e.target.value })}
                          className={`block w-full bg-transparent outline-none placeholder:text-zinc-600 ${itemHint}`} />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 max-sm:block max-sm:py-1">
                    <div className="flex items-center gap-1.5">
                      {(() => {
                        // the server never returns a value: a stored one is shown as dots and its tail
                        const sealed = !s.value && !!s.set && editing !== s.id
                        return <input value={sealed ? `••••••••${s.tail ?? ''}` : shown === s.id || editing === s.id ? s.value : mask(s.value)} placeholder={s.set ? tr('ui.secrets.new_value') : tr('ui.secrets.empty')}
                          readOnly={sealed ? true : editing !== s.id && shown !== s.id && !!s.value} title={tr('ui.secrets.the_value_is_kept_on')}
                          onClick={() => { if (!s.value) setEditing(s.id) }} onFocus={() => setEditing(s.id)} onBlur={() => setEditing(null)}
                          onChange={e => set(s.id, { value: e.target.value })}
                          className="w-56 max-sm:-ml-2 max-sm:min-w-0 max-sm:flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 font-mono text-xs text-zinc-400 outline-none focus:border-zinc-700" />
                      })()}
                      <button onClick={() => setShown(shown === s.id ? null : s.id)} title={shown === s.id ? tr('ui.secrets.hide') : tr('ui.secrets.show')} className="rounded p-1 text-zinc-600 hover:text-zinc-300">
                        {shown === s.id ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 max-sm:block max-sm:py-1">
                    <div className="w-36"><Select size="sm" value={s.scope} onChange={v => v && set(s.id, { scope: v as Secret['scope'] })}
                      options={[{ value: 'org', label: tr('ui.consent.organization') }, { value: 'project', label: tr('shared.enrich.project') }]} /></div>
                  </td>
                  <td className="px-4 py-2.5 max-sm:block max-sm:py-1">
                    <div className="flex flex-wrap gap-1">
                      {who.length > 0 && <span className="text-xs text-zinc-500 sm:hidden">{tr('ui.secrets.access')}</span>}
                      {who.length ? who.map(a => <span key={a.id} className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-xs text-zinc-300">{a.name}</span>)
                        : <span className="text-xs text-zinc-500">{tr('ui.secrets.not_given_to_any_agent')}</span>}
                    </div>
                  </td>
                  <td className="pr-3 max-sm:absolute max-sm:right-0 max-sm:top-2.5">
                    <button onClick={() => setDoomed(s)} title={tr('ui.secrets.delete_secret')} className="rounded-md p-1.5 text-zinc-500 opacity-0 hover:bg-rose-500/10 hover:text-rose-400 group-hover:opacity-100 max-sm:opacity-100">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {doomed && <ConfirmDialog title={tr('ui.secrets.delete_secret_2', { doomedName: doomed.name })} action={tr('ui.agents.delete')} onClose={() => setDoomed(null)}
        text={(() => { const who = agents?.filter(a => a.secrets?.includes(doomed.id)) ?? []; return who.length ? tr('ui.secrets.agents_will_lose_it_the', { who: who.map(a => a.name).join(', ') }) : tr('ui.secrets.the_value_cannot_be_restored') })()}
        onConfirm={async () => {
          await db.secrets.delete(doomed.id)
          for (const a of agents ?? []) if (a.secrets?.includes(doomed.id)) await db.agents.update(a.id, { secrets: a.secrets.filter(x => x !== doomed.id) })
        }} />}
    </div>
  )
}
