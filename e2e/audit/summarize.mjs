// Reads stream-json files (claude -p --output-format stream-json --verbose) and prints per-run totals and a per-turn table.
// Usage: node summarize.mjs [--json] file.jsonl ...
import { readFileSync } from 'node:fs'
const args = process.argv.slice(2), asJson = args[0] === '--json'
const out = []
for (const f of args.filter(a => a !== '--json')) {
  const turns = new Map(); let init, result
  for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
    let d; try { d = JSON.parse(l) } catch { continue }
    if (d.type === 'system' && d.subtype === 'init') init = d
    else if (d.type === 'assistant') {
      const m = d.message, u = m.usage ?? {}
      const t = turns.get(m.id) ?? { id: m.id, tools: [] }
      t.inp = u.input_tokens ?? 0; t.cr = u.cache_read_input_tokens ?? 0; t.cc = u.cache_creation_input_tokens ?? 0; t.out = Math.max(t.out ?? 0, u.output_tokens ?? 0)
      for (const c of m.content ?? []) if (c.type === 'tool_use') t.tools.push(c.name)
      turns.set(m.id, t)
    } else if (d.type === 'result') result = d
  }
  const rows = [...turns.values()].map((t, i) => ({ n: i + 1, ctx: t.inp + t.cr + t.cc, input: t.inp, cache_read: t.cr, cache_create: t.cc, out: t.out, tools: t.tools.join('+') || '-' }))
  const u = result?.usage ?? {}
  const sum = { file: f.split('/').pop(), turns: rows.length, num_turns: result?.num_turns, subtype: result?.subtype, is_error: result?.is_error, ms: result?.duration_ms, api_ms: result?.duration_api_ms, usd: result?.total_cost_usd,
    input: u.input_tokens, cache_read: u.cache_read_input_tokens, cache_create: u.cache_creation_input_tokens, out: u.output_tokens, first_ctx: rows[0]?.ctx,
    init: init && { tools: init.tools?.length, toolNames: init.tools, mcp: init.mcp_servers, skills: init.skills?.length, slash: init.slash_commands?.length, plugins: init.plugins, agents: init.agents, memory: init.memory_paths, model: init.model, permissionMode: init.permissionMode } }
  out.push({ sum, rows })
}
if (asJson) console.log(JSON.stringify(out, null, 1))
else for (const { sum, rows } of out) {
  console.log(`\n== ${sum.file}: turns ${sum.turns}, ${sum.ms}ms, $${sum.usd}, in ${sum.input} cr ${sum.cache_read} cc ${sum.cache_create} out ${sum.out}, ${sum.subtype}${sum.is_error ? ' ERROR' : ''}; init tools=${sum.init?.tools} skills=${sum.init?.skills} slash=${sum.init?.slash} plugins=${sum.init?.plugins?.length} agents=${sum.init?.agents?.length} mcp=${JSON.stringify(sum.init?.mcp?.map(m => m.name + ':' + m.status))}`)
  console.log('turn | context | input | cache_read | cache_create | out | tools')
  for (const r of rows) console.log(`${r.n} | ${r.ctx} | ${r.input} | ${r.cache_read} | ${r.cache_create} | ${r.out} | ${r.tools}`)
}
