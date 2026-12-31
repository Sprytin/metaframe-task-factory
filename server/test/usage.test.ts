import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../store.ts'
import { Usage, parseClaudeUsage, parseCodexUsage } from '../usage.ts'
import { agentsToPools } from '../accounts.ts'

const root = mkdtempSync(join(tmpdir(), 'sdlc-usage-test-'))
const creds = (dir: string, token: string, account: string, expiresAt = Date.now() + 3_600_000) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: token, refreshToken: 'r', expiresAt, accountUuid: account } }))
}

test('usage: the answers as Claude and Codex give them (2026-12-11)', () => {
  assert.deepEqual(parseClaudeUsage({ five_hour: { utilization: 5.0, resets_at: '2026-12-11T21:00:00.217849+00:00' }, seven_day: { utilization: 44.5, resets_at: '2026-12-16T18:00:00+00:00' } }),
    { limit5h: 95, reset5hAt: Date.parse('2026-12-11T21:00:00.217Z'), limitWeek: 56, resetWeekAt: Date.parse('2026-12-16T18:00:00Z') })
  // no use in a window yet: all of it is left
  assert.deepEqual(parseClaudeUsage({ five_hour: null, seven_day: { utilization: 0, resets_at: null } }), { limit5h: 100, limitWeek: 100 })
  // a free ChatGPT plan has one 30-day window: it is the long one, with its length
  assert.deepEqual(parseCodexUsage({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 43200, resetsAt: 1798786429 }, secondary: null } }),
    { limitWeek: 0, resetWeekAt: 1798786429_000, limitWeekMins: 43200 })
  assert.deepEqual(parseCodexUsage({ rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1800000000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1800500000 } } }),
    { limit5h: 88, reset5hAt: 1800000000_000, limitWeek: 60, resetWeekAt: 1800500000_000, limitWeekMins: 10080 })
})

test('usage: each login reads its own account for free, subs of one login share a read, an expired token is renewed by the CLI', async () => {
  const asked: string[] = []
  const used: Record<string, number> = { 'tok-john': 100, 'tok-mary': 5, 'tok-mary-2': 5 }
  const srv = createServer((req, res) => {
    const tok = String(req.headers.authorization ?? '').replace('Bearer ', '')
    asked.push(tok)
    if (req.url !== '/api/oauth/usage' || req.headers['anthropic-beta'] !== 'oauth-2025-04-20') { res.writeHead(404); return res.end() }
    if (tok === 'tok-busy') { res.writeHead(429); return res.end('{"type":"error"}') }   // the service asks for a pause
    if (!(tok in used) || tok === 'tok-mary') { res.writeHead(401); return res.end('{"type":"error"}') }   // tok-mary has expired
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ five_hour: { utilization: used[tok], resets_at: '2026-12-12T04:00:00Z' }, seven_day: { utilization: 45, resets_at: '2026-12-16T18:00:00Z' } }))
  })
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  // the CLI renews the token in its folder and answers without a model call
  const cli = join(root, 'fake-claude.sh')
  writeFileSync(cli, `#!/bin/sh\necho "$@" >> ${root}/cli.log\nsed -i 's/tok-mary"/tok-mary-2"/' "$CLAUDE_CONFIG_DIR/.credentials.json"\necho '{"total_cost_usd":0,"num_turns":0,"result":"Current session: 5% used"}'\n`)
  chmodSync(cli, 0o755)
  const env = { SDLC_ANTHROPIC_URL: `http://127.0.0.1:${port}`, SDLC_CLAUDE_BIN: cli, SDLC_USAGE: 'on' }
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]))
  Object.assign(process.env, env)
  const dir = mkdtempSync(join(root, 'db-'))
  const store = new Store(dir)
  try {
    creds(join(root, 'john'), 'tok-john', 'acct-john')
    creds(join(root, 'mary'), 'tok-mary', 'acct-mary')
    const sub = (id: string, configDir: string) => store.put('subscriptions', { id, orgId: 'o1', name: id, provider: 'anthropic', kind: 'plan', configDir }, 'o1')
    sub('Y', join(root, 'john')); sub('M', join(root, 'mary')); sub('M2', join(root, 'mary'))
    const usage = new Usage(store, () => {})
    const get = (id: string) => store.get('subscriptions', id) as any
    // US1-AS1: each sub carries its own login's numbers
    await usage.refresh(get('Y'))
    assert.equal(get('Y').limit5h, 0); assert.equal(get('Y').limitWeek, 55); assert.equal(get('Y').reset5hAt, Date.parse('2026-12-12T04:00:00Z')); assert.ok(get('Y').usageAt)
    // US1-AS3: an expired token: the CLI renews it once (`-p /usage`, no model call), then the read goes through
    await usage.refresh(get('M'))
    assert.equal(get('M').limit5h, 95)
    assert.match(readFileSync(join(root, 'cli.log'), 'utf8'), /^-p \/usage --output-format json$/m)
    // one read serves every sub of that login, so M2 has it without asking
    const n = asked.length
    await usage.refresh(get('M2'))
    assert.equal(asked.length, n, 'within the TTL the read is shared, not asked again')
    assert.equal(get('M2').limit5h, 95)
    // US1-AS4: the account is told apart by a hash of its id, never the id itself
    assert.equal(get('M').accountKey, get('M2').accountKey); assert.notEqual(get('Y').accountKey, get('M').accountKey)
    assert.ok(!JSON.stringify(store.all('subscriptions')).includes('acct-') && !JSON.stringify(store.all('subscriptions')).includes('tok-'))
    // «Проверить» within 30 s of the last read reuses it: the endpoint answers 429 to fast repeats
    await usage.refresh(get('Y'), true)
    assert.equal(asked.length, n)
    // a 429 keeps the numbers it had and shows no error: a pause, not a broken login
    creds(join(root, 'busy'), 'tok-busy', 'acct-busy')
    store.put('subscriptions', { id: 'B', orgId: 'o1', name: 'B', provider: 'anthropic', kind: 'plan', configDir: join(root, 'busy'), limit5h: 50, usageAt: 1 }, 'o1')
    await usage.refresh(get('B'))
    assert.equal(get('B').limit5h, 50); assert.equal(get('B').usageError, undefined)
    // no network (the PC has just booted): known numbers stay; a sub never read says why, in his language
    process.env.SDLC_ANTHROPIC_URL = 'http://127.0.0.1:1'
    creds(join(root, 'off'), 'tok-off', 'acct-off'); creds(join(root, 'off2'), 'tok-off', 'acct-off')
    store.put('subscriptions', { id: 'O', orgId: 'o1', name: 'O', provider: 'anthropic', kind: 'plan', configDir: join(root, 'off'), limit5h: 70, usageAt: 1 }, 'o1')
    sub('O2', join(root, 'off2'))
    await usage.refresh(get('O')); await usage.refresh(get('O2'))
    assert.equal(get('O').limit5h, 70); assert.equal(get('O').usageError, undefined)
    assert.equal(get('O2').usageError, 'Нет связи с сервисом лимитов')
    process.env.SDLC_ANTHROPIC_URL = env.SDLC_ANTHROPIC_URL
    // a folder without a sign-in says so and keeps no numbers; api subs are not read
    sub('E', join(root, 'empty'))
    await usage.refresh(get('E'))
    assert.equal(get('E').limit5h, undefined); assert.equal(get('E').usageError, 'Нет входа в аккаунт')
    store.put('subscriptions', { id: 'K', orgId: 'o1', name: 'K', provider: 'anthropic', kind: 'api', secretName: 'X' }, 'o1')
    assert.equal(await usage.refresh(get('K')), undefined)
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    store.close(); srv.close()
  }
})

test('usage: Codex limits come from its app-server, no turn', async () => {
  const fake = join(root, 'fake-codex.mjs')
  writeFileSync(fake, `#!/usr/bin/env node
import { createInterface } from 'node:readline'
const out = o => process.stdout.write(JSON.stringify(o) + '\\n')
createInterface({ input: process.stdin }).on('line', l => {
  const d = JSON.parse(l)
  if (d.method === 'initialize') out({ id: d.id, result: {} })
  else if (d.method === 'account/read') out({ id: d.id, result: { account: { type: 'chatgpt', planType: 'free' }, userId: 'user-1' } })
  else if (d.method === 'account/rateLimits/read') out({ id: d.id, result: { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 43200, resetsAt: 1798786429 }, secondary: null } } })
  else if (d.id !== undefined) out({ id: d.id, error: { message: 'unexpected ' + d.method } })
})
`)
  chmodSync(fake, 0o755)
  const saved = { b: process.env.SDLC_CODEX_BIN, u: process.env.SDLC_USAGE }
  process.env.SDLC_CODEX_BIN = fake; process.env.SDLC_USAGE = 'on'
  const store = new Store(mkdtempSync(join(root, 'db-')))
  try {
    store.put('subscriptions', { id: 'C', orgId: 'o1', name: 'ChatGPT', provider: 'openai', kind: 'plan', configDir: join(root, 'codex') }, 'o1')
    mkdirSync(join(root, 'codex'), { recursive: true }); writeFileSync(join(root, 'codex', 'auth.json'), JSON.stringify({ tokens: { account_id: 'acc-1' } }))
    await new Usage(store, () => {}).refresh(store.get('subscriptions', 'C') as any)
    const c = store.get('subscriptions', 'C') as any
    assert.equal(c.limitWeek, 0); assert.equal(c.limitWeekMins, 43200); assert.equal(c.limit5h, undefined); assert.ok(c.accountKey)
  } finally {
    if (saved.b === undefined) delete process.env.SDLC_CODEX_BIN; else process.env.SDLC_CODEX_BIN = saved.b
    if (saved.u === undefined) delete process.env.SDLC_USAGE; else process.env.SDLC_USAGE = saved.u
    store.close()
  }
})

test('accounts rule: agents set to a pool member move to that pool once, and old paid checks go (US3-AS2)', () => {
  const store = new Store(mkdtempSync(join(root, 'db-')))
  try {
    store.put('subscriptions', { id: 'S1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', probe: { ok: false, error: 'Лимит' } }, 'o1')
    store.put('subscriptions', { id: 'S2', orgId: 'o1', name: 'Solo', provider: 'anthropic', kind: 'plan' }, 'o1')
    store.put('pools', { id: 'P', orgId: 'o1', name: 'Основной', members: ['S1'], strategy: 'most-left', slots: 4 }, 'o1')
    store.put('agents', { id: 'a', orgId: 'o1', name: 'dev', subscriptionId: 'S1', probe: { ok: true } }, 'o1')
    store.put('agents', { id: 'b', orgId: 'o1', name: 'solo', subscriptionId: 'S2' }, 'o1')
    store.put('agents', { id: 'c', orgId: 'o1', name: 'pooled', subscriptionId: 'P' }, 'o1')
    assert.equal(agentsToPools(store), 1)
    assert.equal((store.get('agents', 'a') as any).subscriptionId, 'P'); assert.equal((store.get('agents', 'a') as any).probe, undefined)
    assert.equal((store.get('agents', 'b') as any).subscriptionId, 'S2'); assert.equal((store.get('agents', 'c') as any).subscriptionId, 'P')
    assert.equal((store.get('subscriptions', 'S1') as any).probe, undefined)
    // once: a later explicit choice of a pool member stays
    store.patch('agents', 'a', { subscriptionId: 'S1' })
    assert.equal(agentsToPools(store), 0)
    assert.equal((store.get('agents', 'a') as any).subscriptionId, 'S1')
  } finally { store.close() }
})

test('a login is lent to the cloud as a token that cannot renew itself; a short one is renewed first, an ended one says so', async () => {
  const store = new Store(mkdtempSync(join(root, 'db-'))), dir = join(root, 'lent'), codex = join(root, 'lent-codex'), file = join(dir, '.credentials.json'), cli = join(root, 'renew.sh'), was = process.env.SDLC_CLAUDE_BIN, HOUR = 3600_000
  const login = (accessToken: string, left: number) => { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken, refreshToken: 'refresh', expiresAt: Date.now() + left } })) }
  // the CLI renews only what has ended
  const renews = (body: string) => { writeFileSync(cli, `#!/bin/sh\n${body}\necho '{"total_cost_usd":0,"num_turns":0,"result":""}'\n`); chmodSync(cli, 0o755) }
  process.env.SDLC_CLAUDE_BIN = cli
  try {
    const usage = new Usage(store, () => {}), sub = { id: 'L', name: 'Claude', provider: 'anthropic', kind: 'plan', configDir: dir } as any
    login('long', 8 * HOUR); assert.deepEqual(await usage.lend(sub, HOUR), { CLAUDE_CODE_OAUTH_TOKEN: 'long' })
    renews(`grep -q '"expiresAt":1}' "$CLAUDE_CONFIG_DIR/.credentials.json" && echo '{"claudeAiOauth":{"accessToken":"new","refreshToken":"refresh-2","expiresAt":${Date.now() + 8 * HOUR}}}' >"$CLAUDE_CONFIG_DIR/.credentials.json"`)
    login('short', HOUR / 2); assert.deepEqual(await Promise.all([usage.lend(sub, HOUR), usage.lend(sub, HOUR)]), [{ CLAUDE_CODE_OAUTH_TOKEN: 'new' }, { CLAUDE_CODE_OAUTH_TOKEN: 'new' }])
    // not renewed: what is left of it still serves, and the login is as it was
    renews(':'); login('short', HOUR / 2); const before = readFileSync(file, 'utf8')
    assert.deepEqual(await usage.lend(sub, HOUR), { CLAUDE_CODE_OAUTH_TOKEN: 'short' }); assert.equal(readFileSync(file, 'utf8'), before)
    login('ended', -HOUR); await assert.rejects(usage.lend(sub, HOUR), /войдите заново/)
    mkdirSync(codex); writeFileSync(join(codex, 'auth.json'), JSON.stringify({ tokens: { access_token: 'acc', refresh_token: 'ref', account_id: 'x' } }))
    const lent = await usage.lend({ ...sub, provider: 'openai', configDir: codex }, HOUR); assert.deepEqual(JSON.parse(lent.SDLC_CODEX_AUTH).tokens, { access_token: 'acc', refresh_token: '', account_id: 'x' })
  } finally { if (was === undefined) delete process.env.SDLC_CLAUDE_BIN; else process.env.SDLC_CLAUDE_BIN = was; store.close() }
})

test.after(() => rmSync(root, { recursive: true, force: true }))

test('Codex counts live, keeps interrupted usage and only adds the resume delta', async t => {
  const { startEngine, TurnLog } = await import('../engines.ts')
  const home = mkdtempSync(join(tmpdir(), 'codex-usage-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const previous = process.env.SDLC_CODEX_BIN
  t.after(() => { if (previous) process.env.SDLC_CODEX_BIN = previous; else delete process.env.SDLC_CODEX_BIN })
  process.env.SDLC_CODEX_BIN = join(process.cwd(), 'server/test/fake-codex.mjs')
  const opts = { engine: 'codex' as const, model: 'gpt-6.3-astra', cwd: home, systemPrompt: 'rules', prompt: 'LIVE_USAGE', tools: [], readOnly: true, bypass: false, mcp: {}, env: { CODEX_HOME: home, SDLC_RUN_DIR: home, PATH: process.env.PATH! }, timeoutMs: 5000 }
  const log = new TurnLog(opts.model, []), folder = () => ({ dir: mkdtempSync(join(home, 'live-')), runDir: home, started: Date.now() })
  let live = 0, left = 0
  const first = await startEngine({ ...opts, onLimits: l => { left = l.limit5h! } }, folder(), log, () => { live = log.turns[0].inTok; if (live) writeFileSync(join(home, 'stop'), '') }).done
  assert.equal(live, 1000)
  assert.equal(left, 85)
  assert.equal(first.tokens, 1050)
  assert.equal(first.usd, 0.00696)
  const next = new TurnLog(opts.model, [])
  const resumed = await startEngine({ ...opts, resume: first.sessionId, before: first.total }, folder(), next, () => {}).done
  assert.equal(resumed.tokens, 1050)
  assert.equal(resumed.usd, first.usd)
  assert.deepEqual(next.turns.map(t => [t.inTok, t.cached, t.outTok]), [[1000, 400, 50]])
  // one request over 272K has its own price; as many tokens in the CLI's final count are of many requests
  for (const [prompt, usd] of [['LIVE_USAGE', 3.876], ['ok', 2.088]] as const) {
    const env = { ...opts.env, CODEX_HOME: mkdtempSync(join(home, 'long-')), FAKE_CODEX_TIMES: '300' }
    const long = await startEngine({ ...opts, env, prompt }, folder(), new TurnLog(opts.model, []), () => {}).done
    assert.ok(Math.abs(long.usd - usd) < 1e-9, `${prompt}: ${long.usd}`)
  }
  const unknown = new TurnLog('gpt-unknown', [])
  const last = await startEngine({ ...opts, model: 'gpt-unknown', prompt: 'ok' }, folder(), unknown, () => {}).done
  assert.equal(last.tokens, 1050)
  assert.equal(unknown.turns[0].priceUnknown, true)
  assert.equal(last.usd, 0)
})
