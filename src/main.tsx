import '@fontsource-variable/manrope'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/jetbrains-mono'
import './index.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { ThemeProvider } from './lib/theme'
import { ToastProvider } from './components/ui/toast'
import { TooltipProvider } from './components/ui/controls'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15000,
      refetchOnWindowFocus: true,
      retry: 1,
      refetchInterval: false,
    },
  },
})

function dismissSplash() {
  // The app started, so the page shell's one-time automatic retry is available again next time.
  try { sessionStorage.removeItem('sentrava.bootRetry') } catch { /* storage blocked */ }
  const splash = document.getElementById('boot-splash')
  if (!splash) return
  splash.style.opacity = '0'
  splash.style.pointerEvents = 'none'
  window.setTimeout(() => splash.remove(), 450)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={280} skipDelayDuration={120}>
          <ToastProvider>
            <App onReady={dismissSplash} />
          </ToastProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
)
