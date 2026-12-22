import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, Bookmark, Check, ChevronRight, ClipboardCheck, Clock3, Eye, FileWarning, GripVertical, History, LayoutGrid, Maximize2, Minimize2,
  MoveDown, MoveUp, RefreshCw, RotateCcw, Save, Settings2, ShieldCheck, Trash2, Users, X,
} from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard } from '../lib/api'
import { canCreateType, navByKey } from '../lib/navigation'
import { useLocalStorageState, useNow } from '../lib/hooks'
import type { DashboardData, RecordRow } from '../lib/types'
import { cn, formatDate, formatRelative, isDueSoon, isOverdue, priorityTone, statusTone } from '../lib/utils'
import { Badge, Button, IconButton, SignMark } from '../components/ui/primitives'
import { KpiCard } from '../components/ui/kpi-card'
import { ChartCard } from '../components/ui/chart-kit'
import { SegmentedControl, Tabs } from '../components/ui/tabs'
import { EmptyState, ErrorState, InlineAlert, KpiSkeleton, Skeleton } from '../components/ui/states'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/menu'
import { useToast } from '../components/ui/toast'
import {
  ContractorPerformanceList, CorrectiveActionsChart, IncidentCompositionChart, ManpowerChart, PermitActivityChart, RiskDistributionChart, SafetyTrendChart,
} from '../components/analytics/Charts'
import { CauseCard, HazardCard, ManpowerCard, ReportKpiRow, ScoreCard, StaffCard, TrainingCard } from '../components/analytics/MonthlyReportParts'
import { SiteBoard } from '../components/analytics/SiteBoard'
import { activityActor, activitySentence, isDocumentType } from '../components/analytics/activity-format'
import { recordsBoardCells, recordsHeadline, reportBoardCells } from '../components/analytics/board-cells'
import { longMonth, plural, reportHas, reportHeadline } from '../components/analytics/report-format'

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

/** Layout when the scope has a monthly safety report: the report's charts first, then the lists from the live registers. */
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
  'safety-trend': { title: 'Safety compliance by month', domain: 'safety', chart: true },
  manpower: { title: 'Workers on site by day', domain: 'workforce', chart: true },
  'risk-distribution': { title: 'Records by risk level', domain: 'safety', chart: true },
  'permit-activity': { title: 'Permits to work by step', domain: 'permits', chart: true },
  'contractor-performance': { title: 'Contractor compliance', domain: 'workforce', chart: true },
  'corrective-actions': { title: 'Non-conformance reports', domain: 'actions', chart: true },
  'incident-composition': { title: 'Incidents by kind', domain: 'safety', chart: true },
  alerts: { title: 'Needs attention', domain: 'ops', chart: false },
  approvals: { title: 'Waiting for approval', domain: 'ops', chart: false },
  'activity-feed': { title: 'Recent activity', domain: 'ops', chart: false },
  lookahead: { title: 'Coming up', domain: 'ops', chart: false },
  'report-manpower': { title: 'Average manpower', domain: 'workforce', chart: true },
  'report-score': { title: 'Site safety score', domain: 'safety', chart: true },
  'report-training': { title: 'Training and toolbox talks', domain: 'workforce', chart: true },
  'report-hazards': { title: 'Observations by hazard', domain: 'safety', chart: true },
  'report-staff': { title: 'Observations by staff', domain: 'actions', chart: true },
  'report-causes': { title: 'Root causes', domain: 'actions', chart: true },
}

const domainOptions: Array<{ value: Domain; label: string }> = [
  { value: 'all', label: 'All charts' },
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

/** A list card's body: no side padding, so the rows run edge to edge under the header. */
const listBody = 'px-0 pb-0 pt-3 sm:px-0'

/** One pressable row in a list card. */
function RowButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 sm:px-5">{children}</button>
}

/** The strip at the foot of a list card, with one or two links to the full register. */
function CardFooter({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-6 border-t border-line-soft px-4 py-1 sm:px-5">{children}</div>
}

function FooterLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="inline-flex min-h-10 items-center text-left text-label font-semibold text-action hover:underline">{children}</button>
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
  // The date on the board; checked every few minutes so a dashboard left open rolls over at midnight.
  const now = useNow(300_000)

  if (dashboardQuery.isLoading) return <DashboardSkeleton />
  if (dashboardQuery.isError || !d) {
    return (
      <div className="mx-auto mt-8 max-w-xl">
        <ErrorState message={(dashboardQuery.error as Error)?.message ?? 'The dashboard could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} />
      </div>
    )
  }

  const s = d.stats
  const report = d.monthlyReport ?? null
  const manyProjects = projectId === 'all' && d.projects.length > 1
  const siteName = manyProjects ? 'All your projects' : activeProject?.name ?? d.projects[0]?.name ?? 'Your project'
  const boardCaption = report
    ? `Site safety board, ${longMonth(report.month)}`
    : `Site safety board${manyProjects ? `, ${d.projects.length} projects` : ''}, ${d.dataset === 'sample' ? 'sample data' : 'live records'}`
  const today = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(now))
  const sparkCounts = d.manpower.map((point) => point.count)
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
    if (!silent) toast.toast({ title: 'Layout applied', description: 'The cards are back in the order, width and visibility you saved.', variant: 'info' })
  }
  const saveNamedLayout = () => {
    const name = layoutName.trim()
    if (!name) return
    setSavedLayouts((current) => [...current.filter((entry) => entry.name.toLowerCase() !== name.toLowerCase()), { name, layout: layout.map((item) => ({ ...item })) }])
    setLayoutName('')
    setSaveOpen(false)
    toast.success(`Layout “${name}” saved`, 'Apply it any time from Saved layouts.')
  }
  const open = (record: RecordRow) => openRecord({ id: record.id, type: record.type, module: record.module })

  const renderWidget = (id: WidgetId): ReactNode => {
    switch (id) {
      case 'safety-trend':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle={`Monthly compliance score against the ${s.complianceTarget}% target`} bodyClassName="pt-3">
            <SafetyTrendChart data={d.safetyTrend} height={270} target={s.complianceTarget} />
          </ChartCard>
        )
      case 'manpower':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="The last 7 working days" action={<Badge tone="neutral">{plural(s.workforceInside, 'worker')} on site now</Badge>} bodyClassName="pt-3">
            <ManpowerChart data={d.manpower} height={228} />
          </ChartCard>
        )
      case 'risk-distribution':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="All records that carry a risk level, most serious first" bodyClassName="pt-3">
            <RiskDistributionChart data={d.riskDistribution} />
          </ChartCard>
        )
      case 'permit-activity':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Where each permit stands, from draft to closed" bodyClassName="pt-3">
            <PermitActivityChart data={d.permitActivity} />
          </ChartCard>
        )
      case 'contractor-performance':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Compliance score and number of workers for each contractor" bodyClassName="pt-3">
            <ContractorPerformanceList data={d.contractorPerformance} />
          </ChartCard>
        )
      case 'corrective-actions':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Open, in progress and closed" bodyClassName="pt-3">
            <CorrectiveActionsChart data={d.correctiveActions} />
          </ChartCard>
        )
      case 'incident-composition':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Lost-time injuries, near misses and other incidents" bodyClassName="pt-3">
            <IncidentCompositionChart stats={s} />
          </ChartCard>
        )
      case 'alerts':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Open items that are overdue, due soon, expiring or low on stock" action={<Badge tone={d.alerts.length ? 'critical' : 'neutral'}>{d.alerts.length ? plural(d.alerts.length, 'item') : 'None'}</Badge>} bodyClassName={listBody}>
            {d.alerts.length === 0 ? (
              <EmptyState icon={<Check size={28} strokeWidth={1.6} />} title="Nothing needs attention" description="Nothing is overdue, expiring or low on stock for this project." className="py-8" />
            ) : (
              <ul className="divide-y divide-line-soft border-t border-line-soft">
                {d.alerts.slice(0, 6).map((record) => {
                  const overdue = isOverdue(record.date, record.status)
                  return (
                    <li key={record.id}>
                      <RowButton onClick={() => open(record)}>
                        <SignMark tone={overdue || record.priority === 'Critical' ? 'critical' : 'warning'} size={12} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className="truncate text-ui font-semibold text-ink">{record.name}</span>
                            {isDocumentType(record.type) && <span className="tabular hidden shrink-0 text-meta text-ink-3 sm:inline">{record.code}</span>}
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-label text-ink-2">
                            <span>{record.owner}</span>
                            <span className={cn(overdue && 'font-semibold text-ink')}>{overdue ? 'Overdue since' : isDueSoon(record.date) ? 'Due soon,' : 'Due'} {formatDate(record.date)}</span>
                          </span>
                        </span>
                        <Badge tone={statusTone(record.status)} className="hidden shrink-0 sm:inline-flex">{record.status}</Badge>
                        <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
                      </RowButton>
                    </li>
                  )
                })}
              </ul>
            )}
            <CardFooter>
              {report && s.openObservations === 0
                ? <FooterLink onClick={() => navigate('monthly-report')}>See observations in the {longMonth(report.month)} report</FooterLink>
                : <FooterLink onClick={() => navigate('observations')}>Open the observations register</FooterLink>}
              {canRaisePpeRequest && ppeRequestCreate && <FooterLink onClick={() => openQuickCreate(ppeRequestCreate)}>Request PPE or material</FooterLink>}
            </CardFooter>
          </ChartCard>
        )
      case 'approvals':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Drafts and items waiting for a check or an approval" action={<Badge tone={d.approvals.length ? 'warning' : 'neutral'}>{d.approvals.length} waiting</Badge>} bodyClassName={listBody}>
            {d.approvals.length === 0 ? (
              <EmptyState icon={<Check size={28} strokeWidth={1.6} />} title="Nothing is waiting for approval" description="New drafts and submissions will show here." className="py-8" />
            ) : (
              <ul className="divide-y divide-line-soft border-t border-line-soft">
                {d.approvals.slice(0, 6).map((record) => (
                  <li key={record.id}>
                    <RowButton onClick={() => open(record)}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ui font-semibold text-ink">{record.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-label text-ink-2">
                          <span>{record.module}</span>
                          <span>{record.owner}</span>
                          {isDocumentType(record.type) && <span className="tabular text-meta text-ink-3">{record.code}</span>}
                        </span>
                      </span>
                      <Badge tone={statusTone(record.status)} className="shrink-0">{record.status}</Badge>
                      <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
                    </RowButton>
                  </li>
                ))}
              </ul>
            )}
            <CardFooter><FooterLink onClick={() => navigate('command-centre')}>Open the command centre</FooterLink></CardFooter>
          </ChartCard>
        )
      case 'activity-feed':
        return (
          <ChartCard title={widgetMeta[id].title} subtitle="Latest submissions, approvals and gate actions" bodyClassName={listBody}>
            {d.activityFeed.length === 0 ? (
              <EmptyState icon={<History size={28} strokeWidth={1.6} />} title="No activity yet" description="Submissions, approvals and gate actions will show here." className="py-8" />
            ) : (
              <ol className="divide-y divide-line-soft border-t border-line-soft">
                {d.activityFeed.slice(0, 6).map((event) => (
                  <li key={event.id} className="px-4 py-3 sm:px-5">
                    <p className="break-words text-ui leading-snug text-ink">{activitySentence(event, activityActor(event, context?.actorId))}</p>
                    <p className="mt-0.5 text-meta text-ink-3">{formatRelative(event.createdAt)}</p>
                  </li>
                ))}
              </ol>
            )}
            <CardFooter><FooterLink onClick={() => navigate('audit-logs')}>See the full history</FooterLink></CardFooter>
          </ChartCard>
        )
      case 'lookahead':
        return <LookaheadWidget d={d} onOpen={open} />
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
    <div className="space-y-6">
      <SiteBoard
        siteName={siteName}
        caption={boardCaption}
        date={today}
        cells={report ? reportBoardCells(report) : recordsBoardCells(s)}
        summary={report ? reportHeadline(report, siteName) : recordsHeadline(s, d.alerts.length)}
        actions={(
          <>
            {report
              ? <Button variant="secondary" onClick={() => navigate('monthly-report')}>Open the {longMonth(report.month)} report</Button>
              : context?.canUseGate
                ? <Button variant="secondary" onClick={() => navigate('worker-entry')}>Open gate terminal</Button>
                : null}
            <Button variant="primary" onClick={() => openAI('Give me today’s safety briefing')}>Ask Biggie for today’s briefing</Button>
          </>
        )}
      />

      {/* Figure cards: only what the board above does not already say. */}
      {report ? <ReportKpiRow report={report} only={['manpower', 'observations', 'toolboxTalks', 'ncr']} /> : (
        <section aria-label="More figures from the registers" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <KpiCard label="Workers on site" value={s.workforceInside} suffix={`/ ${s.totalWorkforce}`} icon={<Users size={18} />} hint="On site now, of those registered" sparkline={sparkCounts} />
          <KpiCard label="Active permits" value={s.activePermits} icon={<ShieldCheck size={18} />} tone={s.expiringPermits > 0 ? 'warning' : 'gold'} hint={`${s.pendingPermitApprovals} waiting for approval, ${s.expiringPermits} expiring`} />
          <KpiCard label="Pending approvals" value={s.pendingApprovals} icon={<Clock3 size={18} />} tone={s.pendingApprovals > 0 ? 'info' : 'gold'} hint={`${plural(s.pendingVisitors, 'visitor pass', 'visitor passes')} waiting`} />
          <KpiCard label="Open NCRs" value={s.openNcr} icon={<FileWarning size={18} />} tone={s.openNcr > 0 ? 'warning' : 'gold'} hint={`${s.pendingNcr} in progress, ${s.closedNcr} closed`} />
          <KpiCard label="Incidents recorded" value={s.incidents} icon={<AlertTriangle size={18} />} tone={s.openIncidents > 0 ? 'warning' : 'gold'} hint={s.openIncidents > 0 ? `${s.openIncidents} still open` : 'None open'} />
          <KpiCard label="Inspections completed" value={s.inspectionRate} suffix="%" icon={<ClipboardCheck size={18} />} progress={s.inspectionRate} progressTone={s.inspectionRate >= 80 ? 'success' : 'warning'} hint={`${s.inspectionsCompleted} of ${s.inspectionsTotal}`} />
        </section>
      )}

      {/* Which charts to show, and the layout tools */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <h2 className="sr-only">Charts and lists</h2>
        <div role="group" aria-label="Choose which charts to show" className="min-w-0">
          <SegmentedControl options={shownDomainOptions} value={domain} onChange={setDomain} className="max-w-full flex-wrap" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" icon={<Bookmark size={16} />}>Saved layouts{savedLayouts.length > 0 && <span className="tabular rounded-sm bg-surface-3 px-1.5 py-0.5 text-micro font-semibold leading-none text-ink-2">{savedLayouts.length}</span>}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[280px]">
              <DropdownMenuLabel>Saved layouts</DropdownMenuLabel>
              {savedLayouts.length === 0 && <div className="px-2.5 py-2 text-label leading-relaxed text-ink-2">No saved layouts yet. Arrange the cards with “Customize dashboard”, then save the arrangement here.</div>}
              {savedLayouts.map((entry, index) => (
                <div key={entry.name} className="flex items-center gap-1">
                  <DropdownMenuItem onSelect={() => applyLayout(normalizeLayout(entry.layout, activeDefaults))} className="min-w-0 flex-1"><LayoutGrid size={16} className="shrink-0 text-ink-3" /><span className="truncate">{entry.name}</span></DropdownMenuItem>
                  <IconButton label={`Delete layout ${entry.name}`} onClick={() => { setSavedLayouts((current) => current.filter((_, i) => i !== index)); toast.toast({ title: `Layout “${entry.name}” deleted`, variant: 'info' }) }}><Trash2 size={16} /></IconButton>
                </div>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { setLayoutName(''); setSaveOpen(true) }}><Save size={16} className="text-ink-3" />Save this layout</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { applyLayout(activeDefaults, true); toast.toast({ title: 'Dashboard reset to the standard layout', variant: 'info' }) }}><RotateCcw size={16} className="text-ink-3" />Reset to the standard layout</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton label="Refresh dashboard" onClick={() => { void dashboardQuery.refetch() }} className="border border-line-strong bg-surface"><RefreshCw size={16} className={cn(dashboardQuery.isFetching && 'animate-spin')} /></IconButton>
          <Button
            variant="secondary"
            aria-pressed={editMode}
            className={cn(editMode && 'border-ink bg-ink text-surface hover:bg-ink')}
            icon={editMode ? <Check size={16} /> : <Settings2 size={16} />}
            onClick={() => { setEditMode((current) => !current); if (editMode) setDomain('all') }}
          >
            {editMode ? 'Done customizing' : 'Customize dashboard'}
          </Button>
        </div>
      </div>

      {editMode && (
        <InlineAlert tone="info" title="You are arranging the dashboard">
          Drag a card by its handle, or use the arrows, to change the order. You can also make a card wider or hide it. Every change is saved as you make it.
        </InlineAlert>
      )}

      {/* The cards */}
      {visibleItems.length === 0 && filteredOutItems.length === 0 && hiddenItems.length === 0 ? (
        <div className="surface"><EmptyState icon={<LayoutGrid size={28} strokeWidth={1.6} />} title="There are no cards to show" description="Reset the layout to bring the standard cards back." action={<Button variant="secondary" icon={<RotateCcw size={16} />} onClick={() => applyLayout(activeDefaults)}>Reset layout</Button>} /></div>
      ) : (
        <section aria-label="Charts and lists" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {visibleItems.map((item) => {
            const meta = widgetMeta[item.id]
            const spanClass = item.span === 2 ? 'xl:col-span-2' : ''
            if (!editMode) return <div key={item.id} className={cn('min-w-0', spanClass)}>{renderWidget(item.id)}</div>
            const visibleBefore = visibleItems.filter((entry) => !widgetMeta[entry.id].chart || chartVisible(entry.id))
            const visibleIndex = visibleBefore.findIndex((entry) => entry.id === item.id)
            return (
              <div
                key={item.id}
                className={cn('min-w-0 rounded-xl', spanClass, dragId === item.id && 'opacity-45', overId === item.id && dragId !== item.id && 'ring-2 ring-action ring-offset-2 ring-offset-canvas')}
                onDragOver={(event) => { if (!dragRef.current) return; event.preventDefault(); if (overId !== item.id) setOverId(item.id) }}
                onDrop={(event) => { event.preventDefault(); const source = dragRef.current; dragRef.current = null; setDragId(null); setOverId(null); if (source) reorderBefore(source, item.id) }}
              >
                <div className="mb-2 flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface-2 px-1">
                  <span
                    draggable
                    onDragStart={(event) => { dragRef.current = item.id; setDragId(item.id); event.dataTransfer.effectAllowed = 'move'; try { event.dataTransfer.setData('text/plain', item.id) } catch { /* ignore */ } }}
                    onDragEnd={() => { dragRef.current = null; setDragId(null); setOverId(null) }}
                    className="inline-flex min-h-10 min-w-0 flex-1 cursor-grab items-center gap-1.5 rounded-md px-2 text-label font-semibold text-ink-2 hover:bg-surface-3 active:cursor-grabbing"
                    title="Drag to change the order"
                  ><GripVertical size={16} className="shrink-0" /><span className="truncate">{meta.title}</span></span>
                  <span className="flex items-center">
                    <IconButton label={`Move ${meta.title} up`} disabled={visibleIndex <= 0} onClick={() => moveWidget(item.id, -1)}><MoveUp size={16} /></IconButton>
                    <IconButton label={`Move ${meta.title} down`} disabled={visibleIndex === -1 || visibleIndex >= visibleBefore.length - 1} onClick={() => moveWidget(item.id, 1)}><MoveDown size={16} /></IconButton>
                    <IconButton label={item.span === 2 ? `Make ${meta.title} narrower` : `Make ${meta.title} wider`} onClick={() => toggleSpan(item.id)} className="max-xl:hidden">{item.span === 2 ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconButton>
                    <IconButton label={`Hide ${meta.title}`} onClick={() => toggleHidden(item.id, true)}><X size={16} /></IconButton>
                  </span>
                </div>
                <div className="pointer-events-none select-none">{renderWidget(item.id)}</div>
              </div>
            )
          })}
          {hiddenItems.length > 0 && (
            <div className="rounded-xl border border-line bg-surface-2 p-4 xl:col-span-2">
              <h3 className="text-label font-semibold text-ink-2">{plural(hiddenItems.length, 'hidden card')}</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {hiddenItems.map((item) => (
                  <Button key={item.id} variant="secondary" icon={<Eye size={16} />} onClick={() => toggleHidden(item.id, false)}>Show {widgetMeta[item.id].title}</Button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {editMode && domain !== 'all' && <p className="max-w-[70ch] text-label text-ink-2">Only the “{domainOptions.find((option) => option.value === domain)?.label}” charts are showing. Choose “All charts” to arrange every card.</p>}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent variant="center" className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save this layout</DialogTitle>
            <DialogDescription>Give the arrangement a name. Layouts are kept in this browser on this device.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="layout-name" className="label">Layout name</label>
            <input id="layout-name" value={layoutName} onChange={(event) => setLayoutName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveNamedLayout() } }} className="field" placeholder="For example: Morning safety meeting" maxLength={40} autoFocus />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {layout.filter((item) => !item.hidden).slice(0, 6).map((item) => <Badge key={item.id} tone="neutral">{widgetMeta[item.id].title}{item.span === 2 ? ', wide' : ''}</Badge>)}
              {layout.filter((item) => !item.hidden).length > 6 && <span className="px-1.5 py-0.5 text-meta text-ink-3">and {layout.filter((item) => !item.hidden).length - 6} more</span>}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!layoutName.trim()} onClick={saveNamedLayout} icon={<Save size={16} />}>Save layout</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const lookaheadTabs = {
  certificates: { label: 'Certificates', empty: 'No certificates coming due', emptyHint: 'No equipment certificate is due or expiring.' },
  inspections: { label: 'Inspections', empty: 'No inspections coming up', emptyHint: 'No open inspection is scheduled.' },
  inductions: { label: 'Inductions', empty: 'No inductions coming up', emptyHint: 'No induction is scheduled.' },
} as const
type LookaheadTab = keyof typeof lookaheadTabs

function LookaheadWidget({ d, onOpen }: { d: DashboardData; onOpen: (record: RecordRow) => void }) {
  const [tab, setTab] = useState<LookaheadTab>('certificates')
  const lists: Record<LookaheadTab, RecordRow[]> = { certificates: d.expiringCertificates, inspections: d.upcomingInspections, inductions: d.upcomingInductions }
  const rows = lists[tab]
  return (
    <ChartCard title="Coming up" subtitle="Certificates, inspections and inductions that are due soon" bodyClassName="px-0 pb-0 pt-1 sm:px-0">
      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next as LookaheadTab)}
        className="px-2 sm:px-3"
        tabs={(Object.keys(lookaheadTabs) as LookaheadTab[]).map((key) => ({ id: key, label: lookaheadTabs[key].label, count: lists[key].length }))}
      />
      {rows.length === 0 ? (
        <EmptyState icon={<Check size={28} strokeWidth={1.6} />} title={lookaheadTabs[tab].empty} description={lookaheadTabs[tab].emptyHint} className="py-8" />
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.map((record) => {
            const overdue = isOverdue(record.date, record.status)
            return (
              <li key={record.id}>
                <RowButton onClick={() => onOpen(record)}>
                  <SignMark tone={overdue ? 'critical' : isDueSoon(record.date) ? 'warning' : 'neutral'} size={12} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-semibold text-ink">{record.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-label text-ink-2">
                      <span>{record.owner}</span>
                      <span>{record.location || record.module}</span>
                      {isDocumentType(record.type) && <span className="tabular text-meta text-ink-3">{record.code}</span>}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="tabular block text-label font-semibold text-ink">{formatDate(record.date)}</span>
                    <Badge tone={priorityTone(record.priority)} className="mt-1">{record.priority ?? record.status}</Badge>
                  </span>
                </RowButton>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line-soft px-4 py-3 text-label text-ink-2 sm:px-5">
        <span>{plural(d.kpis.projects, 'active project')}</span>
        <span>{plural(d.kpis.openObservations, 'open observation')}</span>
        <span>{plural(d.kpis.activePermits, 'active permit')}</span>
      </div>
    </ChartCard>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-[272px] rounded-xl" />
      <KpiSkeleton count={4} />
      <div className="grid gap-4 xl:grid-cols-2">
        {[...Array(4)].map((_, index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-36" /><Skeleton className="mt-4 h-[220px] w-full" /></div>)}
      </div>
    </div>
  )
}
