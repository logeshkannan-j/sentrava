import { useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, Table2 } from 'lucide-react'
import { cn, type Tone } from '../../lib/utils'
import { ChartCard, ChartEmpty, ChartLegend, chartAxisStroke, chartAxisTick, chartGridStroke } from '../ui/chart-kit'
import { SignMark } from '../ui/primitives'
import { SegmentedControl } from '../ui/tabs'
import { compactTick, lineTooltipProps, referenceLabelStyle, referenceLineProps, seriesColor, tooltipProps, type MarkLabelProps } from './chart-props'
import { formatCount, shortMonth } from './report-format'

/* Charts for the dashboard and the monthly safety report. They follow one set of mark rules: one hue for
   one measure, thin bars with a small rounded data end, 2px lines, solid hairline grids, the latest period
   at full strength with its value written on it, target lines dashed in the secondary text colour, and a
   table view for every chart. Nothing draws itself in: the figures are there when the page opens. */

export interface TableView {
  columns: string[]
  rows: Array<Array<ReactNode>>
  /** Columns (by index) that hold numbers and align right. */
  numeric?: number[]
}

/**
 * ChartCard lets its action drop under the title as soon as the subtitle is one word too long for the row.
 * With this the title block takes the room that is left and wraps its own text, so the switch stays at the
 * top right on a wide card and still moves underneath on a phone.
 */
const titleKeepsItsRow = '[&>header>div:first-child]:flex-1 [&>header>div:first-child]:basis-56'

/** A chart card with a Chart / Table switch, so every value can be read without hovering. */
export function ReportCard({ title, subtitle, action, table, children, className, bodyClassName }: {
  title: string
  subtitle?: string
  action?: ReactNode
  table?: TableView
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      className={cn(titleKeepsItsRow, className)}
      bodyClassName={cn(view === 'table' ? 'px-0 pb-0 pt-2 sm:px-0' : 'pt-3', view === 'chart' && bodyClassName)}
      action={(
        <div className="flex flex-wrap items-center gap-2">
          {action}
          {table && (
            <SegmentedControl
              value={view}
              onChange={setView}
              options={[{ value: 'chart', label: 'Chart', icon: <BarChart3 size={14} /> }, { value: 'table', label: 'Table', icon: <Table2 size={14} /> }]}
            />
          )}
        </div>
      )}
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
      <table className="w-full min-w-[320px] border-collapse text-ui">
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

/** One measure across a few periods. The latest period is full strength with its value on the cap; earlier ones are paler. */
export function ColumnChart({ data, valueLabel, height = 220, emptyMessage = 'Not included in this report' }: { data: ColumnPoint[]; valueLabel: string; height?: number; emptyMessage?: string }) {
  if (!data.length) return <ChartEmpty height={height} message={emptyMessage} />
  const last = data.length - 1
  return (
    <div style={{ height }} role="img" aria-label={`${valueLabel}: ${data.map((row) => `${row.label} ${formatCount(row.value)}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 22, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid stroke={chartGridStroke} vertical={false} />
          <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} />
          <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={40} allowDecimals={false} tickFormatter={compactTick} />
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
            radius={[3, 3, 0, 0]}
            maxBarSize={24}
            isAnimationActive={false}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x) + Number(props.width) / 2} y={Number(props.y) - 7} textAnchor="middle" fill="var(--text)" fontSize={13} fontWeight={700}>{formatCount(Number(props.value))}</text>
              : <g />)}
          >
            {data.map((row, index) => <Cell key={`${row.label}-${index}`} fill={seriesColor} fillOpacity={index === last ? 1 : 0.6} />)}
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
          <CartesianGrid stroke={chartGridStroke} vertical={false} />
          <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} padding={{ left: 12, right: 12 }} />
          <YAxis domain={[floor, ceiling]} tickCount={Math.round((ceiling - floor) / 10) + 1} tick={chartAxisTick} tickLine={false} axisLine={false} width={34} allowDecimals={false} />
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
            dot={{ r: 4, fill: seriesColor, stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 6, fill: seriesColor, stroke: 'var(--surface)', strokeWidth: 2 }}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x)} y={Number(props.y) + (labelBelow ? 21 : -12)} textAnchor="middle" fill="var(--text)" fontSize={13} fontWeight={700}>{String(props.value ?? '')}</text>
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
}

/**
 * Horizontal bars in one hue, largest first. `keepLast` pins a fold-in row such as "Others" to the end,
 * `sort={false}` keeps the given order (for scales such as Critical to Low), `share` adds each row's percentage
 * and `zeros` keeps rows with nothing in them (a zero can be the good news).
 * On a narrow card the name sits on its own line above the bar so it is never cut short.
 */
export function RankedBars({ data, keepLast, limit, unit = 'observations', emptyMessage = 'Nothing recorded', sort = true, share = false, zeros = false }: {
  data: RankedItem[]
  keepLast?: string
  limit?: number
  unit?: string
  emptyMessage?: string
  sort?: boolean
  share?: boolean
  zeros?: boolean
}) {
  const nonZero = data.filter((item) => item.count > 0)
  if (!nonZero.length) return <p className="px-2 py-6 text-center text-ui text-ink-2">{emptyMessage}</p>
  const listed = zeros ? data : nonZero
  const pinned = listed.filter((item) => item.name === keepLast)
  const rest = listed.filter((item) => item.name !== keepLast)
  const ranked = sort ? [...rest].sort((a, b) => b.count - a.count) : rest
  const shown = limit ? ranked.slice(0, limit) : ranked
  const folded = limit ? ranked.slice(limit) : []
  const rows = [...shown, ...pinned]
  const foldedTotal = folded.reduce((sum, item) => sum + item.count, 0)
  const max = Math.max(...rows.map((item) => item.count), 1)
  const total = nonZero.reduce((sum, item) => sum + item.count, 0)
  return (
    <div className="@container px-2 pb-1">
      <ul className="space-y-3 @sm:space-y-2.5">
        {rows.map((item) => {
          const percent = Math.round((item.count / total) * 100)
          return (
            <li key={item.name} className="grid items-center gap-x-3 gap-y-1 @sm:grid-cols-[minmax(0,38%)_minmax(0,1fr)]" title={`${item.name}: ${formatCount(item.count)} ${unit} (${percent}%)`}>
              <span className="flex min-w-0 items-center gap-2 text-ui leading-snug text-ink">
                {item.tone && <SignMark tone={item.tone} />}
                <span className="min-w-0 @sm:truncate">{item.name}</span>
              </span>
              <span className="flex min-w-0 items-center gap-2">
                {item.count > 0 && <span className="h-2.5 shrink-0 rounded-r-sm bg-[var(--chart-gold)]" style={{ width: `${Math.max(1.5, (item.count / max) * (share ? 68 : 80))}%` }} aria-hidden="true" />}
                <span className={cn('tabular shrink-0 text-ui leading-none', item.count > 0 ? 'font-semibold text-ink' : 'text-ink-3')}>{formatCount(item.count)}</span>
                {share && item.count > 0 && <span className="tabular shrink-0 text-meta leading-none text-ink-3">{percent}%</span>}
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

const closureColumns = 'grid grid-cols-[minmax(0,1fr)_3.25rem_2.75rem] items-center gap-x-3 @md:grid-cols-[minmax(0,34%)_minmax(0,1fr)_3.25rem_2.75rem]'

/** Each row: a thin closed | open bar, then the total and the number still open in their own columns. The bar is the part-to-whole; the figures carry the values. */
export function ClosureList({ rows, totalLabel = 'Raised', sort = true }: { rows: ClosureRow[]; totalLabel?: string; sort?: boolean }) {
  const list = sort ? [...rows].sort((a, b) => (b.closed + b.open) - (a.closed + a.open)) : rows
  const max = Math.max(...list.map((row) => row.closed + row.open), 1)
  if (!list.length) return <p className="px-2 py-6 text-center text-ui text-ink-2">Nothing recorded</p>
  return (
    <div className="@container px-2 pb-1">
      <div className={cn(closureColumns, 'pb-2 text-meta font-semibold text-ink-3')}>
        <div className="-mx-2 @md:col-span-2">
          <ChartLegend items={[{ label: 'Closed', color: 'var(--viz-closed)', shape: 'bar' }, { label: 'Open', color: 'var(--viz-open)', shape: 'bar' }]} />
        </div>
        <span className="text-right">{totalLabel}</span>
        <span className="text-right">Open</span>
      </div>
      <ul className="space-y-3 @md:space-y-2.5">
        {list.map((row) => {
          const total = row.closed + row.open
          const closedShare = total ? (row.closed / total) * 100 : 0
          return (
            <li key={row.name} className={cn(closureColumns, 'gap-y-1')} title={`${row.name}: ${formatCount(total)} ${totalLabel.toLowerCase()}, ${formatCount(row.closed)} closed, ${formatCount(row.open)} open (${Math.round(closedShare)}% closed)`}>
              <span className="col-span-3 min-w-0 text-ui leading-snug text-ink @md:col-span-1 @md:truncate">{row.name}</span>
              <span className="flex h-2.5 min-w-0 items-center gap-0.5" style={{ width: `${Math.max(2, (total / max) * 100)}%` }} aria-hidden="true">
                {row.closed > 0 && <span className={cn('h-full bg-[var(--viz-closed)]', row.open === 0 && 'rounded-r-sm')} style={{ width: `${closedShare}%` }} />}
                {row.open > 0 && <span className="h-full min-w-[3px] rounded-r-sm bg-[var(--viz-open)]" style={{ width: `${100 - closedShare}%` }} />}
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
