/** A task's history as its page shows it, in the reader's language. The server's tests run it in Node. */
import { said, tr } from './i18n.ts'
import { moveTarget } from './sessions.ts'

type Line = { at: number; text: string; by?: string; via?: string; whom?: string }
type HistRow = { at: number; by?: string; via?: string; whom?: string; head: string; body?: string; times: number }
type HistGroup = { step?: string; at: number; by?: string; via?: string; rows: HistRow[] }

// i18n:off the words of records (src/i18n.ts `rec`)
/** Splits the flat log into one block per step the task passed through, with repeats folded and long notes set apart. */
export function groupLog(log: Line[]): HistGroup[] {
  const out: HistGroup[] = [{ at: log[0]?.at ?? 0, rows: [] }]
  for (const l of log) {
    // what the stay on the step took is written after the move off it (server/spent.ts)
    const [event, spent] = l.text.split(/ · (?=(?:агент|ждала ответа|очередь|ожидание|работа) \d)/)
    const to = moveTarget(event), took = spent?.split(', ') ?? [], timing = took.map(x => said(x)).join(', ')
    // the agent's own time alone is said already, by its «закончил за»
    if (to && took.some(x => !x.startsWith('агент '))) out[out.length - 1].rows.push({ at: l.at, head: timing, times: 1 })
    if (to) { out.push({ step: to, at: l.at, by: l.by, via: l.via, rows: [] }); continue }
    const g = out[out.length - 1]
    // a run's start names its step: open a block there when the move into it was not logged
    const run = /^(?:.+ )?начал работу на шаге «(.+)»$/.exec(event)
    if (run && g.step !== run[1]) { if (g.step || g.rows.length) out.push({ step: run[1], at: l.at, rows: [] }); else g.step = run[1] }
    // the record is known by its whole text, with the agent it begins with; the row shows whose it is, so the name goes after
    const whole = said(event), text = l.by && whole.startsWith(`${l.by} `) ? whole.slice(l.by.length + 1) : whole
    const cut = text.indexOf(': ')
    // the block already names the step, so a run start reads «начал работу»
    const [does, body] = run ? [tr('events.task_panel.started_working'), undefined] : cut > 0 && text.length - cut > 40 ? [text.slice(0, cut), text.slice(cut + 2)] : [text, undefined]
    const head = timing ? `${does} · ${timing}` : does
    const rows = out[out.length - 1].rows, last = rows[rows.length - 1]
    if (last && last.by === l.by && last.via === l.via && last.whom === l.whom && last.head === head && last.body === body) { last.times++; last.at = l.at }
    else rows.push({ at: l.at, by: l.by, via: l.via, whom: l.whom, head, body, times: 1 })
  }
  return out.filter(g => g.step || g.rows.length)
}
