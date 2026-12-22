import { useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, Table2 } from 'lucide-react'
import { cn } from '../../lib/utils'
import { ChartCard, ChartEmpty, chartAxisStroke, chartAxisTick, chartGridStroke, chartTooltipItemStyle, chartTooltipLabelStyle, chartTooltipStyle } from '../ui/chart-kit'
import { SegmentedControl } from '../ui/tabs'
import { formatCount, shortMonth } from './report-format'

/* Charts for the monthly safety performance report. They follow one set of mark rules: thin bars with a
   rounded data end, solid hairline grids, the latest month in the accent and earlier months recessive,
   reference lines dashed in the secondary text colour, and a table view for every chart. */

/** Props Recharts passes to a custom bar or line label. */
interface MarkLabelProps { x?: number | string; y?: number | string; width?: number | string; index?: number; value?: unknown }

const compactTick = (value: number) => (Math.abs(value) >= 10000 ? `${Math.round(value / 1000)}K` : value.toLocaleString('en-IN'))

const tooltipProps = {
  contentStyle: chartTooltipStyle,
  labelStyle: chartTooltipLabelStyle,
  itemStyle: chartTooltipItemStyle,
  cursor: { fill: 'var(--surface-2)', opacity: 0.7 },
}

export interface TableView {
  columns: string[]
  rows: Array<Array<ReactNode>>
  /** Columns (by index) that hold numbers and align right. */
  numeric?: number[]
}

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
      className={className}
      bodyClassName={cn(view === 'table' ? 'px-0 pb-1 pt-1 sm:px-0' : 'pt-3', view === 'chart' && bodyClassName)}
      action={(
        <div className="flex items-center gap-1.5">
          {action}
          {table && (
            <SegmentedControl
              size="sm"
              value={view}
              onChange={setView}
              options={[{ value: 'chart', label: 'Chart', icon: <BarChart3 size={11} /> }, { value: 'table', label: 'Table', icon: <Table2 size={11} /> }]}
            />
          )}
        </div>
      )}
    >
      {view === 'table' && table ? <DataTable table={table} /> : children}
    </ChartCard>
  )
}

export function DataTable({ table, className }: { table: TableView; className?: string }) {
  const numeric = new Set(table.numeric ?? [])
  return (
    <div className={cn('muted-scroll overflow-x-auto', className)}>
      <table className="w-full min-w-[320px] border-collapse text-[11.5px]">
        <thead>
          <tr className="border-b border-line">
            {table.columns.map((column, index) => (
              <th key={column} scope="col" className={cn('px-4 py-2 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink-3 sm:px-5', numeric.has(index) ? 'text-right' : 'text-left')}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="hover:bg-surface-2/60">
              {row.map((cell, index) => (
                <td key={index} className={cn('px-4 py-1.5 text-ink-2 sm:px-5', numeric.has(index) ? 'text-right font-mono tabular-nums text-ink' : 'font-semibold')}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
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

/** One measure per month. The latest month is the accent; earlier months stay recessive. Its value sits on the cap. */
export function MonthlyColumns({ data, valueLabel, height = 220 }: { data: MonthPoint[]; valueLabel: string; height?: number }) {
  if (!data.length) return <ChartEmpty height={height} message="Not included in this report" />
  const rows = data.map((point) => ({ ...point, label: shortMonth(point.month) }))
  const last = rows.length - 1
  return (
    <div style={{ height }} role="img" aria-label={`${valueLabel} by month: ${rows.map((row) => `${row.label} ${formatCount(row.value)}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 20, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid stroke={chartGridStroke} vertical={false} />
          <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} />
          <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={40} allowDecimals={false} tickFormatter={compactTick} />
          <Tooltip
            {...tooltipProps}
            formatter={(value) => [formatCount(Number(value)), valueLabel]}
            labelFormatter={(label, payload) => {
              const detail = (payload?.[0]?.payload as { detail?: string } | undefined)?.detail
              return detail ? `${label} · ${detail}` : String(label)
            }}
          />
          <Bar
            dataKey="value"
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
            isAnimationActive={false}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x) + Number(props.width) / 2} y={Number(props.y) - 6} textAnchor="middle" fill="var(--text)" fontSize={11} fontWeight={700}>{formatCount(Number(props.value))}</text>
              : <g />)}
          >
            {rows.map((row, index) => <Cell key={row.month} fill={index === last ? 'var(--chart-gold)' : 'var(--chart-slate)'} fillOpacity={index === last ? 1 : 0.42} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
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
        <LineChart data={rows} margin={{ top: 20, right: 18, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartGridStroke} vertical={false} />
          <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} padding={{ left: 12, right: 12 }} />
          <YAxis domain={[floor, ceiling]} tickCount={Math.round((ceiling - floor) / 10) + 1} tick={chartAxisTick} tickLine={false} axisLine={false} width={34} allowDecimals={false} />
          <Tooltip
            {...tooltipProps}
            cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
            formatter={(value) => {
              const score = Number(value)
              const band = bandFor(score)
              return [band ? `${score} · ${band}` : String(score), 'Safety score']
            }}
          />
          {thresholds.map((band) => (
            <ReferenceLine
              key={band.label}
              y={band.min}
              stroke="var(--text-2)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              strokeOpacity={0.55}
              label={{ value: `${band.label} from ${band.min}`, position: 'insideBottomLeft', fill: 'var(--text-2)', fontSize: 10, fontWeight: 600 }}
            />
          ))}
          <Line
            type="monotone"
            dataKey="score"
            stroke="var(--chart-gold)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            isAnimationActive={false}
            dot={{ r: 4, fill: 'var(--chart-gold)', stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 6, fill: 'var(--chart-gold)', stroke: 'var(--surface)', strokeWidth: 2 }}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x)} y={Number(props.y) + (labelBelow ? 19 : -11)} textAnchor="middle" fill="var(--text)" fontSize={11} fontWeight={700}>{String(props.value ?? '')}</text>
              : <g />)}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Ranked horizontal bars, largest first, one hue. `keepLast` pins a fold-in row such as "Others" to the end. */
export function RankedBars({ data, keepLast, limit, unit = 'observations', emptyMessage = 'Nothing recorded' }: {
  data: Array<{ name: string; count: number }>
  keepLast?: string
  limit?: number
  unit?: string
  emptyMessage?: string
}) {
  const nonZero = data.filter((item) => item.count > 0)
  if (!nonZero.length) return <p className="px-2 py-6 text-center text-[12px] text-ink-3">{emptyMessage}</p>
  const pinned = nonZero.filter((item) => item.name === keepLast)
  const ranked = nonZero.filter((item) => item.name !== keepLast).sort((a, b) => b.count - a.count)
  const shown = limit ? ranked.slice(0, limit) : ranked
  const folded = limit ? ranked.slice(limit) : []
  const rows = [...shown, ...pinned]
  const foldedTotal = folded.reduce((sum, item) => sum + item.count, 0)
  const max = Math.max(...rows.map((item) => item.count), 1)
  const total = nonZero.reduce((sum, item) => sum + item.count, 0)
  return (
    <div className="space-y-2 px-2 pb-1">
      {rows.map((item) => (
        <div key={item.name} className="grid grid-cols-[minmax(92px,38%)_1fr] items-center gap-3" title={`${item.name}: ${formatCount(item.count)} ${unit} (${Math.round((item.count / total) * 100)}%)`}>
          <span className="truncate text-[11.5px] font-semibold text-ink-2">{item.name}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-2.5 rounded-r-[4px] bg-[var(--chart-gold)]" style={{ width: `${Math.max(1.5, (item.count / max) * 82)}%` }} />
            <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-ink">{formatCount(item.count)}</span>
          </span>
        </div>
      ))}
      {folded.length > 0 && <p className="pt-1 text-[10.5px] text-ink-3">+ {folded.length} more categor{folded.length === 1 ? 'y' : 'ies'} with {formatCount(foldedTotal)} {unit}</p>}
    </div>
  )
}

export interface ClosureRow {
  name: string
  closed: number
  open: number
}

/** Each row: total, a thin closed | open bar and the open count. The bar is the part-to-whole; figures carry the values. */
export function ClosureList({ rows, totalLabel = 'Raised', sort = true }: { rows: ClosureRow[]; totalLabel?: string; sort?: boolean }) {
  const list = sort ? [...rows].sort((a, b) => (b.closed + b.open) - (a.closed + a.open)) : rows
  const max = Math.max(...list.map((row) => row.closed + row.open), 1)
  if (!list.length) return <p className="px-2 py-6 text-center text-[12px] text-ink-3">Nothing recorded</p>
  return (
    <div className="px-2 pb-1">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10.5px] font-medium text-ink-2">
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-[var(--viz-closed)]" />Closed</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-[var(--viz-open)]" />Open</span>
        <span className="ml-auto text-ink-3">{totalLabel} · open</span>
      </div>
      <div className="space-y-2">
        {list.map((row) => {
          const total = row.closed + row.open
          const closedShare = total ? (row.closed / total) * 100 : 0
          return (
            <div key={row.name} className="grid grid-cols-[minmax(92px,34%)_1fr_auto] items-center gap-3" title={`${row.name}: ${formatCount(total)} ${totalLabel.toLowerCase()}, ${formatCount(row.closed)} closed, ${formatCount(row.open)} open (${Math.round(closedShare)}% closed)`}>
              <span className="truncate text-[11.5px] font-semibold text-ink-2">{row.name}</span>
              <span className="flex h-2.5 min-w-0 items-center" style={{ width: `${Math.max(2, (total / max) * 100)}%` }} aria-hidden="true">
                {row.closed > 0 && <span className="h-full rounded-l-full bg-[var(--viz-closed)]" style={{ width: `${closedShare}%`, borderRadius: row.open ? undefined : 9999 }} />}
                {row.open > 0 && row.closed > 0 && <span className="h-full w-[2px] shrink-0 bg-surface" />}
                {row.open > 0 && <span className="h-full min-w-[3px] rounded-r-full bg-[var(--viz-open)]" style={{ width: `${100 - closedShare}%`, borderRadius: row.closed ? undefined : 9999 }} />}
              </span>
              <span className="w-[74px] shrink-0 text-right font-mono text-[11px] tabular-nums text-ink">
                <span className="font-bold">{formatCount(total)}</span>
                <span className={cn('ml-1.5', row.open ? 'font-bold text-ink' : 'text-ink-3')}>· {formatCount(row.open)}</span>
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
