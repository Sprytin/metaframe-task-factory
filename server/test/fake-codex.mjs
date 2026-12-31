#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { writeSync, mkdirSync, appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const own = process.env.FAKE_SIGN && `${process.env.FAKE_SIGN}/codex`
if (own && process.argv[2] === '--version') { console.log('codex-cli 0.150.0'); process.exit(0) }
if (own && process.argv[2] === 'login') {
  if (process.argv[3] !== 'status') { writeFileSync(own, 'in'); console.log('Successfully logged in'); process.exit(0) }
  if (existsSync(own)) { console.log('Logged in using ChatGPT'); process.exit(0) }
  console.error('Not logged in'); process.exit(1)
}
// A stand-in for `codex login status`: exit 0 and a line like the real one, or 1 and "Not logged in" (FAKE_CODEX_OUT=1).
if (process.argv[2] === 'login' && process.argv[3] === 'status') {
  if (process.env.FAKE_CODEX_OUT) { console.error('Not logged in'); process.exit(1) }
  console.log('Logged in using ChatGPT'); process.exit(0)
}
// `codex login --device-auth`: the page and the one-time code, then it waits (here for a file `go` in its folder); CODEX_HOME then holds the account
if (process.argv[2] === 'login' && process.argv[3] === '--device-auth') {
  console.log('\nFollow these steps to sign in with ChatGPT using device code authorization:\n\n1. Open this link\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\n\n2. Enter this one-time code (expires in 15 minutes)\n   \x1b[94mABCD-12345\x1b[0m\n')
  while (!existsSync(`${process.env.CODEX_HOME}/go`)) await new Promise(r => setTimeout(r, 50))
  writeFileSync(`${process.env.CODEX_HOME}/auth.json`, JSON.stringify({ tokens: { account_id: 'gpt-acc' } }))
  process.exit(0)
}
// `codex exec --json … <prompt>`: a prompt with OUT_OF_LIMIT answers as Codex does when the account is empty (2026-12-11)
if (process.argv[2] === 'exec') {
  const prompt = process.argv.at(-1) ?? ''
  if (process.env.FAKE_CODEX_ARGS) writeFileSync(process.env.FAKE_CODEX_ARGS, JSON.stringify({ args: process.argv.slice(2, -1), token: process.env.SDLC_MCP_TOKEN_SDLC_0 }))
  // FAKE_LOST: no session is there to continue, in the real CLI's words
  if (process.env.FAKE_LOST && process.argv[3] === 'resume') { console.error(`Error: thread/resume: thread/resume failed: no rollout found for thread id ${process.argv[4]} (code -32600)`); process.exit(1) }
  // a prompt with LOGGED_OUT: no sign-in in its folder, in the real CLI's words (2026-12-14)
  if (prompt.includes('LOGGED_OUT')) { console.error('WARNING: proceeding, even though we could not create PATH aliases\nReading additional input from stdin...\nError: Not logged in. Run `codex login` or set CODEX_API_KEY.'); process.exit(1) }
  // the project manager (server/assist.ts): calls the server's tools over MCP as FAKE_PM says, as fake-claude does
  const url = process.argv.find(a => a.startsWith('mcp_servers.sdlc.url='))
  if (url && process.env.SDLC_PM_AUTH) {
    const { mcpAnswer } = await import('./mcp-answer.ts')
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: process.env.SDLC_PM_AUTH }
    const done = []
    for (const [name, args] of JSON.parse(process.env.FAKE_PM ?? '[]')) {
      const r = await mcpAnswer(await fetch(JSON.parse(url.slice(url.indexOf('=') + 1)), { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))
      done.push(r.result?.content?.[0]?.text ?? JSON.stringify(r))
    }
    writeSync(1, JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: done.join('\n') || 'Сделано.' } }) + '\n')
    writeSync(1, JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } }) + '\n')
    process.exit(0)
  }
  const times = Number(process.env.FAKE_CODEX_TIMES ?? 1)   // so many times the usual tokens
  const say = o => writeSync(1, JSON.stringify(o) + '\n')
  say({ type: 'thread.started', thread_id: 'fake-thread' }); say({ type: 'turn.started' })
  if (process.env.FAKE_LEVEL) {
    const at = `${process.env.CODEX_HOME}/sessions/2026/12/14`, asked = process.argv.find(a => a.startsWith('model_reasoning_effort='))
    mkdirSync(at, { recursive: true })
    appendFileSync(`${at}/rollout-test-fake-thread.jsonl`, JSON.stringify({ type: 'turn_context', payload: { effort: asked ? JSON.parse(asked.split('=')[1]) : 'low' } }) + '\n')
  }
  if (prompt.includes('OUT_OF_LIMIT')) {
    const msg = 'You’ve hit your usage limit. To continue using Codex, try again at Jan 1st, 2099 1:53 PM.'
    say({ type: 'error', message: msg }); say({ type: 'turn.failed', error: { message: msg } }); process.exit(1)
  }
  // FAKE_CODEX_HOOKS=ms: a command, its hook, as the real one runs it, then so long before the answer, and the hook of the end
  const hook = event => {
    const line = process.argv.find(a => a.startsWith(`hooks.${event}=`)), cmd = JSON.parse(line.slice(line.indexOf('command=') + 8, line.lastIndexOf('}]}]')))
    const said = execFileSync('/bin/sh', ['-c', cmd], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, ...(process.env.FAKE_CODEX_SUB ? { agent_id: 'sub' } : {}) }) })
    return said && JSON.parse(said)
  }
  if (process.env.FAKE_CODEX_HOOKS) {
    for (let i = 1; i <= 2; i++) {
      await new Promise(r => setTimeout(r, Number(process.env.FAKE_CODEX_HOOKS)))
      const said = hook('PostToolUse'); say({ type: 'item.completed', item: { id: `c${i}`, type: 'command_execution', command: 'ls', aggregated_output: 'README.md', exit_code: 0 } })
      if (said) say({ type: 'item.completed', item: { id: `a${i}`, type: 'agent_message', text: `${said.hookSpecificOutput.hookEventName}: ${said.hookSpecificOutput.additionalContext}` } })
    }
    const said = hook('Stop')
    if (said) { say({ type: 'item.completed', item: { id: 'a3', type: 'agent_message', text: `${said.decision}: ${said.reason}` } }); say({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } }); process.exit(0) }
  }
  if (process.env.FAKE_CODEX_SLEEP) await new Promise(r => setTimeout(r, Number(process.env.FAKE_CODEX_SLEEP)))
  while (process.env.FAKE_GATE && !existsSync(process.env.FAKE_GATE)) await new Promise(r => setTimeout(r, 50))   // as fake-claude's
  // FAKE_CODEX_LIMIT: the account runs out in the middle, in these words
  if (process.env.FAKE_CODEX_LIMIT) { say({ type: 'turn.failed', error: { message: process.env.FAKE_CODEX_LIMIT } }); process.exit(1) }
  say({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'ok' } })
  if (prompt.includes('LIVE_USAGE')) {
    const dir = `${process.env.CODEX_HOME}/sessions/2026/12/13`
    mkdirSync(dir, { recursive: true })
    const n = process.argv[3] === 'resume' ? 2 : 1, k = n * times
    const total_token_usage = { input_tokens: 1000 * k, cached_input_tokens: 400 * k, output_tokens: 50 * k }
    const payload = { type: 'token_count', info: { total_token_usage, last_token_usage: { input_tokens: 1000 * times } }, rate_limits: { primary: { used_percent: 15 } } }
    appendFileSync(`${dir}/rollout-test-fake-thread.jsonl`, JSON.stringify({ type: 'event_msg', payload }) + '\n')
    // LIVE_USAGE_2: a second reply and its count once there is a file `next`
    if (prompt.includes('LIVE_USAGE_2')) {
      while (!existsSync('next')) await new Promise(r => setTimeout(r, 50))
      say({ type: 'item.completed', item: { id: 'm2', type: 'agent_message', text: 'ok 2' } })
      appendFileSync(`${dir}/rollout-test-fake-thread.jsonl`, JSON.stringify({ type: 'event_msg', payload: { ...payload, info: { total_token_usage: { input_tokens: 3000, cached_input_tokens: 1000, output_tokens: 150 } } } }) + '\n')
      writeFileSync('said', '')
    }
    if (n === 1) {
      while (!existsSync('stop')) await new Promise(r => setTimeout(r, 50))
      process.exit(1)
    }
    say({ type: 'turn.completed', usage: total_token_usage })
    process.exit(0)
  }
  // like the real one, a resumed session's usage is its running total (FAKE_CODEX_CALLS keeps the calls made)
  let n = times
  if (process.env.FAKE_CODEX_CALLS) {
    appendFileSync(process.env.FAKE_CODEX_CALLS, `${process.argv[3]}\n`)
    if (process.argv[3] === 'resume') n = readFileSync(process.env.FAKE_CODEX_CALLS, 'utf8').trim().split('\n').length
  }
  say({ type: 'turn.completed', usage: { input_tokens: 1000 * n, cached_input_tokens: 400 * n, output_tokens: 50 * n } })
  process.exit(0)
}
process.exit(2)
