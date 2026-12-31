/**
 * What a Claude plan's 5-hour and week windows hold, in dollars at API prices: the numbers of PLAN_USD in
 * server/plan-share.ts. Run it again when Anthropic changes the limits or a subscription of another plan is in use.
 * Every request of one account since its windows opened empty, from the transcripts of all logins of that account on this
 * computer, against the readings of its meter in the server's log. It holds only when nobody works on the account elsewhere.
 * Run: journalctl --user -u sdlc-server -o cat | node e2e/measure-plan.ts <accountKey> <since, ISO> <login folder>…
 */
import { createReadStream, globSync, readFileSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

/** $ per million: input, output, cache read, 5-minute write, 1-hour write (2026-12). */
const PRICE: Record<string, number[]> = { opus: [4, 20, 0.2, 5, 8], fable: [8, 40, 0.2, 10, 16], sonnet: [2, 10, 0.1, 2.5, 4], haiku: [0.1, 0.5, 0.01, 0.125, 0.2] }
const [account, sinceText, ...logins] = process.argv.slice(2)
const since = Date.parse(sinceText ?? '')
if (!account || !Number.isFinite(since) || !logins.length) { console.error('node e2e/measure-plan.ts <accountKey> <since, ISO> <login folder>…, the server log on stdin'); process.exit(2) }

const said = new Map<string, { at: number; usd: number; family: string }>()   // a reply is several lines with one id
for (const dir of logins) for (const file of globSync(join(dir, 'projects/**/*.jsonl'))) {
  if (statSync(file).mtimeMs < since) continue
  for await (const line of createInterface({ input: createReadStream(file) })) {
    if (!line.includes('"usage"')) continue
    let d: any; try { d = JSON.parse(line) } catch { continue }
    const u = d.message?.usage, at = Date.parse(d.timestamp ?? ''), family = Object.keys(PRICE).find(f => String(d.message?.model).includes(f))
    if (d.type !== 'assistant' || !u || !family || !(at >= since)) continue
    const p = PRICE[family], five = u.cache_creation?.ephemeral_5m_input_tokens ?? 0, hour = (u.cache_creation_input_tokens ?? 0) - five
    const usd = ((u.input_tokens ?? 0) * p[0] + (u.output_tokens ?? 0) * p[1] + (u.cache_read_input_tokens ?? 0) * p[2] + five * p[3] + hour * p[4]) / 1e6
    const was = said.get(d.message.id)
    said.set(d.message.id, { at: was?.at ?? at, usd: Math.max(usd, was?.usd ?? 0), family })
  }
}
const requests = [...said.values()].sort((a, b) => a.at - b.at)
let last = ''
for (const line of readFileSync(0, 'utf8').split('\n')) {
  const m = line.match(/^(\S+) \[usage\] read .* 5h (\d+)% week (\d+)% account (\w+)/)
  if (!m || m[4] !== account || Date.parse(m[1]) < since || `${m[2]} ${m[3]}` === last) continue
  last = `${m[2]} ${m[3]}`
  const five = 100 - Number(m[2]), week = 100 - Number(m[3]), usd = requests.filter(r => r.at <= Date.parse(m[1])).reduce((s, r) => s + r.usd, 0)
  console.log(`${m[1]}  $${usd.toFixed(2)}  5h ${five}%${five ? `: window $${(usd / five * 100).toFixed(0)}` : ''}  week ${week}%${week ? `: window $${(usd / (week + 0.5) * 100).toFixed(0)}–${(usd / (week - 0.5) * 100).toFixed(0)}` : ''}`)
}
const by = new Map<string, number>(); for (const r of requests) by.set(r.family, (by.get(r.family) ?? 0) + r.usd)
console.log(`${requests.length} requests, $${requests.reduce((s, r) => s + r.usd, 0).toFixed(2)}: ${[...by].map(([f, usd]) => `${f} $${usd.toFixed(2)}`).join(', ')}`)
