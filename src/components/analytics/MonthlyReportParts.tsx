import type { MonthlyReport } from '../../lib/types'
import { cn } from '../../lib/utils'
import { Badge } from '../ui/primitives'
import { ClosureList, MonthlyColumns, RankedBars, ReportCard, ScoreTrendChart } from './ReportCharts'
import { closedPercent, formatCount, latestScore, longMonth, monthRange, scoreLabel, scoreTone, unscoredMonths } from './report-format'

/* Chart cards shared by the dashboard and the Monthly Safety Report page. They only show what the report
   contains: a missing figure is left out, never replaced with a guess. The month's headline figures are built
   in kpi-items.ts and shown in one KpiStrip.

   A card's line under its title gives only what the title cannot: the months a trend covers, or (with `showMonth`,
   for the dashboard) the month a breakdown belongs to. On the report page the page title already names the month. */

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

export function ManpowerCard({ report, className, height = 230 }: { report: MonthlyReport; className?: string; height?: number }) {
  const series = report.data.manpowerTrend ?? []
  return (
    <ReportCard
      title="Average manpower"
      subtitle={monthRange(series.map((point) => point.month))}
      className={className}
      table={{
        columns: ['Month', 'Average manpower', 'Days worked'],
        numeric: [1, 2],
        rows: series.map((point) => [longMonth(point.month), formatCount(point.averageManpower), point.daysWorked ?? '—']),
      }}
    >
      <MonthlyColumns data={series.map((point) => ({ month: point.month, value: point.averageManpower, detail: point.daysWorked ? `${point.daysWorked} days worked` : undefined }))} valueLabel="Average manpower" height={height} />
    </ReportCard>
  )
}

/**
 * The monthly score on the report's scale. With `details` it also lists this month's deductions and the
 * rating scale, so the report page needs no separate "score details" box. `summary={false}` leaves out the
 * latest score's tag and the line about unscored months, for the dashboard, whose score tile says both.
 */
export function ScoreCard({ report, className, details = false, summary = true, height = 214 }: { report: MonthlyReport; className?: string; details?: boolean; summary?: boolean; height?: number }) {
  const data = report.data
  const latest = latestScore(data)
  const missing = unscoredMonths(data)
  const scored = (data.scoreTrend ?? []).filter((point) => typeof point.score === 'number')
  const deductions = data.negativeScores ?? []
  const bands = [...(data.scoreBands ?? [])].sort((a, b) => a.min - b.min)
  const showDetails = details && (deductions.length > 0 || bands.length > 0)
  return (
    <ReportCard
      title="Site safety score"
      className={className}
      subtitle={`Out of 100, ${monthRange(scored.map((point) => point.month))}`}
      action={summary && latest ? <Badge tone={scoreTone(latest.score)}>{scoreLabel(latest)}</Badge> : undefined}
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
      <ScoreTrendChart data={data.scoreTrend ?? []} bands={data.scoreBands} height={height} />
      {summary && missing.length > 0 && <p className="px-2 pt-1 text-label text-ink-2">No score was reported for {missing.map((month) => longMonth(month)).join(', ')}.</p>}
      {showDetails && (
        <div className="mx-2 mt-3 space-y-3 border-t border-line-soft pt-3">
          {deductions.length > 0 && (
            <div>
              <h4 className="text-label font-semibold text-ink-2">Points taken off in {longMonth(report.month)}</h4>
              <ul className="mt-1.5 space-y-1">
                {deductions.map((item) => (
                  <li key={item.label} className="flex items-baseline justify-between gap-3 text-ui">
                    <span className="min-w-0 text-ink">{item.label} <span className="tabular text-label text-ink-3">({formatCount(item.count)} × {item.weight})</span></span>
                    <span className="tabular shrink-0 font-semibold text-ink">{formatCount(item.points)}</span>
                  </li>
                ))}
                {typeof data.negativeScoreTotal === 'number' && deductions.length > 1 && (
                  <li className="flex items-baseline justify-between gap-3 border-t border-line-soft pt-1 text-ui font-semibold text-ink">
                    <span>Total</span><span className="tabular">{formatCount(data.negativeScoreTotal)}</span>
                  </li>
                )}
              </ul>
            </div>
          )}
          {bands.length > 0 && (
            <p className="text-label leading-relaxed text-ink-2">
              <span className="font-semibold">Rating scale: </span>
              {bands.map((band, index) => (
                <span key={band.label}>
                  <span className={cn(latest?.band === band.label && 'font-semibold text-ink')}>{band.label} {band.min}–{band.max}{latest?.band === band.label ? ' (latest)' : ''}</span>
                  {index < bands.length - 1 ? ', ' : '.'}
                </span>
              ))}
            </p>
          )}
        </div>
      )}
    </ReportCard>
  )
}

/** The three training measures as small multiples: one column chart each, side by side, each on its own scale. */
export function TrainingCard({ report, className, height = 170 }: { report: MonthlyReport; className?: string; height?: number }) {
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
      subtitle={monthRange(series.map((point) => point.month))}
      className={className}
      table={{
        columns: ['Month', ...shown.map((measure) => measure.label)],
        numeric: shown.map((_, index) => index + 1),
        rows: series.map((point) => [longMonth(point.month), ...shown.map((measure) => formatCount(point[measure.key]))]),
      }}
    >
      <div className={cn('grid gap-x-4 gap-y-5', shown.length === 3 ? 'md:grid-cols-3' : shown.length === 2 ? 'md:grid-cols-2' : '')}>
        {shown.map((measure) => {
          const points = series.filter((point) => typeof point[measure.key] === 'number')
          return (
            <div key={measure.key} className="min-w-0">
              <h4 className="px-2 text-label font-semibold text-ink">{measure.label}</h4>
              <MonthlyColumns data={points.map((point) => ({ month: point.month, value: point[measure.key] as number }))} valueLabel={measure.label} height={height} />
            </div>
          )
        })}
      </div>
    </ReportCard>
  )
}

export function HazardCard({ report, limit, showMonth = false, className }: { report: MonthlyReport; limit?: number; showMonth?: boolean; className?: string }) {
  const hazards = report.data.observations?.byHazard ?? []
  const total = hazards.reduce((sum, item) => sum + item.count, 0)
  const none = hazards.filter((item) => item.count === 0)
  return (
    <ReportCard
      title="Observations by hazard"
      subtitle={showMonth ? longMonth(report.month) : undefined}
      className={className}
      table={{
        columns: ['Hazard', 'Observations', 'Share'],
        numeric: [1, 2],
        rows: [...hazards].sort((a, b) => b.count - a.count).map((item) => [item.name, formatCount(item.count), total ? `${pct(item.count, total)}%` : '—']),
      }}
      bodyClassName="pt-3"
    >
      <RankedBars data={hazards} keepLast="Others" limit={limit} />
      {!limit && none.length > 0 && <p className="max-w-[70ch] px-2 pt-3 text-label leading-relaxed text-ink-2">No observations: {none.map((item) => item.name).join(', ')}.</p>}
    </ReportCard>
  )
}

export function StaffCard({ report, showMonth = false, className }: { report: MonthlyReport; showMonth?: boolean; className?: string }) {
  const staff = report.data.observations?.byStaff ?? []
  return (
    <ReportCard
      title="Observations by staff"
      subtitle={showMonth ? longMonth(report.month) : undefined}
      className={className}
      table={{
        columns: ['Staff', 'Raised', 'Closed', 'Open', 'Closed %'],
        numeric: [1, 2, 3, 4],
        rows: [...staff].sort((a, b) => b.raised - a.raised).map((row) => [row.name, formatCount(row.raised), formatCount(row.closed), formatCount(row.open), `${closedPercent(row.closed, row.raised)}%`]),
      }}
      bodyClassName="pt-3"
    >
      <ClosureList rows={staff.map((row) => ({ name: row.name, closed: row.closed, open: row.open }))} />
    </ReportCard>
  )
}

export function CauseCard({ report, showMonth = false, className }: { report: MonthlyReport; showMonth?: boolean; className?: string }) {
  const causes = report.data.observations?.byCause ?? []
  const total = causes.reduce((sum, row) => sum + row.open + row.closed, 0)
  return (
    <ReportCard
      title="Observations by root cause"
      subtitle={showMonth ? longMonth(report.month) : undefined}
      className={className}
      table={{
        columns: ['Cause', 'Total', 'Closed', 'Open', 'Share'],
        numeric: [1, 2, 3, 4],
        rows: [...causes].sort((a, b) => (b.open + b.closed) - (a.open + a.closed)).map((row) => [row.name, formatCount(row.open + row.closed), formatCount(row.closed), formatCount(row.open), total ? `${pct(row.open + row.closed, total)}%` : '—']),
      }}
      bodyClassName="pt-3"
    >
      <ClosureList rows={causes.map((row) => ({ name: row.name, closed: row.closed, open: row.open }))} totalLabel="Total" />
    </ReportCard>
  )
}
