import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixText, PROMPT_FIXES } from '../prompt-fixes.ts'
import { askFiles, onePicture, stepEnd, takeAsks, takeRoute } from '../../src/cycle.ts'
import { answersText, aroundOf, questionOf } from '../../src/question-text.ts'
import { templateSkills, templateTeam } from '../../src/templates.ts'

const OLD_RULES = 'Ты тестер.\nПравила работы в цикле:\n- Начни с task_get: прочитай описание, обсуждение и список шагов. Не угадывай то, что там написано.\n' +
  '- Работай только в своей рабочей папке (git worktree задачи). Не трогай чужие ветки и main.\n' +
  '- Пиши в task_comment коротко и по делу: что сделал, что проверил, что осталось. Не копируй код в комментарии.\n' +
  '- Закончил: task_comment с итогом, затем task_move на нужный шаг. Заблокирован или не хватает решения человека: задай вопрос в task_comment и не двигай задачу вперёд.\n' +
  '- Не выдумывай факты и не говори «готово», пока не запустил проверку сам. Секреты в комментарии и коммиты не попадают.'

test('prompt fixes: the old template cycle rules lose task_get/task_comment, the rest stays', () => {
  const out = fixText(OLD_RULES)
  assert.equal(out, 'Ты тестер.\nПравила работы:\n- Работай только в своей рабочей папке (git worktree задачи). Не трогай чужие ветки и main.\n' +
    '- Не выдумывай факты и не говори «готово», пока не запустил проверку сам. Секреты в ответ и коммиты не попадают.')
  assert.equal(fixText(out), out, 'idempotent')
  assert.equal(fixText('Мой промпт: зови task_get когда хочешь.'), 'Мой промпт: зови task_get когда хочешь.', 'the owner\'s own text is not touched')
})

test('prompt fixes: the templates already carry the new text, with no task_get or task_comment for the step\'s result', () => {
  for (const t of [...templateTeam().map(a => a.systemPrompt), ...templateSkills().map(s => s.body)]) {
    assert.doesNotMatch(t.replace('положи его в обсуждение через task_comment', '').replace('Сверь отчёт исполнителя с журналом его запуска: task_get, в log', ''), /task_get|task_comment|task_move/, 'only the plan of a large task is said before the end, and only the worker\'s log is asked for')
    assert.doesNotMatch(t, /и есть (твой )?итоговый ответ|таблица критериев|Сильные стороны/, 'no template asks for a long reply')
    assert.equal(fixText(t), t)
  }
  assert.equal(templateTeam().length, 5); assert.equal(templateSkills().length, 6)
  for (const [a] of PROMPT_FIXES) assert.ok(a.length > 8)
})

test('prompt fixes: the server brings the agents and skills orgs already have up to date at start', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { Store } = await import('../store.ts')
  const { fixPrompts } = await import('../prompt-fixes.ts')
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-fix-'))
  try {
    const store = new Store(dir)
    store.put('agents', { id: 'a1', name: 'tester', systemPrompt: OLD_RULES }, 'o1')
    store.put('agents', { id: 'a2', name: 'mine', systemPrompt: 'Свой промпт' }, 'o1')
    store.put('skills', { id: 's1', name: 'x', body: '1. task_get: выпиши ожидаемое и фактическое' }, 'o2')
    store.put('flows', { id: 'f1', name: 'Разработка', nodes: [{ id: 'plan', data: { kind: 'step', title: 'План', prompt: 'Составь спеку. Выложи спеку в обсуждение и передай на разработку.' } }, { id: 'done', data: { kind: 'end', title: 'Завершено' } }] }, 'o1')
    assert.equal(fixPrompts(store), 3)
    assert.equal((store.get('flows', 'f1')!.nodes as any[])[0].data.prompt, 'Составь спеку. Спеку положи файлом, в обсуждение — её суть и путь к файлу; задача сама уйдёт на разработку.')
    assert.doesNotMatch(String(store.get('agents', 'a1')!.systemPrompt), /task_get|task_comment/)
    assert.equal(store.get('agents', 'a2')!.systemPrompt, 'Свой промпт')
    assert.equal(store.get('skills', 's1')!.body, '1. Выпиши из задачи ожидаемое и фактическое')
    assert.equal(fixPrompts(store), 0, 'a second start changes nothing')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('no rule asks for a report file beside the reply', async () => {
  const { HANDOFF, CALL_END } = await import('../../src/cycle.ts')
  // $SDLC_RUN_DIR stays named only as where a picture the work made is saved
  for (const t of [HANDOFF(), CALL_END()]) { assert.doesNotMatch(t, /файлом|Подробности/); assert.match(t, /Текстовых файлов \(\.md, \.txt\) не прикладывай, если человек не просил/) }
  assert.equal(fixText('Пиши коротко: что сделал, чем проверил, что осталось; вместо кода ссылки файл:строка.'), 'Пиши коротко, как в чате: итог и что дальше.')
  assert.equal(fixText('Затем таблица критериев, запуски, пронумерованные замечания, «Не оценивал» с причиной.'), 'Затем только то, что исправить.')
  // a list of checks is asked for neither by a text fixed now nor by one an earlier start saved
  for (const was of ['Что сделано (3-5 пунктов), как проверить (команды), результаты тестов, отклонения от спеки с причиной, что осталось.', 'Коротко, по строке: что сделано, главная проверка с итогом, отклонения от спеки, что осталось.']) assert.equal(fixText(was), 'Что изменилось для человека, одной-двумя фразами.')
  for (const [, to] of PROMPT_FIXES) assert.doesNotMatch(fixText(to), /главная проверка|о запусках|Запуски:|число тестов/)
})

test('prompt fixes: a step chosen with the task_move tool becomes the reply\'s last line', () => {
  assert.equal(fixText('При последних двух вызови task_move в этот же шаг: задача подождёт.'), 'При последних двух закончи ответ строкой [[жду ответа]]: задача подождёт.')
  assert.equal(fixText('ВЕРНУТЬ: task_move в «В работе» со списком.'), 'ВЕРНУТЬ: последней строкой [[шаг: <id>]] в «В работе» со списком.')
  assert.equal(fixText('закрой эту задачу через task_move в «Завершено».'), 'закрой эту задачу последней строкой [[шаг: done]].')
})

test('the question line: its answers, the advised one, and words that only look like it', () => {
  assert.deepEqual(takeAsks('Есть два пути.\n\n**[[вопрос: Где хранить? | В базе* | В файле (как сейчас)]]**'),
    { text: 'Есть два пути.\n\n**Где хранить?**\n\nВ базе · В файле (как сейчас)', asks: [{ text: 'Где хранить?', options: [{ text: 'В базе', good: true }, { text: 'В файле (как сейчас)' }] }] })
  assert.deepEqual(takeAsks('[[вопрос: Как назвать?]]').asks, [{ text: 'Как назвать?', options: [] }])
  for (const same of ['```\n[[вопрос: А? | Б]]\n```', 'Строка [[вопрос: А? | Б]] внутри']) assert.deepEqual(takeAsks(same), { text: same, asks: [] })
})

test('one picture on every answer is the question\'s, shown once', () => {
  const { asks } = takeAsks('[[вопрос: Какой слой? | А (corner.png) | Б (corner.png) | Ц (corner.png)]]\n[[файл: /w/corner.png]]')
  assert.deepEqual(askFiles(asks, new Map([['corner.png', 'f1']])), [{ text: 'Какой слой?', options: [{ text: 'А' }, { text: 'Б' }, { text: 'Ц' }], files: ['f1'] }])
  // without the line under it too; an answer's own picture stays its own
  assert.deepEqual(onePicture({ text: 'Q', options: [{ text: 'А', file: 'f1' }, { text: 'Б', file: 'f1' }, { text: 'В', file: 'f2' }] }),
    { text: 'Q', options: [{ text: 'А' }, { text: 'Б' }, { text: 'В', file: 'f2' }], files: ['f1'] })
  const own = { text: 'Q', options: [{ text: 'А', file: 'f1' }, { text: 'Б', file: 'f2' }] }
  assert.equal(onePicture(own), own)
  assert.match(stepEnd('Проверка'), /у каждого ответа своя картинка/)
})

test('a message without prepared answers is asked by its question, not by its beginning', () => {
  assert.equal(questionOf('Сделал **три** вещи.\n\nНашёл ещё одну. Какой разделитель взять?\n\nЖду.'), 'Нашёл ещё одну. Какой разделитель взять?')
  assert.equal(questionOf(`${'Длинно. '.repeat(60)}Берём?`).length <= 220, true); assert.equal(questionOf('Готово.\n\nДальше выпуск.'), 'Готово.')
  // a long result that asks nothing is shown once, whole: no piece of it stands as a question under it
  const result = 'The cart adds the items up now. '.repeat(12).trim()
  assert.equal(questionOf(result), ''); assert.equal(aroundOf(result, [questionOf(result)]), result)
  // the card keeps what the agent explains and drops only what it shows apart: the question and the answers
  const { text, asks } = takeAsks('Сделал картинку: в «Подключить аккаунт» появится строка Google.\n\n- Один аккаунт на организацию.\n\n[[вопрос: Делать так? | Да* | Нет, по-другому]]')
  assert.equal(aroundOf(text, asks.map(a => a.text), asks.map(a => a.options.map(o => o.text).join(' · '))), 'Сделал картинку: в «Подключить аккаунт» появится строка Google.\n\n- Один аккаунт на организацию.')
  assert.equal(aroundOf('Сделал **три** вещи.\n\nНашёл ещё одну. Какой разделитель взять?', ['Нашёл ещё одну. Какой разделитель взять?']), 'Сделал **три** вещи.')
  // the question on the next line of the explanation, with prepared answers or without
  const next = takeAsks('Добавлю Google в раздел подписок.\n[[вопрос: Делать так? | Да* | Нет]]')
  assert.equal(aroundOf(next.text, next.asks.map(a => a.text), ['Да · Нет']), 'Добавлю Google в раздел подписок.')
  const bare = 'Добавлю Google в раздел подписок.\nДелать так?'
  assert.equal(aroundOf(bare, [questionOf(bare)]), 'Добавлю Google в раздел подписок.')
  // several questions show no common text above them, so each is asked whole
  assert.match(stepEnd('Проверка'), /каждый полный сам по себе/)
  assert.equal(answersText([{ text: 'А?', options: [] }], ['Да']), 'Да'); assert.equal(answersText([{ text: 'А?', options: [] }, { text: 'Б?', options: [] }], ['Да', 'Нет']), '**А?**\nДа\n\n**Б?**\nНет')
})

test('the route line: found at the end of a reply, however it is dressed, and cut out of it', () => {
  assert.deepEqual(takeRoute('Готово.\n\n**[[шаг: work]]**'), { text: 'Готово.', route: { step: 'work' } })
  assert.deepEqual(takeRoute('Какой цвет?\n`[[жду ответа]]`\n'), { text: 'Какой цвет?', route: { wait: true } })
  assert.deepEqual(takeRoute('[[Шаг: «В работе»]]'), { text: '', route: { step: 'В работе' } })
  assert.deepEqual(takeRoute('Нашёл.\n[[репозиторий: ~/app]]\n[[жду ответа]]'), { text: 'Нашёл.', route: { wait: true }, repo: '~/app' })
  assert.deepEqual(takeRoute('Строка [[шаг: x]] внутри текста'), { text: 'Строка [[шаг: x]] внутри текста' })
})
