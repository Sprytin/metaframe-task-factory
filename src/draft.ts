import { tr } from './i18n.ts'
import type { Spec } from './cron.ts'

/**
 * A cycle drafted from words: what the helper proposes, the server checks and the sheet
 * shows before anything is created. Read by the server too, so no browser types here.
 */
export type DraftChannel = 'chat' | 'telegram' | 'github' | 'alert' | 'cron' | 'webhook'
export interface DraftStep { kind: 'step' | 'human'; title: string; about?: string; agent?: string; skill?: string; ask?: string; icon?: string
  /** As on the scheme (src/new-project.ts `StageData`); a template's step sets them, the helper does not. */
  pinned?: boolean; fresh?: boolean }
/** A new agent; `why` is the reason it is not one of the org's own. */
export interface DraftAgent { name: string; role: string; why: string; prompt: string; size: 'small' | 'middle' | 'big'; tools: string[]; connectors: string[] }
export interface DraftSkill { name: string; description: string; body: string }
/**
 * What the cycle needs and the org does not have yet. `agent`: who gets the access (a Telegram bot's token is the
 * start's, nobody's). `outside`: the person sets it up on their own side and says when it is done.
 */
export interface Need { kind: 'connector' | 'secret' | 'outside'; done?: boolean; name: string; title: string; why: string; agent?: string }
export interface CycleDraft {
  name: string
  /** What the person makes, named for their first project; a likely first task, shown running through the cycle. */
  product?: string; example?: string
  start: { title: string; channel: DraftChannel; schedule?: Spec; secret?: string }
  steps: DraftStep[]; agents: DraftAgent[]; skills: DraftSkill[]; needs: Need[]
}

/** What an access is checked against: the org's connectors, secrets and agents as they are now. */
export interface Have {
  connectors: Array<{ name: string; status?: string }>
  secrets: Array<{ id: string; name: string; set?: boolean; value?: string }>   // `value`: typed in this browser, the server's `set` does not come back to it
  agents: Array<{ name: string; mcp?: string[]; secrets?: string[] }>
}
/** Is it there and working? */
export const has = (n: Need, h: Have): boolean => n.kind === 'outside' ? !!n.done : n.kind === 'connector'
  ? h.connectors.some(c => c.name === n.name && c.status === 'connected')
  : h.secrets.some(s => s.name === n.name && (s.set || s.value))
/** May the agent that needs it use it? */
export const granted = (n: Need, h: Have): boolean => {
  const a = n.agent ? h.agents.find(x => x.name === n.agent) : undefined
  if (!a) return true
  return n.kind === 'connector' ? !!a.mcp?.includes(n.name) : h.secrets.some(s => s.name === n.name && a.secrets?.includes(s.id))
}
export const unmet = (needs: Need[] | undefined, h: Have): Need[] => (needs ?? []).filter(n => !has(n, h) || !granted(n, h))

/**
 * A start another program calls: what the person does on their side is always said, and so is that this MetaFrame is
 * open on its own computer only (`host`: the address it is read at, the one the program would be given).
 */
export function outsideNeeds(d: CycleDraft, host: string): CycleDraft {
  if (d.start.channel !== 'webhook' && d.start.channel !== 'alert') return d
  const local = /^(localhost|127\.[\d.]+|\[?::1\]?)$/.test(host)
  const add: Need[] = [
    ...(d.needs.some(n => n.kind === 'outside') ? [] : [{ kind: 'outside' as const, name: 'sender', title: tr('shared.draft.the_program_that_will_send'), why: tr('shared.draft.it_calls_the_cycles_address') }]),
    ...(local ? [{ kind: 'outside' as const, name: 'public-address', title: tr('shared.draft.metaframes_address_on_the_network'), why: tr('shared.draft.it_opens_only_on_this') }] : []),
  ]
  return add.length ? { ...d, needs: [...d.needs, ...add] } : d
}
