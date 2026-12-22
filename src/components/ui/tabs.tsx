import type { ReactNode } from 'react'
import { cn, type Tone } from '../../lib/utils'
import { SignMark } from './primitives'

export interface TabItem {
  id: string
  label: string
  icon?: ReactNode
  count?: number
}

/** Page sections on one ruled line; the one you are on is underlined in ink. */
export function Tabs({ tabs, value, onValueChange, className, size = 'md' }: { tabs: TabItem[]; value: string; onValueChange: (id: string) => void; className?: string; size?: 'sm' | 'md' }) {
  return (
    <div role="tablist" className={cn('no-scrollbar flex items-end gap-1 overflow-x-auto border-b border-line', className)}>
      {tabs.map((tab) => {
        const active = tab.id === value
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onValueChange(tab.id)}
            className={cn(
              '-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-[3px] font-semibold transition-colors duration-150',
              size === 'sm' ? 'h-9 px-2.5 text-label' : 'h-11 px-3 text-ui',
              active ? 'border-ink text-ink' : 'border-transparent text-ink-2 hover:border-line-strong hover:text-ink',
            )}
          >
            {tab.icon}
            {tab.label}
            {typeof tab.count === 'number' && (
              <span className={cn('tabular rounded-sm px-1.5 py-0.5 text-micro font-semibold leading-none', active ? 'bg-ink text-surface' : 'bg-surface-3 text-ink-2')}>{tab.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/** A small either/or switch plate: the chosen option is filled with ink. */
export function SegmentedControl<T extends string>({ options, value, onChange, className, size = 'md' }: { options: Array<{ value: T; label: string; icon?: ReactNode }>; value: T; onChange: (value: T) => void; className?: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <div className={cn('inline-flex items-center rounded-lg border border-line-strong bg-surface p-0.5', className)} role="group">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md font-semibold transition-colors',
            size === 'sm' ? 'h-7 px-2.5 text-meta' : size === 'lg' ? 'h-[2.625rem] px-4 text-ui' : 'h-[2.125rem] px-3 text-label',
            option.value === value ? 'bg-ink text-surface' : 'text-ink-2 hover:bg-surface-3 hover:text-ink',
          )}
        >
          {option.icon}{option.label}
        </button>
      ))}
    </div>
  )
}

export function DetailGrid({ items, columns = 2, className }: { items: Array<{ label: string; value: ReactNode; wide?: boolean }>; columns?: 2 | 3 | 4; className?: string }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', columns === 2 ? 'sm:grid-cols-2' : columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4', className)}>
      {items.map((item) => (
        <div key={item.label} className={cn('min-w-0', item.wide && 'sm:col-span-2')}>
          <dt className="text-meta font-semibold text-ink-3">{item.label}</dt>
          <dd className="mt-0.5 break-words text-body leading-relaxed text-ink">{item.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

/** A small named figure. The tone shows as a sign shape beside the name, never as coloured text. */
export function StatPill({ label, value, tone = 'neutral' }: { label: string; value: ReactNode; tone?: 'neutral' | 'gold' | 'success' | 'warning' | 'critical' | 'info' }) {
  return (
    <div className="rounded-md border border-line bg-surface-2 px-3 py-2">
      <div className="flex items-center gap-1.5 text-meta font-semibold text-ink-2">
        {tone !== 'neutral' && <SignMark tone={tone as Tone} size={9} />}
        {label}
      </div>
      <div className="tabular mt-1 font-display text-title font-bold leading-none text-ink">{value}</div>
    </div>
  )
}
