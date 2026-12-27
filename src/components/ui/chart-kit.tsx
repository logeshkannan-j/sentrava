import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { EmptyState } from './states'

/**
 * A chart, list or table in a panel: a title, an action on the right, an optional footer. `subtitle` is for what the
 * title cannot say (the period, the unit); leave it out when the title is enough.
 */
export function ChartCard({ title, subtitle, action, children, footer, className, bodyClassName }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn('surface flex min-w-0 flex-col overflow-hidden', className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pb-1 pt-4 sm:px-5">
        {/* The title takes the room that is left, so a small action keeps its place at the top right. */}
        <div className="min-w-0 flex-1 basis-40">
          <h3 className="text-lead font-semibold leading-snug text-ink">{title}</h3>
          {subtitle && <p className="mt-0.5 text-label leading-snug text-ink-3">{subtitle}</p>}
        </div>
        {action && <div className="-my-1 flex shrink-0 items-center gap-1.5">{action}</div>}
      </header>
      <div className={cn('min-h-0 flex-1 px-2 pb-3 pt-2 sm:px-3', bodyClassName)}>{children}</div>
      {footer && <footer className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line-soft px-4 py-2 text-label sm:px-5">{footer}</footer>}
    </section>
  )
}

/** What a chart shows when it has nothing to draw. Pass `description` only when there is something to do about it. */
export function ChartEmpty({ message = 'No data yet', description, height = 240 }: { message?: string; description?: string; height?: number }) {
  return <div style={{ height }} className="grid place-items-center"><EmptyState title={message} description={description} className="py-4" /></div>
}

export const chartTooltipStyle: React.CSSProperties = {
  background: 'var(--chart-tooltip)', border: '1px solid var(--chart-tooltip-border)', borderRadius: 10,
  boxShadow: 'var(--shadow-pop)', fontSize: 14, color: 'var(--text)', padding: '9px 12px',
}
export const chartTooltipLabelStyle: React.CSSProperties = { color: 'var(--text)', fontWeight: 700, marginBottom: 4, fontSize: 13 }
export const chartTooltipItemStyle: React.CSSProperties = { color: 'var(--text-2)', fontSize: 13, padding: '1px 0' }
export const chartAxisTick = { fill: 'var(--chart-axis)', fontSize: 12, fontWeight: 500 }
export const chartLegendStyle: React.CSSProperties = { fontSize: 13, color: 'var(--text-2)', paddingTop: 8 }
export const chartGridStroke = 'var(--chart-grid)'
export const chartAxisStroke = 'var(--border)'

/**
 * Chart series colours in their checked order. Use slot 1 for a single measure; slots 1 and 2 for a closed / open
 * (done / still to do) pair; more series take the next slots in order, never skipping or cycling. Past four series,
 * fold the rest into "Other" or split the chart.
 */
export const chartSeries = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)', 'var(--chart-8)'] as const

/** Earlier periods beside the current one (the current period uses slot 1). */
export const chartMuted = 'var(--chart-muted)'

/** Status marks in charts: gauge bands and threshold fills. Always pair them with a label or icon. */
export const chartStatus = { good: 'var(--chart-good)', warning: 'var(--chart-warning)', serious: 'var(--chart-serious)', critical: 'var(--chart-critical)', neutral: 'var(--chart-neutral)' } as const

export function ChartLegend({ items }: { items: Array<{ label: string; color: string; shape?: 'dot' | 'bar' | 'line' }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 px-2 pb-1 pt-1">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5 text-label font-medium text-ink-2">
          {item.shape === 'bar' ? <span className="size-2.5 rounded-xs" style={{ background: item.color }} /> : item.shape === 'line' ? <span className="h-[3px] w-4" style={{ background: item.color }} /> : <span className="size-2.5 rounded-full" style={{ background: item.color }} />}
          {item.label}
        </span>
      ))}
    </div>
  )
}
