// Plain Claude Code on the e2e's tiny repo, for comparison with a run through our system.
// Usage: node plain.mjs <outDir> <variant> <runs> <promptFile> [systemFile]
//   variant: default  = `claude -p <prompt>` with the user's own defaults (only model, stream-json and acceptEdits added)
//            ours-min = the runner's flags (setting-sources project,local; strict empty MCP; allowedTools) without the sdlc server
//            lean     = ours-min plus the leak fixes of server/engines.ts (--tools, --disable-slash-commands, ...)
// Each run: a fresh copy of the repo (add.js returns a - b), the result is checked by importing add.js.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [out, variant, runs, promptFile, systemFile] = process.argv.slice(2)
const MODEL = process.env.E2E_MODEL ?? 'claude-haiku-5-5'
const prompt = readFileSync(promptFile, 'utf8')
const system = systemFile ? readFileSync(systemFile, 'utf8') : ''
mkdirSync(out, { recursive: true })
const g = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...a], { cwd, encoding: 'utf8' })
for (let i = 1; i <= Number(runs); i++) {
  const repo = mkdtempSync(join(tmpdir(), 'audit-plain-'))
  g(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'add.js'), 'export function add(a, b) {\n  return a - b\n}\n')
  writeFileSync(join(repo, 'README.md'), '# tiny\n\n`add(a, b)` returns the sum of a and b.\n')
  g(repo, 'add', '-A'); g(repo, 'commit', '-qm', 'init')
  const p = prompt.replace(/Рабочая папка: .*/, `Рабочая папка: ${repo}`)
  const base = ['-p', p, '--output-format', 'stream-json', '--verbose', '--model', MODEL, '--permission-mode', 'acceptEdits']
  const ours = ['--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--allowedTools', 'Read,Edit,Write,Bash,Grep,Glob']
  const args = variant === 'default' ? base : variant === 'ours-min' ? [...base, ...(system ? ['--append-system-prompt', system] : []), ...ours]
    : [...base, ...(system ? ['--append-system-prompt', system] : []), ...ours, '--tools', 'Read,Edit,Write,Bash,Grep,Glob', '--disable-slash-commands']
  const t0 = Date.now()
  const r = spawnSync(process.env.SDLC_CLAUDE_BIN || 'claude', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26, timeout: 300_000 })
  writeFileSync(join(out, `${variant}-${i}.stream.jsonl`), r.stdout)
  let fixed = false
  try { fixed = execFileSync('node', ['--input-type=module', '-e', `import {add} from ${JSON.stringify(join(repo, 'add.js'))}; process.exit(add(2,3)===5&&add(-1,1)===0?0:1)`]) !== null } catch { fixed = false }
  console.log(JSON.stringify({ variant, i, wallMs: Date.now() - t0, exit: r.status, fixed, repo }))
}
