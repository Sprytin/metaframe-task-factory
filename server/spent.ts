import { passed, type Spent, type Whose } from '../src/stepTime.ts'
import { atWork } from '../src/receipt-state.ts'
import { asksStep } from '../src/steps.ts'
import { rec } from './lang.ts'
import type { Doc, Store } from './store.ts'

type Task = Doc & { flowId?: string; stepId: string; state?: string; back?: { step: string }; agentRun?: { status: string; first?: true; wait?: object }; sample?: boolean; spent?: Spent; log?: Array<{ at: number; text: string; by?: string }> }
type Flow = { nodes: Array<{ id: string; data: { kind: string; title: string; agent?: string } }>; edges: Array<{ source: string; target: string }> }

/** The step the time belongs to: a task on «Human» still owes it to the step that asked. */
export const stepOf = (t: Pick<Task, 'stepId' | 'back'>) => t.back?.step ?? t.stepId
const whoseOf = (t: Task): Whose | undefined => t.agentRun ? atWork(t) ? 'agent' : 'queue' : t.state === 'waiting' && t.stepId !== 'done' ? 'person' : undefined

/** A move is several writes in a row: what stands between them, an old run on the new step, is nobody's time. */
const MOVE = 1000
/** Every write of a task passes here: when whose time it is has changed, the interval before is closed and the next one begins. */
export function clocked(doc: Doc, prev: Doc | undefined, at = Date.now()): Doc {
  const t = doc as Task, whose = whoseOf(t), step = stepOf(t), was = t.spent
  if (was ? was.now?.whose === whose && (!whose || was.now!.step === step) : !whose) return doc
  const { now: _, ...past } = !was ? { steps: {}, visit: { step } } : was.now && at - was.now.since < MOVE ? was : passed(was, at)
  if (!whose) return { ...t, spent: past }
  return { ...t, spent: { ...past, visit: past.visit.step === step ? past.visit : { step }, now: { whose, step, since: prev ? at : t.log?.at(-1)?.at ?? at } } }
}

const fmt = (ms: number) => {
  const m = Math.round(ms / 60_000)
  return ms < 60_000 ? rec('events.runner.s', { round: Math.round(ms / 1000) }) : m < 60 ? rec('events.runner.min', { round: m }) : rec('events.spent.hours', { h: Math.floor(m / 60), m: m % 60 })
}
/** What the stay on a step took, for the record of the move off it. */
export function stayNote(t: Pick<Task, 'stepId' | 'back' | 'spent'>, at: number): string {
  const v = t.spent && passed(t.spent, at).visit
  const said = v?.step === stepOf(t) ? ([['events.spent.agent', v.agent], ['events.spent.waited', v.person], ['events.spent.queue', v.queue]] as const).filter(([, ms]) => (ms ?? 0) >= 500).map(([key, ms]) => rec(key, { time: fmt(ms!) })) : []
  return said.length ? ` · ${said.join(', ')}` : ''
}

/** The same from a task's history, for the time before the server kept it. */
export function replayed(t: Task, flow?: Flow): Spent | undefined {
  const log = t.log ?? [], named = (title: string) => flow?.nodes.find(n => n.data.title === title), asks = flow && asksStep(flow as Parameters<typeof asksStep>[0])?.id
  let spent: Spent = { steps: {}, visit: { step: '' } }, step = '', held: Whose | undefined
  const to = (at: number, whose?: Whose) => {
    const { now: _, ...past } = passed(spent, at)
    spent = whose && step ? { ...past, visit: past.visit.step === step ? past.visit : { step }, now: { whose, step, since: at } } : past
  }
  for (const { at, text } of log) {
    const run = /начал работу на шаге «(.+?)»/.exec(text), move = /^(?:Задача (?:ушла|вернулась) на шаг|переносит на) «(.+?)»/.exec(text), node = move && named(move[1])
    if (run) { step = named(run[1])?.id ?? run[1]; to(at, 'agent') }
    else if (move) {
      if (!node || node.id !== asks || !step) step = node?.id ?? move[1]
      to(at, node?.data.kind === 'human' ? 'person' : node?.data.agent ? 'queue' : undefined)
    }
    else if (/ отвечает в обсуждении/.test(text)) { held = spent.now?.whose; to(at, 'agent') }
    else if (/ (ответил в обсуждении за|не смог ответить)/.test(text)) to(at, held)
    else if (/ждёт ответа в обсуждении$|^Задача ходит по кругу|такого в цикле нет/.test(text)) to(at, 'person')
    else if (/ закончил за |^Остановлено|оборвалась дважды|^(принимает|подтверждает|завершает|возвращает)|^[\w.-]+: | не закончил: /.test(text)) to(at)
    else if (/^Запущено вручную|исчерпала лимит|^Нет доступного аккаунта|^Ждёт подписку|оборвалась, он начнёт заново|^запускает шаг снова/.test(text)) to(at, 'queue')
  }
  if (!log.length) return undefined
  // how it stands now is told by the task itself
  const whose = whoseOf(t), now = stepOf(t)
  if (spent.now?.whose !== whose || whose && spent.now!.step !== now) { step = now; to(log.at(-1)!.at, whose) }
  return spent
}

/** The tasks people already have get their times from their history, once. */
export function addSpent(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'spent-added'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const t of store.all('tasks') as Task[]) {
      const spent = t.sample || t.spent ? undefined : replayed(t, store.get('flows', String(t.flowId)) as unknown as Flow | undefined)
      if (spent) { store.patch('tasks', t.id, { spent }, 'runner'); n++ }
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('spent-added', ?)`).run(String(Date.now()))
  })
  return n
}
