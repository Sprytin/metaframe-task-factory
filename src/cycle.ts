/**
 * The one rule block the runner adds to every agent's own prompt, shared by the server (server/runner.ts) and the
 * agent's context view (src/AgentContext.tsx), so both show the same words.
 *
 * - The task is in the first message, and the step's final reply is its thread comment.
 * - The task moves on by itself. Another step, or a wait for a person, is the last line of the same reply. It used to be
 *   a tool call (task_move) whose result only said the task would move later: a second model turn for nothing (seen live
 *   2026-12-12: a one-line question took two turns).
 * - The reply is one or two short sentences for a person and has no other prescribed shape (with no number of words in the rule the replies came out twice as long). What the next step needs (checks, what to look at, the
 *   way back) is in the commits, which server/handoff.ts hands over, and in the run's log. No report file goes with it: the rule that sent details to a file
 *   made agents attach long .md reports nobody reads. A file the work made still goes;
 *   a text one only if a person asked: the server does not block it, a person may want one (2026-12-17).
 *   An agent's role or a skill a person wrote may prescribe a long report; this wins. A call is told the same (`CALL_END`).
 */
import { quoted, tr } from './i18n.ts'
const SHORT = () => 
  tr('prompts.cycle.if_a_check_failed_or')
export const HANDOFF = () => 
  tr('prompts.cycle.your_last_answer_goes_to', { SHORT: SHORT() })

/**
 * How much of a step a task needs, and when to ask (seen once: a one-line fix got a spec file and a
 * 182-line test, and of two questions one was answered and the other guessed, so the wrong window was built). What is a
 * person's to decide: the look, money, data and what cannot be undone.
 */
export const MEASURE = () => 
  tr('prompts.cycle.match_the_effort_to_the')

/** Every call sends the whole context again, so a run costs by how many it makes: a tenth fewer is about 3% of the money. */
export const THRIFT = () => 
  tr('prompts.cycle.make_independent_tool_calls_together')

/** Everything an agent does is in its run's audit: no claude, codex or other agent started on the side. */
export const VISIBLE = () => 
  tr('prompts.cycle.do_not_run_other_agents')

/** The task's checklist in the first message of a session: whoever starts anew goes on from the first open item. */
export const checklistPart = (list?: Array<{ text: string; done?: boolean }>) => list?.length
  ? tr('prompts.cycle.task_checklist_continue_from_the', { list: list.map(i => `- [${i.done ? 'x' : ' '}] ${i.text}`).join('\n') }) : ''

/** In the message that brings a person's answer: a question left open that decides what is built is asked once more. */
export const ANSWERED = () => 
  tr('prompts.cycle.check_the_answer_against_your')

/** What a large session at rest is summed up by, while its cache is warm. */
export const COMPACT = () => tr('prompts.cycle.compact_this_is_a_working')

/** A large session gone cold, or one left in an account that ran out, is not continued (server/handoff.ts): the same agent starts anew with what is written down. */
export const COLD = () => 
  tr('prompts.cycle.you_have_already_worked_on')

/** A step with a session of its own starts with this and the branch (server/handoff.ts `briefPart`). */
export const BRIEF = () => tr('prompts.cycle.the_work_before_this_step')

const CODE_LINE = () => tr('prompts.cycle.write_repository_path_or_address')
const ASK_CODE = () => tr('prompts.cycle.if_several_fit_and_the')

/**
 * A task whose code nobody knows yet is a normal state:
 * the agent finds it and names it, the server makes the checkout and the step starts there (`correctRepo`).
 * `known`: what the organization's other tasks are about.
 */
export const findCode = (project: string, dir: string, known: string[], earlier: string[], not?: string[]) =>
  tr('prompts.cycle.the_code_of_the_task', { dir, project, CODELINE: CODE_LINE(), ASKCODE: ASK_CODE(), knownLength: !!(known.length), known: (known.length) ? known.join(', ') : '', notLength: !!(not?.length), not: (not?.length) ? not.join(tr('prompts.cycle.or')) : '', earlierLength: !!(earlier.length), earlier: (earlier.length) ? earlier.join('; ') : '' })

/**
 * The task's code and the way to another one. Taken by default (`open`), the agent itself says when the task is about
 * other code; once someone has named it, only a person's word changes it. There is no form for a path.
 */
export const wrongCode = (repo?: string, open?: { known: string[] }) =>
  repo && open
    ? tr('prompts.cycle.the_tasks_code_it_was', { repo, knownLength: !!(open.known.length), known: (open.known.length) ? open.known.join(', ') : '', CODELINE: CODE_LINE(), ASKCODE: ASK_CODE() })
    : tr('prompts.cycle.if_the_person_says_in', { repo: !!(repo), repo2: (repo) ? repo : '', CODELINE: CODE_LINE() })

/**
 * Where a step goes when it ends: said in the step's message, since the system prompt is the same for every step.
 * `look`: the person's step that finished work may go to instead of the end (src/steps.ts `lookAfter`); the agent decides.
 * `accept`: the person's last step that finished work always passes (`acceptance`).
 */
export const stepEnd = (nextTitle: string, look?: string, accept?: string) =>
  tr('prompts.cycle.then_the_task_goes_to', { nextTitle, accept: !!(accept), accept2: (accept) ? accept : '', look: !!(look), look2: (look) ? look : '', NOTEXT: (look) ? NO_TEXT() : '', NOTHING: (look) ? NOTHING() : '' })

/** What a hand-off to «Посмотреть» says when there is no picture or video to give. */
export const NOTHING = () => tr('prompts.cycle.nothing_to_show')
/** Text is not shown as a picture */
const NO_TEXT = () => tr('prompts.cycle.do_not_take_pictures_of')
export const NOTHING_SAID = /показать\s+нечего|нечего\s+показ|nothing\s+to\s+(?:show|look)/iu   // i18n: the marks and quotes agents write
/** The agent's next message, when it handed work to «Посмотреть» with neither a picture nor a video nor «Показать нечего». */
export const SHOW = () => tr('prompts.cycle.you_handed_the_task_to', { NOTEXT: NO_TEXT(), NOTHING: NOTHING() })

/** The route a reply ends with, and the reply without it. `wait`: the agent asked a person; `look`: it is done, and what a person should look at; `step`: an id or a title; `repo`: the code the task is about. */
export function takeRoute(reply: string): { text: string; route?: Route; repo?: string } {
  let route: Route | undefined, repo: string | undefined
  // a mark is written in the language of the agent's prompt: Russian or English (locales/<language>/prompts.json)
  const text = reply.replace(/^[ \t>*_`]*\[\[\s*(?:репозиторий|repository)\s*:\s*([^\]]+?)\s*\]\][ \t.*_`]*$/gimu, (_m, r: string) => { repo = r; return '' }).replace(/^[ \t>*_`]*\[\[\s*(?:(жду ответа|waiting for answer)[^\]]*|(?:посмотреть|look)\s*:\s*([^\]]+?)|(?:шаг|step)\s*:\s*([^\]]+?))\s*\]\][ \t.*_`]*$/gimu, (_m, wait: string | undefined, look: string | undefined, step: string | undefined) => {   // i18n: the marks and quotes agents write
    route = wait ? { wait: true } : look ? { look: look.replace(/\s+/g, ' ').slice(0, 200) } : { step: step!.replace(/^[«“"'`<]+|[»”"'`>]+$/g, '').trim() }   // i18n: the marks and quotes agents write
    return ''
  })
  return route || repo ? { text: text.replace(/\n{3,}/g, '\n\n').trim(), ...(route ? { route } : {}), ...(repo ? { repo } : {}) } : { text: reply.trim() }
}

type Route = { wait: true } | { look: string } | { step: string }

/**
 * How an agent gives its task to another one, said with the list of them (`agents_list`), so only who asks pays for it.
 * Whom to choose is a skill's, a person edits it; nothing here prefers anyone.
 */
export const givePart = (was?: { agent: string; level?: string; person?: boolean }) => was?.person
  ? tr('prompts.cycle.a_person_assigned_your_task', { agent: was.agent })
  : tr('prompts.cycle.to_hand_your_task_to', { was: !!(was), agent: (was) ? was.agent : '', level: !!((was)) && !!(was.level), level2: (was) && (was.level) ? was.level : '' })

/** The executor an answer names for its task. */
export type Named = { agent: string; level?: string; why?: string; hint?: string }
/** The executor a reply names, and the reply without that line; one inside a code block, fenced or indented, is only an example. */
export function takePick(reply: string): { text: string; named?: Named } {
  let last: string | undefined
  const text = reply.replace(/^(?: {4}|\t).*$|^[ \t>*+\-\d.)]*(`{3,}|~{3,})(?:[^\n]*?\1|[\s\S]*?(?:^[ \t>]*\1|$(?![\s\S])))|^[ \t>*_`]*\[\[\s*(?:исполнитель|assignee)\s*:([^\n]+?)\]\][ \t.*_`]*$/gimu, (all, _fence, said?: string) => { if (!said) return all; last = said; return '' })   // i18n: the marks and quotes agents write
  if (!last) return { text: reply }
  const hint = /;\s*(?:подсказка|hint)\s*:\s*(.+)$/iu.exec(last), head = hint ? last.slice(0, hint.index) : last, clean = (s?: string) => s?.replace(/^[\s«“"'`<]+|[\s»”"'`>]+$/g, '') || undefined   // i18n: the marks and quotes agents write
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), named: { agent: clean(head.split(';')[0]) ?? '', why: clean(/;\s*(?:почему|why)\s*:\s*(.+)$/iu.exec(head)?.[1])?.slice(0, 160), level: clean(/;\s*(?:уровень|level)\s*:\s*([^;]+)/iu.exec(head)?.[1])?.toLowerCase(), hint: clean(hint?.[1])?.slice(0, 600) } }   // i18n: the marks and quotes agents write
}

/** The lines `[[файл: путь]]` of a reply, and the reply without them; one inside a code block is only an example. */
export function takeFileLines(reply: string): { text: string; paths: string[] } {
  const paths: string[] = []
  const text = reply.replace(/```[\s\S]*?```|^[ \t>*_`-]*\[\[\s*(?:файл|file)\s*:\s*([^\]\n]+?)\s*\]\][ \t.*_`]*$/gimu, (all, p?: string) => { if (!p) return all; paths.push(p.replace(/^[«“"'`<]+|[»”"'`>]+$/g, '')); return '' })   // i18n: the marks and quotes agents write
  return paths.length ? { text: text.replace(/\n{3,}/g, '\n\n').trim(), paths } : { text: reply, paths }
}

/** A question of a reply as it stands in the thread: what a person answers with one press. `good`: the answer the agent advises; `file`, `files`: ids of the message's own files. */
export type Ask = { text: string; many?: true; options: Array<{ text: string; good?: true; file?: string }>; files?: string[] }
/**
 * The lines `[[вопрос: текст | ответ* | ответ (картинка.png)]]` of a reply, and the reply with each said in plain words, for
 * the thread and for agents that read it. Files are named here by their names: an answer's in brackets, a question's by the
 * `[[файл: …]]` lines right under it; `askFiles` puts ids in their place once they are taken.
 */
export function takeAsks(reply: string): { text: string; asks: Ask[] } {
  const asks: Ask[] = []
  const text = reply.replace(/```[\s\S]*?```|^[ \t>*_`-]*\[\[\s*(?:вопрос|question)\s*(\+?)\s*:\s*([^\n]+?)\s*\]\][ \t.*_`]*$((?:\s*^[ \t>*_`-]*\[\[\s*(?:файл|file)\s*:[^\n]+$)*)/gimu, (all, many: string | undefined, said: string | undefined, under = '') => {   // i18n: the marks and quotes agents write
    if (!said) return all
    const [q, ...rest] = said.split('|').map(x => x.trim())
    const options = rest.filter(Boolean).map(x => {
      const good = /\*+\s*(?=$|\([^()]*\)$)/.test(x), [, name, file] = /^(.*?)\s*(?:\(([^()]+\.\w{2,5})\))?$/.exec(x.replace(/\*+/g, '').trim())!
      return { text: name || file, ...(good ? { good: true as const } : {}), ...(file ? { file } : {}) }
    })
    const files = takeFileLines(under).paths.map(baseName)
    asks.push({ text: q.replace(/\*+/g, ''), ...(many ? { many: true as const } : {}), options, ...(files.length ? { files } : {}) })
    return `\n**${asks.at(-1)!.text}**${options.length ? `\n\n${options.map(o => o.text).join(' · ')}` : ''}\n${under}`
  })
  return asks.length ? { text: text.replace(/\n{3,}/g, '\n\n').trim(), asks } : { text: reply, asks }
}
export const baseName = (path: string) => path.split('/').at(-1)!
/** The questions with the files that did come: `ids` by name. One that did not come stays a plain answer. */
export const askFiles = (asks: Ask[], ids: Map<string, string>): Ask[] => asks.map(({ files, options, ...a }) => {
  const own = [...new Set((files ?? []).flatMap(f => ids.get(f) ?? []))]
  return onePicture({ ...a, options: options.map(({ file, ...o }) => ({ ...o, ...(file && ids.has(file) ? { file: ids.get(file) } : {}) })), ...(own.length ? { files: own } : {}) })
})
/**
 * Each picture once: an answer's picture that is the question's, or that another answer has too, is not the
 * answer's own; it goes to the question, shown once above the answers.
 */
export function onePicture(a: Ask): Ask {
  const count = new Map<string, number>()
  for (const o of a.options) if (o.file) count.set(o.file, (count.get(o.file) ?? 0) + 1)
  const shared = (f?: string) => !!f && (a.files?.includes(f) || count.get(f)! > 1)
  if (!a.options.some(o => shared(o.file))) return a
  const files = [...new Set([...a.files ?? [], ...a.options.flatMap(o => shared(o.file) ? [o.file!] : [])])]
  return { ...a, options: a.options.map(({ file, ...o }) => shared(file) ? o : { ...o, file }), files }
}

/** Prompts and skills written when a step was chosen with the task_move tool: the same sentence with the last line instead. */
// i18n:off a repair of prompts written in Russian before the marks
export const routeText = (s: string) => s
  .replace(/(?:вызови\s+)?task_move\s+в этот же шаг/gu, 'закончи ответ строкой [[жду ответа]]')
  .replace(/(?:через\s+)?task_move\s+в\s+«Завершено»/gu, 'последней строкой [[шаг: done]]')
  .replace(/(?:вызови\s+)?task_move\s+(?=на\s|в\s+«)/gu, 'последней строкой [[шаг: <id>]] ')
// i18n:on

/**
 * The rules the runner adds to the agent's own prompt. They name the cycle, its steps and what each is for, and nothing of one task or step, so an
 * agent's system prompt is the same text for every task of the cycle and the engine's prompt cache serves it across
 * tasks; the task, the step, its skill, where it goes next and the run's limits come in the step's message.
 */
export const cycleRules = (flowName: string, steps: Array<[id: string, title: string, about?: string]> | string) =>
  tr('prompts.cycle.cycle_you_work_on_tasks', { flowName, steps: typeof steps === 'string' ? steps : steps.map(([id, t, about]) => `${id} ${quoted(t)}${about?.trim() ? ` (${about.replace(/\s+/g, ' ').trim().slice(0, 160)})` : ''}`).join(', '), MEASURE: MEASURE(), THRIFT: THRIFT(), VISIBLE: VISIBLE(), HANDOFF: HANDOFF() })

/**
 * The agent's skills in its system prompt: name and description only (Anthropic's progressive disclosure). The step's
 * own skill comes whole in the step's message; any other is loaded with skill_get when the work calls for it.
 */
export const skillIndex = (skills: Array<{ name: string; description?: string }>) => skills.length
  ? tr('prompts.cycle.skills_the_steps_skill_comes', { skills: skills.map(s => `- ${s.name}: ${s.description?.trim() || tr('shared.cycle_draft.no_description')}`).join('\n') })
  : ''

/** A skill's text without its frontmatter: its name and description are in the index already. */
export const skillText = (body: string) => body.replace(/^---\n[\s\S]*?\n---\n+/, '').trim()

/** A skill's description: the field, or the frontmatter line of an older doc. */
export const skillAbout = (s: { description?: string; body?: string }) => s.description?.trim() || /^description:\s*(.+)$/m.exec(s.body ?? '')?.[1]?.trim() || ''

/**
 * The run's limits, shown to the agent: an agent that sees its budget plans to it . Limits that are not set are not mentioned.
 */
export const limitsLine = (l: { maxTurns?: number; budgetUsd?: number; timeoutMin?: number }) => {
  const parts = [l.maxTurns ? tr('prompts.cycle.maxturns_turn_turns', { maxTurns: l.maxTurns }) : '', l.budgetUsd ? `$${l.budgetUsd}` : '', l.timeoutMin ? tr('prompts.cycle.min', { timeoutMin: l.timeoutMin }) : ''].filter(Boolean)
  return parts.length ? limitsText(parts.join(', ')) : ''
}
export const limitsText = (parts: string) => tr('prompts.cycle.limits_of_this_run_if', { parts })

/** A call is not a step: the agent answers and leaves the task where it is, unless it is asked to redo the work or the person agrees on their own step (`callBlock`). */
export const CALL_END = () => tr('prompts.cycle.answer_the_message_below_your', { SHORT: SHORT() })
/** `redo`: the step the work goes back to, where nobody works the task now; `judge`: the called one is a checker, it only advises;
 * `go`: the task stands on a person's step, and their word takes it on as the button does, but where only the `button` may. */
export interface Go { id: string; title: string; about?: string; button: string; only?: boolean }
export const callBlock = (tid: string, step: string, { redo, judge, go }: { redo?: { id: string; title: string; agent: string }; judge?: boolean; go?: Go } = {}) =>
  tr('prompts.cycle.you_were_called_in_the', { tid, step, CALLEND: CALL_END(), judge: !!(judge), redo: !!(!redo), go: !!((!redo)) && !!(go), judge2: !!(!(!redo)) && !!(judge), agent: !(!redo) && (judge) ? redo.agent : '', redoId: !(!redo) ? redo.id : '', redoTitle: !(!redo) ? redo.title : '', go2: !!(!go), step2: !(!go) ? step : '', about: !(!go) ? go.about ? ` (${go.about})` : '' : '', only: !!(!(!go)) && !!(go.only), goTitle: !(!go) && (go.only) ? go.title : '', button: !(!go) && (go.only) ? go.button : '', goId: !(!go) && !(go.only) ? go.id : '', goTitle2: !(!go) && !(go.only) ? go.title : '', button2: !(!go) && !(go.only) ? go.button : '', redo2: !!(redo || go) })

/** Put first in an answer that named a step the task did not go to or said it goes there (`unsaid`): what it says is then what happened. */
export const stays = (step: string, go?: Go) => tr('shared.cycle.the_task_stayed_on', { step, go: !!(go), goTitle: (go) ? go.title : '', button: (go) ? go.button : '' })

// i18n:off Russian answers alone promise to pass the task on in so many words
const SENDS = '(?:передаю|передаём|передаем|передал[аи]?|передан[ао]?|перевожу|переводим|перев[её]л[аи]?|переведен[ао]?|отправляю|отправляем|отправил[аи]?|отправлен[ао]?|двигаю|двигаем|с?двинул[аи]?)'
const GOES = '(?:уходит|ушла|пошла|переходит|перешла)', STARTS = '(?:запускаю|запускаем|запустил[аи]?|начинаю|начинаем|выпускаю|выпускаем|публикую|публикуем)'
/** An answer without the words that say the task goes on to `go`: for a task that stayed, whatever the agent was told.
 * Only the clause goes, and only a plain one: `stays` stands over the answer anyway, and what else the agent says must not be lost. */
export function unsaid(text: string, go: Go): string {
  const name = /[\p{L}\d]{3,}/u.exec(go.title.toLowerCase())?.[0] ?? '', stem = `${name.length > 4 ? name.slice(0, -2) : name}[\\p{L}\\d]*`
  const has = (re: string) => new RegExp(`(?<![\\p{L}\\d])(?:${re})(?![\\p{L}\\d])`, 'iu'), end = '[»"]?\\s*[.!]*$'
  const to = `(?:на|в) (?:шаг )?[«"]?${stem}`, on = 'дальше|далее'
  const claims = [
    has(`${SENDS} (?:[\\p{L}\\d]+ ){0,2}${to}`), has(`${to}[»"]? ${SENDS}`), has(`задач[ауи] (?:[\\p{L}\\d]+ )?${GOES} (?:${to}|${on})`), has(`задача (?:уже |теперь )?${to}${end}`),
    has(`${SENDS} (?:задачу )?(?:${on})${end}`), has(`(?:задач[ауи] (?:уже |теперь )?${SENDS}|${SENDS} задачу)${end}`), has(`${STARTS} [«"]?${stem}${end}`), new RegExp(`^\\s*(?=${stem})${STARTS}(?: задачу)?\\s*[.!]*$`, 'iu'),
  ]
  let cut = false
  const left = text.replace(/[^.!?\n]+[.!?]*/gu, s => {
    // a question, a refusal, what waits for something and another's words in quotes are no claim
    if (/\?$/.test(s) || /нажм|нажат/iu.test(s) || has(`если|когда|после|не (?:задачу )?${SENDS}`).test(s) || new RegExp(`«[^»]*(?:${SENDS}|${GOES}|${STARTS})`, 'iu').test(s)) return s
    const parts = s.split(new RegExp(`(?<=[,;:])|(?= [—–-] )|(?= и (?:задачу )?${SENDS})`, 'iu')), kept = parts.filter(c => !claims.some(re => re.test(c.replace(/[,;:]$/, ''))))
    if (kept.length === parts.length) return s
    cut = true
    const rest = kept.join('').replace(/^[\s—–-]+|[\s,;:.!—–-]+$/gu, '')
    return rest && /^\s*/.exec(s)![0] + rest[0]!.toUpperCase() + rest.slice(1) + (/[.!]+$/.exec(s)?.[0] ?? '')
  })
  return cut ? left.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : text
}
// i18n:on
