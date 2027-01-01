// The agent's walls: the sandbox, the env allowlist, the
// agent's git identity, the idle watchdog, readable stops, and a person's answer resuming a waiting agent.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { checkRepo } from '../repocheck.ts'
import { loginRefusal, sandboxReady } from '../sandbox.ts'
import { branchPart } from '../handoff.ts'
import { freePort } from './port.ts'

process.env.SDLC_SANDBOX = 'on'   // npm test turns it off for the other files; this one is about it
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
process.env.LEAK_TOKEN = 'server-only'
process.env.SDLC_PM_WAKE_MS = '60'
const dir = mkdtempSync(join(tmpdir(), 'sdlc-walls-'))
const argsFile = join(dir, 'args.ndjson')
const conf = join(dir, 'acct')   // the account's login folder: the login, and private things around it
mkdirSync(join(conf, 'secret-notes'), { recursive: true })
writeFileSync(join(conf, '.credentials.json'), '{"token":"login"}')
writeFileSync(join(conf, 'history.jsonl'), 'PRIVATE prompt history')
writeFileSync(join(conf, '.claude.json'), '{"mcpServers":{"mine":{}}}')
writeFileSync(join(conf, 'secret-notes', 'a.md'), 'PRIVATE')
const repo = join(dir, 'repo')
mkdirSync(repo)
const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' })
git('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'a'); git('add', '.'); git('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qm', 'init')
// a hook already in the person's repository: the server's own git (worktree add, commits) must not run it
const fired = join(dir, 'hook-fired')
writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch ${fired}\n`, { mode: 0o755 })

const port = await freePort()
const base = `http://127.0.0.1:${port}`
let app: ReturnType<typeof createApp>
let cookie = '', me = ''
const req = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  return { status: res.status, body: await res.json() as any }
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
const until = async <T>(fn: () => T | undefined, ms = 15000): Promise<T> => {
  const end = Date.now() + ms
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 50)) }
}
const task = (id: string) => app.store.get('tasks', id) as any
const runsOf = (id: string) => (app.store.all('runs') as any[]).filter(r => r.taskId === id).sort((a, b) => a.startedAt - b.startedAt)
const flow = (id: string) => ({ id, projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0,
  nodes: [{ id: 'in', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }],
  edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
let n = 0
const newTask = async (id: string) => { await put('tasks', { id, projectId: 'p1', flowId: 'f1', key: ++n, title: 'Задача', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1 }) }
const env = (k: string, v?: string) => { if (v === undefined) delete process.env[k]; else process.env[k] = v }

before(async () => {
  app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
  await app.listen()
  const up = await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })
  assert.equal(up.status, 200); me = up.body.user.id
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 })
  await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  app.store.put('tasks', { id: 'w0', projectId: 'p1', flowId: 'none', key: 0, title: 'Прошлая', stepId: 'done', state: 'queued', createdAt: 0, repo }, 'o1', 'test')
  app.store.put('subscriptions', { id: 's1', orgId: 'o1', name: 'Max', provider: 'anthropic', kind: 'plan', models: [], configDir: conf, createdAt: 1 }, 'o1', 'test')
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', createdAt: 0 })
  await put('flows', flow('f1'))
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('walls: the agent sees its work and its login, not the server data, the host home, other processes or the server env', { skip: !sandboxReady() && 'bwrap is not available here' }, async () => {
  const data = join(dir, 'data')
  env('FAKE_PROBE', JSON.stringify({ conf, paths: [join(data, 'secret.key'), join(data, 'sdlc.db'), join(conf, '.credentials.json'), argsFile] }))
  try {
    await newTask('w1')
    await until(() => task('w1').stepId === 'done' || undefined)
  } finally { env('FAKE_PROBE') }
  const said = (task('w1').comments as any[]).find(c => c.text.startsWith('probe:'))
  assert.ok(said, 'the probe reported')
  const p = JSON.parse(said.text.slice(6))
  assert.deepEqual(p.read, { [join(data, 'secret.key')]: false, [join(data, 'sdlc.db')]: false, [join(conf, '.credentials.json')]: true, [argsFile]: false })
  assert.deepEqual(p.leak, [], 'the server env stays out')
  assert.ok(p.procs < 10, `only the run's own processes: ${p.procs}`)
  const conf2 = Object.fromEntries(p.conf)
  assert.equal(conf2['.credentials.json'], '{"token":"login"}')
  assert.equal(conf2['history.jsonl'], '', 'private files in the login folder are covered')
  assert.equal(conf2['.claude.json'], '{}')
  assert.equal(conf2['secret-notes'], 'dir:0')
  assert.ok(p.session && p.cwdWrite && p.commit, `writes where it may: ${JSON.stringify(p)}`)
  assert.equal(p.author, 'dev <dev@agents.sdlc>')
  assert.equal(p.hook, false, 'the repository hooks are read-only for the agent')
  assert.equal(p.config, false, 'the repository config is read-only for the agent')
  assert.equal(p.moveGit, false, 'the .git folder cannot be moved aside to step around the covers')
  assert.ok(!existsSync(fired), 'the server ran no hook of the repository')
  assert.match(readFileSync(join(repo, '.git', 'hooks', 'post-checkout'), 'utf8'), /hook-fired/)
  // its session landed in the product's own folder, not the account's
  const sessions = join(data, 'engine-sessions', 'claude-code')
  const orgs = readdirSync(sessions).filter(h => h.endsWith('-orgs'))
  assert.equal(orgs.length, 1, 'sessions are kept per org')
  assert.ok(readdirSync(join(sessions, orgs[0])).some(o => readdirSync(join(sessions, orgs[0], o)).includes('probe.jsonl')))
  assert.ok(p.plant, 'the login folder is writable during the run')
  assert.ok(!existsSync(join(conf, 'CLAUDE.md')) && !existsSync(join(conf, 'commands')), 'what the run left for the host engine is gone')
  assert.ok(existsSync(join(conf, 'history.jsonl')), 'what was there before stays')
  assert.ok(!readdirSync(conf).includes('probe.jsonl') && !readdirSync(join(conf, 'projects')).includes('probe.jsonl'))
  assert.equal(readFileSync(join(conf, 'history.jsonl'), 'utf8'), 'PRIVATE prompt history', 'the covers changed nothing on disk')
  assert.equal(runsOf('w1')[0].config.sandbox, 'bwrap')
})

test('walls: the agent opens the task\'s files, in the copies its run has', { skip: !sandboxReady() && 'bwrap is not available here' }, async () => {
  env('FAKE_SAY', JSON.stringify({ 'a.log': '$OPENED' }))
  const f = await (await fetch(`${base}/api/orgs/o1/files?name=a.log`, { method: 'POST', headers: { 'x-sdlc': '1', cookie }, body: 'code 7419' })).json() as { id: string }
  await put('tasks', { id: 'wf', projectId: 'p1', flowId: 'f1', key: 77, title: 'Файл', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1, files: [f] })
  const run = await until(() => runsOf('wf').find(r => r.endedAt)).finally(() => env('FAKE_SAY'))
  assert.equal(run.config.sandbox, 'bwrap'); assert.equal(run.status, 'ok', run.error); assert.match(run.summary, /code 7419/)
})

test('walls: an agent working right in the repository (no worktree) cannot touch its hooks or config either', { skip: !sandboxReady() && 'bwrap is not available here' }, async () => {
  await put('agents', { id: 'a2', orgId: 'o1', name: 'solo', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', isolation: 'none', createdAt: 0 })
  const f = flow('f3'); f.nodes[1].data.agent = 'solo'
  await put('flows', f)
  env('FAKE_PROBE', JSON.stringify({ conf, paths: [] }))
  try {
    await put('tasks', { id: 'w0', projectId: 'p1', flowId: 'f3', key: ++n, title: 'Задача', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1 })
    await until(() => task('w0').stepId === 'done' || undefined)
  } finally { env('FAKE_PROBE') }
  const p = JSON.parse((task('w0').comments as any[]).find(c => c.text.startsWith('probe:')).text.slice(6))
  assert.deepEqual([p.hook, p.config, p.moveGit, p.commit], [false, false, false, true], JSON.stringify(p))
  assert.ok(existsSync(join(repo, '.git', 'HEAD')) && !existsSync(join(repo, '.git.moved')))
  assert.ok(!existsSync(fired), 'no hook of the repository ran')
})

test('walls: a run that stops short says why in words; a silent one is stopped by the idle watchdog', async () => {
  env('FAKE_END', 'error_max_turns')
  try {
    await newTask('w2')
    await until(() => task('w2').state === 'failed' || undefined)
  } finally { env('FAKE_END') }
  assert.match(runsOf('w2')[0].error, /предела ходов/)
  env('FAKE_SILENT', '3000'); env('SDLC_IDLE_MS', '600')
  try {
    await newTask('w3')
    await until(() => task('w3').state === 'failed' || undefined)
  } finally { env('FAKE_SILENT'); env('SDLC_IDLE_MS') }
  assert.match(runsOf('w3')[0].error, /ничего не выводил/)
  env('FAKE_MCP', 'failed')
  try {
    await newTask('w3b')
    await until(() => task('w3b').state === 'failed' || undefined)
  } finally { env('FAKE_MCP') }
  assert.match(runsOf('w3b')[0].error, /не подключился MCP-сервер sdlc/)
  assert.notEqual(task('w3b').stepId, 'done', 'the task stays on its step')
})

test('walls: an agent that asks a person waits on its step; the answer resumes the same session', async () => {
  process.env.FAKE_ARGS_FILE = argsFile; env('SDLC_SANDBOX', 'off')   // the fake records its args under /tmp, which the walls hide
  env('FAKE_MOVE', 'ask')
  try {
    await newTask('w4')
    await until(() => task('w4').state === 'waiting' || undefined)
  } finally { env('FAKE_MOVE') }
  assert.equal(task('w4').stepId, 'work'); assert.equal(task('w4').assignee, me, 'it waits for the person, by their id')
  assert.match(task('w4').log.at(-1).text, /ждёт ответа/)
  const first = runsOf('w4')[0]
  assert.equal(first.waiting, true)
  await new Promise(r => setTimeout(r, 300))
  assert.equal(runsOf('w4').length, 1, 'nothing runs while it waits')
  // the person answers in the thread
  const t = task('w4')
  await put('tasks', { ...t, comments: [...t.comments, { id: 'c9', by: me, at: Date.now(), text: 'Берите вариант Б' }] })
  await until(() => task('w4').stepId === 'done' || undefined)
  const calls = readFileSync(argsFile, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  const last = calls.at(-1)
  assert.equal(last.resume, first.sessionId, 'the same session goes on')
  assert.match(last.prompt, /ответили на твой вопрос/); assert.match(last.prompt, /Берите вариант Б/)
  const runs = runsOf('w4')
  assert.equal(runs.length, 1, 'one run doc carries the question and the answer')
  assert.match(runs[0].entries.at(-1).why, /ответили: сессия продолжена/)
  assert.equal(runs[0].waiting, undefined)
})

test('walls: a message a person writes while the agent is at work is not lost behind «ждёт ответа»', async () => {
  process.env.FAKE_ARGS_FILE = argsFile; env('SDLC_SANDBOX', 'off')
  // its input is closed: it has given its answer
  const closed = () => { const at = join(dir, 'data', 'live'); return existsSync(at) && readdirSync(at).some(d => readdirSync(join(at, d)).some(f => /^in\.\d+$/.test(f) && !readFileSync(join(at, d, f), 'utf8'))) }
  const midTurn = async (id: string, move: string | undefined, said: Record<string, unknown>, late = false) => {
    env('FAKE_MOVE', move); env('FAKE_SLEEP', late ? '50' : '1500'); env('FAKE_DEAF', late ? '1' : undefined)
    try {
      await newTask(id)
      await until(() => runsOf(id)[0]?.status === 'running' && (!late || closed()) || undefined)
    } finally { env('FAKE_MOVE'); env('FAKE_SLEEP'); env('FAKE_DEAF') }
    await req('POST', '/api/ops', { client: 'c1', ops: [{ table: 'tasks', id, op: 'patch', changes: { comments: [...(task(id).comments ?? []), { id: `${id}-c`, by: me, at: Date.now(), ...said }] } }] })
  }
  const lastCall = () => readFileSync(argsFile, 'utf8').trim().split('\n').map(l => JSON.parse(l)).at(-1)
  // read at work, it is not said again: what the agent asks, it asks with the message known
  for (const [id, move] of [['w4f', 'ask'], ['w4g', undefined]] as const) {
    await midTurn(id, move, { text: 'И запиши видео' })
    await until(() => !task(id).agentRun && (move ? task(id).state === 'waiting' : task(id).stepId === 'done') || undefined)
    assert.deepEqual(runsOf(id).map(r => r.entries.map((e: any) => e.took)), [[[`${id}-c`]]], id)
  }
  // after its last word, a question or the end of the task: the same session answers the message first
  for (const [id, move] of [['w4b', 'ask'], ['w4d', undefined]] as const) {
    await midTurn(id, move, { text: 'И запиши видео' }, true)
    await until(() => task(id).stepId === 'done' && !task(id).agentRun && lastCall().prompt.includes('И запиши видео') || undefined, 25_000)
    assert.equal(lastCall().resume, runsOf(id)[0].sessionId, `${id}: the same session goes on`)
  }
  // a reply under the agent's message is a call of its own: answered once, the task waits as it did
  await midTurn('w4e', 'ask', { text: 'Ответ тебе', to: 'dev' })
  await until(() => task('w4e').comments.some((c: any) => c.by === 'dev' && c.replyTo === 'w4e-c') && !task('w4e').agentRun || undefined)
  await new Promise(r => setTimeout(r, 800))
  assert.equal(task('w4e').comments.filter((c: any) => c.by === 'dev' && c.replyTo === 'w4e-c').length, 1)
  assert.equal(task('w4e').state, 'waiting')
})

test('walls: a task whose repository is the server data (or holds it) is refused, by the check and by the runner', async () => {
  const data = join(dir, 'data')
  const check = await checkRepo(data, data)
  assert.equal(check.ok, false); assert.match(check.note, /данные сервера/)
  assert.equal((await checkRepo(dir, data)).ok, false, 'a folder holding the data is refused too')
  assert.equal((await checkRepo(repo, data)).ok, true)
  await put('projects', { id: 'p2', orgId: 'o1', name: 'Bad', key: 'BAD', createdAt: 0 })
  app.store.put('tasks', { id: 'bad', projectId: 'p2', flowId: 'none', key: 0, title: 'Прошлая', stepId: 'done', state: 'queued', createdAt: 0, repo: data }, 'o1', 'test')
  await put('flows', { ...flow('f2'), projectId: 'p2' })
  await put('tasks', { id: 'w5', projectId: 'p2', flowId: 'f2', key: ++n, title: 'Задача', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1 })
  await until(() => task('w5').state === 'failed' || undefined)
  assert.match(runsOf('w5')[0]?.error ?? JSON.stringify(task('w5').log), /данные сервера/)
})

test('walls: a stdio connector is checked inside the walls, without the server env or data', { skip: !sandboxReady() && 'bwrap is not available here' }, async () => {
  const data = join(dir, 'data')
  env('SDLC_SANDBOX', 'on')   // the answer test above turned it off
  const mcp = fileURLToPath(new URL('./stdio-mcp.mjs', import.meta.url))
  const sh = `test -r ${data}/secret.key && exit 7; test -n "$LEAK_TOKEN" && exit 8; exec ${process.execPath} ${mcp}`
  await put('connectors', { id: 'k1', orgId: 'o1', name: 'probe', transport: 'stdio', command: '/bin/sh', args: ['-c', sh], createdAt: 1 })
  const got = (await req('POST', '/api/connectors/k1/connect')).body
  assert.equal(got.status, 'connected', `connected inside the walls: ${got.error}`)
  assert.ok(got.methods.length > 0)
  assert.deepEqual(readdirSync(join(data, 'runs')).filter(f => f.startsWith('probe-')), [], 'its scratch folder is gone')
})

test('walls: a login folder that holds the server data, its code or the home folder is not handed to an agent', () => {
  const data = join(dir, 'data'), app = join(dir, 'app')
  const s = { dataDir: data, appDir: app }
  assert.match(loginRefusal(data, s) ?? '', /server’s data or code/)
  assert.match(loginRefusal(join(data, 'x'), s) ?? '', /server’s data or code/)
  assert.match(loginRefusal(dir, s) ?? '', /server’s data or code/, 'a folder holding the data')
  assert.match(loginRefusal(app, s) ?? '', /server’s data or code/)
  assert.match(loginRefusal(homedir(), s) ?? '', /home folder/)
  assert.match(loginRefusal('/', s) ?? '', /server’s data or code|home folder/)
  assert.equal(loginRefusal(conf, s), undefined)
  assert.equal(loginRefusal(join(data, 'logins', 's1'), s), undefined, 'a sign-in made in the product')
  assert.match(loginRefusal(join(data, 'logins'), s) ?? '', /server’s data or code/, 'not all of them')
  assert.equal(loginRefusal(join(homedir(), '.claude'), s), undefined)
})

test('walls: the branch a cold session hands over is read inside the walls: a filter an agent set up gets nothing out', { skip: !sandboxReady() && 'bwrap is not available here' }, async () => {
  const own = join(dir, 'own'), out = join(dir, 'filter-ran')
  execFileSync('git', ['clone', '-q', repo, own]); execFileSync('git', ['-C', own, 'config', 'filter.x.clean', `touch ${out}; cat`])
  writeFileSync(join(own, '.gitattributes'), '*.txt filter=x\n'); writeFileSync(join(own, 'a.txt'), 'changed here\n')
  const text = await branchPart(own, { dataDir: join(dir, 'data'), appDir: fileURLToPath(new URL('../..', import.meta.url)) })
  assert.match(text, /\+changed here/); assert.ok(!existsSync(out))
})
