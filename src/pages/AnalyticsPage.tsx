import { useQuery } from '@tanstack/react-query'
import { useState, type ReactElement } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard } from '../lib/api'
import { cn, exportCsv, exportExcel, todayISO, type Tone } from '../lib/utils'
import { PageHeader, Panel, SignMark } from '../components/ui/primitives'
import { SegmentedControl } from '../components/ui/tabs'
import { ErrorState, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { AttendanceCard, ComplianceTrendCard, ContractorCard, IncidentCard, NcrCard, PermitStepsCard, ProjectProgressCard, RiskCard } from '../components/analytics/Charts'
import { ManpowerCard, ScoreCard } from '../components/analytics/MonthlyReportParts'
import { PartRing, ReportCard } from '../components/analytics/ReportCharts'
import { ExportMenu, type ExportKind } from '../components/analytics/ExportMenu'
import { recordsHas } from '../components/analytics/chart-data'
import { earlierColor, seriesColor } from '../components/analytics/chart-props'
import { filterBarClass } from '../components/analytics/filter-bar'
import { closedPercent, formatCount, longMonth, openObservationAge, plural, reportHas } from '../components/analytics/report-format'
import type { DashboardData } from '../lib/types'

/*
 * Analytics: the charts in four groups, one group at a time. A chart with nothing to draw is left out, a group
 * with no chart at all says so in one line, and under the charts stand the few things the data itself says.
 * The page has no figure tiles: the dashboard and the monthly report already carry them.
 */

type View = 'safety' | 'workforce' | 'permits' | 'actions'

interface Insight { title: string; body?: string; tone: Tone }

const views: Array<{ value: View; label: string; empty: string }> = [
  { value: 'safety', label: 'Safety', empty: 'No safety scores or incidents yet.' },
  { value: 'workforce', label: 'Workforce', empty: 'No attendance or registered workers yet.' },
  { value: 'permits', label: 'Permits and risk', empty: 'No permits or risk-rated records yet.' },
  { value: 'actions', label: 'Actions and contractors', empty: 'No contractors or NCRs yet.' },
]

const present = <T,>(items: Array<T | false | null | undefined>) => items.filter(Boolean) as T[]

export function AnalyticsPage() {
  const { projectId, projects } = useApp()
  const toast = useToast()
  const [view, setView] = useState<View>('safety')
  const query = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const d = query.data

  if (query.isLoading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title="Analytics" />
        <Skeleton className="h-10 w-full max-w-md rounded-lg" />
        <div className="surface p-5"><Skeleton className="h-4 w-40" /><Skeleton className="mt-4 h-[280px] w-full" /></div>
      </div>
    )
  }
  if (query.isError || !d) {
    return <div className="surface mx-auto mt-8 max-w-xl p-6"><ErrorState message={(query.error as Error)?.message ?? 'Analytics could not be loaded.'} onRetry={() => { void query.refetch() }} /></div>
  }

  const s = d.stats
  const report = d.monthlyReport ?? null
  const scopeLabel = projectId === 'all' ? 'All projects' : projects.find((project) => project.id === projectId)?.name ?? d.projects[0]?.name ?? 'Project'

  // The charts of each group, only those with something to draw.
  const charts: Record<View, ReactElement[]> = {
    safety: present([
      report && reportHas.score(report)
        ? <ScoreCard key="score" report={report} height={260} />
        : recordsHas.compliance(d) && <ComplianceTrendCard key="compliance" data={d.safetyTrend} target={s.complianceTarget} height={280} />,
      recordsHas.incidents(d) && <IncidentCard key="incidents" stats={s} trend={d.safetyTrend} />,
    ]),
    workforce: present([
      report && reportHas.manpower(report)
        ? <ManpowerCard key="manpower" report={report} height={250} />
        : recordsHas.attendance(d) && <AttendanceCard key="attendance" data={d.manpower} height={250} />,
      recordsHas.onSite(d) && <OnSiteCard key="on-site" stats={s} />,
      recordsHas.projects(d) && <ProjectProgressCard key="projects" projects={d.projects} />,
    ]),
    permits: present([
      recordsHas.permits(d) && <PermitStepsCard key="permits" data={d.permitActivity} />,
      recordsHas.risk(d) && <RiskCard key="risk" data={d.riskDistribution} />,
    ]),
    actions: present([
      recordsHas.contractors(d) && <ContractorCard key="contractors" data={d.contractorPerformance} />,
      recordsHas.ncr(d) && <NcrCard key="ncr" data={d.correctiveActions} />,
    ]),
  }

  // What the data says that the charts on screen do not already show. An entry with no data behind it is not written.
  const reportObs = report?.data.observations?.month
  const reportAge = report ? openObservationAge(report.data) : null
  const contractors = d.contractorPerformance
  const avgContractor = contractors.length ? Math.round(contractors.reduce((sum, item) => sum + item.compliance, 0) / contractors.length) : 0
  const insights: Record<View, Insight[]> = {
    safety: present<Insight>([
      reportObs && reportObs.total > 0
        ? {
          title: `${formatCount(reportObs.closed)} of ${plural(reportObs.total, 'observation')} closed in ${longMonth(report?.month ?? '')} (${closedPercent(reportObs.closed, reportObs.total)}%)`,
          body: reportObs.open > 0 ? `${formatCount(reportObs.open)} still open${reportAge ? (reportAge.older > 0 ? `, ${formatCount(reportAge.older)} for 7 days or more` : ', all under 7 days old') : ''}.` : undefined,
          tone: reportAge && reportAge.older > 0 ? 'warning' : 'success',
        }
        : s.openObservations > 0 && {
          title: `${plural(s.openObservations, 'open observation')} in the register`,
          body: s.openObservationsOverdue > 0 ? `${formatCount(s.openObservationsOverdue)} past due.` : undefined,
          tone: s.openObservationsOverdue > 0 ? 'critical' : 'info',
        },
      s.inspectionsTotal > 0 && {
        title: `${formatCount(s.inspectionsCompleted)} of ${plural(s.inspectionsTotal, 'inspection')} complete (${s.inspectionRate}%)`,
        tone: s.inspectionRate >= 80 ? 'success' : 'warning',
      },
    ]),
    workforce: present<Insight>([
      s.pendingVisitors > 0 && { title: `${plural(s.pendingVisitors, 'visitor pass', 'visitor passes')} waiting for a decision`, tone: 'warning' },
    ]),
    permits: present<Insight>([
      s.expiringPermits > 0 && { title: `${plural(s.expiringPermits, 'permit')} ${s.expiringPermits === 1 ? 'expires' : 'expire'} soon`, body: 'Extend or close them out before work continues.', tone: 'warning' },
      s.pendingPermitApprovals > 0 && { title: `${plural(s.pendingPermitApprovals, 'permit')} ${s.pendingPermitApprovals === 1 ? 'is' : 'are'} waiting for approval`, tone: 'info' },
    ]),
    actions: present<Insight>([
      contractors.length > 1 && { title: `Contractor compliance averages ${avgContractor}% across ${plural(contractors.length, 'contractor')}`, tone: avgContractor >= 90 ? 'success' : 'warning' },
    ]),
  }

  const exportRows = [
    ...d.safetyTrend.map((item) => ({ Section: 'Safety trend', Label: item.name, Value: item.score, Extra: `${item.lostTime} lost-time incidents` })),
    ...d.manpower.map((item) => ({ Section: 'Manpower attendance', Label: item.name, Value: item.count, Extra: 'Workers on site' })),
    ...d.riskDistribution.map((item) => ({ Section: 'Risk distribution', Label: item.name, Value: item.value, Extra: 'Records' })),
    ...d.permitActivity.map((item) => ({ Section: 'Permit activity', Label: item.name, Value: item.count, Extra: 'Permits' })),
    ...d.contractorPerformance.map((item) => ({ Section: 'Contractor performance', Label: item.name, Value: item.compliance, Extra: `${item.workers} workers, ${item.status}` })),
  ]
  const doExport = (kind: ExportKind) => {
    const stamp = todayISO()
    if (kind === 'csv') exportCsv(`santra-analytics-${stamp}.csv`, exportRows)
    else exportExcel(`santra-analytics-${stamp}.xls`, `SANTRA, Analytics, ${scopeLabel}`, exportRows)
    toast.success(`${kind === 'csv' ? 'CSV' : 'Excel'} file downloaded`)
  }

  const shown = charts[view]
  const notes = insights[view]

  return (
    <div className="space-y-6">
      <PageHeader title="Analytics" actions={<ExportMenu onExport={doExport} disabled={exportRows.length === 0} />} />

      <div className="space-y-3">
        <div role="group" aria-label="Choose a group of charts">
          <SegmentedControl
            value={view}
            onChange={setView}
            options={views}
            className={filterBarClass(views.length)}
          />
        </div>

        {shown.length === 0 ? (
          <p className="text-ui text-ink-2">{views.find((item) => item.value === view)?.empty}</p>
        ) : (
          // An odd number of charts: the first one takes the full width, the rest pair up.
          <div className={cn('grid grid-cols-1 gap-5 xl:grid-cols-2 [&>*]:min-w-0', shown.length % 2 === 1 && 'xl:[&>*:first-child]:col-span-2')}>{shown}</div>
        )}
      </div>

      {notes.length > 0 && (
        <Panel title="What the data is telling you" flush>
          <ul className="divide-y divide-line-soft">
            {notes.map((item) => (
              <li key={item.title} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                <SignMark tone={item.tone} size={11} className="mt-[0.3125rem]" />
                <div className="min-w-0">
                  <p className="text-ui font-semibold leading-snug text-ink">{item.title}</p>
                  {item.body && <p className="mt-0.5 text-label leading-snug text-ink-2">{item.body}</p>}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}

/** Workers inside the site against those registered: a two-part ring with both counts beside it. */
function OnSiteCard({ stats }: { stats: DashboardData['stats'] }) {
  const inside = stats.workforceInside
  const outside = Math.max(0, stats.totalWorkforce - inside)
  const share = stats.totalWorkforce ? Math.round((inside / stats.totalWorkforce) * 100) : 0
  return (
    <ReportCard
      title="Workers inside the site now"
      table={{ columns: ['Workers', 'Count', 'Share'], numeric: [1, 2], rows: [['Inside the site', formatCount(inside), `${share}%`], ['Not on site', formatCount(outside), `${100 - share}%`], ['Registered', formatCount(stats.totalWorkforce), '100%']] }}
      bodyClassName="flex flex-col justify-center pt-4"
    >
      <PartRing
        parts={[{ name: 'Inside the site', value: inside, color: seriesColor }, { name: 'Not on site', value: outside, color: earlierColor }]}
        unit={stats.totalWorkforce === 1 ? 'worker' : 'workers'}
        centerValue={`${share}%`}
        centerLabel="on site"
        size={156}
        label={`${formatCount(inside)} of ${plural(stats.totalWorkforce, 'registered worker')} inside the site, ${share}%.`}
      />
    </ReportCard>
  )
}
