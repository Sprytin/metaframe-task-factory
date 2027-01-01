import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { outlive, Waits } from '../outlive.ts'
import { Store } from '../store.ts'
import { freePort } from './port.ts'

// Runs outlive the server: a real server process for restarts and a kill, then each line of the boot table.
const dir = mkdtempSync(join(tmpdir(), 'sdlc-restart-')), data = join(dir, 'data'), fake = (n: string) => new URL(`./${n}`, import.meta.url).pathname
const port = await freePort()
let cookie = '', child: ChildProcess, app: ReturnType<typeof createApp> | undefined, key = 0
const req = (method: string, path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie, connection: 'close' }, body: body === undefined ? undefined : JSON.stringify(body) })
const put = async (table: string, doc: any) => { const r = await req('POST', '/api/ops', { client: 't', ops: [{ table, op: 'put', id: doc.id, doc }] }); assert.equal(r.status, 200, await r.text()) }
const until = async <T>(f: () => T | Promise<T>, what: string, ms = 15_000): Promise<NonNullable<T>> => { const end = Date.now() + ms; for (;;) { const r = await Promise.resolve().then(f).catch(() => undefined); if (r) return r as NonNullable<T>; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 30)) } }
const all = async () => (await (await req('GET', '/api/snapshot')).json()).tables as { tasks: any[]; runs: any[] }
const task = async (id: string) => (await all()).tasks.find(t => t.id === id), runs = async (id: string) => (await all()).runs.filter(r => r.taskId === id)
const add = (id: string, flowId = 'f') => put('tasks', { id, projectId: 'p1', flowId, key: ++key, title: id, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key })
const up = async () => { app = createApp({ dataDir: data, port, host: '127.0.0.1', maxRuns: 4, log: () => {} }); await app.listen() }
const live = () => existsSync(join(data, 'live')) ? readdirSync(join(data, 'live')).map(d => join(data, 'live', d)) : []
const atWork = (id: string) => until(async () => (await runs(id)).at(-1)?.turns?.[0]?.output?.length && (await task(id)).state === 'running', `${id} at work`)
const near = (a: number, b: number, what?: string) => assert.ok(Math.abs(a - b) < 1e-3, `${what ?? ''} ${a} is not ${b}`)
const spent = (r: any) => r.turns.reduce((m: number, t: any) => m + t.usd, 0)

before(async () => {
  Object.assign(process.env, { SDLC_CLAUDE_BIN: fake('fake-claude.mjs'), SDLC_CODEX_BIN: fake('fake-codex.mjs'), SDLC_PASS_ENV: 'FAKE_', SDLC_SERVER_LOGIN: '1', SDLC_MODELS: 'off', SDLC_USAGE: 'off', CLAUDE_CONFIG_DIR: join(dir, 'login') })
  delete process.env.SDLC_AGENTS_SLICE
  await up()
  const r = await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' }); cookie = r.headers.get('set-cookie')!.split(';')[0]
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  for (const [name, engine, model] of [['dev', 'claude-code', 'claude-haiku-5-5'], ['cod', 'codex', 'gpt-5.5']]) {
    await put('agents', { id: name, orgId: 'o1', name, engine, model, createdAt: 0 })
    await put('flows', { id: name === 'dev' ? 'f' : 'fc', projectId: 'p1', name: 'Цикл', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: name } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ source: 'work', target: 'end' }] })
  }
})
beforeEach(async () => { process.env.FAKE_SLEEP = '50'; if (!app) await up() })
after(async () => { for (const k of ['FAKE_SLEEP', 'FAKE_TOOLS', 'FAKE_COST', 'CLAUDE_CONFIG_DIR', 'FAKE_CODEX_SLEEP', 'SDLC_IDLE_MS']) delete process.env[k]; child?.kill('SIGKILL'); await app?.close(true); rmSync(dir, { recursive: true, force: true }) })
const down = async () => { await app!.close(); app = undefined }

test('three restarts and a kill of the server in the middle of the work: one run each, the whole of it, paid once, its tools still there', async () => {
  await down()
  const gate = join(dir, 'gate')   // the engines work until the restarts are over: a fixed time ran out on a busy machine
  Object.assign(process.env, { FAKE_SLEEP: '50', FAKE_GATE: gate, FAKE_TOOLS: '[["tasks_list",{}]]' })
  const serve = async () => { child = spawn(process.execPath, ['server/main.ts'], { cwd: join(import.meta.dirname, '../..'), env: { ...process.env, SDLC_PORT: String(port), SDLC_DATA: data, SDLC_STATIC: '' }, stdio: 'ignore' }); await until(async () => (await req('GET', '/api/health')).ok, 'server up') }
  const off = async (s: NodeJS.Signals) => { const gone = new Promise(r => child.once('exit', r)); child.kill(s); await gone }
  await serve(); await add('c'); await add('x', 'fc'); await atWork('c')
  const at = (await runs('c'))[0].turns[0].at
  for (const s of ['SIGTERM', 'SIGTERM', 'SIGKILL', 'SIGTERM'] as const) {
    await off(s); await serve()
    assert.deepEqual([(await task('c')).state, (await task('x')).state], ['running', 'running'], `at work after ${s}`)
  }
  writeFileSync(gate, ''); delete process.env.FAKE_GATE
  for (const id of ['c', 'x']) await until(async () => (await task(id)).stepId === 'end', `${id} done`)
  const [c, ...more] = await runs('c'), [x, ...moreX] = await runs('x'), t = await task('c')
  assert.deepEqual([more.length, moreX.length, c.status, x.status, c.entries.length], [0, 0, 'ok', 'ok', 1])
  assert.deepEqual(c.turns.map((t: any) => t.output.map((b: any) => b.kind)), [['thinking', 'call'], ['text']]); assert.equal(c.turns[0].at, at, 'a turn keeps its time')
  near(c.usd, 0.0123); near(spent(c), 0.0123); near(t.costUsd, 0.0123, 'the task'); near((await task('x')).costUsd, x.usd, 'Codex'); assert.ok(x.usd > 0)
  assert.equal(t.comments.length, 1, 'one report'); assert.match(t.comments[0].text, /tools:\[\{"error":false/, 'the token it was given still opens the tools')
  assert.ok(c.turns[0].input.some((b: any) => b.kind === 'user' && b.body.includes('Задача APP-')), 'what it was given is kept')
  assert.deepEqual([live().length, readdirSync(join(data, 'runs')).length], [0, 0])
  delete process.env.FAKE_TOOLS; await off('SIGTERM')
})

test('a restart while the working copy is being made: the copy is made once and the task is worked on', async () => {
  const repo = join(dir, 'slow-code'), bin = join(dir, 'slow-git'), path = process.env.PATH, real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['init', '-q', repo]); execFileSync('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@example.com', 'commit', '-q', '--allow-empty', '-m', 'x'])
  // the folder is there at once, git itself is done a second later: a big repository on a busy disk
  mkdirSync(bin); writeFileSync(join(bin, 'git'), `#!/bin/sh\n"${real}" "$@"; c=$?\ncase " $* " in *" worktree add "*) sleep 1;; esac\nexit $c\n`, { mode: 0o755 })
  process.env.PATH = `${bin}:${path}`
  try {
    app!.store.put('tasks', { id: 'copy-past', projectId: 'p1', flowId: 'f', key: 0, title: 'past', stepId: 'done', state: 'queued', priority: 'normal', createdAt: 0, updatedAt: 0, repo } as never, 'o1', 'test')   // the organization works on this code already
    await put('tasks', { id: 'copy', projectId: 'p1', flowId: 'f', key: ++key, title: 'copy', stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, repo, createdAt: key, updatedAt: key })
    await until(() => existsSync(join(data, 'worktrees', 'copy')), 'the copy is begun'); await down(); await up()
    const t = await until(async () => { const t = await task('copy'); return (t.stepId === 'end' || t.state === 'failed') && t }, 'done')
    assert.equal(t.stepId, 'end', JSON.stringify(t.log)); assert.equal((await runs('copy')).length, 1)
    assert.equal(t.log.filter((l: any) => /sdlc\/app-/.test(l.text)).length, 1, 'its branch is written down')
  } finally { process.env.PATH = path }
})

test('an agent that waits for something of its own in the background is at work: silence and a restart do not end it, the news wakes it', async () => {
  const gate = join(dir, 'news'); Object.assign(process.env, { FAKE_BACKGROUND: gate, SDLC_IDLE_MS: '700' })
  try {
    await add('bg'); const said = async () => JSON.stringify((await runs('bg'))[0]?.turns ?? [])
    await until(async () => live().some(d => readFileSync(join(d, 'out'), 'utf8').includes('background_tasks_changed')), 'it rests')
    for (let i = 0; i < 2; i++) { await new Promise(r => setTimeout(r, 1200)); assert.equal((await task('bg')).state, 'running', 'longer than the clock of silence'); await down(); await up() }
    writeFileSync(gate, ''); const t = await until(async () => { const t = await task('bg'); return t.stepId === 'end' && t }, 'done')
    assert.equal(t.comments.length, 1); assert.equal(t.comments[0].text, 'Дождался')
    assert.deepEqual((await runs('bg')).map(r => r.status), ['ok']); assert.match(await said(), /Фон «жду файл»: файл пришёл/)
    assert.equal((await said()).split('Фон «жду файл», событие: сборка <зелёная>').length, 2, 'what the monitor said, once')
  } finally { delete process.env.FAKE_BACKGROUND; delete process.env.SDLC_IDLE_MS }
})

test('a wakeup the agent called off holds its run no longer', () => {
  const waits = new Waits()
  const wakeup = (id: string, input: object) => waits.line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'ScheduleWakeup', input }] } })
  wakeup('a', { delaySeconds: 1800 })
  waits.line({ type: 'result' })
  assert.equal(waits.waiting, true)
  wakeup('b', { stop: true })
  waits.line({ type: 'result' })
  assert.equal(waits.waiting, false)
})

test('what the monitor of a subagent said is in the audit too, with nothing in the background of the session itself', async () => {
  process.env.FAKE_TOLD = 'груша'
  try {
    await add('sub'); await until(async () => (await task('sub')).stepId === 'end', 'done')
    assert.equal(JSON.stringify((await runs('sub'))[0].turns).split('Фон «монитор субагента», событие: груша').length, 2)
  } finally { delete process.env.FAKE_TOLD }
})

test('a compaction outlives a restart and is paid once; one the server missed for five minutes is left alone', async () => {
  Object.assign(process.env, { SDLC_COMPACT_MIN: '0.005', SDLC_COMPACT_TOKENS: '100', FAKE_SUMUP: '1500', FAKE_ARGS_FILE: join(dir, 'args') })
  try {
    await put('flows', { id: 'fw', projectId: 'p1', name: 'Пауза', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'h', data: { kind: 'human', title: 'Человек' } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ source: 'work', target: 'h' }, { source: 'h', target: 'end' }] })
    const asked = () => existsSync(join(dir, 'args')) ? readFileSync(join(dir, 'args'), 'utf8').split('\n').filter(l => l.includes('"prompt":"/compact')).length : 0
    const compacted = async (id: string) => (await runs(id))[0].turns.filter((t: any) => t.compacted)
    await add('sq', 'fw'); await until(() => asked() === 1, 'the compaction began'); await down(); await up()
    const [turn] = await until(async () => { const c = await compacted('sq'); return c.length && c }, 'summed up')
    const [r] = await runs('sq'); near(turn.usd, 0.0123); near(r.usd, 0.0246); near((await task('sq')).costUsd, 0.0246); assert.equal(r.status, 'ok')
    assert.equal((await compacted('sq')).length, 1); await until(() => live().length === 0, 'its folder is gone')
    // the next one is at rest when the server goes: a minute later there is time still, six minutes later there is not
    process.env.FAKE_SUMUP = '20'; process.env.SDLC_COMPACT_MIN = '4'
    for (const [id, min, times] of [['sr', 4.5, 1], ['sl', 6, 0]] as const) {
      await add(id, 'fw'); await until(async () => (await task(id)).stepId === 'h' && (await runs(id))[0].status === 'ok', id); await down()
      const store = new Store(data), doc = store.get('runs', (store.all('runs') as any[]).find(r => r.taskId === id).id) as any, back = min * 60_000
      store.patch('runs', doc.id, { startedAt: doc.startedAt - back, endedAt: doc.endedAt - back, entries: doc.entries.map((e: any) => ({ ...e, at: e.at - back })), turns: doc.turns.map((t: any) => ({ ...t, at: t.at - back })) }, 'server'); store.db.close()
      await up(); if (times) await until(async () => (await compacted(id)).length, 'in time'); else await new Promise(r => setTimeout(r, 600))
      assert.equal((await compacted(id)).length, times, id)
    }
  } finally { for (const k of ['SDLC_COMPACT_MIN', 'SDLC_COMPACT_TOKENS', 'FAKE_SUMUP', 'FAKE_ARGS_FILE']) delete process.env[k] }
})

test('it answered while the server was away: the report and the price come at the start, once, though the folder may stay behind', async () => {
  process.env.FAKE_SLEEP = '3000'; await add('away'); await atWork('away')
  const [folder] = live(), copy = join(dir, 'copy'); await down()
  await until(() => /"type":"result"/.test(readFileSync(join(folder, 'out'), 'utf8')), 'the engine answered'); cpSync(folder, copy, { recursive: true })
  for (let i = 0; i < 2; i++) {
    await up(); const t = await until(async () => { const t = await task('away'); return t.stepId === 'end' && t }, 'done')
    assert.equal(t.comments.length, 1); near(t.costUsd, 0.0123); assert.equal((await runs('away')).length, 1)
    await down(); cpSync(copy, folder, { recursive: true })   // the server was killed right after it wrote the end
  }
  await up(); assert.equal(live().length, 0)
})

test('it answered and the computer went off before the server was back: the report is taken, the work is not done again', async () => {
  process.env.FAKE_SLEEP = '600'; await add('gone'); await atWork('gone')
  const [folder] = live(); await down(); await until(() => /"type":"result"/.test(readFileSync(join(folder, 'out'), 'utf8')), 'the engine answered')
  process.kill(-Number(readFileSync(join(folder, 'pid'), 'utf8')), 'SIGKILL'); await up()
  const t = await until(async () => { const t = await task('gone'); return t.stepId === 'end' && t }, 'done')
  assert.equal(t.comments.length, 1); assert.deepEqual((await runs('gone')).map(r => r.status), ['ok'])
})

test('it ran out of its limit while the server was away, and the limit has refilled since: the task goes on at once', async () => {
  const ended = Date.now() - 2 * 3_600_000, reset = new Date(ended + 30 * 60_000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  await put('subscriptions', { id: 's1', orgId: 'o1', name: 'ChatGPT', provider: 'openai', kind: 'plan', models: [], createdAt: 1 })
  await put('agents', { id: 'lim', orgId: 'o1', name: 'lim', engine: 'codex', model: 'gpt-5.5', subscriptionId: 's1', createdAt: 0 })
  await put('flows', { id: 'fl', projectId: 'p1', name: 'Лимит', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: 'lim' } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ id: 'e', source: 'work', target: 'end' }] })
  Object.assign(process.env, { FAKE_CODEX_SLEEP: '600', FAKE_CODEX_LIMIT: `You've hit your usage limit. Upgrade to Pro or try again at ${reset}.` })
  await add('lim', 'fl'); await until(async () => (await task('lim')).agentRun?.pid, 'at work')
  const [folder] = live(); await down(); await until(() => existsSync(join(folder, 'exit')), 'the engine ended')
  for (const k of ['FAKE_CODEX_LIMIT', 'FAKE_CODEX_SLEEP']) delete process.env[k]
  utimesSync(join(folder, 'exit'), ended / 1000, ended / 1000); await up()
  await until(async () => (await task('lim')).stepId === 'end', 'done')
  assert.deepEqual((await runs('lim')).map(r => r.status).sort(), ['failed', 'ok'])
})

test('a changed description reaches an agent at work on both sides of a restart', async () => {
  Object.assign(process.env, { FAKE_SLEEP: '4000', FAKE_CODEX_HOOKS: '2500' })
  const say = (id: string, description: string) => req('POST', '/api/ops', { client: 't', ops: [{ table: 'tasks', op: 'patch', id, changes: { description } }] })
  const given = async (id: string) => (await runs(id))[0].turns.flatMap((t: any) => t.input).filter((b: any) => b.kind === 'user').map((b: any) => b.body).slice(1)
  try {
    await add('nc'); await add('nx', 'fc'); await atWork('nc'); await say('nx', 'До перезапуска')
    await until(async () => (await given('nx')).length, 'Codex has read it')
    await down(); await up(); await say('nc', 'После перезапуска')
    for (const id of ['nc', 'nx']) await until(async () => (await task(id)).stepId === 'end', `${id} done`)
  } finally { delete process.env.FAKE_CODEX_HOOKS }
  for (const [id, text] of [['nc', /После перезапуска/], ['nx', /До перезапуска/]] as const) {
    const g = await given(id); assert.equal(g.length, 1, id); assert.match(g[0], text); assert.equal((await runs(id)).length, 1)
  }
})

test('a person\'s message reaches an agent at work on both sides of a restart, once', async () => {
  Object.assign(process.env, { FAKE_SLEEP: '4000', FAKE_CODEX_HOOKS: '2500' })
  const say = async (id: string, text: string) => req('POST', '/api/ops', { client: 't', ops: [{ table: 'tasks', op: 'patch', id, changes: { comments: [...(await task(id)).comments ?? [], { id: `${id}-${text}`, by: 'Вы', at: Date.now(), text }] } }] })
  const given = async (id: string) => (await runs(id))[0].turns.flatMap((t: any) => t.input).filter((b: any) => b.kind === 'user').map((b: any) => b.body).slice(1)
  try {
    await add('mc'); await add('mx', 'fc'); await atWork('mc'); await say('mc', 'раньше'); await say('mx', 'раньше')
    await until(() => live().some(d => existsSync(join(d, 'in.2'))), 'on its way to Claude'); await until(async () => (await given('mx')).length, 'Codex has read it')
    await down(); await up(); await say('mc', 'позже')
    for (const id of ['mc', 'mx']) await until(async () => (await task(id)).stepId === 'end', `${id} done`)
  } finally { delete process.env.FAKE_CODEX_HOOKS }
  for (const [id, texts] of [['mc', ['раньше', 'позже']], ['mx', ['раньше']]] as const) {
    const g = (await given(id)).join('\n'), rs = await runs(id)
    for (const x of texts) assert.equal(g.split(`: ${x}`).length, 2, `${id} ${x}`)
    assert.deepEqual([rs.length, rs[0].entries.length, rs[0].entries[0].took], [1, 1, texts.map(x => `${id}-${x}`)])
  }
})

test('it ended at the very moment the server looked: its report, not a second run', async () => {
  process.env.FAKE_SLEEP = '600'; await add('edge'); await atWork('edge')
  const [folder] = live(), exit = join(folder, 'exit'), pid = Number(readFileSync(join(folder, 'pid'), 'utf8')); await down()
  writeFileSync(join(folder, 'in.2'), ''); await until(() => existsSync(exit), 'the engine ended'); renameSync(exit, `${exit}.later`)
  const kill = process.kill
  process.kill = (p, s) => { if (p === pid && existsSync(`${exit}.later`)) renameSync(`${exit}.later`, exit); return kill.call(process, p, s) }   // it ends as it is asked about
  try { await up(); await until(async () => (await task('edge')).stepId === 'end', 'done') } finally { process.kill = kill }
  const rs = await runs('edge'); assert.deepEqual(rs.map(r => r.status), ['ok']); near((await task('edge')).costUsd, 0.0123)
})

test('a process that got the number of an engine long gone is not touched by «Стоп»', async () => {
  const other = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' }), folder = join(dir, 'stranger'); mkdirSync(folder); writeFileSync(join(folder, 'pid'), String(other.pid))
  let gone = false; other.once('exit', () => { gone = true })
  try {
    const r = outlive({ dir: folder, runDir: join(dir, 'its-run'), started: Date.now(), back: true }, { cmd: () => { throw new Error('nothing to start') }, cwd: dir, timeoutMs: 60_000, idleMs: 60_000, onLines: () => {} })
    r.stop(0); assert.equal((await r.done).code, null); await new Promise(r => setTimeout(r, 200))
    assert.equal(gone, false)
  } finally { other.kill('SIGKILL') }
})

test('an engine that is gone leaves no one waiting to feed it, even when a TERM was lost on the way', async () => {
  // a TERM that comes before a new subshell has run is lost on it. Here every one is: the wrapper starts with TERM ignored
  const bin = join(dir, 'bin'), l = { dir: join(dir, 'lost-term'), runDir: join(dir, 'lost-term-run'), started: Date.now() }
  mkdirSync(bin); writeFileSync(join(bin, 'systemd-run'), `#!/bin/sh\ntrap '' TERM\nwhile [ "$1" != /bin/sh ]; do shift; done\nexec "$@"\n`, { mode: 0o755 })
  process.env.SDLC_AGENTS_SLICE = 'none.slice'
  let r: ReturnType<typeof outlive>
  try { r = outlive(l, { cmd: () => ({ cmd: ['true'], env: { PATH: `${bin}:${process.env.PATH}`, SDLC_RUN_DIR: l.runDir }, input: 'a message\n' }), cwd: dir, timeoutMs: 60_000, idleMs: 60_000, onLines: () => {} }) } finally { delete process.env.SDLC_AGENTS_SLICE }
  assert.equal((await r.done).code, 0)
  const left = () => { try { process.kill(-r.pid!, 0); return true } catch { return false } }   // anyone of its group
  try { await until(() => !left(), 'all of them gone', 3000) } finally { if (left()) process.kill(-r.pid!, 'SIGKILL') }
})

test('an engine ends once its input is closed, whatever its feeder was doing at that moment', async () => {
  // the shell says each command before it does it (`sh -x`), and says it with `step`: that lays the closing file before the feeder's command number AT
  const bin = join(dir, 'bin-x'); mkdirSync(bin)
  writeFileSync(join(bin, 'systemd-run'), `#!/bin/sh\nwhile [ "$1" != /bin/sh ]; do shift; done\nshift\nexec /bin/sh -x "$@"\n`, { mode: 0o755 })
  writeFileSync(join(bin, 'step'), `#!/bin/sh\n[ "$1" = 2 ] || exit 0\necho >>"$SDLC_RUN_DIR/steps"\n[ "$(wc -l <"$SDLC_RUN_DIR/steps")" -ne "$AT" ] || : >"$SDLC_RUN_DIR/live/in.2"\n`, { mode: 0o755 })
  await Promise.all([1, 2, 3, 4, 5, 6].map(async at => {
    const runDir = join(dir, `closed-${at}`), l = { dir: join(runDir, 'live'), runDir, started: Date.now() }
    process.env.SDLC_AGENTS_SLICE = 'none.slice'
    let r: ReturnType<typeof outlive>
    try { r = outlive(l, { cmd: () => ({ cmd: ['cat'], env: { PATH: `${bin}:${process.env.PATH}`, SDLC_RUN_DIR: runDir, AT: String(at), PS4: '$(step $n)' }, input: 'a message\n' }), cwd: dir, timeoutMs: 60_000, idleMs: 60_000, onLines: () => {} }) } finally { delete process.env.SDLC_AGENTS_SLICE }
    try { await until(() => existsSync(join(l.dir, 'exit')), `the engine ended, its input closed before command ${at}`, 5000) } finally { r.stop(500) }
    assert.equal((await r.done).code, 0); assert.equal(readFileSync(join(l.dir, 'out'), 'utf8'), 'a message\n')
    assert.ok(existsSync(join(l.dir, 'in.2')), 'the moment was reached')
  }))
})

test('Codex, counted from its own session log as it works: a restart loses no count, adds none twice and leaves every turn its own', async () => {
  Object.assign(process.env, { CODEX_HOME: join(dir, 'codex'), SDLC_PASS_ENV: 'FAKE_,CODEX_HOME' })
  try {
    await add('LIVE_USAGE_2', 'fc'); const id = 'LIVE_USAGE_2', counts = async () => [(await task(id)).tokens, (await runs(id))[0].turns.filter((t: any) => t.inTok).map((t: any) => [t.inTok, t.cached, t.outTok])]
    await until(async () => (await task(id)).tokens === 1050, 'counted as it works')
    const one = (await task(id)).costUsd, cwd = JSON.parse(readFileSync(join(live()[0], 'run.json'), 'utf8')).engine.cwd; assert.ok(one > 0)
    await down(); writeFileSync(join(cwd, 'next'), ''); await until(() => existsSync(join(cwd, 'said')), 'the second reply, with no server')
    for (let i = 0; i < 2; i++) {
      await up(); await until(async () => (await task(id)).tokens === 3150, 'what came meanwhile is counted')
      assert.deepEqual(await counts(), [3150, [[1000, 400, 50], [2000, 600, 100]]]); await new Promise(r => setTimeout(r, 1200)); assert.deepEqual((await counts())[0], 3150)
      if (!i) await down()
    }
    writeFileSync(join(cwd, 'stop'), ''); await until(async () => (await task(id)).state === 'failed', 'ended')
    const [r, ...more] = await runs(id); assert.equal(more.length, 0); near(r.turns[0].usd, one); near(r.usd, spent(r)); near((await task(id)).costUsd, r.usd); assert.equal((await task(id)).tokens, 3150)
  } finally { delete process.env.CODEX_HOME; process.env.SDLC_PASS_ENV = 'FAKE_' }
})

test('the machine went off: the run is failed with what it cost and starts again, once', async () => {
  process.env.FAKE_SLEEP = '60000'; process.env.FAKE_COST = '1'; await add('off')
  for (const n of [1, 2]) {
    await atWork('off'); const pid = Number(readFileSync(join(live()[0], 'pid'), 'utf8')); await down(); process.kill(-pid, 'SIGKILL')
    await up(); await until(async () => (await runs('off')).filter(r => r.status === 'failed').length === n, `cut ${n}`)
  }
  const t = await until(async () => { const t = await task('off'); return t.state === 'failed' && t }, 'the second time a person decides'), rs = await runs('off')
  assert.match(t.error, /дважды/); assert.equal(rs.length, 2); near(t.costUsd, rs[0].usd + rs[1].usd); near(rs[0].usd, 0.005, 'its tokens')
})

test('killed between a move and its queue: the task goes on by itself, those a person left not started stay', async () => {
  await put('flows', { id: 'f2', projectId: 'p1', name: 'Два шага', color: '#000', updatedAt: 0, nodes: [{ id: 'h', data: { kind: 'human', title: 'Человек' } }, { id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ id: 'e1', source: 'h', target: 'work' }, { id: 'e2', source: 'work', target: 'end' }] })
  const base = (id: string) => ({ id, projectId: 'p1', flowId: 'f2', key: ++key, title: id, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key })
  await down()
  // a store with no runner: the writes are there, what they ask for is not done
  const store = new Store(data), write = (doc: any, origin = 't', moved = false) => store.put('tasks', doc, 'o1', origin, moved)
  const move = (id: string, origin: string, moved: boolean, from: object = {}) => { const t = base(id); write({ ...t, stepId: 'h', state: 'waiting', ...from }, 'import'); write({ ...t, ...from, stepId: 'work' }, origin, moved) }
  move('byAgent', 'runner', true); move('byPerson', 't', false)
  move('fromWork', 't', false, { state: 'running', agentRun: { step: 'h', status: 'running' } })   // moved while an agent worked: its run is of the old step
  write(base('made')); const again = base('again'); write({ ...again, state: 'failed' }, 'import'); write(again)
  write({ ...base('held'), hold: true }); write({ ...base('sample'), sample: true }); write(base('old'), 'import')
  write(base('stopped'), 'import'); store.patch('tasks', 'stopped', { state: 'stopped' }, 'runner')
  store.close(); await up()
  for (const id of ['byAgent', 'byPerson', 'fromWork', 'made', 'again']) { await until(async () => (await task(id)).stepId === 'end', `${id} done`); assert.equal((await runs(id)).length, 1, id) }
  await down(); await up()   // nothing is owed twice
  for (const id of ['held', 'sample', 'old', 'stopped']) { const t = await task(id); assert.deepEqual([t.stepId, t.agentRun, (await runs(id)).length], ['work', undefined, 0], id) }
  for (const id of ['byAgent', 'made']) assert.equal((await runs(id)).length, 1, id)
  await down(); const left = new Store(data); assert.deepEqual(left.arrivals(), []); left.close()
})

test('«Стоп» after a restart ends it; one pressed just before a restart is finished after it', async () => {
  process.env.FAKE_SLEEP = '60000'; await add('s'); await atWork('s'); await down(); await up()
  await req('POST', '/api/tasks/s/stop'); await until(async () => (await runs('s'))[0].status === 'stopped', 'stopped', 5000); assert.equal((await task('s')).state, 'stopped')
  await add('s2'); await atWork('s2'); const pid = Number(readFileSync(join(live()[0], 'pid'), 'utf8')); await down()
  const store = new Store(data); store.patch('tasks', 's2', { agentRun: undefined, state: 'stopped' }, 'test'); store.close()
  await up(); await until(async () => (await runs('s2'))[0].status === 'stopped', 'stopped', 5000)
  assert.throws(() => process.kill(pid, 0)); const [r] = await runs('s2'); near(r.usd, 0.006, 'what its transcript says'); near((await task('s2')).costUsd, 0.006)
  delete process.env.FAKE_COST
})

test('both clocks count the time the server was away', async () => {
  const limit = (timeoutMin?: number) => put('agents', { id: 'dev', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0, timeoutMin })
  await limit(30)   // a person's: there is none of its own
  process.env.FAKE_SLEEP = '60000'; await add('long'); await atWork('long'); await down()
  const file = join(live()[0], 'run.json'), k = JSON.parse(readFileSync(file, 'utf8')); writeFileSync(file, JSON.stringify({ ...k, started: k.started - 3_600_000 }))
  await up(); assert.match((await until(async () => (await task('long')).error, 'stopped by the clock')), /Превышено время работы/); await limit()
  process.env.SDLC_IDLE_MS = '1500'; await add('quiet'); await atWork('quiet'); delete process.env.SDLC_IDLE_MS; await down(); await new Promise(r => setTimeout(r, 1500))
  await up(); assert.match((await until(async () => (await task('quiet')).error, 'stopped for silence', 3000)), /ничего не выводил/)
})
