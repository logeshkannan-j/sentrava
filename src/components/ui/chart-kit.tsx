import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { EmptyState } from './states'

export function ChartCard({ title, subtitle, action, children, className, bodyClassName }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn('surface flex min-w-0 flex-col overflow-hidden', className)}>
      <header className="flex flex-wrap items-start justify-between gap-2 px-4 pb-1 pt-4 sm:px-5">
        <div className="min-w-0">
          <h3 className="font-display text-[14px] font-semibold tracking-[-0.015em] text-ink">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{subtitle}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      <div className={cn('min-h-0 flex-1 px-2 pb-3 pt-2 sm:px-3', bodyClassName)}>{children}</div>
    </section>
  )
}

export function ChartEmpty({ message = 'No data in this scope yet', height = 240 }: { message?: string; height?: number }) {
  return <div style={{ height }} className="grid place-items-center"><EmptyState title={message} description="It will show here once records are added." className="py-4" /></div>
}

export const chartTooltipStyle: React.CSSProperties = {
  background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12,
  boxShadow: 'var(--shadow-pop)', fontSize: 12, color: 'var(--text)', padding: '9px 11px',
}
export const chartTooltipLabelStyle: React.CSSProperties = { color: 'var(--text)', fontWeight: 700, marginBottom: 4, fontSize: 11.5 }
export const chartTooltipItemStyle: React.CSSProperties = { color: 'var(--text-2)', fontSize: 11.5, padding: '1px 0' }
export const chartAxisTick = { fill: 'var(--chart-axis)', fontSize: 10.5, fontWeight: 500 }
export const chartLegendStyle: React.CSSProperties = { fontSize: 11, color: 'var(--text-2)', paddingTop: 8 }
export const chartGridStroke = 'var(--chart-grid)'
export const chartAxisStroke = 'var(--border)'

export function ChartLegend({ items }: { items: Array<{ label: string; color: string; shape?: 'dot' | 'bar' | 'line' }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 px-2 pb-1 pt-1">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-ink-2">
          {item.shape === 'bar' ? <span className="h-2 w-2 rounded-[2px]" style={{ background: item.color }} /> : item.shape === 'line' ? <span className="h-[2px] w-3.5 rounded-full" style={{ background: item.color }} /> : <span className="size-2 rounded-full" style={{ background: item.color }} />}
          {item.label}
        </span>
      ))}
    </div>
  )
}
