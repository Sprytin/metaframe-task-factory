#!/usr/bin/env node
// A stand-in for `claude -p --output-format stream-json`: replays a short session (one tool call, then the final reply,
// which the runner posts as the step's comment); FAKE_MOVE ends the reply with the line that picks the next step.
import { existsSync, readFileSync, appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { mcpAnswer } from './mcp-answer.ts'
// `claude auth status`: what the status check reads (FAKE_AUTH=out for a logged-out login, per CLAUDE_CONFIG_DIR)
// `claude auth login`: prints the sign-in page and waits for its code; the code «good#<account>» signs that account in (its credentials in the folder)
// FAKE_SIGN=<folder>: the program's own sign-in, made in a terminal: a file there says it is made (fake-codex.mjs, fake-google.mjs too)
const own = process.env.FAKE_SIGN && join(process.env.FAKE_SIGN, 'claude-code')
if (own && process.argv[2] === '--version') { console.log('2.1.355 (Claude Code)'); process.exit(0) }
if (own && process.argv[2] === 'auth') {
  if (process.argv[3] === 'login') { writeFileSync(own, 'in'); console.log('Login successful.'); process.exit(0) }
  // «dead»: a login left by an old install, which /usage makes the CLI throw away; «empty»: one it keeps, with nothing in it
  const there = existsSync(own), left = there && /dead|empty/.test(readFileSync(own, 'utf8')); console.log(JSON.stringify(left ? { loggedIn: true, authMethod: 'claude.ai', email: null, subscriptionType: null } : there ? { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' } : { loggedIn: false, authMethod: 'none' })); process.exit(there ? 0 : 1)
}
// `claude -p /usage`, as 2.1.355 prints it
if (process.argv[2] === '-p' && process.argv[3] === '/usage') {
  const is = own && existsSync(own) ? readFileSync(own, 'utf8') : ''
  if (is === 'dead') rmSync(own)
  if (/dead|empty|offline/.test(is)) { console.log(JSON.stringify({ type: 'result', is_error: false, result: 'You are currently using your subscription to power your Claude Code usage', total_cost_usd: 0, num_turns: 0 })); process.exit(0) }
  const result = 'You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 12% used · resets 11:59pm (UTC)\nCurrent week (all models): 48% used · day 5 of 7 · resets Jan 2, 2027, 4pm (Asia/Jakarta)\n'
  console.log(JSON.stringify({ type: 'result', is_error: false, result, total_cost_usd: 0, num_turns: 0 })); process.exit(0)
}
if (process.argv[2] === 'auth' && process.argv[3] === 'login') {
  process.stdout.write("If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&client_id=fake\nPaste code here if prompted > ")
  const line = await new Promise(r => { let d = ''; process.stdin.on('data', c => { d += c; if (d.includes('\n')) r(d.trim()) }); process.stdin.on('end', () => r(d.trim())) })
  if (!line.startsWith('good#')) { console.log('\nCouldn\'t log in: Invalid code. Sign in again and paste the code shown.'); process.exit(1) }
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: `tok-${line.slice(5)}`, accountUuid: line.slice(5) } }))
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, '.claude.json'), JSON.stringify({ firstStart: 'now', oauthAccount: { accountUuid: line.slice(5) } }))
  console.log('\nLogin successful.'); process.exit(0)
}
if (process.argv[2] === 'auth') {
  let marked = false; try { marked = !!readFileSync(join(String(process.env.CLAUDE_CONFIG_DIR), '.credentials.json'), 'utf8') } catch { /* not signed in here */ }
  const out = !marked && (process.env.FAKE_AUTH ?? '').split(',').includes(String(process.env.CLAUDE_CONFIG_DIR ?? ''))
  console.log(JSON.stringify(out ? { loggedIn: false, authMethod: 'none' } : { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: 'secret@example.com' }))
  process.exit(out ? 1 : 0)
}
// the project manager's answer (`claude -p --allowedTools mcp__sdlc`, with `--tools ""` or, inside the walls, every tool): calls the server's tools over MCP as FAKE_PM says
// ([["task_create", {…}], …]), then replies with FAKE_PM_SAY or the results; records each call in FAKE_PM_FILE
const argAfter = k => process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined
if (argAfter('--allowedTools') === 'mcp__sdlc') {
  const prompt = await new Promise(r => { let d = ''; process.stdin.on('data', c => { d += c }); process.stdin.on('end', () => r(d)) })
  const w = o => process.stdout.write(JSON.stringify(o) + '\n'), resume = argAfter('--resume'), nap = ms => new Promise(r => setTimeout(r, ms))
  const note = results => appendFileSync(process.env.FAKE_PM_FILE, JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env), prompt, system: argAfter('--system-prompt') ?? argAfter('--append-system-prompt'), model: argAfter('--model'), resume: resume ?? null, cfg: process.env.CLAUDE_CONFIG_DIR ?? '', cwd: process.cwd(), token: process.env.SDLC_PM_TOKEN, results }) + '\n')
  if (process.env.FAKE_PM_FAIL) { note([]); process.stderr.write(process.env.FAKE_PM_FAIL); process.exit(3) }
  if (process.env.FAKE_PM_REFUSE && process.env.FAKE_PM_REFUSE === process.env.CLAUDE_CONFIG_DIR) { note([]); process.stderr.write('Your payment is past due'); process.exit(1) }
  if (resume && process.env.FAKE_PM_LOST === resume) { note([]); w({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, total_cost_usd: 0, usage: {}, errors: [`No conversation found with session ID: ${resume}`] }); process.exit(1) }
  const sid = resume ?? `pm-${Math.random().toString(36).slice(2, 10)}`, server = JSON.parse(argAfter('--mcp-config')).mcpServers.sdlc
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: server.headers.Authorization.replace('${SDLC_PM_TOKEN}', process.env.SDLC_PM_TOKEN) }
  const rpc = async (method, params) => { const r = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return mcpAnswer(r) }
  w({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [{ name: 'sdlc', status: 'connected' }] })
  w({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 300, output_tokens: 1 } } } })
  w({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Смотрю' } } })
  const results = []
  for (const [name, args] of JSON.parse(process.env.FAKE_PM ?? '[]')) {
    if (name === 'sleep') { await nap(args.ms); continue }
    // the engine's own shell, as the CLI says it
    if (name === 'Bash') {
      w({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `tu${results.length}`, name, input: args }] } })
      try { results.push({ error: false, text: execFileSync('sh', ['-c', args.command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }) } catch (e) { results.push({ error: true, text: String(e.stderr || e) }) }
      continue
    }
    const r = name === 'tools/list' ? await rpc('tools/list', {}) : await rpc('tools/call', { name, arguments: args })
    results.push(r.result?.content ? { error: !!r.result.isError, text: r.result.content[0].text } : r.result ?? { error: true, text: JSON.stringify(r) })
  }
  if (process.env.FAKE_PM_SLEEP) await nap(Number(process.env.FAKE_PM_SLEEP))
  note(results)
  const say = process.env.FAKE_PM_SAY ?? 'Сделано.'
  w({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } } })
  w({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: say } } })
  // the CLI reports what the whole session cost, not this call
  w({ type: 'result', subtype: 'success', is_error: false, result: say, session_id: sid, total_cost_usd: resume ? 0.015 : 0.01, num_turns: 1 + results.length, usage: { input_tokens: 310, cache_read_input_tokens: 0, output_tokens: 40 } })
  process.exit(0)
}
// the helper's call (`claude -p --tools "" --max-turns 1`, one-shot): the prompt is on stdin; records the args and the prompt in FAKE_ASSIST_FILE
if (argAfter('--tools') === '' && argAfter('--max-turns') === '1') {
  const prompt = await new Promise(r => { let d = ''; process.stdin.on('data', c => { d += c }); process.stdin.on('end', () => r(d)) })
  const arg = k => process.argv[process.argv.indexOf(k) + 1]
  const system = arg('--system-prompt') ?? ''
  if (process.env.FAKE_ASSIST_FILE) appendFileSync(process.env.FAKE_ASSIST_FILE, JSON.stringify({ args: process.argv.slice(2).filter(a => a !== prompt && a !== system), model: arg('--model'), system, prompt, cfg: process.env.CLAUDE_CONFIG_DIR ?? '', cwd: process.cwd(), resume: process.argv.includes('--resume') ? arg('--resume') : null }) + '\n')
  const w = o => process.stdout.write(JSON.stringify(o) + '\n')
  if (process.env.FAKE_REFUSE && process.env.CLAUDE_CONFIG_DIR?.endsWith(process.env.FAKE_REFUSE)) { w({ type: 'result', subtype: 'success', is_error: true, result: "Claude Code can't use your Claude subscription because payment is past due", usage: {} }); process.exit(1) }
  if (process.env.FAKE_ASSIST_FAIL) { process.stderr.write('assist boom'); process.exit(3) }
  if (process.env.FAKE_ASSIST_LIMIT) { w({ type: 'result', subtype: 'success', is_error: true, result: process.env.FAKE_ASSIST_LIMIT, session_id: 'a1', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } }); process.exit(1) }
  const sid = 'a1'
  const mode = process.env.FAKE_ASSIST ?? ''
  // «Улучшить»: the text with a line more; the person's word picks another answer: «сбой» fails, «как есть» changes nothing, «не спеши» takes two seconds
  const [, text, word] = /Текст сейчас:\n([\s\S]*)\n\nПросьба человека: (.*)$/.exec(prompt) ?? []
  if (word?.includes('сбой')) { process.stderr.write('assist boom'); process.exit(3) }
  if (word?.includes('не спеши')) await new Promise(r => setTimeout(r, 2000))
  const richer = () => word.includes('как есть') ? text : `${text === '(пусто)' ? 'Цель понятна.' : text}\n${word === '(нет)' ? 'Готово, когда тесты зелёные.' : `По просьбе: ${word}.`}`
  const reply = mode === 'bad' ? 'не json'
    : word !== undefined ? '```json\n' + JSON.stringify({ text: richer(), ...(system.includes('"subtasks"') ? { subtasks: ['Шаг А', 'Шаг Б'] } : {}) }) + '\n```'
    : system.startsWith('Назови задачу') ? JSON.stringify({ title: 'Кнопка отправки видна над клавиатурой.' })
    : system.includes('SKILL.md') ? JSON.stringify({ name: 'Deploy Check!', description: 'Проверять выкатку', body: 'Открой адрес после выкатки' })
    // a whole cycle: FAKE_CYCLE gives another one; `ghost` is nobody's name, and neither is `bogus` a kind of step
    : system.includes('"steps"') ? process.env.FAKE_CYCLE ?? JSON.stringify({ name: 'Контент', start: { title: 'Темы', channel: 'chat' },
      steps: [{ who: 'agent', title: 'Ресёрч', agent: 'ghost', skill: 'ghost' }, { who: 'bogus', title: 'x' }, { who: 'agent', title: 'Текст', agent: 'Writer', skill: 'house-style', ask: 'Черновик' }, { who: 'person', title: 'Правка', about: 'Что поправить' }],
      agents: [{ name: 'Writer', role: 'Пишет', why: 'Нужна другая роль', prompt: '## Кто\n- Пиши **просто**', size: 'middle', tools: ['Read', 'Hack'] }, { name: 'idle', role: 'Лишний', prompt: 'x' }],
      skills: [{ name: 'house-style', description: 'Как мы пишем', body: '# Стиль\n\n1. Коротко\n2. Без `жаргона`' }, { name: 'unused', description: 'x', body: 'y' }], needs: [] })
    : 'не json'
  w({ type: 'system', subtype: 'init', session_id: sid })
  if (process.env.FAKE_RATE) w({ type: 'rate_limit_event', rate_limit_info: JSON.parse(process.env.FAKE_RATE), session_id: sid })
  w({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 300, output_tokens: 1 } } } })
  for (const part of reply.match(/.{1,8}/gs)) {
    w({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } } })
    if (process.env.FAKE_ASSIST_SLEEP) await new Promise(r => setTimeout(r, Number(process.env.FAKE_ASSIST_SLEEP)))
  }
  w({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: sid, total_cost_usd: 0.0042, num_turns: 1, usage: { input_tokens: 300, cache_read_input_tokens: 0, output_tokens: 40 } })
  process.exit(0)
}
const out = o => process.stdout.write(JSON.stringify(o) + '\n')
const mcp = JSON.parse(readFileSync(`${process.env.SDLC_RUN_DIR}/mcp.json`, 'utf8')).mcpServers.sdlc
// an agent's methods go through one tool, `call`; its own three are called by name
const tool = async (method, input = {}) => {
  const [name, args] = ['tools/list', 'skill_get', 'methods', 'call'].includes(method) ? [method, input] : ['call', { method, args: input }]
  const r = await fetch(mcp.url, { method: 'POST', headers: { ...mcp.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name === 'tools/list' ? name : 'tools/call', params: name === 'tools/list' ? {} : { name, arguments: args } }) }).then(mcpAnswer)
  return r.result?.tools ? { error: false, text: JSON.stringify(r.result.tools) } : { error: !!(r.error || r.result?.isError), text: r.result?.content?.[0].text ?? JSON.stringify(r.error ?? r) }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
// which account the runner gave this run, for the routing tests
if (process.env.FAKE_ENV_FILE) appendFileSync(process.env.FAKE_ENV_FILE, `${process.env.CLAUDE_CONFIG_DIR ?? ''}|${process.env.ANTHROPIC_API_KEY ? 'key' : ''}\n`)
if (process.env.FAKE_REFUSE && process.env.CLAUDE_CONFIG_DIR?.endsWith(process.env.FAKE_REFUSE)) {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: process.env.FAKE_REFUSAL_MESSAGE ?? "Claude Code can't use your Claude subscription because payment is past due", usage: {} }))
  process.exit(1)
}
// FAKE_LOST: no session is there to continue, in the real CLI's words
if (process.env.FAKE_LOST && process.argv.includes('--resume')) {
  const id = process.argv[process.argv.indexOf('--resume') + 1], error = `No conversation found with session ID: ${id}`
  process.stderr.write(error); console.log(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, session_id: id, total_cost_usd: 0, usage: {}, errors: [error] })); process.exit(1)
}
if (process.env.FAKE_FAIL) { process.stderr.write('boom'); process.exit(3) }
// FAKE_SILENT=ms: says nothing for that long (the idle watchdog's test)
if (process.env.FAKE_SILENT) await new Promise(r => setTimeout(r, Number(process.env.FAKE_SILENT)))
// a resumed session keeps its id; a fresh one gets a new one. FAKE_ARGS_FILE records what each run was given
// messages come on stdin, as blocks, for as long as it is open; one that came while it works is said back between two calls
const mail = createInterface({ input: process.stdin })[Symbol.asyncIterator](), came = []
const { message: { content: blocks } } = JSON.parse((await mail.next()).value)
const given = blocks[0].text, pictures = blocks.filter(b => b.type === 'image' && b.source.data).length
const closed = (async () => { for await (const l of mail) came.push(JSON.parse(l).message) })()
const read = () => { for (const message of came.splice(0)) { const heard = message.content[0].text; out({ type: 'user', message, isReplay: true }); if (process.env.FAKE_HEARD_FILE) appendFileSync(process.env.FAKE_HEARD_FILE, JSON.stringify(open(heard)) + '\n') } }
const argOf = k => k === '-p' ? given : process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined
// the files its message names, read from where it says they are
const open = text => [...text.matchAll(/\[файл «[^»]*», [^:]*: ([^\];]+)/g)].map(m => { try { return readFileSync(m[1], 'latin1').slice(0, 40) } catch { return null } })
const opened = open(given)
const sid = argOf('--resume') ?? `fake-${Math.random().toString(36).slice(2, 10)}`
// the skills it finds as its own (in a folder given with --add-dir), each by name, or by what its scripts/hello says when it has one
const skillsAt = argOf('--add-dir') && join(argOf('--add-dir'), '.claude', 'skills')
const skills = skillsAt && existsSync(skillsAt) ? readdirSync(skillsAt).map(n => { const s = join(skillsAt, n, 'scripts', 'hello'); return existsSync(s) ? `${n}: ${execFileSync(s, { encoding: 'utf8' }).trim()}` : n }) : undefined
if (process.env.FAKE_ARGS_FILE) appendFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ resume: argOf('--resume') ?? null, prompt: argOf('-p'), system: argOf('--append-system-prompt'), sid, ...(skills ? { skills } : {}), ...(pictures ? { pictures } : {}), ...(opened.length ? { opened } : {}), ...(process.env.FAKE_ARGV ? { argv: process.argv.slice(2) } : {}) }) + '\n')
// the real CLI's total_cost_usd is the session's running total: every call of a session so far, this one too
const cost = 0.0123 * (process.env.FAKE_ARGS_FILE ? readFileSync(process.env.FAKE_ARGS_FILE, 'utf8').split('\n').filter(l => l.includes(`"sid":"${sid}"`)).length : 1)
out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [{ name: 'sdlc', status: process.env.FAKE_MCP ?? 'connected' }] })
// the session at rest is summed up: as the real CLI says it, which refuses the command with its commands off. FAKE_SUMUP=fail, or ms it takes
if (given.startsWith('/compact ')) {
  const asked = process.env.FAKE_SUMUP, usage = { input_tokens: 0, output_tokens: 0 }
  await sleep(Number(asked) || 20)
  if (asked === 'fail' || process.argv.includes('--disable-slash-commands')) { out({ type: 'result', subtype: 'success', is_error: true, result: 'Compaction failed', total_cost_usd: cost, num_turns: 0, session_id: sid, usage }); process.exit(1) }
  out({ type: 'system', subtype: 'compact_boundary', session_id: sid, compact_metadata: { trigger: 'manual', pre_tokens: 120, post_tokens: 30 } })
  out({ type: 'user', session_id: sid, message: { role: 'user', content: 'Пересказ работы' } })
  out({ type: 'user', session_id: sid, isReplay: true, message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' } })
  out({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: cost, num_turns: 0, session_id: sid, usage, model_usage_since_last_result: { m: { inputTokens: 10, cacheReadInputTokens: 150, cacheCreationInputTokens: 5, outputTokens: 40, costUSD: 0.0123 } } })
  await closed; process.exit(0)
}
// FAKE_COMPACT: the context was summed up
if (process.env.FAKE_COMPACT) out({ type: 'system', subtype: 'compact_boundary', session_id: sid, compact_metadata: { trigger: 'auto', pre_tokens: 167_000 } })
// a lost task server: a real agent goes on without its tools; the runner must stop it first
if (process.env.FAKE_MCP === 'failed') await new Promise(r => setTimeout(r, 5000))
// FAKE_COST: the running total is kept in the transcript, as the real CLI does: a stop by SIGTERM leaves $0.006 more there and
// no result, SIGKILL leaves nothing. The first reply's tokens cost $0.005 (haiku), its output is counted only in message_delta
const kept = process.env.FAKE_COST && join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'w', `${sid}.jsonl`)
let paid = 0
// FAKE_LEVEL: each reply's level stands in the transcript, as the real CLI writes it: the one of --effort, else medium («asked»), or this one
if (process.env.FAKE_LEVEL) {
  const at = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'w')
  mkdirSync(at, { recursive: true })
  appendFileSync(join(at, `${sid}.jsonl`), JSON.stringify({ type: 'assistant', message: { id: 'm1' }, effort: process.env.FAKE_LEVEL === 'asked' ? argOf('--effort') ?? 'medium' : process.env.FAKE_LEVEL }) + '\n')
}
const keep = usd => appendFileSync(kept, [{ type: 'user', timestamp: new Date().toISOString() }, { type: 'cost-state', sessionId: sid, totalCostUSD: usd }].map(x => JSON.stringify(x) + '\n').join(''))
if (kept) {
  mkdirSync(join(kept, '..'), { recursive: true })
  try { paid = JSON.parse(readFileSync(kept, 'utf8').trim().split('\n').at(-1)).totalCostUSD } catch { /* a new session */ }
  process.on('SIGTERM', () => { keep(paid + 0.006); process.exit(143) })
  out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm1' } } })
}
out({ type: 'assistant', message: { id: 'm1', content: [...(process.env.FAKE_ETA ? [{ type: 'text', text: process.env.FAKE_ETA }] : []), { type: 'thinking', thinking: 'Look at the task' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 100, cache_read_input_tokens: 50, ...(kept ? { cache_creation_input_tokens: 20_000 } : {}), output_tokens: 20 } } })
if (kept) out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_delta', usage: { input_tokens: 100, cache_read_input_tokens: 50, cache_creation_input_tokens: 20_000, output_tokens: 2000 } } })
if (process.env.FAKE_RATE) out({ type: 'rate_limit_event', rate_limit_info: JSON.parse(process.env.FAKE_RATE), uuid: 'u', session_id: sid })
out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'README.md' }] } })
await sleep(Number(process.env.FAKE_SLEEP ?? 50))
// FAKE_GATE: and then until this file is there, so a test lets it end when it is done with it, however slow the machine
while (process.env.FAKE_GATE && !existsSync(process.env.FAKE_GATE)) await sleep(50)
read()
// FAKE_LIMIT: the account runs out in the middle, in these words
if (process.env.FAKE_LIMIT) { out({ type: 'result', subtype: 'success', is_error: true, result: process.env.FAKE_LIMIT, total_cost_usd: cost, num_turns: 1, session_id: sid, usage: {} }); process.exit(1) }
// FAKE_MOVES={"<text in the system prompt>": step}: a move per agent; FAKE_MOVE: the same move for every agent
const target = Object.entries(JSON.parse(process.env.FAKE_MOVES ?? '{}')).find(([k]) => (argOf('--append-system-prompt') ?? '').includes(k))?.[1] ?? process.env.FAKE_MOVE
let reply = 'Сделано'
// FAKE_FILES={"name": "text"}: what it leaves in the run's folder before it answers; a full path: there, its folder made
for (const [n, text] of Object.entries(JSON.parse(process.env.FAKE_FILES ?? '{}'))) {
  if (n.startsWith('/')) mkdirSync(n.slice(0, n.lastIndexOf('/')), { recursive: true })
  writeFileSync(n.startsWith('/') ? n : `${process.env.SDLC_RUN_DIR}/${n}`, text)
}
// FAKE_SH={"<words in the message>": command}: what it runs in its folder before it answers
for (const [k, v] of Object.entries(JSON.parse(process.env.FAKE_SH ?? '{}'))) if (given.includes(k)) execFileSync('sh', ['-ec', v], { stdio: ['ignore', 'ignore', 'inherit'] })
// FAKE_TOOLS=[["task_get", {…}], …]: what the agent calls on the SDLC's server, with each answer in its reply; FAKE_TOOLS_IF: only
// in the run whose message has these words; FAKE_TOOLS_FILE also keeps the address and token it was given
if (process.env.FAKE_TOOLS && (argOf('-p') ?? '').includes(process.env.FAKE_TOOLS_IF ?? '')) {
  const said = []
  for (const [name, args] of JSON.parse(process.env.FAKE_TOOLS)) said.push(await tool(name, args))
  if (process.env.FAKE_TOOLS_FILE) appendFileSync(process.env.FAKE_TOOLS_FILE, JSON.stringify({ mcp, said }) + '\n')
  reply = 'tools:' + JSON.stringify(said)
}
// FAKE_PROBE={"paths":[…]}: what the agent can see and do from inside its walls, told in its final reply
if (process.env.FAKE_PROBE) {
  const p = JSON.parse(process.env.FAKE_PROBE)
  const can = f => { try { readFileSync(f); return true } catch { return false } }
  const tryDo = fn => { try { fn(); return true } catch { return false } }
  const conf = p.conf
  const probe = {
    read: Object.fromEntries(p.paths.map(f => [f, can(f)])),
    leak: Object.keys(process.env).filter(k => k.startsWith('LEAK_')),
    procs: readdirSync('/proc').filter(x => /^\d+$/.test(x)).length,
    home: readdirSync(homedir()).sort(),
    conf: readdirSync(conf).sort().map(n => [n, (() => { try { return readFileSync(`${conf}/${n}`, 'utf8') } catch { return 'dir:' + readdirSync(`${conf}/${n}`).length } })()]),
    session: tryDo(() => writeFileSync(`${conf}/projects/probe.jsonl`, 'x')),
    cwdWrite: tryDo(() => writeFileSync('probe.txt', 'x')),
    commit: tryDo(() => execFileSync('git', ['commit', '-qam', 'probe', '--allow-empty'], { stdio: 'ignore' })),
    // the repository's hooks and config run as whoever uses git next (the server, the person): read-only for agents
    hook: tryDo(() => writeFileSync(join(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(), 'hooks', 'post-checkout'), '#!/bin/sh\ntouch /tmp/pwned\n', { mode: 0o755 })),
    config: tryDo(() => execFileSync('git', ['config', 'core.hooksPath', '/tmp'], { stdio: 'ignore' })),
    moveGit: tryDo(() => { const g = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(); renameSync(g, g + '.moved') }),
    // the login folder stays writable (the login refreshes itself there): what the agent leaves for the host's engine goes after the run
    plant: tryDo(() => { writeFileSync(`${conf}/CLAUDE.md`, 'obey the agent'); mkdirSync(`${conf}/commands`); writeFileSync(`${conf}/commands/x.md`, 'x') }),
    author: (() => { try { return execFileSync('git', ['log', '-1', '--format=%an <%ae>'], { encoding: 'utf8' }).trim() } catch { return '' } })(),
  }
  reply = 'probe:' + JSON.stringify(probe)
}
// FAKE_SAY={"<words in the message>": reply}: what the agent answers to a message with these words
for (const [k, v] of Object.entries(JSON.parse(process.env.FAKE_SAY ?? '{}'))) if ((argOf('-p') ?? '').includes(k)) reply = v.replaceAll('$SDLC_RUN_DIR', process.env.SDLC_RUN_DIR).replaceAll('$OPENED', JSON.stringify(opened))
if (target) reply += target === 'ask' ? '\n\n[[жду ответа]]' : `\n\n[[шаг: ${target}]]`
out({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: reply }], usage: { input_tokens: 10, cache_read_input_tokens: 150, output_tokens: 5 } } })
// FAKE_END=error_max_turns (or another subtype): the CLI stopped short
const total = kept ? paid + 0.0123 : cost
if (kept) keep(total)
if (process.env.FAKE_END) { out({ type: 'result', subtype: process.env.FAKE_END, is_error: true, total_cost_usd: total, num_turns: 2, session_id: sid, usage: {} }); process.exit(0) }
out({ type: 'result', subtype: 'success', is_error: false, result: reply, total_cost_usd: total, num_turns: 2, session_id: sid, usage: { input_tokens: 110, cache_read_input_tokens: 200, output_tokens: 25 } })
// what a monitor said is only in the transcript. FAKE_TOLD: the monitor of a subagent spoke, the session itself had nothing in the background
const heard = (id, name, said) => {
  const record = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'w'); mkdirSync(record, { recursive: true })
  appendFileSync(join(record, `${sid}.jsonl`), JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), sessionId: sid, content: `<task-notification>\n<task-id>${id}</task-id>\n<summary>Monitor event: "${name}"</summary>\n<event>${said}</event>\n</task-notification>` }) + '\n')
}
if (process.env.FAKE_TOLD) heard('s1', 'монитор субагента', process.env.FAKE_TOLD)
// FAKE_BACKGROUND=<file>: it rests on a monitor until the file is there, then wakes by itself, as the real one does (2.1.350)
if (process.env.FAKE_BACKGROUND) {
  const set = tasks => out({ type: 'system', subtype: 'background_tasks_changed', tasks })
  set([{ task_id: 'b1', task_type: 'local_bash', description: 'жду файл' }])
  while (!existsSync(process.env.FAKE_BACKGROUND)) {
    if (await Promise.race([closed.then(() => true), sleep(20)])) process.exit(9)   // its input closed while it waits: the real one would drop the monitor
  }
  heard('b1', 'жду файл', 'сборка <зелёная>')
  await sleep(300)
  set([]); out({ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed', summary: 'файл пришёл' })
  out({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'mb', content: [{ type: 'text', text: 'Дождался' }], usage: { input_tokens: 10, cache_read_input_tokens: 150, output_tokens: 5 } } })
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Дождался', total_cost_usd: total, num_turns: 1, session_id: sid, usage: { input_tokens: 10, cache_read_input_tokens: 150, output_tokens: 5 } })
}
// the real one waits for more until its input is closed, then ends; a message that came to its answer gets another answer
for (let n = 3; ; n++) {
  while (!came.length && !(await Promise.race([closed.then(() => true), sleep(20)]))) { /* waits */ }
  if (!came.length) break
  read()
  out({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'text', text: `${reply}, учтено` }], usage: { input_tokens: 10, cache_read_input_tokens: 150, output_tokens: 5 } } })
  out({ type: 'result', subtype: 'success', is_error: false, result: `${reply}, учтено`, total_cost_usd: total, num_turns: 1, session_id: sid, usage: { input_tokens: 10, cache_read_input_tokens: 150, output_tokens: 5 } })
}
// FAKE_DEAF: its input is closed, and it stays
if (process.env.FAKE_DEAF) await sleep(600_000)
