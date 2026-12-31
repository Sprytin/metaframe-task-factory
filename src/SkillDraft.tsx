import { tr } from './i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Sparkles, X } from 'lucide-react'
import { Markdown, MarkdownField } from './Markdown'
import { TokenCount } from './tokens'
import { draftSkillReal } from './ai'
import { useHelper } from './Helper'
import { btnPrimary } from './ui'
import { db, uid } from './db'
import { draftOf, dropDraft, editDraft } from './keep'

/**
 * A skill from plain words: you describe what the agent should be able to do,
 * the model drafts SKILL.md (name, when to use it, the instruction), you read it, edit it or ask the star beside it, then save.
 * The org's helper model writes it (assist kind «skill»); when it cannot answer, a template assembles the draft from your text and the sheet says «по шаблону».
 */
// i18n:off a skill's folder is named in Latin letters by the words that mean something, Russian ones too
const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya', ь: '', ъ: '' }
const STOP = new Set(['и', 'в', 'во', 'на', 'с', 'со', 'по', 'для', 'что', 'чтобы', 'как', 'не', 'из', 'за', 'раз', 'их', 'без', 'перед', 'а', 'к', 'о', 'об', 'у', 'это', 'то', 'же', 'бы', 'ли', 'или', 'надо', 'нужно', 'пусть', 'агент', 'агенту', 'the', 'and', 'for', 'that', 'with', 'agent', 'should'])
// i18n:on

function slug(text: string) {
  const all = text.toLowerCase().replace(/[^a-zа-яё0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w))   // i18n: Russian letters are spelled in Latin below
  // Latin words name it best (App Store → app-store); otherwise transliterate the first meaningful ones
  const latin = all.filter(w => /^[a-z0-9-]+$/.test(w))
  const words = (latin.length ? [...latin, ...all.filter(w => !latin.includes(w))] : all).slice(0, 3)
  return words.map(w => [...w].map(c => TR[c] ?? c).join('')).join('-').replace(/-+/g, '-').slice(0, 32) || 'new-skill'
}

function draftFrom(text: string): { name: string; description: string; body: string } {
  const clean = text.trim().replace(/\s+/g, ' ')
  const first = clean.split(/(?<=[.!?])\s|(?<=[。！？])/)[0].replace(/[.!?]$/, '')
  const name = slug(first)
  const description = first.length > 110 ? first.slice(0, 107) + '…' : first
  const steps = clean.split(/[.;。；]\s*|,\s*(?:потом|затем|и потом|then|and then)\s+/).map(s => s.trim()).filter(s => s.length > 3)   // i18n: where a sentence breaks
  // the steps in his words, plain lines: what a skill is here
  const body = (steps.length ? steps : [first]).map(s => `${s[0].toUpperCase() + s.slice(1).replace(/[.!?]$/, '')}.`).join('\n') + '\n'
  return { name, description, body }
}

export type NewSkill = { name: string; description: string; body: string }
/** Adds a skill to the organization and returns its name: steps and agents know a skill by name, so a taken one gets a number. */
export async function addSkill(orgId: string, d: Partial<NewSkill> = {}) {
  const id = uid(), want = d.name || 'new-skill', description = d.description ?? ''
  const taken = new Set((await db.skills.where('orgId').equals(orgId).toArray()).map(s => s.name))
  let name = want
  for (let n = 2; taken.has(name); n++) name = `${want}-${n}`
  const body = (d.body ?? `# ${name}\n\n`).replace(/^# (.*)/, (h, t) => t === want ? `# ${name}` : h)
  await db.skills.add({ id, orgId, name, description, createdAt: Date.now(), body: `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}` })
  return { id, name }
}

type Phase = { at: 'ask' } | { at: 'asking' } | { at: 'writing' } | { at: 'review' }

/** `place`: where its words wait over a reload (src/keep.ts), until it is saved or closed. `step`: the cycle's step the skill is made for; the model is told what that step must give and who works it. */
export function SkillDraft({ place, orgId, step, name = '', onSave: saved, onClose: closed }: {
  place: string; orgId?: string; step?: { title: string; prompt?: string; agent?: string }; name?: string; onSave: (s: Partial<NewSkill>) => void; onClose: () => void
}) {
  const [was] = useState(() => draftOf(place))
  const [text, setText] = useState(was.text)
  const [title, setTitle] = useState(name || was.title || '')
  const [phase, setPhase] = useState<Phase>({ at: was.skill ? 'review' : 'ask' })
  const [d, setD] = useState(was.skill ?? { name: '', description: '', body: '' })
  const [shown, setShown] = useState(0)
  const [edit, setEdit] = useState(false)
  const made = phase.at === 'writing' || phase.at === 'review', gone = useRef(false)
  useEffect(() => { if (!gone.current) editDraft(place, () => ({ text, title, skill: made ? d : undefined })) }, [place, text, title, made, d])
  const drop = useCallback(() => { gone.current = true; dropDraft(place) }, [place])
  const onClose = useCallback(() => { drop(); closed() }, [drop, closed])
  const onSave = (s: Partial<NewSkill>) => { drop(); saved(s) }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const [note, setNote] = useState('')
  // each draft is a text of its own for the star: nothing asked for the last one comes to this one
  const [spot, setSpot] = useState('')
  const setBody = (body: string) => setD(x => ({ ...x, body }))
  const helper = useHelper({ orgId, field: 'skill', spot, value: d.body, onChange: setBody, at: {} })
  const write = async () => {
    setPhase({ at: 'asking' }); setEdit(false); setNote(''); setSpot(`skill_draft:${uid()}`)
    const about = step && tr('ui.skill_draft.a_skill_for_the_cycle', { stepTitle: step.title, agent: !!(step.agent), agent2: (step.agent) ? step.agent : '', prompt: !!(step.prompt?.trim()), prompt2: (step.prompt?.trim()) ? step.prompt.trim() : '' })
    const next = await draftSkillReal(orgId, title, about ? text + about.slice(0, Math.max(0, 4000 - text.length)) : text, () => {
      const t = draftFrom(text)
      if (title.trim()) t.name = slug(title)
      return t
    })
    if (next.fallback) setNote(next.fallback)
    setD({ name: next.name, description: next.description, body: next.body }); setShown(0); setPhase({ at: 'writing' })
  }
  // type the instruction out the way a model streams it
  useEffect(() => {
    if (phase.at !== 'writing') return
    if (shown >= d.body.length) { setPhase({ at: 'review' }); return }
    const t = setTimeout(() => setShown(n => Math.min(d.body.length, n + 14)), 16)
    return () => clearTimeout(t)
  }, [phase, shown, d.body.length])
  const file = `---\nname: ${d.name}\ndescription: ${d.description}\n---\n\n${d.body}`

  // at the top of the page: over a step's panel, and no key or press in it reaches the cycle under it (nokey)
  return createPortal(
    <div className="nokey fixed inset-0 z-[90] grid grid-cols-[minmax(0,760px)] anim-fade place-items-start justify-center scrim dialog-inset" onMouseDown={onClose}>
      <div className="flex max-h-[84vh] w-[760px] max-w-full flex-col overflow-hidden rounded-2xl anim-pop bg-[var(--sheet)] shadow-2xl shadow-black/60 ring-[0.5px] ring-white/15"
        onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center gap-2.5 px-5 pb-1 pt-4">
          {made && <button onClick={() => setPhase({ at: 'ask' })} title={tr('ui.skill_draft.back_to_the_description')} className="-ml-1 grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"><ArrowLeft className="h-4 w-4" /></button>}
          <Sparkles className="h-4 w-4 text-violet-400" />
          <span className="text-base font-semibold text-zinc-50">{phase.at === 'ask' || phase.at === 'asking' ? tr('ui.skill_draft.new_skill') : `/${d.name}`}</span>
          {step && <span className="min-w-0 truncate text-sm text-zinc-500">{step.title}</span>}
          <button onClick={onClose} className="ml-auto grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-white/10 hover:text-zinc-100"><X className="h-4 w-4" /></button>
        </div>

        {phase.at === 'ask' || phase.at === 'asking' ? (
          // a full sheet like New Task, not a small box
          <div className="px-5 pb-5 pt-2">
            <input value={title} onChange={e => setTitle(e.target.value)} placeholder={tr('ui.app.name')}
              className="h-8 w-full bg-transparent text-xl font-semibold leading-8 text-zinc-50 outline-none placeholder:text-zinc-600" />
            <div className="mt-3"><MarkdownField value={text} onChange={setText} autoFocus minRows={12} placeholder={tr('ui.skill_draft.what_should_the_agent_be')} /></div>
            <div className="mt-5 flex items-center gap-3">
              <button onClick={() => onSave(title.trim() ? { name: slug(title) } : {})} className="text-sm text-zinc-500 hover:text-zinc-200">{tr('ui.skill_draft.empty_skill')}</button>
              <button onClick={() => void write()} disabled={!text.trim() || phase.at === 'asking'} className={`${btnPrimary} ml-auto`}>{phase.at === 'asking' ? tr('ui.new_cycle.building') : tr('ui.skill_draft.build')}</button>
            </div>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
              <div className="mt-1 text-sm text-zinc-400">{d.description}{note && <span title={note} className="ml-2 text-xs text-zinc-600">{tr('ui.skill_draft.from_a_template')}</span>}</div>
              <div className="mt-4 rounded-xl bg-white/[0.03] ring-[0.5px] ring-white/[0.08]">
                <div className="flex items-center gap-3 px-4 py-2 text-xs text-zinc-500">
                  <span className="flex-1 font-mono">skills/{d.name}/SKILL.md</span>
                  {phase.at === 'review' && !helper.offer && <button onClick={() => setEdit(v => !v)} className="text-zinc-400 hover:text-zinc-100">{edit ? tr('ui.agent_stats.done') : tr('ui.skill_draft.edit')}</button>}
                  <TokenCount text={file} />
                </div>
                {helper.offer ?? <>{edit ? (
                  <textarea value={d.body} onChange={e => setBody(e.target.value)} rows={18} spellCheck={false}
                    className="w-full resize-none bg-transparent px-4 py-3 font-mono text-xs leading-5 text-zinc-200 outline-none" />
                ) : (
                  <div className="px-4 py-3"><Markdown text={phase.at === 'writing' ? d.body.slice(0, shown) + ' ▍' : d.body} /></div>
                )}
                <div className="flex min-h-8 justify-end px-1.5 pb-1.5">{phase.at === 'review' && helper.star}</div></>}
              </div>
            </div>
            <div className="flex justify-end px-5 py-3">
              <button onClick={() => onSave(d)} disabled={phase.at === 'writing'} className={btnPrimary}>{tr('ui.cycle_needs.save')}</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
