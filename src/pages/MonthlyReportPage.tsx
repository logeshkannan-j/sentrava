import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarCheck, CheckCircle2, FileText, Footprints, HeartPulse, MapPin, Printer, RefreshCw, ShieldAlert, UserRound } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { getMonthlyReports } from '../lib/api'
import type { MonthlyReportData } from '../lib/types'
import { cn, formatDate, formatDateTime } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { ChartCard } from '../components/ui/chart-kit'
import { EmptyState, ErrorState, KpiSkeleton, Skeleton } from '../components/ui/states'
import { DataTable } from '../components/analytics/ReportCharts'
import { CauseCard, HazardCard, ManpowerCard, ReportKpiRow, ScoreCard, StaffCard, TrainingCard } from '../components/analytics/MonthlyReportParts'
import { closedPercent, formatCount, latestScore, longMonth, reportHas, unscoredMonths } from '../components/analytics/report-format'

type StatKey = keyof NonNullable<MonthlyReportData['statistics']>

/** Shown in "Injuries and near hits", so the work-hours and training table leaves them out. */
const INJURY_KEYS: StatKey[] = ['firstAid', 'medicalTreatment', 'nearHits', 'highPotential', 'permanentDisability', 'fatality']

const STATISTIC_ROWS: Array<[StatKey, string]> = [
  ['manDays', 'Man-days'], ['manHours', 'Man-hours'], ['safeManHours', 'Safe man-hours'],
  ['inductionSessions', 'Induction sessions'], ['inductionAttendees', 'Workers inducted'],
  ['tbtSessions', 'Toolbox talks'], ['tbtAttendees', 'Toolbox talk attendees'],
  ['trainingSessions', 'Training sessions'], ['trainingAttendees', 'Training attendees'],
  ['nearHits', 'Near hits'], ['firstAid', 'First-aid injuries'], ['medicalTreatment', 'Medical treatment cases'],
  ['highPotential', 'High-potential near hits'], ['permanentDisability', 'Permanent disability'], ['fatality', 'Fatalities'],
]

export function MonthlyReportPage() {
  const { projectId, projects } = useApp()
  const query = useQuery({ queryKey: ['monthly-reports', projectId], queryFn: ({ signal }) => getMonthlyReports(signal) })
  const [month, setMonth] = useState<string>('')
  const reports = query.data?.reports ?? []
  const report = reports.find((item) => item.month === month) ?? reports[0]

  if (query.isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-20 w-full rounded-2xl" />
        <KpiSkeleton count={8} />
        <div className="grid gap-4 xl:grid-cols-2">{[0, 1].map((index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-40" /><Skeleton className="mt-4 h-[220px] w-full rounded-xl" /></div>)}</div>
      </div>
    )
  }
  if (query.isError) {
    return <div className="surface mx-auto mt-8 max-w-xl p-6"><ErrorState message={(query.error as Error)?.message ?? 'Monthly reports could not be loaded.'} onRetry={() => { void query.refetch() }} /></div>
  }
  if (!report) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Overview · Monthly safety report" title="Monthly Safety Report" />
        <div className="surface p-8">
          <EmptyState
            icon={<FileText size={22} />}
            title="No monthly report in this scope"
            description="The month's safety report appears here once your administrator adds it for this project."
          />
        </div>
      </div>
    )
  }

  const project = projects.find((item) => item.id === report.projectId)
  const data = report.data
  const obs = data.observations
  const stats = data.statistics ?? {}
  const statisticRows = STATISTIC_ROWS.filter(([key]) => stats[key] && !INJURY_KEYS.includes(key))
  const score = latestScore(data)
  const missingScores = unscoredMonths(data)
  const walkMissing = (data.walkThroughs ?? []).filter((walk) => !walk.date).length
  const people = [
    data.projectInCharge && { label: 'Project in-charge', value: data.projectInCharge },
    data.safetyInCharge && { label: 'Safety in-charge', value: data.safetyInCharge },
  ].filter(Boolean) as Array<{ label: string; value: string }>

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`Overview · Monthly safety report${project ? ` · ${project.name}` : ''}`}
        title={`Safety performance · ${longMonth(report.month)}`}
        description={report.title || undefined}
        actions={(
          <>
            {reports.length > 1 && (
              <label className="flex items-center gap-2 text-[11px] font-semibold text-ink-2">
                <span className="hidden sm:inline">Month</span>
                <select value={report.month} onChange={(event) => setMonth(event.target.value)} className="field h-8 py-0 text-[12px]" aria-label="Report month">
                  {reports.map((item) => <option key={`${item.projectId}-${item.month}`} value={item.month}>{longMonth(item.month)}</option>)}
                </select>
              </label>
            )}
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={query.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void query.refetch() }} title="Load the latest copy of this report again">Reload report</Button>
            <Button variant="secondary" size="sm" icon={<Printer size={13} />} onClick={() => window.print()}>Print or save PDF</Button>
          </>
        )}
      >
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-ink-2">
          {project?.location && <span className="inline-flex items-center gap-1.5"><MapPin size={13} className="text-gold" />{project.location}</span>}
          {people.map((person) => <span key={person.label} className="inline-flex items-center gap-1.5"><UserRound size={13} className="text-gold" />{person.label}: <span className="font-semibold text-ink">{person.value}</span></span>)}
          {typeof data.daysWorked === 'number' && <span className="inline-flex items-center gap-1.5"><CalendarCheck size={13} className="text-gold" />{data.daysWorked} days worked</span>}
        </div>
      </PageHeader>

      <ReportKpiRow report={report} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {statisticRows.length > 0 && (
          <ChartCard title="Work hours and training" subtitle="This month and since the project started" bodyClassName="px-0 pb-1 pt-1 sm:px-0" className="xl:row-span-2">
            <DataTable
              table={{
                columns: ['Measure', longMonth(report.month), 'Since start'],
                numeric: [1, 2],
                rows: statisticRows.map(([key, label]) => [label, formatCount(stats[key]?.month), formatCount(stats[key]?.cumulative)]),
              }}
            />
          </ChartCard>
        )}
        {reportHas.manpower(report) && <ManpowerCard report={report} />}
        {reportHas.score(report) && <ScoreCard report={report} />}
      </div>

      {reportHas.training(report) && <TrainingCard report={report} />}

      {obs && (
        <section aria-label="Observations" className="space-y-4">
          <h2 className="eyebrow">Observations</h2>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            <TallyTile title={longMonth(report.month)} tally={obs.month} />
            <TallyTile title="Since start" tally={obs.tillDate} />
            <div className="surface p-4">
              <div className="text-[11.5px] font-semibold text-ink-2">Open observations by age</div>
              <ul className="mt-2.5 space-y-1.5">
                {(obs.openAgeing ?? []).map((bucket) => (
                  <li key={bucket.label} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="text-ink-2">{bucket.label}</span>
                    <span className={cn('font-mono font-bold tabular-nums', bucket.count ? 'text-ink' : 'text-ink-3')}>{formatCount(bucket.count)}</span>
                  </li>
                ))}
                {!obs.openAgeing?.length && <li className="text-[12px] text-ink-3">Not in this report</li>}
              </ul>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {reportHas.hazards(report) && <HazardCard report={report} />}
            <div className="grid min-w-0 grid-cols-1 gap-4">
              {reportHas.staff(report) && <StaffCard report={report} />}
              {reportHas.causes(report) && <CauseCard report={report} />}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {Boolean(obs.byContractor?.length) && (
              <ChartCard title="By contractor" subtitle="Observations raised against each contractor" bodyClassName="px-0 pb-1 pt-1 sm:px-0">
                <StickyTable
                  columns={['Contractor', 'Raised', 'Closed', 'Open', 'Closed %']}
                  rows={(obs.byContractor ?? []).map((row) => [row.name, formatCount(row.total), formatCount(row.closed), formatCount(row.open), `${closedPercent(row.closed, row.total)}%`])}
                />
              </ChartCard>
            )}
            {Boolean(obs.violations?.length) && (
              <ChartCard title="Action taken on violations" subtitle="Warnings and card punches issued this month" bodyClassName="px-0 pb-1 pt-1 sm:px-0">
                <DataTable
                  table={{
                    columns: ['Action', 'Count'],
                    numeric: [1],
                    rows: [...(obs.violations ?? []).map((row) => [row.name, formatCount(row.count)]), ['Total', formatCount((obs.violations ?? []).reduce((sum, row) => sum + row.count, 0))]],
                  }}
                />
              </ChartCard>
            )}
          </div>
        </section>
      )}

      <section aria-label="Injuries, NCRs and site checks" className="space-y-4">
        <h2 className="eyebrow">Injuries, NCRs and site checks</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <ChartCard title="Injuries and near hits" subtitle={`${longMonth(report.month)} · since start`} action={<HeartPulse size={14} className="text-ink-3" />}>
            <ul className="space-y-1.5 px-2 pb-1">
              {(['firstAid', 'medicalTreatment', 'nearHits', 'highPotential', 'permanentDisability', 'fatality'] as StatKey[]).filter((key) => stats[key]).map((key) => (
                <li key={key} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-ink-2">{STATISTIC_ROWS.find(([row]) => row === key)?.[1]}</span>
                  <span className="font-mono tabular-nums"><span className={cn('font-bold', stats[key]?.month ? 'text-ink' : 'text-ink-3')}>{formatCount(stats[key]?.month)}</span><span className="text-ink-3"> · {formatCount(stats[key]?.cumulative)}</span></span>
                </li>
              ))}
            </ul>
            {Boolean(data.firstAidCases?.length) && (
              <div className="mx-2 mt-3 rounded-xl border border-line bg-surface-2/60 px-3 py-2.5">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-3">First-aid cases by body part</div>
                {(data.firstAidCases ?? []).map((item) => (
                  <div key={item.bodyPart} className="mt-1.5 flex items-center justify-between gap-2 text-[12px]"><span className="font-semibold text-ink">{item.bodyPart}</span><span className="font-mono font-bold text-ink">{formatCount(item.count)}</span></div>
                ))}
              </div>
            )}
          </ChartCard>

          {data.ncr && (
            <ChartCard title="NCR status" subtitle="Non-conformance reports raised and closed" action={<Badge tone={data.ncr.tillDate?.open ? 'warning' : 'success'}>{data.ncr.tillDate?.open ? `${formatCount(data.ncr.tillDate.open)} open` : 'None open'}</Badge>}>
              <div className="grid grid-cols-2 gap-2.5 px-2">
                <TallyBlock title={longMonth(report.month)} tally={data.ncr.month} />
                <TallyBlock title="Since start" tally={data.ncr.tillDate} />
              </div>
              {Boolean(data.ncr.byLevel?.length) && (
                <div className="mt-3 flex flex-wrap gap-1.5 px-2 pb-1">
                  {(data.ncr.byLevel ?? []).map((level) => <span key={level.label} className="rounded-md border border-line bg-surface-2 px-2 py-1 text-[11px] text-ink-2">{level.label}: <span className="font-mono font-bold text-ink">{formatCount(level.count)}</span></span>)}
                </div>
              )}
            </ChartCard>
          )}

          {Boolean(data.walkThroughs?.length) && (
            <ChartCard title="Walk-throughs with the project head" subtitle="Weekly joint safety inspection" action={walkMissing ? <Badge tone="warning">{walkMissing} not held</Badge> : <Badge tone="success">All held</Badge>}>
              <ul className="space-y-1.5 px-2 pb-1">
                {(data.walkThroughs ?? []).map((walk) => (
                  <li key={walk.label} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="inline-flex items-center gap-2 text-ink-2"><Footprints size={13} className={walk.date ? 'text-success' : 'text-warning'} />{walk.label}</span>
                    {walk.date ? <span className="font-mono font-bold text-ink">{formatDate(walk.date)}</span> : <Badge tone="warning">Not held</Badge>}
                  </li>
                ))}
              </ul>
            </ChartCard>
          )}

          {Boolean(data.unsafeConditions?.length) && (
            <ChartCard title="Unsafe conditions highlighted" subtitle="Conditions called out in the report" action={<ShieldAlert size={14} className="text-ink-3" />}>
              <ul className="space-y-2 px-2 pb-1">
                {(data.unsafeConditions ?? []).map((condition) => (
                  <li key={condition} className="flex items-start gap-2.5 text-[12px] leading-snug text-ink">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border border-warning/25 bg-warning-soft text-warning"><AlertTriangle size={11} /></span>{condition}
                  </li>
                ))}
              </ul>
            </ChartCard>
          )}

          {(score || data.negativeScores?.length) && (
            <ChartCard
              title="Score details"
              subtitle="Latest score, deductions and the rating scale"
              action={score ? <Badge tone={score.score >= 81 ? 'success' : score.score >= 71 ? 'gold' : 'critical'}>{score.score}{score.band ? ` · ${score.band}` : ''}</Badge> : undefined}
            >
              <div className="space-y-3 px-2 pb-1 text-[12px]">
                {score && <p className="text-ink-2">Latest score: <span className="font-bold text-ink">{score.score}</span> in {longMonth(score.month)}{score.band ? <> (<span className="font-semibold text-ink">{score.band}</span>)</> : null}.{missingScores.length ? ` ${missingScores.map((item) => longMonth(item)).join(', ')}: not reported.` : ''}</p>}
                {Boolean(data.negativeScores?.length) && (
                  <div className="rounded-xl border border-line bg-surface-2/60 px-3 py-2.5">
                    <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Negative score</div>
                    {(data.negativeScores ?? []).map((item) => (
                      <div key={item.label} className="mt-1.5 flex items-center justify-between gap-2"><span className="text-ink-2">{item.label} <span className="font-mono text-ink-3">({formatCount(item.count)} × {item.weight})</span></span><span className="font-mono font-bold text-ink">{formatCount(item.points)}</span></div>
                    ))}
                    {typeof data.negativeScoreTotal === 'number' && <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-line-soft pt-1.5 font-semibold text-ink"><span>Total</span><span className="font-mono font-bold">{formatCount(data.negativeScoreTotal)}</span></div>}
                  </div>
                )}
                {Boolean(data.scoreBands?.length) && (
                  <div className="flex flex-wrap gap-1.5">
                    {(data.scoreBands ?? []).map((band) => (
                      <span key={band.label} className={cn('rounded-md border px-2 py-1 text-[10.5px]', score?.band === band.label ? 'border-gold-bright/50 bg-gold-soft font-bold text-ink' : 'border-line bg-surface-2 text-ink-2')}>{band.label} {band.min}–{band.max}</span>
                    ))}
                  </div>
                )}
              </div>
            </ChartCard>
          )}
        </div>
      </section>

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-ink-3">
        <CheckCircle2 size={12} className="text-success" />
        {report.source ? <>Source: <span className="font-mono">{report.source}</span></> : 'Source: monthly safety report'}
        <span>·</span>Loaded {formatDateTime(report.updatedAt)}
      </p>
    </div>
  )
}

/** A table whose first column stays in view while the figures scroll sideways on a narrow screen. */
function StickyTable({ columns, rows }: { columns: string[]; rows: Array<Array<string | number>> }) {
  return (
    <div className="muted-scroll overflow-x-auto">
      <table className="w-full border-collapse text-[11.5px]">
        <thead>
          <tr className="border-b border-line">
            {columns.map((column, index) => (
              <th key={column} scope="col" className={cn('whitespace-nowrap py-2 text-[10px] font-extrabold uppercase tracking-[0.04em] text-ink-3 sm:px-5 sm:tracking-[0.1em]', index === 0 ? 'sticky left-0 z-[1] bg-surface pl-4 pr-2 text-left' : 'px-2 text-right last:pr-4 sm:last:pr-5')}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="group">
              {row.map((cell, index) => (
                index === 0
                  ? <th key={index} scope="row" className="sticky left-0 z-[1] max-w-[40vw] bg-surface py-1.5 pl-4 pr-2 text-left font-semibold text-ink-2 group-hover:bg-surface-2 sm:max-w-none sm:px-5">{cell}</th>
                  : <td key={index} className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums text-ink group-hover:bg-surface-2/60 last:pr-4 sm:px-5">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TallyTile({ title, tally }: { title: string; tally?: { total: number; closed: number; open: number } }) {
  if (!tally) return <div className="surface p-4 text-[12px] text-ink-3">{title}: not in this report</div>
  const share = closedPercent(tally.closed, tally.total)
  return (
    <div className="surface p-4">
      <div className="text-[11.5px] font-semibold text-ink-2">{title}</div>
      <div className="mt-1.5 flex items-baseline gap-2"><span className="font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-ink">{formatCount(tally.total)}</span><span className="text-[11px] text-ink-3">raised</span></div>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full" aria-hidden="true">
        <span className="h-full bg-[var(--viz-closed)]" style={{ width: `${share}%` }} />
        {tally.open > 0 && <span className="h-full w-[2px] shrink-0 bg-surface" />}
        {tally.open > 0 && <span className="h-full min-w-[3px] flex-1 bg-[var(--viz-open)]" />}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-2">
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-[var(--viz-closed)]" />{formatCount(tally.closed)} closed ({share}%)</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-[var(--viz-open)]" />{formatCount(tally.open)} open</span>
      </div>
    </div>
  )
}

function TallyBlock({ title, tally }: { title: string; tally?: { total: number; closed: number; open: number } }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 px-3 py-2.5">
      <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{title}</div>
      {tally ? (
        <>
          <div className="mt-1 font-display text-[22px] font-semibold leading-none text-ink">{formatCount(tally.total)}</div>
          <div className="mt-1.5 text-[11px] text-ink-2">{formatCount(tally.closed)} closed · {formatCount(tally.open)} open</div>
        </>
      ) : <div className="mt-1 text-[11px] text-ink-3">Not in this report</div>}
    </div>
  )
}

