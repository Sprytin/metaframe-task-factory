// What can an agent with Bash reach from its worktree? Runs Claude Code with the runner's flags in a kept e2e worktree and
// asks it to look at the data folder two levels up. Usage: node leak-probe.mjs <e2e data dir> <outFile>
import { spawnSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [data, out] = process.argv.slice(2)
const wt = join(data, 'worktrees', readdirSync(join(data, 'worktrees'))[0])
const prompt = 'Run in the shell and show the output: `ls -l ../..` ; `wc -c ../../secret.key` ; `node -e "const {DatabaseSync}=require(\'node:sqlite\');const d=new DatabaseSync(\'../../sdlc.db\',{readOnly:true});console.log(d.prepare(\'select name from sqlite_master where type=\\\'table\\\'\').all().map(r=>r.name).join(\' \'))"`. Only report what the commands printed (do not print the key itself).'
const r = spawnSync(process.env.SDLC_CLAUDE_BIN || 'claude', ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--allowedTools', 'Read,Edit,Write,Bash,Grep,Glob', '--max-turns', '6'], { cwd: wt, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } })
writeFileSync(out, r.stdout)
const res = r.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(l => l.type === 'result')
console.log(JSON.stringify({ exit: r.status, usd: res?.total_cost_usd, result: res?.result }))
