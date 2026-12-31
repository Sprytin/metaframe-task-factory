import { tr, rec } from './i18n.ts'
import { addBusinessCycle, createOrg, createProject, db, seedSecrets, uid, withHierarchy, type Flow, type Task } from './db'
import { nextKey } from './keys'
import { orderedSteps } from './steps'
import { myId } from './account'
export { orderedSteps }

// i18n:off the demo organization: its sample tasks
const TITLES: Record<string, string[]> = {
  'Разработка': ['Вход через Google', 'Экспорт отчёта в PDF', 'Пагинация в списке заказов', 'Падает оплата на iOS',
    'Тёмная тема', 'Импорт задач из GitHub', 'Уведомления на почту', 'Логи агента в реальном времени'],
  'Бизнес: от идеи до запуска': ['Кофейня с подпиской', 'Онлайн-запись для стоматологий', 'Курс по геймдизайну',
    'Сервис ремонта дронов', '3D-печать фигурок на заказ', 'Аренда байков в Паттайе'],
}

/** Sample descriptions in markdown, so a task shows what an agent is given. */
const DESCRIPTIONS: Record<string, string> = {
  'Повторная отправка вебхуков при сбоях': `## Контекст

Партнёры получают события о заказах через вебхуки (\`order.created\`, \`order.paid\`, \`order.refunded\`). Сейчас мы отправляем каждое событие **один раз**: если endpoint партнёра ответил ошибкой или не ответил за 5 секунд, событие теряется.

За прошлый месяц так потерялось около 2,1% событий (≈ 14 000). Три крупных партнёра сверяют заказы вручную раз в неделю, двое написали в поддержку: тикеты SUP-4812, SUP-4830.

## Что нужно сделать

1. Ставить неудачную доставку в очередь повторов вместо того, чтобы терять событие.
2. Повторять с экспоненциальной задержкой: 30 с, 2 мин, 10 мин, 1 ч, 6 ч, 24 ч — всего 6 попыток.
3. После последней неудачи помечать событие как \`failed\` и показывать его партнёру в кабинете с кнопкой «Отправить снова».
4. Добавлять заголовок \`Webhook-Attempt: <номер>\` и сохранять \`Webhook-Id\` одинаковым во всех попытках, чтобы партнёр мог отбросить дубли.

Ошибкой считаем любой ответ не из \`2xx\`, таймаут и обрыв соединения. Ответ \`410 Gone\` — сигнал, что endpoint удалён: повторы прекращаем сразу и отключаем подписку.

\`\`\`ts
const BACKOFF_SEC = [30, 120, 600, 3600, 21600, 86400]

function nextAttemptAt(attempt: number, now = Date.now()): number | null {
  const delay = BACKOFF_SEC[attempt - 1]
  if (delay === undefined) return null            // попытки кончились
  const jitter = delay * 0.1 * Math.random()      // разносим волны повторов
  return now + (delay + jitter) * 1000
}
\`\`\`

## Почему так

- Порядок событий не гарантируем и сейчас; партнёры опираются на \`occurred_at\`, так что повтор не ломает их логику.
- Очередь в Postgres (\`webhook_deliveries\`) вместо отдельного брокера: нагрузка — до 40 событий в секунду в пике, таблица справится, а инфраструктуры не прибавится.
- 24 часа — столько держат события конкуренты; дольше партнёры всё равно сверяются вручную.

## Критерии приёмки

- [ ] Событие, на которое endpoint ответил \`500\`, доставляется повтором, когда endpoint поднимается.
- [ ] Все попытки одного события несут одинаковый \`Webhook-Id\` и растущий \`Webhook-Attempt\`.
- [ ] После 6 неудач событие видно в кабинете партнёра со статусом «Не доставлено» и кнопкой «Отправить снова».
- [ ] \`410 Gone\` останавливает повторы и отключает подписку, партнёру уходит письмо.
- [ ] Повторы не задерживают свежие события: p95 первой доставки остаётся меньше 2 с.
- [ ] Метрики \`webhook_delivery_attempts_total\` и \`webhook_delivery_failed_total\` есть на дашборде «Интеграции».

## Вне задачи

- Подпись событий новым ключом — отдельная задача.
- Гарантия порядка доставки.

## Ссылки

- Тикеты поддержки: SUP-4812, SUP-4830
- Как это сделано у платёжных систем: [Stripe — Webhooks best practices](https://docs.stripe.com/webhooks#best-practices)
- Дашборд «Интеграции» → панель «Доставка вебхуков»
`,
  'Вход через Google': `## Зачем
Половина новых пользователей бросает регистрацию на форме пароля. Вход одной кнопкой через **Google** должен поднять конверсию регистрации.

## Что сделать
1. Кнопка «Войти через Google» на экранах входа и регистрации.
2. OAuth 2.0 с PKCE, ключи — из секрета \`GOOGLE_CLIENT_ID\`.
3. Если почта уже есть в базе — привязать Google к этому аккаунту, а не создавать второй.
4. Ошибки входа показывать по-человечески, без кодов.

## Готово, когда
- [x] Кнопка есть на обоих экранах
- [ ] Новый пользователь входит за один клик
- [ ] Существующий аккаунт не дублируется
- [ ] Тесты на оба сценария зелёные

## Не входит
- Вход через Apple и GitHub — отдельные задачи.

> Макеты в Figma, раздел «Auth». Вопросы — в обсуждение задачи.`,
  'Экспорт отчёта в PDF': `Пользователи просят выгружать отчёт за месяц, чтобы отправить бухгалтеру.

- Кнопка **«Скачать PDF»** над таблицей отчёта
- В файле: период, итоги, таблица операций
- Файл до 2 МБ, имя вида \`report-2026-11.pdf\``,
}

/**
 * The demo organization: opened from the
 * organization switcher, made on the first visit. Sample tasks no agent runs, stub secrets and made-up limits live only
 * here; it leaves as any organization does, from its settings.
 */
let making: Promise<string> | undefined
export const openDemo = () => making ??= demoOrg().finally(() => { making = undefined })
async function demoOrg() {
  const have = await db.orgs.filter(o => !!o.demo).first()
  if (have && await db.projects.where('orgId').equals(have.id).count()) return have.id
  const org = have ?? await createOrg('Демо', true)
  await seedSecrets(org.id)
  const project = await createProject(org.id, 'Демо')
  await addBusinessCycle(org.id, project.id)
  let key = 0
  for (const flow of await db.flows.where('projectId').equals(project.id).toArray()) {
    const titles = [...(TITLES[flow.name] ?? ['Первая задача', 'Вторая задача', 'Третья задача']), ...(EXTRA[flow.name] ?? [])]
    const list = withHierarchy(flow, sample(flow, titles, key))
    key = list.reduce((m, t) => Math.max(m, t.key), key)
    await db.tasks.bulkAdd(list)
  }
  return org.id
}

const EXTRA: Record<string, string[]> = {
  // one task with a full description as a real team writes it, to see the description at length
  'Разработка': ['Повторная отправка вебхуков при сбоях'],
  'Бизнес: от идеи до запуска': ['Подписка на корм для собак', 'Клуб аренды игровых ПК', 'Английский для айтишников', 'Маркетплейс местных фермеров'],
}
// i18n:on

/** Sample tasks spread over a flow's steps; shift moves where in the flow they land. */
function sample(flow: Flow, titles: string[], lastKey: number, shift = 0): Task[] {
  const steps = orderedSteps(flow).filter(s => !s.data.disabled)
  const columns = [...steps.map(s => s.id), ...(steps.some(s => s.id === 'done') ? [] : ['done'])]
  const now = Date.now()
  return titles.map((title, j) => {
    const i = j + shift
    const stepId = columns[(i * 2 + 1) % columns.length]
    const step = steps.find(s => s.id === stepId)
    const state: Task['state'] = step?.data.kind === 'human' ? 'waiting' : step?.data.kind === 'step' && step.data.agent ? (i % 3 === 0 ? 'queued' : 'running') : 'queued'
    return {
      id: uid(), projectId: flow.projectId, flowId: flow.id, key: lastKey + j + 1, title, description: DESCRIPTIONS[title], stepId, state,
      priority: i === 0 ? 'high' : i % 4 === 3 ? 'low' : 'normal',
      costUsd: stepId === steps[0]?.id ? 0 : +(0.3 + ((i * 37) % 30) / 10).toFixed(2),
      createdAt: now - (i + 1) * 3_600_000 * 5, updatedAt: now - i * 1_800_000, sample: true,
    }
  })
}

/** Children, their progress, and the chain of parents above a task. */
export const childrenOf = (all: Task[], id: string) => all.filter(t => t.parentId === id)
export function leafProgress(all: Task[], id: string): { done: number; total: number } {
  const kids = childrenOf(all, id)
  if (!kids.length) return { done: 0, total: 0 }
  return kids.reduce((acc, k) => {
    const sub = leafProgress(all, k.id)
    return sub.total ? { done: acc.done + sub.done, total: acc.total + sub.total } : { done: acc.done + (k.stepId === 'done' ? 1 : 0), total: acc.total + 1 }
  }, { done: 0, total: 0 })
}
/** «1 из 3»: the items of its checklist that are done. */
export const checksOf = (t: Task) => t.checklist?.length ? tr('ui.tasks.of', { checklistLength: t.checklist.filter(i => i.done).length, checklistLength2: t.checklist.length }) : undefined
export function ancestors(all: Task[], t: Task): Task[] {
  const out: Task[] = []
  let p = all.find(x => x.id === t.parentId)
  while (p && out.length < 4) { out.unshift(p); p = all.find(x => x.id === p!.parentId) }
  return out
}

/** A short name for each repository of these tasks; two folders of one name get the one above too. */
export function codeNames(tasks: Task[]): Map<string, string> {
  const repos = [...new Set(tasks.flatMap(t => t.repo && !t.sample ? [t.repo] : []))]
  const name = (r: string, n: number) => r.replace(/(\.git)?\/*$/, '').split(/[/:]/).slice(-n).join('/')
  return new Map(repos.map(r => [r, name(r, repos.some(x => x !== r && name(x, 1) === name(r, 1)) ? 2 : 1)]))
}

export async function createTask(flow: Flow, title: string, description: string, priority: Task['priority'], parentId?: string, stepId?: string,
  more: Partial<Pick<Task, 'assignee' | 'autoClose' | 'hold' | 'state' | 'files'>> = {}) {
  const first = orderedSteps(flow)[0]
  const key = nextKey(await db.projects.get(flow.projectId) ?? { id: flow.projectId }, await db.tasks.where('projectId').equals(flow.projectId).toArray())
  const now = Date.now()
  const id = uid(), me = myId()
  await db.tasks.add({
    id, projectId: flow.projectId, flowId: flow.id, key, title, description, parentId,
    stepId: stepId ?? first?.id ?? 'done', state: 'queued', priority, costUsd: 0, createdAt: now, updatedAt: now, ...more,
    ...(me ? { log: [{ at: now, by: me, text: rec('events.people.creates_the_task') },
      ...(more.assignee ? [{ at: now, by: me, ...(more.assignee === me ? { text: rec('events.task_panel.makes_themselves_the_assignee') } : { text: rec('events.task_panel.assigns'), whom: more.assignee }) }] : [])] } : {}),
  })
  return id
}
