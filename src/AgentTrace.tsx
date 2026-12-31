import { date, num, said, tr } from './i18n'
import { SHEET } from './ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowLeft, Bot, Brain, Check, Copy, MessageSquare, Settings2, SquarePlus, Terminal, User, Wrench } from 'lucide-react'
import type { Agent, StageNode, Task } from './db'
import { agentGlyph } from './icons'
import { LEVEL_NAMES, levelOf } from './models'
import { Atom, fmtMin, fmtPrice, fmtTokens, fmtWeek, weekHint, workStats } from './taskui'
import { useCounter } from './tokens'
import { ledger, outcome, type Block, type Entry, type Excused, type Kind, type Ledger, type Session, type Turn } from './sessions'

/**
 * The audit of a task's agent work.
 * - A session is one agent's model session, opened when the task comes into its work. It records what the agent was given:
 *   model, thinking, permissions, environment, system prompt, the tools, MCP servers and skills it could use.
 * - Every turn is one model call: what came in (the task, tool results) and what went out (thinking, text, tool calls),
 *   with tokens, cache, time and cost.
 * - A resumed session continues the same record under a divider per step; a fresh session is a new record beside it.
 *   The server keeps a run per step: src/sessions.ts puts the runs of one session together and counts its context.
 * The shape follows a real session transcript so live sessions can fill it; the prototype generates it from the task.
 */
export type Run = Session

const FILES: Array<[RegExp, string, string]> = [
  [/google|вход|логин|auth/i, 'src/auth/google.ts', 'signInWithGoogle'],   // i18n: words of a task in any language
  [/pdf|экспорт|отч[её]т/i, 'src/reports/export-pdf.ts', 'exportReport'],   // i18n: words of a task in any language
  [/оплат|ios|платеж/i, 'src/payments/ios-checkout.ts', 'confirmPurchase'],   // i18n: words of a task in any language
  [/тем|theme/i, 'src/settings/theme.tsx', 'ThemeToggle'],   // i18n: words of a task in any language
  [/поиск|search/i, 'src/search/query.ts', 'searchTasks'],   // i18n: words of a task in any language
]
const fileOf = (t: Task) => FILES.find(([re]) => re.test(t.title)) ?? [/./, `src/features/task-${t.key}.ts`, 'handle'] as const

// i18n:off the demo organization: a made-up log of a sample task
function worker(t: Task, a: { name: string; prompt: string }, skill: string | undefined, fail: boolean): Array<[Block[], Block[]]> {
  const [, file, fn] = fileOf(t)
  const test = file.replace(/\.tsx?$/, '.test.ts')
  const turns: Array<[Block[], Block[]]> = [
    [[
      { kind: 'system', body: `${a.prompt || `Ты ${a.name}: делаешь задачи разработки в репозитории проекта.`}\n\nСкилл: ${skill ?? 'нет'}\nОкружение: сервер MetaFrame, ветка task-${t.key}\nИнструменты: Read, Grep, Edit, Bash` },
      { kind: 'user', body: `Задача MF-${t.key}: ${t.title}\n\n${(t.description ?? 'Описание не задано.').slice(0, 600)}` },
    ], [
      { kind: 'thinking', body: `Сначала найду, где живёт ${fn}, и посмотрю, как он сейчас устроен.` },
      { kind: 'call', tool: 'Grep', body: `{ "pattern": "${fn}", "path": "src" }` },
    ]],
    [[{ kind: 'result', tool: 'Grep', ok: true, body: `${file}:14: export async function ${fn}(input) {\n${file}:52:   return ${fn}Legacy(input)\nsrc/app/routes.ts:31: import { ${fn} } from '../${file.slice(4).replace(/\.tsx?$/, '')}'` }],
     [{ kind: 'call', tool: 'Read', body: `{ "file_path": "${file}", "offset": 1, "limit": 80 }` }]],
    [[{ kind: 'result', tool: 'Read', ok: true, body: `  12  import { client } from '../lib/client'\n  13\n  14  export async function ${fn}(input) {\n  15    const res = await client.post('/v1/${fn}', input)\n  16    if (!res.ok) return null\n  17    return res.data\n  18  }` }],
     [{ kind: 'thinking', body: 'Ошибка глотается: при неудаче возвращается null, и интерфейс молчит. Нужно пробросить понятную ошибку и покрыть тестом.' },
      { kind: 'call', tool: 'Edit', body: `${file}\n- if (!res.ok) return null\n+ if (!res.ok) throw new TaskError('${fn}', res.status, res.error)` }]],
    [[{ kind: 'result', tool: 'Edit', ok: true, body: 'Файл изменён: 1 строка заменена.' }],
     [{ kind: 'call', tool: 'Bash', body: `npm test -- ${test}` }]],
  ]
  if (fail) turns.push(
    [[{ kind: 'result', tool: 'Bash', ok: false, body: `FAIL ${test}\n  ✕ shows an error when the server refuses (14 ms)\n    Expected: "Не удалось войти"\n    Received: undefined\n\nTests: 1 failed, 6 passed` }],
     [{ kind: 'thinking', body: 'Тест ждёт текст ошибки в интерфейсе. Добавлю сообщение по коду ответа.' },
      { kind: 'call', tool: 'Edit', body: `${file}\n+ const MESSAGES = { 401: 'Не удалось войти', 429: 'Слишком много попыток' }` }]],
    [[{ kind: 'result', tool: 'Edit', ok: true, body: 'Файл изменён: 1 строка добавлена.' }],
     [{ kind: 'call', tool: 'Bash', body: `npm test -- ${test}` }]],
  )
  turns.push(
    [[{ kind: 'result', tool: 'Bash', ok: true, body: `PASS ${test}\nTests: 7 passed, 7 total\nTime: 2.1 s` }],
     [{ kind: 'call', tool: 'Bash', body: `git commit -am "MF-${t.key}: ${t.title}" && gh pr create --fill` }]],
    [[{ kind: 'result', tool: 'Bash', ok: true, body: `[task-${t.key} 4e1c2a9] MF-${t.key}: ${t.title}\n 2 files changed, 18 insertions(+), 3 deletions(-)\nhttps://git.local/app/pull/${100 + t.key * 7}` }],
     [{ kind: 'text', body: `Готово: ${fn} больше не глотает ошибку, человек видит понятное сообщение. Тесты зелёные (7 из 7). PR #${100 + t.key * 7} — на проверку.` }]],
  )
  return turns
}

function checker(t: Task, a: { name: string; prompt: string }, skill: string | undefined, returned: boolean): Array<[Block[], Block[]]> {
  const [, file] = fileOf(t)
  const pr = 100 + t.key * 7
  return [
    [[{ kind: 'system', body: `${a.prompt || `Ты ${a.name}: независимо проверяешь чужую работу. Не правишь код сам.`}\n\nСкилл: ${skill ?? 'check'}` },
      { kind: 'user', body: `Проверь MF-${t.key}: ${t.title}\nPR #${pr}` }],
     [{ kind: 'call', tool: 'Bash', body: `gh pr diff ${pr}` }]],
    [[{ kind: 'result', tool: 'Bash', ok: true, body: `--- a/${file}\n+++ b/${file}\n@@ -15,3 +15,4 @@\n-    if (!res.ok) return null\n+    if (!res.ok) throw new TaskError(...)` }],
     [{ kind: 'call', tool: 'Bash', body: 'npm test && npm run lint' }]],
    [[{ kind: 'result', tool: 'Bash', ok: true, body: 'Tests: 7 passed\nLint: 0 problems' }],
     [{ kind: 'thinking', body: returned ? 'Тесты проходят, но нет проверки на повторную попытку после 429.' : 'Изменение узкое, тесты и линт чистые, сценарий из задачи покрыт.' },
      { kind: 'text', body: returned ? 'Возвращаю: нет обработки 429 (слишком много попыток). Добавь тест и сообщение.' : 'Проверено: тесты 7/7, линт чистый, сценарий из задачи работает. Можно дальше.' }]],
  ]
}

function fixup(t: Task, note: string): Array<[Block[], Block[]]> {
  const [, file] = fileOf(t)
  return [
    [[{ kind: 'user', body: `Вернули с проверки:\n${note}` }],
     [{ kind: 'thinking', body: 'Добавлю обработку 429 и тест на неё.' }, { kind: 'call', tool: 'Edit', body: `${file}\n+ if (res.status === 429) throw new TaskError('rate', 429, 'Слишком много попыток')` }]],
    [[{ kind: 'result', tool: 'Edit', ok: true, body: 'Файл изменён: 1 строка добавлена.' }], [{ kind: 'call', tool: 'Bash', body: 'npm test' }]],
    [[{ kind: 'result', tool: 'Bash', ok: true, body: 'Tests: 8 passed, 8 total' }], [{ kind: 'text', body: 'Поправил: 429 обрабатывается, тест добавлен (8 из 8). Обновил PR.' }]],
  ]
}

function seeded(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return () => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return (h >>> 8) / 2 ** 24 } }

const PERM: Record<string, string> = { 'read-only': 'Только чтение', ask: 'Спрашивает', auto: 'Авто', bypass: 'Без ограничений' }
const RETURN_NOTE = 'Нет обработки 429 (слишком много попыток). Добавь тест и сообщение.'

export function buildRuns(task: Task, steps: StageNode[], agents: Agent[]): Session[] {
  const idx = task.stepId === 'done' ? steps.length : steps.findIndex(s => s.id === task.stepId)
  const r = seeded(`${task.key}-${task.title}`)
  let at = task.createdAt + 60_000
  const out: Session[] = []
  const sid = () => Math.floor(r() * 0xffffff).toString(16).padStart(6, '0')
  const toTurns = (pairs: Array<[Block[], Block[]]>, from: number, entry: number, live: boolean, ctx0: number): Turn[] => {
    let ctx = ctx0
    return pairs.map(([input, output], n) => {
      const add = input.reduce((m, b) => m + Math.ceil(b.body.length / 3.2), 0)
      const outTok = output.reduce((m, b) => m + Math.ceil(b.body.length / 3.2), 0) + Math.round(r() * 120)
      const cached = from + n === 0 ? 0 : ctx
      ctx += add + outTok
      const ms = 1200 + Math.round(r() * 5200)
      at += ms + 400
      const inTok = cached + add
      const now = live && n === pairs.length - 1   // the turn in flight: input sent, output not back yet
      return { n: from + n + 1, entry, at, ms, inTok, cached, outTok: now ? 0 : outTok, usd: (inTok - cached) * 3e-6 + cached * 0.3e-6 + (now ? 0 : outTok * 15e-6), input, output: now ? [] : output, live: now }
    })
  }
  const open = (s: StageNode, why: string, pairs: Array<[Block[], Block[]]>, live: boolean, after?: string): Session => {
    const a = agents.find(x => x.name === s.data.agent)
    const config = {
      model: a?.model ?? '', thinking: LEVEL_NAMES[levelOf(a?.model ?? '', a?.thinking) ?? 'medium'], permissions: PERM[a?.permissions ?? 'ask'],
      environment: 'Сервер MetaFrame', lifetime: a?.lifetime === 'static' ? 'Одна на всё' : s.data.fresh ? 'Новая сессия' : 'Одна на задачу',
      systemPrompt: (pairs[0][0].find(b => b.kind === 'system')?.body ?? ''),
      ...(a && !a.tools ? { whole: true } : {}), tools: (a?.tools ?? ['Read', 'Edit', 'Bash', 'Grep']).filter(t => !a?.contextOff?.includes(`tool:${t}`)), mcp: a?.mcp ?? [], off: a?.contextOff ?? [], skills: [...new Set([s.data.skill, ...(a?.skills ?? [])].filter(Boolean) as string[])],
    }
    const entryAt = at
    const turns = toTurns(pairs, 0, 0, live, 2400 + Math.round(r() * 1200))
    at += 4 * 60_000
    return { id: sid(), agent: s.data.agent!, step: s.data.title, status: live ? 'running' : 'ok', after, config, entries: [{ at: entryAt, why }], turns }
  }
  const work = steps.slice(0, idx + 1).filter(s => s.data.agent && s.data.kind !== 'end')
  let lastWorker: Session | null = null, lastWorkerStep: StageNode | null = null
  for (const s of work) {
    const live = s.id === task.stepId && task.state === 'running'
    const isCheck = /провер|ревью|check|review/i.test(s.data.title + (s.data.skill ?? ''))
    const who = { name: s.data.agent!, prompt: agents.find(x => x.name === s.data.agent)?.systemPrompt ?? '' }
    if (!isCheck) {
      let pairs = worker(task, who, s.data.skill, r() < 0.5)
      if (live) pairs = pairs.slice(0, 2 + Math.floor(r() * (pairs.length - 2)))
      lastWorker = open(s, `Задача пришла на шаг «${s.data.title}»`, pairs, live); lastWorkerStep = s
      out.push(lastWorker); continue
    }
    const returned = !live && lastWorker && task.key % 3 === 0
    const check = open(s, `Задача пришла на шаг «${s.data.title}»`, checker(task, who, s.data.skill, !!returned), live && !returned)
    if (!returned) { out.push(check); continue }
    check.status = 'returned'; out.push(check)
    // the task goes back to the worker: the same session resumes, or a fresh one opens beside the old
    const w = lastWorker!, ws = lastWorkerStep!
    const resume = agents.find(x => x.name === w.agent)?.lifetime === 'static' || task.key % 2 === 1
    if (resume) {
      const ctx = w.turns.reduce((m, t) => m + t.inTok - t.cached + t.outTok, 0) + 2400
      w.entries.push({ at, why: 'Вернули с проверки, сессия продолжена' })
      w.turns.push(...toTurns(fixup(task, RETURN_NOTE), w.turns.length, w.entries.length - 1, false, ctx))
    } else {
      const first = worker(task, { name: w.agent, prompt: '' }, ws.data.skill, false)[0]
      const pairs: Array<[Block[], Block[]]> = [[[...first[0], { kind: 'user', body: `Вернули с проверки:\n${RETURN_NOTE}` }], fixup(task, RETURN_NOTE)[0][1]], ...fixup(task, RETURN_NOTE).slice(1)]
      out.push(open(ws, 'Вернули с проверки, новая сессия', pairs, false, w.id))
    }
    out.push(open(s, 'Повторная проверка', checker(task, who, s.data.skill, false), live))
  }
  // the audit adds up to what the task card says it cost: scale the generated tokens and dollars to the task's totals
  const sum = out.flatMap(x => x.turns)
  const usd = sum.reduce((m, t) => m + t.usd, 0), tok = sum.reduce((m, t) => m + t.inTok + t.outTok, 0)
  const ws = workStats(task)
  const ms = sum.reduce((m, t) => m + t.ms, 0)
  const ku = usd && ws.usd ? ws.usd / usd : 1, kt = tok && ws.tokens ? ws.tokens / tok : 1, km = ms && ws.minutes ? (ws.minutes * 60_000) / ms : 1
  for (const t of sum) { t.usd *= ku; t.ms = Math.round(t.ms * km); t.inTok = Math.round(t.inTok * kt); t.cached = Math.round(t.cached * kt); t.outTok = Math.round(t.outTok * kt) }
  return out
}

// i18n:on
const dur = (ms: number) => ms < 60_000 ? tr('ui.agent_trace.s', { ms: (ms / 1000).toFixed(1) }) : tr('ui.agent_trace.m_s', { floor: Math.floor(ms / 60_000), round: Math.round((ms % 60_000) / 1000) })
export const turnsWord = (n: number) => tr('ui.agent_trace.n_turn_turns', { n, n2: !!(n % 10 === 1 && n % 100 !== 11), includes: !!(!(n % 10 === 1 && n % 100 !== 11)) && !!([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) })
export const runTotals = (run: Run) => ({
  priceUnknown: run.turns.some(t => t.priceUnknown),
  usd: run.turns.reduce((m, t) => m + t.usd, 0),
  sec: Math.round(run.turns.reduce((m, t) => m + t.ms, 0) / 1000),
  tokens: run.turns.reduce((m, t) => m + t.inTok + t.outTok, 0),
  // prompt-cache hit rate: read from cache / all input tokens (inTok already includes the cached part); null when the run has no cache data
  cache: run.turns.some(t => t.cached) ? Math.round(run.turns.reduce((m, t) => m + t.cached, 0) / run.turns.reduce((m, t) => m + t.inTok, 0) * 100) : null,
})
export const CACHE_HINT = tr('ui.agent_trace.cache_hits_read_from_cache')
/** A real run's account by name: its subscription; older runs could go on the server's own login. */
export const accountName = (id: string | undefined, subs: Array<{ id: string; name: string }>) => id ? subs.find(s => s.id === id)?.name ?? tr('ui.agent_trace.deleted_subscription') : tr('ui.agent_trace.server_login')
export const STATUS: Record<Run['status'] | Excused, [string, string]> = { ok: [tr('ui.agent_stats.done'), 'text-emerald-300'], running: [tr('ui.agent_trace.running'), 'text-sky-300'], returned: [tr('ui.agent_stats.returned_by'), 'text-amber-300'], failed: [tr('ui.admin_page.failure_2'), 'text-red-400'], stopped: [tr('ui.agent_trace.stopped'), 'text-zinc-400'], refused: [tr('ui.agent_trace.refused'), 'text-zinc-400'], limit: [tr('ui.agent_trace.limit'), 'text-zinc-400'], moved: [tr('ui.agent_trace.moved'), 'text-zinc-400'] }
export function Outcome({ of, className = '' }: { of: Pick<Run, 'status' | 'excused'>; className?: string }) {
  const [word, tone] = STATUS[outcome(of)]
  return <span className={`${className} ${tone}`}>{word}</span>
}

const LABEL: Record<Block['kind'], [string, typeof User]> = {
  system: [tr('ui.agent_trace.system_prompt'), Settings2], user: [tr('ui.agent_trace.task'), User], thinking: [tr('ui.agent_trace.thinking'), Brain], text: [tr('ui.agent_trace.reply_in_the_discussion'), MessageSquare],
  call: [tr('ui.agent_trace.call'), Wrench], result: [tr('ui.agent_trace.result'), Terminal],
}

export const shortId = (id: string) => id.slice(0, 8)
const sizes = new Map<string, number>()
/** The same texts are counted again on every update of a live run, so a text is counted once. */
const counted = (count: (s: string) => number) => (text: string) => {
  let n = sizes.get(text)
  if (n === undefined) { if (sizes.size > 5000) sizes.clear(); sizes.set(text, n = count(text)) }
  return n
}
const about = (n: number) => `≈ ${num(n)}`

function BlockView({ b, n }: { b: Block; n?: number }) {
  const [label, Icon] = LABEL[b.kind]
  const [open, setOpen] = useState(true)
  const long = b.body.split('\n').length > 14
  const [all, setAll] = useState(false)
  const tone = b.kind === 'result' && !b.ok ? 'ring-red-400/40' : b.kind === 'call' ? 'ring-violet-500/30' : 'ring-white/[0.08]'
  const mono = b.kind === 'call' || b.kind === 'result' || b.kind === 'system'
  return (
    <div className={`overflow-hidden rounded-lg bg-white/[0.03] ring-[0.5px] ${tone}`}>
      <button onClick={() => setOpen(v => !v)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs">
        <Icon className={`h-3.5 w-3.5 ${b.kind === 'thinking' ? 'text-zinc-500' : b.kind === 'result' && !b.ok ? 'text-red-400' : 'text-zinc-400'}`} />
        <span className="font-medium text-zinc-300">{label}{'tool' in b ? ` ${b.tool}` : ''}</span>
        {b.kind === 'result' && <span className={b.ok ? 'text-emerald-400' : 'text-red-400'}>{b.ok ? tr('ui.agent_trace.success') : tr('shared.assist.error')}</span>}
        {n !== undefined && <span className="ml-auto tabular-nums text-zinc-500">{about(n)}</span>}
      </button>
      {open && <div className="border-t-[0.5px] border-white/[0.06]">
        <pre className={`overflow-x-auto whitespace-pre-wrap px-3 py-2.5 text-xs leading-[18px] ${mono ? 'font-mono text-zinc-300' : `font-sans ${b.kind === 'thinking' ? 'italic text-zinc-400' : 'text-zinc-200'}`} ${long && !all ? 'max-h-[252px] overflow-hidden' : ''}`}>{b.body}</pre>
        {long && !all && <button onClick={() => setAll(true)} className="w-full py-1.5 text-xs text-violet-400 hover:text-violet-300">{tr('ui.agent_trace.show_all')}</button>}
      </div>}
    </div>
  )
}

/**
 * The turn in the shape it actually travels: the new messages of the request and the model's response,
 * as the Messages API and the session transcript store them. Earlier messages are the previous turns, so they are not repeated here.
 */
const parseArgs = (body: string) => { try { return JSON.parse(body) } catch { return { command: body } } }
const toApi = (t: Turn) => {
  const id = (k: number) => `toolu_${(t.n * 7919 + k * 104729).toString(36).padStart(8, '0')}`
  const request = t.input.filter(b => b.kind !== 'system').map(b => b.kind === 'result'
    ? { role: 'user', content: [{ type: 'tool_result', tool_use_id: id(0), ...(b.ok ? {} : { is_error: true }), content: b.body }] }
    : { role: 'user', content: [{ type: 'text', text: b.body }] })
  const system = t.input.find(b => b.kind === 'system')
  const response = t.live ? null : {
    role: 'assistant', stop_reason: t.output.some(b => b.kind === 'call') ? 'tool_use' : 'end_turn',
    content: t.output.map((b, k) => b.kind === 'call' ? { type: 'tool_use', id: id(k + 1), name: b.tool, input: parseArgs(b.body) }
      : b.kind === 'thinking' ? { type: 'thinking', thinking: b.body } : { type: 'text', text: b.body }),
    usage: { input_tokens: t.inTok - t.cached, cache_read_input_tokens: t.cached, output_tokens: t.outTok },
  }
  return { request: { ...(system ? { system: system.body } : {}), messages: request }, response }
}

function Chips({ items }: { items: string[] }) {
  if (!items.length) return <span className="text-sm text-zinc-500">{tr('shared.cycle_draft.none')}</span>
  return <div className="flex flex-wrap gap-1.5">{items.map(x => <span key={x} className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-xs text-zinc-200 ring-[0.5px] ring-white/10">{x}</span>)}</div>
}

const KINDS: Array<[Kind, string, string]> = [
  ['engine', tr('ui.agent_trace.engine_prompt_and_tools'), 'bg-amber-400'], ['system', tr('ui.agent_trace.system_prompt'), 'bg-violet-500'], ['user', tr('ui.agent_trace.messages'), 'bg-teal-400'],
  ['result', tr('ui.agent_trace.tool_results'), 'bg-emerald-400'], ['reply', tr('ui.agent_trace.replies_and_calls'), 'bg-sky-400'], ['thinking', tr('ui.agent_trace.thoughts'), 'bg-fuchsia-400'],
]

/** What the session ran with, what its context holds in all, and what stood there before the first message. */
function SessionView({ s, led }: { s: Session; led: Ledger | null }) {
  const c = s.config
  return (
    <div>
      <div className="grid grid-cols-3 gap-x-6 gap-y-4 max-sm:grid-cols-2 xl:grid-cols-6">
        {([[tr('shared.pm_tools.model'), c.model], [tr('ui.agent_trace.thinking_2'), c.thinking], [tr('ui.agent_trace.permissions'), c.permissions], [tr('ui.agent_trace.environment'), c.environment], [tr('ui.agent_trace.session'), c.lifetime], ...(s.account ? [[tr('ui.agent_trace.account'), s.account]] as const : []), ...(c.sandbox ? [[tr('ui.agent_trace.isolation'), c.sandbox === 'bwrap' ? tr('ui.agent_trace.sandbox') : tr('ui.agent_trace.no_sandbox')]] as const : []), [tr('ui.agent_trace.started'), date(s.entries[0].at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })]] as const).map(([l, v]) => (
          <div key={l} className="min-w-0"><div className="text-xs text-zinc-500">{l}</div><div className="mt-0.5 text-sm font-medium text-zinc-100 [overflow-wrap:anywhere]">{v}</div></div>
        ))}
      </div>
      {c.skills.length > 0 && <div className="mt-5"><div className="mb-1.5 text-xs text-zinc-500">{tr('ui.agent_context.skills')}</div><Chips items={c.skills} /></div>}
      {led && led.total > 0 && (
        <div data-testid="context" className="mt-6">
          <div className="flex items-baseline gap-2">
            <span className="text-base font-semibold text-zinc-100">{tr('ui.agent_trace.context')}</span>
            <span title={led.exact ? tr('ui.agent_trace.exact_size_of_the_last') : tr('ui.agent_trace.the_engine_does_not_report')} className="text-base font-semibold tabular-nums text-zinc-100">{led.exact ? num(led.total) : about(led.total)}</span>
            <span className="text-xs text-zinc-500">{tr('ui.agent_trace.total_token_tokens', { total: led.total })}</span>
          </div>
          <div className="mt-2 flex h-2 gap-px overflow-hidden rounded-full">{KINDS.map(([k, l, color]) => led.kinds[k] > 0 && <span key={k} title={l} className={color} style={{ flex: led.kinds[k] }} />)}</div>
          <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-zinc-400">
            {KINDS.map(([k, l, color]) => led.kinds[k] > 0 && <span key={k} className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${color}`} />{l}<span className="tabular-nums text-zinc-200">{about(led.kinds[k])}</span></span>)}
          </div>
        </div>
      )}
      {/* in the order the model gets it: the engine's own part, then ours, then the turns below */}
      <div className="mt-6 space-y-2">
        <div className="rounded-lg bg-white/[0.03] px-3 py-2 ring-[0.5px] ring-white/[0.08]">
          <div className="flex items-center gap-2 text-xs"><Wrench className="h-3.5 w-3.5 text-zinc-400" /><span title={tr('ui.agent_trace.the_engine_does_not_share')} className="font-medium text-zinc-300">{tr('ui.agent_trace.engine_prompt_and_tools')}</span>
            {led?.exact && <span className="ml-auto tabular-nums text-zinc-500">{about(led.engine)}</span>}</div>
          <div className="mb-0.5 mt-2"><Chips items={[...c.whole ? [tr('ui.agent_trace.all_engine_tools')] : c.tools, ...c.mcp.map(m => `mcp: ${m}`)]} /></div>
        </div>
        <BlockView b={{ kind: 'system', body: c.systemPrompt }} n={led?.system} />
      </div>
    </div>
  )
}

/** Where the session was entered: the step, whether it went on or began, what that step cost, and a resume that found the cache gone. */
/** `level`: the session's runs went at different ones, so each says its own. */
export function sessionTitle(s: Session) {
  return [s.change && tr('ui.agent_trace.new_session', { change: s.change }), s.returned && tr('ui.agent_trace.returned_by', { returned: s.returned })].filter(Boolean).join('\n') || undefined
}

export function NewSession() {
  return <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-normal text-zinc-500"><SquarePlus size={12} />{tr('shared.agent_trace.new_session')}</span>
}

function Divider({ e, level, className = '' }: { e: Entry; level: boolean; className?: string }) {
  const c = e.cold
  const start = tr('ui.agent_trace.new_session_2', { step: e.step })
  return (
    <div data-testid="entry" title={said(e.why)} className={`text-xs ${className}`}>
      <div className="flex items-baseline gap-2"><span className="min-w-0 flex-1 text-zinc-200">{e.reason ? `${start} · ${said(e.reason)}` : said(e.label ?? e.why)}{level && e.thinking && <span className="text-zinc-400">{' '}{tr('ui.agent_trace.thinking_3')}{' '}{e.thinking.toLowerCase()}</span>}</span>
        {e.status && e.status !== 'ok' && <Outcome of={{ status: e.status, excused: e.excused }} />}
        <span className="tabular-nums text-emerald-300">{fmtPrice(e.usd ?? 0, e.priceUnknown)}</span></div>
      {e.received && <div className="mt-1 text-zinc-400">{tr('ui.agent_trace.sent')}{' '}{e.received}.</div>}
      {c && <div className="mt-0.5 tabular-nums text-amber-300">{c.idleMs >= 5 * 60_000 ? tr('ui.agent_trace.paused_cache_went_cold', { round: fmtMin(Math.round(c.idleMs / 60_000)) }) : tr('ui.agent_trace.cache_missed')}: {num(c.tokens)}{' '}{tr('ui.agent_trace.again_turn', { tokens: c.tokens })}{' '}{fmtPrice(c.usd, e.priceUnknown)}</div>}
    </div>
  )
}
const levelsDiffer = (s: Session) => new Set(s.entries.map(e => e.thinking)).size > 1
/** The entries that begin at turn k; after the last turn (k = turns.length), those that never got to one. */
const entriesAt = (s: Session, k: number) => s.entries.slice(k ? s.turns[k - 1].entry + 1 : 0, k < s.turns.length ? s.turns[k].entry + 1 : undefined)

const shrunk = (t: Turn) => tr('ui.agent_trace.tokens', { inTok: fmtTokens(t.inTok), compacted: fmtTokens(t.compacted ?? 0), usd: fmtPrice(t.usd, t.priceUnknown) })

/** One row per session. A link from the discussion opens the log at the requested run. */
export function AgentTrace({ title, runs, start, run, onClose }: { title: string; runs: Session[]; start: number; run?: string; onClose: () => void }) {
  const [expanded, setExpanded] = useState(true)
  const [si, setSi] = useState(start)
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [si, expanded])
  const s = runs[si]
  const [ti, setTi] = useState<number>(-1)   // -1: the session's setup
  const [raw, setRaw] = useState<'view' | 'json'>('view')
  const log = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  const go = (k: number) => { setTi(k); log.current?.querySelector(`[data-k="${k}"]`)?.scrollIntoView({ block: 'start' }) }
  useEffect(() => {
    if (!run || !s) return
    const at = s.entries.findLastIndex(e => e.run === run), k = s.turns.findIndex(t => t.entry === at)
    if (k > 0) go(k)
  }, [])   // once, as it opens
  const counter = useCounter()
  const led = useMemo(() => s && counter ? ledger(s, counted(counter)) : null, [s, counter])
  // the turn at the top of the log is the one lit in the left column
  useEffect(() => {
    const el = log.current; if (!el) return
    const on = () => {
      const top = el.getBoundingClientRect().top + 8
      let cur = -1
      el.querySelectorAll<HTMLElement>('[data-k]').forEach(sec => { if (sec.getBoundingClientRect().top <= top) cur = +sec.dataset.k! })
      setTi(cur)
    }
    el.addEventListener('scroll', on, { passive: true }); return () => el.removeEventListener('scroll', on)
  }, [si, raw])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // Esc closes only this top sheet; the task sheet under it stays (capture, so the board never sees it)
      if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); go(Math.min((s?.turns.length ?? 1) - 1, ti + 1)) }
      if (e.key === 'ArrowUp') { e.preventDefault(); go(Math.max(-1, ti - 1)) }
    }
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true)
  })
  const all = useMemo(() => runs.map(runTotals).reduce((a, b) => ({ priceUnknown: a.priceUnknown || b.priceUnknown, usd: a.usd + b.usd, sec: a.sec + b.sec, tokens: a.tokens + b.tokens }), { priceUnknown: false, usd: 0, sec: 0, tokens: 0 }), [runs])
  const allCache = useMemo(() => { const ts = runs.flatMap(r => r.turns); return ts.some(t => t.cached) ? Math.round(ts.reduce((m, t) => m + t.cached, 0) / ts.reduce((m, t) => m + t.inTok, 0) * 100) : null }, [runs])
  const share = { weekPct: runs.reduce((m, r) => m + (r.weekPct ?? 0), 0), limitPct: runs.reduce((m, r) => m + (r.limitPct ?? 0), 0) }
  if (!s) return null
  const summary = (t: Turn) => {
    if (t.compacted) return [tr('ui.agent_trace.session_compacted'), shrunk(t)] as const
    if (t.live) return [tr('ui.agent_trace.thinking_4'), t.input.map(b => 'tool' in b ? `← ${b.tool}` : '').join(' ')] as const
    if (!t.output.length && !t.outTok) return [tr('ui.agent_trace.interrupted'), ''] as const   // the run ended before the model replied
    const c = t.output.find(b => b.kind === 'call') as Extract<Block, { kind: 'call' }> | undefined
    if (c) return [c.tool, c.body.match(/"(?:file_path|pattern|description|command)":\s*"([^"]+)"/)?.[1] ?? c.body.replace(/\s+/g, ' ')] as const
    return [t.output.some(b => b.kind === 'text') ? tr('ui.agent_stats.reply') : tr('ui.agent_trace.thinking'), t.output.find(b => b.kind === 'text')?.body ?? ''] as const
  }
  const pick = (i: number) => { setExpanded(true); setSi(i); setTi(-1); log.current?.scrollTo({ top: 0 }) }
  const copyLog = () => {
    navigator.clipboard?.writeText(JSON.stringify({ config: s.config, turns: s.turns.map(toApi) }, null, 2)).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1200)
  }
  return (
    // the audit is the same right sheet as the task, a wider one sliding in over it from the right edge, not a page that
    // takes the whole window
    <aside className={`${SHEET} !z-[75] w-[min(1240px,calc(100vw-96px))] max-sm:w-[calc(100vw-24px)]`}>
      <div className="flex h-12 shrink-0 items-center gap-3 px-4">
        <button onClick={onClose} title={tr('ui.agent_trace.to_the_task_esc')} className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"><ArrowLeft className="h-4 w-4" /></button>
        <span className="min-w-0 truncate text-base font-semibold text-zinc-50">{title}</span>
        <span className="text-sm text-zinc-500 max-sm:hidden">{tr('ui.agent_trace.audit')}</span>
        <div className="ml-auto flex shrink-0 items-center gap-5 text-xs text-zinc-500 max-sm:[&>*:not(:last-child)]:hidden">
          <span>{tr('ui.agent_trace.sessions')}{' '}<b className="font-semibold tabular-nums text-zinc-100">{runs.length}</b></span>
          <span>{tr('ui.agent_trace.turns')}{' '}<b className="font-semibold tabular-nums text-zinc-100">{runs.reduce((m, r) => m + r.turns.length, 0)}</b></span>
          <span>{tr('ui.agent_trace.tokens_2')}{' '}<b className="font-semibold tabular-nums text-zinc-100">{fmtTokens(all.tokens)}</b></span>
          {allCache !== null && <span title={CACHE_HINT}>{tr('ui.agent_trace.cache')}{' '}<b className="font-semibold tabular-nums text-zinc-100">{allCache}%</b></span>}
          <span>{tr('ui.agent_stats.spent')}{' '}<b className="font-semibold tabular-nums text-emerald-300">{fmtPrice(all.usd, all.priceUnknown)}</b>{share.weekPct > 0 && <span title={weekHint(share)} className="tabular-nums"> · {fmtWeek(share.weekPct)}</span>}</span>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 max-sm:flex-col">
        <div className="w-[320px] shrink-0 overflow-y-auto p-2 max-sm:h-[34%] max-sm:w-full max-sm:border-b-[0.5px] max-sm:border-white/10">
          {runs.map((r, i) => {
            const G = agentGlyph({ name: r.agent })
            const t = runTotals(r)
            const on = i === si && expanded
            return (
              <div key={r.id}>
                <button ref={on ? selected : undefined} aria-expanded={on} title={sessionTitle(r)} onClick={() => on ? setExpanded(false) : pick(i)} className={`${on ? 'sticky top-0 z-10 bg-[var(--pane)] backdrop-blur-lg' : ''} flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left ${on && ti === -1 ? 'bg-white/10' : 'hover:bg-white/[0.04]'}`}>
                  <G className="h-5 w-5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-100"><span className="max-w-[60%] shrink-0 truncate">{r.agent}</span><span className="truncate font-normal text-zinc-500">{r.step}</span></span>
                    <span className="mt-0.5 block text-[11px] tabular-nums text-zinc-500"><span className="font-mono">#{shortId(r.id)}</span> · {turnsWord(r.turns.length)} · {Math.max(1, Math.round(t.sec / 60))}{' '}{tr('ui.agent_trace.min')}{' '}{fmtTokens(t.tokens)}{' '}{tr('ui.agent_trace.tokens_3')}{' '}{fmtPrice(t.usd, t.priceUnknown)}{t.cache !== null && <span title={CACHE_HINT}>{' '}{tr('ui.agent_trace.cache_2')}{' '}{t.cache}%</span>}</span>
                    {r.change && <NewSession />}
                  </span>
                  <Outcome of={r} className="shrink-0 text-xs" />
                </button>
                {on && (
                  <ol className="mb-2 ml-[22px] border-l-[0.5px] border-white/10 pl-1.5">
                    {r.turns.map((t, k) => {
                      const [what, detail] = summary(t)
                      const err = t.input.some(b => b.kind === 'result' && !b.ok)
                      return (
                        <li key={t.n}>
                          {entriesAt(r, k).map(e => <Divider key={e.at} e={e} level={levelsDiffer(r)} className={`mx-2 pb-1 ${k ? 'mt-2 border-t-[0.5px] border-white/15 pt-2' : 'pt-1'}`} />)}
                          <button onClick={() => go(k)} className={`flex w-full gap-2 rounded-md px-2 py-1.5 text-left ${k === ti ? 'bg-white/10' : 'hover:bg-white/[0.04]'}`}>
                            <span className="w-5 shrink-0 text-right text-xs tabular-nums text-zinc-500">{t.n}</span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 text-sm text-zinc-100">
                                {t.live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />}
                                {err && <span className="h-1.5 w-1.5 rounded-full bg-red-400" />}
                                {what}
                                <span className="ml-auto text-[11px] tabular-nums text-zinc-500">{dur(t.ms)}</span>
                              </span>
                              <span className="block truncate font-mono text-[11px] text-zinc-500">{detail}</span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                    {entriesAt(r, r.turns.length).map(e => <li key={e.at}><Divider e={e} level={levelsDiffer(r)} className="mx-2 mt-2 border-t-[0.5px] border-white/15 py-2" /></li>)}
                  </ol>
                )}
              </div>
            )
          })}
        </div>

        {/* the whole session as one log, top to bottom; the left column is its table of contents */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-3 px-6 py-2.5 text-xs text-zinc-500 max-sm:px-3">
            <span className="text-sm font-semibold text-zinc-100">{tr('ui.agent_trace.session')}{' '}<span className="font-mono">#{shortId(s.id)}</span></span>
            {s.after && <button onClick={() => pick(runs.findIndex(x => x.id === s.after))} className="text-violet-400 hover:text-violet-300">{tr('ui.agent_trace.new_instead_of')}{shortId(s.after)}</button>}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {raw === 'json' && <button onClick={copyLog} title={tr('ui.agent_trace.copy_the_whole_log')} className="grid h-7 w-7 place-items-center rounded-md hover:bg-white/10 hover:text-zinc-200">{copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}</button>}
              <div className="flex rounded-lg bg-white/[0.06] p-0.5 ring-[0.5px] ring-white/10">
                {([['view', tr('ui.agent_trace.view')], ['json', 'JSON']] as const).map(([v, t]) => (
                  <button key={v} onClick={() => setRaw(v)} className={`h-6 rounded-md px-2.5 ${raw === v ? 'bg-white/[0.14] text-zinc-50' : 'text-zinc-500 hover:text-zinc-200'}`}>{t}</button>
                ))}
              </div>
            </div>
          </div>
          <div ref={log} className="min-h-0 flex-1 overflow-y-auto">
            <section data-k={-1} className="border-b-[0.5px] border-white/10 px-6 py-5 max-sm:px-3">
              {sessionTitle(s) && <div className="mb-3 whitespace-pre-line text-xs text-zinc-300 [overflow-wrap:anywhere]">{sessionTitle(s)}</div>}
              {raw === 'view' ? <SessionView s={s} led={led} /> : <pre className="whitespace-pre-wrap font-mono text-xs leading-[18px] text-zinc-300 [overflow-wrap:anywhere]">{JSON.stringify(s.config, null, 2)}</pre>}
            </section>
            {s.turns.map((t, k) => {
              const l = led?.turns[k]
              if (t.compacted) return (
                <section key={`${s.id}-${k}`} data-k={k} className="border-b-[0.5px] border-white/[0.07] px-6 py-2.5 text-xs text-zinc-500 max-sm:px-3">
                  <details><summary className="cursor-pointer tabular-nums hover:text-zinc-300">{tr('ui.agent_trace.session_compacted_2')}{' '}{shrunk(t)}</summary>
                    <div className="mt-2">{t.output.map((b, i) => <BlockView key={i} b={b} n={l?.output[i]} />)}</div></details>
                </section>
              )
              return (
                <section key={`${s.id}-${k}`} data-k={k} className="border-b-[0.5px] border-white/[0.07]">
                  {entriesAt(s, k).map(e => <Divider key={e.at} e={e} level={levelsDiffer(s)} className="border-b-[0.5px] border-white/[0.07] bg-white/[0.04] px-6 py-2.5 max-sm:px-3" />)}
                  <div className={`sticky top-0 z-10 flex items-center gap-4 border-b-[0.5px] border-white/[0.06] bg-[var(--glass-pop,var(--pane))] [background-image:linear-gradient(var(--glass-pop,transparent),var(--glass-pop,transparent))] px-6 py-2 text-xs text-zinc-500 max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-0.5 max-sm:px-3 ${k === ti ? 'shadow-[inset_2px_0_0_var(--color-violet-500)]' : ''}`}>
                    <span className="text-sm font-semibold text-zinc-100">{tr('ui.agent_trace.turn')}{' '}{t.n}</span>
                    {t.live && <span className="text-sky-300">{tr('ui.agent_trace.in_progress')}</span>}
                    {t.inTok > 0 && <span className="tabular-nums">{tr('ui.agent_trace.context_2')}{' '}{num(t.inTok)}{l && k > 0 && <span title={tr('ui.agent_trace.growth_since_the_last_turn')}> ({l.grew < 0 ? '−' : '+'}{num(Math.abs(l.grew))})</span>}{t.cached ? tr('ui.agent_trace.from_cache', { round: Math.round((t.cached / t.inTok) * 100) }) : ''}</span>}
                    {l?.from && !s.turns[k - 1]?.compacted && <span className="tabular-nums text-amber-300">{tr('ui.agent_trace.engine_compacted_from')}{' '}{num(l.from)}</span>}
                    <span className="tabular-nums">{dur(t.ms)}</span>
                    <span className="tabular-nums text-emerald-300">{fmtPrice(t.usd, t.priceUnknown, 3)}</span>
                  </div>
                  <div className="space-y-2 px-6 py-4 max-sm:px-3">
                    {raw === 'json' ? <pre className="whitespace-pre-wrap font-mono text-xs leading-[18px] text-zinc-300">{JSON.stringify(toApi(t), null, 2)}</pre>
                    : <>
                      {/* a turn reads top to bottom: what came in, then the agent's numbered steps for it, each on its own rail
                           */}
                      <div className="relative pl-6">
                        <span className="absolute bottom-1 left-[9px] top-6 w-px bg-white/[0.12]" />
                        <div className="mb-1.5 flex items-center gap-2 text-xs text-zinc-400"><ArrowDownToLine className="absolute left-0.5 h-3.5 w-3.5 text-zinc-500" />{tr('ui.agent_trace.input')}</div>
                        <div className="space-y-2">{t.input.map((b, i) => k === 0 && b.kind === 'system' ? null : <BlockView key={`i${i}`} b={b} n={l?.input[i]} />)}</div>
                      </div>
                      {(t.output.length > 0 || t.live) && <div className="relative !mt-5 pl-6">
                        <span className="absolute bottom-1 left-[9px] top-6 w-px bg-violet-400/30" />
                        <div className="mb-1.5 flex items-center gap-2 text-xs text-violet-300"><Bot className="absolute left-0.5 h-3.5 w-3.5" />{tr('shared.pm_tools.agent')}{t.output.length > 0 && <span className="text-zinc-500">{t.output.length} {tr('ui.agent_trace.outputlength_step_steps', { outputLength: t.output.length })}</span>}</div>
                        <div className="space-y-2">
                          {t.output.map((b, i) => (
                            <div key={`o${i}`} className="relative">
                              <span className="absolute -left-6 top-2 grid h-[18px] w-[18px] place-items-center rounded-md bg-[var(--pane)] text-[10px] font-semibold tabular-nums text-violet-300 ring-[0.5px] ring-violet-400/40">{i + 1}</span>
                              <BlockView b={b} n={l?.output[i]} />
                            </div>
                          ))}
                          {!!l?.hidden && <div title={tr('ui.agent_trace.thinking_the_engine_does_not')} className="flex px-3 text-xs text-zinc-500">{tr('ui.agent_trace.hidden_by_the_engine')}<span className="ml-auto tabular-nums">{about(l.hidden)}</span></div>}
                          {t.live && <div className="flex items-center gap-2 px-1 text-xs text-violet-300"><Atom size={13} />{tr('ui.agent_trace.waiting_for_the_model')}</div>}
                        </div>
                      </div>}
                    </>}
                  </div>
                </section>
              )
            })}
            {entriesAt(s, s.turns.length).map(e => <Divider key={e.at} e={e} level={levelsDiffer(s)} className="bg-white/[0.04] px-6 py-2.5 max-sm:px-3" />)}
          </div>
        </div>
      </div>
    </aside>
  )
}

