import { tr } from './i18n.ts'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, hasSignIn, type Attached } from './db'
import { away } from './sync'
import type { Around, Helped } from './fields'
import { outsideNeeds, type CycleDraft } from './draft'
import { helperModel, helperSub, modelLabel } from './models'   // the same choice the server makes (server/assist.ts)

/**
 * The org's helper model and the help it gives in the interface. The answers come from the server's
 * POST /api/orgs/:id/assist (a real one-shot model call on the org's subscription, see server/assist.ts). Only a new
 * skill has a template to answer when the call fails, and its result says so (`fallback`).
 */

export function useAssistant(orgId?: string, kind?: 'cycle') {
  return useLiveQuery(async () => {
    if (!orgId) return null
    const org = await db.orgs.get(orgId)
    const subs = await db.subscriptions.where('orgId').equals(orgId).sortBy('createdAt')
    const sub = helperSub(subs, org?.assistant?.subscriptionId, s => s.kind !== 'plan' || hasSignIn(s))
    const model = sub && helperModel(sub.models, sub.provider, sub.id === org?.assistant?.subscriptionId ? org.assistant.model : undefined, kind)
    return sub && model ? { sub, model, label: modelLabel(model) } : null
  }, [orgId, kind]) ?? null
}

export type Assisted<T> = T & { fallback?: string }
const post = async (orgId: string, body: Record<string, unknown>, signal?: AbortSignal) => {
  const res = await fetch(`/api/orgs/${encodeURIComponent(orgId)}/assist`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sdlc': '1' }, body: JSON.stringify(body), signal })
  return res
}
const why = (e: unknown) => (e as Error)?.message || tr('ui.ai.the_assistant_is_unavailable')
const fail = async (res: Response) => { throw new Error((await res.json().catch(() => ({})) as { error?: string }).error ?? (away(res) ? tr('ui.login.the_server_is_not_responding_2') : tr('ui.ai.error', { status: res.status }))) }

/** «Улучшить»: a proposal for one text (src/Helper.tsx). It throws what went wrong: no template answers for the model here. */
export async function enrich(orgId: string | undefined, ask: { field: Helped; text: string; ask: string; at: Around; subtasks?: boolean }, signal: AbortSignal): Promise<{ text: string; subtasks: string[] }> {
  if (!orgId) throw new Error(tr('ui.ai.no_organization'))
  const res = await post(orgId, { kind: 'enrich', ...ask }, signal).catch(e => { throw signal.aborted ? e : new Error(tr('ui.admin_page.no_connection_to_the_server')) })
  if (!res.ok) await fail(res)
  return (await res.json() as { data: { text: string; subtasks: string[] } }).data
}

/** The whole cycle from words, checked on the server. It throws what went wrong: an invented cycle could not work.
 * `own`: with agents of its own, not the org's. `on`: the account and model a person chose, else the server's pick. */
export async function draftCycle(orgId: string | undefined, projectId: string, text: string, signal: AbortSignal, own = false, on?: { subscriptionId: string; model: string }): Promise<CycleDraft> {
  if (!orgId) throw new Error(tr('ui.ai.no_organization'))
  const res = await post(orgId, { kind: 'cycle', text, projectId, ...(own ? { own } : {}), ...on }, signal).catch(e => { throw signal.aborted ? e : new Error(tr('ui.admin_page.no_connection_to_the_server')) })
  if (!res.ok) await fail(res)
  return outsideNeeds((await res.json() as { data: CycleDraft }).data, location.hostname)
}

/** «Собрать» a skill through the helper model (JSON, validated on the server); `fallback` is set when `draft` (the template) was used instead. */
export async function draftSkillReal(orgId: string | undefined, name: string, text: string, draft: () => { name: string; description: string; body: string }): Promise<Assisted<{ name: string; description: string; body: string }>> {
  if (!orgId) return { ...draft(), fallback: tr('ui.ai.no_organization_2') }
  try {
    const res = await post(orgId, { kind: 'skill', name: name.trim() || undefined, text })
    if (!res.ok) await fail(res)
    return (await res.json() as { data: { name: string; description: string; body: string } }).data
  } catch (e) { return { ...draft(), fallback: why(e) } }
}

/** Whose manager is spoken to: a project's, or the whole organization's. */
export type PmHome = `projects/${string}` | `orgs/${string}`
const pmCall = async (home: PmHome, path: string, method: string, body?: unknown) => {
  const res = await fetch(`/api/${home}/pm${path}`, { method, headers: { 'content-type': 'application/json', 'x-sdlc': '1' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) await fail(res)
  return res
}
export const pmConfirm = async (home: PmHome, messageId: string, yes: boolean, keys?: Record<string, string>) => await (await pmCall(home, '/confirm', 'POST', { messageId, yes, keys })).json() as { error?: string }
export const pmStop = (home: PmHome) => pmCall(home, '/stop', 'POST', {})
export const pmUnwatch = (home: PmHome, id: string) => pmCall(home, `/watches/${encodeURIComponent(id)}`, 'DELETE')
/** The account and model that answer next and the models that account has; `insteadOf`: the chosen account cannot work, this one stands in. With `to`, it is changed first. */
/** Where the manager answers from; `lack`: why it cannot now (server/pm.ts). */
export interface PmPlace { id?: string; name?: string; cloud?: boolean; box?: boolean; seenAt?: number; lack?: 'none' | 'cloud' | 'paused' | 'offline' | 'noengine' | 'nologin'; engine?: 'claude-code' | 'codex' /* to sign in to */ }
export interface PmModel { model: string; models: string[]; sub?: string; insteadOf?: string; at?: PmPlace }
export const pmModel = async (home: PmHome, to?: { model: string } | { sub: string } | { runtime: string }) => await (await pmCall(home, '/model', to ? 'POST' : 'GET', to)).json() as PmModel
export const pmClear = (home: PmHome) => pmCall(home, '', 'DELETE')

/** A message to the manager. The server keeps the conversation and finishes the answer by itself; `onDelta` only gets its words as they are written (null: they start over). */
export async function pmAsk(home: PmHome, text: string, files: Attached[], onDelta: (s: string | null) => void, first?: boolean): Promise<void> {
  const reader = (await pmCall(home, '', 'POST', { text, ...(files.length ? { files: files.map(f => f.id) } : {}), ...(first ? { first } : {}) })).body!.getReader(), dec = new TextDecoder()
  let buf = ''
  for (;;) {
    // the connection broke: the answer goes on at the server and comes with the project's or the organization's record
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
    if (value) buf += dec.decode(value, { stream: true })
    const lines = buf.split('\n'); buf = lines.pop() ?? ''
    for (const l of lines) {
      if (!l.trim()) continue
      const m = JSON.parse(l) as { delta?: string; restart?: boolean }
      if (m.restart) onDelta(null)
      else if (m.delta) onDelta(m.delta)
    }
    if (done) return
  }
}
