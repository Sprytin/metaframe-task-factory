// What the environment says, or does not: where the data is, by the server and by install.sh alike, and who keeps the server for others.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { dataHome, keeperFromEnv } from '../env.ts'
import { freePort } from './port.ts'

const dir = mkdtempSync(join(tmpdir(), 'sdlc-env-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('a new installation has folders of the new name; what is there under the old one is gone on with', () => {
  const script = readFileSync(new URL('../../install.sh', import.meta.url), 'utf8').replace(/\nself=[\s\S]*$/, '\n')
  const install = (f: string) => execFileSync('bash', ['-c', `${script}\n${f}`], { encoding: 'utf8', env: { ...process.env, HOME: dir } }).trim()
  const share = join(dir, '.local/share'), old = join(share, 'metaframe-sdlc')
  mkdirSync(old, { recursive: true })   // with no data in it, it is nobody's
  assert.deepEqual([dataHome(dir), install('data_home'), install('code_home')], [join(share, 'metaframe-task-factory'), join(share, 'metaframe-task-factory'), join(dir, 'metaframe-task-factory')])
  writeFileSync(join(old, 'sdlc.db'), ''); mkdirSync(join(dir, 'metaframe-sdlc/.install'), { recursive: true }); writeFileSync(join(dir, 'metaframe-sdlc/.install/ours'), '')
  assert.deepEqual([dataHome(dir), install('data_home'), install('code_home')], [old, old, join(dir, 'metaframe-sdlc')])
})

test('who keeps the server is told to the page only when name, country and address are all set', async () => {
  const all = { SDLC_LEGAL_NAME: 'Ann Lee', SDLC_LEGAL_COUNTRY: 'Latvia', SDLC_LEGAL_EMAIL: 'ann@example.com' }
  for (const k of Object.keys(all)) assert.equal(keeperFromEnv({ ...all, [k]: ' ' }), undefined)
  for (const [legal, told] of [[keeperFromEnv(all), { name: 'Ann Lee', country: 'Latvia', email: 'ann@example.com' }], [keeperFromEnv({}), undefined]] as const) {
    const port = await freePort(), app = createApp({ dataDir: join(dir, told ? 'kept' : 'own'), port, host: '127.0.0.1', maxRuns: 1, log: () => {}, legal })
    await app.listen()
    try { assert.deepEqual((await (await fetch(`http://127.0.0.1:${port}/api/auth/status`)).json() as { legal?: unknown }).legal, told) } finally { await app.close(true) }
  }
})
