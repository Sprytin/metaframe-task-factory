import { inLang, tr } from './lang.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer, createMcpHandler, type ServerExtension } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { encode } from 'gpt-tokenizer'
import { z } from 'zod'
import type { Doc, Store } from './store.ts'
import { HttpError, type Auth } from './auth.ts'
import type { Access, Scope } from './access.ts'
import type { Connector } from './connectors.ts'
import type { Answer, Held, PmTool, PmTools, Turn } from './pm-tools.ts'
import { taskId } from '../src/keys.ts'
import { personFor } from '../src/people.ts'

/**
 * The SDLC's MCP server at /api/mcp: the methods of server/pm-tools.ts for an agent at work (its run's token) and for a
 * client outside (a person's access token). The project manager's address serves the same list to the manager. The bearer
 * token says who is calling; nothing else is believed, and each call checks it again.
 */

/** What working on tasks takes: an outside client has these unless its token is for the whole project. */
const WORK = ['projects_list', 'tasks_list', 'task_get', 'task_create', 'task_update', 'task_move', 'task_start', 'task_stop', 'task_comment', 'task_delete', 'file_upload', 'file_get', 'cycle_get', 'agents_list', 'skills_list', 'skill_get', 'spend_report', 'members_list']
/** Not for an agent: people and their rights, secrets, new projects, and what spends money by itself: schedules and pools of subscriptions; the links between steps, which could lead past a person; and what stands on people's computers.
 * An agent has the rest of what the manager has. */
const PEOPLE = new Set(['agent_access', 'member_change', 'secrets_list', 'secret_delete', 'cycle_schedule', 'input_add', 'step_link', 'pool_save', 'project_create', 'project_delete', 'runtime_install', 'connector_save'])
/** Only for a client outside: the manager hears of the news in every message, and an agent that waits would hold its run. */
const OUTSIDE = new Set(['changes_since', 'task_wait'])
/** The manager lives in one project and has no files to send. */
const NOT_PM = new Set(['projects_list', 'file_upload', ...OUTSIDE])
/** Only for the organization's manager: a project's one does not reach past its project. */
const ORG_ONLY = new Set(['project_delete'])
/** Only the manager is woken by the server: an agent has its task, a client its own `task_wait`. */
const PM_ONLY = new Set(['watch_save', 'watch_end'])
/** Methods of the whole organization: they take no project. */
const ORG = new Set(['projects_list', 'project_create', 'changes_since', 'file_upload', 'file_get', 'skills_list', 'skill_get', 'members_list', 'accounts_list', 'secrets_list'])
/** More that takes no project when the organization's manager calls. */
const COMMON = new Set([...ORG, ...PM_ONLY, 'agent_save', 'agent_access', 'agent_delete', 'skill_save', 'skill_delete', 'runtime_install', 'connector_save', 'pool_save', 'pool_delete', 'member_change', 'secret_delete'])
/** What it reads of every project at once while it names none. */
const WIDE = new Set(['tasks_list', 'agents_list', 'spend_report'])
/** The project a call of the organization's manager is about; '' for none. */
export const orgCall = (tools: PmTools, orgId: string, name: string, args: Record<string, unknown>) => COMMON.has(name) || WIDE.has(name) && !args.project ? '' : tools.projectFor(orgId, args)
const READS = /_(list|get|report|since|wait)$/
/** Nothing happens until a person confirms it. */
const ASKS = new Set(['project_delete', 'task_delete', 'cycle_delete', 'step_delete', 'agent_access', 'agent_delete', 'skill_delete', 'pool_delete', 'member_change', 'secret_delete'])

/** pm: the manager of one project; org: of the whole organization. */
export type CallerKind = 'agent' | 'pm' | 'org' | 'client'
const may = (name: string, kind: CallerKind, scope: Scope = 'work') => kind === 'org' ? !OUTSIDE.has(name) && name !== 'file_upload' : ORG_ONLY.has(name) ? false : kind === 'pm' ? !NOT_PM.has(name) : PM_ONLY.has(name) ? false
  : kind === 'agent' ? !OUTSIDE.has(name) && !PEOPLE.has(name) : WORK.includes(name) || OUTSIDE.has(name) || scope === 'all'

type Entry = { name: string; description: string; inputSchema: z.ZodRawShape; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }
/** A method as one kind of caller is offered it. */
function entry(name: string, tool: PmTool, kind: CallerKind, scope?: Scope): Entry {
  const reads = READS.test(name)
  // a program allowed only the tasks must know that cycles can be changed, and how
  const more = kind === 'client' && scope !== 'all' && name === 'cycle_get' ? tr('prompts.sdlc_mcp.you_cannot_change_cycles_that') : ''
  return { name, description: tool.about + more, annotations: { readOnlyHint: reads, destructiveHint: !reads && ASKS.has(name) },
    inputSchema: kind === 'pm' || tool.input.project || (kind === 'org' ? COMMON : ORG).has(name) ? tool.input : { ...tool.input, project: z.string().optional().describe(kind === 'org' && WIDE.has(name) ? 'key or name; default: every project' : kind === 'agent' ? 'key or name; default: your task\'s' : 'key or name; a task\'s own number is enough') } }
}

/** The methods as the connectors page shows them: the words and the price of each in full, and who may call it. */
export function methodsOf(tools: Record<string, PmTool>): NonNullable<Connector['methods']> {
  return Object.entries(tools).map(([name, tool]) => {
    const who = (['agent', 'pm', 'client'] as const).filter(k => may(name, k, 'all') || k === 'pm' && may(name, 'org')), e = entry(name, tool, who.includes('agent') ? 'agent' : who.includes('client') ? 'client' : 'pm', 'all')
    const schema = z.toJSONSchema(z.object(e.inputSchema)) as { properties?: Record<string, unknown>; required?: string[] }, req = new Set(schema.required ?? []), props = Object.keys(schema.properties ?? {})
    return { name, about: tool.about, tokens: encode(JSON.stringify({ name, description: e.description, input_schema: schema })).length, args: props.length ? `{ ${props.map(p => req.has(p) ? p : `${p}?`).join(', ')} }` : '{}',
      writes: !e.annotations.readOnlyHint, who, ...(WORK.includes(name) || OUTSIDE.has(name) ? {} : who.includes('client') ? { whole: true } : {}), ...(ASKS.has(name) ? { asks: true } : {}) }
  })
}

type Prop = { type?: string | string[]; enum?: unknown[]; anyOf?: Prop[]; items?: Prop; properties?: Record<string, Prop>; required?: string[] }
const typeOf = (p: Prop): string => p.enum ? p.enum.join('|') : p.anyOf ? p.anyOf.map(typeOf).join('|') : p.type === 'array' ? `${typeOf(p.items ?? {}) || 'string'}[]` : p.type === 'string' ? '' : p.properties ? `{ ${fields(p)} }` : String(p.type ?? '')
const fields = (s: Prop) => Object.entries(s.properties ?? {}).map(([k, p]) => `${k}${s.required?.includes(k) ? '' : '?'}${typeOf(p) ? `: ${typeOf(p)}` : ''}`).join(', ')
/** «task_get(task, project?)»: what a call takes, in one line. */
function signature(name: string, shape: z.ZodRawShape): string {
  return `${name}(${fields(z.toJSONSchema(z.object(shape)) as Prop)})`
}

/**
 * An agent at work gets three tools instead of the list: a skill's text, and one call whose description names every method
 * with its arguments. Its task comes in the first message, so most runs need none of them, and every turn of every run pays
 * for what is in the context. Measured 2026-12-13: 636 tokens against 3,128 for the whole
 * descriptions, with as many turns when the methods are used; Claude Code's own tool search took two turns more.
 */
function short(all: Entry[]): { skill: Entry; methods: Entry; call: Entry } {
  const rest = all.filter(e => e.name !== 'skill_get'), note = { readOnlyHint: false, destructiveHint: false }
  return { skill: all.find(e => e.name === 'skill_get')!,
    methods: { name: 'methods', description: 'What the SDLC methods do and what their arguments mean, in full.', inputSchema: { names: z.array(z.string()).min(1) }, annotations: { ...note, readOnlyHint: true } },
    call: { name: 'call', description: `Work with the SDLC beyond your own task: other tasks, cycles, agents, spend. Deleting waits for a person. ${SCHEDULE()} Methods:\n${rest.map(e => signature(e.name, e.inputSchema)).join('\n')}`,
      inputSchema: { method: z.string(), args: z.record(z.string(), z.unknown()).optional() }, annotations: note } }
}
const entriesOf = (tools: Record<string, PmTool>, kind: CallerKind, scope?: Scope) => Object.entries(tools).filter(([n]) => may(n, kind, scope)).map(([n, t]) => entry(n, t, kind, scope))
const price = (e: Entry) => encode(JSON.stringify({ name: e.name, description: e.description, input_schema: z.toJSONSchema(z.object(e.inputSchema)) })).length
/** What an agent at work has in its context of all this, for its «Контекст» tab. */
export const agentTools = (tools: Record<string, PmTool>) => Object.values(short(entriesOf(tools, 'agent'))).map(e => ({ name: e.name, tokens: price(e) }))

/** A cycle's start is a person's to change, but an agent asked about it must know what there is. */
const SCHEDULE = () => tr('prompts.sdlc_mcp.a_cycle_can_also_start')

const TASKS = 'io.modelcontextprotocol/tasks'
/** The MCP Tasks behind `task_wait`: `start` gives the id of the task a call names, `ended` what happened to it, if anything yet. */
export interface Waits { start: (args: Record<string, unknown>) => string; ended: (id: string) => Promise<string | undefined> }
/**
 * `task_wait` for a client that knows MCP Tasks (Claude Code in a terminal): it gets a handle, goes on with other work and
 * asks `tasks/get` by itself. The handle is the task's id and the time of the call; nothing is stored, so it outlives a restart.
 */
const waiting = (w: Waits, said: (text: string) => object): ServerExtension => ({ id: TASKS, setup(ctx) {
  const view = (handle: string, at: number, end?: string) => ({ taskId: handle, status: end ? 'completed' : 'working', createdAt: new Date(at).toISOString(), lastUpdatedAt: new Date().toISOString(), ttlMs: null, pollIntervalMs: 5000, ...(end ? { result: said(end) } : {}) })
  ctx.use('tools/call', (req, c, next) => {
    const p = req.params as { name?: string; arguments?: Record<string, unknown> } | undefined
    const asked = c.mcpReq.envelope as { 'io.modelcontextprotocol/clientCapabilities'?: { extensions?: Record<string, unknown> } } | undefined
    if (p?.name !== 'task_wait' || !asked?.['io.modelcontextprotocol/clientCapabilities']?.extensions?.[TASKS]) return next(req, c)
    const at = Date.now()
    try { return Promise.resolve({ ...view(`${w.start(p.arguments ?? {})}.${at}`, at), resultType: 'task' }) } catch { return next(req, c) }   // the ordinary call says what is wrong
  })
  const params = z.looseObject({ taskId: z.string().max(200) })
  ctx.setRequestHandler('tasks/get', { params }, async p => {
    const [, id, at] = /^(.+)\.(\d{13})$/.exec(p.taskId) ?? []
    return view(p.taskId, Number(at ?? 0), id ? await w.ended(id) : tr('prompts.sdlc_mcp.there_is_no_such_wait'))
  })
  ctx.setRequestHandler('tasks/cancel', { params }, () => ({}))   // ends the waiting, never the task
} })

/** One MCP request, answered without a session: the methods this caller is offered, each run through `run`. */
export async function serve(req: IncomingMessage, res: ServerResponse, tools: Record<string, PmTool>, who: { kind: CallerKind; scope?: Scope }, run: (name: string, tool: PmTool, args: Record<string, unknown>) => Promise<Answer>, log: (s: string) => void, waits?: Waits) {
  if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
  const all = entriesOf(tools, who.kind, who.scope)
  const said = (out: Answer, isError = false) => ({ content: [{ type: 'text' as const, text: (typeof out === 'string' ? out : out.text).slice(0, 60_000) },
    ...(typeof out === 'string' ? [] : out.pictures.map(p => ({ type: 'image' as const, data: p.data.toString('base64'), mimeType: p.type })))], isError })
  const go = async (name: string, args: Record<string, unknown>) => {
    try { const out = await run(name, tools[name], args); log(`${name} ok`); return said(out) } catch (e) {
      log(`${name} ${e instanceof HttpError ? `refused: ${e.message}` : (e as Error).stack}`)
      return said(tr('prompts.sdlc_mcp.not_done', { e: e instanceof HttpError ? e.message : tr('prompts.sdlc_mcp.server_error') }), true)
    }
  }
  const make = () => {
    const server = new McpServer({ name: 'sdlc', version: '2' }, { extensions: waits ? [waiting(waits, said)] : [] })
    const offer = ({ name, ...e }: Entry, f: (args: Record<string, unknown>) => ReturnType<typeof go>) => server.registerTool(name, { ...e, inputSchema: z.object(e.inputSchema) }, f)
    if (who.kind === 'agent') {
      const s = short(all), names = all.map(e => e.name).join(', ')
      offer(s.skill, args => go('skill_get', args))
      offer(s.methods, async args => {
        const hits = all.filter(e => (args.names as string[]).includes(e.name))
        return hits.length ? said(JSON.stringify(hits.map(e => ({ name: e.name, about: e.description, args: (z.toJSONSchema(z.object(e.inputSchema)) as { properties?: unknown }).properties })))) : said(tr('prompts.sdlc_mcp.there_are_no_such_methods', { names }), true)
      })
      offer(s.call, async ({ method, args }) => {
        const e = all.find(x => x.name === method)
        if (method === 'cycle_schedule' || method === 'input_add') return said(tr('prompts.sdlc_mcp.not_done_a_schedule_is', { SCHEDULE: SCHEDULE() }), true)
        if (!e) return said(tr('prompts.sdlc_mcp.not_done_you_have_no', { String: String(method).slice(0, 80), names }), true)
        const got = z.strictObject(e.inputSchema).safeParse(args ?? {})
        if (!got.success) return said(tr('prompts.sdlc_mcp.not_done_needed', { issues: got.error.issues.map(i => `${i.path.join('.') || 'args'}: ${i.message}`).join('; '), eName: signature(e.name, e.inputSchema) }), true)
        return go(e.name, got.data)
      })
    } else for (const e of all) offer(e, args => go(e.name, args))
    return server
  }
  // a stream, opened at once and kept alive: Claude Code drops a call whose answer has not begun in 60 s
  const handler = createMcpHandler(make, { responseMode: 'sse', onerror: e => log(`mcp: ${e.message}`) })
  await toNodeHandler(handler, { onerror: e => log(`mcp: ${e.stack}`) })(req, res)
}

export interface McpDeps {
  store: Store; auth: Auth; access: Access; tools: PmTools
  /** Whose run a token belongs to, while the run lasts; `advises`: a checker called into a thread, it changes nothing. */
  runOf: (token: string) => { taskId: string; runId: string; orgId: string; call: string; advises?: boolean; lang?: string } | undefined
  /** Puts a question to a person in the project's chat with the manager. */
  hold: (projectId: string, from: string, h: Held) => void
  /** What a program without access is told: where to sign in. */
  challenge: (req: IncomingMessage) => string
  /** This server's address as the caller reaches it. */
  origin: (req: IncomingMessage) => string
  /** At most `max` of `key` a minute. */
  hit: (key: string, max: number) => void
  log: (s: string) => void
}

export class SdlcMcp {
  private d: McpDeps
  constructor(deps: McpDeps) { this.d = deps }

  async handle(req: IncomingMessage, res: ServerResponse, address: string) {
    const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1]?.trim() ?? ''
    const who = this.caller(token)
    if (!who) { this.d.hit(`mcp:${address}`, 60); res.setHeader('www-authenticate', this.d.challenge(req)); throw new HttpError(401, tr('prompts.sdlc_mcp.the_token_does_not_fit')) }
    if (who.kind === 'client') this.d.hit(`mcp:${who.id}`, 300)
    await inLang(who.lang, () => this.answer(req, res, token, who))
  }
  private async answer(req: IncomingMessage, res: ServerResponse, token: string, who: NonNullable<ReturnType<SdlcMcp['caller']>>) {
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    const alive = () => { const now = this.caller(token); if (!now) throw new HttpError(401, tr('prompts.sdlc_mcp.access_is_gone')); return now }   // revoked, left or ended since the request came
    const turn = (name: string, args: Record<string, unknown>): Turn => {
      const now = alive(), projectId = ORG.has(name) ? now.own ?? '' : this.d.tools.projectFor(now.turn.orgId, args, now.own)
      return { ...now.turn, projectId, origin: this.d.origin(req), act: () => {}, hold: h => this.d.hold(projectId, now.from, h), gone: gone.signal }
    }
    const log = (s: string) => this.d.log(`${who.from.replace(/\s+/g, ' ')}: ${s}`)
    await serve(req, res, this.d.tools.tools, who, async (name, tool, args) => {
      if (who.advises && !READS.test(name)) throw new HttpError(403, tr('prompts.sdlc_mcp.you_were_called_to_the'))
      const { project: _, ...rest } = args, out = await tool.run(turn(name, args), rest as never)
      if (name === 'task_wait' && !gone.signal.aborted) alive()
      return out
    }, log, who.kind === 'client' ? {
      start: args => { const id = this.d.tools.waitsFor(turn('task_wait', args), String(args.task)); log('task_wait in the background'); return id },
      ended: id => this.d.tools.ended({ ...alive().turn, projectId: '', act: () => {}, hold: () => {}, gone: gone.signal }, id),
    } : undefined)
  }

  private caller(token: string): { kind: 'agent' | 'client'; id: string; scope?: Scope; own?: string; advises?: boolean; from: string; lang?: string; turn: Pick<Turn, 'user' | 'as' | 'orgId' | 'model'> } | undefined {
    const { store, auth } = this.d
    const r = token ? this.d.runOf(token) : undefined
    if (r) {
      const task = store.get('tasks', r.taskId), run = store.get('runs', r.runId)
      if (!task || !run || store.orgOf('tasks', task.id) !== r.orgId) return undefined
      const projectId = String(task.projectId), tid = taskId(store.get('projects', projectId) as unknown as { name: string } | undefined, task as unknown as { key: number }), name = String(run.agent)
      const behind = personFor(task as Doc & Parameters<typeof personFor>[0], undefined, auth.peopleOf(r.orgId))
      return { kind: 'agent', lang: r.lang, id: r.call, own: projectId, advises: r.advises, from: `${name} · ${tid}`, turn: { orgId: r.orgId, model: (run.config as { model?: string } | undefined)?.model, as: { kind: 'agent', by: name, via: tid, taskId: task.id, call: r.call, behind } } }
    }
    const a = token ? this.d.access.by(token) : undefined
    return a && { kind: 'client', lang: auth.langOf(a.user.id), id: a.access.id, scope: a.access.scope, from: a.access.name, turn: { orgId: a.access.orgId, user: a.user, as: { kind: 'client', by: a.user.id, via: a.access.name } } }
  }
}
