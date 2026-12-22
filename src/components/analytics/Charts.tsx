import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { DashboardData, ProjectSummary } from '../../lib/types'
import { priorityTone, statusTone, type Tone } from '../../lib/utils'
import { ChartEmpty, chartAxisStroke, chartAxisTick, chartGridStroke } from '../ui/chart-kit'
import { Badge, ProgressBar } from '../ui/primitives'
import { ColumnChart, RankedBars, type RankedItem } from './ReportCharts'
import { lineTooltipProps, referenceLabelStyle, referenceLineProps, seriesColor, type MarkLabelProps } from './chart-props'
import { formatCount, plural } from './report-format'

/* Charts drawn from the live registers (the records-mode dashboard and the Analytics page).
   A count split into a few named parts is drawn as bars in one hue with the status sign shape beside
   each name, never as a ring: lengths are easier to compare than angles, and nothing depends on colour alone. */

/** Monthly safety compliance against the target. The target is a dashed line in ink, never a series colour. */
export function SafetyTrendChart({ data, height = 260, target = 95 }: { data: DashboardData['safetyTrend']; height?: number; target?: number }) {
  if (!data.length) return <ChartEmpty height={height} message="No compliance scores yet" />
  const low = Math.min(target, ...data.map((point) => point.score))
  const floor = Math.max(0, Math.min(70, Math.floor((low - 5) / 10) * 10))
  const ticks = Array.from({ length: Math.round((100 - floor) / 10) + 1 }, (_, index) => floor + index * 10)
  const last = data.length - 1
  // The latest value is written above its point, or below it when the target line sits just above.
  const gap = target - data[last].score
  const labelBelow = gap >= 0 && gap <= (100 - floor) * 0.14
  return (
    <div style={{ height }} role="img" aria-label={`Safety compliance by month: ${data.map((point) => `${point.name} ${point.score}%`).join(', ')}. The target is ${target}%.`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 22, right: 18, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartGridStroke} vertical={false} />
          <XAxis dataKey="name" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} padding={{ left: 12, right: 12 }} />
          <YAxis domain={[floor, 100]} ticks={ticks} tick={chartAxisTick} tickLine={false} axisLine={false} width={46} tickFormatter={(value) => `${value}%`} />
          <Tooltip {...lineTooltipProps} formatter={(value) => [`${value}%`, 'Safety compliance']} />
          <ReferenceLine y={target} {...referenceLineProps} label={{ value: `Target ${target}%`, position: 'insideBottomLeft', ...referenceLabelStyle }} />
          <Area
            type="monotone"
            dataKey="score"
            stroke={seriesColor}
            strokeWidth={2}
            fill={seriesColor}
            fillOpacity={0.1}
            isAnimationActive={false}
            dot={{ r: 4, fill: seriesColor, fillOpacity: 1, stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 6, fill: seriesColor, stroke: 'var(--surface)', strokeWidth: 2 }}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x)} y={Number(props.y) + (labelBelow ? 21 : -12)} textAnchor="middle" fill="var(--text)" fontSize={13} fontWeight={700}>{`${String(props.value ?? '')}%`}</text>
              : <g />)}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Workers on site for each of the last few working days. */
export function ManpowerChart({ data, height = 230 }: { data: DashboardData['manpower']; height?: number }) {
  return <ColumnChart data={data.map((point) => ({ label: point.name, value: point.count }))} valueLabel="Workers on site" height={height} emptyMessage="No attendance recorded yet" />
}

/** A count split into a few named parts: the total as a figure, then one bar per part with its share. */
function SplitBars({ items, total, totalLabel, unit }: { items: RankedItem[]; total: number; totalLabel: string; unit: string }) {
  return (
    <div>
      <p className="flex items-baseline gap-2 px-2 pb-3">
        <span className="tabular font-display text-h2 font-bold leading-none text-ink">{formatCount(total)}</span>
        <span className="text-label text-ink-2">{totalLabel}</span>
      </p>
      <RankedBars data={items} unit={unit} sort={false} share zeros />
    </div>
  )
}

/** A part with nothing in it keeps a grey ring, so a red or amber sign never sits beside a zero. */
const partTone = (count: number, tone: Tone): Tone => (count > 0 ? tone : 'neutral')

/** Open records by risk rating, most serious first. */
export function RiskDistributionChart({ data }: { data: DashboardData['riskDistribution'] }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  if (!total) return <ChartEmpty height={200} message="No records with a risk rating yet" />
  return (
    <SplitBars
      total={total}
      totalLabel={total === 1 ? 'record with a risk rating' : 'records with a risk rating'}
      unit="records"
      items={data.map((item) => ({ name: item.name, count: item.value, tone: partTone(item.value, priorityTone(item.name)) }))}
    />
  )
}

/** Permits to work at each step, in the order a permit moves through them. */
export function PermitActivityChart({ data }: { data: DashboardData['permitActivity'] }) {
  const total = data.reduce((sum, item) => sum + item.count, 0)
  if (!total) return <ChartEmpty height={200} message="No permits for this project yet" />
  return (
    <SplitBars
      total={total}
      totalLabel={total === 1 ? 'permit to work' : 'permits to work'}
      unit="permits"
      items={data.map((item) => ({ name: item.name, count: item.count, tone: statusTone(item.name) }))}
    />
  )
}

const ncrTones: Record<string, Tone> = { Open: 'warning', 'In progress': 'info', Closed: 'success' }
const ncrOrder = ['Open', 'In progress', 'Closed']

/** Non-conformance reports by where they stand: what still needs work comes first. */
export function CorrectiveActionsChart({ data }: { data: DashboardData['correctiveActions'] }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  if (!total) return <ChartEmpty height={200} message="No non-conformance reports yet" />
  const rank = (name: string) => (ncrOrder.includes(name) ? ncrOrder.indexOf(name) : ncrOrder.length)
  const items = [...data].sort((a, b) => rank(a.name) - rank(b.name))
  return (
    <SplitBars
      total={total}
      totalLabel={total === 1 ? 'non-conformance report' : 'non-conformance reports'}
      unit="reports"
      items={items.map((item) => ({ name: item.name, count: item.value, tone: partTone(item.value, ncrTones[item.name] ?? statusTone(item.name)) }))}
    />
  )
}

/** Incidents by kind, most serious first, with the days worked since the last lost-time injury. */
export function IncidentCompositionChart({ stats }: { stats: DashboardData['stats'] }) {
  const other = Math.max(0, stats.incidents - stats.nearMiss - stats.lostTime)
  const total = stats.lostTime + stats.nearMiss + other
  if (!total) return <ChartEmpty height={200} message="No incidents recorded for this project yet" />
  return (
    <div>
      <SplitBars
        total={total}
        totalLabel={total === 1 ? 'incident recorded' : 'incidents recorded'}
        unit="incidents"
        items={[
          { name: 'Lost-time injuries', count: stats.lostTime, tone: partTone(stats.lostTime, 'critical') },
          { name: 'Near misses', count: stats.nearMiss, tone: partTone(stats.nearMiss, 'warning') },
          { name: 'Other incidents', count: other, tone: 'neutral' },
        ]}
      />
      {stats.daysSinceLti != null && <p className="px-2 pt-4"><Badge tone="success">{plural(stats.daysSinceLti, 'day')} without a lost-time injury</Badge></p>}
    </div>
  )
}

const complianceTone = (compliance: number): Tone => (compliance >= 90 ? 'success' : compliance >= 75 ? 'warning' : 'critical')

/** Each contractor's compliance score, with the number of workers they have on the project. */
export function ContractorPerformanceList({ data }: { data: DashboardData['contractorPerformance'] }) {
  if (!data.length) return <ChartEmpty height={200} message="No contractors registered" />
  return (
    <ul className="divide-y divide-line-soft px-2">
      {data.map((contractor) => (
        <li key={contractor.name} className="py-3 first:pt-1 last:pb-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-ui font-semibold text-ink">{contractor.name}</div>
              <div className="mt-0.5 text-label text-ink-2">{[plural(contractor.workers, 'worker'), contractor.status].filter(Boolean).join(', ')}</div>
            </div>
            <Badge tone={complianceTone(contractor.compliance)}>{contractor.compliance}%</Badge>
          </div>
          <ProgressBar value={contractor.compliance} tone={complianceTone(contractor.compliance)} className="mt-2" label={`${contractor.name}: compliance`} />
        </li>
      ))}
    </ul>
  )
}

/** How far along each project is, as reported on the project itself. */
export function ProjectProgressChart({ projects }: { projects: ProjectSummary[] }) {
  if (!projects.length) return <ChartEmpty height={200} message="No projects to show" />
  return (
    <ul className="divide-y divide-line-soft px-2">
      {projects.map((project) => (
        <li key={project.id} className="py-3 first:pt-1 last:pb-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-ui font-semibold text-ink">{project.name}</div>
              <div className="mt-0.5 truncate text-label text-ink-2">{project.location || 'Location not set'}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Badge tone={statusTone(project.status)}>{project.status}</Badge>
              <span className="tabular font-display text-title font-bold leading-none text-ink">{typeof project.progress === 'number' ? `${project.progress}%` : '—'}</span>
            </div>
          </div>
          <ProgressBar value={project.progress ?? 0} tone="gold" className="mt-2" label={`${project.name}: progress`} />
        </li>
      ))}
    </ul>
  )
}
