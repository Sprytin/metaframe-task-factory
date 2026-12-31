// Does a resumed session keep its prompt cache when the appended system prompt changes between steps?
// Usage: node probe-resume.mjs <outDir>. Step 1, then step 2 resumed with (a) the same --append-system-prompt, (b) a different one.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const out = process.argv[2]; mkdirSync(out, { recursive: true })
const repo = mkdtempSync(join(tmpdir(), 'audit-probe-'))
const g = (...a) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...a], { cwd: repo })
g('init', '-q', '-b', 'main'); writeFileSync(join(repo, 'add.js'), 'export function add(a, b) {\n  return a - b\n}\n'); g('add', '-A'); g('commit', '-qm', 'init')
const filler = 'Правило проекта: ' + 'пиши коротко и по делу; '.repeat(150)
const flags = ['--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', 'Read,Edit,Write,Bash,Grep,Glob', '--disable-slash-commands']
const go = (name, prompt, sys, extra = []) => {
  const r = spawnSync('claude', ['-p', prompt, ...flags, '--append-system-prompt', sys, ...extra], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } })
  writeFileSync(join(out, `${name}.stream.jsonl`), r.stdout)
  const l = r.stdout.split('\n').filter(Boolean).map(x => JSON.parse(x)), a = l.find(x => x.type === 'assistant')?.message.usage, res = l.find(x => x.type === 'result')
  console.log(JSON.stringify({ name, turn1: { input: a?.input_tokens, cache_read: a?.cache_read_input_tokens, cache_create: a?.cache_creation_input_tokens }, usd: res.total_cost_usd, session: res.session_id }))
  return res.session_id
}
const A = filler + ' Ты разработчик, шаг реализации.', B = filler + ' Ты проверяющий, шаг проверки.'
const s1 = go('step1', 'В add.js исправь add: должна возвращать a + b.', A)
go('step2-same-system', 'Проверь add.js командой node и ответь одной строкой.', A, ['--resume', s1])
go('step2-other-system', 'Проверь add.js командой node и ответь одной строкой.', B, ['--resume', s1])
