import { addDictionary, allLanguages, FALLBACK, locale, pickLanguage, setLanguages, setLocale, tr, type Language } from './i18n.ts'
import languages from '../locales/languages.json'

/**
 * The page's language (docs/localization.md): the one the person has chosen, else the first of their browser's that there
 * is a dictionary for, else English. It is loaded before the app, so a change of it reloads the page. The choice is a
 * cookie: every request carries it, a file's and a stream's too, and the server answers in the same language.
 */
const files = import.meta.glob<Record<string, string>>('../locales/*/*.json', { import: 'default' })
const COOKIE = 'lang'
const chosen = () => document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`))?.[1]

export async function loadLanguage() {
  setLanguages(languages as Language[])
  const code = pickLanguage([chosen() ?? '', ...navigator.languages]) ?? FALLBACK
  // records are recognized by their words in the language they are stored in and in English (src/i18n.ts `said`)
  const wanted = Object.keys(files).filter(f => f.includes(`/${code}/`) || f.includes(`/${FALLBACK}/`) || f.endsWith('/ru/events.json'))
  await Promise.all(wanted.map(async f => addDictionary(f.split('/')[2], await files[f]())))
  setLocale(() => code)
  document.documentElement.lang = code
  document.getElementById('boot')?.setAttribute('aria-label', tr('ui.consent.loading'))
}

/** The page in this language from now on in this browser; true when it is being loaded anew for that. */
export function speak(code?: string): boolean {
  const known = code && pickLanguage([code])
  if (!known) return false
  document.cookie = `${COOKIE}=${known}; path=/; max-age=31536000; samesite=lax`
  if (known === locale() || chosen() !== known) return false
  location.reload(); return true
}
export const languageList = allLanguages
