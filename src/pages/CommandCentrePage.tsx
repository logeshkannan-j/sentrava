import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CircleCheck, Eye, ScanLine, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard, getGate, getOverview } from '../lib/api'
import { canViewNavItem, navByKey, titleLabel } from '../lib/navigation'
import type { AuditEvent, DashboardData, GateData, RecordRow, SiteZone } from '../lib/types'
import { cn, formatDate, formatRelative, isOverdue, priorityTone, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader, Panel, RefreshButton } from '../components/ui/primitives'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { SegmentedControl } from '../components/ui/tabs'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { activityActor, activitySentence, isDocumentType, isSiteActivity } from '../components/analytics/activity-format'

type AttentionTab = 'alerts' | 'approvals'

/** Where the project overview looks for the zone to open first (set when a zone is pressed here). */
const ZONE_KEY = 'sentrava.overview.zone'
/** Rows of recent activity shown here; the audit log has the rest. */
const ACTIVITY_ROWS = 6

const plural = (count: number, word: string) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`
/** A list row that is one button: the focus ring stays inside the panel's edge. */
const rowButton = 'w-full text-left transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2'

/**
 * What needs a decision now, and who is on site now. Everything else about the site is on the dashboard, the
 * registers and the gate pages.
 */
export function CommandCentrePage() {
  const { projectId, navigate, openRecord, context } = useApp()
  const canUseGate = Boolean(context?.canUseGate)
  const queryClient = useQueryClient()
  const [chosenTab, setChosenTab] = useState<AttentionTab | null>(null)

  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal) })
  const overviewQuery = useQuery({ queryKey: ['overview', projectId], queryFn: ({ signal }) => getOverview(signal) })
  const dashboard = dashboardQuery.data

  const refreshing = dashboardQuery.isFetching || gateQuery.isFetching || overviewQuery.isFetching
  const refresh = () => {
    for (const key of ['dashboard', 'gate', 'overview']) void queryClient.invalidateQueries({ queryKey: [key, projectId] })
  }

  const header = (
    <PageHeader
      title="Command centre"
      note={projectId === 'all' ? 'Showing all projects together. Pick one project to act on alerts and approvals.' : undefined}
      actions={
        <>
          <RefreshButton onClick={refresh} busy={refreshing} />
          {canUseGate && <Button variant="primary" icon={<ScanLine size={16} />} onClick={() => navigate('worker-entry')}>Open gate terminal</Button>}
        </>
      }
    />
  )

  if (dashboardQuery.isLoading && !dashboard) {
    return (
      <div className="space-y-6">
        {header}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]" aria-busy="true">
          <div className="surface space-y-3 p-5"><Skeleton className="h-5 w-40" />{[0, 1, 2].map((index) => <Skeleton key={index} className="h-12" />)}</div>
          <div className="surface space-y-3 self-start p-5"><Skeleton className="h-5 w-28" /><Skeleton className="h-16" /></div>
        </div>
      </div>
    )
  }
  if (dashboardQuery.isError || !dashboard) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState message={(dashboardQuery.error as Error)?.message ?? 'The command centre could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} />
      </div>
    )
  }

  const open = (record: { id: string; type?: string; module?: string; status?: string }) => openRecord({ id: record.id, type: record.type, module: record.module, status: record.status })
  const openZone = (zoneId: string) => {
    try { sessionStorage.setItem(ZONE_KEY, zoneId) } catch { /* storage is off: the map opens on its first zone */ }
    navigate('project-overview')
  }
  const zones = overviewQuery.data?.zones ?? []
  const activity = dashboard.activityFeed.filter(isSiteActivity)

  return (
    <div className="space-y-6">
      {header}

      <KpiStrip items={openWork(dashboard, navigate, context)} columns={3} hideWhenEmpty label="Open work" />

      {/* Two columns on a wide screen; on a phone one list in the order of the numbers below. */}
      <div className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:items-start">
        <div className="contents xl:flex xl:flex-col xl:gap-5">
          <NeedsAttention className="order-1" alerts={dashboard.alerts} approvals={dashboard.approvals} chosen={chosenTab} onChoose={setChosenTab} onOpen={open} />
          {zones.length > 0 && <SiteZones className="order-4" zones={zones} onOpen={openZone} />}
        </div>
        <div className="contents xl:flex xl:flex-col xl:gap-5">
          <GatesNow className="order-2" gate={gateQuery.data} loading={gateQuery.isLoading} />
          {activity.length > 0 && (
            <RecentActivity className="order-3" events={activity} currentActorId={context?.actorId} onOpen={open} onOpenHistory={canViewNavItem(navByKey['audit-logs'], context) ? () => navigate('audit-logs') : undefined} />
          )}
        </div>
      </div>
    </div>
  )
}

/** Open work that is not listed further down the page. Each figure opens its register. */
function openWork(dashboard: DashboardData, navigate: (key: string) => void, context: ReturnType<typeof useApp>['context']): KpiItem[] {
  const stats = dashboard.stats
  const opens = (key: string, label: string, value: number) => (canViewNavItem(navByKey[key], context)
    ? { onClick: () => navigate(key), actionLabel: `${label}: ${value}. Open the register` }
    : {})
  const permitNotes = [
    stats.pendingPermitApprovals > 0 && `${stats.pendingPermitApprovals.toLocaleString('en-IN')} waiting for approval`,
    stats.expiringPermits > 0 && `${stats.expiringPermits.toLocaleString('en-IN')} expiring soon`,
  ].filter(Boolean).join(', ')
  return [
    {
      id: 'permits', label: 'Active permits', value: stats.activePermits, icon: ShieldCheck, tone: stats.expiringPermits > 0 ? 'warning' : 'violet',
      hint: permitNotes || undefined, ...opens('permits', 'Active permits', stats.activePermits),
    },
    {
      id: 'observations', label: 'Open observations', value: stats.openObservations, icon: Eye, tone: stats.openObservationsOverdue > 0 ? 'critical' : 'info',
      hint: stats.openObservationsOverdue > 0 ? `${stats.openObservationsOverdue.toLocaleString('en-IN')} overdue` : undefined,
      ...opens('observations', 'Open observations', stats.openObservations),
    },
    {
      id: 'incidents', label: 'Open incidents', value: stats.openIncidents, icon: AlertTriangle, tone: 'critical',
      ...opens('incidents', 'Open incidents', stats.openIncidents),
    },
  ]
}

/** Alerts and approvals in one panel. The switch between them shows only when both lists have something. */
function NeedsAttention({ alerts, approvals, chosen, onChoose, onOpen, className }: {
  alerts: RecordRow[]; approvals: RecordRow[]; chosen: AttentionTab | null; onChoose: (tab: AttentionTab) => void; onOpen: (record: RecordRow) => void; className?: string
}) {
  const both = alerts.length > 0 && approvals.length > 0
  const tab: AttentionTab = both ? chosen ?? 'alerts' : alerts.length ? 'alerts' : 'approvals'
  const rows = tab === 'alerts' ? alerts : approvals
  return (
    <Panel
      title="Needs attention"
      count={!both && rows.length ? rows.length : undefined}
      flush={rows.length > 0}
      className={className}
      action={both ? (
        <SegmentedControl
          value={tab}
          onChange={onChoose}
          options={[{ value: 'alerts', label: plural(alerts.length, 'alert') }, { value: 'approvals', label: plural(approvals.length, 'approval') }]}
        />
      ) : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState icon={<CircleCheck size={22} strokeWidth={1.7} />} title="Nothing needs a decision" description="Expiring permits, overdue items and approvals show here." className="py-8" />
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.map((record) => <AttentionRow key={record.id} record={record} due={tab === 'alerts'} onOpen={() => onOpen(record)} />)}
        </ul>
      )}
    </Panel>
  )
}

/** One item to decide on. The whole row opens the record; "Review" marks it as the thing to press. */
function AttentionRow({ record, due, onOpen }: { record: RecordRow; due: boolean; onOpen: () => void }) {
  const overdue = due && isOverdue(record.date, record.status)
  const urgent = /^(critical|high)$/i.test(record.priority ?? '')
  const facts = [titleLabel(record.module), record.owner, isDocumentType(record.type) && record.code].filter(Boolean).join(', ')
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn(rowButton, 'group flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5')}>
        <span className="min-w-0 flex-1 basis-56">
          <span className="block truncate text-ui font-semibold text-ink">{record.name}</span>
          <span className="mt-0.5 block text-meta leading-snug text-ink-3">
            {facts}
            {due && record.date && (
              <span className={cn(overdue && 'font-semibold text-critical')}>{facts ? ', ' : ''}{overdue ? 'overdue since' : 'due'} {formatDate(record.date)}</span>
            )}
          </span>
        </span>
        <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {urgent && <Badge tone={priorityTone(record.priority)}>{record.priority}</Badge>}
          <Badge tone={statusTone(record.status)}>{record.status}</Badge>
          <span className="inline-flex h-8 items-center rounded-lg border border-line-control bg-surface px-2.5 text-label font-semibold text-ink transition-colors group-hover:border-line-strong">Review</span>
        </span>
      </button>
    </li>
  )
}

/** Who is inside the gate right now. The gate pages have the lists behind these counts. */
function GatesNow({ gate, loading, className }: { gate: GateData | undefined; loading: boolean; className?: string }) {
  const stats = gate?.stats
  const counts = stats ? [
    { label: 'Workers inside', value: stats.insideWorkers, of: stats.totalWorkforce },
    { label: 'Visitors inside', value: stats.insideVisitors },
    { label: 'Vehicles inside', value: stats.vehiclesInside },
    { label: 'Waiting at the gate', value: stats.pendingApprovals },
  ] : []
  return (
    <Panel
      title="Gates now"
      className={className}
      action={stats && stats.deniedToday > 0 ? <Badge tone="warning">{stats.deniedToday.toLocaleString('en-IN')} refused today</Badge> : undefined}
    >
      {!gate ? (
        loading
          ? <div className="grid grid-cols-2 gap-4" aria-busy="true">{[0, 1, 2, 3].map((index) => <Skeleton key={index} className="h-11" />)}</div>
          : <p className="text-label text-ink-2">The gate figures did not load. Press refresh to try again.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
            {counts.map((item) => (
              <div key={item.label} className="min-w-0">
                <dt className="text-label text-ink-2">{item.label}</dt>
                <dd className={cn('tabular mt-0.5 font-display text-h3 font-bold leading-tight', item.value > 0 ? 'text-ink' : 'text-ink-3')}>
                  {item.value.toLocaleString('en-IN')}
                  {item.of ? <span className="ml-1.5 text-label font-semibold text-ink-2">of {item.of.toLocaleString('en-IN')}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
          {gate.gateLocations.length > 0 && (
            <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
              {gate.gateLocations.map((location) => (
                <li key={location.id} className="flex min-h-10 items-center justify-between gap-3 py-1.5 last:pb-0">
                  <span className="min-w-0 truncate text-label font-semibold text-ink">{location.name}</span>
                  <Badge tone="neutral">{location.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  )
}

function RecentActivity({ events, currentActorId, onOpen, onOpenHistory, className }: {
  events: AuditEvent[]; currentActorId?: string; onOpen: (record: { id: string; type?: string; module?: string }) => void; onOpenHistory?: () => void; className?: string
}) {
  const row = 'block px-4 py-2.5 sm:px-5'
  return (
    <Panel
      title="Recent activity"
      flush
      className={className}
      action={onOpenHistory && events.length > ACTIVITY_ROWS ? <Button variant="ghost" size="xs" onClick={onOpenHistory}>Full history</Button> : undefined}
    >
      <ol className="divide-y divide-line-soft">
        {events.slice(0, ACTIVITY_ROWS).map((event) => {
          const text = (
            <>
              <span className="block break-words text-ui leading-snug text-ink">{activitySentence(event, activityActor(event, currentActorId))}</span>
              <span className="mt-0.5 block text-meta text-ink-3">{formatRelative(event.createdAt)}</span>
            </>
          )
          return (
            <li key={event.id}>
              {event.recordId
                ? <button type="button" onClick={() => onOpen({ id: event.recordId as string, type: event.recordType, module: event.module })} className={cn(rowButton, row)}>{text}</button>
                : <div className={row}>{text}</div>}
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}

/** People and open items in each zone. Pressing a zone opens it on the site map. */
function SiteZones({ zones, onOpen, className }: { zones: SiteZone[]; onOpen: (zoneId: string) => void; className?: string }) {
  return (
    <Panel title="Site zones" flush className={className}>
      <ul className="divide-y divide-line-soft">
        {zones.map((zone) => {
          const items = [zone.permits > 0 && plural(zone.permits, 'permit'), zone.observations > 0 && plural(zone.observations, 'observation')].filter(Boolean).join(', ')
          return (
            <li key={zone.id}>
              <button type="button" onClick={() => onOpen(zone.id)} className={cn(rowButton, 'flex min-h-12 flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5 sm:px-5')}>
                <span className="min-w-0 flex-1 basis-56 truncate text-ui font-semibold text-ink">{zone.name}</span>
                {zone.incidents > 0 && <span className="text-label font-semibold text-critical">{plural(zone.incidents, 'incident')}</span>}
                {items && <span className="text-label text-ink-2">{items}</span>}
                {zone.workforce > 0 && <span className="tabular text-label text-ink-2">{plural(zone.workforce, 'worker')} inside</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}
