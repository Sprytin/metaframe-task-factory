import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { join, resolve } from 'node:path'
import { FALLBACK, addDictionary, allLanguages, pickLanguage, setLanguages, setLocale, type Language } from '../src/i18n.ts'
export { FALLBACK, answersIn, asRecord, byName, cause, date, inAll, isNamed, locale, num, pickLanguage, quoted, rec, said, textLanguage, tr } from '../src/i18n.ts'

const own = resolve(import.meta.dirname, '../locales')
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
/** Languages of a folder built like locales/: its list and its dictionaries, over what is there already. */
function load(folder: string) {
  const list = read(join(folder, 'languages.json')) as Language[]
  setLanguages([...allLanguages().filter(l => !list.some(n => n.code === l.code)), ...list])
  for (const { code } of list) if (existsSync(join(folder, code)))
    for (const f of readdirSync(join(folder, code))) if (f.endsWith('.json')) addDictionary(code, read(join(folder, code, f)))
}
load(own)
if (process.env.SDLC_LOCALES) load(resolve(process.env.SDLC_LOCALES))

/** What the server speaks with nobody asking: its log is English, this is for work it starts itself. */
const DEFAULT = pickLanguage([process.env.SDLC_LANG ?? '']) ?? FALLBACK
const asked = new AsyncLocalStorage<string>()
setLocale(() => asked.getStore() ?? DEFAULT)

/** Does `fn`, and all it starts, in this language; an unknown one is the server's own. */
export const inLang = <T>(code: string | undefined, fn: () => T): T => asked.run(pickLanguage([code ?? '']) ?? DEFAULT, fn)

/** What the page or the program that asks wants to be answered in: the choice kept in the page's cookie, else the browser's own languages. */
export function langOf(req: IncomingMessage): string | undefined {
  const chosen = /(?:^|;\s*)lang=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]
  return pickLanguage([chosen ?? '', ...(req.headers['accept-language'] ?? '').split(',')])
}
