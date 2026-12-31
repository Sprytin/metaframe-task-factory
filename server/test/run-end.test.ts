import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { outlive, sweep } from '../outlive.ts'

// What a run leaves running ends with it: run 998e86e9 ran
// `node server.cjs & S=$!; … kill $S`, `$!` was a subshell, and node held its scope for 54 minutes.
const dir = mkdtempSync(join(tmpdir(), 'sdlc-run-end-'))
const until = async (f: () => boolean, what: string, ms = 10_000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 50)) } }
const carrying = (runDir: string) => readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(p => { try { return readFileSync(`/proc/${p}/environ`, 'latin1').split('\0').includes(`SDLC_RUN_DIR=${runDir}`) } catch { return false } }).map(Number)
const kill = (runDir: string) => { for (const p of carrying(runDir)) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
// the agent's `cmd &`, gone from its group and from its parent: `setsid`, as a subshell's child is once the subshell ends
const leaving = (runDir: string, more = '') => ({ cmd: ['/bin/sh', '-c', `setsid sleep 300 </dev/null >/dev/null 2>&1 & ${more} echo done`], env: { PATH: process.env.PATH!, SDLC_RUN_DIR: runDir } })
const run = (name: string) => { const runDir = join(dir, name); mkdirSync(runDir); return { dir: join(dir, `live-${name}`), runDir, started: Date.now() } }
const runs: string[] = []
after(() => { for (const r of runs) kill(r); rmSync(dir, { recursive: true, force: true }) })
delete process.env.SDLC_AGENTS_SLICE

test('a run that has ended leaves nothing of its own running', { skip: process.platform !== 'linux' }, async () => {
  const l = run('ends'); runs.push(l.runDir)
  const r = outlive(l, { cmd: () => leaving(l.runDir), cwd: dir, idleMs: 60_000, onLines: () => {} })
  assert.equal((await r.done).code, 0)
  await until(() => carrying(l.runDir).length === 0, 'what it started is gone', 7000)
})

test('one run ending leaves another at work alone, and what it started', { skip: process.platform !== 'linux' }, async () => {
  const a = run('a'), b = run('b'); runs.push(a.runDir, b.runDir)
  const going = `while [ ! -e ${join(dir, 'go')} ]; do sleep .1; done;`
  const rb = outlive(b, { cmd: () => leaving(b.runDir, going), cwd: dir, idleMs: 60_000, onLines: () => {} })
  await until(() => carrying(b.runDir).length >= 3, 'b at work')   // its wrapper, its engine, its sleep
  const ra = outlive(a, { cmd: () => leaving(a.runDir), cwd: dir, idleMs: 60_000, onLines: () => {} })
  await ra.done; await until(() => carrying(a.runDir).length === 0, 'a swept', 7000)
  await new Promise(r => setTimeout(r, 5500))   // past the KILL that follows a TERM
  assert.ok(carrying(b.runDir).length >= 3, 'b untouched')
  writeFileSync(join(dir, 'go'), ''); await rb.done
  await until(() => carrying(b.runDir).length === 0, 'b swept at its own end', 7000)
})

test('a run that ended while no server was there is swept when one takes it back', { skip: process.platform !== 'linux' }, async () => {
  const l = run('away'); runs.push(l.runDir)
  const r = outlive(l, { cmd: () => leaving(l.runDir), cwd: dir, idleMs: 60_000, onLines: () => {} })
  r.leave()   // the server goes
  await until(() => existsSync(join(l.dir, 'exit')), 'it ended meanwhile')
  assert.ok(carrying(l.runDir).length > 0, 'its sleep is still there')
  const back = outlive({ ...l, back: true }, { cmd: () => { throw new Error('nothing to start') }, cwd: dir, idleMs: 60_000, onLines: () => {} })
  assert.equal((await back.done).code, 0)
  await until(() => carrying(l.runDir).length === 0, 'swept', 7000)
})

test('under systemd the run\'s own scope is stopped, nothing else', async () => {
  const bin = join(dir, 'bin'), said = join(dir, 'systemctl-said'); mkdirSync(bin)
  writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\necho "$@" >>${said}\n`); chmodSync(join(bin, 'systemctl'), 0o755)
  const path = process.env.PATH
  Object.assign(process.env, { SDLC_AGENTS_SLICE: 'none.slice', PATH: `${bin}:${path}` })
  try {
    sweep({ dir: join(dir, 'live', '8f0c'), runDir: join(dir, 'runs', '8f0c') })
    sweep({ dir: join(dir, 'live', 'far'), runDir: join(dir, 'runs', 'far'), remote: { start: () => {}, alive: () => false, stop: () => {} } })
    await until(() => existsSync(said), 'systemctl called')
    await new Promise(r => setTimeout(r, 300))
    assert.equal(readFileSync(said, 'utf8'), '--user --no-block stop sdlc-run-8f0c.scope\n')
  } finally { process.env.PATH = path; delete process.env.SDLC_AGENTS_SLICE }
})
