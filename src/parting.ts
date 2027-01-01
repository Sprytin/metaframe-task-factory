import { quoted, tr } from './i18n'

/** What deleting a pool or a subscription does to the agents, in the words of both windows (`partAgents`). */
export const leftText = (left: Array<{ name: string }>) => left.length ? tr('ui.subscriptions.left_without_a_subscription_will', { leftLength: !!(left.length === 1), left: left.map(a => a.name).join(', ') }) : ''
export const movedText = (to: Array<{ name: string }>) => to.length ? tr('ui.subscriptions.agents_will_move_to', { one: to.length === 1, names: to.map(s => quoted(s.name)).join(', ') }) : ''
