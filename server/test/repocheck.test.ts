import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { checkRepo } from '../repocheck.ts'
import { outwardFetch, pinGit } from '../outward.ts'

test('repo check: what a named repository is, as the runner will see it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-repocheck-'))
  try {
    const repo = join(dir, 'repo'); mkdirSync(repo)
    execFileSync('git', ['init', '-q', '-b', 'trunk', repo])
    const plain = join(dir, 'plain'); mkdirSync(plain)
    writeFileSync(join(dir, 'file'), 'x')

    const empty = await checkRepo(repo)
    assert.deepEqual([empty.ok, empty.branch], [false, 'trunk']); assert.match(empty.note, /нет ни одного коммита/)
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'])
    const g = await checkRepo(`  ${repo} `)
    assert.deepEqual([g.ok, g.git, g.branch], [true, true, 'trunk'])
    const p = await checkRepo(plain)
    assert.deepEqual([p.ok, p.git], [true, false])
    assert.match(p.note, /не git/)
    const missing = await checkRepo(join(dir, 'nope'))
    assert.equal(missing.ok, false); assert.match(missing.note, /нет папки/)
    assert.equal((await checkRepo(join(dir, 'file'))).ok, false)
    const remote = await checkRepo(`file://${repo}`.replace('file://', 'https://127.0.0.1:1/'))
    assert.deepEqual([remote.kind, remote.ok], ['remote', false])
    // a server for many organizations: none of its folders, none of its inner addresses
    for (const r of [repo, 'https://127.0.0.1/x.git', 'git@10.213.0.1:x.git', 'https://[::1]/x', 'http://169.254.169.254/', 'https://nowhere.invalid/x.git'])
      assert.equal((await checkRepo(r, undefined, true)).ok, false, r)
    assert.match((await checkRepo('https://nowhere.invalid/x.git', undefined, true)).note, /внутренней сети/, 'a name that does not resolve now is not let through')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a server for many organizations judges the address where it connects, not before', async () => {
  const inner = createServer((_, res) => res.end('inner')).listen(0, '127.0.0.1')
  await new Promise(r => inner.once('listening', r))
  try {
    const port = (inner.address() as AddressInfo).port
    // a name that answers an inner address at the connection itself (DNS rebinding): no check before it, refused there
    await assert.rejects(outwardFetch(`http://localhost:${port}/`), (e: any) => /внутренней сети/.test(String(e?.cause?.message ?? e)))
    assert.equal(await (await fetch(`http://localhost:${port}/`)).text(), 'inner', 'the plain fetch would have reached it')
    // an address written as such is never looked up: judged at the connection too, so a redirect to it gets nowhere either
    for (const at of ['127.0.0.1', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::1]', '[::7f00:1]'])
      await assert.rejects(outwardFetch(`http://${at}:${port}/`), (e: any) => /внутренней сети/.test(String(e?.cause?.message ?? e)), at)
    await assert.rejects(pinGit(`https://localhost:${port}/x.git`), /внутренней сети/)
    for (const plain of ['git@github.com:a/b.git', 'http://github.com/a/b.git']) await assert.rejects(pinGit(plain), /https/, plain)
  } finally { inner.close() }
})
