import { isNamed, tr } from './i18n'
import { useRef, useState } from 'react'
import { EmojiPicker, defaultAgentEmoji, defaultSkillEmoji, emojiIcon, isEmoji } from './emoji'
import {
  BadgePercent, Bot, Brain, Briefcase, Bug, ClipboardCheck, Code2, Eye, FileText, FlaskConical, Hammer, Inbox,
  LineChart, ListTodo, Megaphone, MessagesSquare, PenTool, Rocket, Search, ShieldCheck, Sparkles, Target, Trash, UserRound,
  Wand2, Workflow, Wrench, type LucideIcon,
} from 'lucide-react'

/**
 * Glyphs that say what a thing is, so no two different things share one picture
 *.
 * A step or agent can pick its glyph; otherwise it is guessed from its name and skill.
 */
export const GLYPHS: Record<string, { icon: LucideIcon; label: string }> = {
  inbox: { icon: Inbox, label: tr('shared.cycle_draft.inbox') },
  todo: { icon: ListTodo, label: tr('ui.icons.queue') },
  build: { icon: Hammer, label: tr('templates.cycle_templates.work') },
  code: { icon: Code2, label: tr('ui.markdown.code') },
  spec: { icon: FileText, label: tr('ui.icons.spec') },
  design: { icon: PenTool, label: tr('ui.icons.design') },
  test: { icon: FlaskConical, label: tr('ui.icons.tests') },
  check: { icon: ShieldCheck, label: tr('templates.promo.review') },
  review: { icon: ClipboardCheck, label: tr('templates.icons.code_review') },
  ship: { icon: Rocket, label: tr('templates.promo.release') },
  research: { icon: Search, label: tr('templates.cycle_templates.research') },
  talk: { icon: MessagesSquare, label: tr('ui.icons.interview') },
  price: { icon: BadgePercent, label: tr('ui.icons.price') },
  growth: { icon: LineChart, label: tr('ui.icons.metrics') },
  market: { icon: Megaphone, label: tr('ui.icons.marketing') },
  goal: { icon: Target, label: tr('templates.cycle_templates.goal') },
  bug: { icon: Bug, label: tr('ui.icons.bugs') },
  clean: { icon: Trash, label: tr('templates.cycle_templates.cleaning') },
  refactor: { icon: Wand2, label: tr('templates.cycle_templates.refactoring') },
  ops: { icon: Wrench, label: tr('ui.icons.service') },
  think: { icon: Brain, label: tr('ui.icons.analysis') },
  human: { icon: UserRound, label: tr('ui.task_panel.person') },
  eye: { icon: Eye, label: tr('templates.icons.take_a_look') },
  agent: { icon: Bot, label: tr('shared.pm_tools.agent') },
  skill: { icon: Sparkles, label: tr('shared.pm_tools.skill') },
}

const RULES: Array<[RegExp, string]> = [
  [/вход|input|inbox/i, 'inbox'], [/к работе|todo|очеред|backlog/i, 'todo'], [/провер|check|qa/i, 'check'],   // i18n: people name these themselves
  [/ревью|review/i, 'review'], [/готов|done|ship|выпуск|выкат|деплой|release/i, 'ship'], [/спек|spec/i, 'spec'],   // i18n: people name these themselves
  [/дизайн|design|ui/i, 'design'], [/тест|test/i, 'test'], [/ресёрч|ресерч|research|рынок|рынк/i, 'research'],   // i18n: people name these themselves
  [/интервью|клиент|customer|interview/i, 'talk'], [/оффер|цен|pricing|price/i, 'price'], [/метрик|аналит|cohort|ab-/i, 'growth'],   // i18n: people name these themselves
  [/маркет|запуск|launch|onboard/i, 'market'], [/баг|bug|fix|инцидент/i, 'bug'], [/рефактор|refactor/i, 'refactor'],   // i18n: people name these themselves
  [/мусор|уборк|gc|clean|чистк/i, 'clean'], [/сервис|ops|cron/i, 'ops'], [/в работе|progress|разраб|dev|mvp|build/i, 'build'],   // i18n: people name these themselves
  [/код|code/i, 'code'], [/цель|goal|okr/i, 'goal'], [/стратег|анализ|think|plan/i, 'think'],   // i18n: people name these themselves
]

/** The steps of our own templates, named in the reader's language whichever it is: the rules above know only two. */
const OURS = { todo: 'templates.new_project.to_do', build: 'templates.task_marks.in_progress', check: 'templates.promo.review', review: 'templates.icons.code_review', test: 'templates.new_project.testing', ship: 'templates.promo.release' }

/** Best glyph key for a name (and optional skill). */
export function guessGlyph(...texts: Array<string | undefined>): string | undefined {
  const s = texts.filter(Boolean).join(' ')
  return RULES.find(([re]) => re.test(s))?.[1] ?? Object.entries(OURS).find(([, name]) => isNamed(name, texts[0]))?.[0]
}

export const glyph = (key: string | undefined, fallback: LucideIcon): LucideIcon => isEmoji(key) ? emojiIcon(key!) : (key && GLYPHS[key]?.icon) || fallback

/** Cycle icon for the sidebar: development, service, business… */
export function flowIcon(f: { name: string; icon?: string }): LucideIcon {
  if (isEmoji(f.icon)) return emojiIcon(f.icon!)
  if (f.icon && GLYPHS[f.icon]) return GLYPHS[f.icon].icon
  const n = f.name.toLowerCase()
  if (/сервис|service/.test(n)) return Wrench   // i18n: people name these themselves
  if (/бизнес|business|запуск/.test(n)) return Briefcase   // i18n: people name these themselves
  if (/разраб|dev/.test(n)) return Code2   // i18n: people name these themselves
  if (/маркет/.test(n)) return Megaphone   // i18n: people name these themselves
  if (/исслед|research/.test(n)) return Search   // i18n: people name these themselves
  return Workflow
}

/**
 * Agent icon: the emoji the user picked, else a default emoji by role or name (a reviewer is not a developer).
 * Places that know only the agent's name (canvas, board) look its pick up in a map the app keeps current.
 */
let agentIcons: Record<string, string | undefined> = {}
export const setAgentIcons = (m: Record<string, string | undefined>) => { agentIcons = m }
let skillIcons: Record<string, string | undefined> = {}
export const setSkillIcons = (m: Record<string, string | undefined>) => { skillIcons = m }
/** Skill icon by «/name» or name: the user's emoji, else a default emoji by what the skill does. */
export function skillGlyph(s: { name: string; description?: string; icon?: string }): LucideIcon {
  const name = s.name.replace(/^\//, '')
  const icon = s.icon ?? skillIcons[name]
  if (isEmoji(icon)) return emojiIcon(icon!)
  return emojiIcon(defaultSkillEmoji(name, s.description ?? ''))
}

export function agentEmoji(a: { name: string; role?: string; icon?: string }): string {
  const icon = a.icon ?? agentIcons[a.name]
  return isEmoji(icon) ? icon! : defaultAgentEmoji(a.name, a.role ?? '')
}
export const agentGlyph = (a: { name: string; role?: string; icon?: string }): LucideIcon => emojiIcon(agentEmoji(a))

/** Click the icon to pick an emoji for it, as in Slack. */
export function IconPicker({ value, onChange, children }: { value?: string; color?: string; onChange: (k: string | undefined) => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={btn} type="button" title={tr('ui.app.change_icon')} onClick={e => { e.stopPropagation(); setOpen(o => !o) }} className="shrink-0 rounded-lg ring-violet-500/70 hover:ring-2">{children}</button>
      {open && <EmojiPicker anchor={btn} value={value} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  )
}

/** The same picker at any anchor, e.g. a row a menu was opened from. */
export function IconGrid({ anchor, value, onChange, onClose }: {
  anchor: React.RefObject<HTMLElement | null> | DOMRect; value?: string; color?: string; onChange: (k: string | undefined) => void; onClose: () => void
}) {
  return <EmojiPicker anchor={anchor} value={value} onChange={onChange} onClose={onClose} />
}
