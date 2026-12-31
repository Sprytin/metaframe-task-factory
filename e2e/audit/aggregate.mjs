// Per-run rows and per-group means from captured stream-json.
// Usage: node aggregate.mjs label=<dir | file | glob-free prefix>[@first] ...
//   a directory is every *.stream.jsonl in it, in name (= time) order. An e2e capture (AUDITCAP_DIR) holds the three steps
//   «В работе», «Проверка», «Выпуск» of one task; `@first` keeps only the first, the step comparable to a single plain run.
//   A plain-run prefix such as /tmp/out/default- takes every file starting with it.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'

const parse = f => {
  const turns = new Map(); let res
  for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
    let d; try { d = JSON.parse(l) } catch { continue }
    if (d.type === 'assistant') { const u = d.message.usage ?? {}; turns.set(d.message.id, (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)) }
    else if (d.type === 'result') res = d
  }
  const u = res?.usage ?? {}, ctx = [...turns.values()]
  return { turns: ctx.length, ms: res?.duration_ms, usd: res?.total_cost_usd, inTok: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), out: u.output_tokens, first: ctx[0], last: ctx.at(-1), ok: res?.subtype === 'success' && !res.is_error }
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length
const groups = {}
for (const spec of process.argv.slice(2)) {
  const [label, rest] = spec.split('=')
  const [path, mode] = rest.split('@')
  const files = existsSync(path) && statSync(path).isDirectory()
    ? readdirSync(path).filter(f => f.endsWith('.stream.jsonl')).sort().map(f => join(path, f))
    : readdirSync(dirname(path)).filter(f => f.startsWith(basename(path)) && f.endsWith('.stream.jsonl')).sort().map(f => join(dirname(path), f))
  const all = files.map(parse)
  const rows = mode === 'first' ? all.slice(0, 1) : all
  groups[label] = (groups[label] ?? []).concat(rows)
  console.log(`${label}: ` + rows.map(r => `[turns ${r.turns}, ${(r.ms / 1000).toFixed(1)}s, $${r.usd?.toFixed(4)}, in ${r.inTok}, out ${r.out}, ctx1 ${r.first}, ctxN ${r.last}${r.ok ? '' : ' NOT-OK'}]`).join(' '))
  if (mode === 'first') console.log(`   whole task, ${all.length} steps: turns ${all.reduce((s, r) => s + r.turns, 0)}, $${all.reduce((s, r) => s + r.usd, 0).toFixed(4)}, ${(all.reduce((s, r) => s + r.ms, 0) / 1000).toFixed(1)}s, ctx1 per step ${all.map(r => r.first).join('/')}`)
}
console.log('\nMEANS label | runs | turns | wall s | usd | in tokens | out tokens | ctx on turn 1')
for (const [k, r] of Object.entries(groups)) console.log(`${k} | ${r.length} | ${mean(r.map(x => x.turns)).toFixed(1)} | ${(mean(r.map(x => x.ms)) / 1000).toFixed(1)} | ${mean(r.map(x => x.usd)).toFixed(4)} | ${Math.round(mean(r.map(x => x.inTok)))} | ${Math.round(mean(r.map(x => x.out)))} | ${Math.round(mean(r.map(x => x.first)))}`)
