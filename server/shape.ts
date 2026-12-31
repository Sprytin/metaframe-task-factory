import type { Doc, Table } from './store.ts'

const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown) => v === undefined || typeof v === 'string'
const list = (v: unknown, of: (x: unknown) => boolean) => v === undefined || Array.isArray(v) && v.every(of)
const word = (v: unknown) => typeof v === 'string'

/** What the server reads of each table without asking: the updates at start go over every organization's documents. */
const FITS: Partial<Record<Table, (d: Doc) => boolean>> = {
  flows: d => list(d.nodes, n => obj(n) && word(n.id) && obj(n.data) && ['title', 'subtitle', 'skill', 'agent', 'prompt', 'kind'].every(k => text((n.data as Doc)[k])) && (n.position === undefined || obj(n.position)))
    && list(d.edges, e => obj(e) && word(e.source) && word(e.target)),
  agents: d => list(d.skills, word) && list(d.mcp, word) && text(d.systemPrompt),
  skills: d => text(d.body) && text(d.description),
  pools: d => list(d.members, x => typeof x === 'string' || obj(x)),
  tasks: d => ['comments', 'log', 'files', 'checklist'].every(k => list(d[k], obj)),
}

/** False: a document no client makes, which would fail whoever reads it later, up to the start of the server. A field that is not there is fine. */
export const wellFormed = (table: Table, d: Doc) => FITS[table]?.(d) ?? true
