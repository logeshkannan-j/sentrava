import { cloneElement, isValidElement, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { cn, type Tone } from '../../lib/utils'
import { Skeleton } from './states'

/*
 * Figures ("KPIs") for SANTRA.
 *
 * A figure is a label, a number and, when it helps, one more thing: a change since last time, a small trend line or
 * a progress bar. Its icon is drawn as a small safety sign, so the colour and shape say what kind of figure it is,
 * the way signs do on site:
 *
 *   blue disc      information, something to act on     (tone "info" or "gold")
 *   amber triangle caution, due soon, building up        (tone "warning")
 *   green square   safe, done, within limits             (tone "success")
 *   red octagon    stop, overdue, an incident            (tone "critical")
 *   violet diamond for information only                  (tone "violet")
 *   grey ring      nothing yet, not started              (tone "neutral")
 *
 * Each figure sits on a pale tile in its sign colour (--tile-* in index.css), so a row of figures reads by colour
 * first: blue to act on, amber to watch, red for trouble, green for fine. A figure that counts trouble and stands at
 * zero is drawn on a plain grey tile: colour is kept for what needs a look.
 *
 * Put related figures in one KpiStrip: a row of tiles that wraps on smaller screens. Three to five figures is
 * right for most pages. Use KpiTile only for a figure that stands alone.
 */

const signFill: Record<Tone, string> = {
  info: 'var(--sign-blue)', gold: 'var(--sign-blue)', success: 'var(--sign-green)', warning: 'var(--sign-yellow)',
  critical: 'var(--sign-red)', violet: 'var(--sign-violet)', neutral: 'var(--sign-grey)',
}

const tileFill: Record<Tone, string> = {
  info: 'var(--tile-info)', gold: 'var(--tile-info)', success: 'var(--tile-success)', warning: 'var(--tile-warning)',
  critical: 'var(--tile-critical)', violet: 'var(--tile-violet)', neutral: 'var(--tile-neutral)',
}

/** The pale tile colour of a tone: for a block that belongs with the figure tiles. */
export function tileColor(tone: Tone = 'neutral'): string {
  return tileFill[tone]
}

/** The colour of a mark that stands for a tone in charts and rings (the sign colours, readable on both themes). */
export function toneColor(tone: Tone = 'info'): string {
  return signFill[tone]
}

type IconLike = ReactNode | ComponentType<{ size?: number; strokeWidth?: number; className?: string }>

function renderIcon(icon: IconLike, size: number, className?: string): ReactNode {
  if (!icon) return null
  if (isValidElement(icon)) {
    return cloneElement(icon as ReactElement<{ size?: number; strokeWidth?: number; className?: string }>, { size, strokeWidth: 2.3, className: cn((icon.props as { className?: string }).className, className) })
  }
  // A component (lucide icons are forwardRef objects with a render function), not an element.
  if (typeof icon === 'function' || (typeof icon === 'object' && icon !== null && 'render' in icon)) {
    const Icon = icon as ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
    return <Icon size={size} strokeWidth={2.3} className={className} />
  }
  return icon as ReactNode
}

/**
 * A small safety sign with a pictogram: the icon of a figure. Decorative (the label next to it carries the meaning),
 * so it is hidden from screen readers.
 */
export function SafetySign({ tone = 'info', icon, size = 36, className }: { tone?: Tone; icon?: IconLike; size?: number; className?: string }) {
  const triangle = tone === 'warning'
  const neutral = tone === 'neutral'
  const iconSize = Math.round(size * (triangle ? 0.38 : tone === 'violet' ? 0.42 : 0.5))
  const ink = triangle ? 'var(--on-sign-yellow)' : neutral ? 'var(--sign-grey)' : 'var(--on-sign)'
  const shape =
    tone === 'success' ? <rect x="2" y="2" width="36" height="36" rx="5" fill={signFill.success} />
    : triangle ? <path d="M20 2.6c.9 0 1.7.5 2.2 1.3l16.4 28.6c1 1.7-.3 3.9-2.2 3.9H3.6c-2 0-3.2-2.2-2.2-3.9L17.8 3.9c.5-.8 1.3-1.3 2.2-1.3Z" fill={signFill.warning} stroke="var(--on-sign-yellow)" strokeWidth="2.2" strokeLinejoin="round" />
    : tone === 'critical' ? <path d="M13.2 2h13.6L38 13.2v13.6L26.8 38H13.2L2 26.8V13.2Z" fill={signFill.critical} />
    : tone === 'violet' ? <path d="M20 1.5 38.5 20 20 38.5 1.5 20Z" fill={signFill.violet} />
    : neutral ? <circle cx="20" cy="20" r="17" fill="none" stroke={signFill.neutral} strokeWidth="3" />
    : <circle cx="20" cy="20" r="18.5" fill={signFill.info} />
  return (
    <span className={cn('relative inline-grid shrink-0 place-items-center', className)} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size} height={size} className="absolute inset-0">{shape}</svg>
      <span className="relative inline-flex" style={{ color: ink, marginTop: triangle ? Math.round(size * 0.16) : 0 }}>{renderIcon(icon, iconSize)}</span>
    </span>
  )
}

export interface KpiTrend {
  /** The change, as a number (positive is up). */
  value: number
  /** What it is compared with: "vs Oct", "this week". */
  label?: string
  /** For counts where fewer is better (incidents, overdue items). */
  goodWhenDown?: boolean
  /** Show the change as a percentage. */
  percent?: boolean
}

/** A small chip with the change since last time: green when it is good news, red when it is not. */
export function Delta({ trend, className, onTile = false }: { trend: KpiTrend; className?: string; onTile?: boolean }) {
  const direction = trend.value > 0 ? 'up' : trend.value < 0 ? 'down' : 'flat'
  const good = direction === 'flat' ? null : trend.goodWhenDown ? direction === 'down' : direction === 'up'
  const Icon = direction === 'up' ? ArrowUpRight : direction === 'down' ? ArrowDownRight : Minus
  const amount = `${trend.value > 0 ? '+' : trend.value < 0 ? '−' : ''}${Math.abs(trend.value).toLocaleString('en-IN')}${trend.percent ? '%' : ''}`
  return (
    <span className={cn(
      'inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-meta font-semibold leading-5',
      onTile ? 'bg-[color-mix(in_srgb,var(--surface)_82%,transparent)]' : good === null ? 'bg-surface-3' : good ? 'bg-success-soft' : 'bg-critical-soft',
      good === null ? 'text-ink-2' : good ? 'text-success' : 'text-critical',
      className,
    )}>
      <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
      <span className="tabular">{amount}</span>
      {trend.label && <span className="font-medium text-ink-2">{trend.label}</span>}
    </span>
  )
}

/** A trend line with a light fill under it, for the foot of a figure. The last point is marked. */
export function Sparkline({ data, tone = 'info', height = 36, className, label }: { data: number[]; tone?: Tone; height?: number; className?: string; label?: string }) {
  const points = data.filter((value) => Number.isFinite(value))
  if (points.length < 2) return null
  const min = Math.min(...points)
  const max = Math.max(...points)
  const range = max - min || 1
  const top = 4
  const usable = height - top - 3
  const coords = points.map((value, index) => [(index / (points.length - 1)) * 100, top + usable - ((value - min) / range) * usable] as const)
  const line = coords.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
  const area = `${line} L100,${height} L0,${height} Z`
  const color = toneColor(tone)
  const [lastX, lastY] = coords[coords.length - 1]
  // The line stretches to any width, so the end dot is drawn in HTML on top (an SVG circle would stretch into an oval).
  return (
    <div className={cn('relative w-full', className)} style={{ height }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="absolute inset-0 block size-full overflow-visible">
        <path d={area} fill={color} opacity={0.12} />
        <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${lastX}%`, top: lastY, background: color, boxShadow: '0 0 0 2px var(--kpi-bg, var(--surface))' }} />
    </div>
  )
}

/** Small columns (a count per day or week). The last column, the current period, is drawn solid. */
export function MiniBars({ data, tone = 'info', height = 32, className, label }: { data: number[]; tone?: Tone; height?: number; className?: string; label?: string }) {
  if (!data.length) return null
  const max = Math.max(...data, 1)
  const color = toneColor(tone)
  return (
    <div className={cn('flex items-end gap-[3px]', className)} style={{ height }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {data.map((value, index) => (
        <span key={index} className="min-w-[3px] flex-1 rounded-t-[3px]" style={{ height: `${Math.max(value > 0 ? 8 : 4, (value / max) * 100)}%`, background: color, opacity: index === data.length - 1 ? 1 : value > 0 ? 0.42 : 0.18 }} />
      ))}
    </div>
  )
}

/** A ring that fills to a share (a score out of 100, a closure rate). Put the number in the middle with children. */
export function StatRing({ value, max = 100, size = 76, thickness = 8, tone = 'info', label, children, className }: {
  value: number; max?: number; size?: number; thickness?: number; tone?: Tone; label?: string; children?: ReactNode; className?: string
}) {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  const radius = (size - thickness) / 2
  const circumference = 2 * Math.PI * radius
  return (
    <div className={cn('relative inline-grid shrink-0 place-items-center', className)} style={{ width: size, height: size }} role="img" aria-label={label ?? `${Math.round(share * 100)}%`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--chart-track)" strokeWidth={thickness} />
        {share > 0 && (
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={toneColor(tone)} strokeWidth={thickness} strokeLinecap="round"
            strokeDasharray={`${circumference * share} ${circumference}`} className="transition-[stroke-dasharray] duration-700 ease-out motion-reduce:transition-none" />
        )}
      </svg>
      <div className="relative text-center leading-none">{children}</div>
    </div>
  )
}

export interface StatusSegment {
  label: string
  value: number
  tone?: Tone
}

/**
 * How a set of records splits by status, as one bar with a key under it. Each part of the key can be pressed to
 * filter (pass onSelect); the selected one is outlined.
 */
export function StatusBar({ segments, onSelect, selected, className, label = 'Records by status' }: {
  segments: StatusSegment[]; onSelect?: (label: string) => void; selected?: string | null; className?: string; label?: string
}) {
  const shown = segments.filter((segment) => segment.value > 0)
  const total = shown.reduce((sum, segment) => sum + segment.value, 0)
  if (!total) return null
  return (
    <div className={cn('min-w-0', className)}>
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-[4px]" role="img" aria-label={`${label}: ${shown.map((segment) => `${segment.label} ${segment.value}`).join(', ')}`}>
        {shown.map((segment) => (
          <span key={segment.label} className="h-full first:rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(segment.value / total) * 100}%`, minWidth: 4, background: toneColor(segment.tone ?? 'neutral'), opacity: selected && selected !== segment.label ? 0.35 : 1 }} />
        ))}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-1 gap-y-1">
        {shown.map((segment) => {
          const content = (
            <>
              <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: toneColor(segment.tone ?? 'neutral') }} aria-hidden="true" />
              <span className="text-ink-2">{segment.label}</span>
              <span className="tabular font-semibold text-ink">{segment.value.toLocaleString('en-IN')}</span>
            </>
          )
          return (
            <li key={segment.label}>
              {onSelect ? (
                <button type="button" onClick={() => onSelect(segment.label)} aria-pressed={selected === segment.label}
                  className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label transition-colors hover:bg-surface-2', selected === segment.label && 'bg-surface-2 ring-1 ring-line-strong')}>
                  {content}
                </button>
              ) : <span className="inline-flex min-h-8 items-center gap-1.5 px-2 text-label">{content}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export interface KpiItem {
  /** A stable key when two figures share a label. */
  id?: string
  label: string
  value: number | string
  unit?: string
  prefix?: string
  decimals?: number
  /** A lucide icon (component or element). Drawn as a safety sign in the figure's tone. */
  icon?: IconLike
  tone?: Tone
  /** One short line under the number, only when it adds something the label and number do not say. */
  hint?: ReactNode
  trend?: KpiTrend
  /** Values over time for a small trend line at the foot of the figure. */
  spark?: number[]
  sparkKind?: 'line' | 'bars'
  /** 0 to 100: a bar at the foot of the figure (a closure rate, a share done). */
  progress?: number
  progressTone?: Tone
  /** Makes the figure a button (for example, to filter the list below by it). */
  onClick?: () => void
  /** Outlines the figure as the one currently applied (with onClick). */
  active?: boolean
  /** Spoken name for a pressable figure, when the label alone is not enough. */
  actionLabel?: string
  /** Keep the tile's colour even when the figure stands at zero. */
  keepTone?: boolean
}

function formatValue(value: number | string, decimals = 0): string {
  return typeof value === 'number' ? value.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : value
}

function isZero(value: number | string): boolean {
  return value === 0 || (typeof value === 'string' && /^\s*(0|—|-|)\s*$/.test(value))
}

/**
 * The tone a figure is drawn in. A count that stands at zero goes quiet (grey), except a green one: a page
 * that marks a zero green is saying that zero is the good news.
 */
function shownTone(item: KpiItem): Tone {
  const tone = item.tone ?? 'info'
  if (item.keepTone || tone === 'success' || tone === 'neutral') return tone
  return isZero(item.value) ? 'neutral' : tone
}

const barFill: Record<Tone, string> = { neutral: 'bg-ink-3', gold: 'bg-action', info: 'bg-action', success: 'bg-success', warning: 'bg-warning', critical: 'bg-critical', violet: 'bg-violet' }

/** The inside of one figure: label and sign, the number, the change, a hint, and a trend or progress bar at the foot. */
function KpiBody({ item, size, tone }: { item: KpiItem; size: 'md' | 'lg'; tone: Tone }) {
  const hasFoot = (item.spark && item.spark.length > 1) || typeof item.progress === 'number'
  const shown = formatValue(item.value, item.decimals)
  // A long number (lakhs and above, or a phrase such as "12 of 40") steps down a size so it stays inside its tile.
  const long = shown.length + (item.unit ? item.unit.length + 1 : 0) + (item.prefix ? item.prefix.length : 0) > 7
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 pt-0.5 text-label font-semibold leading-snug text-ink-2">{item.label}</div>
        {item.icon ? <SafetySign tone={tone} icon={item.icon} size={size === 'lg' ? 32 : 28} className="-mr-0.5 -mt-0.5" /> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={cn('tabular flex min-w-0 flex-wrap items-baseline gap-x-1 font-display font-bold leading-none text-ink', long ? (size === 'lg' ? 'text-h2 sm:text-h1' : 'text-h3 sm:text-h2') : (size === 'lg' ? 'text-h1 sm:text-d3' : 'text-h2 sm:text-h1'))}>
          {item.prefix && <span className="text-sub font-semibold text-ink-2">{item.prefix}</span>}
          <span>{shown}</span>
          {item.unit && <span className="text-sub font-semibold text-ink-2">{item.unit}</span>}
        </span>
        {item.trend && <Delta trend={item.trend} onTile />}
      </div>
      {item.hint && <div className="mt-1.5 text-label leading-snug text-ink-2">{item.hint}</div>}
      {hasFoot && (
        <div className="mt-auto pt-3">
          {item.spark && item.spark.length > 1 && (item.sparkKind === 'bars' ? <MiniBars data={item.spark} tone={tone === 'neutral' ? 'info' : tone} height={30} /> : <Sparkline data={item.spark} tone={tone === 'neutral' ? 'info' : tone} height={34} />)}
          {typeof item.progress === 'number' && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_11%,transparent)]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress)} aria-label={`${item.label}: ${Math.round(item.progress)}%`}>
              <div className={cn('h-full rounded-full transition-[width] duration-500', barFill[item.progressTone ?? tone])} style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} />
            </div>
          )}
        </div>
      )}
    </>
  )
}

/** One figure tile. A pressable one darkens a touch under the pointer and wears a ring in its sign colour when applied. */
function KpiCell({ item, size, className }: { item: KpiItem; size: 'md' | 'lg'; className?: string }) {
  const tone = shownTone(item)
  const style = { background: tileFill[tone], ['--kpi-bg' as string]: tileFill[tone], ['--kpi-ink' as string]: tone === 'neutral' ? 'var(--text)' : signFill[tone] }
  const base = 'relative flex h-full min-w-0 flex-col rounded-3xl p-4 text-left sm:p-[1.125rem]'
  if (item.onClick) {
    return (
      <button type="button" onClick={item.onClick} aria-pressed={item.active ?? undefined} aria-label={item.actionLabel} style={style}
        className={cn(base, 'w-full transition-[box-shadow,filter] hover:brightness-[0.97] focus-visible:z-10 dark:hover:brightness-125', item.active && 'shadow-[inset_0_0_0_2px_var(--kpi-ink)]', className)}>
        <KpiBody item={item} size={size} tone={tone} />
      </button>
    )
  }
  return <div className={cn(base, className)} style={style}><KpiBody item={item} size={size} tone={tone} /></div>
}

function KpiPlaceholder({ className }: { className?: string }) {
  return (
    <div className={cn('space-y-3 rounded-3xl bg-tile-neutral p-4 sm:p-[1.125rem]', className)}>
      <div className="flex items-center justify-between gap-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="size-7 rounded-full" /></div>
      <Skeleton className="h-8 w-20" />
      <Skeleton className="h-3 w-28" />
    </div>
  )
}

export interface KpiStripProps {
  items: KpiItem[]
  loading?: boolean
  className?: string
  size?: 'md' | 'lg'
  /** Spoken name of the group of figures. */
  label?: string
  /** How many tiles share a row when there is room (2 to 6). Left out, all of them (up to 6). */
  columns?: 2 | 3 | 4 | 5 | 6
  /** Draw nothing when every figure stands at zero: for a register that has no records yet. */
  hideWhenEmpty?: boolean
}

/*
 * How a strip breaks into rows as it gets narrower. Tiles always fill their row, and a row never ends with one
 * small tile beside a gap: five tiles go 5, then 3 + 2, then 1 + 2 + 2 (the first tile leads); four go 4, then
 * 2 + 2; three go 3, then 1 + 2. The widths are of the strip itself (container queries), so a strip in a narrow
 * column breaks sooner. A tile is never narrower than about 10rem: two to a row on a phone.
 */
const half = 'basis-[calc(50%_-_0.4rem)]'
const third = '@[32rem]:basis-[calc((100%_-_1.5rem)/3_-_1px)]'
const quarter = '@[44rem]:basis-[calc((100%_-_2.25rem)/4_-_1px)]'
const fifth = '@[56rem]:basis-[calc((100%_-_3rem)/5_-_1px)]'
const sixth = '@[66rem]:basis-[calc((100%_-_3.75rem)/6_-_1px)]'
const rowPlan: Record<number, string> = {
  1: 'basis-full',
  2: half,
  3: `${half} ${third}`,
  4: `${half} ${quarter}`,
  5: `${half} ${third} ${fifth}`,
  6: `${half} ${third} ${sixth}`,
}

/** The basis classes for each tile of a strip of `count` tiles, `perRow` to a row when there is room. */
function tileBasis(count: number, perRow: number) {
  const plan = rowPlan[Math.max(1, Math.min(6, perRow))]
  // An odd number of tiles: on a narrow strip the first one takes a row to itself, so the rest pair up.
  const lead = count > 1 && count % 2 === 1 ? plan.replace(half, 'basis-full') : plan
  return (index: number) => (index === 0 ? lead : plan)
}

/**
 * A row of figure tiles: the standard way to show figures on a page. Tiles share the row equally and wrap in
 * balanced rows on smaller screens.
 */
export function KpiStrip({ items, loading, className, size = 'md', label, columns, hideWhenEmpty }: KpiStripProps) {
  const count = loading ? Math.max(2, Math.min(6, items.length || 4)) : items.length
  // More than six without a stated number of columns: two even rows.
  const basis = tileBasis(count, columns ?? (count > 6 ? Math.ceil(count / 2) : count))
  if (loading) {
    return (
      <div className={cn('@container flex flex-wrap gap-3', className)} aria-busy="true">
        {Array.from({ length: count }).map((_, index) => (
          <div key={index} className={cn('min-w-0 grow', basis(index))}><KpiPlaceholder className="h-full" /></div>
        ))}
      </div>
    )
  }
  if (!items.length || (hideWhenEmpty && items.every((item) => isZero(item.value)))) return null
  return (
    <section aria-label={label} className={cn('@container flex flex-wrap gap-3', className)}>
      {items.map((item, index) => (
        <div key={item.id ?? item.label} className={cn('min-w-0 grow', basis(index))}>
          <KpiCell item={item} size={size} />
        </div>
      ))}
    </section>
  )
}

/** One figure on its own tile. Prefer KpiStrip for a row of figures. */
export function KpiTile({ item, className, size = 'lg', loading }: { item: KpiItem; className?: string; size?: 'md' | 'lg'; loading?: boolean }) {
  if (loading) return <div aria-busy="true"><KpiPlaceholder className={className} /></div>
  return <KpiCell item={item} size={size} className={className} />
}
