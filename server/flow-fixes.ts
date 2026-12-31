import { randomUUID } from 'node:crypto'
import type { Doc, Store } from './store.ts'
import { isNamed } from './lang.ts'
import { asksStep, workStep } from '../src/steps.ts'
import { insertAfter, shortId, type FlowEdge, type FlowNode, type FlowShape } from './flow-edit.ts'
import { acceptFor, isTemplateCycle, lookStep, mineStep, templateSkills, templateSteps, templateTeam } from '../src/templates.ts'

type N = { id: string; data?: { kind?: string; agent?: string; skill?: string; pinned?: boolean; picks?: boolean; shotWith?: string } }
type E = { source: string; target: string }

/**
 * Steps used to be merged under one agent by a link (`shotWith`). Now every step names its agent and the same agent on
 * several steps is one session per task. A linked step gets
 * the agent that really worked it, the first step's of its chain; a link with no arrow behind it never worked, so that
 * step keeps its own. The link goes.
 */
export function unlinkSteps<T extends N>(nodes: T[], edges: E[]): T[] {
  if (!nodes.some(n => n.data?.shotWith)) return nodes
  const by = new Map(nodes.map(n => [n.id, n]))
  // the steps that lead into `id`, straight or through a person's steps
  const sources = (id: string) => {
    const seen = new Set([id]), found = new Set<string>()
    for (const at of seen) for (const e of edges) {
      if (e.target !== at || e.source === id) continue
      const kind = by.get(e.source)?.data?.kind
      if (kind === 'step') found.add(e.source)
      else if (kind === 'human') seen.add(e.source)
    }
    return found
  }
  const head = (n: T) => {
    const seen = new Set<string>()
    let cur = n
    while (!seen.has(cur.id)) {
      seen.add(cur.id)
      const w = cur.data?.kind === 'step' ? cur.data.shotWith : undefined
      if (!w || !sources(cur.id).has(w)) break
      cur = by.get(w)!
    }
    return cur
  }
  return nodes.map(n => {
    if (!n.data?.shotWith) return n
    const { shotWith: _, ...data } = n.data
    return { ...n, data: { ...data, agent: head(n).data?.agent || data.agent } }
  })
}

/** Brings stored cycles and agents to the agent-per-step model; returns how many documents changed. */
export function fixFlows(store: Store): number {
  let n = 0
  for (const f of store.all('flows')) {
    if (!Array.isArray(f.nodes) || !Array.isArray(f.edges)) continue
    const nodes = unlinkSteps(f.nodes as N[], f.edges as E[])
    if (nodes !== f.nodes) { store.patch('flows', f.id, { nodes }, 'server'); n++ }
  }
  // «Новая на шаг» as an agent's setting is gone: a step asks for it (`fresh`)
  for (const a of store.all('agents')) if (a.lifetime !== 'static' && a.lifetime !== 'task') { store.patch('agents', a.id, { lifetime: 'task' }, 'server'); n++ }
  return n + dropPicks(store) + pinChecks(store) + releaseService(store) + releaseApart(store)
}

/**
 * «Выбирает исполнителя» was a switch of a step (`picks`); now any agent may give its task to another one, and such a step
 * is an ordinary one with the skill `classify`. Its agent, pin and skill stay, and a task
 * given there remembers where, so returned work still passes it.
 */
export function dropPicks(store: Store): number {
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!Array.isArray(f.nodes)) continue
      const was = (f.nodes as N[]).filter(x => x?.data && 'picks' in x.data), by = was.find(x => x.data!.picks)
      if (!was.length) continue
      store.patch('flows', f.id, { nodes: (f.nodes as N[]).map(x => {
        if (!was.includes(x)) return x
        const { picks, ...data } = x.data!
        return { ...x, data: picks && !data.skill ? { ...data, skill: 'classify' } : data }
      }) }, 'server')
      n++
      if (by) for (const t of store.find('tasks', 'projectId', String(f.projectId), store.orgOf('flows', f.id)!)) if (t.flowId === f.id && t.pick && !t.chosenAt) store.patch('tasks', t.id, { chosenAt: by.id }, 'server')
    }
  })
  return n
}

/** The skill that chooses the executor of a task, for organizations made before it, once. */
export function addClassify(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'classify-added'`).get()) return 0
  const { name, description, body } = templateSkills().find(s => s.name === 'classify')!
  let n = 0
  store.tx(() => {
    for (const o of store.all('orgs')) if (!store.find('skills', 'name', name, o.id).length) {
      store.put('skills', { id: randomUUID(), orgId: o.id, name, description, body: `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`, createdAt: Date.now() }, o.id, 'server')
      n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('classify-added', ?)`).run(String(Date.now()))
  })
  return n
}

/** The executor of a task does not check itself: checks people already have are pinned to their agent, once, so a pin taken off stays off. */
export function pinChecks(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'checks-pinned'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!Array.isArray(f.nodes)) continue
      const own = (x: N) => x?.data?.kind === 'step' && x.data.skill === 'check' && !!x.data.agent && x.data.pinned === undefined
      if ((f.nodes as N[]).some(own)) { store.patch('flows', f.id, { nodes: (f.nodes as N[]).map(x => own(x) ? { ...x, data: { ...x.data, pinned: true } } : x) }, 'server'); n++ }
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('checks-pinned', ?)`).run(String(Date.now()))
  })
  return n
}

/**
 * What housekeeping changed has to reach main: a service cycle people already have, whose check leads straight to the end,
 * gets the template's release after it. Its refactoring agent does it. Once, so a release taken out stays out.
 */
export function releaseService(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'service-release'`).get()) return 0
  const { step: title, skill, subtitle, prompt } = templateSteps().service.find(s => s.skill === 'ship')!
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!Array.isArray(f.nodes) || !Array.isArray(f.edges)) continue
      const { nodes, edges } = f as unknown as FlowShape, by = (s: string) => nodes.find(x => x.data?.skill === s)
      const check = by('check'), agent = by('simplify')?.data.agent
      if (!check || !agent || !by('gc') || by(skill) || !store.find('skills', 'name', skill, store.orgOf('flows', f.id)).length) continue
      const next = edges.filter(e => e.source === check.id).map(e => nodes.find(x => x.id === e.target)?.data.kind)
      if (next.length !== 1 || next[0] !== 'end') continue
      const release = { id: shortId(), type: 'stage', position: check.position, data: { kind: 'step', title, subtitle, agent, skill, prompt } }
      store.patch('flows', f.id, { ...insertAfter({ nodes, edges }, check.id, release) }, 'server')
      n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('service-release', ?)`).run(String(Date.now()))
  })
  return n
}

/**
 * A release is worked by `releaser`, on Claude and in a session of its own, whoever leads the task: the developer's whole session is too dear to carry there, and Codex cannot write `.git/live.lock`.
 * Once, so another agent a person puts there later stays. An org without a `releaser` gets the template's.
 */
export function releaseApart(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'release-apart'`).get()) return 0
  const { why: _, ...releaser } = templateTeam().find(a => a.name === 'releaser')!
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!Array.isArray(f.nodes)) continue
      const orgId = store.orgOf('flows', f.id), nodes = f.nodes as N[], ships = (x: N) => x?.data?.kind === 'step' && x.data.skill === 'ship'
      if (!orgId || !nodes.some(ships)) continue
      const agents = store.list('agents', [orgId]), claude = (a?: Doc) => a?.engine === 'claude-code' ? a : undefined
      const has = agents.find(a => a.name === releaser.name)
      if (has && !claude(has)) continue   // somebody's own agent under this name
      if (!has) {
        const like = claude(agents.find(a => nodes.some(x => ships(x) && x.data!.agent === a.name))) ?? agents.find(claude)
        store.put('agents', { id: shortId(), orgId, ...releaser, lifetime: 'task', isolation: 'worktree', mcp: [], memory: { project: true, own: true }, createdAt: Date.now(), ...(like?.subscriptionId ? { subscriptionId: like.subscriptionId } : {}) }, orgId, 'server')
      }
      store.patch('flows', f.id, { nodes: nodes.map(x => ships(x) ? { ...x, data: { ...x.data, agent: releaser.name, pinned: true, fresh: true } } : x) }, 'server')
      n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('release-apart', ?)`).run(String(Date.now()))
  })
  return n
}

/**
 * «Посмотреть» before «Завершено» in the template's cycles people already have, once, so a step taken out stays out. Only the scheme changes: no task moves.
 */
export function addLook(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'look-added'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!isTemplateCycle(f.name) || !Array.isArray(f.nodes) || !Array.isArray(f.edges)) continue
      const nodes = f.nodes as FlowNode[], edges = f.edges as FlowEdge[], end = nodes.find(x => x?.data?.kind === 'end')
      const into = end ? edges.filter(e => e.target === end.id).map(e => nodes.find(x => x.id === e.source)) : []
      const last = into.find(x => x?.data?.kind === 'step' && x.data.agent)
      if (!end || !last || into.some(x => x?.data?.kind === 'human') || nodes.some(x => x.id === 'look')) continue
      const edge = (source: string, target: string): FlowEdge => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })
      store.patch('flows', f.id, {
        nodes: [...nodes.map(x => x === end ? { ...x, position: { ...x.position, x: Math.max(x.position.x, last.position.x + 600) } } : x),
          { id: 'look', type: 'stage', position: { x: last.position.x + 300, y: last.position.y + 150 }, data: lookStep() }],
        edges: [...edges, edge(last.id, 'look'), edge('look', end.id)],
      }, 'server')
      n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('look-added', ?)`).run(String(Date.now()))
  })
  return n
}

/**
 * «На мне», a person's step with no arrows (src/steps.ts `asksStep`), in the development cycles people already have, once
 *. A cycle with such a step keeps its own, whatever its name; the
 * service cycle goes without. No task moves.
 */
export function addMine(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'mine-added'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!isNamed('templates.cycle_templates.development', f.name) || !Array.isArray(f.nodes) || !Array.isArray(f.edges)) continue
      const nodes = f.nodes as FlowNode[], at = nodes.find(x => x?.data?.kind === 'trigger')?.position
      if (!at || nodes.some(x => x.id === 'mine') || asksStep({ nodes, edges: f.edges as FlowEdge[] })) continue
      store.patch('flows', f.id, { nodes: [...nodes, { id: 'mine', type: 'stage', position: { x: at.x + 150, y: at.y - 200 }, data: mineStep() }] }, 'server')
      n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('mine-added', ?)`).run(String(Date.now()))
  })
  return n
}

/**
 * «Приёмка» before «Завершено» in the cycles an agent has built, once, so one taken out stays out. Such a cycle is `fresh` and its entry has an id of its own; one a person
 * started by hand has the entry `trigger`, a template's is not `fresh`. A person's last step, a switched-off one too, is
 * their choice and stays. Only the scheme changes: no task moves.
 */
export function addAccept(store: Store): number {
  if (store.db.prepare(`SELECT v FROM meta WHERE k = 'accept-added'`).get()) return 0
  let n = 0
  store.tx(() => {
    for (const f of store.all('flows')) {
      if (!f.fresh || isTemplateCycle(f.name) || !Array.isArray(f.nodes) || !Array.isArray(f.edges)) continue
      const nodes = f.nodes as FlowNode[], edges = f.edges as FlowEdge[], end = nodes.find(x => x?.data?.kind === 'end')
      const into = edges.filter(e => e.target === end?.id), from = into.map(e => nodes.find(x => x.id === e.source))
      if (!end || !into.length || nodes.some(x => x.id === 'trigger') || from.some(x => x?.data?.kind !== 'step') || !workStep({ nodes, edges })) continue
      const id = shortId(), x = Math.max(...from.map(s => s!.position.x)) + 300
      store.patch('flows', f.id, {
        nodes: [...nodes.map(s => s === end ? { ...s, position: { ...s.position, x: Math.max(s.position.x, x + 300) } } : s),
          { id, type: 'stage', position: { x, y: from[0]!.position.y }, data: acceptFor(nodes.map(s => s.data)) }],
        // the arrows keep their places: a task goes by the first one
        edges: [...edges.map(e => into.includes(e) ? { ...e, id: `${e.source}-${id}`, target: id } : e), { id: `${id}-${end.id}`, source: id, target: end.id, type: 'skill', data: {} }],
      }, 'server')
      n++
    }
    store.db.prepare(`INSERT INTO meta (k, v) VALUES ('accept-added', ?)`).run(String(Date.now()))
  })
  return n
}
