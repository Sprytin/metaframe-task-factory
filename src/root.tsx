import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { Gate } from './Login'
import { CONSENT_PATH, Consent } from './Consent'
import { Legal, legalPage } from './Legal'
import { startExitMotion } from './exit'
import { Unboot, boot } from './boot'
import { startSidewaysWheel } from './wheel'
import { startOneTick } from './tick'
import { markNoGpu } from './gpu'

startExitMotion()
startSidewaysWheel()
startOneTick()
markNoGpu()
// an iPhone zooms into any field with text under 16 px; with this it does not, and a pinch still zooms there
if (/iP(hone|ad|od)/.test(navigator.userAgent) || /Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) document.querySelector<HTMLMetaElement>('meta[name=viewport]')!.content += ', maximum-scale=1'

// the app comes in its own file, asked for at once: the sign-in and the set-up show before it has come
const app = import('./App.tsx'), App = lazy(() => app)
const legal = legalPage(location.pathname)
if (legal || location.pathname === CONSENT_PATH) boot(false)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {legal ? <Legal page={legal} /> : location.pathname === CONSENT_PATH ? <Consent /> : <Gate><Suspense><App /><Unboot /></Suspense></Gate>}
  </StrictMode>,
)
