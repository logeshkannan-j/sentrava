import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-react'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../../lib/utils'

type ToastVariant = 'success' | 'error' | 'warning' | 'info'

interface ToastInput {
  title: string
  description?: string
  variant?: ToastVariant
  duration?: number
}

interface ToastItem extends Required<Omit<ToastInput, 'description'>> {
  id: number
  description?: string
}

interface ToastContextValue {
  toast: (input: ToastInput) => void
  success: (title: string, description?: string) => void
  error: (title: string, description?: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const styles: Record<ToastVariant, { icon: typeof Info; color: string }> = {
  success: { icon: CheckCircle2, color: 'text-success' },
  error: { icon: XCircle, color: 'text-critical' },
  warning: { icon: TriangleAlert, color: 'text-warning' },
  info: { icon: Info, color: 'text-action' },
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const counter = useRef(0)

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer) { clearTimeout(timer); timers.current.delete(id) }
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback((input: ToastInput) => {
    const id = ++counter.current
    const duration = input.duration ?? (input.variant === 'error' ? 7500 : 4800)
    const item: ToastItem = { id, title: input.title, description: input.description, variant: input.variant ?? 'info', duration }
    setToasts((current) => [...current.slice(-3), item])
    const timer = setTimeout(() => {
      timers.current.delete(id)
      setToasts((current) => current.filter((entry) => entry.id !== id))
    }, duration)
    timers.current.set(id, timer)
  }, [])

  const value = useMemo<ToastContextValue>(() => ({
    toast,
    success: (title, description) => toast({ title, description, variant: 'success' }),
    error: (title, description) => toast({ title, description, variant: 'error' }),
  }), [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[200] flex flex-col items-center gap-2 px-3 lg:left-auto lg:right-5 lg:items-end lg:px-0" aria-live="polite" aria-atomic="false">
          {toasts.map((item) => {
            const style = styles[item.variant]
            const Icon = style.icon
            return (
              <div key={item.id} role={item.variant === 'error' ? 'alert' : 'status'} className="pointer-events-auto relative w-full max-w-[400px] overflow-hidden rounded-lg border border-line bg-surface shadow-pop animate-slide-in">
                <div className="flex items-start gap-3 p-3.5 pr-11">
                  <span className={cn('mt-0.5 shrink-0', style.color)}><Icon size={20} /></span>
                  <div className="min-w-0">
                    <div className="text-ui font-semibold leading-snug text-ink">{item.title}</div>
                    {item.description && <div className="mt-0.5 text-label leading-relaxed text-ink-2">{item.description}</div>}
                  </div>
                </div>
                <button type="button" onClick={() => dismiss(item.id)} className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Dismiss"><X size={16} /></button>
                <span className="absolute bottom-0 left-0 h-[3px] w-full origin-left bg-current opacity-60" style={{ color: item.variant === 'success' ? 'var(--success)' : item.variant === 'error' ? 'var(--critical)' : item.variant === 'warning' ? 'var(--warning)' : 'var(--info)', animation: `toast-progress ${item.duration}ms linear forwards` }} />
              </div>
            )
          })}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used inside ToastProvider')
  return context
}
