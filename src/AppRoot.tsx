import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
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

/** The signed-in app with its providers. Loaded on demand so the public ID card check stays small. */
export function AppRoot({ onReady }: { onReady: () => void }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={280} skipDelayDuration={120}>
          <ToastProvider>
            <App onReady={onReady} />
          </ToastProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
