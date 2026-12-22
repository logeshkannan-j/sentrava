import { AlertTriangle, ClipboardCheck, Eye, FileWarning, HardHat, HeartPulse, ShieldCheck, Users } from 'lucide-react'
import type { MonthlyReport } from '../../lib/types'
import { KpiCard } from '../ui/kpi-card'
import { Badge } from '../ui/primitives'
import { ClosureList, MonthlyColumns, RankedBars, ReportCard, ScoreTrendChart } from './ReportCharts'
import { closedPercent, formatCount, latestScore, longMonth, monthRange, shortMonth, unscoredMonths } from './report-format'

/* Building blocks shared by the dashboard and the Monthly Safety Report page. They only show what the
   report contains: a missing figure is left out, never replaced with a guess. */

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

/** Change between the last two points of a monthly series, with the earlier month's name. */
function lastChange<T extends { month: string }>(series: T[] | undefined, value: (point: T) => number | undefined) {
  if (!series || series.length < 2) return undefined
  const current = value(series[series.length - 1])
  const previous = value(series[series.length - 2])
  if (typeof current !== 'number' || typeof previous !== 'number') return undefined
  return { value: current - previous, label: `vs ${shortMonth(series[series.length - 2].month)}` }
}

/** Phones show the tiles two to a row, so there they get less padding and drop the corner icon to leave room for the label. */
const tile = 'p-3 sm:p-4 max-sm:[&>div:first-child>span]:hidden'

/** Eight headline tiles for the month. */
export function ReportKpiRow({ report }: { report: MonthlyReport }) {
  const data = report.data
  const stats = data.statistics ?? {}
  const obs = data.observations?.month
  const under7 = data.observations?.openAgeing?.find((bucket) => /under 7|< ?7/i.test(bucket.label))?.count
  const manpowerSeries = data.manpowerTrend ?? []
  const tbtChange = lastChange(data.trainingTrend, (point) => point.tbtAttendees)
  const ncrTillDate = data.ncr?.tillDate
  return (
    <section aria-label={`Key figures for ${longMonth(report.month)}`} className="grid grid-cols-2 gap-2.5 sm:gap-3.5 xl:grid-cols-4">
      {typeof data.averageManpower === 'number' && (
        <KpiCard
          className={tile} label="Average manpower" value={data.averageManpower} icon={<Users size={17} />} tone="info"
          trend={lastChange(manpowerSeries, (point) => point.averageManpower)}
          hint={data.daysWorked ? `${data.daysWorked} days worked` : undefined}
          sparkline={manpowerSeries.length > 1 ? manpowerSeries.map((point) => point.averageManpower) : undefined}
        />
      )}
      {stats.safeManHours && (
        <KpiCard className={tile} label="Safe man-hours" value={stats.safeManHours.month} icon={<ShieldCheck size={17} />} tone="success" hint={`${formatCount(stats.safeManHours.cumulative)} since start`} />
      )}
      {obs && (
        <KpiCard
          className={tile} label="Observations raised" value={obs.total} icon={<Eye size={17} />} tone="gold"
          progress={closedPercent(obs.closed, obs.total)} progressTone={closedPercent(obs.closed, obs.total) >= 90 ? 'success' : 'warning'}
          hint={`${closedPercent(obs.closed, obs.total)}% closed · ${formatCount(obs.closed)}`}
        />
      )}
      {obs && (
        <KpiCard
          className={tile} label="Open observations" value={obs.open} icon={<ClipboardCheck size={17} />} tone="warning"
          hint={obs.open === 0 ? 'Nothing open' : under7 === obs.open ? 'All under 7 days old' : `${formatCount(data.observations?.tillDate?.open ?? obs.open)} open to date`}
        />
      )}
      {stats.firstAid && (
        <KpiCard
          className={tile} label="First-aid cases" value={stats.firstAid.month} icon={<HeartPulse size={17} />} tone="violet"
          hint={<>{formatCount(stats.firstAid.cumulative)} since start{stats.medicalTreatment ? <span className="hidden sm:inline"> · {formatCount(stats.medicalTreatment.month)} medical treatment case{stats.medicalTreatment.month === 1 ? '' : 's'}</span> : null}</>}
        />
      )}
      {stats.nearHits && (
        <KpiCard
          className={tile} label="Near hits" value={stats.nearHits.month} icon={<AlertTriangle size={17} />} tone="info"
          hint={<>{formatCount(stats.nearHits.cumulative)} since start{stats.highPotential ? <span className="hidden sm:inline"> · {formatCount(stats.highPotential.month)} high-potential</span> : null}</>}
        />
      )}
      {stats.tbtAttendees && (
        <KpiCard
          className={tile} label="Toolbox talk attendance" value={stats.tbtAttendees.month} icon={<HardHat size={17} />} tone="gold" trend={tbtChange}
          hint={stats.tbtSessions ? `${formatCount(stats.tbtSessions.month)} talks` : undefined}
        />
      )}
      {data.ncr?.month && (
        <KpiCard
          className={tile} label="NCRs this month" value={data.ncr.month.total} icon={<FileWarning size={17} />} tone={data.ncr.month.open ? 'critical' : 'success'}
          hint={ncrTillDate ? `${formatCount(ncrTillDate.total)} to date · ${ncrTillDate.open ? `${formatCount(ncrTillDate.open)} open` : 'all closed'}` : undefined}
        />
      )}
    </section>
  )
}

export function ManpowerCard({ report }: { report: MonthlyReport }) {
  const series = report.data.manpowerTrend ?? []
  const last = series[series.length - 1]
  return (
    <ReportCard
      title="Average manpower"
      subtitle={`Average workers on site each month · ${monthRange(series.map((point) => point.month))}`}
      action={last ? <Badge tone="info">{formatCount(last.averageManpower)} in {shortMonth(last.month)}</Badge> : undefined}
      table={{
        columns: ['Month', 'Average manpower', 'Days worked'],
        numeric: [1, 2],
        rows: series.map((point) => [longMonth(point.month), formatCount(point.averageManpower), point.daysWorked ?? '—']),
      }}
    >
      <MonthlyColumns data={series.map((point) => ({ month: point.month, value: point.averageManpower, detail: point.daysWorked ? `${point.daysWorked} days worked` : undefined }))} valueLabel="Average manpower" height={230} />
    </ReportCard>
  )
}

export function ScoreCard({ report, className }: { report: MonthlyReport; className?: string }) {
  const data = report.data
  const latest = latestScore(data)
  const missing = unscoredMonths(data)
  const scored = (data.scoreTrend ?? []).filter((point) => typeof point.score === 'number')
  return (
    <ReportCard
      title="Site safety score"
      className={className}
      subtitle={`Monthly score out of 100 · ${monthRange(scored.map((point) => point.month))}`}
      action={latest ? <Badge tone={latest.score >= 81 ? 'success' : latest.score >= 71 ? 'gold' : 'critical'}>{latest.score}{latest.band ? ` · ${latest.band}` : ''}</Badge> : undefined}
      table={{
        columns: ['Month', 'Score', 'Rating'],
        numeric: [1],
        rows: (data.scoreTrend ?? []).map((point) => [
          longMonth(point.month),
          typeof point.score === 'number' ? point.score : 'Not reported',
          typeof point.score === 'number' ? data.scoreBands?.find((band) => point.score! >= band.min && point.score! <= band.max)?.label ?? '—' : '—',
        ]),
      }}
    >
      <ScoreTrendChart data={data.scoreTrend ?? []} bands={data.scoreBands} height={214} />
      {missing.length > 0 && <p className="px-2 pt-1 text-[10.5px] text-ink-3">{missing.map((month) => longMonth(month)).join(', ')}: score not reported.</p>}
    </ReportCard>
  )
}

export function TrainingCard({ report }: { report: MonthlyReport }) {
  const series = report.data.trainingTrend ?? []
  const measures: Array<{ key: 'inducted' | 'tbtAttendees' | 'jobSpecific'; label: string }> = [
    { key: 'inducted', label: 'Workers inducted' },
    { key: 'tbtAttendees', label: 'Toolbox talk attendees' },
    { key: 'jobSpecific', label: 'Job-specific training' },
  ]
  const shown = measures.filter((measure) => series.some((point) => typeof point[measure.key] === 'number'))
  return (
    <ReportCard
      title="Training and toolbox talks"
      subtitle={`People reached each month, one chart per measure (their scales differ) · ${monthRange(series.map((point) => point.month))}`}
      table={{
        columns: ['Month', ...shown.map((measure) => measure.label)],
        numeric: shown.map((_, index) => index + 1),
        rows: series.map((point) => [longMonth(point.month), ...shown.map((measure) => formatCount(point[measure.key]))]),
      }}
    >
      <div className="grid gap-3 md:grid-cols-3">
        {shown.map((measure) => {
          const points = series.filter((point) => typeof point[measure.key] === 'number')
          return (
            <div key={measure.key} className="min-w-0">
              <div className="px-2 text-[11px] font-bold text-ink-2">{measure.label}</div>
              <MonthlyColumns data={points.map((point) => ({ month: point.month, value: point[measure.key] as number }))} valueLabel={measure.label} height={170} />
            </div>
          )
        })}
      </div>
    </ReportCard>
  )
}

export function HazardCard({ report, limit }: { report: MonthlyReport; limit?: number }) {
  const hazards = report.data.observations?.byHazard ?? []
  const total = hazards.reduce((sum, item) => sum + item.count, 0)
  const none = hazards.filter((item) => item.count === 0)
  return (
    <ReportCard
      title="Observations by hazard"
      subtitle={`${formatCount(total)} observations in ${longMonth(report.month)}, largest first`}
      table={{
        columns: ['Hazard', 'Observations', 'Share'],
        numeric: [1, 2],
        rows: [...hazards].sort((a, b) => b.count - a.count).map((item) => [item.name, formatCount(item.count), total ? `${pct(item.count, total)}%` : '—']),
      }}
      bodyClassName="pt-2"
    >
      <RankedBars data={hazards} keepLast="Others" limit={limit} />
      {!limit && none.length > 0 && <p className="px-2 pt-2 text-[10.5px] leading-relaxed text-ink-3">No observations: {none.map((item) => item.name).join(', ')}.</p>}
    </ReportCard>
  )
}

export function StaffCard({ report }: { report: MonthlyReport }) {
  const staff = report.data.observations?.byStaff ?? []
  return (
    <ReportCard
      title="Observations by staff"
      subtitle="Raised by each safety staff member, closed and still open"
      table={{
        columns: ['Staff', 'Raised', 'Closed', 'Open', 'Closed %'],
        numeric: [1, 2, 3, 4],
        rows: [...staff].sort((a, b) => b.raised - a.raised).map((row) => [row.name, formatCount(row.raised), formatCount(row.closed), formatCount(row.open), `${closedPercent(row.closed, row.raised)}%`]),
      }}
      bodyClassName="pt-2"
    >
      <ClosureList rows={staff.map((row) => ({ name: row.name, closed: row.closed, open: row.open }))} />
    </ReportCard>
  )
}

export function CauseCard({ report }: { report: MonthlyReport }) {
  const causes = report.data.observations?.byCause ?? []
  const total = causes.reduce((sum, row) => sum + row.open + row.closed, 0)
  return (
    <ReportCard
      title="Root causes"
      subtitle="System cause behind each observation, closed and still open"
      table={{
        columns: ['Cause', 'Total', 'Closed', 'Open', 'Share'],
        numeric: [1, 2, 3, 4],
        rows: [...causes].sort((a, b) => (b.open + b.closed) - (a.open + a.closed)).map((row) => [row.name, formatCount(row.open + row.closed), formatCount(row.closed), formatCount(row.open), total ? `${pct(row.open + row.closed, total)}%` : '—']),
      }}
      bodyClassName="pt-2"
    >
      <ClosureList rows={causes.map((row) => ({ name: row.name, closed: row.closed, open: row.open }))} totalLabel="Total" />
    </ReportCard>
  )
}
