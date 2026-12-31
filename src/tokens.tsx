import { tr } from './i18n'
import { useEffect, useState } from 'react'

/**
 * Prompt size in tokens, not characters.
 * o200k_base is the open tokenizer of current OpenAI models; other vendors' tokenizers differ by roughly
 * ±15%, so the number is shown as an estimate. Loaded lazily: the ranks table is a few MB.
 */
let counter: ((s: string) => number) | null = null
let loading: Promise<void> | null = null
const load = () => loading ??= import('gpt-tokenizer/encoding/o200k_base').then(m => { counter = (s: string) => m.countTokens(s) })

export function useTokens(text: string): number | null {
  const [n, setN] = useState<number | null>(() => counter ? counter(text) : null)
  useEffect(() => {
    let live = true
    const run = () => { if (live && counter) setN(counter(text)) }
    if (counter) { const t = setTimeout(run, 120); return () => { live = false; clearTimeout(t) } }
    load().then(run)
    return () => { live = false }
  }, [text])
  return n
}

/** The counter itself, for a screen that prices many texts at once: null until the tokenizer has loaded. */
export function useCounter(): ((s: string) => number) | null {
  const [c, setC] = useState<((s: string) => number) | null>(() => counter)
  useEffect(() => { let live = true; if (!counter) load().then(() => { if (live) setC(() => counter) }); return () => { live = false } }, [])
  return c
}

export const tokenLabel = (n: number | null) => n == null ? tr('ui.tokens.counting_tokens') : tr('ui.tokens.tokens', { n })

/** A quiet token counter for under a prompt field. */
export function TokenCount({ text, className = '' }: { text: string; className?: string }) {
  const n = useTokens(text)
  return <span className={`tabular-nums ${className}`} title={tr('ui.tokens.estimated_with_the_o200k_tokenizer')}>{tokenLabel(n)}</span>
}
