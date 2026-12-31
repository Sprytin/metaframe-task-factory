import { tr } from './i18n'
import { useState } from 'react'
import { MarkdownField } from './Markdown'
import { useHelper } from './Helper'
import { useLive as useLiveQuery } from './live'
import { ChevronLeft, Copy, Plus, Trash2 } from 'lucide-react'
import { db, renameWorker, uid } from './db'
import { Editable } from './Editable'
import { catalogItem, ConfirmDialog, RowMenu, Segmented, SectionHead, Tile, ToolbarItems, iconBtn } from './ui'
import { McpPage } from './McpPage'
import { IconPicker, skillGlyph } from './icons'
import { byOrder, saveOrder, useReorder } from './reorder'
import { SkillDraft, addSkill, type NewSkill } from './SkillDraft'

/**
 * One tab for what agents know and what they can call: skills, and tools (built-in and MCP servers), each opening to show what is inside.
 */
export function SkillsAndTools({ orgId, tools }: { orgId: string; tools?: boolean }) {
  const [t, setT] = useState<'skills' | 'tools'>(() => tools ? 'tools' : (localStorage.getItem('skillsTab') as 'tools' | null) ?? 'skills')
  const setTab = (v: 'skills' | 'tools') => { localStorage.setItem('skillsTab', v); setT(v) }
  return <>
    <ToolbarItems lead><div className="w-56 max-sm:w-40"><Segmented size="sm" value={t} onChange={setTab} options={[['skills', tr('ui.agent_context.skills')], ['tools', tr('ui.mcp_page.connectors')]]} /></div></ToolbarItems>
    {t === 'tools' ? <McpPage orgId={orgId} /> : <Skills orgId={orgId} />}
  </>
}

/** A skill's name is also its folder's. */
const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')

/** Org-level skills. Under the hood each one is a folder skills/<name>/SKILL.md (see db.ts). */
export function Skills({ orgId }: { orgId: string }) {
  const skills = useLiveQuery(() => db.skills.where('orgId').equals(orgId).toArray().then(l => l.sort(byOrder)), [orgId])
  const agents = useLiveQuery(() => db.agents.where('orgId').equals(orgId).toArray(), [orgId])
  const [selId, setSelId] = useState<string | null>(null)
  const skill = skills?.find(s => s.id === selId) ?? skills?.[0]

  const whenHelper = useHelper({ orgId, field: 'skill_when', spot: `skill_when:${skill?.id}`, value: skill?.description ?? '', onChange: v => void (skill && db.skills.update(skill.id, { description: v })), at: { skillId: skill?.id } })
  const bodyHelper = useHelper({ orgId, field: 'skill', spot: `skill:${skill?.id}`, value: skill?.body ?? '', onChange: v => void (skill && db.skills.update(skill.id, { body: v })), at: { skillId: skill?.id } })

  const [drafting, setDrafting] = useState(false)
  const add = async (d: Partial<NewSkill>) => { setDrafting(false); setSelId((await addSkill(orgId, d)).id) }
  const reorder = useReorder('skill', skills ?? [], saveOrder(db.skills))
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null)
  const duplicate = async (id: string) => { const s = skills?.find(x => x.id === id); if (!s) return; const c = { ...s, id: uid(), name: `${s.name}-copy`, createdAt: Date.now(), order: (s.order ?? 0) + 0.5 }; await db.skills.add(c); setSelId(c.id) }
  const usedBy = (name: string) => agents?.filter(a => a.skills.includes(name)).map(a => a.name) ?? []

  return (
    <div className="flex h-full">
      {/* on a phone one at a time, as «Агенты»: the list, then the skill with a way back */}
      <div className={`w-72 shrink-0 overflow-y-auto px-3 py-3 max-sm:w-full ${selId ? 'max-sm:hidden' : ''}`}>
        <button onClick={() => setDrafting(true)} className="mb-3 flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-violet-400 hover:bg-violet-500/10">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-violet-500/15"><Plus className="h-3.5 w-3.5" strokeWidth={2.5} /></span>{' '}{tr('ui.skill_draft.new_skill')}
        </button>
        <div className="space-y-1">
          {skills?.map(s => { const SIcon = skillGlyph(s); return (
            <div key={s.id} className="group relative">
              <button onClick={() => setSelId(s.id)} {...reorder.props(s.id)}
                className={`relative ${catalogItem} items-start !pr-11 ${reorder.dim(s.id)} ${s.id === skill?.id ? 'bg-white/10' : 'group-hover:bg-white/[0.05]'}`}>
                {reorder.line(s.id)}
                <Tile color="#bf5af2" size={30}><SIcon /></Tile>
                <div className="min-w-0 flex-1">
                  <Editable value={s.name} to={`skill:${s.id}`} clean={slug} onSave={n => renameWorker('skill', orgId, s.id, n)} className="block truncate text-sm font-medium text-zinc-100" />
                  <div className="mt-1 line-clamp-2 text-xs leading-[17px] text-zinc-500">{s.description || tr('shared.cycle_draft.no_description')}</div>
                </div>
              </button>
              <RowMenu className="absolute right-2.5 top-2.5" items={[
                { label: tr('ui.agents.duplicate'), icon: <Copy />, onClick: () => duplicate(s.id) },
                { label: tr('ui.skills.delete_skill'), icon: <Trash2 />, danger: true, onClick: () => setDoomed({ id: s.id, name: s.name }) },
              ]} />
            </div>
          ) })}
        </div>
      </div>

      <div className={`relative min-w-0 flex-1 overflow-y-auto ${selId ? '' : 'max-sm:hidden'}`}>
        <button onClick={() => setSelId(null)} className="ml-3 mt-3 flex h-7 items-center gap-1 rounded-lg bg-white/[0.06] pl-1.5 pr-2.5 text-sm font-medium text-zinc-100 sm:hidden"><ChevronLeft className="h-4 w-4" />{tr('ui.agent_context.skills')}</button>
        {skill && (
          <div key={skill.id} className="page-read space-y-5">
            {/* the same head as an agent's page: a 48 px tile, the name and the description beside it, so switching
                «Агенты» ↔ «Скиллы» keeps everything in place */}
            <div className="flex items-center gap-4">
              {(() => { const SI = skillGlyph(skill); return (
                <IconPicker value={skill.icon} color="#bf5af2" onChange={k => db.skills.update(skill.id, { icon: k })}><Tile color="#bf5af2" size={48}><SI /></Tile></IconPicker>
              ) })()}
              <div className="min-w-0 flex-1">
                <Editable once id={`skill:${skill.id}`} value={skill.name} clean={slug} onSave={n => renameWorker('skill', orgId, skill.id, n)} label={tr('ui.skills.skill_name')}
                  className="-mx-1 block truncate px-1 text-xl font-semibold leading-7 text-zinc-50" />
                {whenHelper.offer ?? <div className="-mx-1 flex items-end gap-2 rounded-lg hover:bg-white/[0.03] focus-within:bg-white/[0.05]">
                  <input value={skill.description} placeholder={tr('ui.skills.when_the_agent_should_take')}
                    onChange={e => db.skills.update(skill.id, { description: e.target.value })}
                    className="h-[26px] min-w-0 flex-1 bg-transparent px-1 text-sm text-zinc-400 outline-none placeholder:text-zinc-600" />
                  {whenHelper.star}
                </div>}
              </div>
              <button onClick={() => setDoomed({ id: skill.id, name: skill.name })} title={tr('ui.skills.delete_skill')} className={iconBtn}><Trash2 className="h-4 w-4" /></button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              {tr('ui.skills.used_by')}
              {usedBy(skill.name).length
                ? usedBy(skill.name).map(a => <span key={a} className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-xs text-zinc-300">{a}</span>)
                : <span className="text-zinc-600">{tr('ui.skills.nobody')}</span>}
            </div>

            <section>
              <SectionHead title={tr('ui.skills.instruction_for_the_agent')} />
              {bodyHelper.offer ?? <MarkdownField value={skill.body} saved={() => db.skills.get(skill.id).then(s => s?.body)} onChange={v => db.skills.update(skill.id, { body: v })} minRows={20} label={tr('ui.skills.skill_text')} action={bodyHelper.star} />}
            </section>
          </div>
        )}
      </div>
      {drafting && <SkillDraft place={`skill:${orgId}`} orgId={orgId} onSave={add} onClose={() => setDrafting(false)} />}
      {doomed && <ConfirmDialog title={tr('ui.skills.delete_skill_2', { doomedName: doomed.name })} action={tr('ui.agents.delete')} onClose={() => setDoomed(null)}
        text={usedBy(doomed.name).length ? tr('ui.skills.used_by_it_will_disappear', { doomedName: usedBy(doomed.name).join(', ') }) : tr('ui.skills.nobody_uses_it')}
        onConfirm={async () => { await db.skills.delete(doomed.id); if (selId === doomed.id) setSelId(null) }} />}
    </div>
  )
}
