// Where an agent works (runner.workspace): a clone's new task starts from the fresh main, every task of a board works in
// its own code, and one with its own checkout stays in it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { othersRepo } from '../task-repos.ts'
import { createApp } from '../app.ts'
import { moveRepos } from '../task-repos.ts'
import { checkoutIn, reposNamed, sameRepo, sourceOf } from '../repocheck.ts'
import { gitRoots } from '../sandbox.ts'
import { passed } from '../../src/stepTime.ts'
import { freePort } from './port.ts'

process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-workspace-')), data = join(dir, 'data')
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=x', '-c', 'user.email=x@x', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const commit = (cwd: string, file: string, text: string) => { mkdirSync(join(cwd, file, '..'), { recursive: true }); writeFileSync(join(cwd, file), text); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', file) }
const origin = join(dir, 'origin')
mkdirSync(origin); git(origin, 'init', '-q', '-b', 'main'); commit(origin, 'a.txt', '1')
// the project's address is a URL, its content the folder above
const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${origin}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://git.test/app' }

const port = await freePort()
const app = createApp({ dataDir: data, port, host: '127.0.0.1', maxRuns: 2, log: () => {} })
let cookie = '', n = 0
const req = async (path: string, body: unknown) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  assert.equal(res.status, 200, await res.text())
}
const put = (table: string, doc: Record<string, unknown>) => req('/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
/** What the board's earlier tasks were about. */
const past = (id: string, projectId: string, repo: string, orgId = 'o1') => app.store.put('tasks', { id, projectId, flowId: `f-${projectId}`, key: 0, title: 'Прошлая', stepId: 'done', state: 'queued', priority: 'normal', createdAt: 0, repo }, orgId, 'test')
const task = (id: string) => app.store.get('tasks', id) as any
const runs = (id: string) => (app.store.all('runs') as any[]).filter(r => r.taskId === id).sort((a, b) => a.startedAt - b.startedAt)
const said = (r: any) => r.turns[0].input.find((b: any) => b.kind === 'user').body as string
const person = (text: string) => ({ comments: [{ id: 'c' + n, at: 1, by: '11111111-1111-4111-8111-111111111111', text }] })
const tell = (say: Record<string, string>) => { process.env.FAKE_SAY = JSON.stringify(Object.fromEntries(Object.entries(say).map(([k, repo]) => [k, `Понял.\n[[репозиторий: ${repo}]]`]))) }
const board = async (id: string) => {
  await put('projects', { id, orgId: 'o1', name: id, key: id.toUpperCase(), createdAt: 0 })
  await put('flows', { ...app.store.get('flows', 'f-p2')!, id: `f-${id}`, projectId: id })
}
/** A task that stops at a question or a refusal. */
const stuck = async (id: string, projectId: string, more: Record<string, unknown>) => {
  await put('tasks', { id, projectId, flowId: `f-${projectId}`, key: ++n, title: 'Задача', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1, ...more })
  const end = Date.now() + 15_000
  while (task(id).state !== 'waiting') { if (Date.now() > end) throw new Error('not waiting: ' + JSON.stringify(task(id))); await new Promise(r => setTimeout(r, 50)) }
  return task(id).comments.at(-1).text as string
}
const run = async (id: string, projectId: string, more = {}) => {
  await put('tasks', { id, projectId, flowId: `f-${projectId}`, key: ++n, title: 'Задача', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1, ...more })
  const end = Date.now() + 15_000
  while ((app.store.get('tasks', id) as any).stepId !== 'done') { if (Date.now() > end) throw new Error(JSON.stringify(app.store.get('tasks', id))); await new Promise(r => setTimeout(r, 50)) }
}

before(async () => {
  Object.assign(process.env, env)
  await app.listen()
  await req('/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' })
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 })
  app.store.put('subscriptions', { id: 's1', orgId: 'o1', name: 'Max', provider: 'anthropic', kind: 'plan', models: [], configDir: dir, createdAt: 1 }, 'o1', 'test')
  await put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', createdAt: 0 })
  for (const [id, repo] of [['p1', 'https://git.test/app'], ['p2', origin]]) {
    await put('projects', { id, orgId: 'o1', name: id, key: id.toUpperCase(), createdAt: 0 })
    past(`past-${id}`, id, repo)
    await put('flows', { id: `f-${id}`, projectId: id, name: 'Разработка', color: '#000', updatedAt: 0,
      nodes: [{ id: 'in', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }],
      edges: [{ id: 'e1', source: 'in', target: 'work' }, { id: 'e2', source: 'work', target: 'done' }] })
  }
})
after(async () => { for (const k of Object.keys(env)) delete process.env[k]; await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('workspace: the second task of a cloned project starts from the main of today, not of the clone', async () => {
  await run('w1', 'p1')
  commit(origin, 'a.txt', '2')
  await run('w2', 'p1')
  assert.equal(readFileSync(join(data, 'worktrees', 'w2', 'a.txt'), 'utf8'), '2')
})

test('workspace: a task that has its own checkout from before the repository was named stays in it', async () => {
  const own = join(data, 'workspaces', 'p2', String(n + 1))
  mkdirSync(join(own, '..'), { recursive: true })
  git(origin, 'worktree', 'add', '-q', '-b', 'task/own', own)
  await run('w3', 'p2')
  assert.ok(!existsSync(join(data, 'worktrees', 'w3')))
})

test('workspace: two tasks of one board in two repositories work at once, each in its own worktree and branch', async () => {
  const other = join(dir, 'other'); mkdirSync(other); git(other, 'init', '-q', '-b', 'main'); commit(other, 'b.txt', 'b')
  await board('p4'); past('past-p4', 'p4', origin); past('past-p4b', 'p4', other); past('past-p4c', 'p4', origin)
  const heads = [git(origin, 'rev-parse', 'main'), git(other, 'rev-parse', 'main')]
  // the second one's text is about the other code: its agent says so before any edit
  tell({ 'это про ЕСИМ': other }); process.env.FAKE_SLEEP = '800'
  let together = false
  const watch = setInterval(() => { together ||= task('r1')?.state === 'running' && task('r2')?.state === 'running' }, 20)
  try { await Promise.all([run('r1', 'p4', { description: 'обычная' }), run('r2', 'p4', { description: 'это про ЕСИМ' })]) } finally { clearInterval(watch); delete process.env.FAKE_SAY; delete process.env.FAKE_SLEEP }
  assert.ok(together, 'both were at work at the same time')
  const at = (id: string) => runs(id).at(-1).config.environment as string
  assert.ok(existsSync(join(at('r1'), 'a.txt')) && existsSync(join(at('r2'), 'b.txt')))
  assert.match(git(at('r1'), 'branch', '--show-current'), /^sdlc\/p4-/); assert.notEqual(git(at('r1'), 'branch', '--show-current'), git(at('r2'), 'branch', '--show-current'))
  assert.deepEqual([task('r1').repo, task('r1').repoBy, task('r2').repo, task('r2').repoBy], [origin, undefined, other, 'dev'])
  assert.equal(task('past-p4').repo, origin, 'the rest of the board stays in its code')
  assert.equal(runs('r1').length, 1, 'the usual code costs no second start'); assert.equal(runs('r2').length, 2)
  assert.match(said(runs('r2')[0]), new RegExp(`взят по умолчанию.*${other}`)); assert.doesNotMatch(said(runs('r2')[1]), /по умолчанию/)
  commit(at('r2'), 'b.txt', 'mine'); assert.deepEqual([git(origin, 'rev-parse', 'main'), git(other, 'rev-parse', 'main')], heads)
  // a subtask is about its parent's code, whatever the board's usual one is
  await run('r3', 'p4', { parentId: 'r2' }); assert.equal(task('r3').repo, other)
})

test('workspace: a board without code: the agent asks or names it, the server makes the checkout, the next task begins there', async () => {
  await board('p3')
  await run('w4', 'p3')
  assert.match(said(runs('w4')[0]), /Код задачи ещё не известен/); assert.match(said(runs('w4')[0]), /Код других задач: .*origin/); assert.equal(task('w4').repo, undefined)
  // two fit: a question, the person's answer, and the step goes on in the named one
  const other = join(dir, 'other')
  process.env.FAKE_SAY = JSON.stringify({ 'непонятно где': 'Это origin или other?\n[[жду ответа]]', 'в other': `Понял.\n[[репозиторий: ${other}]]` })
  try {
    assert.match(await stuck('w5', 'p3', { description: 'непонятно где' }), /или other/); assert.equal(task('w5').repo, undefined)
    app.store.patch('tasks', 'w5', { comments: [...task('w5').comments, { ...person('в other').comments[0], at: Date.now() }] }, 'c1')
    const end = Date.now() + 15_000
    while (task('w5').stepId !== 'done') { if (Date.now() > end) throw new Error(JSON.stringify(task('w5'))); await new Promise(r => setTimeout(r, 50)) }
  } finally { delete process.env.FAKE_SAY }
  assert.equal(task('w5').repo, other); assert.ok(existsSync(join(runs('w5').at(-1).config.environment, 'b.txt')))
  await run('w6', 'p3'); assert.equal(task('w6').repo, other); assert.equal(runs('w6').length, 1)
})

test('workspace: an agent changes the code by itself only before its first edit; a stranger\'s text not to new code; a person\'s word does', async () => {
  const other = join(dir, 'other'), fresh = join(dir, 'fresh'); mkdirSync(fresh); git(fresh, 'init', '-q', '-b', 'main'); commit(fresh, 'f.txt', 'f')
  await board('p5'); past('past-p5', 'p5', origin)
  try {
    // edits are there already: the task was started, its worktree has a commit, and it runs again
    await run('q1', 'p5'); const at = runs('q1')[0].config.environment; commit(at, 'a.txt', 'mine')
    tell({ 'перешла на шаг': other })
    assert.match(await stuck('q1', 'p5', {}), /меняет только человек/); assert.equal(task('q1').repo, origin)
    tell({ 'новый код': fresh })
    const f5 = app.store.get('flows', 'f-p5') as any   // a person vouched for what comes by this card: its agents have files
    app.store.put('flows', { ...f5, nodes: f5.nodes.map((x: any) => x.id === 'in' ? { ...x, data: { ...x.data, channel: 'webhook', trusted: true } } : x) }, 'o1', 'test')
    app.store.put('tasks', { id: 'q2', projectId: 'p5', flowId: 'f-p5', key: ++n, title: 'Извне', description: 'новый код', stepId: 'work', state: 'queued', priority: 'normal', createdAt: 1, source: { channel: 'webhook', trigger: 'f-p5:in' } }, 'o1', 'test')
    const end = Date.now() + 15_000
    while (task('q2').state !== 'waiting') { if (Date.now() > end) throw new Error('not waiting'); await new Promise(r => setTimeout(r, 50)) }
    assert.match(task('q2').comments.at(-1).text, /пришла извне/); assert.equal(task('q2').repo, origin)
    // another organization's code, then a folder that is not there: the question stays with the person
    past('alien', 'px', fresh, 'ox')
    assert.match(await stuck('q3', 'p5', { description: 'новый код' }), /другая организация/)
    app.store.delete('tasks', 'alien', 'test')
    past('alien2', 'px', 'https://github.com/acme/app', 'ox')
    for (const same of ['https://github.com/acme/app.git', 'git@github.com:Acme/app.git', 'https://github.com/acme/app/']) assert.ok(othersRepo(app.store, same, 'o1'), same)
    app.store.delete('tasks', 'alien2', 'test')
    tell({ 'нет такого': join(dir, 'nowhere') })
    assert.match(await stuck('q4', 'p5', person('нет такого')), /На сервере нет папки/)
    tell({ 'новый код': fresh }); await run('q5', 'p5', person('новый код'))
    assert.deepEqual([task('q5').repo, task('q5').repoNot, runs('q5').length], [fresh, [origin], 2])
    assert.ok(existsSync(join(runs('q5')[0].config.environment, 'a.txt')), 'the first worktree stays')
    assert.doesNotMatch(JSON.stringify(task('q5').comments), /\[\[репо/)
  } finally { delete process.env.FAKE_SAY }
})

test('workspace: what a person chooses: known code only, not under a working agent; what they refused is not taken again', async () => {
  const other = join(dir, 'other'), op = (id: string, change: Record<string, unknown>) => fetch(`http://127.0.0.1:${port}/api/ops`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: JSON.stringify({ client: 'c1', ops: [{ table: 'tasks', op: 'patch', id, ...change }] }) }).then(async r => ({ status: r.status, text: await r.text() }))
  await board('p6'); past('past-p6', 'p6', origin); await run('h1', 'p6')
  assert.match((await op('h1', { changes: { repo: '/etc' } })).text, /ещё не работали/); assert.equal(task('h1').repo, origin)
  await op('h1', { changes: { repo: other, repoBy: 'x' } })
  assert.equal(task('h1').repo, other); assert.match(task('h1').repoBy, /^[0-9a-f-]{36}$/); assert.match(task('h1').log.at(-1).text, /^Код задачи: /)
  app.store.patch('tasks', 'h1', { agentRun: { step: 'work', status: 'running' } }, 'test')
  assert.match((await op('h1', { changes: { repo: origin } })).text, /остановите/); assert.equal(task('h1').repo, other)
  app.store.patch('tasks', 'h1', { agentRun: undefined }, 'test')
  await op('h1', { unset: ['repo'] }); assert.deepEqual([task('h1').repo, task('h1').repoNot], [undefined, [origin, other]])
  await put('tasks', { ...task('h1'), stepId: 'work', repoNot: undefined })
  const end = Date.now() + 15_000; while (task('h1').stepId !== 'done') { if (Date.now() > end) throw new Error('late'); await new Promise(r => setTimeout(r, 50)) }
  assert.equal(task('h1').repo, undefined); assert.match(said(runs('h1').at(-1)), /это не /)
})

test('workspace: two tasks of one new address share its clone; one number on two boards of a repository is two branches', async () => {
  const second = join(dir, 'second'); mkdirSync(second); git(second, 'init', '-q', '-b', 'main'); commit(second, 'c.txt', 'c')
  Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: `url.${second}.insteadOf`, GIT_CONFIG_VALUE_1: 'https://git.test/second' })
  try {
    await board('p7'); past('past-p7', 'p7', 'https://git.test/second')
    await Promise.all([run('v1', 'p7'), run('v2', 'p7')])
    for (const id of ['v1', 'v2']) assert.ok(existsSync(join(data, 'worktrees', id, 'c.txt')))
  } finally { process.env.GIT_CONFIG_COUNT = '1'; delete process.env.GIT_CONFIG_KEY_1; delete process.env.GIT_CONFIG_VALUE_1 }
  for (const id of ['p8', 'p9']) { await board(id); await put('projects', { ...app.store.get('projects', id)!, key: 'SAME' }); past(`past-${id}`, id, origin) }
  await run('s1', 'p8', { key: 900 }); await run('s2', 'p9', { key: 900 })
  const branch = (id: string) => git(join(data, 'worktrees', id), 'branch', '--show-current')
  assert.deepEqual([branch('s1'), branch('s2')], ['sdlc/same-900', 'sdlc/same-900-s2'])
})

test('moveRepos: the project\'s code becomes its tasks\', once; a begun one goes on in its worktree', async () => {
  await board('p10'); past('past-p10', 'p10', origin); await run('m1', 'p10')
  for (const id of ['past-p10', 'm1']) app.store.patch('tasks', id, { repo: undefined }, 'test')
  app.store.put('tasks', { id: 'm2', projectId: 'p10', flowId: 'f-p10', key: 902, title: 'x', stepId: 'in', state: 'queued', createdAt: 1, repo: join(dir, 'other') }, 'o1', 'test')
  app.store.put('tasks', { id: 'm3', projectId: 'p10', flowId: 'f-p10', key: 903, title: 'x', stepId: 'in', state: 'queued', createdAt: 1 }, 'o1', 'test')
  app.store.patch('projects', 'p10', { repo: origin, repoNot: ['/x'] }, 'test')
  assert.equal(moveRepos(app.store).length, 1); assert.deepEqual(moveRepos(app.store), [])
  assert.deepEqual(['past-p10', 'm1', 'm2', 'm3'].map(id => task(id).repo), [origin, origin, join(dir, 'other'), origin])
  assert.deepEqual([task('m1').repoNot, task('m3').repoNot], [undefined, ['/x']])
  const p = app.store.get('projects', 'p10')!; assert.ok(!('repo' in p) && !('repoNot' in p))
  await put('projects', { ...p, repo: '/old/tab' }); assert.ok(!('repo' in app.store.get('projects', 'p10')!))
  await put('tasks', { ...task('m1'), stepId: 'work' })
  const end = Date.now() + 15_000; while (task('m1').stepId !== 'done') { if (Date.now() > end) throw new Error('late'); await new Promise(r => setTimeout(r, 50)) }
  assert.deepEqual([...new Set(runs('m1').map(r => r.config.environment))], [join(data, 'worktrees', 'm1')])
})

test('sameRepo: one repository under its folder and its addresses; reposNamed: folders with that name', async () => {
  const a = join(dir, 'near', 'my-shop'); mkdirSync(a, { recursive: true }); git(a, 'init', '-q'); git(a, 'remote', 'add', 'origin', 'git@github.com:me/shop.git')
  for (const u of ['https://github.com/me/shop', 'ssh://git@github.com/me/Shop.git', a]) assert.ok(await sameRepo(a, u), u)
  assert.ok(!await sameRepo(a, 'https://github.com/me/shop2')); assert.ok(!await sameRepo(a, origin))
  assert.deepEqual(reposNamed('Shop', dir), [a]); assert.deepEqual(reposNamed('nothing', dir), [])
})

test('sourceOf: a clone\'s address comes without its login; a folder the agent made inside its own counts', async () => {
  const box = join(dir, 'box'), clone = join(box, 'app')
  mkdirSync(clone, { recursive: true }); git(clone, 'init', '-q')
  assert.equal(checkoutIn(box), clone)
  git(clone, 'remote', 'add', 'origin', 'https://me:token@git.test/app')
  assert.equal(await sourceOf(clone), 'https://git.test/app')
})

test('gitRoots: what a commit in a worktree writes, not another branch, hooks, config or another worktree', () => {
  const repo = join(dir, 'roots'), a = join(dir, 'roots-a'), b = join(dir, 'roots-b'), f = join(dir, 'roots-f'), g = join(repo, '.git')
  mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main'); commit(repo, 'a.txt', '1')
  git(repo, 'worktree', 'add', '-q', '-b', 'sdlc/a/work', a); git(repo, 'worktree', 'add', '-q', '-b', 'sdlc/b', b); git(repo, 'worktree', 'add', '-q', '-b', 'feature', f)
  const open = (cwd: string, p: string) => gitRoots(cwd).some(r => join(g, p) === r || join(g, p).startsWith(r + '/'))
  for (const p of ['worktrees/roots-a/index.lock', 'objects/ab', 'refs/heads/sdlc/a/work.lock', 'logs/refs/heads/sdlc/a/work', 'refs/remotes/origin/main']) assert.ok(open(a, p), p)
  // a branch that shares its folder, packed or not, opens no branch at all
  git(repo, 'branch', 'sdlc/c'); git(repo, 'pack-refs', '--all')
  for (const cwd of [a, b, f]) for (const p of ['hooks/pre-commit', 'config', 'index', 'HEAD', 'packed-refs', 'refs/heads/main', 'logs/refs/heads/main', 'refs/heads/feature', 'refs/heads/sdlc/b', 'refs/heads/sdlc/c', 'logs/refs/heads/sdlc/b']) assert.ok(!open(cwd, p), `${cwd}: ${p}`)
  assert.ok(!open(a, 'worktrees/roots-b/index')); assert.ok(gitRoots(a).every(existsSync))
  assert.deepEqual(gitRoots(repo), [], 'the main checkout is not the agent\'s'); assert.deepEqual(gitRoots(tmpdir()), [])
})

test('workspace: Codex on «Авто» gets the task\'s branch in a folder of its own, its commits with it, once', async () => {
  process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url))
  await put('agents', { id: 'cx', orgId: 'o1', name: 'cod', engine: 'codex', model: 'gpt-5.5', createdAt: 0 })
  await board('p11'); past('past-p11', 'p11', origin); await run('c1', 'p11', { key: 950 })
  const at = join(data, 'worktrees', 'c1'), branch = () => git(at, 'branch', '--show-current'); assert.equal(branch(), 'sdlc/p11-950')
  commit(at, 'a.txt', 'mine'); const head = git(at, 'rev-parse', 'HEAD')
  const flow = app.store.get('flows', 'f-p11') as any
  await put('flows', { ...flow, nodes: flow.nodes.map((x: any) => x.id === 'work' ? { ...x, data: { ...x.data, agent: 'cod' } } : x) })
  for (let i = 0; i < 2; i++) await run('c1', 'p11', { ...task('c1'), stepId: 'work' })
  assert.deepEqual([branch(), git(at, 'rev-parse', 'HEAD')], ['sdlc/p11-950/work', head])
  assert.deepEqual(task('c1').log.map((l: any) => l.text).filter((x: string) => x.startsWith('Рабочая ветка')), ['Рабочая ветка sdlc/p11-950', 'Рабочая ветка sdlc/p11-950/work'])
  // another board's task with the same number: that name is a folder now
  await board('p12'); await put('projects', { ...app.store.get('projects', 'p12')!, key: 'P11' }); past('past-p12', 'p12', origin)
  await run('c2', 'p12', { key: 950 }); assert.equal(git(join(data, 'worktrees', 'c2'), 'branch', '--show-current'), 'sdlc/p11-950-c2')
})

test('a release for prod carries no docs: every one of them waits for this copy', { skip: !existsSync(fileURLToPath(new URL('../../.git', import.meta.url))) && 'no checkout' }, () => {
  const tar = execFileSync('git', ['archive', 'HEAD'], { cwd: fileURLToPath(new URL('../..', import.meta.url)), maxBuffer: 2 ** 30 })
  assert.ok(tar.length < 30e6, `${Math.round(tar.length / 1e6)} MB`)
  const files = execFileSync('tar', ['-t'], { input: tar, encoding: 'utf8' }).split('\n')
  assert.ok(files.includes('server/main.ts')); assert.deepEqual(files.filter(f => /^(docs|public\/iterations)/.test(f)), [])
})

// a copy is about 530 MB, and nobody removed those of finished tasks until the disk was full
test('workspace: a finished task loses its working copy and keeps its branch; unsaved work keeps the copy; opened again, the task goes on', async () => {
  const at = join(dir, 'copies'), code = join(dir, 'code'); mkdirSync(code); git(code, 'init', '-q', '-b', 'main'); commit(code, '.gitignore', 'node_modules\n')
  // git may be told not to speak of new files: the copy stays all the same
  git(code, 'config', 'status.showUntrackedFiles', 'no')
  const heard: string[] = [], open = (id: string) => existsSync(join(at, 'worktrees', id)), copy = (id: string) => join(at, 'worktrees', id)
  const until = async (f: () => unknown, what: string) => { const end = Date.now() + 40_000; while (!f()) { if (Date.now() > end) throw new Error(`timed out: ${what}\n${heard.join('\n')}`); await new Promise(r => setTimeout(r, 30)) } }
  const start = async (ms: string) => { process.env.SDLC_COPIES_MS = ms; const a = createApp({ dataDir: at, port: await freePort(), host: '127.0.0.1', maxRuns: 4, log: s => heard.push(s) }); await a.listen(); delete process.env.SDLC_COPIES_MS; return a }
  let own = await start('3600000')
  const doc = (id: string) => own.store.get('tasks', id) as any, step = (id: string, stepId: string) => own.store.patch('tasks', id, { stepId, state: 'queued' }, 'test')
  try {
    own.store.put('orgs', { id: 'o1', name: 'Org', createdAt: 0 }, 'o1', 'test'); own.store.put('projects', { id: 'p', orgId: 'o1', name: 'p', key: 'P', createdAt: 0 }, 'o1', 'test')
    own.store.put('subscriptions', { id: 's1', orgId: 'o1', name: 'Max', provider: 'anthropic', kind: 'plan', models: [], configDir: dir, createdAt: 1 }, 'o1', 'test')
    own.store.put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', subscriptionId: 's1', createdAt: 0 }, 'o1', 'test')
    own.store.put('flows', { id: 'f', projectId: 'p', name: 'f', color: '#000', updatedAt: 0, nodes: [{ id: 'work', data: { kind: 'step', title: 'Работа', agent: 'dev' } }, { id: 'wait', data: { kind: 'human', title: 'Человек' } }, { id: 'end', data: { kind: 'end', title: 'Завершено' } }], edges: [{ id: 'e', source: 'work', target: 'wait' }, { id: 'e2', source: 'wait', target: 'end' }] }, 'o1', 'test')
    const ids = ['clean', 'edited', 'fresh', 'loose', 'gone', 'gonedirty', 'here']
    for (const [i, id] of ids.entries()) own.store.put('tasks', { id, projectId: 'p', flowId: 'f', key: i + 1, title: id, repo: code, stepId: 'work', state: 'queued', priority: 'normal', createdAt: i }, 'o1', 'test')
    await until(() => ids.every(id => doc(id).stepId === 'wait'), 'all worked')
    for (const id of ids) commit(copy(id), `${id}.txt`, 'mine')
    mkdirSync(join(copy('clean'), 'node_modules')); writeFileSync(join(copy('clean'), 'node_modules', 'x'), 'x')   // what .gitignore names is no work
    git(copy('clean'), 'checkout', '-q', '-b', 'renamed')   // the agent went on in a branch of its own
    writeFileSync(join(copy('edited'), 'edited.txt'), 'more'); writeFileSync(join(copy('fresh'), 'new.txt'), 'new'); writeFileSync(join(copy('gonedirty'), 'new.txt'), 'new')
    git(copy('loose'), 'checkout', '-q', '--detach'); commit(copy('loose'), 'far.txt', 'nowhere else')
    // the only tasks of their repository, deleted just before a restart: nothing but the server's own note names it
    const alone = join(dir, 'code-alone'); mkdirSync(alone); git(alone, 'init', '-q', '-b', 'main'); commit(alone, 'a.txt', 'a')
    const last = ['last', 'lastdirty']
    for (const [i, id] of last.entries()) own.store.put('tasks', { id, projectId: 'p', flowId: 'f', key: 20 + i, title: id, repo: alone, stepId: 'work', state: 'queued', priority: 'normal', createdAt: 20 + i }, 'o1', 'test')
    await until(() => last.every(id => doc(id).stepId === 'wait'), 'the last ones worked')
    writeFileSync(join(copy('lastdirty'), 'new.txt'), 'new')
    for (const id of last) own.store.delete('tasks', id, 'test')
    mkdirSync(copy('stranger'))
    await own.close(true)
    own = await start('100')
    await until(() => !open('last'), 'the copy of a repository no task names any more')
    for (const id of ['clean', 'edited', 'fresh', 'loose']) step(id, 'end')
    for (const id of ['gone', 'gonedirty']) own.store.delete('tasks', id, 'test')
    await until(() => !open('clean') && !open('gone'), 'the finished and the deleted ones are gone')
    await until(() => ['edited', 'fresh', 'loose'].every(id => doc(id).log.at(-1).text.startsWith('Рабочая копия оставлена')), 'the reasons')
    await new Promise(r => setTimeout(r, 400))
    assert.deepEqual(ids.filter(open), ['edited', 'fresh', 'loose', 'gonedirty', 'here'])
    const why = (id: string) => doc(id).log.filter((l: any) => l.text.startsWith('Рабочая копия')).map((l: any) => l.text)
    assert.deepEqual([why('edited'), why('fresh'), why('loose')], [['Рабочая копия оставлена: есть несохранённые файлы'], ['Рабочая копия оставлена: есть несохранённые файлы'], ['Рабочая копия оставлена: есть коммиты вне веток']], 'said once')
    assert.equal(heard.filter(l => /copy gonedirty stays: there are unsaved files/.test(l)).length, 1)
    assert.ok(open('lastdirty') && open('stranger'))
    assert.equal(heard.filter(l => /copy lastdirty stays: there are unsaved files/.test(l)).length, 1)
    assert.equal(heard.filter(l => /copy stranger stays: its repository was not found/.test(l)).length, 1)
    assert.equal(git(code, 'show', 'sdlc/p-5:gone.txt'), 'mine', 'the branch of a deleted task stays')
    // opened again: the copy comes from the branch the work was left in, and stays while the task is open
    step('clean', 'work'); await until(() => doc('clean').stepId === 'wait', 'worked again')
    assert.equal(doc('clean').error, undefined); assert.equal(readFileSync(join(copy('clean'), 'clean.txt'), 'utf8'), 'mine'); assert.equal(git(copy('clean'), 'branch', '--show-current'), 'renamed')
    await new Promise(r => setTimeout(r, 400)); assert.ok(open('clean'))
    // saved: the copy that was kept goes too
    commit(copy('fresh'), 'new.txt', 'new'); await until(() => !open('fresh'), 'a saved one goes')
  } finally { await own.close(true) }
})

test('an agent ends the task from any step, its branch not merged; the steps nobody worked stay skipped', async () => {
  const code = join(dir, 'way'); mkdirSync(code); git(code, 'init', '-q', '-b', 'main'); commit(code, 'a.txt', '1')
  const step = (id: string, title: string, prompt: string) => ({ id, data: { kind: 'step', title, agent: 'dev', prompt } })
  await put('projects', { id: 'way', orgId: 'o1', name: 'way', key: 'WAY', createdAt: 0 }); past('past-way', 'way', code)
  const nodes = [{ id: 'in', data: { kind: 'trigger', title: 'Входящие' } }, step('work', 'В работе', 'сделай дело'), step('review', 'Ревью', 'проверь дело'), step('test', 'Тест', 'пройди дело'), step('ship', 'Выпуск', 'выпусти дело'), { id: 'done', data: { kind: 'end', title: 'Завершено' } }]
  await put('flows', { id: 'f-way', projectId: 'way', name: 'Разработка', color: '#000', updatedAt: 0, nodes: nodes.map((x, i) => ({ ...x, position: { x: i * 300, y: 0 } })), edges: nodes.slice(1).map((x, i) => ({ id: `e${i}`, source: nodes[i].id, target: x.id })) })
  process.env.FAKE_SH = JSON.stringify({ 'сделай дело': 'echo 2 > a.txt; git commit -qam two' })
  process.env.FAKE_SAY = JSON.stringify({ 'проверь дело': 'Годится.\n\n[[step: done]]' })
  try { await run('early', 'way') } finally { delete process.env.FAKE_SH; delete process.env.FAKE_SAY }
  assert.deepEqual(runs('early').map(r => r.stepId), ['work', 'review'])
  assert.equal(git(join(data, 'worktrees', 'early'), 'rev-list', '--count', 'main..HEAD'), '1', 'the work is not merged')
  // what the open task calls skipped (src/TaskSide.tsx): no time there and no run
  const { steps } = passed(task('early').spent, Date.now())
  assert.deepEqual(['work', 'review', 'test', 'ship'].filter(id => !steps[id] && !runs('early').some(r => r.stepId === id)), ['test', 'ship'])
})
