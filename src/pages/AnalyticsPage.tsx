import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, BarChart3, ClipboardCheck, Download, FileBarChart, ShieldCheck, TrendingUp, Users } from 'lucide-react'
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

  const insights: Record<View, Array<{ title: string; body: string; tone: 'success' | 'warning' | 'critical' | 'info' }>> = {
    safety: [
      { title: `Compliance is ${s.compliance}% (${s.complianceDelta >= 0 ? '+' : ''}${s.complianceDelta} pts)`, body: `Latest month ${latest?.name ?? '—'} scored ${latest?.score ?? '—'}% against the ${s.complianceTarget}% target${previous ? `, compared with ${previous.score}% in ${previous.name}` : ''}.`, tone: s.compliance >= s.complianceTarget ? 'success' : 'warning' },
      { title: `${s.openObservations} open observation${s.openObservations === 1 ? '' : 's'}`, body: `${s.openObservationsOverdue} are past due. ${s.inspectionsCompleted} of ${s.inspectionsTotal} inspections are complete (${s.inspectionRate}%).`, tone: s.openObservationsOverdue > 0 ? 'critical' : 'info' },
      { title: s.daysSinceLti == null ? 'Lost-time injury streak not recorded' : `${s.daysSinceLti} days without a lost-time injury`, body: `${s.nearMiss} near miss${s.nearMiss === 1 ? '' : 'es'} reported (${nearMissRatio}% of all incidents). Near-miss reporting is a leading indicator of reporting culture.`, tone: 'success' },
    ],
    workforce: [
      { title: `${s.workforceInside} of ${s.totalWorkforce} workers inside site`, body: `Peak attendance in the trend window was ${peakManpower.count} on ${peakManpower.name}.`, tone: 'info' },
      { title: `${s.pendingVisitors} visitor pass${s.pendingVisitors === 1 ? '' : 'es'} awaiting decision`, body: 'Pending visitor approvals slow down gate processing and should be cleared before the next shift.', tone: s.pendingVisitors > 2 ? 'warning' : 'info' },
      { title: `Contractor compliance averaging ${avgContractor}%`, body: `${d.contractorPerformance.length} contractor${d.contractorPerformance.length === 1 ? '' : 's'} registered across the active scope.`, tone: avgContractor >= 90 ? 'success' : 'warning' },
    ],
    permits: [
      { title: `${s.activePermits} active permit${s.activePermits === 1 ? '' : 's'}`, body: `${s.pendingPermitApprovals} pending approval and ${s.expiringPermits} expiring soon. Expiring permits need extension or close-out before work continues.`, tone: s.expiringPermits > 0 ? 'warning' : 'success' },
      { title: 'Permit-to-work pipeline', body: d.permitActivity.map((item) => `${item.name}: ${item.count}`).join(' · ') || 'No permits in scope yet.', tone: 'info' },
      { title: 'High-risk work control', body: 'Permits marked Critical or High risk should be verified on site by the area authority before each shift.', tone: 'info' },
    ],
    actions: [
      { title: `${s.openNcr} open NCR${s.openNcr === 1 ? '' : 's'}`, body: `${s.pendingNcr} in progress and ${s.closedNcr} closed. Closure rate ${s.openNcr + s.closedNcr ? Math.round((s.closedNcr / (s.openNcr + s.closedNcr)) * 100) : 100}%.`, tone: s.openNcr > 1 ? 'warning' : 'success' },
      { title: 'Corrective action ageing', body: 'Open NCRs should be assigned an owner and target date; overdue actions escalate to the project manager.', tone: s.pendingNcr > 0 ? 'warning' : 'info' },
      { title: `Inspection completion at ${s.inspectionRate}%`, body: `${s.inspectionsTotal - s.inspectionsCompleted} inspection${s.inspectionsTotal - s.inspectionsCompleted === 1 ? '' : 's'} remain open in this scope.`, tone: s.inspectionRate >= 80 ? 'success' : 'warning' },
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
        description={`Safety, workforce, permit and corrective-action performance for ${scopeLabel}. Every chart reads live project records.`}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={() => doExport('csv')}>CSV</Button>
            <Button variant="secondary" size="sm" icon={<FileBarChart size={13} />} onClick={() => doExport('excel')}>Excel</Button>
            <Button variant="primary" size="sm" icon={<ArrowUpRight size={13} />} onClick={() => navigate('reports')}>Open reports</Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatPill label="Compliance" value={`${s.compliance}%`} tone={s.compliance >= s.complianceTarget ? 'success' : 'gold'} />
        <StatPill label="Workforce inside" value={`${s.workforceInside}/${s.totalWorkforce}`} tone="info" />
        <StatPill label="Active permits" value={s.activePermits} tone="success" />
        <StatPill label="Open NCR" value={s.openNcr} tone={s.openNcr > 0 ? 'warning' : 'success'} />
        <StatPill label="Inspection rate" value={`${s.inspectionRate}%`} tone="neutral" />
        <span className="ml-auto text-[10.5px] text-ink-3">Generated {formatDateTime(d.generatedAt)}</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          value={view}
          onChange={setView}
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
        <div className="grid gap-4 xl:grid-cols-2">
          <ChartCard title="Safety score trend" subtitle="Monthly compliance score against the 95% target" className="xl:col-span-2" bodyClassName="pt-3">
            <SafetyTrendChart data={d.safetyTrend} height={300} />
          </ChartCard>
          <ChartCard title="Risk distribution" subtitle="All records classified by priority" bodyClassName="pt-3"><RiskDonut data={d.riskDistribution} height={236} /></ChartCard>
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
        <div className="grid gap-4 xl:grid-cols-2">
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
        <div className="grid gap-4 xl:grid-cols-2">
          <ChartCard title="Permit activity" subtitle="Permit to Work pipeline by status" bodyClassName="pt-3"><PermitActivityChart data={d.permitActivity} height={260} /></ChartCard>
          <ChartCard title="Corrective actions" subtitle="NCR / CAPA closure position" bodyClassName="pt-3"><CorrectiveActionsDonut data={d.correctiveActions} height={260} /></ChartCard>
          <ChartCard title="Risk distribution" subtitle="All records classified by priority" className="xl:col-span-2" bodyClassName="pt-3"><RiskDonut data={d.riskDistribution} height={236} /></ChartCard>
          <div className="surface p-5 xl:col-span-2">
            <div className="eyebrow mb-3">Permit & risk insights</div>
            <div className="grid gap-3 md:grid-cols-3">{insights.permits.map((item) => <InsightCard key={item.title} {...item} />)}</div>
          </div>
        </div>
      )}

      {view === 'actions' && (
        <div className="grid gap-4 xl:grid-cols-2">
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

function InsightCard({ title, body, tone }: { title: string; body: string; tone: 'success' | 'warning' | 'critical' | 'info' }) {
  const tones = { success: 'border-success/25 bg-success-soft', warning: 'border-warning/25 bg-warning-soft', critical: 'border-critical/25 bg-critical-soft', info: 'border-info/25 bg-info-soft' }
  const badges = { success: 'success', warning: 'warning', critical: 'critical', info: 'info' } as const
  const labels = { success: 'Positive', warning: 'Watch', critical: 'Action', info: 'Context' }
  return (
    <div className={`rounded-xl border p-3.5 ${tones[tone]}`}>
      <Badge tone={badges[tone]} className="mb-2">{labels[tone]}</Badge>
      <div className="text-[12.5px] font-bold leading-snug text-ink">{title}</div>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-2">{body}</p>
    </div>
  )
}
