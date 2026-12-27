import type { ReactNode } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { DashboardData, ProjectSummary } from '../../lib/types'
import { cn, priorityTone, statusTone, type Tone } from '../../lib/utils'
import { ChartEmpty, chartSeries, chartStatus } from '../ui/chart-kit'
import { Badge, SignMark } from '../ui/primitives'
import { ColumnChart, PartRing, RankedBars, ReportCard, type RankedItem } from './ReportCharts'
import {
  closedColor, gridProps, hoverTipClass, lineActiveDot, lineDot, lineTooltipProps, markText, openColor, progressColor, referenceLabelStyle, referenceLineProps,
  seriesColor, xAxisProps, yAxisProps, type MarkLabelProps,
} from './chart-props'
import { closedPercent, formatCount, formatDecimal, plural, shareText, spellMonth } from './report-format'

/* Charts drawn from the live registers: the sample-data dashboard, Analytics and Reports. Each comes as a bare
   chart and as a card with a Chart / Table switch. A count split into a few named parts is drawn as bars in one
   hue with the status sign shape beside each name; only a closed / in progress / open split is drawn as a ring.
   A card has a line under its title only for a period the title does not give. Pages leave out a card that has
   nothing to draw (see chart-data.ts); the empty states here are for the bare charts. */

const share = (part: number, whole: number) => (whole > 0 ? shareText(part, whole) : '—')

/** Monthly safety compliance against the target. The target is a dashed line in ink, never a series colour. */
export function SafetyTrendChart({ data, height = 260, target = 95 }: { data: DashboardData['safetyTrend']; height?: number; target?: number }) {
  if (!data.length) return <ChartEmpty height={height} message="No compliance scores yet" />
  const low = Math.min(target, ...data.map((point) => Number(point.score)))
  const floor = Math.max(0, Math.min(70, Math.floor((low - 5) / 10) * 10))
  const ticks = Array.from({ length: Math.round((100 - floor) / 10) + 1 }, (_, index) => floor + index * 10)
  const last = data.length - 1
  // The latest value is written above its point, or below it when the target line sits just above.
  const gap = target - Number(data[last].score)
  const labelBelow = gap >= 0 && gap <= (100 - floor) * 0.14
  return (
    <div style={{ height }} role="img" aria-label={`Safety compliance by month: ${data.map((point) => `${point.name} ${formatDecimal(Number(point.score))}%`).join(', ')}. The target is ${target}%.`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 22, right: 18, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="name" {...xAxisProps} padding={{ left: 12, right: 12 }} />
          <YAxis {...yAxisProps} domain={[floor, 100]} ticks={ticks} width={46} tickFormatter={(value) => `${value}%`} />
          <Tooltip {...lineTooltipProps} formatter={(value) => [`${formatDecimal(Number(value))}%`, 'Safety compliance']} labelFormatter={(label) => spellMonth(String(label))} />
          <ReferenceLine y={target} {...referenceLineProps} label={{ value: `Target ${target}%`, position: 'insideBottomLeft', ...referenceLabelStyle }} />
          <Area
            type="monotone"
            dataKey="score"
            stroke={seriesColor}
            strokeWidth={2}
            fill={seriesColor}
            fillOpacity={0.1}
            isAnimationActive={false}
            dot={lineDot(seriesColor)}
            activeDot={lineActiveDot(seriesColor)}
            label={(props: MarkLabelProps) => (props.index === last
              ? <text x={Number(props.x)} y={Number(props.y) + (labelBelow ? 21 : -12)} textAnchor="middle" {...markText}>{`${formatDecimal(Number(props.value))}%`}</text>
              : <g />)}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ComplianceTrendCard({ data, target = 95, height = 260, className }: { data: DashboardData['safetyTrend']; target?: number; height?: number; className?: string }) {
  return (
    <ReportCard
      title="Safety compliance by month"
      className={className}
      table={{
        columns: ['Month', 'Compliance', 'Lost-time injuries'],
        numeric: [1, 2],
        rows: data.map((point) => [spellMonth(point.name), `${formatDecimal(Number(point.score))}%`, formatCount(point.lostTime)]),
      }}
    >
      <SafetyTrendChart data={data} target={target} height={height} />
    </ReportCard>
  )
}

/** True when the attendance series is one point per month (a workspace) rather than one per day. */
const isMonthly = (data: DashboardData['manpower']) => data.length > 0 && data.every((point) => spellMonth(point.name) !== point.name)

/** Workers on site for each of the last few working days (or months, for a workspace). */
export function ManpowerChart({ data, height = 230 }: { data: DashboardData['manpower']; height?: number }) {
  return <ColumnChart data={data.map((point) => ({ label: point.name, value: point.count }))} valueLabel={isMonthly(data) ? 'Average workers on site' : 'Workers on site'} height={height} emptyMessage="No attendance recorded yet" />
}

export function AttendanceCard({ data, height = 240, action, className }: { data: DashboardData['manpower']; height?: number; action?: ReactNode; className?: string }) {
  const monthly = isMonthly(data)
  return (
    <ReportCard
      title={monthly ? 'Average workers on site by month' : 'Workers on site by day'}
      subtitle={monthly ? undefined : `Last ${plural(data.length, 'working day')}`}
      action={action}
      className={className}
      table={{ columns: [monthly ? 'Month' : 'Day', 'Workers on site'], numeric: [1], rows: data.map((point) => [monthly ? spellMonth(point.name) : point.name, formatCount(point.count)]) }}
    >
      <ManpowerChart data={data} height={height} />
    </ReportCard>
  )
}

/** A part with nothing in it keeps a grey ring, so a red or amber sign never sits beside a zero. */
const partTone = (count: number, tone: Tone): Tone => (count > 0 ? tone : 'neutral')

/** Records by risk rating, most serious first. */
export function RiskDistributionChart({ data }: { data: DashboardData['riskDistribution'] }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  if (!total) return <ChartEmpty height={200} message="No records with a risk rating yet" />
  return <RankedBars data={data.map((item) => ({ name: item.name, count: item.value, tone: partTone(item.value, priorityTone(item.name)) }))} unit="records" sort={false} share zeros />
}

export function RiskCard({ data, className }: { data: DashboardData['riskDistribution']; className?: string }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  return (
    <ReportCard
      title="Records by risk level"
      className={className}
      table={total ? { columns: ['Risk level', 'Records', 'Share'], numeric: [1, 2], rows: data.map((item) => [item.name, formatCount(item.value), share(item.value, total)]) } : undefined}
      bodyClassName="pt-4"
    >
      <RiskDistributionChart data={data} />
    </ReportCard>
  )
}

/** Permits to work at each step, in the order a permit moves through them. */
export function PermitActivityChart({ data }: { data: DashboardData['permitActivity'] }) {
  const total = data.reduce((sum, item) => sum + item.count, 0)
  if (!total) return <ChartEmpty height={200} message="No permits for this project yet" />
  return <RankedBars data={data.map((item) => ({ name: item.name, count: item.count, tone: statusTone(item.name) }))} unit="permits" sort={false} share zeros />
}

export function PermitStepsCard({ data, className }: { data: DashboardData['permitActivity']; className?: string }) {
  const total = data.reduce((sum, item) => sum + item.count, 0)
  return (
    <ReportCard
      title="Permits to work by step"
      className={className}
      table={total ? { columns: ['Step', 'Permits', 'Share'], numeric: [1, 2], rows: data.map((item) => [item.name, formatCount(item.count), share(item.count, total)]) } : undefined}
      bodyClassName="pt-4"
    >
      <PermitActivityChart data={data} />
    </ReportCard>
  )
}

const ncrOrder = ['Open', 'In progress', 'Closed']
const ncrColor: Record<string, string> = { Open: openColor, 'In progress': progressColor, Closed: closedColor }

/** Non-conformance reports by where they stand: a ring of open, in progress and closed, with the share closed in the middle. */
export function CorrectiveActionsChart({ data }: { data: DashboardData['correctiveActions'] }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  if (!total) return <ChartEmpty height={200} message="No non-conformance reports yet" />
  const rank = (name: string) => (ncrOrder.includes(name) ? ncrOrder.indexOf(name) : ncrOrder.length)
  const parts = [...data].sort((a, b) => rank(a.name) - rank(b.name)).map((item, index) => ({ name: item.name, value: item.value, color: ncrColor[item.name] ?? chartSeries[Math.min(chartSeries.length - 1, index + 3)] }))
  const closed = data.find((item) => item.name === 'Closed')?.value ?? 0
  const closedShare = closedPercent(closed, total)
  return (
    <PartRing
      parts={parts}
      unit={total === 1 ? 'report' : 'reports'}
      centerValue={`${closedShare}%`}
      centerLabel="closed"
      label={`Non-conformance reports: ${parts.map((part) => `${part.name} ${part.value}`).join(', ')}. ${closedShare}% closed.`}
    />
  )
}

export function NcrCard({ data, className }: { data: DashboardData['correctiveActions']; className?: string }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  const rank = (name: string) => (ncrOrder.includes(name) ? ncrOrder.indexOf(name) : ncrOrder.length)
  const rows = [...data].sort((a, b) => rank(a.name) - rank(b.name))
  return (
    <ReportCard
      title="Non-conformance reports"
      className={className}
      table={total ? { columns: ['Status', 'Reports', 'Share'], numeric: [1, 2], rows: rows.map((item) => [item.name, formatCount(item.value), share(item.value, total)]) } : undefined}
      bodyClassName="pt-4"
    >
      <CorrectiveActionsChart data={data} />
    </ReportCard>
  )
}

/** Incidents in the register: near misses, and every other kind together. */
function registerParts(stats: DashboardData['stats']): RankedItem[] {
  return [
    { name: 'Near misses', count: stats.nearMiss, tone: partTone(stats.nearMiss, 'warning') },
    { name: 'Other incidents', count: Math.max(0, stats.incidents - stats.nearMiss), tone: 'neutral' },
  ]
}

/** Lost-time injuries for each month of the monthly safety figures (a separate source from the incident register). */
function lostTimeByMonth(trend: DashboardData['safetyTrend']) {
  return trend.filter((point) => Number.isFinite(Number(point.lostTime))).map((point) => ({ label: point.name, value: Number(point.lostTime) }))
}

/**
 * Incidents from the register (near misses and the rest), and lost-time injuries month by month from the monthly
 * safety figures. The two come from different records, so they are shown side by side and never added together.
 */
export function IncidentCompositionChart({ stats, trend = [], showDaysWithoutLti = true }: { stats: DashboardData['stats']; trend?: DashboardData['safetyTrend']; showDaysWithoutLti?: boolean }) {
  const months = lostTimeByMonth(trend)
  const lostTime = months.reduce((sum, point) => sum + point.value, 0)
  if (!stats.incidents && !lostTime) return <ChartEmpty height={200} message="No incidents recorded for this project yet" />
  return (
    <div className="space-y-4">
      {stats.incidents > 0
        ? <RankedBars data={registerParts(stats)} unit="incidents" sort={false} share zeros />
        : <p className="px-2 text-ui text-ink-2">No incidents in the register.</p>}
      {months.length > 0 && (
        <section aria-label="Lost-time injuries by month" className="border-t border-line-soft pt-3">
          <h4 className="px-2 text-label font-semibold text-ink">Lost-time injuries by month</h4>
          <p className="px-2 text-label text-ink-3">{lostTime ? `${plural(lostTime, 'lost-time injury', 'lost-time injuries')} in ${plural(months.length, 'month')} of safety figures` : `None in ${plural(months.length, 'month')} of safety figures`}</p>
          {lostTime > 0 && <ColumnChart data={months} valueLabel="Lost-time injuries" height={150} />}
        </section>
      )}
      {showDaysWithoutLti && stats.daysSinceLti != null && <p className="px-2"><Badge tone="success">{plural(stats.daysSinceLti, 'day')} without a lost-time injury</Badge></p>}
    </div>
  )
}

export function IncidentCard({ stats, trend = [], className, showDaysWithoutLti = true }: { stats: DashboardData['stats']; trend?: DashboardData['safetyTrend']; className?: string; showDaysWithoutLti?: boolean }) {
  const parts = registerParts(stats)
  const months = lostTimeByMonth(trend)
  const hasAny = stats.incidents > 0 || months.some((point) => point.value > 0)
  return (
    <ReportCard
      title="Incidents"
      className={className}
      table={hasAny ? {
        columns: ['Measure', 'Count', 'Share'],
        numeric: [1, 2],
        rows: [
          ...parts.map((part) => [part.name, formatCount(part.count), share(part.count, stats.incidents)]),
          ...months.map((point) => [`Lost-time injuries, ${spellMonth(point.label)}`, formatCount(point.value), '']),
        ],
      } : undefined}
      bodyClassName="pt-4"
    >
      <IncidentCompositionChart stats={stats} trend={trend} showDaysWithoutLti={showDaysWithoutLti} />
    </ReportCard>
  )
}

const complianceTone = (compliance: number): Tone => (compliance >= 90 ? 'success' : compliance >= 75 ? 'warning' : 'critical')
const statusFill: Partial<Record<Tone, string>> = { success: chartStatus.good, warning: chartStatus.warning, critical: chartStatus.critical }

/** One row of a meter list: a name with a line of detail, a bar against its own whole, and the figure. */
function MeterRow({ name, detail, value, tone, tip }: { name: string; detail?: string; value: number; tone: Tone; tip: string }) {
  return (
    <li className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-2.5 first:pt-1 last:pb-1 @md:grid-cols-[minmax(0,40%)_minmax(0,1fr)_4.5rem]">
      <div className="min-w-0">
        <div className="truncate text-ui font-semibold text-ink">{name}</div>
        {detail && <div className="mt-0.5 truncate text-label text-ink-2">{detail}</div>}
      </div>
      <div className="relative col-span-2 row-start-2 h-2 rounded-[4px] bg-[var(--chart-track)] @md:col-span-1 @md:row-start-auto">
        <div className="h-full rounded-[4px] transition-[filter] duration-150 group-hover:brightness-110" style={{ width: `${Math.max(1, Math.min(100, value))}%`, background: statusFill[tone] ?? seriesColor }} aria-hidden="true" />
        <span className={hoverTipClass} aria-hidden="true">
          <span className="tabular block text-ui font-bold text-ink">{value}%</span>
          <span className="block text-label text-ink-2">{tip}</span>
        </span>
      </div>
      <span className="col-start-2 row-start-1 inline-flex items-center justify-end gap-1.5 text-ui font-semibold text-ink @md:col-start-auto @md:row-start-auto">
        <SignMark tone={tone} />
        <span className="tabular">{value}%</span>
      </span>
    </li>
  )
}

/** Each contractor's compliance score, with the number of workers they have on the project. */
export function ContractorPerformanceList({ data }: { data: DashboardData['contractorPerformance'] }) {
  if (!data.length) return <ChartEmpty height={200} message="No contractors registered" />
  return (
    <ul className="@container divide-y divide-line-soft px-2">
      {data.map((contractor) => (
        <MeterRow
          key={contractor.name}
          name={contractor.name}
          detail={[plural(contractor.workers, 'worker'), contractor.status].filter(Boolean).join(', ')}
          value={contractor.compliance}
          tone={complianceTone(contractor.compliance)}
          tip={`${contractor.name}: compliance`}
        />
      ))}
    </ul>
  )
}

export function ContractorCard({ data, className }: { data: DashboardData['contractorPerformance']; className?: string }) {
  return (
    <ReportCard
      title="Contractor compliance"
      className={className}
      table={data.length ? { columns: ['Contractor', 'Workers', 'Compliance', 'Status'], numeric: [1, 2], rows: data.map((item) => [item.name, formatCount(item.workers), `${item.compliance}%`, item.status]) } : undefined}
    >
      <ContractorPerformanceList data={data} />
    </ReportCard>
  )
}

/** How far along each project is, as reported on the project itself. */
export function ProjectProgressChart({ projects }: { projects: ProjectSummary[] }) {
  if (!projects.length) return <ChartEmpty height={200} message="No projects to show" />
  return (
    <ul className="@container divide-y divide-line-soft px-2">
      {projects.map((project) => (
        <li key={project.id} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-2.5 first:pt-1 last:pb-1 @md:grid-cols-[minmax(0,40%)_minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <div className="truncate text-ui font-semibold text-ink">{project.name}</div>
            <div className="mt-0.5 truncate text-label text-ink-2">{project.location || 'Location not set'}</div>
          </div>
          <div className="relative col-span-2 row-start-2 h-2 rounded-[4px] bg-[var(--chart-track)] @md:col-span-1 @md:row-start-auto">
            <div className="h-full rounded-[4px]" style={{ width: `${Math.max(0, Math.min(100, project.progress ?? 0))}%`, background: seriesColor }} aria-hidden="true" />
          </div>
          <div className="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-3 @md:col-start-auto @md:row-start-auto">
            <Badge tone={statusTone(project.status)}>{project.status}</Badge>
            <span className={cn('tabular w-12 text-right font-display text-title font-bold leading-none', typeof project.progress === 'number' ? 'text-ink' : 'text-ink-3')}>{typeof project.progress === 'number' ? `${project.progress}%` : '—'}</span>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function ProjectProgressCard({ projects, className }: { projects: ProjectSummary[]; className?: string }) {
  return (
    <ReportCard
      title="Project delivery progress"
      className={className}
      table={projects.length ? { columns: ['Project', 'Location', 'Status', 'Progress'], numeric: [3], rows: projects.map((project) => [project.name, project.location || '—', project.status, typeof project.progress === 'number' ? `${project.progress}%` : '—']) } : undefined}
    >
      <ProjectProgressChart projects={projects} />
    </ReportCard>
  )
}
