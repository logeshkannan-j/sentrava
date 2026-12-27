// The app's typeface: Anek Tamil, one family for English and Tamil, with a width axis (text at normal width,
// titles and figures a little narrower). See src/index.css.
import '@fontsource-variable/anek-tamil/wdth.css'
// Printed documents (the permit, the ID card, report copies) keep Sofia Sans, the lettering their fixed layouts
// were set in. These fonts download only when such a document is on screen.
import '@fontsource-variable/sofia-sans'
import '@fontsource-variable/sofia-sans-semi-condensed'
import '@fontsource-variable/sofia-sans-condensed'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

/** How long the loading animation takes to play through once (see index.html). */
const SPLASH_MS = 1300

/** Opening the app: let the animation finish the first time in a tab. Reloads and card checks never wait for it. */
function dismissSplashAfterIntro() {
  let seen = true
  try {
    seen = sessionStorage.getItem('sentrava.introSeen') === '1'
    sessionStorage.setItem('sentrava.introSeen', '1')
  } catch { /* storage blocked: do not wait */ }
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.setTimeout(dismissSplash, seen || still ? 0 : Math.max(0, SPLASH_MS - performance.now()))
}

function dismissSplash() {
  // The app started, so the page shell's one-time automatic retry is available again next time.
  try { sessionStorage.removeItem('sentrava.bootRetry') } catch { /* storage blocked */ }
  const splash = document.getElementById('boot-splash')
  if (!splash) return
  splash.style.opacity = '0'
  splash.style.pointerEvents = 'none'
  window.setTimeout(() => splash.remove(), 450)
}

const root = createRoot(document.getElementById('root')!)

// A scanned ID card opens "/verify/<card code>": load only the public card check, not the whole signed-in app.
const isCardCheck = /^\/verify(\/|$)/i.test(window.location.pathname) || /^#\/?verify\//i.test(window.location.hash)

if (isCardCheck) {
  void import('./pages/VerifyPage').then(({ VerifyPage }) => {
    root.render(<StrictMode><VerifyPage onReady={dismissSplash} /></StrictMode>)
  })
} else {
  void import('./AppRoot').then(({ AppRoot }) => {
    root.render(<StrictMode><AppRoot onReady={dismissSplashAfterIntro} /></StrictMode>)
  })
}
