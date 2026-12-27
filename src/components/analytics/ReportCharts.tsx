import { useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, Table2 } from 'lucide-react'
import { cn, type Tone } from '../../lib/utils'
import { ChartCard, ChartEmpty, ChartLegend } from '../ui/chart-kit'
import { IconButton, SignMark } from '../ui/primitives'
import {
  closedColor, compactTick, earlierColor, gridProps, hoverTipClass, lineActiveDot, lineDot, lineTooltipProps, markText, openColor, referenceLabelStyle,
  referenceLineProps, seriesColor, tooltipProps, xAxisProps, yAxisProps, type MarkLabelProps,
} from './chart-props'
import { formatCount, shareText, shortMonth } from './report-format'

/* Charts for the dashboard, the monthly safety report and the analytics pages. One set of mark rules:
   one hue for one measure (series slot 1), earlier periods in the muted step of that hue, thin bars with a
   4px rounded data end and a square foot on the baseline, 2px lines with ringed 8px dots, solid hairline
   grids, target lines dashed in the secondary text colour, values written in ink (never in the series
   colour), a hover card on every mark and a table view for every chart. Nothing draws itself in: the
   figures are there when the page opens. */

export interface TableView {
  columns: string[]
  rows: Array<Array<ReactNode>>
  /** Columns (by index) that hold numbers and align right. */
  numeric?: number[]
}

/** A chart card with a small "show as a table" button, so every value can be read without hovering. */
export function ReportCard({ title, subtitle, action, table, children, footer, className, bodyClassName }: {
  title: string
  subtitle?: string
  action?: ReactNode
  table?: TableView
  children: ReactNode
  footer?: ReactNode
  className?: string
  bodyClassName?: string
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      footer={footer}
      className={className}
      bodyClassName={cn(view === 'table' ? 'px-0 pb-0 pt-2 sm:px-0' : 'pt-3', view === 'chart' && bodyClassName)}
      action={(action || table) ? (
        <>
          {action}
          {table && (
            <IconButton
              label={view === 'table' ? 'Show the chart' : 'Show as a table'}
              aria-pressed={view === 'table'}
              active={view === 'table'}
              onClick={() => setView(view === 'table' ? 'chart' : 'table')}
              className="text-ink-3 print:hidden"
            >
              {view === 'table' ? <BarChart3 size={17} aria-hidden="true" /> : <Table2 size={17} aria-hidden="true" />}
            </IconButton>
          )}
        </>
      ) : undefined}
    >
      {view === 'table' && table ? <DataTable table={table} /> : children}
    </ChartCard>
  )
}

/** The plain table behind a chart: a quiet header band, one line per row, numbers in a right-hand column. */
export function DataTable({ table, className }: { table: TableView; className?: string }) {
  const numeric = new Set(table.numeric ?? [])
  return (
    <div className={cn('muted-scroll overflow-x-auto', className)}>
      <table className="w-full min-w-[300px] border-collapse text-ui">
        <thead>
          <tr className="border-y border-line bg-surface-2">
            {table.columns.map((column, index) => (
              <th key={column} scope="col" className={cn('px-4 py-2 text-meta font-semibold text-ink-2 sm:px-5', numeric.has(index) ? 'text-right' : 'text-left')}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index} className={cn('px-4 py-2 text-ink sm:px-5', numeric.has(index) && 'tabular text-right')}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export interface ColumnPoint {
  label: string
  value: number
  /** Extra context for the tooltip, e.g. "31 days worked". */
  detail?: string
}

/** One measure across a few periods. The latest period is slot 1 with its value on the cap; earlier ones use the muted step. */
export function ColumnChart({ data, valueLabel, height = 220, emptyMessage = 'Not included in this report' }: { data: ColumnPoint[]; valueLabel: string; height?: number; emptyMessage?: string }) {
  if (!data.length) return <ChartEmpty height={height} message={emptyMessage} />
  const last = data.length - 1
  return (
    <div style={{ height }} role="img" aria-label={`${valueLabel}: ${data.map((row) => `${row.label} ${formatCount(row.value)}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 22, right: 6, left: 0, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...xAxisProps} interval="preserveStartEnd" minTickGap={4} />
          <YAxis {...yAxisProps} width={40} allowDecimals={false} tickFormatter={compactTick} />
          <Tooltip
            {...tooltipProps}
            formatter={(value) => [formatCount(Number(value)), valueLabel]}
            labelFormatter={(label, payload) => {
              const detail = (payload?.[0]?.payload as { detail?: string } | undefined)?.detail
              return detail ? `${label}, ${detail}` : String(label)
            }}
          />
          <Bar
            dataKey="value"
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
            isAnimationActive={false}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x) + Number(props.width) / 2} y={Number(props.y) - 7} textAnchor="middle" {...markText}>{formatCount(Number(props.value))}</text>
              : <g />)}
          >
            {data.map((row, index) => <Cell key={`${row.label}-${index}`} fill={index === last ? seriesColor : earlierColor} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface MonthPoint {
  /** YYYY-MM */
  month: string
  value: number
  /** Extra context for the tooltip, e.g. "31 days worked". */
  detail?: string
}

/** One measure per month, from the monthly report. */
export function MonthlyColumns({ data, valueLabel, height = 220 }: { data: MonthPoint[]; valueLabel: string; height?: number }) {
  return <ColumnChart data={data.map((point) => ({ label: shortMonth(point.month), value: point.value, detail: point.detail }))} valueLabel={valueLabel} height={height} />
}

/**
 * Monthly site safety score on the report's 0-100 scale. Months without a score are left out (and should be
 * named by the caller). Dashed lines mark where the next rating bands start.
 */
export function ScoreTrendChart({ data, bands = [], height = 220 }: {
  data: Array<{ month: string; score: number | null }>
  bands?: Array<{ label: string; min: number; max: number }>
  height?: number
}) {
  const rows = data.filter((point): point is { month: string; score: number } => typeof point.score === 'number').map((point) => ({ ...point, label: shortMonth(point.month) }))
  if (!rows.length) return <ChartEmpty height={height} message="No scores in this report" />
  const low = Math.min(...rows.map((row) => row.score))
  const high = Math.max(...rows.map((row) => row.score))
  const floor = Math.max(0, Math.floor((low - 8) / 10) * 10)
  const ceiling = Math.min(100, Math.max(floor + 20, Math.ceil((high + 8) / 10) * 10))
  // Band starts inside the visible range, e.g. "Good from 81".
  const thresholds = bands.filter((band) => band.min > floor && band.min <= ceiling && band.min > 0).sort((a, b) => a.min - b.min)
  const last = rows.length - 1
  const bandFor = (score: number) => bands.find((band) => score >= band.min && score <= band.max)?.label
  // The latest value is labelled above its dot, or below it when a band line sits just above.
  const lastScore = rows[last].score
  const near = (ceiling - floor) * 0.14
  const labelBelow = thresholds.some((band) => band.min >= lastScore && band.min - lastScore <= near)
    && !thresholds.some((band) => band.min < lastScore && lastScore - band.min <= near)
  return (
    <div style={{ height }} role="img" aria-label={`Safety score by month: ${rows.map((row) => `${row.label} ${row.score}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 22, right: 18, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...xAxisProps} padding={{ left: 12, right: 12 }} />
          <YAxis {...yAxisProps} domain={[floor, ceiling]} tickCount={Math.round((ceiling - floor) / 10) + 1} width={34} allowDecimals={false} />
          <Tooltip
            {...lineTooltipProps}
            formatter={(value) => {
              const score = Number(value)
              const band = bandFor(score)
              return [band ? `${score}, ${band}` : String(score), 'Safety score']
            }}
          />
          {thresholds.map((band) => (
            <ReferenceLine key={band.label} y={band.min} {...referenceLineProps} label={{ value: `${band.label} from ${band.min}`, position: 'insideBottomLeft', ...referenceLabelStyle }} />
          ))}
          <Line
            type="monotone"
            dataKey="score"
            stroke={seriesColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            isAnimationActive={false}
            dot={lineDot(seriesColor)}
            activeDot={lineActiveDot(seriesColor)}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x)} y={Number(props.y) + (labelBelow ? 21 : -12)} textAnchor="middle" {...markText}>{String(props.value ?? '')}</text>
              : <g />)}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface RankedItem {
  name: string
  count: number
  /** Draws the status sign shape beside the name (red octagon for critical, green square for closed…). The bar keeps the one hue. */
  tone?: Tone
  /** One more line for the hover card, e.g. "18 workers". */
  detail?: string
}

/**
 * Horizontal bars in one hue, largest first. `keepLast` pins a fold-in row such as "Others" to the end,
 * `sort={false}` keeps the given order (for scales such as Critical to Low), `share` adds each row's percentage
 * and `zeros` keeps rows with nothing in them (a zero can be the good news).
 * On a narrow card, or with `stacked`, the name sits on its own line above the bar; beside the bar a long name wraps. Either way it is never cut short.
 */
export function RankedBars({ data, keepLast, limit, unit = 'observations', emptyMessage = 'Nothing recorded', sort = true, share = false, zeros = false, max: fixedMax, suffix = '', stacked = false }: {
  data: RankedItem[]
  keepLast?: string
  limit?: number
  unit?: string
  emptyMessage?: string
  sort?: boolean
  share?: boolean
  zeros?: boolean
  /** A fixed end for the scale (100 for scores); by default the largest row fills the track. */
  max?: number
  /** Written after each value, e.g. "%". */
  suffix?: string
  /** Always put the name above its bar (for long names such as site zones). */
  stacked?: boolean
}) {
  const nonZero = data.filter((item) => item.count > 0)
  if (!nonZero.length && !zeros) return <p className="px-2 py-6 text-center text-ui text-ink-2">{emptyMessage}</p>
  const listed = zeros ? data : nonZero
  const pinned = listed.filter((item) => item.name === keepLast)
  const rest = listed.filter((item) => item.name !== keepLast)
  const ranked = sort ? [...rest].sort((a, b) => b.count - a.count) : rest
  const shown = limit ? ranked.slice(0, limit) : ranked
  const folded = limit ? ranked.slice(limit) : []
  const rows = [...shown, ...pinned]
  const foldedTotal = folded.reduce((sum, item) => sum + item.count, 0)
  const max = fixedMax ?? Math.max(...rows.map((item) => item.count), 1)
  const total = nonZero.reduce((sum, item) => sum + item.count, 0)
  return (
    <div className="@container px-2 pb-1">
      <ul className={cn('space-y-3', !stacked && '@sm:space-y-2.5')}>
        {rows.map((item) => {
          const percent = shareText(item.count, total)
          return (
            // A row with nothing in it has no bar, so where the name sits above the bar its zero goes beside the name.
            <li key={item.name} className={cn('group grid items-center gap-x-3 gap-y-1', item.count === 0 && 'grid-cols-[minmax(0,max-content)_auto]', !stacked && '@sm:grid-cols-[minmax(0,38%)_minmax(0,1fr)]')}>
              <span className="flex min-w-0 items-center gap-2 text-ui leading-snug text-ink">
                {item.tone && <SignMark tone={item.tone} />}
                <span className="min-w-0 break-words">{item.name}</span>
              </span>
              <span className="relative flex min-w-0 items-center gap-2">
                {item.count > 0 && (
                  <span
                    className="h-2.5 shrink-0 rounded-r-[4px] transition-[filter] duration-150 group-hover:brightness-110"
                    style={{ width: `${Math.max(1.5, (item.count / max) * (share ? 68 : 80))}%`, background: seriesColor }}
                    aria-hidden="true"
                  />
                )}
                <span className={cn('tabular shrink-0 text-ui leading-none', item.count > 0 ? 'font-semibold text-ink' : 'text-ink-3')}>{formatCount(item.count)}{suffix}</span>
                {share && item.count > 0 && <span className="tabular shrink-0 text-meta leading-none text-ink-3">{percent}</span>}
                <span className={hoverTipClass} aria-hidden="true">
                  <span className="tabular block text-ui font-bold text-ink">{formatCount(item.count)}{suffix} {unit}{share && total ? `, ${percent}` : ''}</span>
                  <span className="block text-label text-ink-2">{item.name}</span>
                  {item.detail && <span className="block text-label text-ink-2">{item.detail}</span>}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
      {folded.length > 0 && <p className="pt-3 text-label text-ink-3">{folded.length} more {folded.length === 1 ? 'category' : 'categories'} with {formatCount(foldedTotal)} {unit}</p>}
    </div>
  )
}

export interface ClosureRow {
  name: string
  closed: number
  open: number
}

const closureColumns = 'grid grid-cols-[minmax(0,1fr)_3.25rem_2.75rem] items-center gap-x-3 @sm:grid-cols-[minmax(0,34%)_minmax(0,1fr)_3.25rem_2.75rem]'

/** Each row: a thin closed | open bar, then the total and the number still open in their own columns. The bar is the part-to-whole; the figures carry the values.
    From 24rem the name sits beside the bar (wrapping when long); below that it takes its own line. */
export function ClosureList({ rows, totalLabel = 'Raised', sort = true }: { rows: ClosureRow[]; totalLabel?: string; sort?: boolean }) {
  const list = sort ? [...rows].sort((a, b) => (b.closed + b.open) - (a.closed + a.open)) : rows
  const max = Math.max(...list.map((row) => row.closed + row.open), 1)
  if (!list.length) return <p className="px-2 py-6 text-center text-ui text-ink-2">Nothing recorded</p>
  return (
    <div className="@container px-2 pb-1">
      <div className={cn(closureColumns, 'pb-2 text-meta font-semibold text-ink-3')}>
        <div className="-mx-2 @sm:col-span-2">
          <ChartLegend items={[{ label: 'Closed', color: closedColor, shape: 'bar' }, { label: 'Open', color: openColor, shape: 'bar' }]} />
        </div>
        <span className="text-right">{totalLabel}</span>
        <span className="text-right">Open</span>
      </div>
      <ul className="space-y-3 @sm:space-y-2.5">
        {list.map((row) => {
          const total = row.closed + row.open
          const closedShare = total ? (row.closed / total) * 100 : 0
          return (
            <li key={row.name} className={cn(closureColumns, 'group gap-y-1')}>
              <span className="col-span-3 min-w-0 break-words text-ui leading-snug text-ink @sm:col-span-1">{row.name}</span>
              <span className="relative flex h-2.5 min-w-0 items-center gap-0.5 transition-[filter] duration-150 group-hover:brightness-110" style={{ width: `${Math.max(2, (total / max) * 100)}%` }}>
                {row.closed > 0 && <span className={cn('h-full', row.open === 0 && 'rounded-r-[4px]')} style={{ width: `${closedShare}%`, background: closedColor }} aria-hidden="true" />}
                {row.open > 0 && <span className="h-full min-w-[3px] rounded-r-[4px]" style={{ width: `${100 - closedShare}%`, background: openColor }} aria-hidden="true" />}
                <span className={hoverTipClass} aria-hidden="true">
                  <span className="tabular block text-ui font-bold text-ink">{formatCount(total)} {totalLabel.toLowerCase()}, {Math.round(closedShare)}% closed</span>
                  <span className="block text-label text-ink-2">{row.name}</span>
                  <span className="tabular block text-label text-ink-2">{formatCount(row.closed)} closed, {formatCount(row.open)} open</span>
                </span>
              </span>
              <span className="tabular text-right text-ui font-semibold leading-none text-ink">{formatCount(total)}</span>
              <span className={cn('tabular text-right text-ui leading-none', row.open ? 'font-semibold text-ink' : 'text-ink-3')}>{formatCount(row.open)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export interface RingPart {
  name: string
  value: number
  color: string
}

/**
 * A whole split into two or three parts (closed, in progress, open), as a ring with the share that matters
 * in the middle and every part named with its count beside it. Parts at zero draw nothing but stay in the key.
 */
export function PartRing({ parts, unit, centerValue, centerLabel, label, size = 144, thickness = 16 }: {
  parts: RingPart[]
  unit: string
  centerValue: string
  centerLabel: string
  /** Spoken description of the whole ring. */
  label: string
  size?: number
  thickness?: number
}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0)
  const drawn = parts.filter((part) => part.value > 0)
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-2 py-1">
      <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
        <PieChart width={size} height={size} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
          <Pie
            data={drawn}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={size / 2 - thickness}
            outerRadius={size / 2 - 1}
            startAngle={90}
            endAngle={-270}
            stroke="var(--surface)"
            strokeWidth={2}
            isAnimationActive={false}
          >
            {drawn.map((part) => <Cell key={part.name} fill={part.color} />)}
          </Pie>
          <Tooltip {...tooltipProps} formatter={(value, name) => [`${formatCount(Number(value))} ${unit}`, String(name)]} />
        </PieChart>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <div className="font-display text-h2 font-bold leading-none text-ink">{centerValue}</div>
            <div className="mt-1 text-meta font-medium text-ink-2">{centerLabel}</div>
          </div>
        </div>
      </div>
      <ul className="min-w-[11rem] flex-1 space-y-2.5">
        {parts.map((part) => (
          <li key={part.name} className="flex items-center gap-2.5 text-ui">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: part.color }} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-ink-2">{part.name}</span>
            <span className={cn('tabular font-semibold', part.value ? 'text-ink' : 'text-ink-3')}>{formatCount(part.value)}</span>
            <span className="tabular w-10 text-right text-meta text-ink-3">{total ? shareText(part.value, total) : '—'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
