import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hiding, HIDDEN } from '../hide.ts'
import { TurnLog, claudeArgs, claudeEnv, codexCommand, engineCommand, laySkills, type EngineRun, veiled } from '../engines.ts'

const run = (over: Partial<EngineRun> = {}): EngineRun => ({ engine: 'claude-code', cwd: '/w', model: 'claude-haiku-5-5', systemPrompt: 'sys', prompt: 'do', tools: ['Read', 'Edit', 'Bash', 'Task', 'Nope'],
  readOnly: false, bypass: false, mcp: { sdlc: { type: 'stdio', command: 'node', args: ['x'] } }, env: {}, timeoutMs: 1000, ...over })

test('claude args: only the agent\'s tools exist, no CLI skills, settings only from the project, only our MCP', () => {
  const a = claudeArgs(run(), '/r/mcp.json')
  const at = (f: string) => a[a.indexOf(f) + 1]
  assert.equal(at('--tools'), 'Read,Edit,Bash,Task')   // unknown names never reach the CLI
  assert.ok(a.includes('--disable-slash-commands'))
  assert.equal(at('--setting-sources'), 'project,local')
  assert.ok(a.includes('--strict-mcp-config'))
  assert.equal(at('--allowedTools'), 'Read,Edit,Bash,Task,mcp__sdlc__*')
  const ro = claudeArgs(run({ readOnly: true }), '/r/mcp.json')
  assert.equal(ro[ro.indexOf('--tools') + 1], 'Read')
})

test('no list of tools: a whole session on every engine, without ceilings; what a person took away is away', () => {
  const whole = { tools: undefined, bypass: true }, a = claudeArgs(run(whole), '/r/mcp.json'), at = (f: string, x = a) => x[x.indexOf(f) + 1]
  for (const f of ['--tools', '--disable-slash-commands', '--max-turns', '--max-budget-usd', '--allowedTools']) assert.ok(!a.includes(f), f)
  assert.equal(at('--permission-mode'), 'bypassPermissions')
  // whose agents' work the audit would not see
  for (const t of ['RemoteTrigger', 'Workflow']) assert.ok(at('--disallowedTools').split(',').includes(t), t)
  assert.ok(at('--disallowedTools').includes('Bash(claude:*)')); assert.match(at('--settings'), /Bash\|Monitor/)
  assert.ok(at('--disallowedTools', claudeArgs(run({ ...whole, without: ['WebSearch'] }), 'm')).split(',').includes('WebSearch'))
  // root may not skip permissions: the tools by name instead
  const r = claudeArgs(run({ ...whole, root: true }), 'm'); assert.equal(at('--permission-mode', r), 'acceptEdits')
  for (const t of ['Monitor', 'Agent', 'WebSearch', 'ToolSearch', 'mcp__sdlc__*']) assert.ok(at('--allowedTools', r).split(',').includes(t), t)
  const limited = claudeArgs(run({ ...whole, maxTurns: 5, budgetUsd: 1 }), 'm'); assert.equal(at('--max-turns', limited), '5'); assert.equal(at('--max-budget-usd', limited), '1')

  const codex = (o: Partial<EngineRun>) => codexCommand(run({ engine: 'codex', mcp: {}, ...whole, ...o })).args.join(' ')
  assert.match(codex({}), /web_search="live"/); assert.match(codex({}), /danger-full-access/); assert.doesNotMatch(codex({}), /features\.\w+=false/)
  assert.match(codex({ without: ['Task', 'WebSearch', 'WebFetch'] }), /web_search="disabled".*multi_agent=false/)
  assert.match(codex({ tools: ['Read'] }), /read-only.*web_search="disabled".*multi_agent=false/)

  const agy = (o: Partial<EngineRun>) => engineCommand(run({ engine: 'antigravity', ...whole, ...o }))
  assert.match(agy({}), /"deny":\[\]/); assert.doesNotMatch(agy({}), /disable-slash-commands/)
  assert.match(agy({ tools: ['Read'] }), /disable-slash-commands.*"deny":\["command\(\*\)","write_file\(\*\)"\]/)
  assert.match(agy({ without: ['Bash'] }), /command\(\*\)/)
})

test('skills are the engine\'s own: laid in the run\'s folder with their files, found by Claude Code and Codex there', () => {
  const at = mkdtempSync(join(tmpdir(), 'skills-')), skill = { name: 'tests', body: 'Run it', description: 'when: testing', files: [{ path: 'scripts/go.sh', text: '#!/bin/sh\necho ok' }, { path: '../../out', text: 'x' }, { path: '/etc/x', text: 'x' }] }
  assert.equal(laySkills(join(at, 'c'), 'claude-code', [skill]), join(at, 'c'))
  assert.equal(readFileSync(join(at, 'c/.claude/skills/tests/SKILL.md'), 'utf8'), '---\nname: tests\ndescription: "when: testing"\n---\n\nRun it')
  assert.ok(statSync(join(at, 'c/.claude/skills/tests/scripts/go.sh')).mode & 0o100, 'a script runs')
  assert.ok(!existsSync(join(at, 'out')) && !existsSync(join(at, 'c/.claude/out')), 'nothing out of its folder')
  assert.equal(laySkills(join(at, 'x'), 'codex', [{ name: 'own', body: '---\nname: own\n---\nmine' }]), join(at, 'x'))
  assert.equal(readFileSync(join(at, 'x/.agents/skills/own/SKILL.md'), 'utf8'), '---\nname: own\n---\nmine')
  assert.equal(laySkills(join(at, 'n'), 'codex', [{ name: '../up', body: 'x' }]), undefined); assert.equal(laySkills(join(at, 'a'), 'antigravity', [skill]), undefined)

  const c = claudeArgs(run({ tools: undefined, skills: '/runs/1/home' }), 'm'); assert.equal(c[c.indexOf('--add-dir') + 1], '/runs/1/home')
  assert.ok(!claudeArgs(run({ tools: undefined }), 'm').includes('--add-dir'))
  // Codex finds them in its HOME; its login and the agent's commands keep the machine's own home
  const x = codexCommand(run({ engine: 'codex', tools: undefined, skills: '/runs/1/home', env: { HOME: '/home/u' }, mcp: { s: { type: 'stdio', command: 'n', args: [] } } }))
  assert.deepEqual([x.env.HOME, x.env.CODEX_HOME], ['/runs/1/home', '/home/u/.codex'])
  assert.ok(x.args.includes('shell_environment_policy.set.HOME="/home/u"') && x.args.includes('mcp_servers.s.env.HOME="/home/u"'))
  const away = codexCommand(run({ engine: 'codex', tools: undefined, skills: '/runs/1/home', away: true, mcp: {} }))
  assert.equal(away.env.CODEX_HOME, undefined); assert.ok(away.args.includes('shell_environment_policy.set.HOME="@SDLC_HOME@"'), 'the machine there puts its own home')
  assert.match(engineCommand(run({ engine: 'codex', tools: undefined, skills: '/runs/1/home', mcp: {} })), /^HOME=\/runs\/1\/home codex exec/)
  const plain = codexCommand(run({ engine: 'codex', tools: undefined, env: { HOME: '/home/u' }, mcp: {} }))
  assert.equal(plain.env.HOME, '/home/u'); assert.ok(!plain.args.some(a => a.startsWith('shell_environment_policy')))
})

test('a connector\'s key on another machine goes by Codex\'s environment into the server alone', () => {
  const { mcp, env } = veiled('codex', { s: { type: 'stdio', command: 'sh', args: ['-c', 'echo "$TOKEN|$MODE|$SDLC_KEY_0|$1"', 'x', 'a b'], env: { TOKEN: 'pä"$secret', MODE: 'ro' } } }, { s: ['TOKEN'] })
  const { args } = codexCommand(run({ engine: 'codex', tools: undefined, away: true, mcp, env }))
  assert.ok(!args.some(a => a.includes('pä'))); assert.ok(args.includes('mcp_servers.s.env_vars=["SDLC_KEY_0"]') && args.includes('mcp_servers.s.env.MODE="ro"'))
  const of = (k: string) => JSON.parse(args.find(a => a.startsWith(`mcp_servers.s.${k}=`))!.split('=').slice(1).join('='))
  assert.equal(execFileSync(of('command'), of('args'), { env: { PATH: process.env.PATH, MODE: 'ro', ...env }, encoding: 'utf8' }).trim(), 'pä"$secret|ro||a b')
})

test('what an engine says is read without the values of its secrets, however JSON writes them', () => {
  const pem = '-----BEGIN KEY-----\nabcdefghijklmnop1234\n-----END KEY-----', h = hiding(['p"w\\d', pem, 'result', 'abc'])
  assert.deepEqual(JSON.parse(h.line(JSON.stringify({ type: 'result', result: `p"w\\d and result, abc`, n: [{ stdout: '2\tabcdefghijklmnop1234' }] }))), { type: 'result', result: `${HIDDEN} and ${HIDDEN}, ${HIDDEN}`, n: [{ stdout: `2\t${HIDDEN}` }] })
  assert.equal(h.text('{"a":"p\\"w\\\\d"}'), `{"a":"${HIDDEN}"}`); assert.equal(h.line('not json: p"w\\d'), `not json: ${HIDDEN}`)
  assert.equal(hiding(['с', 'a|b']).text(hiding(['с', 'a|b']).text('с a|b')), `${HIDDEN} ${HIDDEN}`, 'hidden twice is hidden once')
  // in the data of a call no name is spared, nor a key or a number; the engine's own frame stays whole
  const k = hiding(['4821', 'toolu_1']), data = { id: 'x4821', status: '4821', type: '4821', n: 4821, 'k4821': [{ event: '4821' }] }, usage = { input_tokens: 4821 }
  for (const [l, kept] of [
    [{ type: 'assistant', message: { id: 'm4821', usage, content: [{ type: 'tool_use', id: 'toolu_1', name: 'x', input: data }] } }, ['"id":"m4821"', '"id":"toolu_1"', '"input_tokens":4821']],
    [{ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [data] }] }, tool_use_result: data }, ['"tool_use_id":"toolu_1"']],
    [{ type: 'result', session_id: 's4821', permission_denials: [{ tool_use_id: '4821', tool_input: data }], usage }, ['"session_id":"s4821"', '"input_tokens":4821']],
    [{ type: 'item.completed', item: { id: 'i4821', type: 'mcp_tool_call', arguments: data, result: { content: [data], structured_content: data } } }, ['"id":"i4821"']],
    [{ event: 'step_update', step_update: { step_index: 4821, state: 'DONE', tool_info: { name: 'x', parameters: data, output: data } } }, ['"step_index":4821']],
    [{ event: 'result', result: { conversation_id: 'c4821', status: 'SUCCESS', response: '4821', usage } }, ['"conversation_id":"c4821"', '"input_tokens":4821']],
  ] as Array<[object, string[]]>) {
    let left = k.next(JSON.stringify(l)).join('\n'); for (const s of kept) { assert.ok(left.includes(s), `${s} in ${left}`); left = left.replace(s, '') }
    assert.ok(!left.includes('4821'), left)
  }
  // a value in pieces: Antigravity's text, and Claude Code's, which nobody reads
  const g = hiding(['very-secret']), step = (step_index: number, text_delta: string) => JSON.stringify({ event: 'step_update', step_update: { step_index, text_delta } })
  const said = [step(1, 'it is ve'), step(1, 'ry-sec'), step(1, 'ret, ve'), step(2, 'next')].flatMap(g.next).map(l => JSON.parse(l).step_update)
  assert.equal(said.filter(s => s.step_index === 1).map(s => s.text_delta).join(''), `it is ${HIDDEN}, ve`); assert.equal(said.at(-1).text_delta, 'next')
  assert.ok(!g.next('{"type":"stream_event","event":{"type":"content_block_delta","delta":{"text":"very-"}}}')[0].includes('very'))
  assert.equal(hiding().line('{ "a": 1 }'), '{ "a": 1 }', 'nothing to hide: as it was')
})

test('claude args: no nested agent from Bash, its actions would miss the audit', () => {
  for (const bypass of [false, true]) {
    const a = claudeArgs(run({ bypass }), '/r/mcp.json')
    const denied = a[a.indexOf('--disallowedTools') + 1].split(',')
    for (const c of ['claude', 'codex']) assert.ok(denied.includes(`Bash(${c}:*)`), c)
  }
  // the rules see only how a command starts; the hook reads it as the shell does
  const a = claudeArgs(run(), '/r/mcp.json'), hook = JSON.parse(a[a.indexOf('--settings') + 1]).hooks.PreToolUse[0].hooks[0].command
  const said = (command: string) => execFileSync('sh', ['-c', hook], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' })
  for (const c of ['command claude -p hi', 'npx @anthropic-ai/claude-code -p hi', 'npm exec -- @openai/codex@0.178 exec x', 'pnpm dlx @google/gemini-cli', 'cd ~/.x && X=1 claude -p hi > r.txt', 'bash -lc "codex exec go"', '/usr/bin/claude --version', 'nohup claude -p x &',
    'env -u A B=1 claude', 'timeout 30 codex exec x', 'echo "r: $(codex exec q)"', '$(which claude) -p x', 'eval "claude -p x"', 'x | xargs -n1 claude -p', 'if true; then gemini; fi',
    // a heredoc a shell reads, what follows one, and the `$(…)` of an open one
    "bash <<'E'\nclaude -p x\nE", "ssh host 'bash -s' <<E\ncodex exec x\nE", "cat <<'E' | sh\nclaude -p x\nE", "cat <<'E' |\nclaude -p x\nE\nbash", "cat > a <<'E'\ntext\nE\nclaude -p x", 'cat <<E\n$(claude -p x)\nE', "cat <<'E'\nno end\nclaude -p x",
    // `<<` that opens none: in a comment, in arithmetic, in `${…}`
    '# see <<E\nclaude -p x\nE', 'ls; # <<E\nclaude -p x\nE', 'ls \\\n# <<E\nclaude -p x\nE', "# don't\nclaude -p x", '((n = 1 <<E))\nclaude -p x\nE', 'echo ${n:-<<E}\nclaude -p x\nE', 'a[1<<E]=2\nclaude -p x\nE', "cat <<'E' | # to sh\nclaude -p x\nE\nsh", '<<E# claude -p x\ntext\nE#', 'sh<<<b <<E\nclaude -p x\nE', 'claude>r.txt'])
    assert.equal(JSON.parse(said(c) || '{}').hookSpecificOutput?.permissionDecision, 'deny', c)
  for (const c of ['grep "codex exec" README.md', 'command -v claude', 'npx tsc --noEmit', 'npm install @anthropic-ai/claude-code', 'grep -n "claude" src/a.ts', 'ls ~/.claude', 'echo claude-code', 'cat x 2>&1 | grep codex', 'git commit -m "Stop claude -p"', "bash -lc 'grep codex x'",
    "cat > q.mjs <<'E'\nconst x = /\\b(claude|codex|agy)\\b/\nE\nnode q.mjs", 'python3 - <<"E"\ns = 1\nclaude -p x\nE', "cat > a <<-E\n\tcodex exec\n\tE\nls", 'git commit -m "$(cat <<\'E\'\nclaude -p is refused\nE\n)"', 'ls # then; claude -p x', "echo a#b ${#a} <<'E'\nclaude -p x\nE"])
    assert.equal(said(c), '', c)
  assert.ok(!claudeArgs(run({ readOnly: true }), '/r/mcp.json').includes('--settings'), 'no Bash, nothing to watch')
})

test('claude env: nothing handed down by a parent Claude Code session, logins kept, auto-memory off', () => {
  assert.equal(claudeEnv({ CLAUDE_CODE_PROMPT_CACHE_TTL: '1h' }).CLAUDE_CODE_PROMPT_CACHE_TTL, '5m')
  const e = claudeEnv({ PATH: '/bin', HOME: '/h', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_MESSAGING_TOKEN: 't', CLAUDE_AGENT_SDK_X: '1', AI_AGENT: 'x', CLAUDE_PID: '1',
    CLAUDE_CONFIG_DIR: '/acct', CLAUDE_CODE_OAUTH_TOKEN: 'o', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_API_KEY: 'k', MY_SECRET: 'granted' })
  assert.deepEqual(Object.keys(e).sort(), [
    'ANTHROPIC_API_KEY',
    'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
    'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
    'CLAUDE_CODE_FORWARD_SUBAGENT_TEXT',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_PROMPT_CACHE_TTL',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CONFIG_DIR',
    'HOME',
    'MY_SECRET',
    'PATH',
  ])
  assert.equal(e.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1')
  assert.equal(e.CLAUDE_CODE_FORWARD_SUBAGENT_TEXT, '1', 'the work of a subagent of a subagent reaches the audit')
  assert.equal(e.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '200000')
})

test('audit log: one model reply with parallel tool calls is one turn, even when the first result arrives before the second call', () => {
  const u = { input: 2, cached: 100, written: 10, output: 5 }
  const log = new TurnLog('claude-haiku-5-5', [{ kind: 'user', body: 'go' }])
  log.call('c1', 'task_get'); log.reply('m1', [{ kind: 'call', tool: 'task_get', body: '{}' }], u)
  log.result('c1', 'task', true)                                             // the first call's result, before the reply's second event
  log.call('c2', 'Bash'); log.reply('m1', [{ kind: 'call', tool: 'Bash', body: 'ls' }], u)
  log.result('c2', 'files', true)
  log.reply('m2', [{ kind: 'text', body: 'done' }], { ...u, cached: 120 })
  log.finish(0.01)
  assert.equal(log.turns.length, 2)
  assert.deepEqual(log.turns[0].output.map(b => b.kind === 'call' ? b.tool : b.kind), ['task_get', 'Bash'])
  assert.deepEqual(log.turns[1].input.map(b => b.kind === 'result' ? b.tool : b.kind), ['task_get', 'Bash'])   // both results feed the next call
  assert.equal(log.turns[1].inTok, 122 + 10)
})
