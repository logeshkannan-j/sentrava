import { AlertCircle, Inbox, RefreshCw, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn, initials } from '../../lib/utils'
import { Button, SignMark } from './primitives'

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton h-4 w-full', className)} aria-hidden="true" />
}

export function KpiSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="flex flex-wrap gap-3" aria-busy="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="min-w-0 flex-1 basis-[10.5rem] space-y-3 rounded-3xl bg-tile-neutral p-4 sm:p-[1.125rem]">
          <div className="flex items-center justify-between gap-2"><Skeleton className="h-3.5 w-20" /><Skeleton className="size-7 rounded-full" /></div>
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3 w-28" />
        </div>
      ))}
    </div>
  )
}

export function ChartSkeleton({ className = 'h-[280px]' }: { className?: string }) {
  return (
    <div className={cn('surface flex flex-col justify-end gap-2 p-5', className)}>
      <div className="mb-auto flex items-center justify-between"><div className="space-y-2"><Skeleton className="h-4 w-36" /><Skeleton className="h-3 w-24" /></div><Skeleton className="h-8 w-20" /></div>
      <div className="flex h-[65%] items-end gap-2.5">
        {[38, 55, 44, 68, 58, 79, 66, 84, 72, 92].map((height, index) => <div key={index} className="skeleton flex-1 rounded-b-none" style={{ height: `${height}%` }} />)}
      </div>
    </div>
  )
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="surface overflow-hidden">
      <div className="border-b border-line-soft p-4"><Skeleton className="h-10 w-full max-w-sm" /></div>
      <div className="divide-y divide-line-soft">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-4">
            <Skeleton className="size-5" /><Skeleton className="h-3.5 w-20" /><Skeleton className="h-3.5 max-w-[220px] flex-1" /><Skeleton className="h-3.5 w-24" /><Skeleton className="ml-auto h-6 w-20" />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Nothing here yet: say what belongs here and offer the way to add it. */
export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-surface-2 text-ink-3" aria-hidden="true">{icon ?? <Inbox size={22} strokeWidth={1.7} />}</div>
      <h3 className="text-lead font-semibold leading-tight text-ink">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-ui leading-relaxed text-ink-2">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry, compact = false }: { message: string; onRetry?: () => void; compact?: boolean }) {
  const offline = /unavailable|fetch|network|ECONN|running/i.test(message)
  // The API's own "server is down" messages name developer commands; staff get a plain sentence instead.
  const serverDown = /npm run|dev:full|did not respond|failed to fetch|networkerror|ECONN/i.test(message)
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl bg-tile-critical px-6 text-center', compact ? 'py-6' : 'py-12')} role="alert">
      <div className="mb-3 text-critical" aria-hidden="true">{offline ? <WifiOff size={28} strokeWidth={1.6} /> : <AlertCircle size={28} strokeWidth={1.6} />}</div>
      <h3 className="text-lead font-semibold leading-tight text-ink">{offline ? 'Can’t reach SANTRA' : 'This didn’t load'}</h3>
      <p className="mt-1.5 max-w-md text-ui leading-relaxed text-ink-2">{serverDown ? 'SANTRA’s server isn’t running. Ask your administrator to start it, then try again.' : message}</p>
      {onRetry && <Button size="sm" variant="secondary" className="mt-4" icon={<RefreshCw size={15} />} onClick={onRetry}>Try again</Button>}
    </div>
  )
}

/** A person's initials on a name-tag square. Circles and other sign shapes are kept for status. */
export function Avatar({ name, size = 'md', className }: { name: string; size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string }) {
  const sizes = { xs: 'size-6 text-micro', sm: 'size-8 text-meta', md: 'size-10 text-label', lg: 'size-12 text-body' }
  return (
    <span className={cn('inline-grid shrink-0 place-items-center rounded-lg bg-surface-3 font-display font-bold text-ink', sizes[size], className)} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

export function InlineAlert({ tone = 'critical', title, children }: { tone?: 'critical' | 'warning' | 'info' | 'success'; title?: string; children: ReactNode }) {
  const tint = { critical: 'bg-tile-critical', warning: 'bg-tile-warning', info: 'bg-tile-info', success: 'bg-tile-success' }
  return (
    <div className={cn('flex gap-2.5 rounded-xl px-3.5 py-3 text-ui leading-relaxed', tint[tone])} role={tone === 'critical' ? 'alert' : 'status'}>
      <SignMark tone={tone} size={12} className="mt-[0.35rem]" />
      <div className="min-w-0">
        {title && <div className="font-semibold text-ink">{title}</div>}
        <div className="text-ink-2">{children}</div>
      </div>
    </div>
  )
}
