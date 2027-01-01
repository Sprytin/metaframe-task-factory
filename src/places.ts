/** The way from a waiting task to the number that holds it: the cycle's on its board, a pool's or a subscription's in «Подписки». */
let wanted: string | undefined
const EVENT = 'sdlc:places'

export function openPlaces(id: string, cycle = false) {
  wanted = id
  if (cycle) location.hash = `#/board/${id}`
  else window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'subs' }))
  window.dispatchEvent(new Event(EVENT))   // the page may be open already; else it asks when it opens
}

/** The page of this very agent, from a task that waits for its settings. */
export function openAgent(name: string) {
  wanted = `agent:${name}`
  window.dispatchEvent(new CustomEvent('sdlc:view', { detail: 'agents' })); window.dispatchEvent(new Event(EVENT))
}

/** A page's side: `on` gets what was asked for, now or later, and says whether it is its own. */
export function onPlaces(on: (id: string) => boolean): () => void {
  const take = () => { if (wanted && on(wanted)) wanted = undefined }
  take(); window.addEventListener(EVENT, take); return () => window.removeEventListener(EVENT, take)
}
