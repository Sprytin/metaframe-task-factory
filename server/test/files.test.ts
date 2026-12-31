import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { Files } from '../files.ts'
import { Store } from '../store.ts'
import { takeFileLines } from '../../src/cycle.ts'
import { freePort } from './port.ts'
import { mcpAnswer } from './mcp-answer.ts'

// files of tasks and comments: who may have them, how they are given out, what a run gets of them
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
process.env.SDLC_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-files-')), argsFile = join(dir, 'args.ndjson'), codexArgs = join(dir, 'codex-args')
process.env.FAKE_ARGS_FILE = argsFile; process.env.FAKE_CODEX_ARGS = codexArgs
const port = await freePort(), base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
type D = Record<string, any>
class Client {
  cookie = ''; id = ''
  fetch(method: string, path: string, body?: Buffer | string, headers: Record<string, string> = {}) { return fetch(base + path, { method, headers: { 'x-sdlc': '1', cookie: this.cookie, connection: 'close', ...headers }, body: body as never }) }
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const r = await this.fetch(method, path, body === undefined ? undefined : JSON.stringify(body)), set = r.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    return { status: r.status, body: await r.json() }
  }
  async signup(email: string) { const r = await this.req('POST', '/api/auth/signup', { email, name: email[0], password: 'long-enough-1' }); assert.equal(r.status, 200); this.id = r.body.user.id }
  put(table: string, doc: D) { return this.req('POST', '/api/ops', { client: 'c', ops: [{ table, op: 'put', id: doc.id, doc }] }) }
  patch(id: string, changes: D) { return this.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'tasks', op: 'patch', id, changes }] }) }
  async up(name: string, data: Buffer | string, org = 'o1') { const r = await this.fetch('POST', `/api/orgs/${org}/files?name=${encodeURIComponent(name)}`, data); return { status: r.status, body: await r.json() as any } }
}
const ann = new Client(), bob = new Client(), eve = new Client()
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const task = (id: string) => app.store.get('tasks', id) as D | undefined
const calls = () => existsSync(argsFile) ? readFileSync(argsFile, 'utf8').trim().split('\n').map(l => JSON.parse(l) as D) : []
const onDisk = () => readdirSync(join(dir, 'data', 'files'))
const until = async <T>(f: () => T, what: string): Promise<NonNullable<T>> => { const t = Date.now(); for (;;) { const v = f(); if (v) return v as NonNullable<T>; assert.ok(Date.now() - t < 10_000, what); await new Promise(r => setTimeout(r, 20)) } }
let key = 0
const add = (id: string, stepId: string, more: D = {}) => ann.put('tasks', { id, projectId: 'p1', flowId: 'f1', key: ++key, title: id, stepId, state: 'queued', priority: 'normal', createdAt: 1, ...more })
const idle = (id: string) => until(() => task(id) && !task(id)!.agentRun && task(id)!.stepId !== 'in', `${id} is worked`)

before(async () => {
  await app.listen(); await ann.signup('ann@example.com')
  await ann.put('orgs', { id: 'o1', name: 'Орг', createdAt: 0 }); await ann.put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  await ann.put('agents', { id: 'a1', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', createdAt: 0 })
  await ann.put('agents', { id: 'a2', orgId: 'o1', name: 'coder', engine: 'codex', model: 'gpt-5.5', createdAt: 0 })
  await ann.put('flows', { id: 'f1', projectId: 'p1', name: 'Ц', color: '#000', updatedAt: 0, nodes: [['in', 'trigger'], ['a', 'step', 'dev'], ['h', 'human'], ['b', 'step', 'dev'], ['c', 'step', 'coder'], ['done', 'end']].map(([id, kind, agent], i) => ({ id, position: { x: i * 300, y: 0 }, data: { kind, title: id.toUpperCase(), agent } })),
    edges: [['in', 'a'], ['a', 'h'], ['h', 'b'], ['b', 'done'], ['c', 'done']].map(([source, target]) => ({ id: source + target, source, target })) })
  app.auth.invite('o1', 'bob@example.com', 'member'); app.auth.invite('o3', 'eve@example.com', 'member')
  await bob.signup('bob@example.com'); await bob.req('POST', '/api/invites/accept', { orgId: 'o1' })
  await eve.signup('eve@example.com')
  await eve.put('orgs', { id: 'o2', name: 'Чужая', createdAt: 0 }); await eve.put('projects', { id: 'p2', orgId: 'o2', name: 'Чужой', createdAt: 0 }); await eve.put('flows', { id: 'f2', projectId: 'p2', name: 'Ц', nodes: [], edges: [], updatedAt: 0 })
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('a file is shown only when its bytes are a picture or a video; a page and an SVG are downloads, a name is never a path', async () => {
  const pic = await ann.up('../../etc/shot.png', PNG)
  assert.deepEqual({ ...pic.body, id: '' }, { id: '', name: 'shot.png', size: PNG.length, type: 'image/png', w: 1, h: 1 })
  const got = await ann.fetch('GET', `/api/files/${pic.body.id}`)
  assert.equal(got.headers.get('content-type'), 'image/png'); assert.match(got.headers.get('content-security-policy')!, /sandbox/); assert.ok(Buffer.from(await got.arrayBuffer()).equals(PNG))
  for (const [name, text] of [['x.png', '<html><script>alert(1)</script>'], ['x.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>']]) {
    const f = await ann.up(name, text), r = await ann.fetch('GET', `/api/files/${f.body.id}`)
    assert.equal(f.body.type, undefined); assert.equal(r.headers.get('content-type'), 'application/octet-stream'); assert.match(r.headers.get('content-disposition')!, /^attachment/); assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  }
  const part = await ann.fetch('GET', `/api/files/${pic.body.id}`, undefined, { range: 'bytes=1-3' })
  assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), `bytes 1-3/${PNG.length}`); assert.equal(await part.text(), 'PNG')
  assert.equal((await ann.up('empty', '')).status, 400); assert.throws(() => app.files.room('o1', 200_000_001), /200 МБ/)
  app.store.db.prepare(`INSERT INTO files (id, org_id, name, size, at) VALUES ('big', 'o1', 'x', 4999999999, ?)`).run(Date.now())
  assert.equal((await ann.up('more.txt', 'много')).status, 413, 'the organization is full'); app.store.db.exec(`DELETE FROM files WHERE id = 'big'`)
  assert.equal((await bob.fetch('GET', `/api/files/${pic.body.id}`)).status, 200)
})

test('another organization neither reads a file nor puts it into its task, and nobody sends one into an organization of others', async () => {
  const f = (await ann.up('секрет.txt', 'тайна')).body
  assert.equal((await eve.fetch('GET', `/api/files/${f.id}`)).status, 404); assert.equal((await fetch(`${base}/api/files/${f.id}`)).status, 401)
  assert.equal((await eve.up('x', 'x')).status, 403)
  await eve.put('tasks', { id: 'e1', projectId: 'p2', flowId: 'f2', key: 1, title: 'x', stepId: 'in', state: 'queued', files: [f], comments: [{ id: 'c1', at: 1, by: eve.id, text: 'x', files: [f] }] })
  assert.equal(task('e1')!.files, undefined); assert.equal(task('e1')!.comments[0].files, undefined)
  assert.equal(app.files.get(f.id, 'o2'), undefined)
  // of one's own organization, but of another task
  await add('k1', 'in', { files: [{ id: f.id, name: 'обман.png', type: 'text/html', size: 1 }] }); await add('k2', 'in', { files: [f] })
  assert.deepEqual(task('k1')!.files, [{ id: f.id, name: 'секрет.txt', size: 10 }], 'what is known of it is the server\'s'); assert.equal(task('k2')!.files, undefined)
})

test('a message\'s files are its author\'s to take off; with the task they go at once, taken off they go in a day', async () => {
  const a = (await ann.up('a.txt', 'a')).body, b = (await ann.up('b.txt', 'b')).body, loose = (await ann.up('l.txt', 'l')).body
  await add('m1', 'in', { files: [b], comments: [{ id: 'c1', at: 1, by: ann.id, text: '', files: [a] }] })
  await bob.patch('m1', { comments: [{ ...task('m1')!.comments[0], files: undefined }] }); assert.equal(task('m1')!.comments[0].files.length, 1)
  await ann.patch('m1', { comments: [{ ...task('m1')!.comments[0], files: undefined }] }); assert.equal(task('m1')!.comments[0].files, undefined)
  // a message that was only its file goes with it; nobody else takes it out
  const c = task('m1')!.comments[0]
  await bob.patch('m1', { comments: [{ ...c, gone: true }] }); assert.deepEqual(task('m1')!.comments.map((x: D) => [x.id, x.gone]), [['c1', undefined]])
  await ann.patch('m1', { comments: [{ ...c, gone: true }] }); assert.deepEqual(task('m1')!.comments, [])
  app.files.sweep(); assert.ok(onDisk().includes(a.id), 'not yet')
  app.files.sweep(Date.now() + 2 * 86_400_000)
  assert.ok(!onDisk().includes(a.id)); assert.ok(!onDisk().includes(loose.id)); assert.ok(onDisk().includes(b.id), 'the task still has it')
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'tasks', op: 'delete', id: 'm1' }] })
  assert.ok(!onDisk().includes(b.id)); assert.equal((await ann.fetch('GET', `/api/files/${b.id}`)).status, 404)
})

test('a run opens every file of its message and is given the pictures; a continued session gets the new ones and the folder', async () => {
  const shot = (await ann.up('мой снимок.png', PNG)).body, log = (await ann.up('log.txt', 'код 7419')).body, late = (await ann.up('late.png', PNG)).body
  await add('r1', 'a', { files: [shot, log] }); await until(() => task('r1')?.stepId === 'h', 'step A')
  const one = calls().at(-1)!
  assert.equal(one.pictures, 1); assert.deepEqual(one.opened, [PNG.toString('latin1').slice(0, 40), Buffer.from('код 7419').toString('latin1')])
  assert.match(one.prompt, /\[файл «мой снимок\.png», \d+ Б: \/\S+-мой_снимок\.png; картинка 1\]\n\[файл «log\.txt»/); assert.ok(!one.prompt.includes('\0'))
  await ann.patch('r1', { stepId: 'b', comments: [...task('r1')!.comments, { id: 'c9', at: Date.now(), by: ann.id, text: 'и вот', files: [late] }] })
  await until(() => task('r1')?.stepId === 'done', 'step B')
  const two = calls().at(-1)!
  assert.equal(two.resume, one.sid); assert.equal(two.pictures, 1, 'the old picture is in the session already'); assert.equal(two.opened.length, 1)
  assert.match(two.prompt, /и вот\n\[файл «late\.png»[^\n]*картинка 1\]/); assert.match(two.prompt, /Файлы задачи в этом запуске лежат здесь: \S+\/files/)
  assert.deepEqual(readdirSync(join(dir, 'data', 'runs')), [], 'the copies went with the run')
})

test('a file put on the description after the session read it comes with the changed text', async () => {
  const late = (await ann.up('late.png', PNG)).body
  await add('r1f', 'a', { description: 'Смотри' }); await until(() => task('r1f')?.stepId === 'h', 'step A')
  await ann.patch('r1f', { stepId: 'b', files: [late] }); await until(() => task('r1f')?.stepId === 'done', 'step B')
  const two = calls().at(-1)!
  assert.match(two.prompt, /^Название или описание задачи изменились[\s\S]*Смотри\n\[файл «late\.png»[^\n]*картинка 1\]\n\n---/); assert.equal(two.pictures, 1); assert.equal(two.opened.length, 1)
})

test('a file put on the description while the agent works: it is told, and the file is where the message says; the copy the agent has changed stays', async () => {
  const first = (await ann.up('first.txt', 'старое')).body, late = (await ann.up('late.txt', 'код 5120')).body, heard = join(dir, 'heard'), runs = join(dir, 'data', 'runs')
  Object.assign(process.env, { FAKE_SLEEP: '1500', FAKE_HEARD_FILE: heard })
  try {
    await add('r1w', 'a', { description: 'Смотри', files: [first] }); await until(() => task('r1w')?.state === 'running', 'at work'); await new Promise(r => setTimeout(r, 300))
    const laid = join(runs, readdirSync(runs)[0], 'files'); writeFileSync(join(laid, readdirSync(laid)[0]), 'правка агента')
    await ann.patch('r1w', { files: [first, late] }); await until(() => task('r1w')?.stepId === 'h', 'step A')
  } finally { delete process.env.FAKE_SLEEP; delete process.env.FAKE_HEARD_FILE }
  assert.deepEqual(readFileSync(heard, 'utf8').trim().split('\n').map(l => JSON.parse(l)), [['правка агента', 'код 5120'].map(x => Buffer.from(x).toString('latin1'))])
})

test('Codex gets the picture as a file before its prompt', async () => {
  const shot = (await ann.up('s.png', PNG)).body
  await add('x1', 'c', { files: [shot] }); await until(() => task('x1')?.stepId === 'done', 'the codex step')
  const { args } = JSON.parse(readFileSync(codexArgs, 'utf8')) as { args: string[] }
  assert.match(args[args.indexOf('-i') + 1], /\/picture-1\.png$/); assert.equal(args.at(-1), '--'); assert.ok(args.some(x => x.startsWith('sandbox_workspace_write.writable_roots=')))
})

test('a report brings the agent\'s files; one from outside its folders stays out, and the report says so', async () => {
  const secret = join(dir, 'secret.txt'); writeFileSync(secret, 'чужое')
  process.env.FAKE_FILES = JSON.stringify({ 'отчёт.txt': 'готово' })
  process.env.FAKE_SAY = JSON.stringify({ 'APP-': `Готово.\n\n[[файл: $SDLC_RUN_DIR/отчёт.txt]]\n[[файл: ${secret}]]\n[[файл: $SDLC_RUN_DIR/mcp.json]]` })
  try { await add('s1', 'a'); await idle('s1') } finally { delete process.env.FAKE_FILES; delete process.env.FAKE_SAY }
  const c = task('s1')!.comments.at(-1)
  assert.deepEqual(c.files.map((f: D) => f.name), ['отчёт.txt']); assert.equal(readFileSync(join(dir, 'data', 'files', c.files[0].id), 'utf8'), 'готово')
  assert.match(c.text, /^Готово\.\n\nФайл \S+secret\.txt не приложен: он не в папке задачи\.\n\nФайл \S+mcp\.json не приложен/)
  assert.deepEqual(takeFileLines('Пример:\n```\n[[файл: a]]\n```\n[[файл: `b c.png`]]'), { text: 'Пример:\n```\n[[файл: a]]\n```', paths: ['b c.png'] })
})

test('a continued session saves into the folder of its first run, gone by now: the file still comes, and that folder goes', async () => {
  await add('s2', 'a'); await until(() => task('s2')?.stepId === 'h', 'step A')
  const first = join(dir, 'data', 'runs', (app.store.all('runs') as D[]).find(r => r.taskId === 's2')!.id), video = join(first, 'salute.mp4')
  assert.ok(!existsSync(first), 'the first run\'s folder went with it')
  process.env.FAKE_FILES = JSON.stringify({ [video]: 'видео' })
  process.env.FAKE_SAY = JSON.stringify({ 'APP-': `Выбирай.\n\n[[файл: ${video}]]` })
  try { await ann.patch('s2', { stepId: 'b' }); await until(() => task('s2')?.stepId === 'done', 'step B') } finally { delete process.env.FAKE_FILES; delete process.env.FAKE_SAY }
  const c = task('s2')!.comments.at(-1)
  assert.equal(c.text, 'Выбирай.'); assert.deepEqual(c.files.map((f: D) => f.name), ['salute.mp4']); assert.ok(!existsSync(first), 'the folder it made again is gone')
})

test('a run that waits for answers gets a folder per call: a file saved into the second one comes with the third reply', async () => {
  const answer = async (text: string) => { const t = task('s3')!; await ann.put('tasks', { ...t, comments: [...t.comments, { id: text, by: ann.id, at: Date.now(), text }] }) }
  const run = () => (app.store.all('runs') as D[]).find(r => r.taskId === 's3')!
  process.env.FAKE_SAY = JSON.stringify({ 'APP-': 'Какой?\n\n[[жду ответа]]' })
  try {
    await add('s3', 'a'); await until(() => task('s3')?.state === 'waiting', 'the first question')
    await answer('Второй'); await until(() => task('s3')?.state === 'waiting' && run().dirs?.length, 'the second question')
    const second = join(dir, 'data', 'runs', run().dirs[0]), video = join(second, 'salute.mp4')
    assert.ok(!existsSync(second), 'the second call\'s folder went with it')
    process.env.FAKE_FILES = JSON.stringify({ [video]: 'видео' })
    process.env.FAKE_SAY = JSON.stringify({ 'Третий': `Выбирай.\n\n[[файл: ${video}]]` })
    await answer('Третий'); await until(() => task('s3')?.stepId === 'h', 'step A')
    assert.equal(run().dirs.length, 2); assert.ok(!existsSync(second), 'the folder it made again is gone')
  } finally { delete process.env.FAKE_FILES; delete process.env.FAKE_SAY }
  const c = task('s3')!.comments.at(-1)
  assert.equal(c.text, 'Выбирай.'); assert.deepEqual(c.files.map((f: D) => f.name), ['salute.mp4'])
})

test('a question of a report comes with its answers and the files they show, and waits for a person', async () => {
  process.env.FAKE_FILES = JSON.stringify({ 'a.txt': 'А', 'b.txt': 'Б', 'c.txt': 'В' })
  process.env.FAKE_SAY = JSON.stringify({ 'APP-': 'Готово.\n\n[[файл: $SDLC_RUN_DIR/a.txt]]\n[[файл: $SDLC_RUN_DIR/b.txt]]\n[[вопрос: Какой знак? | Клад (a.txt) | Кант (b.txt)* | Другой (нет.txt)]]\n[[вопрос+: Куда? | Сайт | Почта]]\n[[файл: $SDLC_RUN_DIR/c.txt]]\n[[файл: $SDLC_RUN_DIR/c.txt]]' })
  try { await add('q1', 'a'); await until(() => task('q1')?.comments?.length, 'q1 asks') } finally { delete process.env.FAKE_FILES; delete process.env.FAKE_SAY }
  await until(() => task('q1')!.state === 'waiting', 'q1 waits'); const t = task('q1')!, c = t.comments.at(-1), id = (name: string) => c.files.find((f: D) => f.name === name).id
  assert.equal(t.stepId, 'a'); assert.equal(c.files.length, 3)
  assert.deepEqual(c.ask, [{ text: 'Какой знак?', options: [{ text: 'Клад', file: id('a.txt') }, { text: 'Кант', good: true, file: id('b.txt') }, { text: 'Другой' }] },
    { text: 'Куда?', many: true, options: [{ text: 'Сайт' }, { text: 'Почта' }], files: [id('c.txt')] }])
  assert.equal(c.text, 'Готово.\n\n**Какой знак?**\n\nКлад · Кант · Другой\n\n**Куда?**\n\nСайт · Почта\n\nФайл нет.txt не приложен: его нет.')
})

test('a picture named only by an answer comes from the run\'s folder', async () => {
  process.env.FAKE_FILES = JSON.stringify({ 'b-left.png': 'Л', 'a-right.png': 'П' })
  process.env.FAKE_SAY = JSON.stringify({ 'APP-': 'Снял.\n\n[[вопрос: Где показывать? | Слева (b-left.png)* | Справа (a-right.png)]]' })
  try { await add('q2', 'a'); await until(() => task('q2')?.state === 'waiting', 'q2 waits') } finally { delete process.env.FAKE_FILES; delete process.env.FAKE_SAY }
  const c = task('q2')!.comments.at(-1), id = (name: string) => c.files.find((f: D) => f.name === name)?.id
  assert.deepEqual(c.ask, [{ text: 'Где показывать?', options: [{ text: 'Слева', good: true, file: id('b-left.png') }, { text: 'Справа', file: id('a-right.png') }] }])
  assert.ok(id('b-left.png') && id('a-right.png'))
})

test('a video and a moving GIF give frames, a run gets them and is told they are only frames', async t => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }) } catch { t.skip('no ffmpeg here'); return }
  const make = (name: string, ...args: string[]) => { const f = join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=2', ...args, f]); return readFileSync(f) }
  const mp4 = (await ann.up('клип.mp4', make('a.mp4', '-pix_fmt', 'yuv420p'))).body, gif = (await ann.up('a.gif', make('a.gif'))).body
  assert.deepEqual([mp4.type, mp4.frames, gif.type, gif.frames], ['video/mp4', 6, 'image/gif', 6])
  assert.equal((await ann.up('broken.mp4', Buffer.concat([Buffer.from('\0\0\0\x18ftypisom', 'latin1'), Buffer.alloc(99)]))).body.frames, undefined, 'a broken one is still a file')
  await add('v1', 'a', { files: [mp4] }); await until(() => task('v1')?.stepId === 'h', 'the step')
  assert.equal(calls().at(-1)!.pictures, 6); assert.match(calls().at(-1)!.prompt, /клип\.mp4.*только кадры, картинки 1–6 — они взяты равномерно за все 2\.0 с, без звука/)
  await ann.req('POST', '/api/ops', { client: 'c', ops: [{ table: 'tasks', op: 'delete', id: 'v1' }] }); assert.ok(!onDisk().some(f => f.startsWith(mp4.id)), 'the frames go too')
})

test('a stranger\'s video: ffmpeg sees that one file and nothing else of the data; a server for many without bwrap does not run it', async t => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }) } catch { t.skip('no ffmpeg here'); return }
  const film = join(dir, 's.mp4'), bin = join(dir, 'bin'), ran = join(dir, 'ran'), path = process.env.PATH
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=2', '-pix_fmt', 'yuv420p', film])
  const give = async (name: string, shared: boolean) => { const store = new Store(join(dir, `${name}.db`)), files = new Files(store, join(dir, name), shared); try { return await files.add('o1', 'u', 'a.mp4', createReadStream(film)) } finally { files.close(); store.close() } }
  // programs that only write down how they were called: bwrap is broken, then there is one
  mkdirSync(bin)
  const fake = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${ran}'\n${body}\n`, { mode: 0o755 })
  const log = () => existsSync(ran) ? readFileSync(ran, 'utf8') : ''
  fake('bwrap', 'exit 1'); fake('ffmpeg', 'exit 1'); fake('ffprobe', 'exit 1')
  process.env.PATH = `${bin}:${path}`
  try {
    const f = await give('many', true)
    assert.deepEqual([f.type, f.frames], ['video/mp4', undefined], 'still a file'); assert.doesNotMatch(log(), /^ff/m)
    await give('own', false); assert.match(log(), /^ffprobe/m, 'one\'s own server goes on without walls')
    rmSync(ran); fake('bwrap', 'exit 0'); await give('walled', true)
    const calls = log().trim().split('\n'); assert.ok(calls.length > 1)
    for (const c of calls) { assert.match(c, /^bwrap /); assert.doesNotMatch(c, / --bind /); assert.ok(!c.replace(/ --ro-bind \S+\/walled\/files\/[0-9a-f]{24} \/in /, ' ').includes(dir), c) }
  } finally { process.env.PATH = path }
})

test('MCP from outside: a file goes by its one-time address, into a task, and is opened again; another organization\'s token gets nothing', async () => {
  const token = async (who: Client, orgId: string) => (await who.req('POST', '/api/tokens', { orgId, name: 'Помощник', scope: 'work' })).body.token as string
  const call = async (tok: string, name: string, args: D = {}) => (await mcpAnswer(await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))).result as { isError?: boolean; content: D[] }
  const mine = await token(ann, 'o1'), theirs = await token(eve, 'o2')
  const url = /http\S+\/api\/files\/upload\/\S+/.exec((await call(mine, 'file_upload')).content[0].text)![0]
  const up = await fetch(`${url}${encodeURIComponent('схема.png')}`, { method: 'PUT', body: PNG }), file = await up.json() as D
  assert.equal(file.name, 'схема.png'); assert.equal((await fetch(url, { method: 'PUT', body: PNG })).status, 404, 'one address, one file')
  const refused = await call(mine, 'task_create', { title: 'Нет такого', files: ['0'.repeat(24)] }); assert.ok(refused.isError); assert.match(refused.content[0].text, /file_upload/)
  const made = await call(mine, 'task_create', { title: 'Снаружи', files: [file.id] }); assert.ok(!made.isError, made.content[0].text)
  const seen = (await call(mine, 'task_get', { task: /APP-\d+/.exec(made.content[0].text)![0] })).content[0].text; assert.ok(seen.includes(file.id) && seen.includes('схема.png'))
  const got = await call(mine, 'file_get', { file: file.id })
  assert.deepEqual([got.content[1].type, got.content[1].mimeType, got.content[1].data], ['image', 'image/png', PNG.toString('base64')])
  const down = await fetch(/http\S+\/api\/files\/ticket\/\S+/.exec(got.content[0].text)![0]); assert.ok(Buffer.from(await down.arrayBuffer()).equals(PNG))
  const no = await call(theirs, 'file_get', { file: file.id }); assert.ok(no.isError); assert.equal(no.content.length, 1)
})
