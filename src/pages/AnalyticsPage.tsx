import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ArrowUpRight, BarChart3, ClipboardCheck, Download, FileBarChart, PieChart, ShieldCheck, TrendingUp, Users } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard } from '../lib/api'
import { exportCsv, exportExcel, formatDateTime } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { ChartCard, ChartEmpty, ChartLegend } from '../components/ui/chart-kit'
import { SegmentedControl, StatPill } from '../components/ui/tabs'
import { ErrorState, KpiSkeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import {
  ContractorPerformanceList, CorrectiveActionsDonut, IncidentCompositionChart, ManpowerChart, PermitActivityChart, ProjectProgressChart, RiskDonut, SafetyTrendChart,
} from '../components/analytics/Charts'
import { useTheme } from '../lib/theme'
import { closedPercent, formatCount, latestScore, longMonth, reportHas } from '../components/analytics/report-format'
import { ScoreCard } from '../components/analytics/MonthlyReportParts'
import type { DashboardData, MonthlyReport } from '../lib/types'

/** Below this many records a risk split says more about chance than about the site. */
const MIN_RISK_SAMPLE = 5

/** Same colour rule and wording as the Site safety score card: the report's own rating word. */
const scoreInsightTone = (score: number): 'success' | 'warning' | 'critical' => (score >= 81 ? 'success' : score >= 71 ? 'warning' : 'critical')

type View = 'safety' | 'workforce' | 'permits' | 'actions'

export function AnalyticsPage() {
  const { projectId, projects, navigate, openAI } = useApp()
  const { resolvedTheme } = useTheme()
  const palette = resolvedTheme === 'dark' ? { blue: '#8DB9F0', gold: '#F5B69E', green: '#22AD82', red: '#E66363' } : { blue: '#5B93CF', gold: '#C97A55', green: '#14906B', red: '#C74343' }
  const toast = useToast()
  const [view, setView] = useState<View>('safety')
  const query = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const d = query.data
  const activeProject = projects.find((project) => project.id === projectId)
  const scopeLabel = projectId === 'all' ? 'All authorized projects' : activeProject?.name ?? 'Active project'

  if (query.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Intelligence" title="Analytics" description="Safety, workforce, permit and contractor performance analytics built from live records." />
        <KpiSkeleton count={4} />
        <div className="surface p-5"><div className="skeleton h-[300px] w-full" /></div>
      </div>
    )
  }
  if (query.isError || !d) {
    return <div className="surface mt-6 p-6"><ErrorState message={(query.error as Error)?.message ?? 'Analytics could not be loaded.'} onRetry={() => { void query.refetch() }} /></div>
  }

  const s = d.stats
  const avgContractor = d.contractorPerformance.length ? Math.round(d.contractorPerformance.reduce((sum, item) => sum + item.compliance, 0) / d.contractorPerformance.length) : 0
  const nearMissRatio = s.incidents ? Math.round((s.nearMiss / s.incidents) * 100) : 0
  const peakManpower = d.manpower.reduce((best, item) => (item.count > best.count ? item : best), { name: '—', count: 0 })
  const latest = d.safetyTrend[d.safetyTrend.length - 1]
  const previous = d.safetyTrend[d.safetyTrend.length - 2]
  const report = d.monthlyReport ?? null
  const reportScore = report ? latestScore(report.data) : null
  const inspectionRate = s.inspectionsTotal > 0 ? `${s.inspectionRate}%` : '—'
  const ncrTotal = s.openNcr + s.closedNcr

  const insights: Record<View, Array<{ title: string; body: string; tone: 'success' | 'warning' | 'critical' | 'info'; label?: string }>> = {
    safety: [
      reportScore
        ? { title: `Site safety score ${reportScore.score}${reportScore.band ? ` · ${reportScore.band}` : ''}`, body: `${longMonth(reportScore.month)} score from the monthly report${previous ? `, compared with ${previous.score} in ${previous.name}` : ''}.${report && reportScore.month !== report.month ? ` ${longMonth(report.month)} was not scored.` : ''}`, tone: scoreInsightTone(reportScore.score), label: reportScore.band }
        : { title: `Compliance is ${s.compliance}% (${s.complianceDelta >= 0 ? '+' : ''}${s.complianceDelta} pts)`, body: `Latest month ${latest?.name ?? '—'} scored ${latest?.score ?? '—'}% against the ${s.complianceTarget}% target${previous ? `, compared with ${previous.score}% in ${previous.name}` : ''}.`, tone: s.compliance >= s.complianceTarget ? 'success' : 'warning' },
      { title: `${s.openObservations} open observation${s.openObservations === 1 ? '' : 's'} in the register`, body: `${s.openObservationsOverdue} past due. ${s.inspectionsTotal ? `${s.inspectionsCompleted} of ${s.inspectionsTotal} inspections complete (${s.inspectionRate}%).` : 'No inspections recorded yet.'}`, tone: s.openObservationsOverdue > 0 ? 'critical' : 'info' },
      { title: s.daysSinceLti == null ? 'Days without a lost-time injury not recorded' : `${s.daysSinceLti} days without a lost-time injury`, body: s.incidents ? `${s.nearMiss} near miss${s.nearMiss === 1 ? '' : 'es'} reported (${nearMissRatio}% of all incidents). Reporting near misses shows a healthy safety culture.` : 'No incidents or near misses in the register yet. Reporting near misses shows a healthy safety culture.', tone: s.daysSinceLti == null ? 'info' : 'success' },
    ],
    workforce: [
      { title: `${s.workforceInside} of ${s.totalWorkforce} workers inside site`, body: `Peak attendance in the trend window was ${peakManpower.count} on ${peakManpower.name}.`, tone: 'info' },
      { title: `${s.pendingVisitors} visitor pass${s.pendingVisitors === 1 ? '' : 'es'} awaiting decision`, body: 'Pending visitor approvals slow down gate processing and should be cleared before the next shift.', tone: s.pendingVisitors > 2 ? 'warning' : 'info' },
      d.contractorPerformance.length
        ? { title: `Contractor compliance averaging ${avgContractor}%`, body: `${d.contractorPerformance.length} contractor${d.contractorPerformance.length === 1 ? '' : 's'} registered for this project.`, tone: avgContractor >= 90 ? 'success' : 'warning' }
        : { title: 'No contractors registered yet', body: 'Add contractors in the Contractors register to see their compliance here.', tone: 'info' },
    ],
    permits: [
      { title: `${s.activePermits} active permit${s.activePermits === 1 ? '' : 's'}`, body: `${s.pendingPermitApprovals} pending approval and ${s.expiringPermits} expiring soon. Expiring permits need extension or close-out before work continues.`, tone: s.expiringPermits > 0 ? 'warning' : 'success' },
      { title: 'Permit-to-work pipeline', body: d.permitActivity.map((item) => `${item.name}: ${item.count}`).join(' · ') || 'No permits in scope yet.', tone: 'info' },
      { title: 'High-risk work control', body: 'Permits marked Critical or High risk should be verified on site by the area authority before each shift.', tone: 'info' },
    ],
    actions: [
      { title: `${s.openNcr} open NCR${s.openNcr === 1 ? '' : 's'}`, body: ncrTotal ? `${s.pendingNcr} in progress and ${s.closedNcr} closed. Closure rate ${Math.round((s.closedNcr / ncrTotal) * 100)}%.` : 'No NCRs recorded in the register yet.', tone: s.openNcr > 1 ? 'warning' : ncrTotal ? 'success' : 'info' },
      { title: 'Corrective action ageing', body: 'Open NCRs should be assigned an owner and target date; overdue actions escalate to the project manager.', tone: s.pendingNcr > 0 ? 'warning' : 'info' },
      s.inspectionsTotal
        ? { title: `Inspection completion at ${s.inspectionRate}%`, body: `${s.inspectionsTotal - s.inspectionsCompleted} inspection${s.inspectionsTotal - s.inspectionsCompleted === 1 ? '' : 's'} still open.`, tone: s.inspectionRate >= 80 ? 'success' : 'warning' }
        : { title: 'No inspections recorded yet', body: 'Completion is shown once inspections are added to the register.', tone: 'info' },
    ],
  }

  const exportRows = [
    ...d.safetyTrend.map((item) => ({ Section: 'Safety trend', Label: item.name, Value: item.score, Extra: `${item.lostTime} lost-time incidents` })),
    ...d.manpower.map((item) => ({ Section: 'Manpower attendance', Label: item.name, Value: item.count, Extra: 'Workers on site' })),
    ...d.riskDistribution.map((item) => ({ Section: 'Risk distribution', Label: item.name, Value: item.value, Extra: 'Records' })),
    ...d.permitActivity.map((item) => ({ Section: 'Permit activity', Label: item.name, Value: item.count, Extra: 'Permits' })),
    ...d.contractorPerformance.map((item) => ({ Section: 'Contractor performance', Label: item.name, Value: item.compliance, Extra: `${item.workers} workers · ${item.status}` })),
  ]

  const doExport = (kind: 'csv' | 'excel') => {
    const stamp = new Date().toISOString().slice(0, 10)
    if (kind === 'csv') exportCsv(`sentrava-analytics-${stamp}.csv`, exportRows)
    else exportExcel(`sentrava-analytics-${stamp}.xls`, `SENTRAVA · Analytics · ${scopeLabel}`, exportRows)
    toast.success(`${kind === 'csv' ? 'CSV' : 'Excel'} export downloaded`, `${exportRows.length} data points for ${scopeLabel}.`)
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Intelligence"
        title="Analytics"
        description={report ? `Safety, workforce, permit and corrective-action performance for ${scopeLabel}. The monthly report's figures come first; the charts below read the live registers.` : `Safety, workforce, permit and corrective-action performance for ${scopeLabel}. Every chart reads live project records.`}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={() => doExport('csv')}>CSV</Button>
            <Button variant="secondary" size="sm" icon={<FileBarChart size={13} />} onClick={() => doExport('excel')}>Excel</Button>
            <Button variant="primary" size="sm" icon={<ArrowUpRight size={13} />} onClick={() => navigate('reports')}>Open reports</Button>
          </>
        }
      />

      {report && <ReportSummary report={report} onOpen={() => navigate('monthly-report')} />}

      {report && <div className="eyebrow flex items-center gap-2"><span className="h-px w-5 bg-line" aria-hidden="true" />From live registers · today</div>}
      <div className="flex flex-wrap items-center gap-2">
        {!report && <StatPill label="Compliance" value={`${s.compliance}%`} tone={s.compliance >= s.complianceTarget ? 'success' : 'gold'} />}
        <StatPill label="Workforce inside" value={`${s.workforceInside}/${s.totalWorkforce}`} tone="info" />
        <StatPill label="Active permits" value={s.activePermits} tone="success" />
        <StatPill label="Open NCRs" value={s.openNcr} tone={s.openNcr > 0 ? 'warning' : 'success'} />
        <StatPill label="Inspections done" value={inspectionRate} tone="neutral" />
        <span className="ml-auto text-[10.5px] text-ink-3">Updated {formatDateTime(d.generatedAt)}</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          value={view}
          onChange={setView}
          className="max-w-full flex-wrap"
          options={[
            { value: 'safety', label: 'Safety performance', icon: <ShieldCheck size={13} /> },
            { value: 'workforce', label: 'Workforce', icon: <Users size={13} /> },
            { value: 'permits', label: 'Permits & risk', icon: <ClipboardCheck size={13} /> },
            { value: 'actions', label: 'Actions & contractors', icon: <BarChart3 size={13} /> },
          ]}
        />
        <Button variant="ghost" size="sm" icon={<TrendingUp size={13} />} onClick={() => openAI(`Analyse ${view === 'safety' ? 'safety performance' : view === 'workforce' ? 'workforce attendance' : view === 'permits' ? 'permit status and risk' : 'NCR and corrective action'} trends for this project`)}>Ask Biggie to interpret</Button>
      </div>

      {view === 'safety' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {report && reportHas.score(report) ? <ScoreCard report={report} className="xl:col-span-2" /> : (
            <ChartCard title="Safety score trend" subtitle="Monthly compliance score against the 95% target" className="xl:col-span-2" bodyClassName="pt-3">
              <SafetyTrendChart data={d.safetyTrend} height={300} />
            </ChartCard>
          )}
          <RiskCard data={d.riskDistribution} height={236} />
          <ChartCard title="Incident composition" subtitle="Near miss, lost-time and other incidents" bodyClassName="pt-3"><IncidentCompositionChart stats={s} height={236} /></ChartCard>
          <div className="surface p-5 xl:col-span-2">
            <div className="eyebrow mb-3">What the data is telling you</div>
            <div className="grid gap-3 md:grid-cols-3">
              {insights.safety.map((item) => <InsightCard key={item.title} {...item} />)}
            </div>
          </div>
        </div>
      )}

      {view === 'workforce' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <ChartCard title="Manpower attendance" subtitle="Daily workforce presence (last 7 working days)" bodyClassName="pt-3"><ManpowerChart data={d.manpower} height={270} /></ChartCard>
          <ChartCard title="Workforce mix — active vs inside" subtitle="Share of registered workforce currently on site" bodyClassName="px-4 pt-3">
            {s.totalWorkforce === 0 ? <ChartEmpty message="No workers registered in this scope" height={240} /> : (
              <div className="flex h-[270px] flex-col justify-center gap-4">
                <div className="flex items-end justify-between"><div><div className="text-[11px] font-bold text-ink-2">Inside site</div><div className="font-display text-[34px] font-semibold text-ink">{s.workforceInside}</div></div><div className="text-right"><div className="text-[11px] font-bold text-ink-2">Registered</div><div className="font-display text-[34px] font-semibold text-ink-3">{s.totalWorkforce}</div></div></div>
                <div className="flex h-4 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full transition-all" style={{ width: `${Math.round((s.workforceInside / s.totalWorkforce) * 100)}%`, background: palette.green }} /></div>
                <ChartLegend items={[{ label: `Inside site (${s.workforceInside})`, color: palette.green, shape: 'bar' }, { label: `Not on site (${Math.max(0, s.totalWorkforce - s.workforceInside)})`, color: palette.blue, shape: 'bar' }]} />
                <p className="text-[11.5px] leading-relaxed text-ink-2">Percentages are calculated from worker gate status in the active scope. Gate moves update this chart immediately.</p>
              </div>
            )}
          </ChartCard>
          <ChartCard title="Project delivery progress" subtitle="Progress reported on each project" className="xl:col-span-2"><ProjectProgressChart projects={d.projects} height={200} /></ChartCard>
          <div className="surface p-5 xl:col-span-2">
            <div className="eyebrow mb-3">Workforce insights</div>
            <div className="grid gap-3 md:grid-cols-3">{insights.workforce.map((item) => <InsightCard key={item.title} {...item} />)}</div>
          </div>
        </div>
      )}

      {view === 'permits' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <ChartCard title="Permit activity" subtitle="Permit to Work pipeline by status" bodyClassName="pt-3"><PermitActivityChart data={d.permitActivity} height={260} /></ChartCard>
          <ChartCard title="Corrective actions" subtitle="NCR / CAPA closure position" bodyClassName="pt-3"><CorrectiveActionsDonut data={d.correctiveActions} height={260} /></ChartCard>
          <RiskCard data={d.riskDistribution} height={236} className="xl:col-span-2" />
          <div className="surface p-5 xl:col-span-2">
            <div className="eyebrow mb-3">Permit & risk insights</div>
            <div className="grid gap-3 md:grid-cols-3">{insights.permits.map((item) => <InsightCard key={item.title} {...item} />)}</div>
          </div>
        </div>
      )}

      {view === 'actions' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <ChartCard title="Contractor performance" subtitle="Compliance score and workers on roll" bodyClassName="pt-3"><ContractorPerformanceList data={d.contractorPerformance} /></ChartCard>
          <ChartCard title="Corrective actions" subtitle="NCR / CAPA closure position" bodyClassName="pt-3"><CorrectiveActionsDonut data={d.correctiveActions} height={250} /></ChartCard>
          <ChartCard title="Project delivery progress" subtitle="Progress reported on each project" className="xl:col-span-2"><ProjectProgressChart projects={d.projects} height={200} /></ChartCard>
          <div className="surface p-5 xl:col-span-2">
            <div className="eyebrow mb-3">Corrective action insights</div>
            <div className="grid gap-3 md:grid-cols-3">{insights.actions.map((item) => <InsightCard key={item.title} {...item} />)}</div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Risk split of the live records, held back while there are too few records for it to mean anything. */
function RiskCard({ data, height, className }: { data: DashboardData['riskDistribution']; height: number; className?: string }) {
  const total = data.reduce((sum, item) => sum + item.value, 0)
  return (
    <ChartCard title="Risk distribution" subtitle={total ? `Records by priority · based on ${total} record${total === 1 ? '' : 's'}` : 'Records by priority'} className={className} bodyClassName="pt-3">
      {total < MIN_RISK_SAMPLE ? (
        <div className="grid place-items-center px-6 text-center" style={{ height }}>
          <div>
            <div className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl border border-line bg-surface-2 text-ink-3"><PieChart size={19} /></div>
            <div className="font-display text-[13.5px] font-semibold text-ink">{total ? `Only ${total} record${total === 1 ? '' : 's'} so far` : 'No records yet'}</div>
            <p className="mx-auto mt-1 max-w-xs text-[11.5px] leading-relaxed text-ink-2">The risk split appears once there are at least {MIN_RISK_SAMPLE} records, so a handful of entries doesn't look like a trend.</p>
          </div>
        </div>
      ) : <RiskDonut data={data} height={height} />}
    </ChartCard>
  )
}

/** The monthly report's headline figures, kept apart from the live-register charts. */
function ReportSummary({ report, onOpen }: { report: MonthlyReport; onOpen: () => void }) {
  const data = report.data
  const obs = data.observations?.month
  const stats = data.statistics ?? {}
  const score = latestScore(data)
  const figures = [
    obs && { label: 'Observations raised', value: formatCount(obs.total), hint: `${closedPercent(obs.closed, obs.total)}% closed · ${formatCount(obs.open)} open` },
    score && { label: 'Site safety score', value: String(score.score), hint: `${score.band ? `${score.band} · ` : ''}${longMonth(score.month)}` },
    stats.safeManHours && { label: 'Safe man-hours', value: formatCount(stats.safeManHours.month), hint: `${formatCount(stats.safeManHours.cumulative)} since start` },
    stats.firstAid && { label: 'First-aid cases', value: formatCount(stats.firstAid.month), hint: stats.nearHits ? `${formatCount(stats.nearHits.month)} near hits` : 'This month' },
  ].filter(Boolean) as Array<{ label: string; value: string; hint: string }>
  return (
    <section className="surface overflow-hidden" aria-label={`From the ${longMonth(report.month)} monthly report`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft px-4 py-3 sm:px-5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-gold-bright/25 bg-gold-soft text-gold"><FileBarChart size={15} /></span>
        <div className="min-w-0 flex-1 basis-[230px]">
          <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-ink">From the {longMonth(report.month)} monthly report</h2>
          <p className="mt-0.5 text-[10.5px] leading-snug text-ink-2">Figures for the whole month, as reported.</p>
        </div>
        <Button variant="secondary" size="xs" icon={<ArrowRight size={12} />} onClick={onOpen}>Open report</Button>
      </div>
      <dl className="grid grid-cols-2 gap-px bg-line-soft lg:grid-cols-4">
        {figures.map((item) => (
          <div key={item.label} className="bg-surface px-4 py-3">
            <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{item.label}</dt>
            <dd className="mt-1 font-display text-[21px] font-semibold leading-none tracking-tight text-ink">{item.value}</dd>
            <dd className="mt-1 text-[10.5px] text-ink-2">{item.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function InsightCard({ title, body, tone, label }: { title: string; body: string; tone: 'success' | 'warning' | 'critical' | 'info'; label?: string }) {
  const tones = { success: 'border-success/25 bg-success-soft', warning: 'border-warning/25 bg-warning-soft', critical: 'border-critical/25 bg-critical-soft', info: 'border-info/25 bg-info-soft' }
  const badges = { success: 'success', warning: 'warning', critical: 'critical', info: 'info' } as const
  const labels = { success: 'Positive', warning: 'Watch', critical: 'Action', info: 'Context' }
  return (
    <div className={`rounded-xl border p-3.5 ${tones[tone]}`}>
      <Badge tone={badges[tone]} className="mb-2">{label ?? labels[tone]}</Badge>
      <div className="text-[12.5px] font-bold leading-snug text-ink">{title}</div>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-2">{body}</p>
    </div>
  )
}
