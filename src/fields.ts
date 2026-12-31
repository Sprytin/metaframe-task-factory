/**
 * The texts a person writes for an agent, each with the helper beside it (src/Helper.tsx, server/enrich.ts). The server
 * reads this file too: no browser types here.
 */
import { tr } from './i18n.ts'
export const HELPED = ['task', 'skill', 'skill_when', 'role', 'prompt', 'step', 'step_about', 'cycle'] as const
export type Helped = typeof HELPED[number]

/** Where the text stands; the server reads the rest from the organization's own records. `stepId` is a node of `flowId`. */
export interface Around { title?: string; agentId?: string; skillId?: string; flowId?: string; stepId?: string; parentId?: string; parent?: string }

/** A longer text is refused whole: a cut one, accepted, would lose its end. */
export const HELPED_MAX = 16_000

const TITLE_MAX = 70
/** The name of a task made from a description alone: its first thought, short. The helper model then writes a better one (server/assist.ts). */
export function firstTitle(description: string): string {
  const lines = description.split('\n').map(l => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '')
    .replace(/^\s*(?:(?:#+|>|[-*+]|\d+[.)]|\[[ xX]?\])\s+)*/, '').replace(/\s+/g, ' ').trim())
  const line = lines.find(l => /[\p{L}\p{N}]/u.test(l)) ?? ''
  const thought = (/^.{12,}?[.!?…](?=\s|$)/u.exec(line)?.[0] ?? line).replace(/[\s.,;:…]+$/, '')
  if (thought.length <= TITLE_MAX) return thought || tr('shared.board.new_task')
  const head = thought.slice(0, TITLE_MAX + 1), clause = /^.{20,}(?=[,;:] | [—–-] )/u.exec(head)?.[0]
  return clause ?? `${/^.{20,}(?= )/u.exec(head)?.[0] ?? [...head].slice(0, -2).join('')}…`
}
