import type { Ask } from './cycle.ts'

/** Markdown as one plain run of words, for a line that only leads to the message itself. */
export const plain = (text: string) => text.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim()

/** What a message without prepared answers asks: the end of its last part with a question mark, else its first part; nothing where that one is long: the message is shown whole, and a piece of it would be there twice. */
export function questionOf(text: string, most = 220): string {
  const parts = text.replace(/```[\s\S]*?(```|$)/g, '').split(/\n+/).map(plain).filter(Boolean)
  const part = parts.findLast(p => p.includes('?'))
  if (!part) return parts[0]?.length > most ? '' : parts[0] ?? ''
  const said = part.slice(0, part.lastIndexOf('?') + 1)
  if (said.length <= most) return said
  // whole sentences from the end, as many as fit; the last one always
  return fit(said.split(/(?<=[.!?…])\s+/), most)
}
/** The message around the questions it asks, for the card: what the agent explains stays, the asked lines and the answers' line go. */
export function aroundOf(text: string, asked: string[], answers: string[] = []): string {
  const gone = new Set([...asked, ...answers].map(plain).filter(Boolean)), qs = [...gone].filter(q => q.endsWith('?'))
  // line by line: a question may follow its explanation on the next line of the same paragraph (checker)
  return text.split('\n').flatMap(line => {
    const w = plain(line)
    if (!w) return [line]
    if (gone.has(w)) return []
    const q = qs.find(q => w.includes(q))
    if (!q) return [line]
    const rest = w.replace(q, '').trim()
    return rest ? [rest] : []
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
function fit(sentences: string[], most: number) {
  let out = sentences.at(-1)!
  for (const s of sentences.slice(0, -1).reverse()) { if (out.length + s.length + 1 > most) break; out = `${s} ${out}` }
  return out
}

/** The answers to a message's questions as one message of the thread: the answer alone, or each under its question. */
export const answersText = (asks: Ask[], said: string[]) => asks.length === 1 ? said[0] : asks.map((a, i) => `**${a.text}**\n${said[i]}`).join('\n\n')
