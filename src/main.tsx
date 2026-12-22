import '@fontsource-variable/manrope'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/jetbrains-mono'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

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
    root.render(<StrictMode><AppRoot onReady={dismissSplash} /></StrictMode>)
  })
}
