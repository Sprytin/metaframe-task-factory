import { tr } from './i18n'
import { editDraft, useDraft } from './keep'
import { modelLabel } from './models'
import { isPerson, mentions, type Addressee, type Person } from './people'
import { Select } from './Select'
import { Face, nameOf } from './who'

/**
 * Under a message's field: who will answer it and on what model, known before it is sent, and a choice among the agents
 * that worked the task. `auto`: who takes it when
 * nobody is named or chosen. An «@имя» in the text wins; a choice then takes its place in the text.
 */
export function Whom({ spot, auto, crew, agents, people, who, me }: { spot: string; auto?: string; crew: string[]; agents: Array<{ name: string; model: string }>; people: Person[]; who: Addressee[]; me: string }) {
  const draft = useDraft(spot), named = mentions(draft.text, who).find(m => m.ref !== me)
  const to = named?.ref ?? draft.to ?? auto, model = (n: string) => { const a = agents.find(a => a.name === n); return a && modelLabel(a.model) }
  const list = to && !crew.includes(to) ? [...crew, to] : crew
  if (!list.length) return null
  const choose = (v: string) => editDraft(spot, d => named ? { ...d, text: `${d.text.slice(0, named.at)}@${nameOf(people, v)}${d.text.slice(named.end)}` } : { ...d, to: v })
  return <div data-whom className="flex h-7 min-w-0 max-w-full items-center gap-1 text-xs text-zinc-500">
    <span className="shrink-0">{to && !isPerson(to) ? tr('ui.whom.will_answer') : tr('ui.mention_box.to')}</span>
    <Select variant="plain" wide value={to} onChange={v => v && choose(v)} placeholder={tr('ui.select.choose')} className="min-w-0 !h-6 !px-1.5 !text-xs font-medium"
      mark={to && model(to) && <span className="shrink-0 font-normal text-zinc-500">{model(to)}</span>}
      options={list.map(n => ({ value: n, label: nameOf(people, n)!, hint: model(n), icon: <Face who={n} people={people} size={16} /> }))} />
  </div>
}
