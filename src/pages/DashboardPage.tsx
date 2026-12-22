import { useQuery } from '@tanstack/react-query'
import {
  Activity, AlertTriangle, ArrowRight, ArrowUpRight, Bookmark, CalendarCheck, CheckCircle2, ClipboardCheck, Clock3, Eye, FileWarning, GripVertical, HardHat, History,
  LayoutGrid, Maximize2, Minimize2, MoveDown, MoveUp, RefreshCw, RotateCcw, Save, ScanLine, Settings2, ShieldCheck, Sparkles, Trash2, TrendingUp, Users, X,
} from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard } from '../lib/api'
import { canCreateType, navByKey } from '../lib/navigation'
import { useLocalStorageState } from '../lib/hooks'
import type { DashboardData, RecordRow } from '../lib/types'
import { cn, formatDate, formatDateTime, formatRelative, greetingFor, humanizeAction, isDueSoon, isOverdue, priorityTone, statusTone } from '../lib/utils'
import { Badge, Button, IconButton } from '../components/ui/primitives'
import { KpiCard } from '../components/ui/kpi-card'
import { ChartCard } from '../components/ui/chart-kit'
import { SegmentedControl, Tabs } from '../components/ui/tabs'
import { EmptyState, ErrorState, KpiSkeleton, Skeleton } from '../components/ui/states'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/menu'
import { useToast } from '../components/ui/toast'
import {
  ContractorPerformanceList, CorrectiveActionsDonut, IncidentCompositionChart, ManpowerChart, PermitActivityChart, RiskDonut, SafetyTrendChart,
} from '../components/analytics/Charts'
import { CauseCard, HazardCard, ManpowerCard, ReportKpiRow, ScoreCard, StaffCard, TrainingCard } from '../components/analytics/MonthlyReportParts'
import { closedPercent, formatCount, latestScore, longMonth, reportHas, reportHeadline, shortMonth } from '../components/analytics/report-format'

type ReportWidgetId = 'report-manpower' | 'report-score' | 'report-training' | 'report-hazards' | 'report-staff' | 'report-causes'
type WidgetId = 'safety-trend' | 'manpower' | 'risk-distribution' | 'permit-activity' | 'contractor-performance' | 'corrective-actions' | 'incident-composition' | 'alerts' | 'approvals' | 'activity-feed' | 'lookahead' | ReportWidgetId
type Domain = 'all' | 'safety' | 'workforce' | 'permits' | 'actions'
interface LayoutItem { id: WidgetId; span: 1 | 2; hidden: boolean }
interface SavedLayout { name: string; layout: LayoutItem[] }

const defaultLayout: LayoutItem[] = [
  { id: 'safety-trend', span: 2, hidden: false },
  { id: 'manpower', span: 1, hidden: false },
  { id: 'risk-distribution', span: 1, hidden: false },
  { id: 'permit-activity', span: 1, hidden: false },
  { id: 'contractor-performance', span: 1, hidden: false },
  { id: 'corrective-actions', span: 1, hidden: false },
  { id: 'incident-composition', span: 1, hidden: false },
  { id: 'alerts', span: 1, hidden: false },
  { id: 'approvals', span: 1, hidden: false },
  { id: 'activity-feed', span: 1, hidden: false },
  { id: 'lookahead', span: 1, hidden: false },
]

/** Layout when the scope has a monthly safety report: the report's charts first, then live register queues. */
const reportLayout: LayoutItem[] = [
  { id: 'report-manpower', span: 1, hidden: false },
  { id: 'report-score', span: 1, hidden: false },
  { id: 'report-hazards', span: 1, hidden: false },
  { id: 'report-staff', span: 1, hidden: false },
  { id: 'report-training', span: 2, hidden: false },
  { id: 'report-causes', span: 1, hidden: false },
  { id: 'alerts', span: 1, hidden: false },
  { id: 'approvals', span: 1, hidden: false },
  { id: 'activity-feed', span: 1, hidden: false },
]

const reportWidgetHas: Record<ReportWidgetId, (report: NonNullable<DashboardData['monthlyReport']>) => boolean> = {
  'report-manpower': reportHas.manpower, 'report-score': reportHas.score, 'report-training': reportHas.training,
  'report-hazards': reportHas.hazards, 'report-staff': reportHas.staff, 'report-causes': reportHas.causes,
}
const isReportWidget = (id: WidgetId): id is ReportWidgetId => id.startsWith('report-')

const widgetMeta: Record<WidgetId, { title: string; domain: Domain | 'ops'; chart: boolean }> = {
  'safety-trend': { title: 'Safety score trend', domain: 'safety', chart: true },
  manpower: { title: 'Manpower attendance', domain: 'workforce', chart: true },
  'risk-distribution': { title: 'Risk distribution', domain: 'safety', chart: true },
  'permit-activity': { title: 'Permit activity', domain: 'permits', chart: true },
  'contractor-performance': { title: 'Contractor performance', domain: 'workforce', chart: true },
  'corrective-actions': { title: 'Corrective actions', domain: 'actions', chart: true },
  'incident-composition': { title: 'Incident composition', domain: 'safety', chart: true },
  alerts: { title: 'Alerts requiring attention', domain: 'ops', chart: false },
  approvals: { title: 'Approvals & pending actions', domain: 'ops', chart: false },
  'activity-feed': { title: 'Recent activity', domain: 'ops', chart: false },
  lookahead: { title: 'Look-ahead', domain: 'ops', chart: false },
  'report-manpower': { title: 'Average manpower', domain: 'workforce', chart: true },
  'report-score': { title: 'Site safety score', domain: 'safety', chart: true },
  'report-training': { title: 'Training and toolbox talks', domain: 'workforce', chart: true },
  'report-hazards': { title: 'Observations by hazard', domain: 'safety', chart: true },
  'report-staff': { title: 'Observations by staff', domain: 'actions', chart: true },
  'report-causes': { title: 'Root causes', domain: 'actions', chart: true },
}

const domainOptions: Array<{ value: Domain; label: string }> = [
  { value: 'all', label: 'All analytics' },
  { value: 'safety', label: 'Safety' },
  { value: 'workforce', label: 'Workforce' },
  { value: 'permits', label: 'Permits' },
  { value: 'actions', label: 'Corrective actions' },
]

function normalizeLayout(saved: LayoutItem[], defaults: LayoutItem[] = defaultLayout): LayoutItem[] {
  const known = new Map(saved.filter((item) => item && widgetMeta[item.id]).map((item) => [item.id, item]))
  const merged = defaults.map((item) => ({ ...item, ...(known.get(item.id) ?? {}) }))
  const extras = saved.filter((item) => item && widgetMeta[item.id] && !defaults.some((entry) => entry.id === item.id))
  return [...merged.filter((item) => (saved.length ? saved.some((entry) => entry.id === item.id) : true)), ...extras].sort((a, b) => {
    const ai = saved.findIndex((entry) => entry.id === a.id)
    const bi = saved.findIndex((entry) => entry.id === b.id)
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
  })
}

export function DashboardPage() {
  const { openAI, openQuickCreate, navigate, openRecord, projectId, projects, context } = useApp()
  const toast = useToast()
  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const d = dashboardQuery.data
  const [domain, setDomain] = useState<Domain>('all')
  const [editMode, setEditMode] = useState(false)
  const [recordLayout, setRecordLayout] = useLocalStorageState<LayoutItem[]>('sentrava.dashboard.layout.v2', defaultLayout)
  const [monthlyLayout, setMonthlyLayout] = useLocalStorageState<LayoutItem[]>('sentrava.dashboard.report-layout.v1', reportLayout)
  // With a monthly report the dashboard leads with the report's figures; its layout is kept separately.
  const reportMode = Boolean(dashboardQuery.data?.monthlyReport)
  const activeDefaults = reportMode ? reportLayout : defaultLayout
  const storedLayout = reportMode ? monthlyLayout : recordLayout
  const setStoredLayout = reportMode ? setMonthlyLayout : setRecordLayout
  const [savedLayouts, setSavedLayouts] = useLocalStorageState<SavedLayout[]>('sentrava.dashboard.layouts.v2', [])
  const [saveOpen, setSaveOpen] = useState(false)
  const [layoutName, setLayoutName] = useState('')
  const [dragId, setDragId] = useState<WidgetId | null>(null)
  const [overId, setOverId] = useState<WidgetId | null>(null)
  const dragRef = useRef<WidgetId | null>(null)
  const layout = useMemo(() => normalizeLayout(storedLayout, activeDefaults), [storedLayout, activeDefaults])
  const activeProject = projects.find((project) => project.id === projectId)

  if (dashboardQuery.isLoading) return <DashboardSkeleton />
  if (dashboardQuery.isError || !d) {
    return (
      <div className="surface mx-auto mt-8 max-w-xl p-6">
        <ErrorState message={(dashboardQuery.error as Error)?.message ?? 'Dashboard data could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} />
      </div>
    )
  }

  const s = d.stats
  const report = d.monthlyReport ?? null
  const reportObs = report?.data.observations?.month
  const reportScore = report ? latestScore(report.data) : null
  const scopeLabel = projectId === 'all' ? `All authorized projects (${d.projects.length})` : activeProject?.name ?? d.projects[0]?.name ?? 'Active project'
  const sparkCounts = d.manpower.map((point) => point.count)
  const ringValue = reportObs ? closedPercent(reportObs.closed, reportObs.total) : s.compliance
  const ppeRequestCreate = navByKey['purchase-request']?.create
  const canRaisePpeRequest = Boolean(ppeRequestCreate) && canCreateType('purchase_request', context)

  // Report widgets only render when this scope's report has the data behind them.
  const available = (id: WidgetId) => !isReportWidget(id) || Boolean(report && reportWidgetHas[id](report))
  const chartVisible = (id: WidgetId) => {
    const meta = widgetMeta[id]
    if (!meta.chart || domain === 'all') return true
    return meta.domain === domain
  }
  const presentDomains = new Set(layout.filter((item) => available(item.id) && widgetMeta[item.id].chart).map((item) => widgetMeta[item.id].domain))
  const shownDomainOptions = domainOptions.filter((option) => option.value === 'all' || presentDomains.has(option.value))
  const liveViews = layout.filter((item) => !item.hidden && available(item.id) && widgetMeta[item.id].chart).length
  const visibleItems = layout.filter((item) => !item.hidden && available(item.id) && chartVisible(item.id))
  const hiddenItems = layout.filter((item) => item.hidden)
  const filteredOutItems = layout.filter((item) => !item.hidden && !chartVisible(item.id))

  const updateLayout = (updater: (current: LayoutItem[]) => LayoutItem[]) => setStoredLayout((current) => updater(normalizeLayout(current, activeDefaults)))
  const moveWidget = (id: WidgetId, direction: -1 | 1) => {
    updateLayout((current) => {
      const list = normalizeLayout(current, activeDefaults)
      const visible = list.filter((item) => !item.hidden)
      const visibleIndex = visible.findIndex((item) => item.id === id)
      const target = visible[visibleIndex + direction]
      if (!target) return current
      const from = list.findIndex((item) => item.id === id)
      const to = list.findIndex((item) => item.id === target.id)
      const next = [...list]
      ;[next[from], next[to]] = [next[to], next[from]]
      return next
    })
  }
  const reorderBefore = (source: WidgetId, target: WidgetId) => {
    if (source === target) return
    updateLayout((current) => {
      const list = [...normalizeLayout(current, activeDefaults)]
      const from = list.findIndex((item) => item.id === source)
      const to = list.findIndex((item) => item.id === target)
      if (from < 0 || to < 0) return current
      const [moved] = list.splice(from, 1)
      list.splice(to, 0, moved)
      return list
    })
  }
  const toggleSpan = (id: WidgetId) => updateLayout((current) => current.map((item) => (item.id === id ? { ...item, span: item.span === 2 ? 1 : 2 } : item)))
  const toggleHidden = (id: WidgetId, hidden: boolean) => updateLayout((current) => current.map((item) => (item.id === id ? { ...item, hidden } : item)))

  const applyLayout = (next: LayoutItem[], silent = false) => {
    setStoredLayout(next.map((item) => ({ ...item })))
    if (!silent) toast.toast({ title: 'Dashboard layout applied', description: 'Widget order, widths and visibility were restored from your saved layout.', variant: 'info' })
  }
  const saveNamedLayout = () => {
    const name = layoutName.trim()
    if (!name) return
    setSavedLayouts((current) => [...current.filter((entry) => entry.name.toLowerCase() !== name.toLowerCase()), { name, layout: layout.map((item) => ({ ...item })) }])
    setLayoutName('')
    setSaveOpen(false)
    toast.success(`Layout “${name}” saved`, 'Apply it any time from Saved layouts.')
  }

  const renderWidget = (id: WidgetId): ReactNode => {
    switch (id) {
      case 'safety-trend':
        return (
          <ChartCard title="Safety score trend" subtitle="Monthly compliance score against the 95% target" action={<Badge tone="gold"><TrendingUp size={11} className="mr-1" />{s.compliance}% now</Badge>} bodyClassName="pt-3">
            <SafetyTrendChart data={d.safetyTrend} height={270} />
          </ChartCard>
        )
      case 'manpower':
        return (
          <ChartCard title="Manpower attendance" subtitle="Daily workforce presence on site (last 7 working days)" action={<Badge tone="info">{s.workforceInside} inside now</Badge>} bodyClassName="pt-3">
            <ManpowerChart data={d.manpower} height={228} />
          </ChartCard>
        )
      case 'risk-distribution':
        return (
          <ChartCard title="Risk distribution" subtitle="Records classified by inherent risk priority" bodyClassName="pt-3">
            <RiskDonut data={d.riskDistribution} height={228} />
          </ChartCard>
        )
      case 'permit-activity':
        return (
          <ChartCard title="Permit activity" subtitle="Permit to Work pipeline by workflow state" action={<Badge tone="success">{s.activePermits} active</Badge>} bodyClassName="pt-3">
            <PermitActivityChart data={d.permitActivity} height={228} />
          </ChartCard>
        )
      case 'contractor-performance':
        return (
          <ChartCard title="Contractor performance" subtitle="Compliance score and workforce on roll by contractor" bodyClassName="pt-3">
            <ContractorPerformanceList data={d.contractorPerformance} />
          </ChartCard>
        )
      case 'corrective-actions':
        return (
          <ChartCard title="Corrective actions" subtitle="NCR / CAPA closure position" action={<Badge tone={s.openNcr > 0 ? 'warning' : 'success'}>{s.openNcr} open</Badge>} bodyClassName="pt-3">
            <CorrectiveActionsDonut data={d.correctiveActions} height={228} />
          </ChartCard>
        )
      case 'incident-composition':
        return (
          <ChartCard title="Incident composition" subtitle="Near miss, lost-time and other incident categories" action={<Badge tone={s.lostTime > 0 ? 'critical' : 'success'}>{s.daysSinceLti == null ? `${s.incidents} recorded` : `${s.daysSinceLti} days no LTI`}</Badge>} bodyClassName="pt-3">
            <IncidentCompositionChart stats={s} height={228} />
          </ChartCard>
        )
      case 'alerts':
        return (
          <ChartCard title="Alerts requiring attention" subtitle="Open items that are due, expiring, overdue or low on stock" action={<span className="rounded-md bg-critical-soft px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] text-critical">{d.alerts.length} flagged</span>} bodyClassName="px-0 pb-0 pt-1 sm:px-0">
            {d.alerts.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={21} />} title="No active alerts" description="Nothing is overdue, expiring or low on stock in this scope." className="py-8" />
            ) : (
              <ul className="divide-y divide-line-soft">
                {d.alerts.slice(0, 6).map((record) => (
                  <li key={record.id}>
                    <button type="button" onClick={() => openRecord({ id: record.id, type: record.type, module: record.module })} className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-2 sm:px-5">
                      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg border', record.priority === 'Critical' ? 'border-critical/25 bg-critical-soft text-critical' : 'border-warning/25 bg-warning-soft text-warning')}>
                        {record.priority === 'Critical' ? <AlertTriangle size={14} /> : <Clock3 size={14} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2"><span className="truncate text-[12.5px] font-bold text-ink">{record.name}</span><span className="hidden shrink-0 font-mono text-[10px] font-bold text-gold sm:inline">{record.code}</span></span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] text-ink-3">
                          <span>{record.owner}</span><span>·</span><span className={isOverdue(record.date, record.status) ? 'font-bold text-critical' : ''}>{isOverdue(record.date, record.status) ? 'Overdue' : isDueSoon(record.date) ? 'Due soon' : 'Due'} {formatDate(record.date)}</span>
                        </span>
                      </span>
                      <Badge tone={statusTone(record.status)} className="hidden shrink-0 sm:inline-flex">{record.status}</Badge>
                      <ArrowUpRight size={14} className="shrink-0 text-ink-3 transition-colors group-hover:text-gold" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line-soft px-4 py-2.5 sm:px-5"><button type="button" onClick={() => navigate('observations')} className="inline-flex items-center gap-1 text-[11px] font-bold text-gold hover:underline">Open observations register <ArrowRight size={11} /></button></div>
          </ChartCard>
        )
      case 'approvals':
        return (
          <ChartCard title="Approvals & pending actions" subtitle="Drafts, pending approvals and verification queues" action={<Badge tone="warning">{d.approvals.length} in queue</Badge>} bodyClassName="px-0 pb-0 pt-1 sm:px-0">
            {d.approvals.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={21} />} title="Nothing waiting for approval" description="New drafts and submissions will appear here." className="py-8" />
            ) : (
              <ul className="divide-y divide-line-soft">
                {d.approvals.slice(0, 6).map((record) => (
                  <li key={record.id}>
                    <button type="button" onClick={() => openRecord({ id: record.id, type: record.type, module: record.module })} className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-2 sm:px-5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2"><Activity size={14} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-bold text-ink">{record.name}</span>
                        <span className="mt-0.5 block truncate text-[10.5px] text-ink-3"><span className="font-mono font-bold text-gold">{record.code}</span> · {record.owner} · {record.module}</span>
                      </span>
                      <Badge tone={statusTone(record.status)} className="shrink-0">{record.status}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line-soft px-4 py-2.5 sm:px-5"><button type="button" onClick={() => navigate('command-centre')} className="inline-flex items-center gap-1 text-[11px] font-bold text-gold hover:underline">Open command centre <ArrowRight size={11} /></button></div>
          </ChartCard>
        )
      case 'activity-feed':
        return (
          <ChartCard title="Recent activity" subtitle="Workflow transitions and gate actions across the active scope" action={<History size={14} className="text-ink-3" />} bodyClassName="px-0 pb-0 pt-1 sm:px-0">
            {d.activityFeed.length === 0 ? (
              <EmptyState icon={<History size={21} />} title="No activity yet" description="Workflow transitions and gate actions will be listed here." className="py-8" />
            ) : (
              <ol className="divide-y divide-line-soft">
                {d.activityFeed.slice(0, 6).map((event) => (
                  <li key={event.id} className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2"><CheckCircle2 size={12} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11.5px] leading-snug text-ink"><span className="font-bold">{humanizeAction(event.action)}</span>{event.recordCode ? <> on <span className="font-mono text-[10.5px] font-bold text-gold">{event.recordCode}</span></> : null}</div>
                      <div className="mt-0.5 truncate text-[10.5px] text-ink-3">{event.actorId} · {event.fromStatus ? `${event.fromStatus} → ${event.toStatus}` : event.toStatus} · {formatRelative(event.createdAt)}</div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <div className="border-t border-line-soft px-4 py-2.5 sm:px-5"><button type="button" onClick={() => navigate('audit-logs')} className="inline-flex items-center gap-1 text-[11px] font-bold text-gold hover:underline">View full audit trail <ArrowRight size={11} /></button></div>
          </ChartCard>
        )
      case 'lookahead':
        return <LookaheadWidget d={d} onOpen={(record) => openRecord({ id: record.id, type: record.type, module: record.module })} />
      case 'report-manpower':
        return report ? <ManpowerCard report={report} /> : null
      case 'report-score':
        return report ? <ScoreCard report={report} /> : null
      case 'report-training':
        return report ? <TrainingCard report={report} /> : null
      case 'report-hazards':
        return report ? <HazardCard report={report} limit={8} /> : null
      case 'report-staff':
        return report ? <StaffCard report={report} /> : null
      case 'report-causes':
        return report ? <CauseCard report={report} /> : null
      default:
        return null
    }
  }

  return (
    <div className="space-y-5">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-[1.35rem] border border-line bg-[linear-gradient(118deg,rgba(141,185,240,.36)_0%,rgba(233,232,248,.9)_48%,rgba(245,182,158,.34)_100%)] p-5 text-ink shadow-[var(--shadow-card)] sm:p-6 lg:p-7">
        <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-40" />
        <div className="pointer-events-none absolute -right-24 -top-32 size-[420px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.42), transparent 64%)' }} />
        <div className="pointer-events-none absolute -bottom-36 left-1/3 size-[360px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(245,182,158,.34), transparent 66%)' }} />
        <div className="relative flex flex-col gap-6 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.2em] text-gold">
              <span className="h-px w-6 bg-gold-bright/70" />{new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}
              <span className="rounded-full border border-line bg-surface/70 px-2 py-0.5 tracking-[0.12em] text-ink-2 backdrop-blur">{report ? `Monthly safety report · ${longMonth(report.month)}` : d.dataset === 'sample' ? 'Seeded workspace dataset' : 'Live workspace'}</span>
            </div>
            <h1 className="mt-3 font-display text-[28px] font-semibold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[36px]">{greetingFor()}, {context?.authMode === 'session' ? (context.name?.trim().split(/\s+/)[0] || 'there') : 'there'}.</h1>
            <p className="mt-2.5 max-w-2xl text-[12.5px] leading-relaxed text-ink-2 sm:text-[13.5px]">
              {report ? reportHeadline(report, scopeLabel) : (
                <>{scopeLabel} is at <span className="font-bold text-gold">{s.compliance}% safety compliance</span> against a {s.complianceTarget}% target, with {s.workforceInside} of {s.totalWorkforce} workers inside, {s.activePermits} active permits and {d.alerts.length} item{d.alerts.length === 1 ? '' : 's'} needing attention.</>
              )}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" icon={<Sparkles size={14} />} onClick={() => openAI('Give me today’s safety briefing')}>Ask Biggie for today’s briefing</Button>
              {canRaisePpeRequest && ppeRequestCreate && (
                <Button variant="secondary" size="sm" icon={<HardHat size={14} className="text-gold" />} onClick={() => openQuickCreate(ppeRequestCreate)}>Raise PPE / material request</Button>
              )}
              {context?.canUseGate && <button type="button" onClick={() => navigate('worker-entry')} className="inline-flex h-8 items-center gap-2 rounded-[0.6rem] border border-line bg-surface/70 px-3 text-[12px] font-semibold text-ink backdrop-blur transition-colors hover:border-gold-bright/50 hover:bg-surface"><ScanLine size={14} className="text-gold" />Open gate terminal</button>}
              {report && <button type="button" onClick={() => navigate('monthly-report')} className="inline-flex h-8 items-center gap-2 rounded-[0.6rem] border border-line bg-surface/70 px-3 text-[12px] font-semibold text-ink backdrop-blur transition-colors hover:border-gold-bright/50 hover:bg-surface"><CalendarCheck size={14} className="text-gold" />Open monthly report</button>}
              {!d.workspace && <button type="button" onClick={() => navigate('project-overview')} className="inline-flex h-8 items-center gap-2 rounded-[0.6rem] border border-line bg-surface/70 px-3 text-[12px] font-semibold text-ink backdrop-blur transition-colors hover:border-gold-bright/50 hover:bg-surface"><LayoutGrid size={14} className="text-gold" />Site map</button>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-4 sm:gap-6">
            <div className="relative grid size-[132px] shrink-0 place-items-center rounded-full bg-surface/60 shadow-[var(--shadow-card)] backdrop-blur">
              <svg viewBox="0 0 128 128" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
                <circle cx="64" cy="64" r="52" fill="none" stroke="var(--border)" strokeWidth="10" />
                <circle cx="64" cy="64" r="52" fill="none" stroke="var(--gold-bright)" strokeWidth="10" strokeLinecap="round" strokeDasharray={2 * Math.PI * 52} strokeDashoffset={2 * Math.PI * 52 * (1 - Math.min(100, ringValue) / 100)} />
              </svg>
              <div className="text-center">
                <div className="font-display text-[30px] font-semibold leading-none tracking-tight text-ink">{ringValue}%</div>
                <div className="mt-1 text-[9px] font-extrabold uppercase tracking-[0.16em] text-ink-3">{reportObs ? 'Closed' : 'Compliance'}</div>
                {reportObs ? (
                  reportScore && <div className="mt-1.5 inline-flex items-center gap-0.5 rounded-md bg-surface-3 px-1.5 py-0.5 text-[9.5px] font-extrabold text-ink-2">Score {reportScore.score} · {shortMonth(reportScore.month)}</div>
                ) : (
                  <div className={cn('mt-1.5 inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[9.5px] font-extrabold', s.complianceDelta >= 0 ? 'bg-success-soft text-success' : 'bg-critical-soft text-critical')}>{s.complianceDelta >= 0 ? '▲' : '▼'} {Math.abs(s.complianceDelta)} pts</div>
                )}
              </div>
            </div>
            <div className="grid min-w-[170px] gap-2.5">
              {(report ? [
                { label: 'Average manpower', value: formatCount(report.data.averageManpower), icon: Users, tone: 'text-info' },
                { label: 'Open observations', value: formatCount(reportObs?.open), icon: Eye, tone: 'text-warning' },
                { label: 'Safe man-hours', value: formatCount(report.data.statistics?.safeManHours?.month), icon: ShieldCheck, tone: 'text-success' },
              ] : [
                { label: 'Inside site now', value: `${d.gateSummary.inside} / ${s.totalWorkforce}`, icon: Users, tone: 'text-info' },
                { label: 'Alerts flagged', value: String(d.alerts.length), icon: AlertTriangle, tone: 'text-warning' },
                { label: 'Approval queue', value: String(d.approvals.length), icon: ClipboardCheck, tone: 'text-success' },
              ]).map((item) => {
                const Icon = item.icon
                return (
                  <div key={item.label} className="flex items-center gap-3 rounded-xl border border-line bg-surface/70 px-3 py-2 backdrop-blur">
                    <Icon size={15} className={item.tone} />
                    <div className="min-w-0 flex-1"><div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-3">{item.label}</div><div className="font-display text-[15px] font-semibold leading-tight text-ink">{item.value}</div></div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 8 KPI cards: the report's figures when there is a monthly report */}
      {report ? <ReportKpiRow report={report} /> : (
      <section aria-label="Key performance indicators" className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Safety compliance" value={s.compliance} decimals={1} suffix="%" icon={<ShieldCheck size={17} />} tone="gold" progress={s.compliance} progressTone={s.compliance >= s.complianceTarget ? 'success' : 'gold'} trend={{ value: s.complianceDelta, label: 'pts' }} hint={`Target ${s.complianceTarget}%`} />
        <KpiCard label="Workforce inside site" value={s.workforceInside} suffix={`/ ${s.totalWorkforce}`} icon={<Users size={17} />} tone="info" progress={s.totalWorkforce ? Math.round((s.workforceInside / s.totalWorkforce) * 100) : 0} hint="Inside site now" sparkline={sparkCounts} />
        <KpiCard label="Active permits" value={s.activePermits} icon={<ShieldCheck size={17} />} tone="success" hint={`${s.pendingPermitApprovals} pending · ${s.expiringPermits} expiring`} />
        <KpiCard label="Open observations" value={s.openObservations} icon={<Eye size={17} />} tone="warning" hint={`${s.openObservationsOverdue} overdue for closure`} />
        <KpiCard label="Open NCRs" value={s.openNcr} icon={<FileWarning size={17} />} tone="critical" hint={`${s.pendingNcr} in progress · ${s.closedNcr} closed`} />
        <KpiCard label="Incidents recorded" value={s.incidents} icon={<AlertTriangle size={17} />} tone="violet" hint={s.daysSinceLti == null ? `${s.nearMiss} near miss` : `${s.nearMiss} near miss · ${s.daysSinceLti} days no LTI`} />
        <KpiCard label="Inspection completion" value={s.inspectionRate} suffix="%" icon={<ClipboardCheck size={17} />} tone="info" progress={s.inspectionRate} progressTone={s.inspectionRate >= 80 ? 'success' : 'warning'} hint={`${s.inspectionsCompleted} of ${s.inspectionsTotal} completed`} />
        <KpiCard label="Pending approvals" value={s.pendingApprovals} icon={<Clock3 size={17} />} tone="warning" hint={`${s.pendingVisitors} visitor passes pending`} />
      </section>
      )}

      {/* Dashboard toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden text-[10px] font-extrabold uppercase tracking-[0.15em] text-ink-3 sm:inline">Analytics views</span>
          <SegmentedControl options={shownDomainOptions} value={domain} onChange={setDomain} className="flex-wrap" />
          <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[10.5px] font-semibold text-ink-2">{liveViews} {report ? 'report' : 'live'} view{liveViews === 1 ? '' : 's'}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" size="sm" icon={<Bookmark size={13} />}>Saved layouts{savedLayouts.length > 0 && <span className="ml-1 rounded-md bg-gold-soft px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-gold">{savedLayouts.length}</span>}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[260px]">
              <DropdownMenuLabel>Saved layouts</DropdownMenuLabel>
              {savedLayouts.length === 0 && <div className="px-2.5 py-2 text-[11px] leading-relaxed text-ink-3">No saved layouts yet. Rearrange widgets in Customize mode and save the arrangement here.</div>}
              {savedLayouts.map((entry, index) => (
                <div key={entry.name} className="flex items-center gap-1 pr-1">
                  <DropdownMenuItem onSelect={() => applyLayout(normalizeLayout(entry.layout, activeDefaults))} className="flex-1"><LayoutGrid size={13} className="text-gold" /><span className="truncate">{entry.name}</span></DropdownMenuItem>
                  <button type="button" onClick={() => { setSavedLayouts((current) => current.filter((_, i) => i !== index)); toast.toast({ title: `Layout “${entry.name}” deleted`, variant: 'info' }) }} className="grid size-7 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-critical-soft hover:text-critical" aria-label={`Delete layout ${entry.name}`}><Trash2 size={12} /></button>
                </div>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { setLayoutName(''); setSaveOpen(true) }}><Save size={13} />Save current layout as…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { applyLayout(activeDefaults, true); toast.toast({ title: 'Dashboard reset to default layout', variant: 'info' }) }}><RotateCcw size={13} />Reset to default</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton label="Refresh dashboard" onClick={() => { void dashboardQuery.refetch() }} className="border border-line bg-surface"><RefreshCw size={14} className={cn(dashboardQuery.isFetching && 'animate-spin')} /></IconButton>
          <Button variant={editMode ? 'primary' : 'secondary'} size="sm" icon={editMode ? <CheckCircle2 size={13} /> : <Settings2 size={13} />} onClick={() => { setEditMode((current) => !current); if (editMode) setDomain('all') }}>{editMode ? 'Done customizing' : 'Customize dashboard'}</Button>
        </div>
      </div>

      {editMode && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-gold-bright/25 bg-gold-soft px-3.5 py-2.5 text-[11.5px] text-ink-2 animate-fade-in">
          <span className="inline-flex items-center gap-1.5 font-bold text-gold"><GripVertical size={14} />Customize mode</span>
          <span>Drag the handle (or use arrows) to reorder widgets, widen or narrow them, or hide what you don’t need.</span>
          <span className="ml-auto hidden items-center gap-1.5 text-[10.5px] text-ink-3 sm:inline"><Clock3 size={11} />Auto-saved · updated {formatDateTime(new Date().toISOString())}</span>
        </div>
      )}

      {/* Widget grid */}
      {visibleItems.length === 0 && filteredOutItems.length === 0 && hiddenItems.length === 0 ? (
        <div className="surface p-8"><EmptyState icon={<LayoutGrid size={22} />} title="All widgets are hidden" description="Turn on Customize dashboard and restore the widgets you want to see." action={<Button variant="primary" size="sm" icon={<RotateCcw size={13} />} onClick={() => applyLayout(activeDefaults)}>Reset layout</Button>} /></div>
      ) : (
        <section aria-label="Dashboard widgets" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {visibleItems.map((item) => {
            const meta = widgetMeta[item.id]
            const spanClass = item.span === 2 ? 'xl:col-span-2' : ''
            if (!editMode) return <div key={item.id} className={cn('min-w-0', spanClass)}>{renderWidget(item.id)}</div>
            const visibleBefore = visibleItems.filter((entry) => !widgetMeta[entry.id].chart || chartVisible(entry.id))
            const visibleIndex = visibleBefore.findIndex((entry) => entry.id === item.id)
            return (
              <div
                key={item.id}
                className={cn('min-w-0 rounded-[1.05rem] transition-all', spanClass, dragId === item.id && 'opacity-45', overId === item.id && dragId !== item.id && 'ring-2 ring-gold-bright ring-offset-2 ring-offset-canvas')}
                onDragOver={(event) => { if (!dragRef.current) return; event.preventDefault(); if (overId !== item.id) setOverId(item.id) }}
                onDrop={(event) => { event.preventDefault(); const source = dragRef.current; dragRef.current = null; setDragId(null); setOverId(null); if (source) reorderBefore(source, item.id) }}
              >
                <div className="mb-1.5 flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-2 px-2 py-1.5">
                  <span
                    draggable
                    onDragStart={(event) => { dragRef.current = item.id; setDragId(item.id); event.dataTransfer.effectAllowed = 'move'; try { event.dataTransfer.setData('text/plain', item.id) } catch { /* ignore */ } }}
                    onDragEnd={() => { dragRef.current = null; setDragId(null); setOverId(null) }}
                    className="inline-flex cursor-grab items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-bold text-ink-2 hover:bg-surface-3 active:cursor-grabbing"
                    title="Drag to reorder"
                  ><GripVertical size={13} /><span className="max-w-[170px] truncate">{meta.title}</span></span>
                  <span className="ml-auto flex items-center gap-0.5">
                    <IconButton label={`Move ${meta.title} up`} disabled={visibleIndex <= 0} onClick={() => moveWidget(item.id, -1)} className="size-7 rounded-lg"><MoveUp size={13} /></IconButton>
                    <IconButton label={`Move ${meta.title} down`} disabled={visibleIndex === -1 || visibleIndex >= visibleBefore.length - 1} onClick={() => moveWidget(item.id, 1)} className="size-7 rounded-lg"><MoveDown size={13} /></IconButton>
                    <IconButton label={item.span === 2 ? `Narrow ${meta.title}` : `Widen ${meta.title}`} onClick={() => toggleSpan(item.id)} className="size-7 rounded-lg">{item.span === 2 ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</IconButton>
                    <IconButton label={`Hide ${meta.title}`} onClick={() => toggleHidden(item.id, true)} className="size-7 rounded-lg hover:bg-critical-soft hover:text-critical"><X size={13} /></IconButton>
                  </span>
                </div>
                <div className="pointer-events-none select-none opacity-95">{renderWidget(item.id)}</div>
              </div>
            )
          })}
          {hiddenItems.length > 0 && (
            <div className="xl:col-span-2">
              <div className="rounded-xl border border-dashed border-line bg-surface-2/50 p-3.5">
                <div className="eyebrow mb-2">Hidden widgets · {hiddenItems.length}</div>
                <div className="flex flex-wrap gap-1.5">
                  {hiddenItems.map((item) => (
                    <button key={item.id} type="button" onClick={() => toggleHidden(item.id, false)} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-2 transition-colors hover:border-gold-bright/40 hover:text-ink"><Eye size={12} />Restore {widgetMeta[item.id].title}</button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {editMode && domain !== 'all' && <p className="text-[11px] text-ink-3">Analytics widgets are filtered to “{domainOptions.find((option) => option.value === domain)?.label}”. Switch to “All analytics” to customize every widget.</p>}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent variant="center" className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save dashboard layout</DialogTitle>
            <DialogDescription>Give this arrangement a name. Layouts are stored on this device for the current browser.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="layout-name" className="label">Layout name</label>
            <input id="layout-name" value={layoutName} onChange={(event) => setLayoutName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveNamedLayout() } }} className="field" placeholder="e.g. Safety stand-up view" maxLength={40} autoFocus />
            <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px] text-ink-2">
              {layout.filter((item) => !item.hidden).slice(0, 6).map((item) => <span key={item.id} className="rounded-md border border-line bg-surface-2 px-2 py-1">{widgetMeta[item.id].title}{item.span === 2 ? ' · wide' : ''}</span>)}
              {layout.filter((item) => !item.hidden).length > 6 && <span className="rounded-md px-1.5 py-1 text-ink-3">+{layout.filter((item) => !item.hidden).length - 6} more</span>}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button variant="primary" size="sm" disabled={!layoutName.trim()} onClick={saveNamedLayout} icon={<Save size={13} />}>Save layout</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function LookaheadWidget({ d, onOpen }: { d: DashboardData; onOpen: (record: RecordRow) => void }) {
  const [tab, setTab] = useState('certificates')
  const lists: Record<string, RecordRow[]> = { certificates: d.expiringCertificates, inspections: d.upcomingInspections, inductions: d.upcomingInductions }
  const rows = lists[tab] ?? []
  const labels: Record<string, { name: string; empty: string }> = {
    certificates: { name: 'Equipment certificates', empty: 'No equipment inspections due or expiring.' },
    inspections: { name: 'Upcoming inspections', empty: 'No open inspections scheduled.' },
    inductions: { name: 'Upcoming inductions', empty: 'No inductions scheduled.' },
  }
  return (
    <ChartCard
      title="Look-ahead"
      subtitle="Certificates, inspections and inductions coming due"
      action={<Tabs size="sm" value={tab} onValueChange={setTab} tabs={[{ id: 'certificates', label: 'Certificates', count: d.expiringCertificates.length }, { id: 'inspections', label: 'Inspections', count: d.upcomingInspections.length }, { id: 'inductions', label: 'Inductions', count: d.upcomingInductions.length }]} />}
      bodyClassName="px-0 pb-0 pt-1 sm:px-0"
    >
      {rows.length === 0 ? (
        <EmptyState icon={<CheckCircle2 size={21} />} title={`${labels[tab].name} clear`} description={labels[tab].empty} className="py-8" />
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.map((record) => (
            <li key={record.id}>
              <button type="button" onClick={() => onOpen(record)} className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-2 sm:px-5">
                <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg border', isDueSoon(record.date) ? 'border-warning/25 bg-warning-soft text-warning' : 'border-line bg-surface-2 text-ink-2')}><Clock3 size={14} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-bold text-ink">{record.name}</span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-ink-3"><span className="font-mono font-bold text-gold">{record.code}</span> · {record.owner} · {record.location || record.module}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-mono text-[11px] font-bold text-ink">{formatDate(record.date)}</span>
                  <Badge tone={priorityTone(record.priority)} className="mt-1">{record.priority ?? record.status}</Badge>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-line-soft px-4 py-2.5 sm:px-5"><div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-3"><span>{d.kpis.projects} active project{d.kpis.projects === 1 ? '' : 's'}</span><span>·</span><span>{d.kpis.openObservations} open observation{d.kpis.openObservations === 1 ? '' : 's'}</span><span>·</span><span>{d.kpis.activePermits} active permit{d.kpis.activePermits === 1 ? '' : 's'}</span></div></div>
    </ChartCard>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-5">
      <div className="h-[228px] rounded-[1.35rem] border border-line bg-surface skeleton" />
      <KpiSkeleton count={8} />
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="surface p-5 xl:col-span-2"><Skeleton className="h-4 w-40" /><Skeleton className="mt-4 h-[250px] w-full rounded-xl" /></div>
        {[...Array(4)].map((_, index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-36" /><Skeleton className="mt-4 h-[220px] w-full rounded-xl" /></div>)}
      </div>
    </div>
  )
}
