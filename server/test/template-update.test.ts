import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../store.ts'
import { hash, updateTemplates } from '../template-update.ts'
import { templateSkills, templateSteps, templateTeam } from '../../src/templates.ts'
import { inLang } from '../lang.ts'
import { skillText } from '../../src/cycle.ts'
import { releaseService } from '../flow-fixes.ts'

// texts of the first template, as orgs have them
const SPLIT = 'Прочитай задачу, найди затронутый код, составь спеку и план с критериями приёмки. Крупное режь на подзадачи. Спеку положи файлом, в обсуждение — её суть и путь к файлу; задача сама уйдёт на разработку. Нет ответа человека: задай вопрос и остановись.'
const WORK = 'Реализуй задачу по спеке: тесты вместе с кодом, маленькие коммиты, все проверки зелёные. Баг: сначала воспроизведи (скилл repro). Итог в обсуждение и на проверку.'
const CHECK = 'Независимо сверь дифф со спекой, запусти все проверки, выпиши замечания. ПРИНЯТО: на выпуск. ВЕРНУТЬ: на разработку со списком исправлений.'
/** The planning skill as orgs had it until 2026-12-13. */
const SPEC_KIT = 'Прочитай задачу и код, которого она касается.\nЕсли человек на что-то жалуется, сначала повтори это сам, для интерфейса в браузере. Не повторилось: ищи другое место, где это может быть, или спроси.\nМелкой задаче хватит трёх строк в ответе: что не так, что сделаем, как проверим. Файл ей не нужен.\nКрупную опиши файлом на одну страницу: зачем это человеку, что он увидит, когда готово, что не делаем, какие файлы меняем и в каком порядке.\nСпроси человека только о том, от чего зависит результат и чего нет в задаче и коде.\nЕсли части полезны по отдельности, заведи их подзадачами через task_create, первой самую рискованную.'
const node = (id: string, x: number, data: object) => ({ id, type: 'stage', position: { x, y: 7 }, data: { kind: 'step', ...data } })

test('template update: untouched old steps become today\'s, planning joins the work, an edited one and a person\'s choices stay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir)
    s.put('orgs', { id: 'o1', name: 'Орг' }, 'o1')
    for (const name of ['spec-kit', 'implement', 'check']) s.put('skills', { id: name, name, body: `Свой текст ${name}` }, 'o1')
    s.put('skills', { id: 'own', name: 'own', body: 'Своё: заведи через subtask_create.' }, 'o1')
    s.put('agents', { id: 'a1', name: 'dev-opus', systemPrompt: 'Мой промпт', skills: ['implement'] }, 'o1')
    const nodes = [node('in', 0, { kind: 'trigger', title: 'Входящие' }),
      node('plan', 320, { title: 'Планирование', agent: 'dev-opus', skill: 'spec-kit', prompt: SPLIT }),
      node('work', 650, { title: 'В работе', agent: 'dev-opus', skill: 'implement', prompt: WORK, subtitle: 'Код и тесты по спеке' }),
      node('look', 950, { title: 'Мой взгляд', agent: 'dev-opus', skill: 'check', prompt: CHECK, subtitle: 'Мой подзаголовок' }),
      node('mine', 1250, { title: 'Своё', prompt: `${WORK} И ещё моё.` }), { ...node('done', 1500, { title: 'Завершено' }), data: { kind: 'end', title: 'Завершено' } }]
    const edges = [['in', 'plan'], ['plan', 'work'], ['work', 'look'], ['look', 'mine'], ['mine', 'done']].map(([source, target]) => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} }))
    s.put('flows', { id: 'f1', name: 'Разработка', nodes, edges }, 'o1')
    const flow = () => s.get('flows', 'f1') as any

    updateTemplates(s)
    assert.deepEqual(flow().nodes.map((n: any) => [n.id, n.position.x]), [['in', 0], ['work', 320], ['look', 620], ['mine', 920], ['done', 1170]], 'planning is out, the rest keeps its order and gaps')
    assert.deepEqual(flow().edges.map((e: any) => [e.source, e.target]).sort(), [['in', 'work'], ['look', 'mine'], ['mine', 'done'], ['work', 'look']])
    const [, work, look, mine] = flow().nodes.map((n: any) => n.data)
    const [w, c] = templateSteps().development
    assert.deepEqual([work.prompt, work.subtitle, work.agent], [w.prompt, w.subtitle, 'dev-opus'])
    assert.deepEqual([look.prompt, look.title, look.subtitle], [c.prompt, 'Мой взгляд', 'Мой подзаголовок'])
    assert.equal(mine.prompt, `${WORK} И ещё моё.`)
    assert.equal(skillText(String(s.get('skills', 'implement')!.body)), 'Свой текст implement', 'an edited skill stays')
    assert.equal(s.get('agents', 'a1')!.systemPrompt, 'Мой промпт')
    assert.equal(s.get('skills', 'own')!.body, 'Своё: заведи через task_create.', 'a method that is gone is named by its new name')
    assert.deepEqual(s.get('agents', 'a1')!.skills, ['implement'])
    assert.equal(updateTemplates(s), 0, 'a second start changes nothing')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// a change a person sees starts as a picture without code; the step text people already have learns it
test('template update: «В работе» of yesterday asks for a picture before the code of a visible change', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir)
    s.put('orgs', { id: 'o1', name: 'Орг' }, 'o1')
    const was = 'Сделай задачу и убедись, что она работает. В ответе скажи выпускающему, что посмотреть после выпуска и как откатить, если git revert мало.'
    s.put('flows', { id: 'f1', name: 'Разработка', nodes: [node('work', 0, { title: 'В работе', agent: 'dev', skill: 'implement', prompt: was })], edges: [] }, 'o1')
    updateTemplates(s)
    assert.match((s.get('flows', 'f1') as any).nodes[0].data.prompt, /^Если задача меняет то, что видит человек.*только картинку, без кода/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// «Планирование» is part of «В работе» now; what stood on it goes on, nothing starts anew
test('template update: tasks of the planning step go on at «В работе»; a planning step of one\'s own stays with its skill', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir)
    for (const o of ['o1', 'o2']) {
      s.put('orgs', { id: o, name: o }, o); s.put('projects', { id: `p-${o}`, orgId: o, name: 'П' }, o)
      for (const name of ['spec-kit', 'implement']) s.put('skills', { id: `${o}-${name}`, name, body: name === 'spec-kit' ? SPEC_KIT : 'Свой текст' }, o)
      s.put('agents', { id: `${o}-a`, name: 'dev-opus', skills: ['spec-kit', 'implement'] }, o)
    }
    const PLAN = 'Реши, что и в каком порядке делать. Мелкой задаче хватит одной строки, крупную разрежь на подзадачи.', TRIAGE = 'Разберись, что нужно человеку и как он поймёт, что готово.'
    const flow = (id: string, planner: string) => {
      const nodes = [node('in', 0, { kind: 'trigger', title: 'Входящие' }), node('triage', 300, { title: 'Разбор', agent: planner, skill: 'spec-kit', prompt: TRIAGE }), node('plan', 600, { title: 'Планирование', agent: planner, skill: 'spec-kit', prompt: PLAN }),
        node('inprogress', 900, { title: 'В работе', agent: 'dev-opus', skill: 'implement', prompt: 'Сделай задачу и убедись, что она работает.' })]
      return { id, name: 'Разработка', nodes, edges: nodes.slice(1).map((n, i) => ({ id: `${nodes[i].id}-${n.id}`, source: nodes[i].id, target: n.id, type: 'skill', data: {} })) }
    }
    s.put('flows', flow('f1', 'dev-opus'), 'o1'); s.put('flows', flow('f2', 'planner'), 'o2')
    const task = (id: string, stepId: string, over: object) => s.put('tasks', { id, projectId: 'p-o1', flowId: 'f1', stepId, log: [{ at: 1, text: 'создал задачу' }], ...over }, 'o1')
    task('queued', 'plan', { state: 'queued', agentRun: { step: 'plan', status: 'queued' } })
    task('asked', 'triage', { state: 'waiting' }); s.put('runs', { id: 'r1', taskId: 'asked', stepId: 'triage', step: 'Разбор', sessionId: 's1', waiting: true }, 'o1')
    task('later', 'inprogress', { state: 'waiting' })

    updateTemplates(s)
    const get = (t: 'tasks' | 'runs' | 'flows' | 'agents' | 'skills', id: string) => s.get(t, id) as any
    assert.deepEqual(get('flows', 'f1').nodes.map((n: any) => [n.id, n.position.x]), [['in', 0], ['inprogress', 300]])
    assert.deepEqual(get('flows', 'f1').edges.map((e: any) => [e.source, e.target]), [['in', 'inprogress']])
    assert.deepEqual([get('tasks', 'queued').stepId, get('tasks', 'queued').state, get('tasks', 'queued').agentRun], ['inprogress', 'queued', { step: 'inprogress', status: 'queued' }])
    assert.deepEqual([get('tasks', 'asked').stepId, get('tasks', 'asked').state, get('runs', 'r1').stepId, get('runs', 'r1').step, get('runs', 'r1').sessionId], ['inprogress', 'waiting', 'inprogress', 'Разбор', 's1'], 'the question still finds its answer')
    assert.equal(get('tasks', 'queued').log.length, 2); assert.equal(get('tasks', 'later').log.length, 1)
    assert.equal(get('skills', 'o1-spec-kit'), undefined); assert.deepEqual(get('agents', 'o1-a').skills, ['implement'])
    assert.equal(get('flows', 'f2').nodes.length, 4, 'another agent plans there: a person\'s choice'); assert.ok(get('skills', 'o2-spec-kit')); assert.deepEqual(get('agents', 'o2-a').skills, ['spec-kit', 'implement'])
    assert.equal(updateTemplates(s), 0, 'a second start changes nothing')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// an agent may not make subtasks, so no text of an org tells it to
test('template update: subtasks leave the skills, in a person\'s own copy only that sentence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir), OLD = 'Части, полезные по отдельности, заведи подзадачами через task_create, первой самую рискованную. Что отдал им, сам не делай.'
    const now = templateSkills().find(x => x.name === 'implement')!.body, line = now.split('\n').find(l => l.includes('checklist'))!
    s.put('orgs', { id: 'o1', name: 'Орг' }, 'o1')
    s.put('skills', { id: 'old', name: 'implement', body: `---\nname: implement\n---\n\n${now.replace(line, OLD)}\n` }, 'o1')
    s.put('skills', { id: 'own', name: 'mine', body: `Моё правило.\n${OLD}` }, 'o1')
    s.put('skills', { id: 'plan', name: 'spec-kit', body: SPEC_KIT }, 'o1')
    s.put('flows', { id: 'f1', name: 'Мой', nodes: [node('plan', 0, { title: 'План', agent: 'a', skill: 'spec-kit', prompt: 'Мой план' })], edges: [] }, 'o1')
    updateTemplates(s)
    const body = (id: string) => skillText(String(s.get('skills', id)!.body))
    assert.equal(body('old'), now); assert.equal(body('own'), `Моё правило.\n${line}`); assert.match(body('plan'), /checklist/)
    for (const t of [...templateSkills().map(x => x.body), body('own'), body('plan')]) assert.doesNotMatch(t, /подзадачами|подзадачей/)
    assert.equal(updateTemplates(s), 0, 'a second start changes nothing')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// what housekeeping changed stayed on the task's branch
test('service cycles people have get a release after the check, once; one whose check leads elsewhere stays', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir)
    s.put('orgs', { id: 'o1', name: 'Орг' }, 'o1'); s.put('projects', { id: 'p1', orgId: 'o1', name: 'П' }, 'o1'); s.put('skills', { id: 'ship', name: 'ship', body: 'Выпусти' }, 'o1')
    const flow = (id: string, last: object) => s.put('flows', { id, projectId: 'p1', name: 'Сервисный цикл',
      nodes: [node('gc', 300, { title: 'Сборщик мусора', agent: 'dev-sonnet', skill: 'gc' }), node('refactor', 300, { title: 'Рефакторинг', agent: 'dev-opus', skill: 'simplify' }),
        node('check', 620, { title: 'Проверка', agent: 'judge', skill: 'check' }), node('last', 920, last)],
      edges: [['gc', 'check'], ['refactor', 'check'], ['check', 'last']].map(([source, target]) => ({ id: `${source}-${target}`, source, target })) }, 'o1')
    flow('f1', { kind: 'end', title: 'Завершено' }); flow('f2', { kind: 'human', title: 'Мой взгляд' })
    const before = s.get('flows', 'f1')!, arrows = (id: string) => { const f = s.get('flows', id) as any, t = (x: string) => f.nodes.find((n: any) => n.id === x).data.title; return f.edges.map((e: any) => `${t(e.source)} → ${t(e.target)}`).sort() }

    assert.equal(releaseService(s), 1)
    assert.deepEqual(arrows('f1'), ['Выпуск → Завершено', 'Проверка → Выпуск', 'Рефакторинг → Проверка', 'Сборщик мусора → Проверка'])
    const { data, position } = (s.get('flows', 'f1') as any).nodes.find((n: any) => n.data.title === 'Выпуск')
    assert.deepEqual([data.agent, data.skill, position], ['dev-opus', 'ship', { x: 920, y: 7 }])
    assert.equal(arrows('f2').length, 3)
    s.put('flows', before, 'o1')
    assert.equal(releaseService(s), 0, 'a release a person took out stays out')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('template texts: plain lines with no markup, and every skill a step or agent names exists', () => {
  const texts = [...templateTeam().map(a => a.systemPrompt), ...templateSkills().map(s => s.body)]
  for (const t of texts) { assert.doesNotMatch(t, /[#*`<>|\[\]—]|^\s*(-|\d+\.)\s/m, t); assert.ok(t.length < 1100, `${t.length} chars`); assert.match(hash(t), /^[0-9a-f]{12}$/) }
  const have = new Set(templateSkills().map(s => s.name))
  for (const n of [...templateTeam().flatMap(a => a.skills), ...Object.values(templateSteps()).flat().map(s => s.skill).filter(Boolean)]) assert.ok(have.has(n), n)
})

// the reply has no prescribed shape; what the next step needs goes in the commit
test('template update: yesterday\'s reply formats go from skills, steps and developers of any name, a text of one\'s own stays', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir)
    s.put('orgs', { id: 'o1', name: 'Орг' }, 'o1')
    const ship = 'Влей свежую основную ветку в ветку задачи.\nВыпусти командой проекта, она описана в AGENTS.md или README. Если в этой копии её нет, влей ветку задачи в основную сам и скажи, что выкатки не было. Если команда отказала, устрани причину, а не обходи её.\nПосмотри на правку там, где ей пользуются.\nЕсли сломалось, сразу верни прежнюю версию и отправь задачу обратно в работу.\nВ ответе скажи, что выпущено, чем это подтверждено на месте, и дай команду отката. Сомнения проверяющего, которые выпуск не снял, повтори.'
    const dev = 'Ты разработчик и ведёшь задачу от просьбы до выпуска в её рабочей папке и ветке.\nЦель: у человека работает то, о чём он просил, и сделано это самой простой правкой.\nПравила репозитория лежат в AGENTS.md, CLAUDE.md или README, следуй им.\nЛишнего не добавляй. Что заметил рядом, назови одной строкой в ответе.\nПеред тем, что нельзя вернуть (удалить данные, потратить деньги, написать от имени человека), спроси.\nСекреты не попадают ни в код, ни в ответ.'
    const step = 'Если задача меняет то, что видит человек (экран, вид, карточку), сначала сделай только картинку, без кода, и спроси вопросом с ней, делать ли так. Код только после его «да».\nСделай задачу и убедись, что она работает. В ответе скажи выпускающему, что посмотреть после выпуска и как откатить, если git revert мало.'
    s.put('skills', { id: 'ship', name: 'ship', body: `---\nname: ship\ndescription: Выпуск\n---\n\n${ship}\n` }, 'o1')
    s.put('agents', { id: 'a1', name: 'dev-codex', systemPrompt: dev }, 'o1')
    s.put('agents', { id: 'a2', name: 'mine', systemPrompt: `${dev}\nИ моё.` }, 'o1')
    s.put('flows', { id: 'f1', name: 'Разработка', nodes: [node('work', 0, { title: 'В работе', prompt: step }), node('own', 300, { title: 'Своё', prompt: `${step} И моё.` })], edges: [] }, 'o1')
    updateTemplates(s)
    assert.equal(skillText(String(s.get('skills', 'ship')!.body)), templateSkills().find(x => x.name === 'ship')!.body)
    assert.equal(s.get('agents', 'a1')!.systemPrompt, templateTeam().find(x => x.name === 'dev')!.systemPrompt)
    assert.equal(s.get('agents', 'a2')!.systemPrompt, `${dev}\nИ моё.`)
    const [work, own] = (s.get('flows', 'f1') as any).nodes
    assert.equal(work.data.prompt, templateSteps().development[0].prompt)
    assert.equal(own.data.prompt, `${step} И моё.`)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// a weak model read «a person's scenario has been walked» as «a person has checked it»
test('template update: the testing step stops speaking of a person\'s scenario, each cycle in its own language', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-tpl-'))
  try {
    const s = new Store(dir), own = 'If a person’s scenario has already been walked, stop.'
    s.put('orgs', { id: 'o1', name: 'Орг' }, 'o1')
    const was = {
      ru: ['Если на этом коде сценарий человека уже прошли, ответь одной строкой и ничего не запускай. Нет: пройди его сам. Расхождение: последней строкой [[шаг: В работе]].', 'Сценарий человека, если его ещё не прошли'],
      en: ['If a person’s scenario has already been walked on this code, answer in one line and run nothing. If not, walk it yourself. If something differs: as the last line [[step: In progress]].', 'A person’s scenario, if nobody has walked it yet'],
      'zh-Hans': ['如果已在此代码上走过用户场景，用一行回答，不运行任何内容。否则自己走一遍。如有出入：最后一行写 [[step: 进行中]]。', '用户场景（若尚未走过）'],
    }
    for (const [lang, [prompt, subtitle]] of Object.entries(was)) s.put('flows', { id: lang, name: lang, nodes: [node('test', 0, { title: 'T', prompt, subtitle }), node('own', 300, { title: 'O', prompt: own })], edges: [] }, 'o1')
    inLang('ru', () => updateTemplates(s))
    for (const lang of Object.keys(was)) {
      const [step, mine] = (s.get('flows', lang) as any).nodes, now = inLang(lang, () => templateSteps().development[2])
      assert.notEqual(now.prompt, was[lang as keyof typeof was][0])
      assert.deepEqual([step.data.prompt, step.data.subtitle, mine.data.prompt], [now.prompt, now.subtitle, own], lang)
    }
    assert.equal(inLang('ru', () => updateTemplates(s)), 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
