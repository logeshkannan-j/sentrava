import type { ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { cn, type Tone } from '../../lib/utils'
import { Skeleton } from './states'

/* The default tone ("gold") is plain: colour appears on a figure only when it says something (safe, caution, stop). */
const iconTones: Record<Tone, string> = {
  neutral: 'text-ink-3',
  gold: 'text-ink-3',
  success: 'text-success',
  warning: 'text-warning',
  critical: 'text-critical',
  info: 'text-action',
  violet: 'text-violet',
}

const sparkTones: Record<Tone, string> = {
  neutral: 'var(--chart-slate)', gold: 'var(--chart-gold)', success: 'var(--chart-green)', warning: 'var(--chart-orange)',
  critical: 'var(--chart-red)', info: 'var(--chart-blue)', violet: 'var(--chart-violet)',
}

const progressColors: Record<Tone, string> = { neutral: 'bg-ink-3', gold: 'bg-action', success: 'bg-success', warning: 'bg-warning', critical: 'bg-critical', info: 'bg-action', violet: 'bg-violet' }

export interface KpiCardProps {
  label: string
  value: number | string
  suffix?: string
  prefix?: string
  decimals?: number
  icon: ReactNode
  tone?: Tone
  hint?: ReactNode
  trend?: { value: number; label?: string; goodWhenDown?: boolean }
  sparkline?: number[]
  progress?: number
  progressTone?: Tone
  loading?: boolean
  className?: string
}

/** One figure with its name: the label on top, the number large in the condensed face, anything else small below. */
export function KpiCard({ label, value, suffix, prefix, decimals = 0, icon, tone = 'gold', hint, trend, sparkline, progress, progressTone, loading, className }: KpiCardProps) {
  const shown = typeof value === 'number' ? value.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : value
  const trendDirection = trend ? (trend.value > 0 ? 'up' : trend.value < 0 ? 'down' : 'flat') : null
  const good = trend ? (trend.goodWhenDown ? trend.value <= 0 : trend.value >= 0) : true
  const TrendIcon = trendDirection === 'up' ? ArrowUpRight : trendDirection === 'down' ? ArrowDownRight : Minus

  if (loading) {
    return (
      <div className={cn('surface p-4', className)}>
        <div className="flex items-start justify-between gap-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="size-5" /></div>
        <Skeleton className="mt-4 h-9 w-20" />
        <Skeleton className="mt-3 h-3 w-32" />
      </div>
    )
  }

  const sparkPath = (() => {
    if (!sparkline?.length) return ''
    const min = Math.min(...sparkline)
    const max = Math.max(...sparkline)
    const range = max - min || 1
    return sparkline.map((point, index) => `${index === 0 ? 'M' : 'L'}${(index / Math.max(1, sparkline.length - 1)) * 76 + 2},${24 - ((point - min) / range) * 20}`).join(' ')
  })()

  return (
    <div className={cn('surface relative p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-label font-semibold leading-snug text-ink-2">{label}</div>
        <span className={cn('shrink-0', iconTones[tone])} aria-hidden="true">{icon}</span>
      </div>
      <div className="tabular mt-2 flex items-baseline gap-1 font-display text-d3 font-bold leading-none text-ink">
        {prefix && <span className="text-sub font-semibold text-ink-2">{prefix}</span>}
        <span>{shown}</span>
        {suffix && <span className="text-sub font-semibold text-ink-2">{suffix}</span>}
      </div>
      {(hint || trend) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label">
          {trend && (
            <span className={cn('inline-flex items-center gap-0.5 font-semibold', good ? 'text-success' : 'text-critical')}>
              <TrendIcon size={14} />{trend.value > 0 ? '+' : ''}{trend.value}{trend.label ? ` ${trend.label}` : ''}
            </span>
          )}
          {hint && <span className="min-w-0 text-ink-3">{hint}</span>}
        </div>
      )}
      {sparkPath && (
        <svg viewBox="0 0 80 28" className="mt-3 h-6 w-full overflow-visible" preserveAspectRatio="none" aria-hidden="true">
          <path d={sparkPath} fill="none" stroke={sparkTones[tone]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {typeof progress === 'number' && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-xs bg-surface-3">
          <div className={cn('h-full transition-[width] duration-500', progressColors[progressTone ?? tone])} style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </div>
      )}
    </div>
  )
}
