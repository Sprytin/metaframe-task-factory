import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { noteServer, prodState } from '../prod.ts'

const root = mkdtempSync(join(tmpdir(), 'sdlc-prod-test-'))
after(() => rmSync(root, { recursive: true, force: true }))
let n = 0
const folders = () => { const d = join(root, String(n++)), data = join(d, 'data'), copies = join(d, 'copies'); mkdirSync(data, { recursive: true }); mkdirSync(copies); return { data, copies } }
const NOW = Date.UTC(2026, 11, 18, 5), H = 3600_000
const copyAt = (dir: string, at: number, body = 'db') => { const f = join(dir, new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')); mkdirSync(f); writeFileSync(join(f, 'sdlc.db'), body) }

test('prod: failures, releases and restarts come from the list of starts', () => {
  const { data, copies } = folders(), t = (h: number) => NOW - h * H
  copyAt(copies, t(2))
  writeFileSync(join(data, 'starts.log'), [
    `${t(90)} start aaaaaaaaaaaa`, `${t(80)} stop`, `${t(80) + 1000} start aaaaaaaaaaaa`,   // a plain restart
    `${t(70)} stop`, `${t(70) + 1000} start bbbbbbbbbbbb`,                                   // a release
    `${t(60)} fail oom-kill`, `${t(60) + 3000} fail exit-code`, `${t(60) + 6000} start bbbbbbbbbbbb`,   // one failure, up at the second try
    `${t(50)} stop`, `${t(50)} fail timeout`, `${t(50) + 3000} start bbbbbbbbbbbb`,          // asked to stop and did not in time
    'torn li', `${t(40)} start bbbbbbbbbbbb`, ''].join('\n'))                                // the machine went down: nobody wrote
  const s = prodState(data, copies, NOW)
  assert.deepEqual(s.events!.map(e => [e.kind, e.what, e.back, (NOW - e.at) / H]), [
    ['fail', 'power', undefined, 40], ['fail', 'timeout', 3000, 50], ['fail', 'oom-kill', 6000, 60],
    ['release', 'bbbbbbb', undefined, 70 - 1 / 3600], ['restart', undefined, undefined, 80 - 1 / 3600]])
  assert.equal(s.copy!.state, 'ok')
  // a failure of the last day stays in sight under any number of releases, and lights the mark
  appendFileSync(join(data, 'starts.log'), `${t(9)} fail signal\n` + Array.from({ length: 7 }, (_, i) => `${t(8) + i * 1000} start c${i}\n${t(8) + i * 1000 + 1} stop\n`).join(''))
  const later = prodState(data, copies, NOW)
  assert.equal(later.events!.length, 6); assert.equal(later.events!.at(-1)!.what, 'signal'); assert.equal(later.bad, true)
})

test('prod: the nightly copy is late after 26 hours; what cannot be read is null', () => {
  const { data, copies } = folders()
  const copy = () => prodState(data, copies, NOW).copy
  assert.deepEqual(copy(), { state: 'none' })
  copyAt(copies, NOW - 27 * H); assert.equal(copy()!.state, 'old'); assert.equal(prodState(data, copies, NOW).bad, true)
  writeFileSync(join(copies, 'failed.log'), `${NOW - 2 * H} space\n`); assert.equal(copy()!.state, 'old'); rmSync(join(copies, 'failed.log'))
  copyAt(copies, NOW - 25.9 * H); assert.deepEqual(copy(), { at: NOW - 25.9 * H, state: 'ok' })
  writeFileSync(join(copies, 'failed.log'), `${NOW - H} space\n`); assert.equal(copy()!.state, 'failed')
  copyAt(copies, NOW - H / 2); assert.equal(copy()!.state, 'ok')
  copyAt(copies, NOW - H / 4, ''); assert.equal(copy()!.state, 'damaged')
  const blind = prodState(join(root, 'nowhere'), join(root, 'nowhere'), NOW)
  assert.deepEqual([blind.disk, blind.copy, blind.events], [null, null, null])
})

test('prod: the server notes its own starts', () => {
  const { data } = folders()
  noteServer(data, 'start'); noteServer(data, 'stop'); noteServer(data, 'start')
  assert.deepEqual(prodState(data, undefined).events!.map(e => e.kind), ['restart'])
  noteServer(join(root, 'nowhere'), 'start')   // cannot write: the server starts all the same
})
