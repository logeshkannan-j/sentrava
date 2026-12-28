import { useQuery } from '@tanstack/react-query'
import { Eye, GripVertical, LayoutGrid, Maximize2, Minimize2, MoveDown, MoveUp, RefreshCw, RotateCcw, Save, Settings2, Trash2, X } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard } from '../lib/api'
import { canViewNavItem, navByKey } from '../lib/navigation'
import { useLocalStorageState } from '../lib/hooks'
import type { AuditEvent, DashboardData, MonthlyReport, RecordRow } from '../lib/types'
import { cn, formatDate, formatRelative, isDueSoon, isOverdue, statusTone, type Tone } from '../lib/utils'
import { Badge, Button, IconButton, PageHeader, Panel, SignMark } from '../components/ui/primitives'
import { SegmentedControl } from '../components/ui/tabs'
import { ErrorState, Skeleton } from '../components/ui/states'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, MoreMenu } from '../components/ui/menu'
import { useToast } from '../components/ui/toast'
import { AttendanceCard, ComplianceTrendCard, ContractorCard, IncidentCard, NcrCard, PermitStepsCard, RiskCard } from '../components/analytics/Charts'
import { CauseCard, HazardCard, ManpowerCard, ScoreCard, StaffCard, TrainingCard } from '../components/analytics/MonthlyReportParts'
import { SiteBoard, SiteBoardSkeleton } from '../components/analytics/SiteBoard'
import { activityActor, activitySentence, isDocumentType, moduleLabel } from '../components/analytics/activity-format'
import { recordsBoardCells, recordsBoardScore, recordsHeadline, reportBoardCells, reportBoardScore } from '../components/analytics/board-cells'
import { recordsHas } from '../components/analytics/chart-data'
import { filterBarClass } from '../components/analytics/filter-bar'
import { longMonth, monthName, plural, reportHas, reportHeadline } from '../components/analytics/report-format'

/*
 * The dashboard, top to bottom:
 *   the site's name with one sentence on the month, the way to the month's report and one menu for the layout
 *   one row of figures: the safety score on the ink tile, and four figures beside it
 *   what needs action, as one list with the most urgent first
 *   the charts, with one filter directly above them
 * A chart with nothing to draw is left out. The order, width and visibility of the cards are the user's to change
 * ("Customize dashboard" in the menu) and are kept in this browser.
 */

type ReportWidgetId = 'report-manpower' | 'report-score' | 'report-training' | 'report-hazards' | 'report-staff' | 'report-causes'
type RecordsWidgetId = 'safety-trend' | 'manpower' | 'risk-distribution' | 'permit-activity' | 'contractor-performance' | 'corrective-actions' | 'incident-composition'
type WidgetId = RecordsWidgetId | ReportWidgetId | 'needs-action' | 'activity-feed'
type Domain = 'all' | 'safety' | 'workforce' | 'permits' | 'actions'
interface LayoutItem { id: WidgetId; span: 1 | 2; hidden: boolean }
interface SavedLayout { name: string; layout: LayoutItem[] }

/** Layout from the live registers: what needs action, then the charts in related pairs, with the latest activity beside the trend. */
const defaultLayout: LayoutItem[] = [
  { id: 'needs-action', span: 2, hidden: false },
  { id: 'safety-trend', span: 1, hidden: false },
  { id: 'activity-feed', span: 1, hidden: false },
  { id: 'manpower', span: 1, hidden: false },
  { id: 'incident-composition', span: 1, hidden: false },
  { id: 'contractor-performance', span: 1, hidden: false },
  { id: 'risk-distribution', span: 1, hidden: false },
  { id: 'permit-activity', span: 1, hidden: false },
  { id: 'corrective-actions', span: 1, hidden: false },
]

/** Layout when the scope has a monthly safety report: what needs action, then the report's charts. */
const reportLayout: LayoutItem[] = [
  { id: 'needs-action', span: 2, hidden: false },
  { id: 'report-manpower', span: 1, hidden: false },
  { id: 'report-score', span: 1, hidden: false },
  { id: 'report-hazards', span: 1, hidden: false },
  { id: 'report-staff', span: 1, hidden: false },
  { id: 'report-training', span: 2, hidden: false },
  { id: 'report-causes', span: 1, hidden: false },
  { id: 'activity-feed', span: 1, hidden: false },
]

const reportWidgetHas: Record<ReportWidgetId, (report: MonthlyReport) => boolean> = {
  'report-manpower': reportHas.manpower, 'report-score': reportHas.score, 'report-training': reportHas.training,
  'report-hazards': reportHas.hazards, 'report-staff': reportHas.staff, 'report-causes': reportHas.causes,
}
const recordsWidgetHas: Record<RecordsWidgetId, (d: DashboardData) => boolean> = {
  'safety-trend': recordsHas.compliance, manpower: recordsHas.attendance, 'risk-distribution': recordsHas.risk, 'permit-activity': recordsHas.permits,
  'contractor-performance': recordsHas.contractors, 'corrective-actions': recordsHas.ncr, 'incident-composition': recordsHas.incidents,
}
const isReportWidget = (id: WidgetId): id is ReportWidgetId => id.startsWith('report-')

const widgetMeta: Record<WidgetId, { title: string; domain: Domain | 'ops'; chart: boolean }> = {
  'needs-action': { title: 'Needs action', domain: 'ops', chart: false },
  'activity-feed': { title: 'Recent activity', domain: 'ops', chart: false },
  'safety-trend': { title: 'Safety compliance by month', domain: 'safety', chart: true },
  manpower: { title: 'Workers on site', domain: 'workforce', chart: true },
  'risk-distribution': { title: 'Records by risk level', domain: 'safety', chart: true },
  'permit-activity': { title: 'Permits to work by step', domain: 'permits', chart: true },
  'contractor-performance': { title: 'Contractor compliance', domain: 'workforce', chart: true },
  'corrective-actions': { title: 'Non-conformance reports', domain: 'actions', chart: true },
  'incident-composition': { title: 'Incidents', domain: 'safety', chart: true },
  'report-manpower': { title: 'Average manpower', domain: 'workforce', chart: true },
  'report-score': { title: 'Site safety score', domain: 'safety', chart: true },
  'report-training': { title: 'Training and toolbox talks', domain: 'workforce', chart: true },
  'report-hazards': { title: 'Observations by hazard', domain: 'safety', chart: true },
  'report-staff': { title: 'Observations by staff', domain: 'actions', chart: true },
  'report-causes': { title: 'Observations by root cause', domain: 'actions', chart: true },
}

const domainOptions: Array<{ value: Domain; label: string }> = [
  { value: 'all', label: 'All charts' },
  { value: 'safety', label: 'Safety' },
  { value: 'workforce', label: 'Workforce' },
  { value: 'permits', label: 'Permits' },
  { value: 'actions', label: 'Corrective actions' },
]

/** Cards the dashboard used to show apart, and now shows together as "Needs action". */
const mergedInto: Record<string, WidgetId> = { alerts: 'needs-action', approvals: 'needs-action', lookahead: 'needs-action' }

/**
 * A layout read back from this browser, made safe to use. Anything that is not a card of this dashboard is
 * dropped (a renamed or removed card, a duplicate, a broken entry, or no list at all); the old separate list
 * cards become "Needs action", shown if any of them was; and a card missing from the saved layout is put back
 * after the card that comes before it in the standard layout.
 */
function normalizeLayout(saved: unknown, defaults: LayoutItem[]): LayoutItem[] {
  const standard = new Map(defaults.map((item) => [item.id, item]))
  const result: LayoutItem[] = []
  const fromOldCards = new Set<WidgetId>()
  for (const entry of Array.isArray(saved) ? saved : []) {
    if (!entry || typeof entry !== 'object') continue
    const { id: savedId, span, hidden } = entry as { id?: unknown; span?: unknown; hidden?: unknown }
    if (typeof savedId !== 'string') continue
    const id = (mergedInto[savedId] ?? savedId) as WidgetId
    const base = standard.get(id)
    if (!base) continue
    const existing = result.find((item) => item.id === id)
    if (existing) {
      if (fromOldCards.has(id) && hidden !== true) existing.hidden = false
      continue
    }
    const merged = savedId !== id
    if (merged) fromOldCards.add(id)
    result.push({ id, span: !merged && (span === 1 || span === 2) ? span : base.span, hidden: hidden === true })
  }
  defaults.forEach((item, index) => {
    if (result.some((entry) => entry.id === item.id)) return
    let at = 0
    for (let back = index - 1; back >= 0; back -= 1) {
      const found = result.findIndex((entry) => entry.id === defaults[back].id)
      if (found >= 0) { at = found + 1; break }
    }
    result.splice(at, 0, { ...item })
  })
  return result
}

/** The named layouts kept in this browser; entries that are not a name with a layout are skipped. */
function readSavedLayouts(value: unknown): SavedLayout[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is SavedLayout => Boolean(entry) && typeof entry === 'object'
    && typeof (entry as SavedLayout).name === 'string' && (entry as SavedLayout).name.trim() !== '' && Array.isArray((entry as SavedLayout).layout))
}

/** A quiet text button at the right of a panel's heading. */
function TextButton({ onClick, expanded, children }: { onClick: () => void; expanded?: boolean; children: ReactNode }) {
  return <button type="button" onClick={onClick} aria-expanded={expanded} className="inline-flex min-h-10 items-center rounded-md px-1 text-label font-semibold text-action hover:underline">{children}</button>
}

const menuIcon = { size: 17, className: 'shrink-0 text-ink-3' } as const

export function DashboardPage() {
  const { navigate, openRecord, projectId, projects, context } = useApp()
  const toast = useToast()
  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const d = dashboardQuery.data
  const [domain, setDomain] = useState<Domain>('all')
  const [editMode, setEditMode] = useState(false)
  // Read back as unknown: an older version of the app, or another tab, may have left anything there.
  const [recordLayout, setRecordLayout] = useLocalStorageState<unknown>('sentrava.dashboard.layout.v2', defaultLayout)
  const [monthlyLayout, setMonthlyLayout] = useLocalStorageState<unknown>('sentrava.dashboard.report-layout.v1', reportLayout)
  // With a monthly report the dashboard leads with the report's figures; its layout is kept separately.
  const reportMode = Boolean(d?.monthlyReport)
  const activeDefaults = reportMode ? reportLayout : defaultLayout
  const storedLayout = reportMode ? monthlyLayout : recordLayout
  const setStoredLayout = reportMode ? setMonthlyLayout : setRecordLayout
  const [savedLayoutsValue, setSavedLayoutsValue] = useLocalStorageState<unknown>('sentrava.dashboard.layouts.v2', [])
  const savedLayouts = useMemo(() => readSavedLayouts(savedLayoutsValue), [savedLayoutsValue])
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
      <div className="mx-auto mt-8 max-w-xl">
        <ErrorState message={(dashboardQuery.error as Error)?.message ?? 'The dashboard could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} />
      </div>
    )
  }

  const s = d.stats
  const report = d.monthlyReport ?? null
  const manyProjects = projectId === 'all' && d.projects.length > 1
  const siteName = manyProjects ? 'All your projects' : activeProject?.name ?? d.projects[0]?.name ?? 'Your project'
  const headline = report ? reportHeadline(report, siteName) : `${d.dataset === 'sample' ? 'Sample data. ' : ''}${recordsHeadline(s)}`
  const canOpen = (key: string) => Boolean(navByKey[key]) && canViewNavItem(navByKey[key], context)
  const openMonthlyReport = report && canOpen('monthly-report') ? () => navigate('monthly-report') : undefined

  // A card is drawn only when the data has something for it.
  const available = (id: WidgetId) => {
    if (id === 'needs-action') return true
    if (id === 'activity-feed') return d.activityFeed.length > 0
    if (isReportWidget(id)) return Boolean(report && reportWidgetHas[id](report))
    return recordsWidgetHas[id](d)
  }
  const presentDomains = new Set(layout.filter((item) => !item.hidden && available(item.id) && widgetMeta[item.id].chart).map((item) => widgetMeta[item.id].domain))
  const shownDomainOptions = domainOptions.filter((option) => option.value === 'all' || presentDomains.has(option.value))
  // While arranging, and when the chosen group has gone, every card shows.
  const activeDomain: Domain = editMode || !shownDomainOptions.some((option) => option.value === domain) ? 'all' : domain
  // The filter is for the charts: with one chosen, the other charts and the activity list step aside.
  const passesFilter = (id: WidgetId) => activeDomain === 'all' || id === 'needs-action' || (widgetMeta[id].chart && widgetMeta[id].domain === activeDomain)
  const visibleItems = layout.filter((item) => !item.hidden && available(item.id) && passesFilter(item.id))
  const hiddenItems = layout.filter((item) => item.hidden && available(item.id))
  // "Needs action" at the head of the layout sits above the chart filter; moved further down, it stays among the cards.
  const leadsWithActions = !editMode && visibleItems[0]?.id === 'needs-action'
  const gridItems = leadsWithActions ? visibleItems.slice(1) : visibleItems
  const anyChart = layout.some((item) => available(item.id) && widgetMeta[item.id].chart)

  const updateLayout = (updater: (current: LayoutItem[]) => LayoutItem[]) => setStoredLayout((current: unknown) => updater(normalizeLayout(current, activeDefaults)))
  const moveWidget = (id: WidgetId, direction: -1 | 1) => {
    updateLayout((list) => {
      const visible = list.filter((item) => !item.hidden && available(item.id))
      const visibleIndex = visible.findIndex((item) => item.id === id)
      const target = visible[visibleIndex + direction]
      if (!target) return list
      const from = list.findIndex((item) => item.id === id)
      const to = list.findIndex((item) => item.id === target.id)
      const next = [...list]
      ;[next[from], next[to]] = [next[to], next[from]]
      return next
    })
  }
  const reorderBefore = (source: WidgetId, target: WidgetId) => {
    if (source === target) return
    updateLayout((list) => {
      const from = list.findIndex((item) => item.id === source)
      const to = list.findIndex((item) => item.id === target)
      if (from < 0 || to < 0) return list
      const next = [...list]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }
  const toggleSpan = (id: WidgetId) => updateLayout((list) => list.map((item) => (item.id === id ? { ...item, span: item.span === 2 ? 1 : 2 } : item)))
  const toggleHidden = (id: WidgetId, hidden: boolean) => updateLayout((list) => list.map((item) => (item.id === id ? { ...item, hidden } : item)))

  const applyLayout = (next: LayoutItem[], message: string) => {
    setStoredLayout(next.map((item) => ({ ...item })))
    toast.toast({ title: message, variant: 'info' })
  }
  const askLayoutName = () => { setLayoutName(''); setSaveOpen(true) }
  const saveNamedLayout = () => {
    const name = layoutName.trim()
    if (!name) return
    setSavedLayoutsValue((current: unknown) => [...readSavedLayouts(current).filter((entry) => entry.name.toLowerCase() !== name.toLowerCase()), { name, layout: layout.map((item) => ({ ...item })) }])
    setLayoutName('')
    setSaveOpen(false)
    toast.success(`Layout “${name}” saved`)
  }
  const deleteLayout = (name: string) => {
    setSavedLayoutsValue((current: unknown) => readSavedLayouts(current).filter((item) => item.name !== name))
    toast.toast({ title: `Layout “${name}” deleted`, variant: 'info' })
  }
  const open = (record: RecordRow) => openRecord({ id: record.id, type: record.type, module: record.module, status: record.status })

  const renderWidget = (id: WidgetId): ReactNode => {
    switch (id) {
      case 'needs-action':
        return <NeedsAction d={d} onOpen={open} />
      case 'activity-feed':
        return <RecentActivity events={d.activityFeed} actorId={context?.actorId} onOpenHistory={canOpen('audit-logs') ? () => navigate('audit-logs') : undefined} />
      case 'safety-trend':
        return <ComplianceTrendCard data={d.safetyTrend} target={s.complianceTarget} height={260} />
      case 'manpower':
        return <AttendanceCard data={d.manpower} height={232} />
      case 'risk-distribution':
        return <RiskCard data={d.riskDistribution} />
      case 'permit-activity':
        return <PermitStepsCard data={d.permitActivity} />
      case 'contractor-performance':
        return <ContractorCard data={d.contractorPerformance} />
      case 'corrective-actions':
        return <NcrCard data={d.correctiveActions} />
      case 'incident-composition':
        // The top row already counts the days without a lost-time injury.
        return <IncidentCard stats={s} trend={d.safetyTrend} showDaysWithoutLti={false} />
      case 'report-manpower':
        return report ? <ManpowerCard report={report} /> : null
      case 'report-score':
        // The ink tile at the top already gives the latest score and its rating.
        return report ? <ScoreCard report={report} summary={false} /> : null
      case 'report-training':
        return report ? <TrainingCard report={report} /> : null
      case 'report-hazards':
        return report ? <HazardCard report={report} limit={8} showMonth /> : null
      case 'report-staff':
        return report ? <StaffCard report={report} showMonth /> : null
      case 'report-causes':
        return report ? <CauseCard report={report} showMonth /> : null
      default:
        return null
    }
  }

  const layoutMenu = (
    <MoreMenu label="Dashboard options" contentClassName="w-[272px]">
      {savedLayouts.length > 0 && <DropdownMenuLabel>Saved layouts</DropdownMenuLabel>}
      {savedLayouts.map((entry, index) => (
        <div key={`${entry.name}-${index}`} className="flex items-center gap-1">
          <DropdownMenuItem onSelect={() => applyLayout(normalizeLayout(entry.layout, activeDefaults), `Layout “${entry.name}” applied`)} className="min-w-0 flex-1">
            <LayoutGrid {...menuIcon} /><span className="truncate">{entry.name}</span>
          </DropdownMenuItem>
          <DropdownMenuItem aria-label={`Delete layout ${entry.name}`} title={`Delete layout ${entry.name}`} onSelect={() => deleteLayout(entry.name)} className="w-10 shrink-0 justify-center px-0">
            <Trash2 {...menuIcon} />
          </DropdownMenuItem>
        </div>
      ))}
      {savedLayouts.length > 0 && <DropdownMenuSeparator />}
      {!editMode && <DropdownMenuItem onSelect={askLayoutName}><Save {...menuIcon} />Save this layout</DropdownMenuItem>}
      {!editMode && <DropdownMenuItem onSelect={() => setEditMode(true)}><Settings2 {...menuIcon} />Customize dashboard</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => applyLayout(activeDefaults, 'Standard layout restored')}><RotateCcw {...menuIcon} />Reset layout</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => { void dashboardQuery.refetch() }}><RefreshCw {...menuIcon} />Refresh</DropdownMenuItem>
    </MoreMenu>
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title={siteName}
        note={editMode ? 'Drag a card by its handle, or use the arrows. Every change is saved as you make it.' : headline}
        actions={editMode ? (
          <>
            <Button variant="secondary" onClick={askLayoutName}>Save layout</Button>
            <Button variant="primary" onClick={() => setEditMode(false)}>Done</Button>
            {layoutMenu}
          </>
        ) : (
          <>
            {report
              ? openMonthlyReport && <Button variant="secondary" onClick={openMonthlyReport}>{monthName(report.month)} report</Button>
              : canOpen('reports') && <Button variant="secondary" onClick={() => navigate('reports')}>Safety report</Button>}
            {layoutMenu}
          </>
        )}
      />

      <SiteBoard
        score={report ? reportBoardScore(report) : recordsBoardScore(s, d.safetyTrend)}
        items={report ? reportBoardCells(report) : recordsBoardCells(s)}
        onOpenScore={openMonthlyReport}
        openLabel={report ? `Open the ${longMonth(report.month)} report` : undefined}
      />

      {leadsWithActions && <NeedsAction d={d} onOpen={open} />}

      <div className="space-y-3">
        <h2 className="sr-only">Charts</h2>
        {!editMode && shownDomainOptions.length > 2 && (
          <div role="group" aria-label="Choose which charts to show">
            <SegmentedControl
              options={shownDomainOptions}
              value={activeDomain}
              onChange={setDomain}
              className={filterBarClass(shownDomainOptions.length)}
            />
          </div>
        )}

        {!anyChart && !editMode && <p className="text-ui text-ink-2">Charts appear here once the registers have records.</p>}

        {/* The cards. In a row, both cards take the height of the taller one; the activity list keeps its own. */}
        {(gridItems.length > 0 || (editMode && hiddenItems.length > 0)) && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {gridItems.map((item, index) => {
              const meta = widgetMeta[item.id]
              const spanClass = item.span === 2 ? 'xl:col-span-2' : ''
              if (!editMode) return <div key={item.id} className={cn('min-w-0', item.id === 'activity-feed' ? 'self-start' : '[&>*]:h-full', spanClass)}>{renderWidget(item.id)}</div>
              return (
                <div
                  key={item.id}
                  className={cn('flex min-w-0 flex-col rounded-2xl', spanClass, dragId === item.id && 'opacity-45', overId === item.id && dragId !== item.id && 'ring-2 ring-action ring-offset-2 ring-offset-canvas')}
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
                      <IconButton label={`Move ${meta.title} up`} disabled={index <= 0} onClick={() => moveWidget(item.id, -1)}><MoveUp size={16} /></IconButton>
                      <IconButton label={`Move ${meta.title} down`} disabled={index >= gridItems.length - 1} onClick={() => moveWidget(item.id, 1)}><MoveDown size={16} /></IconButton>
                      <IconButton label={item.span === 2 ? `Make ${meta.title} narrower` : `Make ${meta.title} wider`} onClick={() => toggleSpan(item.id)} className="max-xl:hidden">{item.span === 2 ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconButton>
                      <IconButton label={`Hide ${meta.title}`} onClick={() => toggleHidden(item.id, true)}><X size={16} /></IconButton>
                    </span>
                  </div>
                  {/* A preview while arranging: its buttons and links are out of reach until "Done". */}
                  <div className="pointer-events-none flex-1 select-none [&>*]:h-full" inert>{renderWidget(item.id)}</div>
                </div>
              )
            })}
            {editMode && hiddenItems.length > 0 && (
              <div className="rounded-2xl border border-line bg-surface-2 p-4 xl:col-span-2">
                <h3 className="text-label font-semibold text-ink-2">{plural(hiddenItems.length, 'hidden card')}</h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  {hiddenItems.map((item) => (
                    <Button key={item.id} variant="secondary" icon={<Eye size={16} />} onClick={() => toggleHidden(item.id, false)}>Show {widgetMeta[item.id].title}</Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent variant="center" className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save this layout</DialogTitle>
            <DialogDescription>Layouts are kept in this browser only.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="layout-name" className="label">Layout name</label>
            <input id="layout-name" value={layoutName} onChange={(event) => setLayoutName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveNamedLayout() } }} className="field" placeholder="For example: Morning safety meeting" maxLength={40} autoFocus />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!layoutName.trim()} onClick={saveNamedLayout}>Save layout</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

type ActionKind = 'Approval' | 'Alert' | 'Certificate' | 'Inspection' | 'Induction'
interface ActionRow { record: RecordRow; kind: ActionKind; rank: number; tone: Tone; overdue: boolean; sortKey: string }

/** Rows "Needs action" shows before "See all". */
const ROWS_SHOWN = 5
/** The most rows the server sends in each list; a list that is full may have more behind it. */
const LIST_CAP = { alerts: 8, approvals: 8, upcoming: 5 }

/**
 * Everything that needs someone's action as one list, the most urgent first: what is overdue, then anything
 * critical, then what waits for approval (the longest wait first), then what falls due in the next days, then
 * the other alerts and what is coming up. A record the server lists twice appears once.
 */
function actionRows(d: DashboardData): { rows: ActionRow[]; capped: boolean } {
  const seen = new Set<string>()
  const rows: ActionRow[] = []
  const add = (records: RecordRow[], kind: ActionKind) => {
    for (const record of records) {
      if (seen.has(record.id)) continue
      seen.add(record.id)
      const approval = kind === 'Approval'
      const overdue = !approval && ((Boolean(record.date) && isOverdue(record.date, record.status)) || /^overdue$/i.test(record.status))
      const soon = !approval && !overdue && Boolean(record.date) && isDueSoon(record.date)
      const critical = record.priority === 'Critical' || statusTone(record.status) === 'critical'
      const rank = overdue ? 0 : critical ? 1 : approval ? 2 : soon ? 3 : kind === 'Alert' ? 4 : 5
      const tone: Tone = overdue || critical ? 'critical' : approval ? 'info' : soon || kind === 'Alert' ? 'warning' : 'neutral'
      rows.push({ record, kind, rank, tone, overdue, sortKey: approval ? record.updatedAt ?? record.createdAt : record.date || '9999' })
    }
  }
  // The specific lists first, so a certificate or an inspection keeps its own name when it is also an alert.
  add(d.expiringCertificates, 'Certificate')
  add(d.upcomingInspections, 'Inspection')
  add(d.upcomingInductions, 'Induction')
  add(d.alerts, 'Alert')
  add(d.approvals, 'Approval')
  rows.sort((a, b) => a.rank - b.rank || a.sortKey.localeCompare(b.sortKey))
  const capped = d.alerts.length >= LIST_CAP.alerts || d.approvals.length >= LIST_CAP.approvals
    || [d.expiringCertificates, d.upcomingInspections, d.upcomingInductions].some((list) => list.length >= LIST_CAP.upcoming)
  return { rows, capped }
}

/**
 * What needs someone's action, in one panel with one list. Each row says what kind of item it is; the sign at its
 * start says how urgent. The hazard stripe is drawn only while something is overdue. With nothing to do there is
 * no panel, just one quiet line.
 */
function NeedsAction({ d, onOpen }: { d: DashboardData; onOpen: (record: RecordRow) => void }) {
  const { rows, capped } = useMemo(() => actionRows(d), [d])
  const [expanded, setExpanded] = useState(false)
  if (rows.length === 0) {
    return <p className="flex items-center gap-2 text-ui text-ink-2"><SignMark tone="success" size={11} />Nothing needs action today</p>
  }
  const overdue = rows.filter((row) => row.overdue).length
  const more = rows.length > ROWS_SHOWN
  return (
    <Panel
      title="Needs action"
      count={capped ? `${rows.length}+` : rows.length}
      flush
      action={overdue > 0 || more ? (
        <>
          {overdue > 0 && <span className="inline-flex items-center gap-1.5 text-label font-semibold text-ink"><SignMark tone="critical" size={11} />{overdue} overdue</span>}
          {more && <TextButton onClick={() => setExpanded((current) => !current)} expanded={expanded}>{expanded ? 'Show fewer' : 'See all'}</TextButton>}
        </>
      ) : undefined}
    >
      {overdue > 0 && <div className="hazard-stripe h-1.5" aria-hidden="true" />}
      <ul className="divide-y divide-line-soft">
        {(expanded ? rows : rows.slice(0, ROWS_SHOWN)).map(({ record, kind, tone, overdue: late }) => {
          const where = kind === 'Approval' || kind === 'Alert' ? moduleLabel(record.module) : record.location || record.owner
          const due = kind !== 'Approval' && record.date ? `${late ? 'Overdue since' : 'Due'} ${formatDate(record.date)}` : null
          return (
            <li key={record.id}>
              <button type="button" onClick={() => onOpen(record)} className="flex min-h-14 w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 sm:items-center sm:px-5">
                <SignMark tone={tone} size={12} className="mt-[0.3125rem] sm:mt-0" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words text-ui font-semibold leading-snug text-ink">{record.name}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-label text-ink-2">
                    <span className="font-semibold">{kind}</span>
                    {where && <span>{where}</span>}
                    {kind === 'Approval' && record.owner && <span>{record.owner}</span>}
                    {due && <span className={cn(late && 'font-semibold text-ink')}>{due}</span>}
                    {isDocumentType(record.type) && record.code && <span className="tabular text-meta text-ink-3">{record.code}</span>}
                  </span>
                  <Badge tone={statusTone(record.status)} className="mt-1.5 sm:hidden">{record.status}</Badge>
                </span>
                <Badge tone={statusTone(record.status)} className="hidden shrink-0 sm:inline-flex">{record.status}</Badge>
              </button>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/** The latest submissions, approvals and gate actions. The panel is as tall as its rows. */
function RecentActivity({ events, actorId, onOpenHistory }: { events: AuditEvent[]; actorId?: string; onOpenHistory?: () => void }) {
  return (
    <Panel title="Recent activity" flush action={onOpenHistory ? <TextButton onClick={onOpenHistory}>Full history</TextButton> : undefined}>
      <ol className="divide-y divide-line-soft">
        {events.slice(0, 6).map((event) => (
          <li key={event.id} className="flex flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4 sm:px-5">
            <p className="min-w-0 break-words text-ui leading-snug text-ink">{activitySentence(event, activityActor(event, actorId))}</p>
            <p className="shrink-0 text-meta text-ink-3">{formatRelative(event.createdAt)}</p>
          </li>
        ))}
      </ol>
    </Panel>
  )
}

/** The dashboard's shape while it loads: the title, the row of figures, the action list and the first charts. */
function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <SiteBoardSkeleton />
      <div className="surface space-y-3 p-5">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        {[0, 1, 2, 3].map((index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-36" /><Skeleton className="mt-4 h-[220px] w-full" /></div>)}
      </div>
    </div>
  )
}
