import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Printer, RefreshCw } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { getMonthlyReports } from '../lib/api'
import type { MonthlyReport, MonthlyReportData } from '../lib/types'
import { cn, formatDate, formatDateTime } from '../lib/utils'
import { Badge, Button, PageHeader, Panel, SignMark } from '../components/ui/primitives'
import { ChartCard, ChartLegend } from '../components/ui/chart-kit'
import { KpiStrip } from '../components/ui/kpi'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { DropdownMenuItem, DropdownMenuLabel, MoreMenu } from '../components/ui/menu'
import { ClosureList, RankedBars, ReportCard } from '../components/analytics/ReportCharts'
import { CauseCard, HazardCard, ManpowerCard, ScoreCard, StaffCard, TrainingCard } from '../components/analytics/MonthlyReportParts'
import { reportKpiItems } from '../components/analytics/kpi-items'
import { closedColor, openColor } from '../components/analytics/chart-props'
import { closedPercent, formatCount, longMonth, plural, reportHas, walkThroughCount } from '../components/analytics/report-format'

type StatKey = keyof NonNullable<MonthlyReportData['statistics']>

/** The report's statistics table, in two groups: the work and training done, then injuries and near hits. */
const STATISTIC_GROUPS: Array<{ title: string; rows: Array<[StatKey, string]> }> = [
  {
    title: 'Work and training',
    rows: [
      ['manDays', 'Man-days'], ['manHours', 'Man-hours'], ['safeManHours', 'Safe man-hours'],
      ['inductionSessions', 'Induction sessions'], ['inductionAttendees', 'Workers inducted'],
      ['tbtSessions', 'Toolbox talks'], ['tbtAttendees', 'Toolbox talk attendees'],
      ['trainingSessions', 'Training sessions'], ['trainingAttendees', 'Training attendees'],
    ],
  },
  {
    title: 'Injuries and near hits',
    rows: [
      ['firstAid', 'First-aid injuries'], ['medicalTreatment', 'Medical treatment cases'], ['nearHits', 'Near hits'],
      ['highPotential', 'High-potential near hits'], ['permanentDisability', 'Permanent disability'], ['fatality', 'Fatalities'],
    ],
  },
]

export function MonthlyReportPage() {
  const { projectId, projects } = useApp()
  const query = useQuery({ queryKey: ['monthly-reports', projectId], queryFn: ({ signal }) => getMonthlyReports(signal) })
  const [month, setMonth] = useState<string>('')
  const reports = query.data?.reports ?? []
  const report = reports.find((item) => item.month === month) ?? reports[0]

  if (query.isLoading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="space-y-2"><Skeleton className="h-8 w-80 max-w-full" /><Skeleton className="h-4 w-96 max-w-full" /></div>
        <KpiStrip items={[]} loading />
        <div className="grid gap-5 xl:grid-cols-2">{[0, 1].map((index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-40" /><Skeleton className="mt-4 h-[220px] w-full rounded-xl" /></div>)}</div>
      </div>
    )
  }
  if (query.isError) {
    return <div className="surface mx-auto mt-8 max-w-xl p-6"><ErrorState message={(query.error as Error)?.message ?? 'Monthly reports could not be loaded.'} onRetry={() => { void query.refetch() }} /></div>
  }
  if (!report) {
    return (
      <div className="space-y-6">
        <PageHeader title="Monthly safety report" />
        <Panel><EmptyState title="No monthly report yet" description="It appears here once your administrator adds one for this project." /></Panel>
      </div>
    )
  }

  const project = projects.find((item) => item.id === report.projectId)
  const data = report.data
  const obs = data.observations
  // One quiet line under the title: where the site is, who runs it and how many days it worked.
  const facts = [
    project?.location,
    data.projectInCharge && `Project in-charge: ${data.projectInCharge}`,
    data.safetyInCharge && `Safety in-charge: ${data.safetyInCharge}`,
    typeof data.daysWorked === 'number' && `${data.daysWorked} days worked`,
  ].filter(Boolean) as string[]
  const hasClosure = Boolean(obs?.month || obs?.tillDate || data.ncr)
  const hasSiteChecks = Boolean(data.walkThroughs?.length || data.unsafeConditions?.length)
  const hasStatistics = STATISTIC_GROUPS.some((group) => group.rows.some(([key]) => data.statistics?.[key]))
  const hasContractors = Boolean(obs?.byContractor?.length || obs?.violations?.length)
  const sideBySide = (reportHas.staff(report) || reportHas.causes(report))

  return (
    // The page prints as itself ("Print"), so the tints of its tiles and bars are kept on paper.
    <div className="space-y-6 [print-color-adjust:exact]">
      <PageHeader
        title={`Safety performance, ${longMonth(report.month)}`}
        note={facts.length ? `${facts.join('. ')}.` : undefined}
        actions={(
          <>
            {reports.length > 1 && (
              <select value={report.month} onChange={(event) => setMonth(event.target.value)} className="field h-10 w-auto py-0 text-ui" aria-label="Report month">
                {reports.map((item) => <option key={`${item.projectId}-${item.month}`} value={item.month}>{longMonth(item.month)}</option>)}
              </select>
            )}
            <Button variant="primary" icon={<Printer size={16} />} onClick={() => window.print()}>Print</Button>
            <MoreMenu label="Report options">
              <DropdownMenuLabel>Loaded {formatDateTime(report.updatedAt)}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => { void query.refetch() }}><RefreshCw size={17} className="shrink-0 text-ink-3" />Reload report</DropdownMenuItem>
            </MoreMenu>
          </>
        )}
      />

      {/* Average manpower is the first chart below, so it has no tile here. */}
      <KpiStrip label={`Key figures for ${longMonth(report.month)}`} items={reportKpiItems(report, ['safeManHours', 'observations', 'firstAid', 'nearHits'])} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        {reportHas.manpower(report) && <ManpowerCard report={report} height={310} />}
        {reportHas.score(report) && <ScoreCard report={report} details height={200} />}
        {reportHas.training(report) && <TrainingCard report={report} className="xl:col-span-2" />}

        {reportHas.hazards(report) && <HazardCard report={report} className={cn(!sideBySide && 'xl:col-span-2')} />}
        {sideBySide && (
          <div className={cn('flex flex-col gap-5 [&>*:last-child]:flex-1', !reportHas.hazards(report) && 'xl:col-span-2')}>
            {reportHas.staff(report) && <StaffCard report={report} />}
            {reportHas.causes(report) && <CauseCard report={report} />}
          </div>
        )}

        {hasStatistics && <StatisticsCard report={report} className={cn(!(hasClosure || hasSiteChecks) && 'xl:col-span-2')} />}
        {(hasClosure || hasSiteChecks) && (
          <div className={cn('flex flex-col gap-5 [&>*:last-child]:flex-1', !hasStatistics && 'xl:col-span-2')}>
            {hasClosure && <ClosureCard report={report} />}
            {hasSiteChecks && <SiteChecksCard data={data} />}
          </div>
        )}

        {hasContractors && <ContractorsCard report={report} className="xl:col-span-2" />}
      </div>
    </div>
  )
}

/** The report's statistics: each measure for the month and since the project started, with first aid by body part. */
function StatisticsCard({ report, className }: { report: MonthlyReport; className?: string }) {
  const stats = report.data.statistics ?? {}
  const groups = STATISTIC_GROUPS.map((group) => ({ ...group, rows: group.rows.filter(([key]) => stats[key]) })).filter((group) => group.rows.length)
  const cases = report.data.firstAidCases ?? []
  const cell = 'px-4 py-2 sm:px-5'
  return (
    <ChartCard
      title="Statistics"
      className={className}
      bodyClassName="px-0 pb-0 pt-2 sm:px-0"
      footer={cases.length ? <span className="py-0.5 text-ink-2">First-aid cases by body part: {cases.map((item) => `${item.bodyPart} ${formatCount(item.count)}`).join(', ')}.</span> : undefined}
    >
      <div className="muted-scroll overflow-x-auto">
        <table className="w-full min-w-[300px] border-collapse text-ui">
          <thead>
            <tr className="border-y border-line bg-surface-2">
              <th scope="col" className={cn(cell, 'text-left text-meta font-semibold text-ink-2')}>Measure</th>
              <th scope="col" className={cn(cell, 'text-right text-meta font-semibold text-ink-2')}>{longMonth(report.month)}</th>
              <th scope="col" className={cn(cell, 'text-right text-meta font-semibold text-ink-2')}>Since start</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.title} className="divide-y divide-line-soft border-b border-line-soft last:border-b-0">
              <tr>
                <th scope="colgroup" colSpan={3} className={cn(cell, 'pb-1 pt-3 text-left text-meta font-semibold text-ink-3')}>{group.title}</th>
              </tr>
              {group.rows.map(([key, label]) => {
                const value = stats[key]
                return (
                  <tr key={key}>
                    <th scope="row" className={cn(cell, 'text-left font-normal text-ink')}>{label}</th>
                    <td className={cn(cell, 'tabular text-right font-semibold', value?.month ? 'text-ink' : 'text-ink-3')}>{formatCount(value?.month)}</td>
                    <td className={cn(cell, 'tabular text-right text-ink-2')}>{formatCount(value?.cumulative)}</td>
                  </tr>
                )
              })}
            </tbody>
          ))}
        </table>
      </div>
    </ChartCard>
  )
}

/** One closure meter: a full-width bar split into closed and open, with the counts written out under it. */
function ClosureMeter({ label, tally, noun }: { label: string; tally?: { total: number; closed: number; open: number }; noun: string }) {
  if (!tally) return null
  const share = closedPercent(tally.closed, tally.total)
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ui font-semibold text-ink">{label}</span>
        <span className="tabular text-ui font-semibold text-ink">{tally.total ? `${share}% closed` : `No ${noun}s raised`}</span>
      </div>
      {tally.total > 0 && (
        <div className="mt-1.5 flex h-2.5 gap-0.5" aria-hidden="true">
          {tally.closed > 0 && <span className={cn('h-full', tally.open === 0 && 'rounded-r-[4px]')} style={{ width: `${(tally.closed / tally.total) * 100}%`, background: closedColor }} />}
          {tally.open > 0 && <span className="h-full min-w-[3px] flex-1 rounded-r-[4px]" style={{ background: openColor }} />}
        </div>
      )}
      <p className="tabular mt-1 text-label text-ink-2">{tally.total ? `${plural(tally.total, noun)} raised, ${formatCount(tally.closed)} closed, ${formatCount(tally.open)} open` : 'Nothing to close'}</p>
    </li>
  )
}

/** Observations and NCRs, raised and closed, for the month and since the start, with the age of what is still open. */
function ClosureCard({ report }: { report: MonthlyReport }) {
  const data = report.data
  const obs = data.observations
  const ncr = data.ncr
  const month = longMonth(report.month)
  const rows = [
    obs?.month && ['Observations', month, obs.month] as const,
    obs?.tillDate && ['Observations', 'Since start', obs.tillDate] as const,
    ncr?.month && ['NCRs', month, ncr.month] as const,
    ncr?.tillDate && ['NCRs', 'Since start', ncr.tillDate] as const,
  ].filter(Boolean) as Array<readonly [string, string, { total: number; closed: number; open: number }]>
  return (
    <ReportCard
      title="Observations and NCRs"
      table={{
        columns: ['Record', 'Period', 'Raised', 'Closed', 'Open', 'Closed %'],
        numeric: [2, 3, 4, 5],
        rows: rows.map(([kind, period, tally]) => [kind, period, formatCount(tally.total), formatCount(tally.closed), formatCount(tally.open), tally.total ? `${closedPercent(tally.closed, tally.total)}%` : '—']),
      }}
    >
      <div className="space-y-4 px-2 pb-1">
        <div className="-mx-2"><ChartLegend items={[{ label: 'Closed', color: closedColor, shape: 'bar' }, { label: 'Open', color: openColor, shape: 'bar' }]} /></div>
        {obs && (obs.month || obs.tillDate) && (
          <section aria-label="Observations">
            <h4 className="text-label font-semibold text-ink-3">Observations</h4>
            <ul className="mt-2 space-y-3">
              <ClosureMeter label={month} tally={obs.month} noun="observation" />
              <ClosureMeter label="Since start" tally={obs.tillDate} noun="observation" />
            </ul>
            {Boolean(obs.openAgeing?.length) && (
              <p className="mt-2.5 text-label text-ink-2">Still open by age: {(obs.openAgeing ?? []).map((bucket) => `${bucket.label.toLowerCase()} ${formatCount(bucket.count)}`).join(', ')}.</p>
            )}
          </section>
        )}
        {ncr && (ncr.month || ncr.tillDate) && (
          <section aria-label="Non-conformance reports" className="border-t border-line-soft pt-3">
            <h4 className="text-label font-semibold text-ink-3">Non-conformance reports (NCRs)</h4>
            <ul className="mt-2 space-y-3">
              <ClosureMeter label={month} tally={ncr.month} noun="NCR" />
              <ClosureMeter label="Since start" tally={ncr.tillDate} noun="NCR" />
            </ul>
            {Boolean(ncr.byLevel?.length) && (
              <p className="mt-2.5 text-label text-ink-2">By level: {(ncr.byLevel ?? []).map((level) => `${level.label} ${formatCount(level.count)}`).join(', ')}.</p>
            )}
          </section>
        )}
      </div>
    </ReportCard>
  )
}

/** The weekly walk-throughs with the project head, and the unsafe conditions the report calls out. */
function SiteChecksCard({ data }: { data: MonthlyReportData }) {
  const walks = data.walkThroughs ?? []
  const count = walkThroughCount(data)
  const conditions = data.unsafeConditions ?? []
  const missing = count ? count.total - count.held : 0
  return (
    <ChartCard
      title="Site checks"
      action={count ? <Badge tone={missing ? 'warning' : 'success'}>{missing ? `${missing} not held` : 'All held'}</Badge> : undefined}
    >
      <div className="space-y-4 px-2 pb-1">
        {walks.length > 0 && (
          <section aria-label="Walk-throughs with the project head">
            <h4 className="text-label font-semibold text-ink-3">Walk-throughs with the project head</h4>
            <ul className="mt-1.5 divide-y divide-line-soft">
              {walks.map((walk) => (
                <li key={walk.label} className="flex min-h-10 items-center justify-between gap-3 text-ui">
                  <span className="inline-flex items-center gap-2 text-ink"><SignMark tone={walk.date ? 'success' : 'warning'} size={11} />{walk.label}</span>
                  {walk.date ? <span className="tabular text-ink">{formatDate(walk.date)}</span> : <span className="font-semibold text-ink">Not held</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {conditions.length > 0 && (
          <section aria-label="Unsafe conditions highlighted" className={cn(walks.length > 0 && 'border-t border-line-soft pt-3')}>
            <h4 className="text-label font-semibold text-ink-3">Unsafe conditions highlighted</h4>
            <ul className="mt-2 space-y-2">
              {conditions.map((condition) => (
                <li key={condition} className="flex items-start gap-2.5 text-ui leading-snug text-ink">
                  <SignMark tone="warning" size={11} className="mt-[0.3rem]" />{condition}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </ChartCard>
  )
}

/** Observations raised against each contractor, and the action taken on violations, side by side. */
function ContractorsCard({ report, className }: { report: MonthlyReport; className?: string }) {
  const obs = report.data.observations
  const contractors = obs?.byContractor ?? []
  const violations = obs?.violations ?? []
  const violationTotal = violations.reduce((sum, row) => sum + row.count, 0)
  const parts: ReactNode[] = []
  if (contractors.length) {
    parts.push(
      <section key="contractors" aria-label="Observations by contractor" className="min-w-0">
        <h4 className="px-2 pb-2 text-label font-semibold text-ink-3">Observations by contractor</h4>
        <ClosureList rows={contractors.map((row) => ({ name: row.name, closed: row.closed, open: row.open }))} />
      </section>,
    )
  }
  if (violations.length) {
    parts.push(
      <section key="violations" aria-label="Action taken on violations" className="min-w-0">
        <h4 className="px-2 pb-2 text-label font-semibold text-ink-3">Action taken on violations, {formatCount(violationTotal)} in all</h4>
        <RankedBars data={violations.map((row) => ({ name: row.name, count: row.count }))} unit="violations" share />
      </section>,
    )
  }
  return (
    <ChartCard
      title="Contractors and violations"
      className={className}
      bodyClassName="pt-3"
    >
      <div className={cn('grid gap-x-8 gap-y-5', parts.length > 1 && 'lg:grid-cols-2')}>{parts}</div>
    </ChartCard>
  )
}
