import { AlertTriangle, ClipboardCheck, Eye, FileWarning, HardHat, HeartPulse, ShieldCheck, Users } from 'lucide-react'
import type { MonthlyReport } from '../../lib/types'
import { KpiCard } from '../ui/kpi-card'
import { Badge } from '../ui/primitives'
import { ClosureList, MonthlyColumns, RankedBars, ReportCard, ScoreTrendChart } from './ReportCharts'
import { closedPercent, formatCount, latestScore, longMonth, monthRange, openObservationAge, plural, scoreLabel, scoreTone, shortMonth, unscoredMonths } from './report-format'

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

/** Phones show the tiles two to a row, so there they drop the corner icon to leave room for the label. */
const tile = 'max-sm:[&>div:first-child>span]:hidden'

export type ReportFigureKey = 'manpower' | 'safeManHours' | 'observations' | 'openObservations' | 'firstAid' | 'nearHits' | 'toolboxTalks' | 'ncr'

/**
 * The month's headline figures, related ones side by side: people and hours, observations raised and still
 * open, injuries and near hits, then toolbox talks and NCRs. `only` picks a few of them (the dashboard shows
 * the ones its site safety board does not already carry).
 */
export function ReportKpiRow({ report, only }: { report: MonthlyReport; only?: ReportFigureKey[] }) {
  const data = report.data
  const stats = data.statistics ?? {}
  const obs = data.observations?.month
  const age = openObservationAge(data)
  const manpowerSeries = data.manpowerTrend ?? []
  const tbtChange = lastChange(data.trainingTrend, (point) => point.tbtAttendees)
  const ncrTillDate = data.ncr?.tillDate
  const show = (key: ReportFigureKey) => !only || only.includes(key)
  return (
    <section aria-label={`Key figures for ${longMonth(report.month)}`} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {show('manpower') && typeof data.averageManpower === 'number' && (
        <KpiCard
          className={tile} label="Average manpower" value={data.averageManpower} icon={<Users size={18} />}
          trend={lastChange(manpowerSeries, (point) => point.averageManpower)}
          hint={data.daysWorked ? `${data.daysWorked} days worked` : undefined}
          sparkline={manpowerSeries.length > 1 ? manpowerSeries.map((point) => point.averageManpower) : undefined}
        />
      )}
      {show('safeManHours') && stats.safeManHours && (
        <KpiCard className={tile} label="Safe man-hours" value={stats.safeManHours.month} icon={<ShieldCheck size={18} />} hint={`${formatCount(stats.safeManHours.cumulative)} since start`} />
      )}
      {show('observations') && obs && (
        <KpiCard
          className={tile} label="Observations raised" value={obs.total} icon={<Eye size={18} />}
          progress={closedPercent(obs.closed, obs.total)} progressTone={closedPercent(obs.closed, obs.total) >= 90 ? 'success' : 'warning'}
          hint={`${formatCount(obs.closed)} closed (${closedPercent(obs.closed, obs.total)}%)`}
        />
      )}
      {show('openObservations') && obs && (
        <KpiCard
          className={tile} label="Open observations" value={obs.open} icon={<ClipboardCheck size={18} />} tone={age && age.older > 0 ? 'critical' : 'gold'}
          hint={obs.open === 0 ? 'Nothing open' : age ? (age.older === 0 ? 'All under 7 days old' : `${formatCount(age.older)} are 7 days or older`) : `${formatCount(data.observations?.tillDate?.open ?? obs.open)} open to date`}
        />
      )}
      {show('firstAid') && stats.firstAid && (
        <KpiCard
          className={tile} label="First-aid cases" value={stats.firstAid.month} icon={<HeartPulse size={18} />} tone={stats.firstAid.month > 0 ? 'warning' : 'gold'}
          hint={<>{formatCount(stats.firstAid.cumulative)} since start{stats.medicalTreatment ? <span className="hidden sm:inline">, {plural(stats.medicalTreatment.month, 'medical treatment case')}</span> : null}</>}
        />
      )}
      {show('nearHits') && stats.nearHits && (
        <KpiCard
          className={tile} label="Near hits" value={stats.nearHits.month} icon={<AlertTriangle size={18} />}
          hint={<>{formatCount(stats.nearHits.cumulative)} since start{stats.highPotential ? <span className="hidden sm:inline">, {formatCount(stats.highPotential.month)} high-potential</span> : null}</>}
        />
      )}
      {show('toolboxTalks') && stats.tbtAttendees && (
        <KpiCard
          className={tile} label="Toolbox talk attendance" value={stats.tbtAttendees.month} icon={<HardHat size={18} />} trend={tbtChange}
          hint={stats.tbtSessions ? plural(stats.tbtSessions.month, 'talk') : undefined}
        />
      )}
      {show('ncr') && data.ncr?.month && (
        <KpiCard
          className={tile} label="NCRs this month" value={data.ncr.month.total} icon={<FileWarning size={18} />} tone={data.ncr.month.open ? 'critical' : 'gold'}
          hint={ncrTillDate ? `${formatCount(ncrTillDate.total)} to date, ${ncrTillDate.open ? `${formatCount(ncrTillDate.open)} open` : 'all closed'}` : undefined}
        />
      )}
    </section>
  )
}

export function ManpowerCard({ report }: { report: MonthlyReport }) {
  const series = report.data.manpowerTrend ?? []
  return (
    <ReportCard
      title="Average manpower"
      subtitle={`Average workers on site each month, ${monthRange(series.map((point) => point.month))}`}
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
      subtitle={`Monthly score out of 100, ${monthRange(scored.map((point) => point.month))}`}
      action={latest ? <Badge tone={scoreTone(latest.score)}>{scoreLabel(latest)}</Badge> : undefined}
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
      {missing.length > 0 && <p className="px-2 pt-1 text-label text-ink-2">No score was reported for {missing.map((month) => longMonth(month)).join(', ')}.</p>}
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
      subtitle={`People reached each month, ${monthRange(series.map((point) => point.month))}. Each chart has its own scale.`}
      table={{
        columns: ['Month', ...shown.map((measure) => measure.label)],
        numeric: shown.map((_, index) => index + 1),
        rows: series.map((point) => [longMonth(point.month), ...shown.map((measure) => formatCount(point[measure.key]))]),
      }}
    >
      <div className="grid gap-4 md:grid-cols-3">
        {shown.map((measure) => {
          const points = series.filter((point) => typeof point[measure.key] === 'number')
          return (
            <div key={measure.key} className="min-w-0">
              <h4 className="px-2 text-label font-semibold text-ink">{measure.label}</h4>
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
      {!limit && none.length > 0 && <p className="max-w-[70ch] px-2 pt-3 text-label leading-relaxed text-ink-2">No observations: {none.map((item) => item.name).join(', ')}.</p>}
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
