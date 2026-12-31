// Probes of the CLI's behaviour the runner depends on. Usage: node probe.mjs <outDir>
//  max-turns : what a run cut by --max-turns reports (does the runner see an error?)
//  resume    : step 2 of a task in the SAME session (--resume) vs a FRESH session; context size and cost of step 2's first turn
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const out = process.argv[2]; mkdirSync(out, { recursive: true })
const MODEL = process.env.E2E_MODEL ?? 'claude-haiku-5-5'
const bin = process.env.SDLC_CLAUDE_BIN || 'claude'
const repoFor = () => {
  const repo = mkdtempSync(join(tmpdir(), 'audit-probe-'))
  const g = (...a) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...a], { cwd: repo })
  g('init', '-q', '-b', 'main'); writeFileSync(join(repo, 'add.js'), 'export function add(a, b) {\n  return a - b\n}\n'); writeFileSync(join(repo, 'README.md'), '# tiny\n\n`add(a, b)` returns the sum of a and b.\n'); g('add', '-A'); g('commit', '-qm', 'init')
  return repo
}
const flags = ['--output-format', 'stream-json', '--verbose', '--model', MODEL, '--permission-mode', 'acceptEdits', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', 'Read,Edit,Write,Bash,Grep,Glob', '--disable-slash-commands']
const go = (cwd, name, prompt, extra = []) => {
  const t0 = Date.now()
  const r = spawnSync(bin, ['-p', prompt, ...flags, ...extra], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, maxBuffer: 1 << 26 })
  writeFileSync(join(out, `${name}.stream.jsonl`), r.stdout)
  const lines = r.stdout.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return {} } })
  const res = lines.find(l => l.type === 'result') ?? {}
  console.log(JSON.stringify({ name, exit: r.status, wallMs: Date.now() - t0, subtype: res.subtype, is_error: res.is_error, num_turns: res.num_turns, usd: res.total_cost_usd, session: res.session_id, result: String(res.result ?? '').slice(0, 100), stderr: r.stderr.slice(-200) }))
  return res.session_id
}
// 1. cut by max-turns
go(repoFor(), 'max-turns', 'Read README.md, then add.js, then fix add.js so that add returns a + b, then run it with node to check.', ['--max-turns', '2'])
// 2. step 1 then step 2: resumed vs fresh
const repo = repoFor()
const s1 = go(repo, 'step1', 'Шаг 1 (реализация). В add.js функция add возвращает a - b, а должна a + b. Исправь одну строку.')
const step2 = 'Шаг 2 (проверка). Проверь, что add.js теперь складывает: запусти node -e и ответь одной строкой.'
go(repo, 'step2-resume', step2, ['--resume', s1])
go(repo, 'step2-fresh', step2)
