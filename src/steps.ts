/** A cycle as far as its order goes; no import from the interface's db, so the server orders steps the same way. */
interface Step { id: string; position: { x: number; y: number }; data: { kind: string } }

/**
 * The steps in board order, robust to any scheme:
 * entries first, then each step by its depth (the longest path to it from an entry), so parallel branches stand side by
 * side at the same depth; edges that close a loop are not counted, so a «back to work» edge never pulls a step forward;
 * steps nothing links to go before the end by their place on the canvas, a person's one (`loose`) right after the entries:
 * tasks come there from anywhere; the end is always last.
 */
export function orderedSteps<N extends Step>(flow: { nodes: N[]; edges: Array<{ source: string; target: string }> }): N[] {
  const nodes = flow.nodes
  const x = (n: N) => n.position?.x ?? 0, y = (n: N) => n.position?.y ?? 0   // a scheme made by hand may have no places
  const byPos = (a: N, b: N) => x(a) - x(b) || y(a) - y(b)
  const ids = new Set(nodes.map(n => n.id))
  const edges = flow.edges.filter(e => ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
  const out = new Map<string, string[]>(nodes.map(n => [n.id, []]))
  for (const e of edges) out.get(e.source)!.push(e.target)
  const hasIn = new Set(edges.map(e => e.target))
  // depth-first from the entries (then from anything left), marking the edges that close a loop
  const back = new Set<string>(), state = new Map<string, 1 | 2>()
  const visit = (id: string) => {
    state.set(id, 1)
    for (const t of out.get(id)!) {
      if (state.get(t) === 1) back.add(`${id}>${t}`)
      else if (!state.has(t)) visit(t)
    }
    state.set(id, 2)
  }
  const roots = [...nodes].sort((a, b) => (a.data.kind === 'trigger' ? 0 : 1) - (b.data.kind === 'trigger' ? 0 : 1) || +hasIn.has(a.id) - +hasIn.has(b.id) || byPos(a, b))
  for (const n of roots) if (!state.has(n.id)) visit(n.id)
  // longest path over the loop-free edges
  const fwd = edges.filter(e => !back.has(`${e.source}>${e.target}`))
  const indeg = new Map(nodes.map(n => [n.id, 0]))
  for (const e of fwd) indeg.set(e.target, indeg.get(e.target)! + 1)
  const depth = new Map(nodes.map(n => [n.id, 0]))
  const queue = nodes.filter(n => !indeg.get(n.id)).map(n => n.id)
  while (queue.length) {
    const id = queue.shift()!
    for (const e of fwd) if (e.source === id) {
      depth.set(e.target, Math.max(depth.get(e.target)!, depth.get(id)! + 1))
      indeg.set(e.target, indeg.get(e.target)! - 1)
      if (!indeg.get(e.target)) queue.push(e.target)
    }
  }
  const linked = new Set(edges.flatMap(e => [e.source, e.target]))
  const entered = nodes.some(n => n.data.kind === 'trigger')
  const band = (n: N) => n.data.kind === 'end' ? 3 : n.data.kind === 'trigger' ? 0 : linked.has(n.id) ? 1 : entered && n.data.kind === 'human' ? .5 : 2
  return [...nodes].sort((a, b) => band(a) - band(b) || depth.get(a.id)! - depth.get(b.id)! || y(a) - y(b) || x(a) - x(b))
}

/** The board's columns as a person set them (`Flow.columns`, the look only); one not among them yet stands after its neighbour in the scheme. */
export function boardOrder<C extends { id: string }>(columns: C[], order: string[] = []): C[] {
  const out = [...new Set(order)].flatMap(id => columns.find(c => c.id === id) ?? [])
  columns.forEach((c, i) => { if (!out.includes(c)) out.splice(i && out.indexOf(columns[i - 1]) + 1, 0, c) })
  return out
}

type Flow<N> = { nodes: N[]; edges: Array<{ source: string; target: string }> }
/**
 * «Посмотреть»: a person's step that finished work may pass by. The step `from` has two arrows, one to the end and one to
 * this step, and this step leads to the end; whoever works `from` says which way a task goes (src/cycle.ts `stepEnd`).
 */
export function lookAfter<N extends { id: string; data: { kind: string; disabled?: boolean } }>(flow: Flow<N>, from: string): N | undefined {
  const ends = (id: string) => flow.edges.some(e => e.source === id && flow.nodes.some(n => n.id === e.target && n.data.kind === 'end'))
  return ends(from) ? flow.nodes.find(n => n.data.kind === 'human' && !n.data.disabled && ends(n.id) && flow.edges.some(e => e.source === from && e.target === n.id)) : undefined
}
export const isLook = <N extends { id: string; data: { kind: string; disabled?: boolean } }>(flow: Flow<N>, id: string): boolean => flow.edges.some(e => e.target === id && lookAfter(flow, e.source)?.id === id)
/**
 * The person's step that ends the work: «Посмотреть», or a last step every task passes («Приёмка», «Мой итог»). It leads to
 * the end and nowhere further on, and some agent's work stands behind it to give back.
 */
export function accepts<N extends Step & { data: { agent?: string; disabled?: boolean } }>(flow: Flow<N>, id: string): boolean {
  const order = orderedSteps(flow), at = order.findIndex(n => n.id === id), out = flow.edges.filter(e => e.source === id).map(e => order.findIndex(n => n.id === e.target))
  return order[at]?.data.kind === 'human' && !order[at].data.disabled && out.some(i => order[i]?.data.kind === 'end') && out.every(i => i < at || order[i].data.kind === 'end') && !!workStep(flow)
}
/** The step no finished task may pass by; «Посмотреть» is not one. */
export const acceptance = <N extends Step & { data: { agent?: string; disabled?: boolean } }>(flow: Flow<N>): N | undefined => flow.nodes.find(n => accepts(flow, n.id) && !isLook(flow, n.id))

/** A person's step with no arrows: no task goes there by itself, and one may come from any step. */
export const loose = <N extends { id: string; data: { kind: string } }>(flow: Flow<N>, id: string): boolean =>
  flow.nodes.some(n => n.id === id && n.data.kind === 'human') && !flow.edges.some(e => e.source === id || e.target === id)
/** «На мне», whatever it is called: the step with no arrows where agents' questions and tasks given to a person stand. */
export const asksStep = <N extends { id: string; data: { kind: string; disabled?: boolean } }>(flow: Flow<N>): N | undefined =>
  flow.nodes.find(n => !n.data.disabled && loose(flow, n.id))

/** Where «Подтвердить» takes a task from a person's step: the next column, but one with no arrows. */
export function onward<N extends Step>(flow: Flow<N>, id: string): string {
  const way = orderedSteps(flow).filter(n => n.id === id || !loose(flow, n.id))
  return way[way.findIndex(n => n.id === id) + 1]?.id ?? 'done'
}

// i18n:off steps are named by people, in any language
/** A step that only sends out what is ready, by its name: nothing else in a cycle tells it from the work. */
const HANDS_OVER = /^(выпуск|релиз|публикац|опубликов|отправ|рассыл|выкат|выклад|выложить|размещ|деплой|release|deploy|publish|send|ship|发布|部署|发送|上线|群发)/iu
/** Words of a step about money, a publication or what cannot be undone. */
const HEAVY = /(^|[^а-яё])(пуск($|[^а-яё])|публи[кч]|опублик|оплат|плат[её]ж|плати|заплат|деньг|денег|денеж|бюджет|спис(ан|ыва|ат)|закуп|покупк|необратим|безвозврат|нельзя (вернуть|отменить)|удал(ен|ит|я)|рассыл)|(^|[^а-яё])(по|за|рас)?трат|publish|payment|irreversib|(^|[^a-z])(pay|purchas|spend|budget|money|delet|refund|cannot be undone)|发布|付款|支付|预算|花费|购买|删除|退款|不可逆|无法撤销/iu
// i18n:on
/** A person's step that only the button passes, whatever was said in the thread: by its own words or by those of the step it lets the task to. */
export function byButton<N extends Step & { data: { title?: string; subtitle?: string; prompt?: string } }>(flow: Flow<N>, id: string): boolean {
  const d = flow.nodes.find(n => n.id === id)?.data, next = flow.nodes.find(n => n.id === onward(flow, id))?.data
  return [d, next?.kind === 'step' ? next : undefined].some(s => HANDS_OVER.test(s?.title ?? '') || HEAVY.test([s?.title, s?.subtitle, s?.prompt].filter(Boolean).join('\n')))
}
/**
 * Where looked-at work goes back to: the first agent's step the task came to, so in the service cycle the one that did it.
 * A person's decision on the way cuts the cycle into parts, and the work is the last of them: past an approved plan it goes
 * to the one who worked by it, not to a new plan. Where that part only hands over what was approved, it is the one before.
 */
export function workStep<N extends Step & { data: { agent?: string; title?: string; disabled?: boolean } }>(flow: Flow<N>, came: Record<string, number> = {}): N | undefined {
  const parts: N[][] = [[]]
  for (const n of orderedSteps(flow)) {
    if (n.data.disabled) continue
    if (n.data.kind === 'human') parts.push([])
    else if (n.data.kind === 'step' && n.data.agent) parts.at(-1)!.push(n)
  }
  const full = parts.filter(p => p.length), work = full.findLast(p => !p.every(n => HANDS_OVER.test(n.data.title ?? ''))) ?? full.at(-1) ?? [], first = (steps: N[]) => steps.filter(n => came[n.id]).sort((a, b) => came[a.id] - came[b.id])[0]
  return first(work) ?? first(parts.flat()) ?? work[0]
}
