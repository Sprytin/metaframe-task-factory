/**
 * The one place the product knows models by name: the offline fallback lists, the price estimates and the cost order.
 * The live list of a subscription comes from its engine (server/models.ts writes `models`, `modelsFrom`, `modelsAt`
 * onto the subscription); the lists here are used only when the engine cannot be asked (no login yet, offline).
 * Shared by the server (prices of a run, the helper's cheapest model) and the interface (new subscriptions, labels).
 */
import { tr } from './i18n.ts'
export type ModelProvider = 'anthropic' | 'openai'

/** What the engines listed on 2026-12-11 (Anthropic /v1/models, Codex models_cache.json), newest first; Opus 5.6 since 2026-12-22. */
export const FALLBACK_MODELS: Record<ModelProvider, string[]> = {
  anthropic: ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  openai: ['gpt-6-luna', 'gpt-5.6-luna'],
}

/** Whose model it is, by its name; undefined for a name nobody here knows. */
export const modelProvider = (model: string): ModelProvider | undefined =>
  /^claude|^(opus|sonnet|haiku|fable)\b/.test(model) ? 'anthropic' : /^(gpt|codex|o\d)/.test(model) ? 'openai' : undefined
/** Whose accounts and models an engine runs on; undefined for an engine the runner does not have yet. */
export const engineProvider = (engine: string): ModelProvider | 'google' | undefined => engine === 'antigravity' ? 'google' : engine === 'claude-code' ? 'anthropic' : engine === 'codex' ? 'openai' : undefined
/** Claude Code runs Claude models, Codex runs OpenAI ones. An unknown name passes. */
export const pairFits = (engine: string, model?: string) => {
  if (model && (engine === 'antigravity' || model === 'agy-auto')) return engine === 'antigravity' && model === 'agy-auto'
  const e = engineProvider(engine), m = model ? modelProvider(model) : undefined
  return !e || !m || e === m
}

export const fallbackModels = (provider: string): string[] => provider === 'google' ? ['agy-auto'] : [...(FALLBACK_MODELS[provider as ModelProvider] ?? [])]

/**
 * USD per million tokens [input, output, cache read] by model family. Claude's are what Claude Code itself counts by
 * (fitted to 83 totals of its sessions without a remainder, 2026-12-13). Estimates until the engine reports the run's
 * total (Claude Code does, Codex does not). A family not listed costs DEFAULT_PRICE.
 */
type Price = [input: number, output: number, cached: number]
// The Standard table, not Fast: https://developers.openai.com/api/docs/pricing (2026-12-14), requests up to 272K of input.
// Only an exact model match can be used for a Codex bill. Family estimates below still sort the helper's choices.
const CODEX_PRICES = new Map<string, Price>([
  ['gpt-6.3-astra', [8, 40, 0.4]], ['gpt-6.2-astra', [8, 40, 0.4]],
  ['gpt-6.2-sol', [2, 10, 0.1]], ['gpt-6.1-terra', [1, 5, 0.05]], ['gpt-6-luna', [0.1, 0.5, 0.01]],
  ['gpt-5.5', [5, 30, 0.5]], ['gpt-5.4-mini', [0.75, 4.5, 0.075]], ['gpt-5.2', [1.75, 14, 0.175]],
])
/** These have one price for any length. */
const CODEX_FLAT = new Set(['gpt-5.4-mini', 'gpt-5.2'])
export const hasCodexPrice = (model: string) => CODEX_PRICES.has(model)
const PRICES: Array<[RegExp, Price]> = [
  [/mini|nano|flash/, [0.25, 2, 0.025]],
  [/haiku|luna/, [0.1, 0.5, 0.01]],
  [/gpt|codex|o\d/, [1.25, 10, 0.125]],
  [/sonnet/, [2, 10, 0.1]],
  [/opus/, [4, 20, 0.2]],
  [/fable/, [8, 40, 0.2]],
]
const DEFAULT_PRICE: Price = [3, 15, 0.3]

export const priceOf = (model: string): Price => CODEX_PRICES.get(model) ?? PRICES.find(([re]) => re.test(model))?.[1] ?? DEFAULT_PRICE
/** What tokens cost. `written`: put into the 1-hour cache, the one Claude Code uses, at twice the input price. */
export function tokensUsd(model: string, t: { input?: number; cached?: number; written?: number; output?: number }): number {
  const [pi, po, pc] = priceOf(model)
  return ((t.input ?? 0) * pi + (t.cached ?? 0) * pc + (t.written ?? 0) * pi * 2 + (t.output ?? 0) * po) / 1e6
}
/** What Codex's tokens cost. `request`: the input of the one request they are; over 272K, input and cache cost twice, output half as much again. */
export function codexUsd(model: string, t: { input: number; cached: number; output: number }, request = 0): number {
  return tokensUsd(model, request > 272_000 && !CODEX_FLAT.has(model) ? { input: t.input * 2, cached: t.cached * 2, output: t.output * 1.5 } : t)
}

/** The cheapest model of a list by input price (the helper's model when the org has not chosen one); ties keep the list's order. */
export function cheapest(models: string[]): string | undefined {
  return models.map((m, i) => ({ m, i, usd: priceOf(m)[0] })).sort((a, b) => a.usd - b.usd || a.i - b.i)[0]?.m
}

/** The newest model of a family in a list: claude-opus-5-6 before claude-opus-5-5 in whatever order the list has them. */
const newest = (models: string[], family: string) => models.filter(m => m.includes(family)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]

/**
 * A list as a person picks from it, the fresh first. Claude's families count their versions apart (Fable 5.2 is
 * no older than Opus 5.6): the newest of each, the dearer first, then the ones before them. The others go by version.
 * Only for showing: the first of a subscription's own list is a new agent's default.
 */
export function freshFirst(models: string[]): string[] {
  const bare = (m: string) => m.replace(/-\d{8}$|-\d{4}-\d\d-\d\d$/, '')
  const version = (m: string) => (bare(m).match(/\d+/g) ?? []).map(Number)
  const newer = (a: string, b: string) => { const x = version(a), y = version(b); return (y[0] ?? 0) - (x[0] ?? 0) || (y[1] ?? 0) - (x[1] ?? 0) }
  const dearer = (a: string, b: string) => priceOf(b)[0] - priceOf(a)[0]
  const all = [...new Set(models)], claude = all.filter(m => m.startsWith('claude-')).sort(newer)
  const family = (m: string) => bare(m).replace(/[\d-]+/g, ' ').trim()
  const age = new Map(claude.map(m => [m, claude.filter(x => family(x) === family(m)).indexOf(m)]))
  return [...claude.sort((a, b) => age.get(a)! - age.get(b)! || dearer(a, b)), ...all.filter(m => !age.has(m)).sort((a, b) => newer(a, b) || dearer(a, b))]
}

/** The middle model of a list, a cycle's: Opus where there is one, else the next price below the dearest; of two prices the dearer. Ties keep the list's order. */
export function middle(models: string[]): string | undefined {
  const usd = (m: string) => priceOf(m)[0], prices = [...new Set(models.map(usd))].sort((a, b) => b - a)
  return newest(models, 'opus') ?? models.find(m => usd(m) === prices[prices.length > 2 ? 1 : 0])
}

/**
 * An agent's engine and model on a subscription of `provider`: its own if that provider runs them, else the nearest it
 * has, the strongest for the strongest and the others by price. So an org with one subscription works on what there is.
 */
export function fitTo(provider: string, models: string[], want: { engine: string; model: string }): { engine: 'claude-code' | 'codex' | 'antigravity'; model: string } {
  const engine = provider === 'google' ? 'antigravity' : provider === 'openai' ? 'codex' : 'claude-code'
  if (want.engine === engine) return { engine, model: want.model }
  const all = models.length ? models : fallbackModels(provider), big = /opus|fable|astra/.test(want.model), usd = priceOf(want.model)[0]
  if (provider === 'anthropic') return { engine, model: newest(all, big ? 'opus' : usd < 1 ? 'haiku' : 'sonnet') ?? all[0] }
  const off = (m: string) => Math.abs(priceOf(m)[0] - usd)
  return { engine, model: big ? all[0] : all.reduce((best, m) => off(m) < off(best) ? m : best) }
}

/** How hard a model thinks before it answers, in the words of both engines. No model we have can be told not to think at all. */
export type Level = 'low' | 'medium' | 'high' | 'max'
export const LEVEL_NAMES: Record<Level, string> = { get low() { return tr('shared.models.low') }, get medium() { return tr('shared.models.medium') }, get high() { return tr('shared.models.high') }, get max() { return tr('shared.models.max') } }
/**
 * The levels a model takes, by what the CLIs sent for each one (2026-12-14, Claude Code 2.1.346, Codex 0.177.4 and its
 * models_cache.json): Haiku 4.5 has none, Opus 4.5 and the Codex models before 5.6 stop at `high`.
 */
export const levelsOf = (model: string): Level[] => /haiku-4/.test(model) ? []
  : /opus-4-5|^gpt-5\.[0-5]\b/.test(model) ? ['low', 'medium', 'high'] : ['low', 'medium', 'high', 'max']
/** The level a run goes at: the chosen one, or the nearest the model has; `medium` when none is chosen; undefined for a model without levels. */
export function levelOf(model: string, chosen?: string): Level | undefined {
  const all = levelsOf(model)
  return all.find(l => l === chosen) ?? (chosen === 'max' ? all.at(-1) : all.find(l => l === 'medium'))
}

interface HelperSub { id: string; provider: string; status?: string; limit5h?: number; limitWeek?: number; refusal?: { retryAt: number } }
/** Signed in and not out of limits: a call on it can work. */
const alive = (s: HelperSub, signedIn: boolean) => signedIn && s.status !== 'attention' && (s.limit5h ?? 100) > 1 && (s.limitWeek ?? 100) > 1
/**
 * The account the agent MetaFrame works on, oldest first in `subs`: the org's choice, else a Claude, then a ChatGPT one that can work
 * now. One the provider has just refused (billing, login, access) is passed over while another is left. One rule for the server, which calls it, and the interface, which names it.
 */
export function helperSub<S extends HelperSub>(subs: S[], chosen: string | undefined, signedIn: (s: S) => boolean): S | undefined {
  // any engine the helper runs (server/assist.ts): Claude first, Codex when no Claude can work
  const own = [...subs.filter(s => s.provider === 'anthropic'), ...subs.filter(s => s.provider === 'openai')], taken = own.filter(s => !((s.refusal?.retryAt ?? 0) > Date.now()))
  const all = taken.length ? taken : own
  return all.find(s => s.id === chosen) ?? all.find(s => alive(s, signedIn(s))) ?? all.find(signedIn) ?? all[0]
}
/**
 * Its model: the org's choice on that account, else the cheapest. A whole cycle is always the middle model's:
 * the choice is for the small things (given a tester's boards, Sonnet took a start by hand).
 */
export function helperModel(models: string[], provider: string, chosen?: string, kind?: string): string | undefined {
  const all = models.length ? models : fallbackModels(provider)
  const own = chosen && models.includes(chosen) ? chosen : undefined
  return kind === 'cycle' ? middle(all) : own ?? cheapest(all)
}

/** «Opus 5.6» for claude-opus-5-6; other ids as they are. */
export const modelLabel = (m: string) => m === 'agy-auto' ? tr('shared.runner.auto') : m.startsWith('claude-')
  ? m.replace(/^claude-([a-z]+)-([\d-]+?)(-\d{8})?$/, (_, f: string, v: string) => f[0].toUpperCase() + f.slice(1) + ' ' + v.replace(/-/g, '.'))
  : m
