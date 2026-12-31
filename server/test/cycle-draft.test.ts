import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.ts'
import { BOT_SECRET, cycleAnswer, plain } from '../cycle-draft.ts'
import { outsideNeeds, unmet, type Have, type Need } from '../../src/draft.ts'
import { helperModel, helperSub } from '../../src/models.ts'
import { ASSISTANT, assistant, cycleTemplates, findTemplates, SECTIONS, templateDraft } from '../../src/cycle-templates.ts'
import { templateSkills, templateTeam } from '../../src/templates.ts'
import { freePort } from './port.ts'

// a whole cycle from words, with the fake engine: no model is ever called
process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-cycle-draft-test-')), seen = join(dir, 'seen.jsonl')
process.env.FAKE_ASSIST_FILE = seen
const port = await freePort(), base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: join(dir, 'data'), port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
let cookie = ''
const req = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie
  return { status: res.status, body: await res.json() as any }
}
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']

before(async () => {
  await app.listen()
  assert.equal((await req('POST', '/api/auth/signup', { email: 'ann@example.com', name: 'A', password: 'long-enough-1' })).status, 200)
  assert.equal((await req('POST', '/api/import', { tables: {
    orgs: [{ id: 'o1', name: 'Org', createdAt: 1 }], projects: [{ id: 'p1', orgId: 'o1', name: 'Магазин', key: 'PR', createdAt: 1 }],
    flows: [{ id: 'f1', projectId: 'p1', name: 'Разработка', color: '#000', updatedAt: 0, nodes: [{ id: 't', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'w', data: { kind: 'step', title: 'Код', agent: 'dev' } }], edges: [{ source: 't', target: 'w' }] }],
    agents: [{ id: 'a1', orgId: 'o1', name: 'dev', role: 'Пишет код', engine: 'claude-code', model: MODELS[2], mcp: [], createdAt: 1 }],
    skills: [{ id: 's1', orgId: 'o1', name: 'implement', description: 'Как делать задачу', body: 'x', createdAt: 1 }],
    subscriptions: [{ id: 'sub1', orgId: 'o1', name: 'Claude', provider: 'anthropic', kind: 'plan', models: MODELS, createdAt: 1 }],
  } })).status, 200)
  app.store.patch('subscriptions', 'sub1', { configDir: '/acct/X' }, 'server')
})
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })
const answer = (d: unknown) => cycleAnswer(app.store, 'o1', d)
const one = { who: 'agent', title: 'Код', agent: 'dev' }

test('cycle: the words, the org and the project go to the model; the answer comes back whole and clean', async () => {
  const r = await req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: 'ресёрч, текст, моя правка', projectId: 'p1' })
  assert.equal(r.status, 200); assert.equal(r.body.model, MODELS[0])   // Opus, though the helper's own default is the cheapest
  assert.deepEqual(r.body.data, {
    name: 'Контент', start: { title: 'Темы', channel: 'chat' },
    steps: [{ kind: 'step', title: 'Ресёрч', agent: 'dev' }, { kind: 'step', title: 'Текст', agent: 'writer', skill: 'house-style', ask: 'Черновик' }, { kind: 'human', title: 'Правка', about: 'Что поправить' }],
    agents: [{ name: 'writer', role: 'Пишет', why: 'Нужна другая роль', prompt: 'Кто\nПиши просто', size: 'middle', tools: ['Read'], connectors: [] }],
    skills: [{ name: 'house-style', description: 'Как мы пишем', body: 'Стиль\nКоротко\nБез жаргона' }], needs: [],
  })
  const { prompt } = JSON.parse(readFileSync(seen, 'utf8').trim().split('\n').at(-1)!)
  for (const x of ['Проект: Магазин', 'dev: Пишет код', 'implement: Как делать задачу', 'Разработка: Входящие, Код (dev)', 'ресёрч, текст, моя правка']) assert.ok(prompt.includes(x), x)
})

test('cycle: a person chooses the account and the model; what the organization does not have is refused', async () => {
  const ask = (on: object) => req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: 'ресёрч, текст', projectId: 'p1', ...on })
  app.store.put('subscriptions', { id: 'sub2', name: 'Второй', provider: 'anthropic', kind: 'plan', models: MODELS, configDir: '/acct/Y', createdAt: 2 } as never, 'o1', 'test')
  try {
    const r = await ask({ subscriptionId: 'sub2', model: MODELS[1] })
    assert.equal(r.status, 200); assert.equal(r.body.model, MODELS[1])
    const call = JSON.parse(readFileSync(seen, 'utf8').trim().split('\n').at(-1)!)
    assert.deepEqual([call.model, call.cfg], [MODELS[1], '/acct/Y'])
    for (const on of [{ subscriptionId: 'nobody', model: MODELS[1] }, { subscriptionId: 'sub2', model: 'no-such-model' }, { model: MODELS[1] }]) assert.equal((await ask(on)).status, 400, JSON.stringify(on))
  } finally { app.store.delete('subscriptions', 'sub2') }
})

test('cycle: a skill that stands on a computer is offered with its engine and is not written anew', async () => {
  app.store.put('runtimes', { id: 'r1', name: 'Мария', root: '/r', host: 'h', os: 'linux', createdAt: 1, engines: [{ engine: 'claude-code', version: '1', login: true, skills: ['mary-tests'], mcp: [] }] } as never, 'o1', 'test')
  try {
    await req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: 'тестирование' })
    assert.ok(JSON.parse(readFileSync(seen, 'utf8').trim().split('\n').at(-1)!).prompt.includes('Скиллы на компьютере «Мария», движок claude-code: mary-tests'))
    const d = answer({ name: 'x', steps: [{ ...one, skill: 'mary-tests' }], skills: [{ name: 'mary-tests', description: 'd', body: 'b' }] })!
    assert.deepEqual([d.steps[0].skill, d.skills], ['mary-tests', []])
  } finally { app.store.delete('runtimes', 'r1') }
})

test('cycle: no words is a 400, an answer with no agent at work a 502 that says so', async () => {
  assert.equal((await req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: ' ' })).status, 400)
  process.env.FAKE_CYCLE = JSON.stringify({ name: 'x', steps: [{ who: 'person', title: 'Решить' }] })
  const r = await req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: 'a' })
  delete process.env.FAKE_CYCLE
  assert.equal(r.status, 502); assert.ok(r.body.error)
})

test('cycle: the org\'s own agent and skill win over new ones of the same name', () => {
  const d = answer({ steps: [{ ...one, agent: 'DEV', skill: 'Implement' }, { who: 'person', title: 'Приёмка' }], agents: [{ name: 'dev', role: 'x', prompt: 'x' }], skills: [{ name: 'implement', description: 'x', body: 'x' }] })!
  assert.deepEqual([d.steps[0].agent, d.steps[0].skill, d.agents, d.skills], ['dev', 'implement', [], []])
})

test('cycle: in onboarding a template agent is taken where it fits, a step given to nobody described gets an agent of its own', async () => {
  const d = cycleAnswer(app.store, 'o1', { steps: [one, { who: 'agent', title: 'Разбор', agent: 'ghost' }, { ...one, title: 'Ещё', agent: 'ghost' }], needs: [{ kind: 'connector', name: 'mail', title: 'Почта', why: 'x', agent: 'ghost' }] }, true)!
  assert.deepEqual([d.steps.map(s => s.agent), d.agents.map(a => [a.name, a.role]), d.needs.map(n => n.agent)], [['dev', 'ghost', 'ghost', undefined], [['ghost', 'Разбор']], ['ghost']])
  // outside onboarding such a step falls to the org's first agent, as before
  assert.notEqual(answer({ steps: [{ who: 'agent', title: 'Разбор', agent: 'ghost' }] })!.steps[0].agent, 'ghost')
  await req('POST', '/api/orgs/o1/assist', { kind: 'cycle', text: 'онбординг', projectId: 'p1', own: true })
  const { prompt } = JSON.parse(readFileSync(seen, 'utf8').trim().split('\n').at(-1)!)
  assert.ok(prompt.includes('dev: Пишет код') && prompt.includes('заведи своих'))
})

test('cycle: what the person makes and a first task come back as one short line each, or not at all', () => {
  const d = answer({ product: '  Приложение\n для бега ', example: 'Падает экран тренировки', steps: [one] })!
  assert.deepEqual([d.product, d.example], ['Приложение для бега', 'Падает экран тренировки'])
  assert.ok(!('product' in answer({ product: 7, steps: [one] })!))
})

// the checker closed a task no person had accepted, since the plan's approval counted as «a person looks»
test('cycle: a person accepts the result at the end, whoever decides on the way; not twice, and not when they said no', () => {
  const eye = { who: 'agent', title: 'Ревью', agent: 'eye' }, agents = [{ name: 'eye', role: 'Проверяет' }], ok = { who: 'person', title: 'Апрув' }
  const titles = (steps: object[], more = {}) => answer({ steps, agents, ...more })!.steps.map(s => s.title)
  assert.deepEqual(answer({ steps: [one] })!.steps.at(-1), { kind: 'human', title: 'Приёмка', about: 'Принять или сказать, что не так', icon: 'eye' })
  assert.deepEqual(titles([one, eye]), ['Код', 'Ревью', 'Приёмка'])
  assert.deepEqual(titles([eye, ok, one]), ['Ревью', 'Апрув', 'Код', 'Приёмка'], 'an approval on the way is not the acceptance')
  assert.deepEqual(titles([one, { who: 'person', title: 'Мой итог' }]), ['Код', 'Мой итог'])
  assert.deepEqual(titles([one, { who: 'person', title: 'Приёмка' }, eye]), ['Код', 'Приёмка', 'Ревью', 'Приёмка итога'], 'every step has a name of its own')
  assert.deepEqual(titles(Array(15).fill(one)).at(-1), 'Приёмка', 'a long cycle is cut before it, not after')
  assert.deepEqual(titles([one, eye], { accept: false }), ['Код', 'Ревью'])
})

test('cycle: a schedule is one the server can keep, a channel one that exists', () => {
  const start = (s: unknown) => answer({ start: s, steps: [one] })!.start
  assert.deepEqual(start({ title: 'Неделя', channel: 'cron', schedule: { mode: 'weekly', days: [1], time: '08:30' } }).schedule, { mode: 'weekly', days: [1], time: '08:30' })
  for (const bad of [undefined, { mode: 'daily', time: 'утром' }, { mode: 'every', n: 2, unit: 'year' }]) assert.deepEqual(start({ channel: 'cron', schedule: bad }).schedule, { mode: 'daily', time: '09:00' })
  assert.deepEqual(start({ channel: 'phone' }), { title: 'Входящие', channel: 'chat' })
})

test('cycle: what the org lacks is listed once, for an agent of this cycle; what it has is not', () => {
  app.store.put('connectors', { id: 'c1', orgId: 'o1', name: 'mail', transport: 'stdio', status: 'connected', createdAt: 1 } as any, 'o1')
  const d = answer({ start: { channel: 'telegram' }, steps: [one, { who: 'agent', title: 'Почта', agent: 'post' }], agents: [{ name: 'post', role: 'Почта', connectors: ['mail', 'crm'] }], needs: [
    { kind: 'connector', name: 'mail', title: 'Почта', why: 'x', agent: 'post' }, { kind: 'secret', name: 'broker key', title: 'Ключ брокера', why: 'x', agent: 'nobody' },
    { kind: 'secret', name: 'TELEGRAM_TOKEN', title: 'Бот', why: 'x' }, { kind: 'outside', name: 'phone', title: 'Пересылка с телефона', why: 'x', agent: 'post' }, { kind: 'magic', name: 'x', title: 'x' }] })!
  assert.deepEqual(d.needs.map(n => [n.kind, n.name, n.agent]), [['secret', BOT_SECRET, undefined], ['secret', 'BROKER_KEY', 'dev'], ['outside', 'phone', undefined], ['connector', 'crm', 'post']])
  assert.equal(d.start.secret, BOT_SECRET)
  // an org's own agent that may not use it yet is told apart from a missing one
  const own = answer({ steps: [one], needs: [{ kind: 'connector', name: 'mail', title: 'Почта', why: 'x', agent: 'dev' }] })!
  assert.equal(own.needs.length, 1)
})

test('needs: met once it is there, works and is open to its agent', () => {
  const n: Need[] = [{ kind: 'connector', name: 'mail', title: '', why: '', agent: 'a' }, { kind: 'secret', name: 'K', title: '', why: '' }, { kind: 'outside', name: 'p', title: '', why: '' }]
  const have = (x: Partial<Have>): Have => ({ connectors: [], secrets: [], agents: [{ name: 'a', mcp: ['mail'] }], ...x })
  assert.equal(unmet(n, have({})).length, 3)
  assert.equal(unmet(n, have({ connectors: [{ name: 'mail', status: 'error' }], secrets: [{ id: 's', name: 'K' }] })).length, 3)
  const ready = { connectors: [{ name: 'mail', status: 'connected' }], secrets: [{ id: 's', name: 'K', set: true }] }
  assert.deepEqual(unmet(n, have(ready)).map(x => x.kind), ['outside'])
  assert.deepEqual(unmet([{ ...n[2], done: true }, n[0]], have({ ...ready, agents: [{ name: 'a', mcp: [] }] })).map(x => x.kind), ['connector'])
})

test('needs: a start another program calls says what the person does outside, and that this computer alone is no address for it', () => {
  const d = (channel: string, needs: Need[] = []) => ({ ...answer({ start: { channel }, steps: [one] })!, needs }), names = (x: { needs: Need[] }) => x.needs.map(n => n.name)
  assert.deepEqual(names(outsideNeeds(d('webhook'), 'localhost')), ['sender', 'public-address'])
  assert.deepEqual(names(outsideNeeds(d('alert'), 'sdlc.example.com')), ['sender'])
  assert.deepEqual(names(outsideNeeds(d('webhook', [{ kind: 'outside', name: 'phone', title: '', why: '' }]), '127.0.0.1')), ['phone', 'public-address'])
  assert.deepEqual(names(outsideNeeds(d('cron'), 'localhost')), [])
})

test('plain: marks go, words stay', () => {
  assert.equal(plain('---\nname: x\n---\n# А\n\n- один `два`\n```\nтри\n```\n* **четыре**', 100), 'А\nодин два\nтри\nчетыре')
  assert.equal(plain(undefined, 10), '')
})

test('helper: the org\'s choice first, then an account that is signed in; a cycle by the middle model, the rest by the cheapest', () => {
  const subs = [{ id: 'a', provider: 'anthropic', models: [] }, { id: 'b', provider: 'openai', models: [] }, { id: 'c', provider: 'anthropic', models: [] }] as any[]
  assert.equal(helperSub(subs, undefined, s => s.id !== 'a')?.id, 'c')
  assert.equal(helperSub(subs, 'a', s => s.id !== 'a')?.id, 'a')
  assert.equal(helperModel(MODELS, 'anthropic'), MODELS[2])
  assert.equal(helperModel(MODELS, 'anthropic', undefined, 'cycle'), MODELS[0])
  assert.equal(helperModel(MODELS, 'anthropic', MODELS[1], 'cycle'), MODELS[0])
  // a small model chosen for the helper does the small things only
  assert.equal(helperModel(MODELS, 'anthropic', MODELS[2]), MODELS[2]); assert.equal(helperModel(MODELS, 'anthropic', MODELS[2], 'cycle'), MODELS[0])
  assert.equal(helperModel(['claude-fable-5-2', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5'], 'anthropic', undefined, 'cycle'), 'claude-opus-5-5')
  assert.equal(helperModel(['claude-fable-5-2', ...MODELS], 'anthropic', 'claude-fable-5-2', 'cycle'), 'claude-opus-5-5', 'nor does the dearest one build cycles')
  assert.equal(helperModel(['claude-fable-5-2', 'claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-5'], 'anthropic', undefined, 'cycle'), 'claude-opus-5-6', 'the newest Opus')
  assert.equal(helperModel([], 'anthropic', undefined, 'cycle'), 'claude-opus-5-6', 'offline too')
  const gpt = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-5.6-luna']   // a ChatGPT plan's own list
  assert.equal(helperModel(gpt, 'openai'), 'gpt-6-luna'); assert.equal(helperModel(gpt, 'openai', undefined, 'cycle'), 'gpt-6.2-sol')
  assert.equal(helperModel(gpt, 'openai', 'gpt-6-luna', 'cycle'), 'gpt-6.2-sol'); assert.equal(helperModel(gpt, 'openai', 'gpt-6.3-astra', 'cycle'), 'gpt-6.2-sol')
  assert.equal(helperModel(['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'], 'openai', undefined, 'cycle'), 'gpt-6.1-terra', 'a plan without Astra')
  assert.equal(helperModel(['gpt-6.2-sol', 'gpt-6-luna'], 'openai', undefined, 'cycle'), 'gpt-6.2-sol', 'of two, not the smallest')
  assert.equal(helperModel([], 'openai', undefined, 'cycle'), 'gpt-6-luna', 'a list with no middle: its newest')
})

test('store: every template is whole: its agents and skills exist, a way back leads to its own step, a person has the last word or releases', () => {
  assert.ok(cycleTemplates().length >= 30); assert.equal(new Set(cycleTemplates().map(t => t.name)).size, cycleTemplates().length)
  for (const s of SECTIONS) assert.ok(cycleTemplates().some(t => t.section === s), s)
  const agents = [ASSISTANT, ...templateTeam().map(a => a.name)], skills = templateSkills().map(s => s.name)
  for (const t of cycleTemplates()) {
    assert.ok(t.about && t.steps.length > 1, t.name)
    for (const s of t.steps) {
      assert.ok(s.title && s.about, t.name)
      if (s.kind === 'step' && !(t.scheme && !s.agent)) assert.ok(agents.includes(s.agent!) && s.ask, `${t.name}: ${s.title}`)
      if (s.skill) assert.ok(skills.includes(s.skill), `${t.name}: ${s.skill}`)
      if (!t.scheme) for (const [, to] of (s.ask ?? '').matchAll(/\[\[шаг: ([^\]]+)\]\]/g)) assert.ok(t.steps.some(x => x.title === to), `${t.name}: back to ${to}`)
    }
    if (!t.scheme) assert.ok(t.first?.title && t.first.desc && t.steps.some(s => s.kind === 'human'), t.name)
  }
})

test('store: the assistant comes with the first template that needs it and not twice; search reads names, sections and steps', () => {
  const trip = findTemplates('поездка')[0], bug = cycleTemplates().find(t => t.icon === 'bug')!
  assert.deepEqual(templateDraft(trip, []).agents, [assistant()]); assert.deepEqual(templateDraft(trip, ['assistant']).agents, []); assert.deepEqual(templateDraft(bug, []).agents, [])
  assert.equal(findTemplates('').length, cycleTemplates().length); assert.ok(findTemplates('РАЗРАБОТКА исправить').includes(bug)); assert.deepEqual(findTemplates('щщщ'), [])
})
