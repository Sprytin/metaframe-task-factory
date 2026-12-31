import { tr } from './i18n.ts'
import { dropKept } from './keep'
import { useSyncExternalStore } from 'react'
import { ACCOUNT_EVENT, api, resync, settled, type User } from './sync'

/**
 * The person above their organizations, as in Slack: one account, its memberships with a role in each, and the invitations waiting for it.
 * The server tells open tabs when any of it changes (the feed's «account» event); the tab that follows the feed passes
 * it on to the others.
 */
export type Role = 'owner' | 'member'
export type Membership = { id: string; role: Role; people: number }
export type Invitation = { orgId: string; orgName: string; orgPhoto?: string; role: Role; by?: string; createdAt: number; people: number }
export type Me = { user: User; orgs: Membership[]; invites: Invitation[]; admin?: boolean; own?: boolean /* no sign-in on the page: the programs on the server's computer are signed in to by themselves */; google?: boolean /* sign-in is Google's, no passwords here */; reads?: string[] /* the answers in threads they saw */; readFrom?: number /* those up to here count as seen */ }

export const ROLE_LABEL: Record<Role, string> = { owner: tr('ui.account.owner'), member: tr('ui.account.member') }
export const people = (n: number) => tr('ui.account.n_person_people', { n })
/** A link is bound to one address and kept in the hash, so the token never reaches a server log. */
export const inviteLink = (token: string) => `${location.origin}/#/invite/${token}`
export const inviteToken = () => location.hash.match(/^#\/invite\/([\w-]+)$/)?.[1]
/** Google brings the browser back to the plain address: the invitation it left from waits in this tab. */
export const keepInvite = (token: string) => sessionStorage.setItem('invite', token)
export function returnToInvite(): boolean {
  const token = sessionStorage.getItem('invite'); sessionStorage.removeItem('invite')
  if (!token || location.hash) return false
  history.replaceState(null, '', `${location.pathname}${location.search}#/invite/${token}`)
  return true
}

let me: Me | null = null
const subs = new Set<() => void>()
export const setMe = (m: Me | null) => { me = m; subs.forEach(f => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
/** The signed-in person's id, as it is stored on what they do. */
export const myId = () => me?.user.id
export const useMe = () => useSyncExternalStore(subscribe, () => me)

const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('sdlc-account') : null
const ids = (m: Me | null) => (m?.orgs ?? []).map(o => o.id).sort().join()

/** Reads the account again; when the set of organizations changed, their data comes or goes with it. */
export async function refreshMe(): Promise<void> {
  const before = me
  const next = await api<Me>('/api/me')
  if (before && before.user.id === next.user.id && ids(before) !== ids(next)) await resync()
  setMe(next)
}
const again = () => { if (me) void refreshMe().catch(() => {}) }   // signed out or offline: the feed's own retry covers it
window.addEventListener(ACCOUNT_EVENT, () => { again(); tabs?.postMessage('changed') })
if (tabs) tabs.onmessage = again

/** The answers of a thread this person has not seen; their own are not news to them. */
export const unseen = <T extends { id: string; at: number; by: string }>(m: Me | null, answers: T[]) =>
  m ? answers.filter(a => a.by !== m.user.id && a.at > (m.readFrom ?? Infinity) && !m.reads?.includes(a.id)) : []
/** They saw these answers: here at once, on their other devices by the feed. */
export function readAnswers(task: string, answers: string[]) {
  if (!me || !answers.length) return
  setMe({ ...me, reads: [...me.reads ?? [], ...answers] })
  void api('/api/me/read', { task, answers }).catch(() => {})   // not taken: the next read of the account shows them as new again
}

/** The answer of a call that changes who this person is, or where they belong. */
async function took(next: Me): Promise<void> { if (ids(me) !== ids(next)) await resync(); setMe(next); tabs?.postMessage('changed') }

export async function acceptInvite(by: { orgId: string } | { token: string }): Promise<string> {
  const r = await api<Me & { orgId: string }>('/api/invites/accept', by)
  await took(r); return r.orgId
}
export const declineInvite = async (orgId: string) => took(await api<Me>('/api/invites/decline', { orgId }))
/** The server keeps the zone of the browser used last: «запусти ночью» in the chat is this person's night. */
export function tellZone(m: Me) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (tz && tz !== m.user.tz) void api('/api/me', { tz }, 'PATCH').catch(() => {})
}
export const saveProfile = async (p: { name?: string; photo?: string | null }) => took(await api<Me>('/api/me', p, 'PATCH'))
export const changeEmail = async (email: string, password: string) => took(await api<Me>('/api/me/email', { email, password }))
export const changePassword = (current: string, next: string) => api('/api/me/password', { current, next })

/** Signs this browser out: what was typed reaches the server first, then the page starts over at the sign-in screen. */
export async function signOut(): Promise<void> {
  await settled(3000)
  await api('/api/auth/logout', {}).catch(() => null)
  dropKept()
  window.dispatchEvent(new Event('sdlc-logout'))
}

/** Remembers the organization to open; the project and cycle of the previous one go with it. */
export function rememberOrg(orgId: string) {
  if (localStorage.getItem('orgId') !== orgId) for (const k of ['projectId', 'flowId', 'openProjects']) localStorage.removeItem(k)
  localStorage.setItem('orgId', orgId)
  if (['account', 'appearance', 'settings'].includes(localStorage.getItem('view') ?? '')) localStorage.removeItem('view')
}

/** The app asks the gate for a screen above it: the list of organizations, or a new one. */
export const askGate = (to: 'orgs' | 'create') => window.dispatchEvent(new CustomEvent('sdlc:gate', { detail: to }))
