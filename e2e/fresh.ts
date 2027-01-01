/**
 * A stranger's first hour, from nothing: the last commit is set up in clean containers by the commands of README.md and
 * docs/setup.md themselves, so a page that lies fails here. Debian and Fedora with no git, Node or Claude: the one command, what it says when something
 * is missing, the page, the first account, the team, a sign-in made in the program itself that the page notices, the ready cycle, the first task on a git repository through every
 * step to its merge into main, its result, shown once and accepted, and its history; no screen of it has a Russian word;
 * then stop, a taken port, start, update, and everything is still there; then removal. Beside them the server's way, Docker.
 * The engine is server/test/fake-claude.mjs: no login, no cost. Needs Docker with buildx, and Chromium for Playwright.
 * The one thing replaced is the network address of our own code: the repository here stands for GitHub's.
 * Run: npm run e2e:fresh            (FRESH_SHOTS=<folder> keeps the pictures; `-- debian`, `-- fedora` or `-- docker` walks one way)
 *      npm run e2e:fresh -- here    this computer instead of a container, in a home folder of its own (GitHub's check, .github/workflows/check.yml: the
 *                                   only way to try a Mac)
 *      npm run e2e:fresh -- real    a real agent (haiku, under a dollar) and a real bug instead: no container, install.sh of a clean clone here with a
 *                                   data folder of its own, on the Claude login of whoever runs it
 */
import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { chromium, type Browser } from 'playwright'
import { orderedSteps } from '../src/steps.ts'

const here = new URL('..', import.meta.url).pathname
const IMAGES = { debian: 'debian:bookworm-slim', fedora: 'fedora:43' }, MODEL = 'claude-haiku-5-5'
// whatever headless Chromium of Playwright is here, as in the other walks
const cache = join(homedir(), '.cache/ms-playwright'), shell = existsSync(cache) ? readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().at(-1) : undefined
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? (shell && join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell')) })
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-fresh-'))), id = tmp.slice(-6).toLowerCase()
const src = join(tmp, 'src'), shots = process.env.FRESH_SHOTS ?? join(tmp, 'shots')
const exec = promisify(execFile), t0 = Date.now()
const run = (cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) => exec(cmd, args, { maxBuffer: 1 << 26, ...o })
const undo: Array<() => unknown> = []

const free = () => new Promise<number>(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => r(port)) }) })
async function until<T>(what: string, f: () => Promise<T | undefined | false>, ms: number): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 300))) { const x = await f(); if (x) return x }
  throw new Error(`waited ${ms / 1000} s in vain: ${what}`)
}
const opens = (url: string) => until(`${url} opens`, () => fetch(url).then(r => r.ok, () => false), 20_000)

/** The commands of the first ```sh block after a heading of a page, without their comments. */
function commands(page: string, heading: string): string[] {
  const text = readFileSync(join(src, page), 'utf8'), at = text.indexOf(`\n${heading}\n`)
  assert.ok(at >= 0, `${page} has no «${heading}»`)
  const block = /```sh\n([\s\S]*?)```/.exec(text.slice(at))
  assert.ok(block, `no commands under «${heading}»`)
  return block[1].split('\n').map(l => l.replace(/\s+#.*/, '').trim()).filter(Boolean)
}

/** Longer than the line a question takes, and asking nothing: the person who accepts it reads it whole, and once. */
const RESULT = 'hello.txt is there and says hello. It is merged into main, and nothing else has changed. '.repeat(4).trim()
/** What the fake engine is told: the project manager puts the task on the repository, the agent commits, the release
 * merges into the main checkout and asks the person to look. */
const fake = (repo: string, sign: string) => ({
  FAKE_SIGN: sign,   // where the stand-in keeps its own sign-in
  SDLC_USAGE: 'off', SDLC_MODELS: 'off', SDLC_VOICE: 'off', SDLC_PASS_ENV: 'FAKE_', FAKE_PM_FILE: '/tmp/pm.jsonl', FAKE_PM_SAY: 'On it.',
  FAKE_PM: JSON.stringify([['task_create', { title: 'Add hello.txt', repo, start: true }]]), FAKE_SAY: JSON.stringify({ '': 'Fine.', hello: 'hello.txt is there', 'Step “Release”.': `${RESULT}\n\nNothing to show.\n\n[[step: look]]` }),
  FAKE_SH: JSON.stringify({
    'Step “In progress”.': 'echo hello > hello.txt; git add hello.txt; git commit -qm hello',
    'Step “Release”.': 'git -C "$(git rev-parse --path-format=absolute --git-common-dir)/.." merge -q "$(git branch --show-current)"',
  }),
})

type Row = Record<string, any>
type Scheme = { nodes: Array<{ id: string; position: { x: number; y: number }; data: { kind: string; agent?: string; disabled?: boolean } }>; edges: Array<{ source: string; target: string }> }
type Way = { name: string; url: string; repo: string; say: (s: string) => void; real?: boolean; landed: () => Promise<unknown>
  /** The command of the row «Claude Code» in a person's own terminal; without it the page opens one. */
  signIn?: (command: string) => Promise<unknown>
}
/** The browser part, by the words a person sees; `again` restarts the server the way a person would. */
async function walk(browser: Browser, { name, url, repo, say, real, landed, signIn }: Way, again: () => Promise<unknown>): Promise<Row> {
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(15_000)
  let n = 0
  // every screen kept is in English: what is written on it, and what its fields and buttons are called
  const shot = async (what: string) => {
    await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${name}-${++n}-${what}.png`) })
    const said = await page.evaluate(() => [document.title, ...document.body.innerText.split('\n'), ...['placeholder', 'title', 'aria-label', 'alt'].flatMap(a => [...document.querySelectorAll(`[${a}]`)].map(e => e.getAttribute(a)!))])
    assert.deepEqual([...new Set(said.filter(s => /[а-яё]/i.test(s)))], [], `Russian on the screen «${what}»`)
  }
  const press = (what: string) => page.getByRole('button', { name: what, exact: true }).first().click()
  const api = async (path: string, data?: unknown) => {
    const r = data ? await page.request.post(url + path, { headers: { 'x-sdlc': '1' }, data }) : await page.request.get(url + path)
    assert.ok(r.ok(), `${path}: ${r.status()} ${await r.text()}`)
    return await r.json()
  }
  const tables = async () => (await api('/api/snapshot')).tables as Record<string, Row[]>
  try {
    // a studio of one's own: the product's name, and no pages of a service kept for others
    await page.goto(`${url}/terms`); await page.waitForURL(`${url}/`)
    assert.equal(await page.title(), 'Metaframe Task Factory')
    await page.getByPlaceholder('Name').fill('Sam Newbie')
    await page.getByPlaceholder('Email').fill('sam@example.com')
    await page.getByPlaceholder(/^Password/).fill('correct horse 7')
    assert.equal(await page.locator('a[href="/terms"], a[href="/privacy"]').count(), 0)
    await shot('account'); await press('Create account')
    await page.getByText('What shall we call your team?').waitFor()
    await shot('team'); await press('Continue')
    // the page has no sign-in of its own: it says what the program answers, and sees a sign-in made beside it
    await page.getByText('Agents work through Claude Code and Codex on this computer.').waitFor()
    const row = page.getByRole('group', { name: 'Claude Code' })
    if (!real) {
      await row.getByText('Sign-in needed').waitFor(); await shot('models')
      if (signIn) { const command = await row.locator('[data-command]').innerText(); say(command); await signIn(command) }
      else await row.getByRole('button', { name: 'Open terminal' }).click()   // the page is open on this very computer
    }
    await row.getByText('Ready to work').waitFor(); await shot('signed-in')
    const sub = await until('the account of the program', async () => (await tables()).subscriptions[0], 15_000)
    assert.deepEqual([sub.own, sub.configDir], [true, undefined])
    await press('Continue')
    await page.getByText('Agents work on this computer').waitFor()
    await shot('where'); await press('Next')
    await shot('cycle'); await press('Take a ready-made cycle')
    await press('Skip')
    if (real) {
      const agents = await until('the agents of the cycle', async () => { const a = (await tables()).agents; return a.length > 3 && a }, 15_000)
      await api('/api/ops', { client: 'fresh', ops: agents.map(a => ({ table: 'agents', op: 'patch', id: a.id, changes: { model: MODEL, engine: 'claude-code', thinking: 'low', budgetUsd: 0.3 } })) })
    }
    await page.getByText('What should be done first?').waitFor()
    await page.locator('textarea').fill(real ? `In ${repo} the cart shows a wrong total: two items of 10 and 5 give -15 instead of 15. Fix it.` : `In ${repo} add hello.txt that says hello. Commit it, nothing else.`)
    await shot('first-task'); await page.keyboard.press('Enter')
    say('the first task is given')
    const task = await until('the task is done', async () => {
      const t = (await tables()).tasks[0]
      assert.notEqual(t?.state, 'failed', JSON.stringify(t))
      return ['done', 'look'].includes(t?.stepId) && t
    }, real ? 1_200_000 : 60_000)
    if (real) for (const c of task.comments ?? []) say(`${c.by}: ${c.text}`)   // what a real model made of the steps' words is read by eye
    const missed = inOrder(await tables(), task, say, real)
    await landed().then(() => say('the work is in main'), e => { if (!missed.length) throw e; say(`warning: the work is not in main: ${e.message}`) })
    if (!real) await page.getByText('hello.txt is there').first().waitFor()
    if (!real) {
      const card = await page.locator('[data-now=ask]').innerText()
      assert.equal(card.split('hello.txt is there').length - 1, 4, `the result is not there just once: ${card}`)
    }
    await shot('result')
    for (const tab of ['Audit', 'History']) { await page.getByRole('button', { name: tab, exact: true }).click(); await shot(tab.toLowerCase()) }
    if (!real) { await press('Accept'); await until('the task is accepted', async () => (await tables()).tasks[0]?.stepId === 'done', 15_000) }
    say(`the agents are done with task ${task.key}`)
    await again()
    await page.reload()
    await page.getByText(task.title).filter({ visible: true }).first().waitFor()
    assert.equal((await tables()).tasks[0]?.id, task.id)
    await shot('after-restart')
    say('restarted, everything is there')
    return task
  } catch (e) { await page.screenshot({ path: join(shots, `${name}-failed.png`) }).catch(() => {}); throw e } finally { await page.close() }
}

/** Every step of the cycle that has an agent was worked, the first time in the order they stand in. A real agent may choose
 * another way: that is only said. Returns the steps it skipped. */
function inOrder({ flows, runs }: Record<string, Row[]>, task: Row, say: (s: string) => void, real?: boolean): string[] {
  const flow = flows.find(f => f.id === task.flowId)!, steps = orderedSteps(flow as unknown as Scheme).filter(n => n.data.kind === 'step' && n.data.agent && !n.data.disabled).map(n => n.id)
  const went = runs.filter(r => r.taskId === task.id && !r.call).sort((a, b) => a.startedAt - b.startedAt).map(r => String(r.stepId))
  say(`the way: ${[...went, task.stepId].join(' → ')}`)
  assert.ok(steps.length > 2, `the ready cycle has its steps: ${steps}`)
  const missed = steps.filter(s => !went.includes(s))
  if (real) { if (missed.length) say(`warning: skipped ${missed.join(', ')}`) }
  else assert.deepEqual([...new Set(went)], steps, 'a step was passed by')
  return missed
}

const newRepo = (home = '~') => `git init -q ${home}/my-app && git -C ${home}/my-app -c user.name=Sam -c user.email=sam@example.com commit -q --allow-empty -m init`
const teller = (name: string) => (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(3)} s] ${name}: ${s}`)
const flags = (env: Record<string, string>) => Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`])

/** The pages' own commands: the one that installs, its address standing for the code in `at`, and those of every day. */
function told(at: string) {
  // the file the README's address leads to is the one here, and the repository it names is the one the script clones
  const [line, ...more] = commands('README.md', '## Try it'), repo = /^REPO=(https:\/\/github\.com\/(\S+)\.git)$/m.exec(readFileSync(join(src, 'install.sh'), 'utf8'))
  assert.ok(repo, 'install.sh names no repository'); assert.deepEqual(more, [], 'one command, not more')
  const address = `curl -fsSL https://raw.githubusercontent.com/${repo[2]}/main/install.sh`
  assert.ok(line.startsWith(address), `README.md leads elsewhere than install.sh: ${line}`)
  return { line, install: line.replace(address, `cat ${at}/install.sh`), from: repo[1], daily: Object.fromEntries(commands('docs/setup.md', '### Start, stop, update, remove').map(c => [c.split(' ')[1], c])) }
}

const byBox = (name: keyof typeof IMAGES) => async (browser: Browser) => {
  const say = teller(name), box = `sdlc-fresh-${id}-${name}`, port = await free(), url = `http://127.0.0.1:${port}`, ours = join(tmp, name), app = '/home/sam/metaframe-task-factory'
  // of its own: the update below is a commit in it
  await run('git', ['clone', '-q', src, ours])
  undo.push(() => run('docker', ['rm', '-f', box]))
  await run('docker', ['run', '-d', '--init', '--name', box, '-p', `127.0.0.1:${port}:9000`, '-v', `${ours}:/src:ro`, IMAGES[name], 'sleep', 'infinity'])
  const root = (cmd: string) => run('docker', ['exec', box, 'bash', '-ec', cmd])
  const env = flags({ ...fake('/home/sam/my-app', '/home/sam/.local'), SDLC_CLAUDE_BIN: `${app}/server/test/fake-claude.mjs` })
  const sam = (cmd: string) => run('docker', ['exec', '-u', 'sam', '-w', '/home/sam', ...env, box, 'bash', '-o', 'pipefail', '-ec', cmd])
  const refused = async (cmd: string) => { const e = await sam(cmd).then(() => assert.fail(`went through: ${cmd}`), e => e); return String(e.stderr) }
  await root('useradd -m sam')

  const { line, install, daily, from } = told('/src')

  // no git yet: one phrase, and its command is what helps
  const lack = await refused(install), help = /^ {2}(sudo .+)$/m.exec(lack)?.[1]
  assert.ok(/Missing here:.* git/.test(lack) && help, lack)
  say(help); await root(help.replaceAll('sudo ', ''))
  await root(`git config --system --add safe.directory '*'; git config --system url.file:///src/.insteadOf ${from}`)
  await sam(newRepo())

  say(line); const { stdout } = await sam(install)
  assert.match(stdout, /is open at http:\/\/127\.0\.0\.1:5182/)
  await sam('~/.local/share/metaframe-task-factory/here/engines/bin/claude --version; ! command -v node')
  // the browser is outside, and the server listens on the container's own 127.0.0.1
  await run('docker', ['exec', '-d', box, `${app}/.install/node/bin/node`, '-e', 'const n=require("net");n.createServer(a=>{const b=n.connect(5182,"127.0.0.1");a.pipe(b).pipe(a);a.on("error",()=>b.destroy());b.on("error",()=>a.destroy())}).listen(9000)'])
  await opens(url); say('the page is open')
  const task = await walk(browser, { name, url, repo: '/home/sam/my-app', say, signIn: async command => {
    // the server sees a container, so the way into it stands before the command: here that is another user's terminal
    const its = /^docker exec -it \w+ (.+)$/.exec(command)?.[1]
    assert.ok(its, command); await sam(`PATH=$PATH:${app}/.install/node/bin ${its}`)   // the stand-in is a script of Node, the program itself needs none
  }, landed: () => sam('git -C ~/my-app show HEAD:hello.txt') }, async () => {
    await sam(daily.stop)
    await run('docker', ['exec', '-d', box, `${app}/.install/node/bin/node`, '-e', 'require("net").createServer().listen(5182,"127.0.0.1");setTimeout(()=>process.exit(),4000)'])
    await new Promise(r => setTimeout(r, 1000))
    assert.match(await refused(daily.start), /Port 5182 is taken by another program[\s\S]*SDLC_PORT=5190 /)
    await new Promise(r => setTimeout(r, 4000))
    await sam(daily.start); await opens(url); say('a taken port is said, stopped and started')
    await run('bash', ['-ec', 'echo new > NEW.txt; git add NEW.txt; git -c user.name=Us -c user.email=us@example.com commit -qm new'], { cwd: ours })
    await sam(daily.update); await sam(`test -f ${app}/NEW.txt`); await opens(url); say('updated')
  })
  const { stdout: branches } = await sam(`git -C ~/my-app branch --list 'sdlc/*'`)
  assert.match(branches, new RegExp(`sdlc/\\w+-${task.key}\\b`), `no branch of task ${task.key} in the repository named in the task: ${branches}`)
  await sam(daily.uninstall)
  // ~/.codex and ~/.claude* are the engines' own settings, a person's: not ours to remove
  const left = (await sam('ls -A ~ | grep -Ev "^\\.(bash|profile|codex|claude)"; ls ~/.local/share/metaframe-task-factory/sdlc.db; ! curl -s 127.0.0.1:5182')).stdout
  assert.equal(left, '.local\nmy-app\n/home/sam/.local/share/metaframe-task-factory/sdlc.db\n')
  say('removed, the data is kept')
}

async function byDocker(browser: Browser) {
  const say = teller('docker'), name = `sdlc-fresh-${id}`, port = await free(), url = `http://127.0.0.1:${port}`, strict = join(tmp, 'strict'), data = join(tmp, 'data')
  // a folder, not the README's volume: a machine may forbid deleting volumes, and this one goes with the rest of the run
  mkdirSync(data); chmodSync(data, 0o777)
  const gone = () => until('the container is gone', async () => !(await run('docker', ['ps', '-aq', '-f', `name=^${name}$`])).stdout.trim(), 15_000)
  undo.push(async () => {
    await run('docker', ['rm', '-f', name]).catch(() => {}); await gone()
    // the files in it are of the container's user, who may not be the one here
    const files = readdirSync(data).length ? [['run', '--rm', '-u', 'root', '-v', `${data}:/data`, name, 'find', '/data', '-mindepth', '1', '-delete']] : []
    for (const c of [...files, ['image', 'rm', '-f', name], ['buildx', 'rm', '-f', name]]) await run('docker', c).catch(e => console.error(`left behind: ${e.message}`))
  })
  // closed to others, as a clone under umask 077 is: the image must open all the same
  const umask = process.umask(0o077)
  try { execFileSync('git', ['clone', '-q', '--no-local', src, strict]) } finally { process.umask(umask) }
  // a builder of its own: nothing comes from this machine's cache, and nothing stays in it
  await run('docker', ['buildx', 'create', '--name', name, '--driver', 'docker-container', '--driver-opt', 'default-load=true'])
  const [build, start] = commands('docs/setup.md', '### On a server: Docker')
  // the page's own lines; only the names, the port and the data folder are ours, so as not to touch an installation that is here
  // already, and there is no --rm: it takes the log of a container that fell away with it
  const swap = (line: string, pairs: Array<[string, string]>) => pairs.reduce((l, [a, b]) => { assert.ok(l.includes(a), `docs/setup.md: no «${a}» in «${line}»`); return l.replace(a, b) }, line)
  const buildLine = swap(build, [['-t metaframe-task-factory', `-t ${name}`]])
  const startLine = swap(start, [['docker run --rm', `docker run -d --name ${name} "$@"`], ['-p 127.0.0.1:5182:', `-p 127.0.0.1:${port}:`], ['sdlc-data:', `${data}:`], ['/data metaframe-task-factory', `/data ${name}`]])
  say(build)
  await run('bash', ['-ec', buildLine], { cwd: strict, env: { ...process.env, BUILDX_BUILDER: name } }).catch(e => { throw new Error(`${build}\n${String(e.stderr).slice(-3000)}`) })
  // a new volume is writable for the server's user; this one has no name and goes with its container
  await run('docker', ['run', '--rm', name, 'touch', '/data/x'])
  const env = flags({ ...fake('/home/node/my-app', '/data'), SDLC_CLAUDE_BIN: '/app/server/test/fake-claude.mjs' })
  const up = async () => {
    await run('bash', ['-ec', startLine, 'bash', ...env])
    await opens(url).catch(async e => { const l = await run('docker', ['logs', '--tail', '50', name]); throw new Error(`${e.message}\n${l.stdout}${l.stderr}`) })
    await run('docker', ['exec', name, 'bash', '-ec', `${newRepo('/home/node')}; claude --version; codex --version`])
  }
  await up(); say(`${start}: the page is open`)
  await walk(browser, { name: 'docker', url, repo: '/home/node/my-app', say, signIn: async command => {
    assert.match(command, /^docker exec -it [0-9a-f]{12} /); await run('bash', ['-ec', command.replace(' -it ', ' ')])   // word for word, but for the screen it has not
  }, landed: () => run('docker', ['exec', name, 'git', '-C', '/home/node/my-app', 'show', 'HEAD:hello.txt']) }, async () => {
    await run('docker', ['stop', name]); await run('docker', ['rm', name])
    await gone(); await up()
  })
}

async function byHere(browser: Browser) {
  const say = teller('here'), port = await free(), url = `http://127.0.0.1:${port}`, home = join(tmp, 'home'), app = join(home, 'metaframe-task-factory'), log = join(app, '.install/log')
  const { line, install, daily, from } = told(src)
  mkdirSync(home)
  // the system's own programs only: Node and the engines are brought by the script, as to a stranger
  const env = { ...fake(join(home, 'my-app'), tmp), SDLC_TERMINAL: '/bin/sh', FAKE_PM_FILE: join(tmp, 'pm.jsonl'), SDLC_CLAUDE_BIN: join(app, 'server/test/fake-claude.mjs'), SDLC_PORT: String(port),
    HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: tmpdir(), LANG: 'en_US.UTF-8', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${src}.insteadOf`, GIT_CONFIG_VALUE_0: from }
  const sam = (cmd: string) => run('bash', ['-o', 'pipefail', '-ec', cmd], { cwd: home, env })
  undo.push(() => sam(daily.stop))
  try {
    await sam(newRepo())
    say(line); assert.match((await sam(install)).stdout, new RegExp(`is open at ${url}`))
    await sam('~/.local/share/metaframe-task-factory/here/engines/bin/claude --version'); await opens(url); say('the page is open')
    await walk(browser, { name: 'here', url, repo: join(home, 'my-app'), say, landed: () => sam('git -C ~/my-app show HEAD:hello.txt') }, async () => {
      await sam(daily.stop); assert.ok(await fetch(url).then(() => false, () => true), 'it still answers after stop'); await sam(daily.start); await opens(url)
    })
  } catch (e) { if (existsSync(log)) console.error(readFileSync(log, 'utf8').slice(-3000)); throw e }
  await sam(daily.uninstall)
  assert.ok(!existsSync(app) && existsSync(join(home, '.local/share/metaframe-task-factory/sdlc.db')), 'the program goes, the data stays')
  say('removed, the data is kept')
}

async function byReal(browser: Browser) {
  const say = teller('real'), port = await free(), url = `http://127.0.0.1:${port}`, app = join(tmp, 'app'), repo = join(tmp, 'my-app'), log = join(app, '.install/log')
  await run('git', ['clone', '-q', src, app]); await run('bash', ['-ec', newRepo(tmp)])
  // the bug of the first task
  writeFileSync(join(repo, 'cart.js'), 'export const total = items => items.reduce((sum, item) => sum - item.price * item.count, 0)\n')
  writeFileSync(join(repo, 'package.json'), '{ "name": "my-app", "type": "module", "scripts": { "test": "node --test" } }\n')
  await run('bash', ['-ec', 'git add . && git -c user.name=Sam -c user.email=sam@example.com commit -qm "The cart"'], { cwd: repo })
  // run from inside an agent, its own login and settings stay out: the login is the one of the user here
  const clear = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|SDLC_|ANTHROPIC_)/.test(k)))
  const script = (...args: string[]) => run(join(app, 'install.sh'), args, { env: { ...clear, SDLC_PORT: String(port), SDLC_DATA: join(tmp, 'data'), SDLC_VOICE: 'off' } })
  const stop = () => script('stop'), up = () => script('start')
  undo.push(stop)
  try {
    await up(); say('the page is open')
    const landed = async () => {
      const merged = join(tmp, 'merged.mjs')
      writeFileSync(merged, (await run('git', ['-C', repo, 'show', 'HEAD:cart.js'])).stdout)
      const { total } = await import(merged) as { total: (items: Array<{ price: number; count: number }>) => number }
      assert.equal(total([{ price: 10, count: 1 }, { price: 5, count: 1 }]), 15, 'the fix is in main')
    }
    const task = await walk(browser, { name: 'real', url, repo, say, real: true, landed }, async () => { await stop(); await up() })
    say(`it cost $${Number(task.costUsd ?? 0).toFixed(2)}`)
  } catch (e) { if (existsSync(log)) console.error(readFileSync(log, 'utf8').slice(-3000)); throw e }
}

const asked = process.argv[2], ways = asked ? [{ debian: byBox('debian'), fedora: byBox('fedora'), docker: byDocker, here: byHere, real: byReal }[asked] ?? assert.fail(`no such way: ${asked}`)] : [byBox('debian'), byBox('fedora'), byDocker]
let cleaning: Promise<void> | undefined
const clean = () => cleaning ??= (async () => { for (const f of undo.reverse()) try { await f() } catch { /* was not there */ } rmSync(tmp, { recursive: true, force: true }) })()
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => void clean().then(() => process.exit(1)))
mkdirSync(shots, { recursive: true })
process.umask(0o022)   // the shell's own does not matter: byDocker tries the strict one itself
execFileSync('git', ['clone', '-q', '--no-local', here, src])   // the last commit: what is not committed no stranger gets
execFileSync('git', ['-C', src, 'checkout', '-qB', 'main'])   // as on GitHub: a check of a tag has no branch at all, and uninstall would take the tag for work of one's own
undo.push(() => browser.close())
const ends = await Promise.allSettled(ways.map(w => w(browser)))
await clean()
for (const e of ends) if (e.status === 'rejected') console.error(`✖ ${String(e.reason?.stderr ?? '').slice(-3000)}${e.reason?.stack ?? e.reason}`)
if (ends.some(e => e.status === 'rejected')) process.exit(1)
console.log(`✔ from nothing to a result, ${ways.length > 1 ? 'every way' : asked}, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
