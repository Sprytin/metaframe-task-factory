import { tr } from './lang.ts'
import type { Doc, Store } from './store.ts'

/**
 * A task whose text a stranger may have written: another program sent it to a card
 * (webhook, alert) nobody has vouched for. GitHub's issues wait for a person and Telegram's chats are listed by one.
 */
export type FromOutside = { source?: { channel: string; trigger?: string }; outside?: string }

/** The card it came by, `<cycle>:<card>`: its own, or that of the task whose agent made it. */
export const outsideOf = (t: FromOutside): string | undefined => t.outside ?? (['webhook', 'alert'].includes(t.source?.channel ?? '') ? t.source!.trigger ?? '' : undefined)

/** Read anew for every run, so a tick on the card opens the tasks that already came. A card that is gone vouches for nothing. */
export function byStranger(store: Store, t: FromOutside): boolean {
  const at = outsideOf(t)
  if (at === undefined) return false
  const [flowId, nodeId] = at.split(':'), flow = store.get('flows', flowId) as (Doc & { nodes?: Array<{ id: string; data?: { trusted?: boolean } }> }) | undefined
  return flow?.nodes?.find(n => n.id === nodeId)?.data?.trusted !== true
}

/** What a run on such a task keeps of the engine's own tools: nothing that reads the server, runs on it or opens an address the text chose. */
export const SAFE_TOOLS = new Set(['WebSearch'])

/** Said at the end of every message of such a run. */
export const GUARDED = () => tr('prompts.strangers.this_tasks_text_came_from')
