// The texts live in locales/, not in the code, and a language is a folder there (docs/localization.md).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IntlMessageFormat } from 'intl-messageformat'
import { parseSync } from 'vite'
import { answersIn, inLang, pickLanguage, rec, said, textLanguage, tr } from '../lang.ts'
import { createApp } from '../app.ts'
import { stayNote } from '../spent.ts'
import { groupLog } from '../../src/history.ts'
import { freePort } from './port.ts'

const root = resolve(import.meta.dirname, '../..'), locales = join(root, 'locales')
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const languages = json(join(locales, 'languages.json')) as Array<{ code: string; name: string }>
const parts = readdirSync(join(locales, 'en')).filter(f => f.endsWith('.json'))
const words = (code: string, only = parts): Record<string, string> => Object.assign({}, ...only.filter(f => existsSync(join(locales, code, f))).map(f => json(join(locales, code, f))))
/** What agents are told may stay English: they answer in the person's language all the same. */
const MAY_LACK = ['prompts.json']

// ── the code ──
const sources = ['src', 'server'].flatMap(d => (readdirSync(join(root, d), { recursive: true }) as string[]).filter(f => /\.(tsx?|mjs)$/.test(f) && !f.startsWith('test')).map(f => `${d}/${f}`))
/** They look for and mend texts that were stored before there were dictionaries: the old words are what they are about. */
const OLD_TEXTS = new Set(['prompt-fixes', 'template-update', 'flow-fixes', 'cost-fixes', 'spent'].map(f => `server/${f}.ts`))
/** Names, the same in every language. */
const NAMES = /^(MetaFrame|Metaframe Task Factory|SDLC|Task Factory|MCP|skills\/|\/?SKILL\.md|Codex|Claude Code|Antigravity|OpenRouter|GitHub|Telegram)$/
const LETTER = /[\p{Script=Cyrillic}\p{Script=Han}«»]/u
type Ast = { type: string; start: number; [k: string]: unknown }

/** Texts for a person that stand in the code: letters of another script anywhere, any word in the markup or in an error for the page. */
function strayTexts(file: string, code: string): string[] {
  const lines = code.split('\n'), off = new Set<number>(), out: string[] = []
  let open = false
  lines.forEach((l, i) => { if (/\/\/ i18n:off /.test(l)) open = true; if (open || /\/\/ i18n: \S/.test(l)) off.add(i); if (/\/\/ i18n:on/.test(l)) open = false })
  const say = (n: Ast, text: string) => {
    const line = code.slice(0, n.start).split('\n').length - 1, t = text.trim().replace(/\s+/g, ' ')
    if (!off.has(line) && !NAMES.test(t)) out.push(`${file}:${line + 1} ${t.slice(0, 80)}`)
  }
  const plain = (n?: Ast): Ast[] => !n ? [] : n.type === 'Literal' && typeof n.value === 'string' ? [n] : n.type === 'ConditionalExpression' ? [...plain(n.consequent as Ast), ...plain(n.alternate as Ast)]
    : n.type === 'LogicalExpression' ? [...plain(n.left as Ast), ...plain(n.right as Ast)] : []
  const walk = (n: unknown, parent?: Ast): void => {
    if (Array.isArray(n)) return n.forEach(x => walk(x, parent))
    if (!n || typeof n !== 'object') return
    const a = n as Ast
    if (a.type === 'Literal' && typeof a.value === 'string') {
      const shown = parent?.type === 'JSXAttribute' && /^(title|placeholder|aria-label|label|alt|hint)$/.test(String((parent.name as { name: unknown }).name))
      if (LETTER.test(a.value) || shown && /\p{L}{2}/u.test(a.value)) say(a, a.value)
    }
    if (a.type === 'TemplateElement' && LETTER.test((a.value as { cooked: string }).cooked)) say(a, (a.value as { cooked: string }).cooked)
    if (a.type === 'JSXText' && /\p{L}{2}|[«»]/u.test(a.value as string)) say(a, a.value as string)
    if (a.type === 'JSXExpressionContainer' && parent?.type !== 'JSXAttribute') for (const x of plain(a.expression as Ast)) if (/\p{L}{2}/u.test(x.value as string) && !LETTER.test(x.value as string)) say(x, x.value as string)
    if (a.type === 'NewExpression' && (a.callee as { name?: string }).name === 'HttpError') for (const x of plain((a.arguments as Ast[])[1])) say(x, x.value as string)
    for (const k in a) if (k !== 'type' && typeof a[k] === 'object') walk(a[k], a)
  }
  walk(parseSync(file, code).program)
  return out
}

test('a text for people stands in the dictionaries, not in the code', () => {
  assert.deepEqual(sources.filter(f => !OLD_TEXTS.has(f)).flatMap(f => strayTexts(f, readFileSync(join(root, f), 'utf8'))), [])
  // and the scan does find one
  const found = (code: string) => strayTexts('x.tsx', code).length
  assert.deepEqual(['a = "Готово"', 'a = `${n} штук`', '<b>Done</b>', '<b title="Close it" />', '<b>{ok ? "Yes" : no}</b>', 'throw new HttpError(400, "No such task")', 'a = "完成"', '<b className="flex">{n}</b>', 'log("started")'].map(found), [1, 1, 1, 1, 1, 1, 1, 0, 0])
})

test('every key the code asks for is there, and nothing in the dictionaries is left over', () => {
  const code = sources.map(f => readFileSync(join(root, f), 'utf8')).join('\n'), en = words('en')
  const asked = new Set([...code.matchAll(/['"`]((?:ui|shared|server|events|templates|prompts)\.\w+\.\w+)['"`]/g)].map(m => m[1]))
  assert.deepEqual([...asked].filter(k => !(k in en)), [])
  // an event stays for the records it was written into
  assert.deepEqual(Object.keys(en).filter(k => !k.startsWith('events.') && !asked.has(k)), [])
})

// ── the dictionaries ──
type Part = { type: number; value: string; options?: Record<string, { value: Part[] }> }
const paramsOf = (text: string): string[] => {
  const out = new Set<string>()
  const walk = (ps: Part[]) => { for (const p of ps) { if (p.type !== 0 && p.type !== 7) out.add(p.value); for (const o of Object.values(p.options ?? {})) walk(o.value) } }
  walk(new IntlMessageFormat(text, 'en', undefined, { ignoreTag: true }).getAst() as unknown as Part[])
  return [...out].sort()
}
for (const { code, name } of languages) test(`${name}: every message is there, can be read and takes the same parameters`, () => {
  const needed = parts.filter(f => !MAY_LACK.includes(f) || existsSync(join(locales, code, f))), en = words('en', needed), own = words(code, needed)
  assert.deepEqual(Object.keys(en).filter(k => !own[k] && en[k]), [], 'missing')
  assert.deepEqual(Object.keys(own).filter(k => !(k in en)), [], 'not in English')
  for (const f of needed) for (const k of Object.keys(json(join(locales, code, f)))) assert.equal(k.split('.')[0], f.slice(0, -5), `${k} is in ${f}`)
  // a parameter a language has no use for may be left out; one nobody gives may not be asked for
  const known = (k: string) => new Set([...paramsOf(en[k]), ...paramsOf(words('ru', needed)[k] ?? '')])
  assert.deepEqual(Object.keys(own).filter(k => paramsOf(own[k]).some(p => !known(k).has(p))), [])
})

test('a message gets just what it has a place for: a sentence is not handed to a word that reads the same', () => {
  const texts = ['en', 'ru'].map(l => words(l)), odd: string[] = []
  for (const f of sources) {
    const code = readFileSync(join(root, f), 'utf8')
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (!n || typeof n !== 'object') return
      const a = n as Ast, [key, given] = (a.type === 'CallExpression' ? a.arguments : []) as Array<Ast | undefined>, k = key?.type === 'Literal' ? String(key.value) : ''
      if (k in texts[0] && (!given || given.type === 'ObjectExpression')) {
        const props = (given?.properties ?? []) as Array<Ast & { key?: { name?: string } }>, has = props.map(p => p.key?.name), wants = new Set(texts.flatMap(t => paramsOf(t[k] ?? '')))
        if (has.some(p => p && !wants.has(p)) || has.every(Boolean) && [...wants].some(p => !has.includes(p))) odd.push(`${f} ${k}: given ${has}, wants ${[...wants]}`)
      }
      for (const x in a) if (x !== 'type' && typeof a[x] === 'object') walk(a[x])
    }
    walk(parseSync(f, code).program)
  }
  assert.deepEqual(odd, [])
})

test('a new language is a folder and a line of the list: no code knows it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-locales-'))
  try {
    mkdirSync(join(dir, 'eo'))
    writeFileSync(join(dir, 'languages.json'), JSON.stringify([{ code: 'eo', name: 'Esperanto', match: ['eo'] }]))
    writeFileSync(join(dir, 'eo', 'server.json'), JSON.stringify({ 'server.app.there_is_no_such_language': 'Ne estas tia lingvo' }))
    writeFileSync(join(dir, 'eo', 'events.json'), JSON.stringify({ 'events.board.moves_to': 'movas al “{dataTitle}”' }))
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `
      const l = await import(${JSON.stringify(join(root, 'server/lang.ts'))})
      const code = l.pickLanguage(['xx', 'eo-XX', 'en'])
      console.log(JSON.stringify(l.inLang(code, () => [code, l.tr('server.app.there_is_no_such_language'), l.said('переносит на «Testo»'), l.tr('shared.flow_edit.done')])))`], { env: { ...process.env, SDLC_LOCALES: dir }, encoding: 'utf8' })
    assert.deepEqual(JSON.parse(out), ['eo', 'Ne estas tia lingvo', 'movas al “Testo”', 'Done'], 'what it lacks is in English')
  } finally { rmSync(dir, { recursive: true, force: true }) }
  // the page takes the folders as they are, and nothing names the languages that came with a folder
  assert.match(readFileSync(join(root, 'src/language.ts'), 'utf8'), /import\.meta\.glob[^(]*\('\.\.\/locales\/\*/)
  assert.deepEqual(sources.filter(f => /['"`]zh-\w+['"`]/i.test(readFileSync(join(root, f), 'utf8'))), [])
})

// ── records ──
test('a record is kept in one language and read in one’s own; a text of a person stays as it is', () => {
  const moved = inLang('en', () => rec('events.board.moves_to', { dataTitle: 'Выпуск' }))
  assert.equal(moved, 'переносит на «Выпуск»')
  assert.deepEqual(['ru', 'en', 'zh-Hans'].map(l => inLang(l, () => said(moved))), ['ru', 'en', 'zh-Hans'].map(l => inLang(l, () => tr('events.board.moves_to', { dataTitle: 'Выпуск' }))))
  for (const own of ['Почините вход, пожалуйста', 'Fix the sign-in, please', '']) for (const l of ['ru', 'en', 'zh-Hans']) assert.equal(inLang(l, () => said(own)), own)
  // every kind of record finds its way back
  const ru = words('ru', ['events.json']), lost: string[] = []
  for (const [key, text] of Object.entries(ru)) {
    const kinds = new Map<string, unknown>()
    const walk = (ps: Part[]) => { for (const p of ps) { if (p.type === 7 || p.type === 0) continue; kinds.set(p.value, p.type === 6 || p.type === 2 ? 5 : p.type === 5 ? Object.keys(p.options!).find(o => o !== 'other') === 'true' ? true : 'other' : kinds.get(p.value) ?? 'Рябина'); for (const o of Object.values(p.options ?? {})) walk(o.value) } }
    walk(new IntlMessageFormat(text, 'ru', undefined, { ignoreTag: true }).getAst() as unknown as Part[])
    const made = inLang('en', () => rec(key, Object.fromEntries(kinds)))
    const back = inLang('en', () => said(made))
    if (made.replace(/Рябина/g, '').match(/[а-яё]{4}/i) && /[а-яё]{4}/i.test(back.replace(/Рябина/g, ''))) lost.push(`${key}: ${made} → ${back}`)
  }
  assert.deepEqual(lost, [])
})

test('a task’s history is read in one’s own language, every kind of row, old records too', () => {
  // as they stand in the data: a run's end, a question, an answer, a stop, a failure, a limit, a return, a person's changes, and what the step took
  const log = [
    ['создаёт задачу', 'Anna'], ['меняет: описание, приоритет высокий', 'Anna'], ['Запущено вручную: шаг «Build»'], ['Рабочая ветка sdlc/shop-1'],
    ['dev начал работу на шаге «Build»', 'dev'], ['dev закончил за 6 с, $0.06', 'dev'], ['dev закончил за 12 мин, $1.20', 'dev'], ['dev ждёт ответа в обсуждении', 'dev'], ['dev ответил в обсуждении за 8 с, $0.02', 'dev'],
    ['Остановлено вручную', 'Anna'], ['Подписка «Max» исчерпала лимит, задача ждёт, пока он обновится'], ['Задача ушла на шаг «Review» · агент 6 с, ждала ответа 2 ч 5 мин, очередь 3 мин', 'dev'],
    ['dev не закончил: Движок завершился с кодом 1: boom'], ['Возвращено на доработку: шаг «Build» · агент 41 с', 'checker'], ['Задача ушла на шаг «Acceptance» · ожидание 2 мин, работа 7 мин'],
  ].map(([text, by], at) => ({ at, text, by }))
  const rows = (lang: string) => inLang(lang, () => groupLog(log).flatMap(g => [...(g.step ? [`# ${g.step}`] : []), ...g.rows.map(r => [r.head, r.body].filter(Boolean).join(': '))]))
  for (const lang of ['en', 'zh-Hans']) assert.deepEqual(rows(lang).filter(r => /[а-яё]/i.test(r)), [], lang)
  const en = rows('en')
  for (const row of ['finished in 6 s, $0.06', 'agent 6 s, waited for an answer 2 h 5 min, queue 3 min', 'dev did not finish: The engine ended with code 1: boom', '# Build', '# Review', '# Acceptance']) assert.ok(en.includes(row), `${row}\n${en.join('\n')}`)
  assert.ok(!en.includes('agent 41 s'), 'the agent’s time alone is said by its end')
  assert.ok(rows('ru').includes('закончил за 6 с, $0.06'))
  // and what the server writes today is one of them
  const min = 60_000, note = stayNote({ stepId: 'work', spent: { steps: {}, visit: { step: 'work', agent: 6000, person: 125 * min, queue: 3 * min } } }, 0)
  assert.equal(note, ' · агент 6 с, ждала ответа 2 ч 5 мин, очередь 3 мин')
})

// ── whose language ──
test('the language: what was asked for, else English; a text shows its own', () => {
  assert.deepEqual([['de', 'ru-RU;q=0.9'], ['zh-CN'], ['zh-TW', 'en'], ['en-GB'], ['xx']].map(a => pickLanguage(a)), ['ru', 'zh-Hans', 'zh-Hans', 'en', undefined])
  assert.deepEqual([textLanguage('Почини login'), textLanguage('修复登录 bug'), textLanguage('Fix the sign-in', 'ru'), textLanguage('…', 'ru'), textLanguage('API login', 'ru'), textLanguage('Fix it')], ['ru', 'zh-Hans', 'en', 'ru', 'ru', 'en'])
  // instructions in another language than the task's end with the word to answer in the task's
  assert.equal(inLang('ru', () => answersIn('Ты разработчик')), 'Ты разработчик')
  assert.match(inLang('en', () => answersIn('Ты разработчик')), /^Ты разработчик\n\nWrite everything .*English/)
  assert.match(inLang('zh-Hans', () => answersIn('You are a developer')), /简体中文/)
})

process.env.SDLC_CLAUDE_BIN = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sdlc-i18n-')), port = await freePort(), base = `http://127.0.0.1:${port}`
const app = createApp({ dataDir: dir, port, host: '127.0.0.1', maxRuns: 1, log: () => {} })
let cookie = ''
const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie'); if (set && !cookie) cookie = set.split(';')[0]
  return await res.json() as any
}
const put = (table: string, doc: Record<string, unknown>) => req('POST', '/api/ops', { client: 'c1', ops: [{ table, op: 'put', id: doc.id, doc }] })
before(() => app.listen())
after(async () => { await app.close(true); rmSync(dir, { recursive: true, force: true }) })

test('the server answers in the language of the page, else of the browser; the choice is kept with the person', async () => {
  const wrong = (headers: Record<string, string>) => req('POST', '/api/auth/login', { email: 'no@example.com', password: 'long-enough-1' }, headers).then(b => b.error as string)
  const [en, ru, zh, chosen] = [await wrong({ 'accept-language': 'en-US,en' }), await wrong({ 'accept-language': 'ru-RU,ru;q=0.9' }), await wrong({ 'accept-language': 'zh-CN' }), await wrong({ 'accept-language': 'ru', cookie: 'lang=en' })]
  assert.match(ru, /[а-я]/); assert.match(zh, /\p{Script=Han}/u); assert.match(en, /^[\x20-\x7e’“”]+$/); assert.equal(chosen, en)
  await req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'long-enough-1' }, { 'accept-language': 'zh-CN' })
  assert.equal((await req('GET', '/api/me')).user.lang, 'zh-Hans', 'the one they signed up in')
})

test('an agent is told its task in the language of the task, whatever the server and the person speak', async () => {
  await put('orgs', { id: 'o1', name: 'Org', createdAt: 0 }); await put('projects', { id: 'p1', orgId: 'o1', name: 'App', key: 'APP', createdAt: 0 })
  await put('agents', { id: 'dev', orgId: 'o1', name: 'dev', engine: 'claude-code', model: 'claude-haiku-5-5', systemPrompt: 'Ты разработчик', createdAt: 0 })
  await put('flows', { id: 'f', projectId: 'p1', name: 'Work', color: '#000', updatedAt: 0, nodes: [{ id: 'in', data: { kind: 'trigger', title: 'In' } }, { id: 'work', data: { kind: 'step', title: 'Work', agent: 'dev' } }, { id: 'done', data: { kind: 'end', title: 'Done' } }],
    edges: [{ id: 'a', source: 'in', target: 'work' }, { id: 'b', source: 'work', target: 'done' }] })
  app.store.put('subscriptions', { id: 's1', orgId: 'o1', name: 's1', provider: 'anthropic', kind: 'plan', models: [], configDir: join(dir, 'acct'), createdAt: 1 }, 'o1', 'test')
  const system = async (id: string, key: number, title: string) => {
    await put('tasks', { id, projectId: 'p1', flowId: 'f', key, title, stepId: 'work', state: 'queued', priority: 'normal', costUsd: 0, createdAt: key, updatedAt: key })
    const run = () => (app.store.all('runs') as any[]).find(r => r.taskId === id)
    for (const end = Date.now() + 8000; !run()?.config?.systemPrompt || run().status === 'running';) { if (Date.now() > end) throw new Error(`no run: ${JSON.stringify(app.store.get('tasks', id))}`); await new Promise(r => setTimeout(r, 20)) }
    return String(run().config.systemPrompt)
  }
  const [en, ru, zh] = [await system('t1', 1, 'Fix the sign-in on the phone'), await system('t2', 2, 'Почини вход с телефона'), await system('t3', 3, '修复手机登录')]
  assert.match(en, /You are working on tasks|You work on tasks/); assert.match(en, /in this language: English/)
  assert.match(ru, /Ты работаешь над задачами/); assert.doesNotMatch(ru, /на языке «/)
  assert.match(zh, /in this language: 简体中文/)
})
