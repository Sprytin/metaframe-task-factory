import { IntlMessageFormat } from 'intl-messageformat'

/**
 * The one mechanism of texts for the interface, the server and the agents (docs/localization.md): a key names a message in
 * locales/<language>/<first part of the key>.json, written in ICU MessageFormat. No text of its own is in the code.
 */
export type Language = { code: string; name: string; match: string[]; letters?: string }
export type Params = Record<string, unknown>
type Dictionary = Record<string, string>

/** What a missing message and an unknown language fall back to. */
export const FALLBACK = 'en'
/** The language records are stored in (see `rec`): what a task's history was always written in. */
const RECORDS = 'ru'

let languages: Language[] = []
let current: () => string = () => { throw new Error('No language yet: tr() may not run while the file is loading') }
const dictionaries = new Map<string, Dictionary>()
const compiled = new Map<string, IntlMessageFormat>()

export function setLanguages(list: Language[]) { languages = list }
export function addDictionary(code: string, words: Dictionary) { dictionaries.set(code, { ...dictionaries.get(code), ...words }); compiled.clear(); seen.clear(); patterns = undefined }
/** Who says what language it is now: the page has one, the server one for each request. */
export function setLocale(now: () => string) { current = now }
let recording = false
export const locale = () => recording ? RECORDS : current()
export const allLanguages = () => languages

/** The first of the asked languages (a browser's list, an Accept-Language header) that there is a dictionary for. */
export function pickLanguage(asked: readonly string[]): string | undefined {
  for (const a of asked) {
    const tag = a.trim().split(';')[0].toLowerCase()
    const found = tag && languages.find(l => l.code.toLowerCase() === tag || l.match.some(m => tag === m.toLowerCase() || tag.startsWith(`${m.toLowerCase()}-`)))
    if (found) return found.code
  }
}

/** The language a text is written in, by its letters; one in Latin letters is in `own` if that is written so too or
 * if it is only a name or two (“Login”, “API v2”), else in English. */
export function textLanguage(text: string, own?: string): string {
  const all = text.match(/\p{L}/gu)?.length ?? 0
  let best: string | undefined, most = all * .2
  for (const l of languages) if (l.letters) { const n = text.match(new RegExp(l.letters, 'gu'))?.length ?? 0; if (n > most) { best = l.code; most = n } }
  const mine = languages.find(l => l.code === own)
  return best ?? (mine && (!mine.letters || (text.match(/\p{L}{2,}/gu)?.length ?? 0) < 3) ? mine.code : FALLBACK)
}

/** An agent's instructions and, when they or what a person wrote in them are in another language than the one of now, the word to answer in this one. */
export const answersIn = (instructions: string, ...written: (string | undefined)[]): string =>
  [instructions, ...written].every(x => !x?.trim() || textLanguage(x, locale()) === locale()) ? instructions : `${instructions}\n\n${tr('prompts.cycle.answer_in', { language: languages.find(l => l.code === locale())?.name })}`

function format(code: string, key: string, params?: Params): string {
  const own = dictionaries.get(code)?.[key]
  const text = own ?? dictionaries.get(FALLBACK)?.[key]
  if (text === undefined) return key
  if (!/[{']/.test(text)) return text
  const id = `${code} ${key}`
  let message = compiled.get(id)
  if (!message) compiled.set(id, message = new IntlMessageFormat(text, own === undefined ? FALLBACK : code, undefined, { ignoreTag: true }))
  return String(message.format(params as Record<string, string>))
}

/** The message in the language of now. */
export const tr = (key: string, params?: Params) => format(locale(), key, params)

/**
 * A record: a text the system stores (a task's history, why a run failed) and others read later, each in their own language.
 * It is stored in one language whoever caused it, and shown through `said`.
 */
export const rec = (key: string, params?: Params) => format(RECORDS, key, params)

/** The same for a record put together by code: all it says inside, dates too, is in the language of records. */
export function asRecord<T>(fn: () => T): T {
  const before = recording
  recording = true
  try { return fn() } finally { recording = before }
}

/** What went wrong, inside a record: a connected computer and the engines say it in English. */
export const cause = (text: unknown) => asRecord(() => said(String(text)))

/** A name in the quotes of the language. */
export const quoted = (text: unknown) => tr('shared.text.quoted', { text })

/** The message in every language: to know a name the system gave, whatever language it was given in. */
export const inAll = (key: string): string[] => languages.map(l => format(l.code, key))
export const isNamed = (key: string, text: unknown) => inAll(key).includes(String(text))

export const num = (n: number, options?: Intl.NumberFormatOptions) => n.toLocaleString(locale(), options)
/** The clock is of 24 hours in every language: the schedules and the logs beside it are. */
export const date = (at: number | string | Date, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString(locale(), { hourCycle: 'h23', ...options })
export const byName = (a: string, b: string) => a.localeCompare(b, locale())

// --- records read back ---

type Part = { type: number; value: string; options?: Record<string, { value: Part[] }> }
type Pattern = { key: string; re: RegExp; must: string; size: number; letters: number; take: { name: string; option?: string; quoted?: boolean }[]; counts: Set<string> }
let patterns: Pattern[] | undefined
const seen = new Map<string, string>()
const escaped = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** A message of events.json as a pattern that finds its parameters in a text made by it. */
function pattern(key: string, text: string): Pattern {
  const take: Pattern['take'] = [], counts = new Set<string>()
  let must = '', size = 0, letters = 0
  const walk = (parts: Part[], count?: string, deep = false): string => parts.map((p, i) => {
    if (p.type === 0) { letters += p.value.length; size += deep ? 0 : p.value.length; if (!deep && p.value.length > must.length) must = p.value; return escaped(p.value) }
    if (p.type === 2) counts.add(p.value)
    if (p.type === 7 || p.type === 2) { take.push({ name: count ?? p.value }); return '([\\d\\s.,]+)' }
    if (!p.options) { take.push({ name: p.value, quoted: i > 0 && /[«“"]$/.test(parts[i - 1].value) }); return '([\\s\\S]+?)' }   // i18n: quotes before a parameter
    if (p.type === 6) counts.add(p.value)
    return `(?:${Object.entries(p.options).map(([option, o]) => { take.push({ name: p.value, option }); return `(${walk(o.value, p.type === 6 ? p.value : count, true)})` }).join('|')})`
  }).join('')
  const re = walk(new IntlMessageFormat(text, FALLBACK, undefined, { ignoreTag: true }).getAst() as unknown as Part[])
  return { key, re: new RegExp(`^${re}$`), must, size, letters, take, counts }
}
const SAMPLE: Record<string, number> = { one: 1, few: 2, many: 5, other: 5 }

function read(text: string): string | undefined {
  patterns ??= [...new Set([RECORDS, FALLBACK])].flatMap(code => Object.entries(dictionaries.get(code) ?? {}).filter(([k]) => k.startsWith('events.')).map(([k, m]) => pattern(k, m)))
    .filter(p => p.letters > 2 || p.counts.size).sort((a, b) => b.size - a.size)
  for (const p of patterns) {
    if (!text.includes(p.must)) continue
    const m = p.re.exec(text)
    if (!m) continue
    const params: Params = {}
    p.take.forEach(({ name, option, quoted }, i) => {
      const got = m[i + 1]
      if (got === undefined) return
      if (option === undefined) params[name] = p.counts.has(name) ? Number(got.replace(/[^\d.]/g, '')) : quoted ? got : inner(got)
      else if (p.counts.has(name)) params[name] ??= SAMPLE[option] ?? Number(option.slice(1))
      else params[name] ??= option
    })
    return format(locale(), p.key, params)
  }
}
// i18n:off the months of RECORDS, as Intl writes them
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
const DATE = /^(\d{1,2}) ([а-я]+)\.?(?: (\d{4}) г\.)?(?:(?:,| в) (\d\d):(\d\d))?$/
// i18n:on
/** A moment inside a record, a day or a day with an hour. */
function readDate(text: string): string | undefined {
  const m = DATE.exec(text), month = m ? MONTHS.findIndex(x => m[2].startsWith(x)) : -1
  if (!m || month < 0) return
  return date(new Date(Number(m[3] ?? new Date().getFullYear()), month, Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0)),
    { day: 'numeric', month: 'short', ...(m[3] ? { year: 'numeric' } : {}), ...(m[4] ? { hour: '2-digit', minute: '2-digit' } : {}) })
}
const NAMES = /^«[^«»]*»(?:, «[^«»]*»)*$/   // i18n: names in a record
/** What stands inside a record may be a record too, or a list of them. */
const inner = (text: string): string => read(text) ?? readDate(text) ?? (text.includes(', ') ? text.split(', ').map(x => read(x) ?? x).join(', ') : NAMES.test(text) ? text.replace(/«([^«»]*)»/g, (_, name) => quoted(name)) : text)   // i18n: the quotes of RECORDS

/** A stored record in the language of now; a text that is not one of ours comes back as it is. */
export function said(text: string): string
export function said(text: string | undefined): string | undefined
export function said(text: string | undefined): string | undefined {
  if (!text || locale() === RECORDS && /[а-яё]/i.test(text)) return text   // i18n: the letters of RECORDS
  const id = `${locale()} ${text}`
  let out = seen.get(id)
  if (out === undefined) {
    if (seen.size > 5000) seen.clear()
    seen.set(id, out = read(text) ?? text.split('\n').map(l => read(l) ?? l).join('\n'))
  }
  return out
}
