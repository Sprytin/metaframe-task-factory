/**
 * Brings the texts an org got from an older template to the current one (src/templates.ts) at server start. An org keeps
 * its own copies, so a simpler template alone would change nothing for the people who already work here.
 * A text is replaced only when its hash is a known old template's: one a person changed, even by a word, stays. Steps,
 * arrows, agents, models and places are not touched, except the planning step before «В работе» of the same agent: its work
 * is in the skill of «В работе» now, so it goes and its tasks stand on «В работе» with their session, queue and questions.
 * When a template text changes, add the old one's hash here (`hash(text)`).
 */
import { createHash } from 'node:crypto'
import { inLang, textLanguage } from './lang.ts'
import type { Doc, Store } from './store.ts'
import { templateSkills, templateSteps, templateTeam } from '../src/templates.ts'
import { skillText } from '../src/cycle.ts'
import { removeStep, type FlowShape } from './flow-edit.ts'

export const hash = (s: string) => createHash('sha256').update(s.trim()).digest('hex').slice(0, 12)
const set = (s: string) => new Set(s.split(' '))

const OLD_AGENTS = set('3262b19ce2ea c10b53609c20 9263b40529b9 4f803bbea4cf db915b625864 109e4c75f2f0 f6b50eb8c4b5 beee91d66621 8ec303d23dba ' +
  '883a972073ae 738b6f1486fa 42ca6b626bfb 5908ffd979c4 ecac27ba86e4 5d02cbe5ac9d dc29bd134784 bc9a18589727 623b2e16ad6a ' +
  'c1668a7fc718 a52f392414ac 14322c438463 c641e48c1360 70e93159646b 4b927da6d7c6 5691ad5be9af c719af543800 2c2502a29f3e ' +
  '66ce18cf40b9 8fe43a960ec3')
const OLD_SKILLS = set('dcf394af12bf 4b8361460595 284dbf26ee38 802d3af16414 c06ef90e8f3f 02a47d2d3c5d edf6c6407ac9 93be671a08ca 0cd100d2da74 ' +
  '812d099e0e3d ae4e70ab1a06 8a97b1da100f 4c926c537078 b7fcb8cc92f8 821a0841653e 8a5b6dec258c 16c9bba4eee3 a0d28f2d8da5 ' +
  '81afda819b78 58ba75903baf 4dc0073f4516 75d0eb2375f7 3fd6268e794d 0dc84c1fc019 cc218e72aaf7 b90909881e25 26c9311fd3e0 ' +
  '8ff8a6fd3fdb fa7d33fc5f56 13c9eca85850 33cb5cc12424 285603c49013 e10259c3f95e 100fcd1ca33c 5a2010f12136 efeccbf2a53b ' +
  'b46370b21f96 0183887ee9f3 fcfee8fc147c b7f399ba042a f349344f4ca0 e76010e82708 37d4262bd9f5 7f421078774e d3793e6aa3b9 ' +
  '7551b7f6c47c 1ff8e1087427 0c9db82e5f75 8c400928fdcb 2ca23e7cfbf6 e05ccafddcee ' +
  'e7fcb13ba961 da42db2bd96d 3d72d7081516 d0441ee23903 7026aa62c038 4f44dfd85abe d1b2942ce3cc a85f55b727a3 ' +
  'aea239d63cbf 7e8d5de92af6 8f6baae56f3e')
/** Old step instructions by the step of today that took them over. */
const OLD_STEPS: { [C in 'development' | 'service']: Record<string, string> } = {
  development: {
    'В работе': '8f8a056d6f4f a0f860ec0bd2 8f8c60f83188 bb8d74949437 48a2d073f3f4 0817b38a3659 57f3cb2eadbe',
    'Ревью': '338e7ede3d73 e6f440c77fbe 5adf045ac347 14f40ea72535',
    'Тестирование': '231db41bbc44 99425564c417 5ef8ecf43c10 6347fde328bf b2965cd3efe9 57f0fe6675ef',
    'Выпуск': 'bba547fac28f 305bad1248c5 9d332c1c4177 dfb564a90c6d',
  },
  service: {
    'Сборщик мусора': 'd993b69e64b2 1c00032c1a3e 882ee3f3a088',
    'Рефакторинг': '13aa1bbc532f eff82731c0de 6a24243fd45f',
    'Проверка': '83c7353eedd8 2327a52852e6 9ce0be5a17af',
  },
}
/** Instructions of the template's planning steps («Разбор», «Планирование»), gone since 2026-12-13. */
const PLANNING = set('0e69bd5e58cb 1e825ae0c24f e8464bb6192f 10fe59733d26 b3f7bde0f17e 996f9e46c8e6 5981f1153199 ebb50ca16e22 0c22c3aad88d')
const OLD_SUBTITLES = new Set(['Спека, критерии приёмки, подзадачи', 'Код и тесты по спеке', 'Независимый агент сверяет со спекой', 'Слияние, smoke, план отката',
  'Мёртвый код, старые ветки, протухшие задачи', 'Самое запутанное место за неделю', 'Ничего не сломано, тесты зелёные', 'Спека и критерии приёмки',
  'План: файлы, интерфейсы, тесты', 'Код и тесты по плану', 'Независимое чтение диффа', 'Проверка по критериям приёмки',
  'Сценарий человека, если его ещё не прошли', 'A person’s scenario, if nobody has walked it yet', '用户场景（若尚未走过）'])
/**
 * Which skill does the work of a retired one; none: nothing does, the name just leaves the lists. A planning skill has no
 * heir: `implement` on a step of a person's own that only plans would do the work there, so such a step keeps the old one.
 */
const HEIR: Record<string, string | undefined> = {
  'spec-kit': undefined, 'task-split': undefined, 'writing-plans': undefined, 'repro': 'implement', 'test-driven-development': 'implement', 'systematic-debugging': 'implement',
  'receiving-code-review': 'implement', 'webapp-testing': 'implement', 'code-review': 'check',
  'verification-before-completion': undefined, 'triage': undefined, 'project-manager': undefined,
}
const PLANS = ['spec-kit', 'task-split', 'writing-plans']
const text = (name: string) => templateTeam().find(a => a.name === name)!.systemPrompt
/** The developer's text until 2026-12-24: agents of any name were made with it. */
const DEV = '8fe43a960ec3'
/** Agents of the first template that orgs still have under their old names. */
const FORMER: Record<string, string> = {
  get 'dev-opus'() { return text('dev') }, get 'dev-sonnet'() { return text('dev') },
  planner: 'Ты разбираешь задачу до начала работы: чего хочет человек, что уже есть, как понять, что готово.\nСпрашивай только о том, от чего зависит результат. Остальное реши сам и назови выбор.\nСекреты в ответ не попадают.',
  'ops-haiku': 'Ты быстро разбираешь входящее: что случилось, что от нас нужно, насколько срочно.\nФакты отделяй от догадок.\nСекреты в ответ не попадают.',
}

/**
 * What changes in people's own texts too: a method's old name, and the template's words that told an agent to make
 * subtasks, which the server refuses since 2026-12-13.
 */
const OLD_WORDS: Array<[string, string]> = [
  ['subtask_create', 'task_create'],
  ['Части, полезные по отдельности, заведи подзадачами через task_create, первой самую рискованную. Что отдал им, сам не делай.', 'Части крупной заведи чек-листом этой же задачи: task_update, checklist, самая рискованная первой. Делай их по порядку в этой сессии, готовую сразу отмечай. Подзадачи не заводи.'],
  ['Если части полезны по отдельности, заведи их подзадачами через task_create, первой самую рискованную.', 'Части крупной заведи чек-листом этой же задачи: task_update, checklist, самая рискованная первой.'],
  ['Спорное оформи подзадачей через task_create.', 'Спорное оформи отдельной задачей через task_create.'],
  ['в спеку и план, режет на подзадачи', 'в спеку и план'],
]
const reword = (s: string) => OLD_WORDS.reduce((out, [a, b]) => out.replaceAll(a, b), s)

type N = { id: string; data: { title?: string; subtitle?: string; skill?: string; prompt?: string } }

/** Takes the template's planning steps out of a cycle; true when it had one. */
function dropPlanning(store: Store, f: Doc & { nodes?: N[] }, orgId: string): boolean {
  let shape = f as unknown as FlowShape
  const plans = shape.nodes.filter(n => n.data.prompt && PLANNING.has(hash(n.data.prompt))).sort((a, b) => b.position.x - a.position.x)   // from the last: «Разбор» leads to «Планирование»
  for (const plan of plans) {
    const next = shape.edges.filter(e => e.source === plan.id).map(e => shape.nodes.find(n => n.id === e.target))
    const to = next[0], skill = String(to?.data.skill)
    if (!to || next.length !== 1 || (skill !== 'implement' && HEIR[skill] !== 'implement') || to.data.agent !== plan.data.agent) continue   // somebody's own order of work
    const dx = Math.max(0, to.position.x - plan.position.x)
    const cut = removeStep(shape, plan.id)
    shape = { edges: cut.edges, nodes: cut.nodes.map(n => n.position.x > plan.position.x ? { ...n, position: { ...n.position, x: n.position.x - dx } } : n) }
    for (const t of store.find('tasks', 'flowId', f.id, orgId)) if (t.stepId === plan.id) {
      const run = t.agentRun as { step?: string } | undefined
      const log = [...(t.log as unknown[] ?? []), { at: Date.now(), text: `«${plan.data.title}» теперь часть шага «${to.data.title}»` }]
      store.patch('tasks', t.id, { stepId: to.id, log, ...(run ? { agentRun: { ...run, step: to.id } } : {}) }, 'server')
      // a question asked there and a run stopped there are looked up by the step
      for (const r of store.find('runs', 'taskId', t.id, orgId)) if (r.stepId === plan.id) store.patch('runs', r.id, { stepId: to.id }, 'server')
    }
  }
  if (shape.nodes.length === f.nodes!.length) return false
  store.patch('flows', f.id, { nodes: shape.nodes, edges: shape.edges }, 'server')
  return true
}

/** Returns how many documents changed; a second start changes nothing. */
export function updateTemplates(store: Store): number {
  let n = 0
  const patch = (table: 'agents' | 'skills' | 'flows', id: string, changes: Record<string, unknown>) => { store.patch(table, id, changes, 'server'); n++ }
  store.tx(() => {
    for (const org of store.all('orgs')) {
      const skills = store.list('skills', [org.id]) as Array<Doc & { name: string; body?: string }>
      const old = skills.filter(s => typeof s.body === 'string' && OLD_SKILLS.has(hash(skillText(s.body))))
      for (const s of old) {
        const t = templateSkills().find(x => x.name === s.name)
        if (t) patch('skills', s.id, { description: t.description, body: `---\nname: ${t.name}\ndescription: ${t.description}\n---\n\n${t.body}\n` })
      }
      for (const f of store.list('flows', [org.id]) as Array<Doc & { nodes?: N[]; edges?: unknown }>) if (Array.isArray(f.nodes) && Array.isArray(f.edges) && dropPlanning(store, f, org.id)) n++
      const used = new Set((store.list('flows', [org.id]) as Array<Doc & { nodes?: N[] }>).flatMap(f => Array.isArray(f.nodes) ? f.nodes.map(x => x.data.skill) : []))
      // a retired skill goes when the one that took its work over is here, a planning one when no step needs it
      const gone = new Set(old.filter(s => s.name in HEIR && !(PLANS.includes(s.name) && used.has(s.name)) && (!HEIR[s.name] || skills.some(x => x.name === HEIR[s.name]))).map(s => s.name))
      for (const s of old) if (gone.has(s.name)) { store.delete('skills', s.id, 'server'); n++ }
      const heir = (name: string) => gone.has(name) ? HEIR[name] : name

      for (const a of store.list('agents', [org.id]) as Array<Doc & { name: string; systemPrompt?: string; skills?: string[] }>) {
        const c: Record<string, unknown> = {}, t = templateTeam().find(x => x.name === a.name), now = t?.systemPrompt ?? FORMER[a.name] ?? (a.systemPrompt && hash(a.systemPrompt) === DEV ? text('dev') : undefined)
        if (now && a.systemPrompt && OLD_AGENTS.has(hash(a.systemPrompt))) Object.assign(c, { systemPrompt: now }, t ? { role: t.role } : {})
        const list = [...new Set((a.skills ?? []).map(heir).filter(s => s !== undefined))]
        if (list.join() !== (a.skills ?? []).join()) c.skills = list
        if (Object.keys(c).length) patch('agents', a.id, c)
      }

      for (const f of store.list('flows', [org.id]) as Array<Doc & { nodes?: N[] }>) {
        if (!Array.isArray(f.nodes)) continue
        const nodes = f.nodes.map(nd => {
          const d = nd.data, was = d.prompt ? hash(d.prompt) : '-', skill = d.skill && gone.has(d.skill) ? { skill: HEIR[d.skill] } : {}
          for (const [cycle, steps] of Object.entries(OLD_STEPS)) for (const [title, hashes] of Object.entries(steps)) if (hashes.includes(was)) {
            const at = templateSteps()[cycle as 'development' | 'service'].findIndex(x => x.step === title)
            const t = inLang(textLanguage(d.prompt!), () => templateSteps()[cycle as 'development' | 'service'][at])   // a cycle keeps the language it was made in
            return { ...nd, data: { ...d, prompt: t.prompt, ...skill, ...(d.subtitle && OLD_SUBTITLES.has(d.subtitle) ? { subtitle: t.subtitle } : {}) } }
          }
          return 'skill' in skill ? { ...nd, data: { ...d, ...skill } } : nd
        })
        if (JSON.stringify(nodes) !== JSON.stringify(f.nodes)) patch('flows', f.id, { nodes })
      }

      for (const [table, field] of [['skills', 'body'], ['agents', 'systemPrompt'], ['agents', 'role']] as const) for (const d of store.list(table, [org.id])) {
        const v = d[field]
        if (typeof v === 'string' && reword(v) !== v) patch(table, d.id, { [field]: reword(v) })
      }
      for (const f of store.list('flows', [org.id]) as Array<Doc & { nodes?: N[] }>) {
        if (Array.isArray(f.nodes) && f.nodes.some(nd => nd.data.prompt && reword(nd.data.prompt) !== nd.data.prompt)) patch('flows', f.id, { nodes: f.nodes.map(nd => nd.data.prompt ? { ...nd, data: { ...nd.data, prompt: reword(nd.data.prompt) } } : nd) })
      }
    }
  })
  return n
}
