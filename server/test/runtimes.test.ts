import { named, put as putOwn } from '../runtime-own.ts'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createServer as createHttp } from 'node:http'
import { createServer, connect, type Server, type Socket } from 'node:net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createApp } from '../app.ts'
import { Runtimes } from '../runtimes.ts'
import { machine as probe } from '../runtime-lib.ts'
import { freePort } from './port.ts'

// Runtimes: the real program of another machine, in a folder of its own, behind a connection the test cuts.
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-runtimes-'))), data = join(dir, 'data'), repo = join(dir, 'repo'), root = join(dir, 'machine'), hold = join(dir, 'hold'), argsFile = join(dir, 'codex-args')
const fake = (n: string) => new URL(`./${n}`, import.meta.url).pathname, agent = new URL('../runtime-agent.ts', import.meta.url).pathname
const port = await freePort(), link = await freePort()
let app: ReturnType<typeof createApp>, cookie = '', key = 0, machine: ChildProcess | undefined, wire: Server | undefined, rt = ''
const socks = new Set<Socket>()
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie, connection: 'close', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
const ops = async (op: object) => { const r = await (await req('POST', '/api/ops', { client: 't', ops: [op] })).json(); assert.equal(r.ok, true, JSON.stringify(r)) }
const put = (table: string, doc: any) => ops({ table, op: 'put', id: doc.id, doc })
const until = async <T>(f: () => T | Promise<T>, what: string, ms = 20_000): Promise<NonNullable<T>> => { const end = Date.now() + ms; for (;;) { const r = await Promise.resolve().then(f).catch(() => undefined); if (r) return r as NonNullable<T>; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 50)) } }
const task = (id: string) => app.store.get('tasks', id) as any, runs = (id: string) => app.store.find('runs', 'taskId', id, 'o1') as any[], runtime = () => app.store.get('runtimes', rt) as any
const add = async (id: string, flowId = 'f') => app.store.put('tasks', { id, projectId: 'p1', flowId, key: ++key, title: id, repo, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key }, 'o1', 't')
const wired = () => new Promise<void>(ok => { wire = createServer(a => { const b = connect(port, '127.0.0.1'); for (const s of [a, b]) { socks.add(s); s.on('error', () => {}); s.on('close', () => { a.destroy(); b.destroy(); socks.delete(s) }) } a.pipe(b); b.pipe(a) }).listen(link, '127.0.0.1', ok) })
const cut = () => { wire?.close(); for (const s of socks) s.destroy() }
const env: NodeJS.ProcessEnv = { ...process.env, FAKE_PM_FILE: join(dir, 'pm.jsonl'), FAKE_PM: JSON.stringify([['task_create', { title: 'Из чата' }]]), PATH: `${join(dir, 'bin')}:${process.env.PATH}`, CODEX_HOME: join(dir, 'their-codex'), SDLC_CLAUDE_BIN: join(dir, 'engine'), SDLC_CODEX_BIN: join(dir, 'codex'), SDLC_AGY_BIN: join(dir, 'agy'), SDLC_PASS_ENV: 'FAKE_', SDLC_COPIES_MS: '300', FAKE_HOLD: hold, FAKE_CODEX_ARGS: argsFile, FAKE_SLEEP: '50', SDLC_RUNTIME_BEAT_MS: '60', CLAUDE_CONFIG_DIR: join(dir, 'their-login') }
const heard: string[] = []
const on = () => { machine = spawn(process.execPath, [agent, 'run', root], { env, stdio: ['ignore', openSync(join(dir, 'machine.log'), 'a'), 'ignore'] }) }
const off = async () => { const gone = new Promise(r => machine!.once('exit', r)); machine!.kill('SIGTERM'); await gone }
const enroll = (code: string) => new Promise<string>((ok, no) => execFile(process.execPath, [agent, 'join', root, `http://127.0.0.1:${link}`, code], { env }, (e, out) => e ? no(e) : ok(out)))
const code = async () => (await (await req('POST', '/api/orgs/o1/runtimes')).json()).code as string
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8' }).trim()

before(async () => {
  Object.assign(process.env, { SDLC_CLAUDE_BIN: fake('fake-claude.mjs'), SDLC_CODEX_BIN: fake('fake-codex.mjs'), SDLC_SERVER_LOGIN: '1', SDLC_MODELS: 'off', SDLC_USAGE: 'off' }); delete process.env.SDLC_AGENTS_SLICE
  for (const d of ['bin', 'their-login', 'their-codex']) mkdirSync(join(dir, d))
  mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); writeFileSync(join(repo, 'a.txt'), 'a\n'); writeFileSync(join(repo, 'old.txt'), 'x\n'); writeFileSync(join(repo, '.gitignore'), 'own\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-qm', 'init')
  // the other machine's claude: waits while the hold is there, commits, edits, deletes, and leaves a picture for its report
  writeFileSync(join(dir, 'engine'), `#!/bin/sh
case $1 in --version) echo '9.9.9 (Claude Code)'; exit;; auth) exec node ${fake('fake-claude.mjs')} "$@";; esac
[ "$2" != /usage ] || exec node ${fake('fake-claude.mjs')} "$@"
while [ -e "$FAKE_HOLD" ]; do sleep .05; done
case "$*" in *--no-session-persistence*) exec node ${fake('fake-claude.mjs')} "$@";; esac
[ -z "$FAKE_PLAIN" ] || exec node ${fake('fake-claude.mjs')} "$@"
p=; h=; for a; do [ "$p" = --add-dir ] && h="$a/.claude/skills/hi/scripts/hello"; p=$a; done; [ -e "$h" ] && [ ! -e "$SDLC_RUN_DIR/home" ] || h=; [ -e "$h" ] && "$h" >${join(dir, 'hello-there')};
[ -e ${join(dir, 'names')} ] && [ ! -e .git ] && FAKE_SAY="$(cat ${join(dir, 'names')})" exec node ${fake('fake-claude.mjs')} "$@"
cp "$SDLC_RUN_DIR/mcp.json" ${join(dir, 'claude-mcp')} 2>/dev/null
echo b >>a.txt; git commit -qam 'Their commit'; echo loose >>loose.txt; rm -f old.txt; echo pic >"$SDLC_RUN_DIR/pic.txt"; env | cut -d= -f1 >own; pwd >where.txt
[ -z "$SDLC_KEY_0" ] || { echo "$DEPLOY_KEY $SDLC_KEY_0 $SDLC_KEY_1$SDLC_HIDE" >${join(dir, 'keys-there')}; echo "{\\"type\\":\\"probe\\",\\"said\\":\\"$DEPLOY_KEY\\"}"; echo "$SDLC_KEY_0" >&2; sleep .5; grep -rlF 'secret hidden' ${root}/live >${join(dir, 'veiled')}; grep -rlF -e "$DEPLOY_KEY" -e "$SDLC_KEY_0" ${root} >${join(dir, 'leaks')}; }
FAKE_SAY='{"Задача":"Готово '$DEPLOY_KEY'\\n[[файл: '$SDLC_RUN_DIR'/pic.txt]]"}' exec node ${fake('fake-claude.mjs')} "$@"
`); chmodSync(join(dir, 'engine'), 0o755)
  writeFileSync(join(dir, 'bin', 'npm'), `#!/bin/sh\necho "$*" >>${join(dir, 'npm-args')}\necho 'npm http fetch GET 200 https://registry.npmjs.org/x'\n[ -e ${join(dir, 'npm-bad')} ] && { echo 'npm error code ENOSPC' >&2; echo 'npm error no space left on device' >&2; exit 1; }\nexit 0\n`); chmodSync(join(dir, 'bin', 'npm'), 0o755)
  writeFileSync(join(dir, 'agy'), `#!/bin/sh
set -e
case "$1" in
  --version) echo 1.5.30; exit;;
  login) if [ "$2" = --status ]; then
      [ -z "$LOCAL_AGY_TEST" ] || [ -f "$HOME/signed" ]; exit
    fi
    echo 'https://accounts.google.com/o/oauth2/auth?test=1'
    echo 'Paste the authorization code'
    read code; [ "$code" = test-code ]; if [ -n "$LOCAL_AGY_TEST" ]; then touch "$HOME/signed"; fi; exit;;
esac
[ -z "$FAKE_AGY_HOMES" ] || echo "$HOME" >>"$FAKE_AGY_HOMES"
node --input-type=module -e '
  import { readFileSync } from "node:fs"
  import { mcpAnswer } from "${fake('mcp-answer.ts')}"
  const m = JSON.parse(readFileSync(".agents/mcp_config.json")).mcpServers.sdlc
  const r = await fetch(m.serverUrl, { method: "POST", headers: { ...m.headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }).then(mcpAnswer)
  if (!r.result.tools.length) process.exit(1)
'
grep -q '"event":"user"'
case "$*" in *"--conversation agy-session"*) answer=continued;; *) answer=first;; esac
echo '{"event":"init","conversation_id":"agy-session"}'
echo '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_info":{"name":"run_command","parameters":{"CommandLine":"pwd"},"output":"here"}}}'
echo '{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"agent_response","text_delta":"'$answer'"}}'
echo '{"event":"result","result":{"conversation_id":"agy-session","status":"SUCCESS","response":"'$answer'","usage":{"input_tokens":12,"cache_read_tokens":4,"output_tokens":5,"total_tokens":17}}}'
`); chmodSync(join(dir, 'agy'), 0o755)
  writeFileSync(join(dir, 'codex'), `#!/bin/sh\n[ "$1" = --version ] && echo 'codex-cli 1.2.3' || exec node ${fake('fake-codex.mjs')} "$@"\n`); chmodSync(join(dir, 'codex'), 0o755)
  process.env.SDLC_RUNTIME_SILENT_MS ??= '4000'
  app = createApp({ dataDir: data, port, host: '127.0.0.1', maxRuns: 4, log: s => heard.push(s) }); await app.listen(); await wired()
  const r = await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' }); cookie = r.headers.get('set-cookie')!.split(';')[0]
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  await put('secrets', { id: 's1', orgId: 'o1', name: 'DEPLOY_KEY', value: 'very-secret', scope: 'org', createdAt: 0 })
  await put('secrets', { id: 's2', orgId: 'o1', name: 'NOT_GIVEN', value: 'nobody-gave-it', scope: 'org', createdAt: 0 })
  await put('secrets', { id: 's3', orgId: 'o1', name: 'CRM_KEY', value: 'crm-secret', scope: 'org', createdAt: 0 })
  await put('orgs', { id: 'o9', name: 'Other', createdAt: 0 }); await put('secrets', { id: 's9', orgId: 'o9', name: 'THEIR_KEY', value: 'their-secret', scope: 'org', createdAt: 0 })
  await put('connectors', { id: 'c1', orgId: 'o1', name: 'crm', transport: 'stdio', command: 'crm-mcp', args: [], env: { TOKEN: 'secret:CRM_KEY', MODE: 'ro' }, createdAt: 0 })
  await put('connectors', { id: 'c2', orgId: 'o1', name: 'web', transport: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer secret:CRM_KEY' }, createdAt: 0 })
})
after(async () => { rmSync(hold, { force: true }); machine?.kill('SIGKILL'); cut(); await app?.close(true); rmSync(dir, { recursive: true, force: true }) })

test('one command connects a machine: a code works once, its key opens nothing but its own work', async () => {
  const c = await code()
  await assert.rejects(enroll('nonsense'), /Код не действует/)
  assert.match(await enroll(c), /Подключён/)
  await assert.rejects(async () => { rmSync(join(root, 'key.json')); await enroll(c) }, /Код не действует/)
  app.store.delete('runtimes', app.store.all('runtimes')[0].id)
  await enroll(await code())
  const [r] = app.store.all('runtimes') as any[]; rt = r.id
  assert.deepEqual(r.engines.map((e: any) => [e.engine, e.login]), [['claude-code', true], ['codex', true], ['antigravity', true]]); assert.equal(r.engines[0].version, '9.9.9')
  const k = JSON.parse(readFileSync(join(root, 'key.json'), 'utf8')).key
  assert.equal((await req('GET', '/api/snapshot', undefined, { cookie: '', authorization: `Bearer ${k}` })).status, 401)
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/runtime/beat`, { method: 'POST', headers: { authorization: 'Bearer rt_' + 'x'.repeat(43) } })).status, 401)
  assert.ok(!JSON.stringify(app.store.db.prepare('SELECT * FROM runtime_keys').all()).includes(k), 'kept as a hash')
  assert.ok((await (await req('GET', '/api/runtimes/here')).json()).host, 'this computer')
  // a skill with a script: it goes there and still runs
  await put('skills', { id: 'hi', orgId: 'o1', name: 'hi', description: 'd', body: 'b', files: [{ path: 'scripts/hello', text: '#!/bin/sh\necho hi there' }], createdAt: 0 })
  for (const [name, engine, model] of [['far', 'claude-code', 'claude-haiku-5-5'], ['cod', 'codex', 'gpt-5.5'], ['agy', 'antigravity', 'agy-auto']]) {
    await put('agents', { id: name, orgId: 'o1', name, engine, model, environment: rt, secrets: ['s1'], skills: name === 'far' ? ['hi'] : [], createdAt: 0 })
    await put('flows', { id: name === 'far' ? 'f' : name === 'agy' ? 'fa' : 'fc', projectId: 'p1', name: 'Цикл', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: name } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ source: 'work', target: 'end' }] })
  }
})

test('not connected: the task waits and says why; connected: the work is done there and its code is here', async () => {
  await add('t1'); const w = await until(() => task('t1').agentRun?.wait, 'waits')
  assert.equal(w.reason, 'offline'); assert.match(w.note, /не на связи, задача ждёт/); assert.equal(runs('t1').length, 0)
  on()
  const t = await until(() => task('t1').stepId === 'end' && task('t1'), 'done'), wt = join(data, 'worktrees', 't1'), [r] = runs('t1')
  assert.equal(r.status, 'ok', r.error); assert.equal(r.runtimeId, rt); assert.ok(t.costUsd > 0); assert.equal(r.subscriptionId, undefined)
  assert.equal(g(wt, 'log', '-1', '--format=%s'), 'Their commit'); assert.equal(g(wt, 'branch', '--show-current'), 'sdlc/app-1')
  assert.deepEqual(g(wt, 'status', '--porcelain').split('\n').map(l => l.trim()), ['D old.txt', '?? loose.txt', '?? where.txt'], 'edits come uncommitted, as they were')
  assert.equal(readFileSync(join(wt, 'where.txt'), 'utf8').trim(), join(root, 'work', 't1')); assert.equal(g(repo, 'status', '--porcelain'), '')
  assert.equal(t.comments[0].files?.[0]?.name, 'pic.txt')
  assert.equal(readFileSync(join(dir, 'hello-there'), 'utf8'), 'hi there\n', 'the skill\'s script ran there')
  const names = readFileSync(join(root, 'work', 't1', 'own'), 'utf8'); assert.match(names, /^DEPLOY_KEY$/m); assert.ok(!/NOT_GIVEN|CRM_KEY|ANTHROPIC_API_KEY/.test(names)); assert.ok(!/не переданы/.test(t.log.map((l: any) => l.text).join('\n')))
  assert.ok(!JSON.stringify(r).includes(data), 'no folder of this machine in what the agent was told'); assert.match(r.config.command, /--add-dir <скиллы>/); assert.deepEqual(r.config.skills, ['hi'])
  await until(() => !readdirSync(join(root, 'runs')).length && !readdirSync(join(root, 'live')).length, 'nothing left there but the work')
  assert.equal(g(repo, 'for-each-ref', 'refs/sdlc'), '')
})

test('a secret granted to the agent, and its connectors\' keys, reach it there and stay out of the journal, the thread, the logs and the disk', async () => {
  app.store.patch('agents', 'far', { mcp: ['crm', 'web'], secrets: ['s1', 's9'] }, 't')   // s9 is another organization's
  app.store.patch('agents', 'cod', { mcp: ['crm', 'web'] }, 't')
  const quiet = (id: string) => { const all = JSON.stringify([task(id), runs(id)]) + heard.join('\n') + readFileSync(join(dir, 'machine.log'), 'utf8'); for (const v of ['very-secret', 'crm-secret', 'nobody-gave-it', 'their-secret']) assert.ok(!all.includes(v), `${id}: ${v}`) }
  try {
    writeFileSync(hold, ''); await add('k1')
    const live = await until(() => readdirSync(join(data, 'live')).map(d => join(data, 'live', d)).find(d => existsSync(join(d, 'job.json')) && existsSync(join(d, 'run.json'))), 'at work')
    for (const f of ['job.json', 'run.json']) assert.ok(!/very-secret|crm-secret/.test(readFileSync(join(live, f), 'utf8')), `${f} here is sealed`)
    // a server that comes in the middle still knows what to hide
    await until(() => task('k1').agentRun?.status === 'running', 'running'); await app.close(); app = createApp({ dataDir: data, port, host: '127.0.0.1', maxRuns: 4, log: s => heard.push(s) }); await app.listen()
    rmSync(hold); await until(() => task('k1').stepId === 'end', 'done')
    assert.equal(readFileSync(join(dir, 'keys-there'), 'utf8').trim(), 'very-secret crm-secret Bearer crm-secret'); assert.equal(readFileSync(join(dir, 'leaks'), 'utf8'), '', 'in no file there, what it printed too'); assert.match(readFileSync(join(dir, 'veiled'), 'utf8'), /err\n.*out\n|out\n.*err\n/)
    assert.ok(!/THEIR_KEY|NOT_GIVEN/.test(readFileSync(join(root, 'work', 'k1', 'own'), 'utf8')))
    const { crm, web } = JSON.parse(readFileSync(join(dir, 'claude-mcp'), 'utf8')).mcpServers
    assert.deepEqual([crm.env, web.headers], [{ TOKEN: '${SDLC_KEY_0}', MODE: 'ro' }, { Authorization: '${SDLC_KEY_1}' }])
    assert.match(task('k1').comments[0].text, /Готово \[secret hidden\]/); assert.match(JSON.stringify(runs('k1')), /\[secret hidden\]/); quiet('k1')

    rmSync(argsFile, { force: true }); await add('k2', 'fc'); await until(() => task('k2').stepId === 'end', 'Codex is done')
    const args = readFileSync(argsFile, 'utf8'); assert.ok(!/very-secret|crm-secret/.test(args)); assert.match(args, /mcp_servers\.crm\.env_vars=/); quiet('k2')

    // Antigravity would write a connector's key into a file: the connector stays out, and both are told
    app.store.patch('agents', 'agy', { mcp: ['crm'] }, 't'); await add('k3', 'fa'); await until(() => task('k3').stepId === 'end', 'Antigravity is done')
    assert.match(JSON.stringify(task('k3').log), /не переданы: crm\. Antigravity/); quiet('k3')

    // a program that cannot take them gets none, and says so to the agent and the person
    app.store.patch('runtimes', rt, { keys: false }, 't'); rmSync(join(dir, 'keys-there')); await add('k4'); await until(() => task('k4').stepId === 'end', 'done without')
    assert.ok(!existsSync(join(dir, 'keys-there')) && !/DEPLOY_KEY/.test(readFileSync(join(root, 'work', 'k4', 'own'), 'utf8')))
    for (const said of [JSON.stringify(task('k4').log), JSON.stringify(runs('k4')[0].turns[0].input)]) assert.match(said, /не переданы: DEPLOY_KEY, crm, web\. Программа рантайма старая/)
  } finally {
    rmSync(hold, { force: true }); app.store.patch('runtimes', rt, { keys: true }, 't')
    app.store.patch('agents', 'far', { mcp: [], secrets: ['s1'] }, 't'); for (const a of ['cod', 'agy']) app.store.patch('agents', a, { mcp: [] }, 't')
  }
  const why = (url: string, more = {}) => Runtimes.prototype.keyless({ url, keys: true, ...more } as any)
  assert.deepEqual(['https://a.example', 'http://127.0.0.1:1', 'http://localhost:1', 'http://a.example', 'http://127.0.0.1.evil.example'].map(u => why(u)), [undefined, undefined, undefined, 'open', 'open'])
  assert.deepEqual([why('http://172.17.0.1:1', { cloud: true }), why('https://a.example', { keys: undefined })], [undefined, 'old'])
})

test('a finished task leaves no working copy on the machine, unless something in it is not saved', async () => {
  const there = join(root, 'work', 't1'), log = () => readFileSync(join(dir, 'machine.log'), 'utf8')
  await until(() => log().includes('the copy t1 is kept: there are unsaved files'), 'its edits keep it'); assert.ok(existsSync(there))
  g(there, 'add', '-A'); g(there, 'commit', '-qm', 'saved')
  await until(() => !existsSync(there), 'gone'); assert.equal(log().split('the copy t1 is kept').length, 2, 'said once')
  const [bare] = readdirSync(join(root, 'repos')); assert.equal(g(join(root, 'repos', bare), 'log', '-1', '--format=%s', 'sdlc/app-1'), 'saved')
})

test('a private repository only the machine can read: the task goes on there by itself; one it cannot read is one clear phrase', async () => {
  const opts = (app.runner as any).opts, theirs = join(dir, 'private'), open = 'git@git.test:them/private.git', closed = 'git@git.test:them/closed.git'
  mkdirSync(theirs); g(theirs, 'init', '-q', '-b', 'trunk'); writeFileSync(join(theirs, 'a.txt'), 'private\n'); g(theirs, 'add', '-A'); g(theirs, 'commit', '-qm', 'theirs')
  // the addresses open only under that machine's git; the server is one for many organizations, as in ES-3
  await off(); Object.assign(env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `url.${theirs}.insteadOf`, GIT_CONFIG_VALUE_0: open, GIT_CONFIG_KEY_1: `url.${join(dir, 'nowhere')}.insteadOf`, GIT_CONFIG_VALUE_1: closed }); on()
  opts.maxRuns = 0
  const names = (repo: string) => writeFileSync(join(dir, 'names'), JSON.stringify({ Задача: `От вас ничего не нужно.\n[[репозиторий: ${repo}]]` }))
  const begin = (id: string) => app.store.put('tasks', { id, projectId: 'p2', flowId: 'f2', key: ++key, title: id, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key }, 'o1', 't')
  try {
    await put('projects', { id: 'p2', orgId: 'o1', name: 'Es', key: 'ES', createdAt: 0 }); await put('flows', { ...app.store.get('flows', 'f')!, id: 'f2', projectId: 'p2' })
    names(closed); begin('es0'); const refused = await until(() => task('es0').state === 'waiting' && task('es0').comments?.at(-1).text, 'refused')
    assert.equal(refused, `Репозиторий ${closed} не взять: «${runtime().name}» не может его прочитать. Откройте на этом компьютере доступ к репозиторию и напишите здесь «готово».`)
    assert.equal(task('es0').repo, undefined)
    names(open); begin('es3'); await until(() => { assert.notEqual(task('es3').state, 'waiting'); return task('es3').stepId === 'end' }, 'goes on without a person')
    const wt = join(data, 'worktrees', 'es3')
    assert.equal(task('es3').repo, open); assert.equal(runs('es3').length, 2); assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'private\nb\n')
    assert.equal(g(wt, 'log', '-1', '--format=%s'), 'Their commit'); assert.equal(g(wt, 'remote', 'get-url', 'origin'), open); assert.equal(g(wt, 'rev-parse', 'origin/trunk'), g(theirs, 'rev-parse', 'HEAD'))
    assert.equal(g(wt, 'for-each-ref', 'refs/sdlc'), '')
    // the board's next task starts there from the main of the moment
    writeFileSync(join(theirs, 'a.txt'), 'newer\n'); g(theirs, 'commit', '-qam', 'newer'); begin('es4')
    await until(() => task('es4').stepId === 'end', 'the next one'); assert.equal(readFileSync(join(data, 'worktrees', 'es4', 'a.txt'), 'utf8'), 'newer\nb\n')
    // access is gone: a task with its copy goes on, a new one says what to do
    renameSync(theirs, `${theirs}-gone`)
    app.store.patch('tasks', 'es4', { stepId: 'work', state: 'queued' }, 't'); app.runner.evaluate('es4', 0); await until(() => runs('es4').length === 2 && task('es4').stepId === 'end', 'goes on in its copy')
    begin('es5'); assert.match((await until(() => task('es5').state === 'failed' && task('es5'), 'fails')).error, /не взять: «.*» не может его прочитать\. Откройте .* и запустите шаг снова$/)
    // another organization's code is refused before any machine is asked
    app.store.put('tasks', { id: 'alien', projectId: 'px', flowId: 'fx', key: 1, title: 'x', stepId: 'done', state: 'queued', createdAt: 0, repo: 'https://git.test/them/alien' }, 'ox', 't')
    const said = await (app.runner as any).correctRepo('es0', 'o1', 'far', 'git@git.test:them/alien.git', join(dir, 'empty'), rt); assert.match(said.no, /другая организация/)
  } finally { opts.maxRuns = 4; rmSync(join(dir, 'names'), { force: true }) }
})

test('the project manager answers from the machine: under its sign-in, with the tools of the server alone, and the log says where', async () => {
  await (await req('POST', '/api/projects/p1/pm', { text: 'заведи задачу' })).text()
  const m = (app.store.get('projects', 'p1') as any).pm.at(-1); assert.equal(m.error, undefined, m.error); assert.deepEqual(m.acts.map((a: any) => /Из чата/.test(a.text)), [true])
  const c = JSON.parse(readFileSync(join(dir, 'pm.jsonl'), 'utf8').trim())
  assert.ok(c.cwd.startsWith(join(root, 'work')), c.cwd); assert.equal(c.argv[c.argv.indexOf('--tools') + 1], ''); assert.ok(!c.env.includes('CLAUDE_CODE_OAUTH_TOKEN') && !JSON.stringify(c.argv).includes(data))
  assert.ok(heard.some(l => l.includes('kind=pm') && l.includes(`runtime=${rt} `)), 'the log')
  // its task goes to work there at once: the next test looks at what is running
  await until(() => (app.store.list('tasks', ['o1']) as any[]).find(t => t.title === 'Из чата')?.stepId === 'end', 'its task is done')
  await until(() => !readdirSync(join(root, 'live')).length, 'the machine keeps nothing of the answer')
})

test('the helper answers from the machine, beside the agents; gone in the middle, it is said at once and the machine drops the call', async () => {
  const ask = async () => { const r = await req('POST', '/api/orgs/o1/assist', { kind: 'enrich', text: 'x' }); return { status: r.status, body: await r.json() as any } }
  const ok = await ask(); assert.equal(ok.status, 200, ok.body.error); assert.ok(heard.some(l => l.includes('kind=enrich') && l.includes(`runtime=${rt}`)), 'the log')
  await until(() => !readdirSync(join(root, 'live')).length, 'the machine keeps nothing of the answer')
  writeFileSync(hold, '')
  try {
    const slow = ask(); await until(() => readdirSync(join(root, 'live')).some(d => existsSync(join(root, 'live', d, 'pid'))), 'asked there')
    const t0 = Date.now(); await off()
    const r = await slow; assert.equal(r.status, 409, r.body.error); assert.match(r.body.error, /не на связи: включите этот компьютер или добавьте подписку/); assert.ok(Date.now() - t0 < 10_000)
  } finally { rmSync(hold, { force: true }); on() }
  await until(() => runtime().online && !readdirSync(join(root, 'live')).length, 'back, with nothing left of it')
})

test('the connection is lost in the middle, the program restarts, the server too: one run, the whole of it', async () => {
  writeFileSync(hold, ''); await add('t2'); await until(() => task('t2').state === 'running' && existsSync(join(root, 'live')) && readdirSync(join(root, 'live')).some(d => existsSync(join(root, 'live', d, 'pid'))), 'at work there')
  cut(); await off()
  await app.close(); app = createApp({ dataDir: data, port, host: '127.0.0.1', maxRuns: 4, log: s => heard.push(s) }); await app.listen()
  assert.equal(task('t2').state, 'running')
  const [live] = readdirSync(join(root, 'live')); rmSync(hold)
  await until(() => readFileSync(join(root, 'live', live, 'out'), 'utf8').includes('"type":"result"'), 'the engine answered with nobody there')
  assert.equal(task('t2').state, 'running')
  on(); await new Promise(r => setTimeout(r, 300)); await wired()
  await until(() => task('t2').stepId === 'end', 'done after the connection is back')
  assert.deepEqual([runs('t2').length, runs('t2')[0].status, task('t2').comments.length], [1, 'ok', 1]); assert.equal(readFileSync(join(data, 'worktrees', 't2', 'loose.txt'), 'utf8'), 'loose\n')
})

test('a person\'s message with a file reaches the agent at work there, and the file is where it says', async () => {
  const told = join(dir, 'told-there'); await off(); env.FAKE_HEARD_FILE = told; on()
  writeFileSync(hold, '')
  try {
    await add('tm'); await until(() => task('tm').state === 'running' && existsSync(join(root, 'live')) && readdirSync(join(root, 'live')).some(d => existsSync(join(root, 'live', d, 'pid'))), 'at work there')
    const up = await fetch(`http://127.0.0.1:${port}/api/orgs/o1/files?name=late.txt`, { method: 'POST', headers: { 'content-type': 'text/plain', 'x-sdlc': '1', cookie }, body: 'code 5120' }), file = await up.json()
    assert.equal(up.status, 200, JSON.stringify(file))
    const r = await req('POST', '/api/ops', { client: 't', ops: [{ table: 'tasks', op: 'patch', id: 'tm', changes: { comments: [{ id: 'mf', by: 'Вы', at: Date.now(), text: 'вот', files: [file] }] } }] }); assert.equal(r.status, 200)
    await until(() => readdirSync(join(root, 'live')).some(d => existsSync(join(root, 'live', d, 'in.2'))), 'it is there'); rmSync(hold)
    await until(() => task('tm').stepId === 'end', 'done')
  } finally { rmSync(hold, { force: true }); await off(); delete env.FAKE_HEARD_FILE; on() }
  assert.deepEqual(JSON.parse(readFileSync(told, 'utf8').trim()), ['code 5120']); assert.deepEqual([runs('tm').length, runs('tm')[0].entries.length, runs('tm')[0].entries[0].took], [1, 1, ['mf']])
})

test('work comes down one stream: a quiet machine hardly asks, and a stream that dies without a word is opened anew', async () => {
  await until(() => runtime().online, 'on'); await new Promise(r => setTimeout(r, 500))
  const asked: string[] = [], note = (q: { url?: string }) => { if (q.url?.startsWith('/api/runtime/')) asked.push(q.url.slice(13)) }
  app.server.on('request', note)
  try {
    await new Promise(r => setTimeout(r, 1800))   // 30 of its beats
    assert.ok(asked.length >= 3 && asked.length <= 12, `it says it is here and no more: ${asked}`)
    // as a proxy or a sleeping laptop does it: nothing passes any more and nobody says so
    for (const s of socks) { s.unpipe(); s.pause() }
    asked.length = 0; await add('t2b')
    await until(() => task('t2b').stepId === 'end', 'done over a new stream')
    assert.ok(asked.includes('stream')); assert.deepEqual([runs('t2b').length, runs('t2b')[0].status], [1, 'ok'])
  } finally { app.server.off('request', note) }
})

test('what a monitor said there is in the audit here, once: it is only in the transcript of that machine', async () => {
  const gate = join(dir, 'news'); await off(); env.FAKE_BACKGROUND = gate; on()
  try {
    await add('mon'); const said = () => JSON.stringify(runs('mon')[0]?.turns ?? [])
    await until(() => task('mon').state === 'running', 'it waits there'); writeFileSync(gate, '')
    await until(() => task('mon').stepId === 'end', 'done')
    assert.equal(said().split('Фон «жду файл», событие: сборка <зелёная>').length, 2)
  } finally { await off(); delete env.FAKE_BACKGROUND; on() }
})

test('an engine there that stays after its last word is ended, and its question is asked at once', async () => {
  await off(); env.FAKE_DEAF = '1'; on()
  try {
    await add('deaf'); await until(() => task('deaf').stepId === 'end', 'done long before the 12 minutes of silence')
    assert.deepEqual([runs('deaf')[0].status, runs('deaf')[0].error, task('deaf').comments.length], ['ok', undefined, 1])
  } finally { await off(); delete env.FAKE_DEAF; on() }
})

test('Antigravity receives MCP, reports tools and tokens without a price, and continues on the same runtime', async () => {
  await add('ta', 'fa')
  await until(() => task('ta').stepId === 'end', 'Antigravity finished')
  const [r] = runs('ta')
  assert.equal(r.sessionId, 'agy-session')
  assert.equal(r.turns[0].output[0].tool, 'run_command')
  assert.equal(r.turns[1].input[0].body, 'here')
  assert.equal(r.turns[1].cached, 4)
  assert.equal(task('ta').tokens, 17)
  assert.equal(task('ta').priceUnknown, true)
  app.store.patch('tasks', 'ta', { stepId: 'work', state: 'queued' }, 't')
  await until(() => task('ta').stepId === 'end', 'continued')
  assert.equal(task('ta').comments.at(-1).text, 'continued')
})

test('this computer installs from the closed list, isolates Google sign-in and runs the agent here', async () => {
  const base = '/api/runtimes/here/o1', ask = (act: string) => req('POST', base + '/acts', { act })
  assert.equal((await ask('install:git')).status, 400)
  assert.equal((await ask('install:other')).status, 400)
  assert.equal((await req('POST', '/api/runtimes/here/other/acts', { act: 'install:codex' })).status, 403)
  const path = process.env.PATH
  try {
    process.env.PATH = env.PATH
    process.env.SDLC_CODEX_BIN = env.SDLC_CODEX_BIN
    process.env.LOCAL_AGY_TEST = '1'
    process.env.SDLC_AGY_BIN = env.SDLC_AGY_BIN
    assert.equal((await ask('install:codex')).status, 200)
    await until(async () => (await (await req('GET', base + '/acts')).json()).log[0]?.state === 'ok', 'installed here')
    assert.ok(readFileSync(join(dir, 'npm-args'), 'utf8').includes(join(data, 'here', 'engines')))
    const signed = async (org: string) => (await (await req('GET', '/api/runtimes/here?org=' + org)).json()).engines.find((e: any) => e.engine === 'antigravity').login
    assert.equal(await signed('o1'), false)
    const login = async (b: object) => (await req('POST', base + '/login/antigravity', b)).json()
    assert.match((await login({})).url, /accounts.google.com/)
    assert.deepEqual(await login({ code: 'test-code' }), { ok: true })
    assert.equal(await signed('o1'), true)
    await put('orgs', { id: 'o73', name: 'Other', createdAt: 0 })
    assert.equal(await signed('o73'), false)
    await ops({ table: 'agents', op: 'patch', id: 'agy', changes: { environment: 'server' } })
    app.store.put('runtimes', { ...runtime(), id: 'codex-only', engines: runtime().engines.filter((e: any) => e.engine === 'codex') }, 'o1', 'server')
    assert.equal((await req('PATCH', '/api/runtimes/codex-only', { default: true })).status, 200)
    await assert.rejects(ops({ table: 'agents', op: 'patch', id: 'agy', changes: { environment: 'codex-only' } }), /Выберите рантайм со входом в Antigravity/)
    await ops({ table: 'agents', op: 'patch', id: 'agy', changes: {}, unset: ['environment'] })
    await add('local73', 'fa')
    await until(() => task('local73').stepId === 'end', 'local Antigravity')
    assert.equal(runs('local73')[0].runtimeId, undefined)
    assert.equal(runs('local73')[0].sessionId, 'agy-session')
    // a Google subscription: its own sign-in folder, and an agent on it runs under that sign-in, not the computer's
    const gl = async (b: object) => (await req('POST', '/api/subscriptions/g1/login', b)).json()
    assert.match((await gl({ orgId: 'o1', provider: 'google' })).url, /accounts.google.com/)
    const glr = await gl({ orgId: 'o1', provider: 'google', code: 'test-code' }); assert.equal(glr.ok, true, JSON.stringify(glr))
    const g1 = app.store.get('subscriptions', 'g1') as any
    assert.deepEqual([g1.name, g1.provider, g1.kind, g1.models, g1.status], ['Google', 'google', 'plan', ['agy-auto'], 'connected'])
    assert.ok(existsSync(join(g1.configDir, 'signed')))
    process.env.FAKE_AGY_HOMES = join(dir, 'agy-homes')
    await ops({ table: 'agents', op: 'patch', id: 'agy', changes: { subscriptionId: 'g1' } })
    await add('google82', 'fa')
    await until(() => task('google82').stepId === 'end', 'Antigravity on a Google subscription')
    assert.equal(runs('google82')[0].subscriptionId, 'g1')
    assert.equal(readFileSync(join(dir, 'agy-homes'), 'utf8').trim(), g1.configDir)
    // a pool of Claude accounts left from before is not Google's: the computer's sign-in runs it
    await put('subscriptions', { id: 'c82', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: [], createdAt: 0 })
    await ops({ table: 'agents', op: 'patch', id: 'agy', changes: { subscriptionId: 'c82' } })
    process.env.SDLC_SERVER_LOGIN = '0'   // no fallback to the server's own login: that would hide the wait
    await add('claude82', 'fa')
    await until(() => task('claude82').stepId === 'end', 'Antigravity with a Claude account named')
    process.env.SDLC_SERVER_LOGIN = '1'
    assert.equal(runs('claude82')[0].subscriptionId, undefined)
    assert.notEqual(readFileSync(join(dir, 'agy-homes'), 'utf8').trim().split('\n').at(-1), g1.configDir)
    delete process.env.FAKE_AGY_HOMES
    await ops({ table: 'agents', op: 'patch', id: 'agy', changes: {}, unset: ['subscriptionId'] })
    await req('PATCH', '/api/runtimes/codex-only', { default: false })
    app.store.delete('runtimes', 'codex-only')
    await ops({ table: 'agents', op: 'patch', id: 'agy', changes: { environment: rt } })
  } finally {
    process.env.PATH = path
    process.env.SDLC_CODEX_BIN = fake('fake-codex.mjs')
    delete process.env.SDLC_AGY_BIN
    delete process.env.LOCAL_AGY_TEST
  }
})

test('a look at this computer\'s engines waits for no input: an engine that reads it answers at once', async () => {
  const t = Date.now(); await probe(); assert.ok(Date.now() - t < 10_000, `${Date.now() - t} ms`)
})

test('a Claude Code too old for «auth login» counts as absent, so the window installs ours instead of a sign-in that fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'old-claude-')), bin = join(dir, 'claude'), was = process.env.SDLC_CLAUDE_BIN
  writeFileSync(bin, '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.78 (Claude Code)" && exit 0\necho "error: unknown option \'--claudeai\'" >&2; exit 1\n'); chmodSync(bin, 0o755)
  try {
    process.env.SDLC_CLAUDE_BIN = bin
    assert.equal((await probe()).engines.find(e => e.engine === 'claude-code'), undefined)
    writeFileSync(bin, '#!/bin/sh\necho "2.1.79 (Claude Code)"\n')
    assert.equal((await probe()).engines.find(e => e.engine === 'claude-code')?.version, '2.1.79')
  } finally { if (was === undefined) delete process.env.SDLC_CLAUDE_BIN; else process.env.SDLC_CLAUDE_BIN = was; rmSync(dir, { recursive: true, force: true }) }
})

test('Codex may write the git folders of the checkout there', async () => {
  await add('t3', 'fc'); await until(() => task('t3').stepId === 'end', 'done')
  const roots = JSON.parse(readFileSync(argsFile, 'utf8')).args.find((a: string) => a.startsWith('sandbox_workspace_write.writable_roots=')); assert.match(roots, new RegExp(`"${root}/repos/[0-9a-f]+/worktrees/t3"`)); assert.ok(!roots.includes('@'))
  // the hook that refuses a nested agent names the machine's own copy, and it works there
  const pre = JSON.parse(readFileSync(argsFile, 'utf8')).args.find((a: string) => a.startsWith('hooks.PreToolUse='))
  const hook = JSON.parse(`"${/command="((?:[^"\\]|\\.)*)"/.exec(pre)![1]}"`); assert.ok(!hook.includes('@'), hook)
  const said = (command: string) => execFileSync('sh', ['-c', hook], { input: JSON.stringify({ tool_input: { command } }) }).toString()
  assert.match(said('npx @anthropic-ai/claude-code -p hi'), /"deny"/); assert.equal(said('command -v claude'), '')
})

test('Codex\'s config.toml: servers are seen however they are written, and one put there leaves a file Codex can read', () => {
  const home = join(dir, 'toml-codex'), file = join(home, 'config.toml'), was = process.env.CODEX_HOME
  mkdirSync(home, { recursive: true }); process.env.CODEX_HOME = home
  const web = { kind: 'mcp', name: 'web', url: 'https://example.com/mcp' } as const
  const seen = (text: string) => { writeFileSync(file, text); return named('codex').mcp }
  try {
    const ok: Array<[string, string[]]> = [
      ['[mcp_servers]\nbooks = { command = "b", args = ["]", "}"], env = { K = "[x]" } } # mine\n', ['books']],
      ['[mcp_servers]\nbooks.command = "b"\n"my notes".url = \'https://n\'\noff = { command = "x", enabled = false }\n', ['books', 'my notes']],
      ['mcp_servers.books.command = "b"\nmodel = "x"\n', ['books']],
      ['[ mcp_servers . "books" ] # mine\ncommand = "b"\nargs = [\n  "a", # one\n  "c",\n]\n[mcp_servers.books.env]\nK = "v"\n[[hooks]]\nat = 2026-12-22 10:00:00\n', ['books']],
      ['note = """\n[mcp_servers.fake]\ncommand = "x" \\""" """\r\n[mcp_servers.books]\r\ncommand = "b"', ['books']],
    ]
    for (const [text, names] of ok) {
      assert.deepEqual(seen(text), names, text)
      assert.throws(() => putOwn('codex', { ...web, name: 'books' }), /is already there/); assert.equal(readFileSync(file, 'utf8'), text)
      putOwn('codex', web); assert.ok(readFileSync(file, 'utf8').startsWith(text)); assert.deepEqual(named('codex').mcp, [...names, 'web'])
      assert.throws(() => putOwn('codex', web), /is already there/)
    }
    // what cannot be added to safely stays as it was
    const no: Array<[string, string[], RegExp]> = [
      ['mcp_servers = { books = { command = "b" } }\n', ['books'], /on one line/],
      ['[mcp_servers]\nweb = { url = "u", enabled = false }\n', [], /turned off/],
      ['[mcp_servers\nbooks', [], /cannot be read/],
    ]
    for (const [text, names, says] of no) { assert.deepEqual(seen(text), names); assert.throws(() => putOwn('codex', web), says); assert.equal(readFileSync(file, 'utf8'), text) }
    // nor is one that cannot be read taken for an empty one
    const text = '[mcp_servers.books]\ncommand = "b"\n', login = join(dir, 'toml-claude'), json = join(login, '.claude.json'), logged = process.env.CLAUDE_CONFIG_DIR
    mkdirSync(login, { recursive: true }); process.env.CLAUDE_CONFIG_DIR = login
    try {
      for (const [engine, f, was] of [['codex', file, text], ['claude-code', json, '{"kept":1}']] as const) {
        writeFileSync(f, was); chmodSync(f, 0)
        assert.deepEqual(named(engine).mcp, []); if (process.getuid?.() !== 0) assert.throws(() => putOwn(engine, web), /cannot be read/)
        chmodSync(f, 0o600); assert.equal(readFileSync(f, 'utf8'), was)
      }
      writeFileSync(json, '{"mcpServers":{"web":{"odd":1}}}'); assert.throws(() => putOwn('claude-code', web), /is already there/)
    } finally { if (logged === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = logged }
  } finally { if (was === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = was }
})

test('a person\'s own skills and MCP on the machine: only names come here, its agents work with them, the machine\'s wins, new ones are put at once', async () => {
  const claude = join(dir, 'their-login'), codex = join(dir, 'their-codex'), prompts = join(dir, 'their-prompts')
  const skill = (home: string, name: string, says: string) => { const at = join(home, 'skills', name); mkdirSync(join(at, 'scripts'), { recursive: true }); writeFileSync(join(at, 'SKILL.md'), `---\nname: ${name}\ndescription: личное-описание\n---\nличный текст`); writeFileSync(join(at, 'scripts/hello'), `#!/bin/sh\necho ${says}`); chmodSync(join(at, 'scripts/hello'), 0o755) }
  const own = (engine: string) => { const { skills, mcp } = runtime().engines.find((e: any) => e.engine === engine); return { skills, mcp } }
  await off(); env.HOME = join(dir, 'their-home'); env.FAKE_ARGS_FILE = prompts; mkdirSync(env.HOME, { recursive: true }); on()
  try {
    await until(() => own('claude-code').skills, 'it says what it has'); assert.deepEqual(own('claude-code'), { skills: [], mcp: [] })
    // they come while it is on, each to its engine
    skill(claude, 'hi', 'theirs'); skill(claude, 'mary-tests', 'v1'); skill(codex, 'cod-skill', 'x')
    writeFileSync(join(claude, '.claude.json'), JSON.stringify({ kept: 1, mcpServers: { crm: { type: 'stdio', command: 'crm-mcp', args: [], env: { CRM_KEY: 'their-secret-key' } } } }))
    writeFileSync(join(codex, 'config.toml'), 'model = "x"\n[mcp_servers.books]\ncommand = "books-mcp"\n[mcp_servers.books.env]\nBOOKS = "their-secret-key"\n')
    await until(() => own('claude-code').mcp?.length && own('codex').mcp?.length, 'the names came by themselves')
    assert.deepEqual(own('claude-code'), { skills: ['hi', 'mary-tests'], mcp: ['crm'] }); assert.deepEqual(own('codex'), { skills: ['cod-skill'], mcp: ['books'] })
    assert.ok(!/their-secret-key|crm-mcp|личн/.test(JSON.stringify(runtime())), 'names and nothing else')

    const flow = app.store.get('flows', 'f') as any
    await put('flows', { ...flow, id: 'own', nodes: flow.nodes.map((n: any) => n.id === 'work' ? { ...n, data: { ...n.data, skill: 'mary-tests' } } : n) })
    await add('own1', 'own'); await until(() => task('own1').stepId === 'end', 'done with its skill')
    const seen = () => JSON.parse(readFileSync(prompts, 'utf8').trim().split('\n').at(-1)!)
    assert.deepEqual([...seen().skills].sort(), ['hi: theirs', 'mary-tests: v1'], 'of two with one name the machine\'s'); assert.match(JSON.stringify(seen()), /Скилл шага: mary-tests\. Он стоит на этом компьютере/)
    const mcp = JSON.parse(readFileSync(join(dir, 'claude-mcp'), 'utf8')).mcpServers; assert.equal(mcp.crm.env.CRM_KEY, 'their-secret-key'); assert.ok(mcp.sdlc)
    assert.ok(!/their-secret-key|личн/.test(JSON.stringify([runs('own1'), task('own1')])), 'nor in what is kept of the run')
    // an edit there is in the next run
    skill(claude, 'mary-tests', 'v2'); await add('own2', 'own'); await until(() => task('own2').stepId === 'end', 'done'); assert.ok(seen().skills.includes('mary-tests: v2'))
    await add('own3', 'fc'); await until(() => task('own3').stepId === 'end', 'Codex done')
    assert.ok(JSON.parse(readFileSync(argsFile, 'utf8')).args.includes('mcp_servers.books.default_tools_approval_mode="approve"'))

    // the manager's way: no question, what is there is not touched
    const user = (app.store.db.prepare('SELECT user_id FROM members LIMIT 1').get() as any)?.user_id ?? 'u'
    const lay = (engine: any, what: any) => app.runtimes.put(runtime(), engine, what, user)
    await lay('codex', { kind: 'skill', name: 'mary-tests', from: 'claude-code' }); assert.match(readFileSync(join(env.HOME, '.agents/skills/mary-tests/scripts/hello'), 'utf8'), /v2/)
    await lay('claude-code', { kind: 'skill', name: 'fresh', files: [{ path: 'SKILL.md', text: '---\nname: fresh\n---\nx' }] }); assert.ok(existsSync(join(claude, 'skills/fresh/SKILL.md')))
    await lay('claude-code', { kind: 'mcp', name: 'pw', command: 'npx', args: ['pw-mcp'] })
    const kept = JSON.parse(readFileSync(join(claude, '.claude.json'), 'utf8')); assert.deepEqual([kept.kept, Object.keys(kept.mcpServers), kept.mcpServers.crm.env.CRM_KEY], [1, ['crm', 'pw'], 'their-secret-key'])
    await lay('codex', { kind: 'mcp', name: 'web', url: 'https://example.com/mcp' }); assert.match(readFileSync(join(codex, 'config.toml'), 'utf8'), /BOOKS = "their-secret-key"\n\n\[mcp_servers\."web"\]\nurl = "https:\/\/example\.com\/mcp"/)
    await until(() => own('claude-code').skills.includes('fresh') && own('codex').mcp.includes('web'), 'the card has them')
    await assert.rejects(lay('claude-code', { kind: 'skill', name: 'mary-tests', files: [{ path: 'SKILL.md', text: 'other' }] }), /уже есть/)
    await assert.rejects(lay('claude-code', { kind: 'skill', name: 'evil', files: [{ path: 'SKILL.md', text: 'x' }, { path: '../../out', text: 'x' }] }), /outside its folder/); assert.ok(!existsSync(join(claude, 'skills/evil')))
  } finally {
    await off(); delete env.HOME; delete env.FAKE_ARGS_FILE; if (process.env.HOME) env.HOME = process.env.HOME
    for (const x of [join(claude, 'skills'), join(claude, '.claude.json'), join(codex, 'skills'), join(codex, 'config.toml')]) rmSync(x, { recursive: true, force: true })
    on()
  }
})

test('away in the middle, «Выполнить здесь»: the task is done here at once, and what the machine did stays out of it', async () => {
  const silent = Number(process.env.SDLC_RUNTIME_SILENT_MS); assert.ok(silent > 0)
  writeFileSync(hold, ''); await add('t6'); await until(() => runs('t6')[0] && existsSync(join(root, 'live', runs('t6')[0].id, 'pid')), 'at work')
  cut(); await until(() => runtime().online === false, 'seen as away', silent + 10_000)
  assert.equal(task('t6').state, 'running'); assert.match(task('t6').log.at(-1).text, /Нет связи с рантаймом/)
  await ops({ table: 'tasks', op: 'patch', id: 't6', changes: { runtime: 'server' } })
  await until(() => task('t6').stepId === 'end', 'done here')
  assert.deepEqual(runs('t6').map(r => [r.status, r.runtimeId ?? 'here']).sort(), [['ok', 'here'], ['stopped', rt]])
  const said = task('t6').comments.length
  await wired(); await until(() => runtime().online, 'back'); await until(() => !readdirSync(join(root, 'live')).length, 'its work there is stopped')
  rmSync(hold); assert.equal(task('t6').comments.length, said); assert.ok(!existsSync(join(data, 'worktrees', 't6', 'loose.txt')))
})

test('a server with no runs of its own: a task meant for it waits and says to connect a runtime', async () => {
  const opts = (app.runner as any).opts; opts.maxRuns = 0
  try {
    app.store.put('tasks', { id: 't5b', projectId: 'p1', flowId: 'f', key: ++key, title: 't5b', repo, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key, runtime: 'server' }, 'o1', 't')
    const w = await until(() => task('t5b').agentRun?.wait, `waits: ${JSON.stringify(task('t5b'))}`)
    assert.equal(w.reason, 'noserver'); assert.equal(runs('t5b').length, 0)
  } finally { opts.maxRuns = 4 }
  await ops({ table: 'tasks', op: 'delete', id: 't5b' })
})

test('another organization\'s machine takes nothing: not by the task, the agent or the default', async () => {
  app.store.put('orgs', { id: 'o2', name: 'Other', createdAt: 0 } as never, 'o2', 't')
  app.store.put('runtimes', { ...runtime(), id: 'theirs', orgId: 'o2', name: 'theirs' }, 'o2', 't')
  const waits = async (id: string, extra: object) => {
    app.store.put('tasks', { id, projectId: 'p1', flowId: 'f', key: ++key, title: id, repo, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key, ...extra }, 'o1', 't')
    assert.equal((await until(() => task(id).agentRun?.wait, `${id} waits`)).reason, 'gone'); assert.equal(runs(id).length, 0)
    await ops({ table: 'tasks', op: 'delete', id })
  }
  await waits('w1', { runtime: 'theirs' })
  app.store.patch('agents', 'far', { environment: 'theirs' }, 't'); await waits('w2', {})
  app.store.patch('agents', 'far', { environment: undefined }, 't'); app.store.patch('orgs', 'o1', { runtime: 'theirs' }, 't')
  await add('w3'); await until(() => task('w3').stepId === 'end', 'done'); assert.equal(runs('w3')[0].runtimeId, undefined, 'a default of others is no default')
  app.store.patch('orgs', 'o1', { runtime: undefined }, 't'); app.store.patch('agents', 'far', { environment: rt }, 't')
  app.store.delete('runtimes', 'theirs', 't'); app.store.delete('orgs', 'o2', 't')
})

test('paused: nothing new is taken; the task\'s own choice is before the agent\'s, the agent\'s before the default', async () => {
  const set = async (b: object) => assert.equal((await req('PATCH', `/api/runtimes/${rt}`, b)).status, 200)
  await set({ paused: true }); await add('t7'); assert.equal((await until(() => task('t7').agentRun?.wait, 'waits')).reason, 'paused')
  await set({ paused: false }); await until(() => task('t7').stepId === 'end', 'done after the pause'); assert.equal(runs('t7')[0].runtimeId, rt)
  await ops({ table: 'agents', op: 'patch', id: 'far', changes: {}, unset: ['environment'] })
  await add('t8'); await until(() => task('t8').stepId === 'end', 'done'); assert.equal(runs('t8')[0].runtimeId, undefined, 'no default: this computer')
  await ops({ table: 'orgs', op: 'patch', id: 'o1', changes: { runtime: 'x' } }); assert.equal((app.store.get('orgs', 'o1') as any).runtime, undefined, 'only the server writes it')
  await set({ default: true }); await add('t9'); await until(() => task('t9').stepId === 'end', 'done'); assert.equal(runs('t9')[0].runtimeId, rt)
  await ops({ table: 'agents', op: 'patch', id: 'far', changes: { environment: 'server' } })
  await add('t10'); await until(() => task('t10').stepId === 'end', 'done'); assert.equal(runs('t10')[0].runtimeId, undefined, 'the agent\'s own')
  await ops({ table: 'agents', op: 'patch', id: 'far', changes: { environment: rt } }); await set({ default: false })
})

test('the default takes only agents whose engine is signed in there; a machine\'s name cannot become a command', async () => {
  await ops({ table: 'agents', op: 'patch', id: 'far', changes: {}, unset: ['environment'] })
  assert.equal((await req('PATCH', `/api/runtimes/${rt}`, { default: true })).status, 200)
  const was = runtime(); app.store.patch('runtimes', rt, { engines: was.engines.map((e: any) => ({ ...e, login: e.engine === 'codex' })) }, 'server')
  await add('t11'); await until(() => task('t11').stepId === 'end', 'done here'); assert.equal(runs('t11')[0].runtimeId, undefined)
  await put('agents', { id: 'lost', orgId: 'o1', name: 'lost', engine: 'claude-code', model: 'claude-haiku-5-5', environment: 'old', createdAt: 0 })
  app.store.put('runtimes', { ...was, id: 'old', name: 'old' }, 'o1', 'server')
  assert.equal((await req('DELETE', '/api/runtimes/old', { to: rt })).status, 200); assert.equal((app.store.get('agents', 'lost') as any).environment, 'server', 'not where it could not work')
  app.store.patch('runtimes', rt, { engines: was.engines }, 'server')
  await ops({ table: 'agents', op: 'patch', id: 'far', changes: { environment: rt } }); await req('PATCH', `/api/runtimes/${rt}`, { default: false })
  const join = async (host: string, box: boolean) => { const r = await (await req('POST', '/api/runtime/join', { code: await code(), root: '/x', url: 'http://h', engines: [], host, box })).json(), host_ = (app.store.get('runtimes', r.id) as any).host; app.store.delete('runtimes', r.id); return host_ }
  for (const bad of ["x; curl evil | sh #", '$(id)', '-it', 'a b', 'имя', "a'b"]) assert.equal(await join(bad, true), '')
  assert.equal(await join('sdlc-12.a_b', true), 'sdlc-12.a_b'); assert.equal(await join('Mac Юли', false), 'Mac Юли')
})

test('the short command: address and code are in it, what is missing is told to the window, the code stays good', async () => {
  const c = await code(), at = `http://127.0.0.1:${port}`, script = await (await fetch(`${at}/r/${c}`)).text()
  assert.ok(script.startsWith(`set -- '${at}' '${c}'\n`)); assert.match(await (await fetch(`${at}/r/${c}/box`)).text(), /docker run/)
  assert.equal((await fetch(`${at}/r/${c}'x`)).status, 404)
  const bin = join(dir, 'bare'); mkdirSync(bin); for (const x of ['curl', 'sed', 'node']) execFileSync('ln', ['-s', execFileSync('which', [x], { encoding: 'utf8' }).trim(), join(bin, x)])
  const missing = async () => (await (await req('POST', '/api/orgs/o1/runtimes/lack', { code: c })).json()).missing
  assert.deepEqual(await missing(), [])
  // no Node: the command gets it from nodejs.org itself, and a file that is not the published one is not used
  rmSync(join(bin, 'node')); for (const x of ['uname', 'grep', 'mkdir', 'rm', 'cut', 'sha256sum', 'xz']) execFileSync('ln', ['-s', execFileSync('which', [x], { encoding: 'utf8' }).trim(), join(bin, x)])
  const real = execFileSync('which', ['curl'], { encoding: 'utf8' }).trim(); rmSync(join(bin, 'curl'))
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\ncase "$*" in *SHASUMS*) for p in linux-x64 linux-arm64 darwin-x64 darwin-arm64; do for z in gz xz; do echo "${'0'.repeat(64)}  node-v24.1.0-$p.tar.$z"; done; done;; *nodejs.org*) echo "$*" >"${'$'}{0%/*}/../node-asked"; for o; do :; done; echo other >"$o";; *) exec ${real} "$@";; esac\n`); chmodSync(join(bin, 'curl'), 0o755)
  await assert.rejects(promisify(execFile)('/bin/sh', ['-c', script], { env: { PATH: bin, HOME: dir } }), /Node скачался с ошибкой/)
  assert.match(readFileSync(join(dir, 'node-asked'), 'utf8'), /node-v24\.1\.0-linux-[a-z0-9]+\.tar\.xz /, 'the smaller archive where it can be opened')
  assert.deepEqual(await missing(), ['node'])
  assert.deepEqual(heard.filter(l => l.includes('install org=')).map(l => l.split(': ')[1]), ['node-coming', 'node'], 'where the time of a setup goes')
  const other = join(dir, 'other'), { stdout } = await promisify(execFile)('/bin/sh', ['-c', script], { env: { ...env, SDLC_RUNTIME_DIR: other, SDLC_RUNTIME_SERVICE: 'no' } })
  assert.match(stdout, /^Подключаю компьютер.*\nСкачиваю программу Metaframe Task Factory\nПроверяю Claude Code и Codex.*\nПодключён: /s, 'the terminal says what it does at once, not after a silent wait')
  assert.ok(existsSync(join(other, 'app', 'no-nested-agent.mjs')))   // the hook against nested agents
  // run again, and the first file of the program does not come: it stops there rather than going on with the old one
  const cut = join(dir, 'cut'); mkdirSync(cut); writeFileSync(join(cut, 'curl'), `#!/bin/sh\nfor a; do shift; case "$a" in */runtime-agent.ts) a=\${a%.ts}-gone;; esac; set -- "$@" "$a"; done\nexec ${real} "$@"\n`); chmodSync(join(cut, 'curl'), 0o755)
  await assert.rejects(promisify(execFile)('/bin/sh', ['-c', script], { env: { ...env, PATH: `${cut}:${env.PATH}`, SDLC_RUNTIME_DIR: other, SDLC_RUNTIME_SERVICE: 'no' } }), /error: 401/)
  // an older program took only the files it knew, the first ones at the least: the new one starts without the rest and gets them by itself
  const files = readdirSync(join(other, 'app')).filter(f => f !== 'package.json'), late = files.filter(f => !['runtime-agent.ts', 'runtime-lib.ts', 'outlive.ts', 'sandbox.ts'].includes(f))
  const again = () => promisify(execFile)(process.execPath, [join(other, 'app', 'runtime-agent.ts'), 'run', other], { env, timeout: 20_000 })
  assert.ok(late.includes('hide.ts')); for (const f of late) rmSync(join(other, 'app', f))
  await again(); assert.deepEqual(readdirSync(join(other, 'app')).filter(f => f !== 'package.json'), files)
  // the server put back to a version that has no hide.ts: the program takes what there is, not nothing
  const older = createHttp((q, r) => void (q.url!.endsWith('/hide.ts') ? Promise.resolve(new Response('{}', { status: 401 })) : fetch(at + q.url)).then(async x => { r.writeHead(x.status); r.end(await x.text()) })), keyed = readFileSync(join(other, 'key.json'), 'utf8')
  await new Promise<void>(ok => older.listen(0, '127.0.0.1', ok)); writeFileSync(join(other, 'key.json'), JSON.stringify({ ...JSON.parse(keyed), url: `http://127.0.0.1:${(older.address() as { port: number }).port}` }))
  rmSync(join(other, 'app', 'veil.ts')); assert.doesNotMatch((await again()).stdout, /не обновить/); assert.ok(existsSync(join(other, 'app', 'veil.ts')))
  older.close(); writeFileSync(join(other, 'key.json'), keyed)
  const id = JSON.parse(readFileSync(join(other, 'key.json'), 'utf8')).id; assert.deepEqual(await missing(), [])
  await put('agents', { id: 'mv', orgId: 'o1', name: 'mv', engine: 'codex', model: 'gpt-5.5', environment: id, createdAt: 0 })
  assert.equal((await req('DELETE', `/api/runtimes/${id}`, { to: rt })).status, 200); assert.equal((app.store.get('agents', 'mv') as any).environment, rt, 'its agents go where it was said')
})

/** The machine's program started anew with an engine that only answers and writes down how it was called; the flow stops at a person between two steps of one agent. */
const farArgs = join(dir, 'far-args'), calls = () => existsSync(farArgs) ? readFileSync(farArgs, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []
const again = async (more: Record<string, string>) => { if (machine) await off(); for (const k of ['FAKE_RATE', 'FAKE_LIMIT', 'FAKE_SUMUP']) delete env[k]; Object.assign(env, { FAKE_PLAIN: '1', FAKE_ARGS_FILE: farArgs, FAKE_ARGV: '1' }, more); on(); await until(() => runtime().online, 'back') }
const plain = async (compactMin: string, work: () => Promise<void>) => {
  const steps = ['work', 'h', 'more', 'end']
  await put('flows', { id: 'fh', projectId: 'p1', name: 'Пауза', color: '#000', updatedAt: 0, nodes: steps.map(id => ({ id, data: id === 'h' ? { kind: 'human', title: 'Человек' } : id === 'end' ? { kind: 'end', title: 'Готово' } : { kind: 'step', title: id, agent: 'far' } })), edges: steps.slice(1).map((target, i) => ({ id: target, source: steps[i], target })) })
  Object.assign(process.env, { SDLC_COMPACT_MIN: compactMin, SDLC_COMPACT_TOKENS: '100' })
  try { await again({}); await work() } finally {
    for (const k of ['SDLC_COMPACT_MIN', 'SDLC_COMPACT_TOKENS']) delete process.env[k]
    for (const k of ['FAKE_PLAIN', 'FAKE_ARGS_FILE', 'FAKE_ARGV', 'FAKE_RATE', 'FAKE_LIMIT', 'FAKE_SUMUP']) delete env[k]
    await off(); on(); await until(() => runtime().online, 'back')
  }
}
const addDir = (argv: string[]) => argv[argv.indexOf('--add-dir') + 1], summed = (id: string) => runs(id).flatMap(r => r.turns).filter((x: any) => x.compacted)

test('every run of a session has its skills in the same folder there', () => plain('0', async () => {
  const n = calls().length; await add('v1', 'fh'); await until(() => task('v1').stepId === 'h', 'at the person')
  app.store.patch('tasks', 'v1', { stepId: 'more', state: 'queued' }, 't'); await until(() => task('v1').stepId === 'end', 'goes on')
  const [a, b] = calls().slice(n); assert.equal(b.resume, a.sid); assert.deepEqual([a.skills, b.skills], [['hi: hi there'], ['hi: hi there']])
  assert.equal(addDir(b.argv), addDir(a.argv)); assert.ok(addDir(a.argv).startsWith(join(root, 'runs', 'skills-')))
  await until(() => !readdirSync(join(root, 'runs')).length, 'nothing is left there')
}))

test('a large session at rest on another machine is summed up there while warm, and a lost connection does not hold its task', () => plain('0.005', async () => {
  const n = calls().length; await add('w1', 'fh'); await until(() => summed('w1').length, 'summed up there')
  const [work, sum] = calls().slice(n); assert.equal(sum.resume, work.sid); assert.match(sum.prompt, /^\/compact /); assert.deepEqual(sum.skills, work.skills)
  // the cache is kept by these: all but the commands' flag are the same
  const same = (argv: string[]) => argv.filter((x, i) => x !== '--disable-slash-commands' && !/^--(resume|mcp-config|max-turns|max-budget-usd)$/.test(x) && !/^--(resume|mcp-config|max-turns|max-budget-usd)$/.test(argv[i - 1] ?? ''))
  assert.deepEqual(same(sum.argv), same(work.argv))
  const [turn] = summed('w1'); assert.deepEqual([turn.inTok, turn.cached, turn.compacted], [165, 150, 30]); assert.ok(Math.abs(task('w1').costUsd - 0.0246) < 1e-9)
  await until(() => !readdirSync(join(root, 'runs')).length && !readdirSync(join(root, 'live')).length && !readdirSync(join(data, 'live')).length, 'nothing is left, there or here')
  process.env.SDLC_COMPACT_MIN = '0'; app.store.patch('tasks', 'w1', { stepId: 'more', state: 'queued' }, 't'); await until(() => task('w1').stepId === 'end', 'goes on')
  const next = calls()[n + 2]; assert.equal(next.resume, work.sid); assert.match(next.prompt, /Сессию сжали/)

  process.env.SDLC_COMPACT_MIN = '0.005'; await again({ FAKE_SUMUP: '700' }); const m = calls().length
  await add('w2', 'fh'); await until(() => calls().length === m + 2, 'being summed up'); cut(); await new Promise(r => setTimeout(r, 900)); await wired()
  await until(() => summed('w2').length, 'heard of when it is back'); assert.equal(calls().length, m + 2, 'paid once')
}))

test('the limit of the sign-in there: near it nothing is summed up, at it the task waits for the reset and goes on in its session', () => plain('0.005', async () => {
  const reset = Math.floor(Date.now() / 1000) + 3600, limits = (limit5h: number, reset5hAt: number, more = {}) => app.store.patch('runtimes', rt, { limits: { 'claude-code': { limit5h, reset5hAt } }, ...more }, 't')
  await again({ FAKE_RATE: JSON.stringify({ status: 'allowed', resetsAt: reset, rateLimitType: 'five_hour', utilization: 0.95 }) })
  const n = calls().length; await add('x1', 'fh'); await until(() => task('x1').stepId === 'h', 'at the person'); await new Promise(r => setTimeout(r, 900))
  assert.equal(calls().length, n + 1); assert.equal(runtime().limits['claude-code'].limit5h, 5)
  await again({ FAKE_LIMIT: `Claude AI usage limit reached|${reset}` }); await add('x2', 'fh')
  const w = await until(() => task('x2').agentRun?.wait, 'waits'); assert.deepEqual([w.reason, w.until, w.runtimeId, task('x2').state], ['limit', reset * 1000, rt, 'queued'])
  await again({}); limits(0, Date.now() - 1); await until(() => task('x2').stepId === 'h', 'goes on by itself')
  assert.deepEqual(runs('x2').map(r => [r.status, r.entries.at(-1).why]), [['ok', 'Работу прервал лимит подписки: сессия продолжена']])
  // signed in there anew: what the old account had left is forgotten
  limits(0, Date.now() + 1e6, { engines: runtime().engines.map((e: any) => ({ ...e, plan: 'Прежний' })) })
  await again({}); await until(() => !runtime().limits['claude-code'], 'forgotten')
}))

test('from the window: an engine is updated and signed in there, by names from a closed list, and who asked is written down', async () => {
  // the machine's npm: says what it was asked and does it, or fails as npm does
  const acts = async () => (await req('GET', `/api/runtimes/${rt}/acts`)).json() as Promise<{ acts: any[]; log: any[] }>, ask = (act: unknown) => req('POST', `/api/runtimes/${rt}/acts`, { act })
  const ended = (act: string) => until(async () => { const a = (await acts()).acts.find(x => x.act === act); return a && a.state !== 'wait' && a.state !== 'run' && a }, act)
  for (const bad of ['install:curl evil', 'rm -rf /', 'login:codex', { a: 1 }, undefined]) assert.equal((await ask(bad)).status, 400)
  assert.equal((await ask('update:codex')).status, 200); assert.equal((await ended('update:codex')).state, 'ok')
  const asked = readFileSync(join(dir, 'npm-args'), 'utf8'); assert.match(asked, new RegExp(`--prefix ${join(root, 'engines')} --registry https://registry.npmjs.org/ .*@openai/codex@latest`))
  writeFileSync(join(dir, 'npm-bad'), ''); await ask('update:codex'); const f = await ended('update:codex'); assert.deepEqual([f.state, f.error], ['fail', 'no space left on device']); rmSync(join(dir, 'npm-bad'))
  // a sign-in: the page comes here, the code goes there, and neither it nor the token stays here
  const login = async (b: object, e = 'claude-code') => (await req('POST', `/api/runtimes/${rt}/login/${e}`, b)).json() as Promise<any>
  assert.match((await login({})).url, /^https:\/\/claude\.ai\/oauth\/authorize/)
  assert.deepEqual(await login({ code: 'half' }), { ok: false, error: 'Скопируйте код целиком, вместе с # посередине' })
  assert.deepEqual(await login({ code: 'good#acc-77' }), { ok: true }); assert.match(readFileSync(join(dir, 'their-login', '.credentials.json'), 'utf8'), /tok-acc-77/)
  await login({}); assert.equal((await login({ code: 'bad#acc-78' })).again, true); assert.match(readFileSync(join(dir, 'their-login', '.credentials.json'), 'utf8'), /tok-acc-77/, 'the sign-in it had stays')
  // Codex drops its old sign-in when a new one starts, so the new one is made apart and put in place when it is done
  const codexAuth = join(dir, 'their-codex', 'auth.json'); writeFileSync(codexAuth, 'old'); const apart = () => readdirSync(join(root, 'sign-in')).map(d => join(root, 'sign-in', d))
  const p = await login({}, 'codex'); assert.ok(p.url && p.code); assert.equal((await login({ cancel: true }, 'codex')).ok, true)
  await until(() => !apart().length, 'the dropped one is gone'); assert.equal(readFileSync(codexAuth, 'utf8'), 'old')
  await login({}, 'codex'); writeFileSync(join(apart()[0], 'go'), ''); assert.deepEqual(await login({ wait: true }, 'codex'), { ok: true }); assert.match(readFileSync(codexAuth, 'utf8'), /gpt-acc/); assert.deepEqual(apart(), [])
  const log = (await acts()).log.filter(l => !l.act.startsWith('put:')); assert.deepEqual(log.map(l => [l.act, l.state]).reverse(), [['update:codex', 'ok'], ['update:codex', 'fail'], ['login:claude-code', 'ok'], ['login:claude-code', 'fail'], ['login:codex', 'stop'], ['login:codex', 'ok']])
  assert.equal(log[0].user, (await (await req('GET', '/api/me')).json()).user.id)
  app.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); const kept = readFileSync(join(data, 'sdlc.db'), 'latin1') + readFileSync(join(dir, 'machine.log'), 'utf8'); assert.ok(!/acc-7[78]/.test(kept), 'no code and no token in the data or the log')
  // a machine whose key is stolen cannot show a page of its own
  assert.match((await login({}, 'antigravity')).url, /^https:\/\/accounts\.google\.com\//)
  assert.deepEqual(await login({ code: 'test-code' }, 'antigravity'), { ok: true })
  const k = JSON.parse(readFileSync(join(root, 'key.json'), 'utf8')).key, as = (b: object, path = 'act') => fetch(`http://127.0.0.1:${port}/api/runtime/${path}`, { method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: JSON.stringify(b) })
  await off(); const going = login({}), a = await until(async () => (await (await as({}, 'beat')).json() as any).acts[0], 'the action')
  assert.deepEqual(Object.keys(a), ['id', 'act'], 'a name and nothing to run'); await as({ id: a.id, state: 'run', page: { url: 'https://claude.ai.example.com/oauth/authorize?x' } })
  assert.match((await going).error, /чужую страницу/); on()
  // a member, not an owner: nothing
  await req('POST', '/api/orgs/o1/invites', { email: 'b@example.com', role: 'member' })
  const own = cookie, r = await req('POST', '/api/auth/signup', { email: 'b@example.com', name: 'B', password: 'long-enough-2' }, { cookie: '' }); 
  const { invites } = await (await req('GET', '/api/orgs/o1/members')).json(); cookie = r.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await req('POST', '/api/invites/accept', { token: invites[0].token })).status, 200)
  assert.equal((await ask('update:codex')).status, 403); assert.equal((await req('GET', `/api/runtimes/${rt}/acts`)).status, 403); assert.equal((await req('POST', `/api/runtimes/${rt}/login/codex`, {})).status, 403); cookie = own
  await until(() => runtime().online, 'back')
})

test('«Стоп» ends the engine there; a key taken back ends the work, and the task goes on here', async () => {
  writeFileSync(hold, ''); await add('t4'); await until(() => existsSync(join(root, 'live', runs('t4')[0].id, 'pid')), 'at work')
  assert.equal((await req('POST', '/api/tasks/t4/stop')).status, 200)
  await until(() => runs('t4')[0].status === 'stopped' && !readdirSync(join(root, 'live')).length, 'stopped there')
  await add('t5'); await until(() => existsSync(join(root, 'live', runs('t5')[0].id, 'pid')), 'at work')
  const pid = Number(readFileSync(join(root, 'live', runs('t5')[0].id, 'pid'), 'utf8')), gone = new Promise(r => machine!.once('exit', r))
  assert.equal((await req('DELETE', `/api/runtimes/${rt}`)).status, 200)
  assert.equal(await gone, 3, 'it is not started again'); assert.throws(() => process.kill(pid, 0), 'its engine is gone')
  rmSync(hold, { force: true }); await until(() => task('t5').stepId === 'end', 'done here'); assert.equal((app.store.get('agents', 'far') as any).environment, 'server'); assert.equal(runtime(), undefined)
  assert.ok(!existsSync(join(root, 'key.json')))
})
