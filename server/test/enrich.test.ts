import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../store.ts'
import { enrichAnswer, enrichAsk } from '../enrich.ts'

// what the helper is told for each text and what of its answer reaches the field; no model is called
const dir = mkdtempSync(join(tmpdir(), 'sdlc-enrich-test-'))
const store = new Store(dir)
after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
const put = (table: Parameters<Store['put']>[0], doc: Record<string, unknown> & { id: string }, org = 'o1') => store.put(table, doc, org)
put('orgs', { id: 'o1', name: 'Org' }); put('orgs', { id: 'o2', name: 'Чужая' }, 'o2')
put('projects', { id: 'p1', orgId: 'o1', name: 'Выгрузки', key: 'PR' })
put('agents', { id: 'a1', orgId: 'o1', name: 'dev', role: 'Пишет код', skills: ['implement'], systemPrompt: 'Ты разработчик' })
put('skills', { id: 'k1', orgId: 'o1', name: 'implement', description: 'Когда пора писать код', body: '---\nname: implement\n---\n\nПочини и проверь\n' })
put('skills', { id: 'k2', orgId: 'o2', name: 'implement', description: 'чужое', body: 'чужое' }, 'o2')
put('flows', { id: 'f1', projectId: 'p1', name: 'Разработка', edges: [], nodes: [
  { id: 'in', data: { kind: 'trigger', title: 'Входящие' } }, { id: 'work', data: { kind: 'step', title: 'В работе', agent: 'dev', skill: 'implement', subtitle: 'Код', prompt: 'Дифф' } },
  { id: 'ok', data: { kind: 'human', title: 'Приёмка' } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }] })
put('tasks', { id: 't1', projectId: 'p1', flowId: 'f1', title: 'Отчёты', description: 'Выгрузка отчётов', stepId: 'work' })

const told = (body: Record<string, unknown>, has: RegExp[]) => { const a = enrichAsk(store, 'o1', body); for (const h of has) assert.match(a.prompt, h); assert.ok(!a.prompt.includes('чужое')); return a }
const refused = (body: Record<string, unknown>, why: RegExp) => assert.throws(() => enrichAsk(store, 'o1', body), why)

test('each field is told what it is for and what stands around it', () => {
  const step = told({ field: 'step', text: 'Дифф', ask: 'добавь тесты', at: { flowId: 'f1', stepId: 'work' } },
    [/Входящие; В работе \(этот шаг\), агент dev; Приёмка, человек\n/, /Агент шага dev: Пишет код/, /Подпись шага: Код/, /Скилл шага implement:\nПочини и проверь/, /Текст сейчас:\nДифф\n/, /Просьба человека: добавь тесты$/])
  assert.match(step.system, /инструкция шага/); assert.doesNotMatch(step.system, /subtasks/)
  told({ field: 'step_about', text: '', at: { flowId: 'f1', stepId: 'work' } }, [/Инструкция шага: Дифф/, /\(пусто\)/])
  told({ field: 'prompt', text: '', at: { agentId: 'a1' } }, [/Имя агента: dev/, /Кто он: Пишет код/, /implement \(Когда пора писать код\)/, /«В работе» цикла «Разработка»/])
  told({ field: 'role', text: '', at: { agentId: 'a1' } }, [/Ты разработчик/])
  told({ field: 'skill_when', text: '', at: { skillId: 'k1' } }, [/Почини и проверь/, /Его используют агенты: dev \(Пишет код\)/])
  told({ field: 'skill', text: 'x', at: { skillId: 'k1' } }, [/Когда его берут: Когда пора писать код/])
  told({ text: '', at: { title: 'PDF', flowId: 'f1', stepId: 'in', parentId: 't1' } }, [/Название задачи: PDF/, /Внутри задачи: Отчёты/, /Её описание: Выгрузка отчётов/, /Проект: Выгрузки/, /Шаги цикла «Разработка»: Входящие/])
  told({ text: '', at: { title: 'PDF', parent: 'Ещё не создана' } }, [/Внутри задачи: Ещё не создана/])
  told({ field: 'cycle', text: '', at: { title: 'Контент' } }, [/Агенты организации: dev \(Пишет код\)/])
})

test('another organization is never read', () => {
  assert.doesNotMatch(told({ field: 'skill', text: 'Мой', at: { skillId: 'k2' } }, []).prompt, /Что вокруг/)
  assert.doesNotMatch(enrichAsk(store, 'o2', { text: 'Мой', at: { title: 'x', flowId: 'f1', parentId: 't1' } }).prompt, /Разработка|Отчёты|Выгрузки/)
})

test('a skill keeps its head, unseen by the model, and its last line end; a one-line field gets one line', () => {
  const head = '---\nname: implement\ndescription: d\n---\n\n', a = enrichAsk(store, 'o1', { field: 'skill', text: `${head}Почини\n` })
  assert.doesNotMatch(a.prompt, /description: d/); assert.equal(enrichAnswer(a, { text: 'Почини' })!.text, `${head}Почини\n`)
  assert.equal(enrichAnswer(enrichAsk(store, 'o1', { field: 'role', text: 'Код' }), { text: ' Пишет\nкод ' })!.text, 'Пишет код')
})

test('subtasks come only when asked for; an empty or odd answer is no answer', () => {
  const body = { text: '', at: { title: 'PDF' } }, d = { text: 'Цель', subtasks: ['А', '', 5, ' Б '] }
  assert.deepEqual(enrichAnswer(enrichAsk(store, 'o1', { ...body, subtasks: true }), d), { text: 'Цель', subtasks: ['А', 'Б'] })
  assert.deepEqual(enrichAnswer(enrichAsk(store, 'o1', body), d)!.subtasks, [])
  for (const odd of [undefined, null, {}, { text: '  ' }, { text: ['x'] }]) assert.equal(enrichAnswer(enrichAsk(store, 'o1', body), odd), undefined)
})

test('a long text is refused whole; nothing to go on and an unknown field are refused', () => {
  refused({ field: 'skill', text: 'я'.repeat(16_001) }, /слишком длинный/)
  for (const body of [{}, { field: 'cycle' }, { field: 'prompt', at: { agentId: 'нет такого' } }]) refused(body, /Нечего обогащать/)
  refused({ field: 'secret', text: 'x' }, /Неизвестное поле/)
})
