import { useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useAppearance, type Appearance } from './appearance'
import { locale, tr } from './i18n'
import { languageList, speak } from './language'
import { api } from './sync'
import { sectionTitle } from './ui'

// copy kept to the minimum
const MODES: Array<[Appearance, typeof Sun, string]> = [['system', Monitor, tr('ui.appearance_page.same_as_system')], ['light', Sun, tr('ui.appearance_page.light')], ['dark', Moon, tr('ui.appearance_page.dark')]]

const tile = (on: boolean) => `rounded-xl p-3.5 text-left transition-colors ${on ? 'bg-violet-500/[0.12] ring-2 ring-violet-500' : 'bg-white/[0.04] ring-[0.5px] ring-white/10 hover:bg-white/[0.07]'}`

/** How the app looks in this browser: the person's own choice, the same in every organization they are in. */
export function AppearancePage() {
  const [mode, setMode] = useAppearance()
  const [error, setError] = useState('')
  const say = (lang: string) => { setError(''); void api('/api/me', { lang }, 'PATCH').then(() => speak(lang), e => setError((e as Error).message)) }
  return (
    <div className="page-read">
      <section>
        <h2 className={`px-1 ${sectionTitle}`}>{tr('ui.app.appearance')}</h2>
        <div className="mt-2 grid grid-cols-3 gap-3">
          {MODES.map(([id, Icon, label]) => (
            <button key={id} onClick={() => setMode(id)}
              className={tile(mode === id)}>
              <Icon className={`h-5 w-5 ${mode === id ? 'text-violet-400' : 'text-zinc-400'}`} />
              <div className="mt-3 text-sm font-medium text-zinc-100">{label}</div>
            </button>
          ))}
        </div>
      </section>
      <section className="mt-8">
        <h2 className={`px-1 ${sectionTitle}`}>{tr('ui.appearance_page.language')}</h2>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {languageList().map(({ code, name }) => (
            <button key={code} lang={code} aria-pressed={locale() === code} onClick={() => say(code)} className={`${tile(locale() === code)} truncate text-sm font-medium text-zinc-100`}>{name}</button>
          ))}
        </div>
        {error && <p role="alert" className="mt-2 px-1 text-sm text-red-400">{error}</p>}
      </section>
    </div>
  )
}
