import { useEffect } from 'react'

let gone: ReturnType<typeof setTimeout> | undefined

/**
 * The loading screen of index.html: it fades out once a screen of the UI is up, and comes back while the
 * page waits with no screen of its own. Hidden, it stops its animations.
 */
export function boot(on: boolean) {
  const el = document.getElementById('boot')
  if (!el) return
  clearTimeout(gone)
  if (on) { el.hidden = false; requestAnimationFrame(() => el.classList.remove('out')) }
  else if (!el.hidden) { el.classList.add('out'); gone = setTimeout(() => { el.hidden = true }, 400) }
}

/** Put where the screen is up: it takes the loading screen away once mounted. */
export function Unboot() { useEffect(() => boot(false), []); return null }
