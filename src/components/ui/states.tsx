import { AlertCircle, Inbox, RefreshCw, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn, initials } from '../../lib/utils'
import { Button } from './primitives'

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton h-4 w-full', className)} aria-hidden="true" />
}

export function KpiSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="surface p-4">
          <div className="flex items-center justify-between"><Skeleton className="h-3 w-20" /><Skeleton className="size-8 rounded-lg" /></div>
          <Skeleton className="mt-4 h-7 w-16" />
          <Skeleton className="mt-2 h-2.5 w-28" />
        </div>
      ))}
    </div>
  )
}

export function ChartSkeleton({ className = 'h-[280px]' }: { className?: string }) {
  return (
    <div className={cn('surface flex flex-col justify-end gap-2 p-5', className)}>
      <div className="mb-auto flex items-center justify-between"><div className="space-y-2"><Skeleton className="h-4 w-36" /><Skeleton className="h-2.5 w-24" /></div><Skeleton className="h-7 w-20 rounded-lg" /></div>
      <div className="flex h-[65%] items-end gap-2.5">
        {[38, 55, 44, 68, 58, 79, 66, 84, 72, 92].map((height, index) => <div key={index} className="skeleton flex-1 rounded-t-md" style={{ height: `${height}%` }} />)}
      </div>
    </div>
  )
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="surface overflow-hidden">
      <div className="border-b border-line-soft p-4"><Skeleton className="h-9 w-full max-w-sm" /></div>
      <div className="divide-y divide-line-soft">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-3.5">
            <Skeleton className="size-4 rounded" /><Skeleton className="h-3 w-20" /><Skeleton className="h-3 flex-1 max-w-[220px]" /><Skeleton className="h-3 w-24" /><Skeleton className="ml-auto h-6 w-20 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="mb-3 grid size-12 place-items-center rounded-2xl border border-line bg-surface-2 text-ink-3">
        {icon ?? <Inbox size={21} />}
      </div>
      <h3 className="font-display text-sm font-semibold text-ink">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-2">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry, compact = false }: { message: string; onRetry?: () => void; compact?: boolean }) {
  const offline = /unavailable|fetch|network|ECONN|running/i.test(message)
  // The API's own "server is down" messages name developer commands; staff get a plain sentence instead.
  const serverDown = /npm run|dev:full|did not respond|failed to fetch|networkerror|ECONN/i.test(message)
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl border border-critical/25 bg-critical-soft/50 px-6 text-center', compact ? 'py-6' : 'py-12')} role="alert">
      <div className="mb-3 grid size-11 place-items-center rounded-2xl border border-critical/25 bg-surface text-critical">
        {offline ? <WifiOff size={20} /> : <AlertCircle size={20} />}
      </div>
      <h3 className="font-display text-sm font-semibold text-ink">{offline ? 'Can’t reach SENTRAVA' : 'Something went wrong'}</h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-2">{serverDown ? 'SENTRAVA’s server isn’t running. Ask your administrator to start it, then try again.' : message}</p>
      {onRetry && <Button size="sm" variant="secondary" className="mt-4" icon={<RefreshCw size={13} />} onClick={onRetry}>Try again</Button>}
    </div>
  )
}

export function Avatar({ name, size = 'md', className }: { name: string; size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string }) {
  const sizes = { xs: 'size-6 text-[9px]', sm: 'size-8 text-[10px]', md: 'size-9 text-[11px]', lg: 'size-12 text-sm' }
  return (
    <span className={cn('inline-grid shrink-0 place-items-center rounded-full border border-gold-bright/30 bg-gradient-to-br from-[#25344b] to-[#111a28] font-display font-semibold uppercase tracking-wide text-[#F3D27E]', sizes[size], className)} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

export function InlineAlert({ tone = 'critical', title, children }: { tone?: 'critical' | 'warning' | 'info' | 'success'; title?: string; children: ReactNode }) {
  const styles = {
    critical: 'border-critical/30 bg-critical-soft text-critical',
    warning: 'border-warning/30 bg-warning-soft text-warning',
    info: 'border-info/30 bg-info-soft text-info',
    success: 'border-success/30 bg-success-soft text-success',
  }
  return (
    <div className={cn('rounded-xl border px-3.5 py-3 text-xs leading-relaxed', styles[tone])} role={tone === 'critical' ? 'alert' : 'status'}>
      {title && <div className="mb-0.5 font-bold">{title}</div>}
      <div className="text-ink-2">{children}</div>
    </div>
  )
}
