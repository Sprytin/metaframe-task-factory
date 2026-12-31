import { tr } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from './sync'
import { Brand } from './Logo'
import { useApplyAppearance } from './appearance'
import { Segmented } from './ui'

/** Who keeps this server for other people, as its environment says (server/env.ts). Nobody named: no pages and no links to them. */
type Keeper = { name: string; country: string; email: string }
let asked: Promise<Keeper | null> | undefined
/** undefined: not known yet; null: nobody. */
export function useKeeper(): Keeper | null | undefined {
  const [keeper, set] = useState<Keeper | null>()
  useEffect(() => {
    asked ??= api<{ legal?: Keeper }>('/api/auth/status').then(s => s.legal ?? null)
    asked.then(set, () => { asked = undefined; set(null) })
  }, [])
  return keeper
}
/** No lawyer has read the texts yet. */
const DRAFT = true

const Mark = ({ children }: { children: ReactNode }) => <span className="whitespace-nowrap rounded-sm bg-amber-500/15 px-1.5 py-0.5 text-amber-300">{children}</span>

type Page = 'terms' | 'privacy'
const TITLE: Record<Page, string> = { terms: tr('ui.account.terms'), privacy: tr('ui.account.privacy') }
/** «Приватность» says what the code does: a change in what is kept, sent or copied changes the line here too. */
const text = ({ name, country, email }: Keeper): Record<Page, Array<[string, ReactNode]>> => ({
  terms: [
    [tr('ui.legal.who_we_are'), <>{tr('ui.legal.metaframe_is_run_by')}{' '}{name}, {country}{tr('ui.legal.contact')}{' '}{email}.</>],
    [tr('ui.legal.what_it_is'), tr('ui.legal.metaframe_keeps_tasks_and_runs')],
    [tr('ui.agent_trace.account'), tr('ui.legal.sign_in_is_by_invitation')],
    [tr('ui.legal.your_data'), tr('ui.legal.tasks_files_and_code_stay')],
    [tr('ui.agents.agents'), tr('ui.legal.agents_make_mistakes_check_their')],
    [tr('shared.app.not_allowed'), tr('ui.legal.breaking_the_law_hacking_other')],
    [tr('ui.legal.availability'), tr('ui.legal.the_service_is_provided_as')],
    [tr('ui.legal.disputes'), <>{tr('ui.legal.the_law_that_applies_is')}{' '}{country}.</>],
  ],
  privacy: [
    [tr('ui.legal.who_is_responsible_for_the'), <>{name}, {country}{tr('ui.legal.contact')}{' '}{email}.</>],
    [tr('ui.legal.what_we_store'), tr('ui.legal.name_email_and_photo_from')],
    [tr('ui.agents.secrets'), tr('ui.legal.values_in_secrets_are_encrypted')],
    [tr('ui.legal.what_for'), tr('ui.legal.only_to_make_the_service')],
    [tr('ui.legal.who_sees_it'), tr('ui.legal.members_of_your_organization_the')],
    [tr('ui.legal.who_we_pass_it_to'), tr('ui.legal.anthropic_openai_and_other_services')],
    [tr('ui.legal.voice'), tr('ui.legal.dictation_is_recognized_on_our')],
    [tr('ui.legal.in_the_browser'), tr('ui.legal.a_sign_in_cookie_for')],
    [tr('ui.legal.deletion'), <>{tr('ui.legal.write_to')}{' '}{email}{tr('ui.legal.and_we_will_delete_your')}</>],
  ],
})

/** /terms and /privacy, open to anyone, signed in or not, on a server that has them; undefined for any other address. */
export const legalPage = (path: string): Page | undefined => path === '/terms' ? 'terms' : path === '/privacy' ? 'privacy' : undefined

export function Legal({ page: first }: { page: Page }) {
  useApplyAppearance()
  const [page, setPage] = useState(first), keeper = useKeeper()
  useEffect(() => { if (keeper === null) location.replace('/') }, [keeper])
  if (!keeper) return null
  return (
    <div className="h-dvh overflow-y-auto bg-[var(--mesh-bg)]">
      <main className="mx-auto max-w-[640px] px-6 pb-16 pt-8">
        <div className="flex items-center justify-between gap-3">
          <a href="/" aria-label="Metaframe Task Factory"><Brand short /></a>
          <Segmented value={page} options={[['terms', TITLE.terms], ['privacy', TITLE.privacy]]} onChange={p => { history.replaceState(null, '', `/${p}`); setPage(p) }} />
        </div>
        <div className="mt-11 flex items-center gap-3">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-zinc-50">{TITLE[page]}</h1>
          {DRAFT && <Mark>{tr('ui.legal.draft')}</Mark>}
        </div>
        <dl>{text(keeper)[page].map(([head, body]) => (
          <div key={head} className="mt-6"><dt className="text-base font-semibold text-zinc-50">{head}</dt><dd className="mt-1.5 text-base text-zinc-300">{body}</dd></div>
        ))}</dl>
      </main>
    </div>
  )
}

/** The two links of the sign-in screens. A tab of its own: what is typed in the form stays. */
export const LegalLinks = ({ className = '' }: { className?: string }) => useKeeper() ? (
  <nav className={`flex gap-5 text-sm text-zinc-400 ${className}`}>
    {(['terms', 'privacy'] as const).map(p => <a key={p} href={`/${p}`} target="_blank" className="hover:text-zinc-100">{TITLE[p]}</a>)}
  </nav>
) : null
