import { tr } from './lang.ts'
import { randomUUID } from 'node:crypto'

/**
 * Edits of a cycle's steps as the project manager makes them by name, not on the canvas: a step goes in after another
 * one, a removed step's neighbours are joined, so every step stays on the way from the input to the end.
 */
export interface FlowNode { id: string; type?: string; position: { x: number; y: number }; data: Record<string, unknown> & { kind: string; title: string; agent?: string; skill?: string; prompt?: string; disabled?: boolean; fresh?: boolean } }
export interface FlowEdge { id: string; source: string; target: string; type?: string; data?: { skill?: string } }
export interface FlowShape { nodes: FlowNode[]; edges: FlowEdge[] }

const STEP_X = 300, ROW_Y = 220
export const shortId = () => randomUUID().slice(0, 8)
const edge = (source: string, target: string): FlowEdge => ({ id: `${source}-${target}`, source, target, type: 'skill', data: {} })

/** A new cycle: the input, the steps in a row, the end. */
export function buildFlow(steps: Array<Record<string, unknown> & { kind: string; title: string }>): FlowShape {
  const nodes: FlowNode[] = [{ kind: 'trigger', title: tr('shared.cycle_draft.inbox'), channel: 'chat' }, ...steps]
    .map((data, i) => ({ id: shortId(), type: 'stage', position: { x: i * STEP_X, y: 120 }, data }))
  nodes.push({ id: 'done', type: 'stage', position: { x: nodes.length * STEP_X, y: 149 }, data: { kind: 'end', title: tr('shared.flow_edit.done') } })
  return { nodes, edges: nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id)) }
}

/** The edges that lead on from `id`; an edge back to an earlier step (Проверка → В работе) is a return and stays where it is. */
const onward = (f: FlowShape, id: string) => {
  const x = f.nodes.find(n => n.id === id)!.position.x
  const out = f.edges.filter(e => e.source === id)
  const fwd = out.filter(e => (f.nodes.find(n => n.id === e.target)?.position.x ?? 0) > x)
  return fwd.length ? fwd : out
}

/** Puts `node` right after the step `after`: what followed that step now follows the new one. */
export function insertAfter(f: FlowShape, after: string, node: FlowNode): FlowShape {
  const prev = f.nodes.find(n => n.id === after)!
  const next = onward(f, after)
  const placed = { ...node, position: { x: prev.position.x + STEP_X, y: prev.data.kind === 'end' ? 120 : prev.position.y } }
  return {
    nodes: [...f.nodes.map(n => n.position.x > prev.position.x ? { ...n, position: { ...n.position, x: n.position.x + STEP_X } } : n), placed],
    edges: [...f.edges.filter(e => !next.includes(e)), edge(after, node.id), ...next.map(e => ({ ...e, id: `${node.id}-${e.target}`, source: node.id }))],
  }
}

/** Takes a step out and joins the steps before it with the ones after it. */
export function removeStep(f: FlowShape, id: string): FlowShape {
  const before = f.edges.filter(e => e.target === id && e.source !== id)
  const after = onward(f, id).filter(e => e.target !== id)
  const edges = f.edges.filter(e => e.source !== id && e.target !== id)
  for (const a of before) for (const b of after) {
    if (a.source !== b.target && !edges.some(e => e.source === a.source && e.target === b.target)) edges.push({ ...edge(a.source, b.target), data: a.data ?? {} })
  }
  return { nodes: f.nodes.filter(n => n.id !== id), edges }
}

/** Moves a step to right after another one. */
export function moveStep(f: FlowShape, id: string, after: string): FlowShape {
  const node = f.nodes.find(n => n.id === id)!
  return insertAfter(removeStep(f, id), after, node)
}

/** One more input, in the column of the others below everything, leading to the step `to`. */
export function addInput(f: FlowShape, to: string, data: FlowNode['data']): FlowShape {
  const id = shortId(), inputs = f.nodes.filter(n => n.data.kind === 'trigger'), at = inputs.length ? inputs : f.nodes
  const position = { x: Math.min(...at.map(n => n.position.x)), y: Math.max(...f.nodes.map(n => n.position.y)) + ROW_Y }
  return { nodes: [...f.nodes, { id, type: 'stage', position, data }], edges: [...f.edges, edge(id, to)] }
}

/** Links two steps; an input leads to one step only, so its new link takes the place of the old one. */
export function link(f: FlowShape, from: string, to: string): FlowShape {
  const input = f.nodes.find(n => n.id === from)!.data.kind === 'trigger'
  return { nodes: f.nodes, edges: [...f.edges.filter(e => !input || e.source !== from), edge(from, to)] }
}
