import { useSyncExternalStore } from 'react'
import type { Attached, TaskComment } from './db'
import { USER_KEY, onSent, push } from './sync'

/**
 * What a person wrote stays until the server has it. A draft lies in this browser by person and place (a task's
 * message, a reply, the manager's chat, a description), so a reload, a hot update or a closed pane does not take it. A
 * sent message lies in the outbox until the server answers: taken, it goes; refused, its words are back in their field.
 * Each tab keeps its own words in memory, the stored copy is the last one written.
 */
/** `sent`: the manager's question or the description as typed, until the server has it. `replyTo`: the message it answers. */
/** `to`: who is to answer, chosen under the field. `title`, `skill`: the new skill's name as typed and what was written for it. */
export interface Draft { text: string; files?: Attached[]; error?: string; sent?: { text: string; after?: string }; replyTo?: string; to?: string; title?: string; skill?: { name: string; description: string; body: string } }
/** `got`: the server has it, the feed has not brought it yet. */
export interface Out { task: string; spot: string; msg: TaskComment; whole?: TaskComment[]; got?: boolean }

const EMPTY: Draft = { text: '' }
const key = (kind: 'draft' | 'out' | 'steps' | 'form', id: string) => `sdlc-${kind}:${localStorage.getItem(USER_KEY)}:${id}`
const read = <T,>(k: string): T | undefined => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T ?? undefined } catch { return undefined } }
const store = (k: string, v?: unknown) => { try { if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k) } catch { /* full: kept in memory */ } }

const drafts = new Map<string, Draft>()
let outs: Out[] = []
const listeners = new Set<() => void>()
const tell = () => { for (const l of listeners) l() }
const listen = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

function draftAt(spot: string): Draft {
  const k = key('draft', spot)
  if (!drafts.has(k)) drafts.set(k, read<Draft>(k) ?? EMPTY)
  return drafts.get(k)!
}
export function editDraft(spot: string, change: (d: Draft) => Draft) {
  const k = key('draft', spot), d = change(draftAt(spot)), some = !!(d.text || d.files?.length || d.sent || d.error || d.replyTo || d.to || d.title || d.skill)
  drafts.set(k, some ? d : EMPTY); store(k, some ? d : undefined); tell()
}
export const dropDraft = (spot: string) => editDraft(spot, () => EMPTY)
export const useDraft = (spot: string) => useSyncExternalStore(listen, () => draftAt(spot))
/** One part of a draft: a page that reads only it is not redrawn on every key typed into the text. */
export const useDraftPart = <T,>(spot: string, part: (d: Draft) => T) => useSyncExternalStore(listen, () => part(draftAt(spot)))
export const draftText = (spot: string) => draftAt(spot).text
/** The draft as it is this moment, for the one who sends it. */
export const draftOf = draftAt

/** The messages this browser still owes the server, or that the feed has not brought back yet. */
export const useOuts = (task: string) => useSyncExternalStore(listen, () => outs).filter(o => o.task === task)
const deliver = (o: Out) => push({ table: 'tasks', op: 'patch', id: o.task, changes: { comments: [...o.whole ?? [], o.msg], updatedAt: Date.now() } })
/** Sends a message and empties its field. `whole`: the thread before it, when the server does not have it (a sample's). */
export function say(o: Out) {
  store(key('out', o.msg.id), o); outs = [...outs, o]
  dropDraft(o.spot); deliver(o)
}
/** The feed brought these: the thread itself shows them from here on. */
export function arrived(comments: TaskComment[]) {
  const rest = outs.filter(o => !o.got || !comments.some(c => c.id === o.msg.id))
  if (rest.length !== outs.length) { outs = rest; tell() }
}
/** After signing in: what an earlier page wrote and never heard back about goes again; the server takes a message once. */
export function resend() {
  const mine = key('out', '')
  outs = Object.keys(localStorage).filter(k => k.startsWith(mine)).map(k => read<Out>(k)).filter(o => !!o).sort((a, b) => a.msg.at - b.msg.at)
  for (const o of outs) deliver(o)
  tell()
}
/** The last copied steps, for «Вставить» in the scheme's menu, which may not read the system clipboard. One person's, like the drafts. */
let steps: { k: string; text: string } | undefined
export function keepSteps(text: string) {
  const k = key('steps', '')
  steps = { k, text }; store(k); store(k, text)   // the old ones go first: with no room for these, memory has them
}
export const keptSteps = () => { const k = key('steps', ''); return read<string>(k) ?? (steps?.k === k ? steps.text : undefined) }

/** The new task's form with what is written in it, by person like the drafts, but each tab has its own. Signed out, a form still on the screen keeps nothing. */
export const keptForm = <T,>() => { try { return JSON.parse(sessionStorage.getItem(key('form', '')) ?? 'null') as T | null } catch { return null } }
export function keepForm(v?: unknown) {
  if (!localStorage.getItem(USER_KEY)) return
  try { if (v) sessionStorage.setItem(key('form', ''), JSON.stringify(v)); else sessionStorage.removeItem(key('form', '')) } catch { /* full: the form still has it */ }
}

/** Sign-out: the next person at this browser finds none of it. */
export function dropKept() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(key('draft', '')) || k.startsWith(key('out', '')) || k === key('steps', '')) localStorage.removeItem(k)
  keepForm(); steps = undefined; drafts.clear(); outs = []; tell()
}

export const descSpot = (task: string) => `desc:${task}`
onSent((op, error) => {
  if (op.table !== 'tasks' || op.op !== 'patch') return
  for (const c of (op.changes?.comments ?? []) as TaskComment[]) {
    const o = outs.find(x => x.msg.id === c.id && !x.got)
    if (!o) continue
    store(key('out', c.id))
    outs = error ? outs.filter(x => x !== o) : outs.map(x => x === o ? { ...o, got: true } : x)
    // the next message may have been begun: both stay
    if (error) editDraft(o.spot, d => ({ text: [o.msg.text, d.text].filter(Boolean).join('\n\n'), files: [...o.msg.files ?? [], ...d.files ?? []], error, replyTo: o.msg.replyTo ?? d.replyTo }))
  }
  if (typeof op.changes?.description === 'string') {
    const spot = descSpot(op.id), text = op.changes.description, d = draftAt(spot)
    if (error) editDraft(spot, () => ({ text: '', sent: d.sent ?? { text }, error }))
    else if (d.sent?.text === text) dropDraft(spot)
  }
  tell()
})
