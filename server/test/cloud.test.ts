import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { connect, createServer, type Server } from 'node:net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { freePort } from './port.ts'

// The cloud of a new organization (server/cloud.ts): the real deploy/user-box.sh behind a socket, as systemd runs it, and the
// real program it installs. Only docker and the disk are stand-ins: a «container» is a process with a home of its own.
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-cloud-'))), bin = join(dir, 'bin'), boxes = join(dir, 'boxes'), fstab = join(dir, 'fstab'), socket = join(dir, 's'), calls = join(dir, 'calls')
const fake = (n: string) => new URL(`./${n}`, import.meta.url).pathname, script = new URL('../../deploy/user-box.sh', import.meta.url).pathname
const port = await freePort(), data = join(dir, 'data')
let app: ReturnType<typeof createApp>, helper: Server, key = 0
const until = async <T>(f: () => T, what: string, ms = 30_000): Promise<NonNullable<T>> => { for (const end = Date.now() + ms; ;) { let r; try { r = f() } catch { /* not yet */ } if (r) return r as NonNullable<T>; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 50)) } }
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', connection: 'close', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
const ops = async (cookie: string, ...list: object[]) => { const r = await (await req('POST', '/api/ops', { client: 't', ops: list }, { cookie })).json() as { ok: boolean }; assert.equal(r.ok, true, JSON.stringify(r)) }
const put = (cookie: string, table: string, doc: { id: string; [k: string]: unknown }) => ops(cookie, { table, op: 'put', id: doc.id, doc: { createdAt: 0, ...doc } })
const ask = (line: string) => new Promise<string>((ok, no) => { let s = ''; const c = connect(socket, () => c.write(line)); c.on('data', d => { s += d }).on('end', () => ok(s.trim())).on('error', no) })
const org = (n: string) => app.store.get('orgs', `o-${n}`) as any, cloud = (n: string) => (app.store.list('runtimes', [`o-${n}`]) as any[]).find(r => r.cloud), task = (id: string) => app.store.get('tasks', id) as any
const boxOf = (n: string) => (app.store.db.prepare('SELECT box FROM clouds WHERE runtime_id = ?').get(cloud(n).id) as { box: string }).box
const add = (n: string, id: string, flowId = `f-${n}`) => app.store.put('tasks', { id, projectId: `p-${n}`, flowId, key: ++key, title: id, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key }, `o-${n}`, 't')

/** What onboarding leaves: an account, an organization, a subscription signed in on the server, an agent that nobody placed. */
async function person(n: string) {
  const r = await req('POST', '/api/auth/signup', { email: `${n}@example.com`, name: n, password: 'long-enough-1' }), cookie = r.headers.get('set-cookie')!.split(';')[0]
  await put(cookie, 'orgs', { id: `o-${n}`, name: n })
  const login = join(dir, `login-${n}`); mkdirSync(login)
  writeFileSync(join(login, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: `token-of-${n}`, refreshToken: `refresh-of-${n}`, expiresAt: Date.now() + 8 * 3600_000 } }))
  await put(cookie, 'projects', { id: `p-${n}`, orgId: `o-${n}`, name: 'App' })
  await put(cookie, 'subscriptions', { id: `s-${n}`, orgId: `o-${n}`, name: 'Claude', provider: 'anthropic', kind: 'plan', models: [] }); app.store.patch('subscriptions', `s-${n}`, { configDir: login }, 't')
  await put(cookie, 'agents', { id: `a-${n}`, orgId: `o-${n}`, name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: `s-${n}` })
  await put(cookie, 'flows', { id: `f-${n}`, projectId: `p-${n}`, name: 'Цикл', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ source: 'work', target: 'end' }] })
  return cookie
}

before(async () => {
  Object.assign(process.env, { SDLC_CLAUDE_BIN: fake('fake-claude.mjs'), SDLC_CODEX_BIN: fake('fake-codex.mjs'), SDLC_MODELS: 'off', SDLC_USAGE: 'off', SDLC_CLOUD_TICK_MS: '100', SDLC_RUNTIME_SILENT_MS: '3000' }); delete process.env.SDLC_AGENTS_SLICE; delete process.env.SDLC_SERVER_LOGIN
  mkdirSync(bin); writeFileSync(fstab, '/dev/sda1 / ext4 defaults 0 1\n')
  const sh = (name: string, text: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${text}\n`); chmodSync(join(bin, name), 0o755) }
  // what is written to a mounted disk is not in the folder once it is unmounted
  sh('mkfs.ext4', 'exit 0'); sh('mount', 'touch "$3.mounted"'); sh('mountpoint', '[ -e "$2.mounted" ]'); sh('umount', `case $1 in ${boxes}/?*) rm -rf "$1" "$1.mounted"; mkdir "$1";; esac`)
  sh('engine', `case $1 in --version) echo '9.9.9 (Claude Code)'; exit;; auth) echo '{"loggedIn":false}'; exit 1;; esac\nenv >"$HOME/env-of-run"\ncat "$HOME"/.sdlc-runtime/live/*/job.json >"$HOME/job-copy"\n[ ! -e ${dir}/pm ] || . ${dir}/pm\nFAKE_SAY='{"Задача":"Готово"}' exec node ${fake('fake-claude.mjs')} "$@"`)
  sh('engine2', `case $1 in --version) echo 'codex-cli 9.9.9'; exit;; login) exit 1;; esac\nexec node ${fake('fake-codex.mjs')} "$@"`)
  // the image here is an old one, with no Antigravity: Google's installer brings it when the server asks
  writeFileSync(join(dir, 'agy'), `#!/bin/bash
case $1 in --version) echo 1.5.30; exit;; login) exit 1;; esac
t="$HOME/.gemini/cli/token"; was=$(cat "$t"); echo "$was" >>${dir}/google-began; read -r _
for i in {1..100}; do [ ! -e ${dir}/pair ] || [ $(wc -l <${dir}/google-began) -ge 3 ] && break; sleep .1; done
echo "$was $(cat "$t") $HOME" >>${dir}/google-runs
echo '{"event":"init","conversation_id":"g"}'
echo '{"event":"result","result":{"conversation_id":"g","status":"SUCCESS","response":"Готово","usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}'
`, { mode: 0o755 })
  sh('curl', `case "$*" in *antigravity.google*) printf 'cp ${dir}/agy "$2/agy"' >"\${@: -1}";; *) PATH=\${PATH#${bin}:} exec curl "$@";; esac`)
  sh('docker', `echo "$*" | head -1 >>${calls}
case $1 in
  image) exit 0;;
  inspect) [ -e ${dir}/pid-$2 ];;
  rm) [ -e ${dir}/pid-$3 ] || exit 1; kill -9 -- -$(cat ${dir}/pid-$3); rm ${dir}/pid-$3; sleep .2;;
  run) while [ $# -gt 1 ]; do case $1 in --name) name=$2;; -v) case $2 in *:/root) home=\${2%:/root};; esac;; esac; shift; done
    HOME=$home SDLC_CLAUDE_BIN=${bin}/engine SDLC_CODEX_BIN=${bin}/engine2 SDLC_AGY_BIN=$home/.sdlc-runtime/engines/bin/agy SDLC_RUNTIME_BEAT_MS=100 setsid sh -c "$1" >$home/log 2>&1 </dev/null &
    echo $! >${dir}/pid-$name;;
esac`)
  // systemd's part: one start of the script per connection, the connection is its input and output
  helper = createServer({ allowHalfOpen: true }, c => {
    const p = spawn(script, [], { env: { PATH: `${bin}:${process.env.PATH}`, SDLC_BOXES_DIR: boxes, SDLC_BOXES_FSTAB: fstab, SDLC_BOXES_URL: `http://127.0.0.1:${port}`, SDLC_BOXES_MAX: '2' }, stdio: ['pipe', 'pipe', 'ignore'] })
    c.on('error', () => {}); p.stdin.on('error', () => {}); c.pipe(p.stdin); p.stdout.pipe(c)
  })
  await new Promise<void>(ok => helper.listen(socket, ok))
  app = createApp({ dataDir: data, port, host: '127.0.0.1', maxRuns: 0, openSignup: true, boxes: socket, log: () => {} }); await app.listen()
})
after(async () => {
  for (const f of readdirSync(dir).filter(f => f.startsWith('pid-'))) try { process.kill(-Number(readFileSync(join(dir, f), 'utf8')), 'SIGKILL') } catch { /* gone */ }
  helper?.close(); await app?.close(true); rmSync(dir, { recursive: true, force: true })
})

let anna = '', boris = ''
test('network rules can run before Docker restores containers', () => {
  const isolated = mkdtempSync(join(dir, 'rules-'))
  const rules = join(isolated, 'iptables')
  writeFileSync(rules, '#!/bin/sh\necho "$*"\n', { mode: 0o755 })
  const out = execFileSync('/bin/sh', [join(script, '../user-net.sh'), 'rules'], { env: { PATH: isolated }, encoding: 'utf8' })
  assert.match(out, /PREROUTING .*10\.0\.0\.0\/8 -j DROP/)
  assert.match(out, /INPUT .*10\.213\.0\.1 .*--dport 5190 -j ACCEPT/)
})

test('two new people: each gets a container, is its agents\' place at once, and the first task is done there under the sign-in of onboarding', async () => {
  anna = await person('anna')
  assert.equal(org('anna').runtime, cloud('anna').id); assert.equal(cloud('anna').name, 'Облако MetaFrame')
  add('anna', 'a1'); if (!cloud('anna').root) assert.equal((await until(() => task('a1').agentRun?.wait, 'waits')).reason, 'cloud')
  boris = await person('boris'); add('boris', 'b1')
  for (const [n, id, other] of [['anna', 'a1', 'boris'], ['boris', 'b1', 'anna']]) {
    await until(() => task(id).stepId === 'end', `${id}: ${JSON.stringify(task(id).agentRun)}`)
    const [r] = app.store.find('runs', 'taskId', id, `o-${n}`) as any[], home = join(boxes, boxOf(n))
    assert.deepEqual([r.status, r.runtimeId, r.subscriptionId], ['ok', cloud(n).id, `s-${n}`])
    const env = readFileSync(join(home, 'env-of-run'), 'utf8')
    assert.match(env, new RegExp(`^CLAUDE_CODE_OAUTH_TOKEN=token-of-${n}$`, 'm')); assert.deepEqual(env.split('\n').filter(l => l.includes(data) || l.includes(`login-${n}`)), [], 'no folder of the server')
    const saved = JSON.parse(readFileSync(join(home, 'job-copy'), 'utf8')).job
    assert.deepEqual(saved.env, {})
    assert.deepEqual(saved.args, [])
    assert.equal(statSync(home + '.img').mode & 0o777, 0o600)
    // the finished run's folder is being cleared meanwhile: a file gone since the listing holds nothing
    const read = (f: string) => { try { return readFileSync(f, 'latin1') } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw e } }
    const all = readdirSync(home, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => read(join(e.parentPath, e.name))).join('\n')
    assert.ok(!all.includes('refresh-of-'), 'the login itself stays on the server'); assert.ok(!all.includes(`token-of-${other}`), 'nothing of the other person')
  }
  assert.equal((await req('POST', '/api/subscriptions/s-boris/login', { orgId: 'o-anna', cancel: true }, { cookie: anna })).status, 403)
  assert.equal((await req('GET', '/api/orgs/o-boris/subscriptions/status', undefined, { cookie: anna })).status, 403)
  const choose = (subscriptionId: string) => ops(anna, { table: 'agents', id: 'a-anna', op: 'patch', changes: { subscriptionId } })
  await choose('s-boris')
  add('anna', 'foreign-sub')
  assert.equal((await until(() => task('foreign-sub').agentRun?.wait, 'foreign subscription unavailable')).reason, 'unset')
  assert.equal(app.store.find('runs', 'taskId', 'foreign-sub', 'o-anna').length, 0)
  await ops(anna, { table: 'tasks', id: 'foreign-sub', op: 'delete' })
  await choose('s-anna')
  assert.notEqual(boxOf('anna'), boxOf('boris'))
})

test('a large session at rest in the cloud is summed up there, by a token lent for it', async () => {
  const steps = ['work', 'h', 'more', 'end'], sent = join(boxes, boxOf('anna'), 'env-of-run')
  await put(anna, 'flows', { id: 'f-rest', projectId: 'p-anna', name: 'Пауза', color: '#000', updatedAt: 0, nodes: steps.map(id => ({ id, data: id === 'h' ? { kind: 'human', title: 'Человек' } : id === 'end' ? { kind: 'end', title: 'Готово' } : { kind: 'step', title: id, agent: 'dev' } })), edges: steps.slice(1).map((target, i) => ({ id: target, source: steps[i], target })) })
  Object.assign(process.env, { SDLC_COMPACT_MIN: '0.01', SDLC_COMPACT_TOKENS: '100' })
  try {
    add('anna', 'rest', 'f-rest'); await until(() => task('rest').stepId === 'h', 'at the person'); rmSync(sent, { force: true })
    const turn = await until(() => (app.store.find('runs', 'taskId', 'rest', 'o-anna') as any[])[0].turns.find((t: any) => t.compacted), 'summed up')
    assert.equal(turn.cached, 150); assert.match(readFileSync(sent, 'utf8'), /^CLAUDE_CODE_OAUTH_TOKEN=token-of-anna$/m)
  } finally { for (const k of ['SDLC_COMPACT_MIN', 'SDLC_COMPACT_TOKENS']) delete process.env[k] }
})

test('a cloud made without Antigravity gets it by itself, and a Google subscription works there', async () => {
  await until(() => cloud('anna').engines.some((e: any) => e.engine === 'antigravity'), 'installed with nobody asking')
  const agent = (changes: object) => ops(anna, { table: 'agents', id: 'a-anna', op: 'patch', changes })
  await assert.rejects(agent({ engine: 'antigravity', model: 'agy-auto' }), /Выберите рантайм со входом/)
  const google = async (id: string) => {
    const login = join(dir, id); mkdirSync(join(login, '.gemini', 'cli'), { recursive: true }); writeFileSync(join(login, '.gemini', 'cli', 'token'), `login-of-${id}\n`)
    await put(anna, 'subscriptions', { id, orgId: 'o-anna', name: id, provider: 'google', kind: 'plan', models: ['agy-auto'] }); app.store.patch('subscriptions', id, { configDir: login }, 't')
  }
  const ran = () => readFileSync(join(dir, 'google-runs'), 'utf8').trim().split('\n').map(l => l.split(' '))
  await google('g-anna')
  await agent({ engine: 'antigravity', model: 'agy-auto', subscriptionId: 'g-anna' })
  add('anna', 'g1'); await until(() => task('g1').stepId === 'end', `g1: ${JSON.stringify(task('g1').agentRun)}`)
  const [r] = app.store.find('runs', 'taskId', 'g1', 'o-anna') as any[]
  assert.deepEqual([r.status, r.runtimeId, r.subscriptionId], ['ok', cloud('anna').id, 'g-anna'])
  assert.deepEqual(ran()[0].slice(0, 2), ['login-of-g-anna', 'login-of-g-anna']); assert.ok(ran()[0][2].startsWith(join(boxes, boxOf('anna'))))
  // two subscriptions side by side: each run waits for the other to begin, then reads its login again
  await google('g-two'); writeFileSync(join(dir, 'pair'), '')
  await put(anna, 'agents', { id: 'a-two', orgId: 'o-anna', name: 'two', engine: 'antigravity', model: 'agy-auto', subscriptionId: 'g-two' })
  const flow = app.store.get('flows', 'f-anna') as any
  await put(anna, 'flows', { ...flow, id: 'f-two', nodes: flow.nodes.map((n: any) => n.id === 'work' ? { ...n, data: { ...n.data, agent: 'two' } } : n) })
  add('anna', 'g2'); add('anna', 'g3', 'f-two')
  await until(() => task('g2').stepId === 'end' && task('g3').stepId === 'end', 'both done')
  const pair = ran().slice(1).sort()
  assert.deepEqual(pair.map(x => x.slice(0, 2)), [['login-of-g-anna', 'login-of-g-anna'], ['login-of-g-two', 'login-of-g-two']])
  assert.equal(pair[0][2], ran()[0][2], 'a subscription keeps its folder: its sessions are there'); assert.notEqual(pair[0][2], pair[1][2])
  await agent({ engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's-anna' })
})

test('«Рантаймы» learn at once that this server has no place of its own: nothing of its machine is looked up', async () => {
  assert.deepEqual(await (await req('GET', '/api/runtimes/here?org=o-anna', undefined, { cookie: anna })).json(), { engines: [], maxRuns: 0 })
})

test('the project manager is a whole session inside the container of its organization, with the lent token and nothing of the server', async () => {
  const seen = join(dir, 'pm.jsonl'), home = join(boxes, boxOf('anna')), chat = () => (app.store.get('projects', 'p-anna') as any).pm as any[], heard = () => readFileSync(seen, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  const plan = (steps: unknown[], say: string) => writeFileSync(join(dir, 'pm'), `export FAKE_PM_FILE='${seen}' FAKE_PM='${JSON.stringify(steps)}' FAKE_PM_SAY='${say}'\n`)
  const say = async (text: string) => { const r = await req('POST', '/api/projects/p-anna/pm', { text }, { cookie: anna }); await r.text(); return chat().at(-1) }
  try {
    plan([['Bash', { command: 'echo kept > note.txt && env > ~/env-of-pm' }], ['task_create', { title: 'Из чата' }]], 'Готово, завёл.')
    const m = await say('заведи задачу'); assert.equal(m.error, undefined, m.error); assert.equal(m.text, 'Готово, завёл.')
    assert.deepEqual([m.acts.length, m.acts.some((a: any) => a.text === 'Команда: echo kept > note.txt && env > ~/env-of-pm')], [2, true]); assert.ok(app.store.list('tasks', ['o-anna']).some((t: any) => t.title === 'Из чата'))
    const [c] = heard(), env = readFileSync(join(home, 'env-of-pm'), 'utf8')
    assert.ok(c.cwd.startsWith(home), c.cwd); assert.ok(c.argv.includes('bypassPermissions') && !c.argv.includes('--tools') && !c.argv.includes('--max-turns') && !c.argv.includes('--max-budget-usd'))
    assert.match(env, /^CLAUDE_CODE_OAUTH_TOKEN=token-of-anna$/m); assert.match(env, /^IS_SANDBOX=1$/m); assert.ok(!env.includes(data) && !JSON.stringify(c.argv).includes(data) && !env.includes('refresh-of-'), 'nothing of the server')
    plan([['Bash', { command: 'cat note.txt' }]], 'Помню.'); assert.equal((await say('что в файле?')).text, 'Помню.')
    const again = heard()[1]; assert.equal(again.cwd, c.cwd); assert.ok(again.resume, 'the same session'); assert.equal(again.results[0].text, 'kept\n')
    assert.deepEqual(readdirSync(join(data, 'pm', 'p-anna.away')), [], 'the folder of a call is gone with it')
    plan([['Bash', { command: 'sleep 30' }]], 'Поздно.'); const long = say('долго')
    await until(() => chat().at(-1).acts?.length, 'at work'); await req('POST', '/api/projects/p-anna/pm/stop', {}, { cookie: anna }); const t = Date.now(); await long; assert.ok(Date.now() - t < 10_000, 'a stop reaches it')
  } finally { rmSync(join(dir, 'pm'), { force: true }) }
})

test('a second organization of the same person and a person too many get no cloud, and their screen has none; their own computer is then the default', async () => {
  await put(anna, 'orgs', { id: 'o-second', name: 'Second' }); assert.equal(cloud('second'), undefined); assert.equal(org('second').runtime, undefined)
  const vera = await person('vera'); await until(() => !cloud('vera'), 'there is no place'); assert.equal(org('vera').runtime, undefined)
  add('vera', 'v1'); assert.equal((await until(() => task('v1').agentRun?.wait, 'waits')).reason, 'noserver')
  const { code } = await (await req('POST', '/api/orgs/o-vera/runtimes', {}, { cookie: vera })).json() as { code: string }
  const mine = await (await req('POST', '/api/runtime/join', { code, root: '/home/user/.sdlc-runtime', url: `http://127.0.0.1:${port}`, host: 'pc', engines: [{ engine: 'claude-code', version: '1', login: true }], cloud: true })).json() as { id: string }
  assert.equal(org('vera').runtime, mine.id); assert.equal(cloud('vera'), undefined, 'a machine cannot call itself the cloud and get a login')
  assert.equal((await until(() => task('v1').agentRun?.wait?.reason === 'offline' && task('v1').agentRun.wait, 'meant for it')).runtimeId, mine.id)
})

test('the helper takes its two requests and nothing else', async () => {
  await until(() => (app.store.db.prepare('SELECT count(*) n FROM clouds').get() as { n: number }).n === 2, 'the one without a place is cleaned up')
  const before = [readFileSync(calls, 'utf8'), readdirSync(boxes).join(), readFileSync(fstab, 'utf8')], id = '0123456789abcdef', code = 'c'.repeat(24)
  for (const line of ['', 'list', `create ../../etc ${code}`, `create ${id}`, `create ${id} $(id)`, `create ${id} ${code} http://10.0.0.1`, `create ${id.toUpperCase()} ${code}`, `create ${id} ${'c'.repeat(23)};`, `remove ${id} ${code}`, 'remove *', 'remove someone-elses', 'image', `exec ${id} ${code}`])
    assert.equal(await ask(`${line}\n`), 'fail', line)
  assert.equal(await ask(`create ${boxOf('anna')} ${code}\n`), 'fail', 'a container there is not made again')
  assert.deepEqual([readFileSync(calls, 'utf8').replace(/^inspect .*\n/gm, ''), readdirSync(boxes).join(), readFileSync(fstab, 'utf8')], [before[0].replace(/^inspect .*\n/gm, ''), ...before.slice(1)])
})

test('one person\'s container opens nothing of another\'s, also when it is down or removed', async () => {
  const keyOf = (n: string) => JSON.parse(readFileSync(join(boxes, boxOf(n), '.sdlc-runtime', 'key.json'), 'utf8')).key as string, box = boxOf('anna'), key = keyOf('anna'), ranBy = (id: string) => (app.store.find('runs', 'taskId', id, 'o-anna') as any[]).map(r => r.runtimeId)
  const as = (path: string, k = key) => req('POST', `/api/runtime/${path}`, {}, { authorization: `Bearer ${k}` })
  assert.equal((await req('GET', '/api/snapshot', undefined, { authorization: `Bearer ${key}` })).status, 401)
  assert.equal((await req('DELETE', `/api/runtimes/${cloud('boris').id}`, {}, { cookie: anna })).status, 403)
  // down: the task waits for it, the other's container is free and gets nothing
  process.kill(-Number(readFileSync(join(dir, `pid-sdlc-${box}`), 'utf8')), 'SIGKILL'); await until(() => !cloud('anna').online, 'down')
  add('anna', 'a2'); assert.equal((await until(() => task('a2').agentRun?.wait, 'waits')).reason, 'offline')
  const stream = (await as('stream', keyOf('boris'))).body!.getReader(), first = new TextDecoder().decode((await stream.read()).value); await stream.cancel()
  assert.deepEqual(JSON.parse(first.slice('data: '.length)).jobs, [])
  // removed: its key is dead, its disk goes, its place is free
  assert.equal((await req('DELETE', `/api/runtimes/${cloud('anna').id}`, {}, { cookie: anna })).status, 200)
  await until(() => task('a2').agentRun?.wait?.reason === 'noserver', 'has nowhere to go'); assert.deepEqual(ranBy('a2'), [])
  assert.equal((await as('beat')).status, 401)
  await until(() => !existsSync(join(boxes, `${box}.img`)) && !existsSync(join(boxes, box)), 'the disk is gone'); assert.equal(readFileSync(fstab, 'utf8').includes(box), false); assert.equal(readFileSync(fstab, 'utf8').split('\n')[0], '/dev/sda1 / ext4 defaults 0 1')
})

test('an organization that is deleted takes its container with it, even when the helper was away', async () => {
  const box = boxOf('boris'); helper.close(); rmSync(socket, { force: true })
  await ops(boris, { table: 'orgs', op: 'delete', id: 'o-boris' }); await new Promise(r => setTimeout(r, 400))
  assert.ok(app.store.db.prepare('SELECT 1 FROM clouds WHERE box = ?').get(box), 'it is remembered')
  const [on] = helper.listeners('connection') as Array<(c: any) => void>; helper = createServer({ allowHalfOpen: true }, on); await new Promise<void>(ok => helper.listen(socket, ok))
  await until(() => !app.store.db.prepare('SELECT 1 FROM clouds WHERE box = ?').get(box) && !existsSync(join(boxes, `${box}.img`)), 'removed')
})

test('a person with ChatGPT only: the sign-in goes to the agents of the cloud, and the first task is done there', async () => {
  const r = await req('POST', '/api/auth/signup', { email: 'gleb@example.com', name: 'gleb', password: 'long-enough-1' }), cookie = r.headers.get('set-cookie')!.split(';')[0]
  await put(cookie, 'orgs', { id: 'o-gleb', name: 'gleb' }); await put(cookie, 'projects', { id: 'p-gleb', orgId: 'o-gleb', name: 'App' })
  await put(cookie, 'agents', { id: 'a-gleb', orgId: 'o-gleb', name: 'dev', engine: 'claude-code', model: 'claude-opus-5-5' })
  await put(cookie, 'flows', { id: 'f-gleb', projectId: 'p-gleb', name: 'Цикл', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'end', data: { kind: 'end', title: 'Готово' } }], edges: [{ source: 'work', target: 'end' }] })
  const login = async (b: object) => await (await req('POST', '/api/subscriptions/s-gleb/login', { orgId: 'o-gleb', provider: 'openai', ...b }, { cookie })).json() as { ok?: boolean }
  await login({}); for (const d of readdirSync(join(data, 'logins-new'))) writeFileSync(join(data, 'logins-new', d, 'go'), '')
  assert.equal((await login({ wait: true })).ok, true)
  const a = app.store.get('agents', 'a-gleb') as any; assert.deepEqual([a.subscriptionId, a.engine], ['s-gleb', 'codex'])
  writeFileSync(join(data, 'logins', 's-gleb', 'auth.json'), JSON.stringify({ tokens: { account_id: 'gpt-acc', access_token: 'token-of-gleb', refresh_token: 'refresh-of-gleb' } }))   // the stand-in leaves no tokens
  add('gleb', 'g1'); await until(() => task('g1').stepId === 'end', `g1: ${JSON.stringify(task('g1').agentRun)}`)
  const [run] = app.store.find('runs', 'taskId', 'g1', 'o-gleb') as any[]; assert.deepEqual([run.status, run.runtimeId, run.subscriptionId], ['ok', cloud('gleb').id, 's-gleb'])
  const auth = readFileSync(join(boxes, boxOf('gleb'), '.codex', 'auth.json'), 'utf8'); assert.match(auth, /token-of-gleb/); assert.ok(!auth.includes('refresh-of-'), 'the login itself stays on the server')
})
