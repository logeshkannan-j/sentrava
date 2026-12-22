import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity, AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, Clock3, DoorOpen, Eye, FileBarChart, HardHat, Layers, Map,
  RefreshCw, ScanLine, ShieldAlert, ShieldCheck, Sparkles, UserCheck, Users,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard, getGate, getNotifications, getOverview } from '../lib/api'
import { canCreateType, navByKey } from '../lib/navigation'
import type { GateData, MonthlyReport, NotificationRow, OverviewData, RecordRow } from '../lib/types'
import { cn, formatDate, formatRelative, humanizeAction, isOverdue, priorityTone, roleLabel, severityTone, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { EmptyState, ErrorState, KpiSkeleton, Skeleton } from '../components/ui/states'
import { closedPercent, formatCount, latestScore, longMonth } from '../components/analytics/report-format'

export function CommandCentrePage() {
  const { projectId, projects, navigate, openRecord, openAI, openQuickCreate, context } = useApp()
  const canUseGate = Boolean(context?.canUseGate)
  const ppeRequestCreate = navByKey['purchase-request']?.create
  const canRaisePpeRequest = Boolean(ppeRequestCreate) && canCreateType('purchase_request', context)
  const queryClient = useQueryClient()
  const activeProject = projects.find((project) => project.id === projectId)
  const scopeName = projectId === 'all' ? 'All authorised projects' : activeProject?.name ?? 'Active project'

  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal) })
  const notificationsQuery = useQuery({ queryKey: ['notifications', projectId], queryFn: ({ signal }) => getNotifications(signal) })
  const overviewQuery = useQuery({ queryKey: ['overview', projectId], queryFn: ({ signal }) => getOverview(signal) })

  const dashboard = dashboardQuery.data
  const gate = gateQuery.data
  const overview = overviewQuery.data
  const notifications = notificationsQuery.data?.notifications ?? []
  const report = dashboard?.monthlyReport ?? null

  const refreshing = dashboardQuery.isFetching || gateQuery.isFetching || notificationsQuery.isFetching || overviewQuery.isFetching
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['dashboard', projectId] })
    void queryClient.invalidateQueries({ queryKey: ['gate', projectId] })
    void queryClient.invalidateQueries({ queryKey: ['notifications', projectId] })
    void queryClient.invalidateQueries({ queryKey: ['overview', projectId] })
  }

  if (dashboardQuery.isLoading && !dashboard) {
    return (
      <div className="space-y-5">
        <PageHeader title="Command centre" description="Gates, alerts, approvals and site activity in one place." />
        <KpiSkeleton count={4} />
        <div className="grid gap-4 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-8">{[...Array(3)].map((_, index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-44" /><div className="mt-4 space-y-2.5">{[...Array(3)].map((__, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div></div>)}</div>
          <div className="space-y-4 xl:col-span-4">{[...Array(3)].map((_, index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-36" /><div className="mt-4 space-y-2.5">{[...Array(3)].map((__, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}</div></div>)}</div>
        </div>
      </div>
    )
  }
  if (dashboardQuery.isError || !dashboard) {
    return (
      <div className="space-y-5">
        <PageHeader title="Command centre" description="Gates, alerts, approvals and site activity in one place." />
        <ErrorState message={(dashboardQuery.error as Error)?.message ?? 'The command centre could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Command centre"
        description={`Gate occupancy, alerts, approvals and site activity for ${scopeName}.`}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} />} onClick={refresh} disabled={refreshing}>Refresh</Button>
            <Button variant="secondary" size="sm" icon={<Sparkles size={14} />} onClick={() => openAI()}>Ask Biggie</Button>
            {canUseGate && <Button variant="primary" size="sm" icon={<ScanLine size={14} />} onClick={() => navigate('worker-entry')}>Open gate terminal</Button>}
          </>
        }
      />

      {projectId === 'all' && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-warning-soft px-3.5 py-2.5 text-label text-ink">
          <ShieldAlert size={16} className="text-warning" />
          You are viewing all projects, so gate movements and new records are read-only. Pick one project to act on alerts and approvals.
        </div>
      )}

      {/* Key figures from the monthly safety report, when there is one */}
      {report && <ReportFigures report={report} onOpen={() => navigate('monthly-report')} />}

      {/* Status tiles */}
      <div className="space-y-2.5">
      {report && <SourceLabel>From the live registers, as of today</SourceLabel>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {report ? (
          <StatusTile
            label="Waiting for approval"
            value={String(dashboard.stats.pendingApprovals)}
            hint={dashboard.approvals.length ? [...new Set(dashboard.approvals.map((record) => record.module))].slice(0, 3).join(', ') : 'Nothing waiting'}
            tone={dashboard.stats.pendingApprovals > 0 ? 'warning' : 'success'}
          />
        ) : (
          <StatusTile
            label="Safety compliance"
            value={`${dashboard.stats.compliance}%`}
            hint={`${dashboard.stats.complianceDelta >= 0 ? '+' : ''}${dashboard.stats.complianceDelta} pts vs previous, target ${dashboard.stats.complianceTarget}%`}
            tone={dashboard.stats.compliance >= dashboard.stats.complianceTarget ? 'success' : 'warning'}
            onClick={() => navigate('analytics')}
          />
        )}
        <StatusTile
          label="Workforce on site"
          value={`${gate?.stats.insideWorkers ?? dashboard.stats.workforceInside}`}
          suffix={`/ ${gate?.stats.totalWorkforce ?? dashboard.stats.totalWorkforce}`}
          hint={`${gate?.stats.insideVisitors ?? 0} visitor${(gate?.stats.insideVisitors ?? 0) === 1 ? '' : 's'} inside, ${gate?.stats.vehiclesInside ?? 0} vehicle${(gate?.stats.vehiclesInside ?? 0) === 1 ? '' : 's'} inside`}
          tone="info"
          onClick={canUseGate ? () => navigate('gate-dashboard') : undefined}
        />
        <StatusTile
          label="Active permits"
          value={String(dashboard.stats.activePermits)}
          hint={`${dashboard.stats.pendingPermitApprovals} awaiting approval, ${dashboard.stats.expiringPermits} expiring soon`}
          tone={dashboard.stats.pendingPermitApprovals > 0 ? 'warning' : 'success'}
          onClick={() => navigate('permits')}
        />
        <StatusTile
          label="Open observations"
          value={String(dashboard.stats.openObservations)}
          hint={`${dashboard.stats.openObservationsOverdue} overdue, ${dashboard.stats.openIncidents} open incident${dashboard.stats.openIncidents === 1 ? '' : 's'}, ${dashboard.stats.openNcr} open NCR${dashboard.stats.openNcr === 1 ? '' : 's'}`}
          tone={dashboard.stats.openObservationsOverdue > 0 ? 'critical' : 'gold'}
          onClick={() => navigate('observations')}
        />
      </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left column */}
        <div className="min-w-0 space-y-4 xl:col-span-8">
          {/* Alerts */}
          <section className="surface overflow-hidden">
            <SectionBar title="Alerts requiring attention" hint={dashboard.alerts.length ? `${plural(dashboard.alerts.length, 'item')} due, expiring, overdue or low on stock` : 'Nothing due, expiring, overdue or low on stock'} />
            {dashboard.alerts.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={21} />} title="No active alerts" description="Expiring permits, low stock and overdue items will appear here." className="py-8" />
            ) : (
              <ul className="divide-y divide-line-soft">
                {dashboard.alerts.slice(0, 6).map((record) => <AlertRow key={record.id} record={record} onOpen={() => openRecord({ id: record.id, type: record.type, module: record.module })} onOpenModule={() => navigate(moduleNav(record))} />)}
              </ul>
            )}
          </section>

          {/* Approvals */}
          <section className="surface overflow-hidden">
            <SectionBar title="Approvals and pending decisions" hint={dashboard.approvals.length ? `${plural(dashboard.approvals.length, 'item')} waiting for approval or checks` : 'Nothing waiting'} />
            {dashboard.approvals.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={21} />} title="Nothing awaiting approval" description="Pending permits, visitors and observations needing decision will appear here." className="py-8" />
            ) : (
              <ul className="divide-y divide-line-soft">
                {dashboard.approvals.slice(0, 6).map((record) => <ApprovalRow key={record.id} record={record} onOpen={() => openRecord({ id: record.id, type: record.type, module: record.module })} />)}
              </ul>
            )}
          </section>

          {/* Activity */}
          <section className="surface overflow-hidden">
            <SectionBar title="Recent activity" hint="Latest submissions, approvals and closures" />
            {dashboard.activityFeed.length === 0 ? (
              <EmptyState icon={<Activity size={21} />} title="No activity yet" description="Submitting, approving or closing records will show up here." className="py-8" />
            ) : (
              <ol className="divide-y divide-line-soft">
                {dashboard.activityFeed.slice(0, 8).map((event) => (
                  <li key={event.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                    <Activity size={16} className="mt-1 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-ui">
                        <span className="font-bold text-ink">{humanizeAction(event.action)}:</span>
                        {event.recordId ? (
                          <button type="button" onClick={() => openRecord({ id: event.recordId as string, type: event.recordType, module: event.module })} className="min-w-0 truncate font-semibold text-action hover:underline">{event.recordName ?? 'Open record'}</button>
                        ) : <span className="min-w-0 truncate text-ink-2">{event.recordName ?? 'Record'}</span>}
                      </div>
                      <div className="mt-0.5 truncate text-meta text-ink-3">
                        {event.actorId === context?.actorId ? 'You' : roleLabel(event.actorRole)}, {event.fromStatus ? `${event.fromStatus} to ${event.toStatus}` : event.toStatus}{event.reason ? `, ${event.reason}` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 whitespace-nowrap font-mono text-meta text-ink-3">{formatRelative(event.createdAt)}</span>
                  </li>
                ))}
              </ol>
            )}
            <div className="border-t border-line-soft px-4 py-2.5 sm:px-5">
              <Button variant="ghost" size="xs" onClick={() => navigate('audit-logs')}>View full history</Button>
            </div>
          </section>
        </div>

        {/* Right column */}
        <div className="min-w-0 space-y-4 xl:col-span-4">
          <GateSnapshot gate={gate} loading={gateQuery.isLoading} projectId={projectId} canUseGate={canUseGate} onOpen={() => navigate('gate-dashboard')} onTerminal={() => navigate('worker-entry')} />
          <NotificationsSnapshot notifications={notifications} loading={notificationsQuery.isLoading} error={notificationsQuery.isError ? (notificationsQuery.error as Error).message : null} onOpen={() => navigate('notifications')} />
          <ZonesSnapshot overview={overview} loading={overviewQuery.isLoading} onOpen={() => navigate('project-overview')} />
          <section className="surface p-4">
            <h2 className="mb-3 font-display text-sub font-semibold text-ink">Quick actions</h2>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" size="sm" className="justify-start" icon={<Sparkles size={14} />} onClick={() => openAI()}>Ask Biggie</Button>
              {canRaisePpeRequest && ppeRequestCreate && (
                <Button variant="secondary" size="sm" className="justify-start" icon={<HardHat size={14} />} onClick={() => openQuickCreate(ppeRequestCreate)}>PPE request</Button>
              )}
              <Button variant="secondary" size="sm" className="justify-start" icon={<Eye size={14} />} onClick={() => openQuickCreate(null)}>New observation</Button>
              <Button variant="secondary" size="sm" className="justify-start" icon={<Map size={14} />} onClick={() => navigate('project-overview')}>Site map</Button>
              <Button variant="secondary" size="sm" className="justify-start" icon={<FileBarChart size={14} />} onClick={() => navigate('reports')}>Reports</Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

/** Real documents keep their reference number in lists; other records lead with their name only. */
const isDocumentType = (type?: string) => /permit|ncr|incident|gate_pass|^access$|^visitor$/.test(type ?? '')
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Same colour rule as the Site safety score card on the dashboard. */
const scoreTone = (score: number): 'success' | 'gold' | 'critical' => (score >= 81 ? 'success' : score >= 71 ? 'gold' : 'critical')

function SourceLabel({ children }: { children: ReactNode }) {
  return <div className="text-meta font-semibold text-ink-2">{children}</div>
}

function ReportFigures({ report, onOpen }: { report: MonthlyReport; onOpen: () => void }) {
  const data = report.data
  const obs = data.observations?.month
  const stats = data.statistics ?? {}
  const score = latestScore(data)
  const figures = [
    obs && { label: 'Observations raised', value: formatCount(obs.total), hint: `${closedPercent(obs.closed, obs.total)}% closed` },
    obs && { label: 'Still open', value: formatCount(obs.open), hint: obs.open === 0 ? 'Nothing open' : 'Observations' },
    stats.safeManHours && { label: 'Safe man-hours', value: formatCount(stats.safeManHours.month), hint: 'This month' },
    stats.firstAid && { label: 'First-aid cases', value: formatCount(stats.firstAid.month), hint: `${formatCount(stats.firstAid.cumulative)} since start` },
    stats.nearHits && { label: 'Near hits', value: formatCount(stats.nearHits.month), hint: `${formatCount(stats.nearHits.cumulative)} since start` },
    typeof data.averageManpower === 'number' && { label: 'Average manpower', value: formatCount(data.averageManpower), hint: data.daysWorked ? `${data.daysWorked} days worked` : 'Workers a day' },
  ].filter(Boolean) as Array<{ label: string; value: string; hint: string }>
  return (
    <section className="surface overflow-hidden" aria-label={`From the ${longMonth(report.month)} monthly report`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1 basis-[230px]">
          <h2 className="font-display text-lead font-semibold text-ink">From the {longMonth(report.month)} monthly report</h2>
          <p className="mt-0.5 text-meta leading-snug text-ink-2">Figures for the whole month, as reported. Live registers below show what is open today.</p>
        </div>
        {score && (
          <span className="inline-flex items-center gap-1.5 text-label font-semibold text-ink-2">Site safety score <Badge tone={scoreTone(score.score)}>{score.score}{score.band ? `, ${score.band}` : ''}</Badge><span className="text-ink-3">{longMonth(score.month)}</span></span>
        )}
        <Button variant="secondary" size="xs" onClick={onOpen}>Open report</Button>
      </div>
      <dl className="grid grid-cols-2 gap-px bg-line-soft sm:grid-cols-3 xl:grid-cols-6">
        {figures.map((item) => (
          <div key={item.label} className="bg-surface px-4 py-3">
            <dt className="text-meta font-semibold text-ink-2">{item.label}</dt>
            <dd className="tabular mt-1 font-display text-h3 font-bold leading-none text-ink">{item.value}</dd>
            <dd className="mt-1 text-meta text-ink-2">{item.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function moduleNav(record: RecordRow): string {
  if (record.type === 'permit') return 'permits'
  if (record.type === 'observation') return 'observations'
  if (record.type === 'incident') return 'incidents'
  if (record.type === 'ncr') return 'ncr'
  if (record.type === 'ppe') return 'ppe'
  if (record.type === 'equipment') return 'equipment'
  if (record.type === 'visitor') return 'visitors'
  return 'dashboard'
}

function StatusTile({ label, value, suffix, hint, tone, onClick }: { label: string; value: string; suffix?: string; hint: string; tone: 'success' | 'warning' | 'info' | 'critical' | 'gold'; onClick?: () => void }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-label font-semibold text-ink-2"><SignMark tone={tone} />{label}</span>
        <span className="mt-2 flex items-baseline gap-1.5">
          <span className="tabular font-display text-d3 font-bold leading-none text-ink">{value}</span>
          {suffix && <span className="text-label font-bold text-ink-3">{suffix}</span>}
        </span>
        <span className="mt-1.5 block text-meta leading-snug text-ink-2">{hint}</span>
      </span>
    </>
  )
  if (!onClick) return <div className="surface flex items-start gap-3 p-4 text-left">{body}</div>
  return (
    <button type="button" onClick={onClick} className="surface flex items-start gap-3 p-4 text-left hover:border-line-strong">
      {body}
    </button>
  )
}

function SectionBar({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex items-start gap-3 border-b border-line-soft px-4 py-3.5 sm:px-5">
      <div className="min-w-0">
        <h2 className="font-display text-lead font-semibold text-ink">{title}</h2>
        <p className="mt-0.5 text-meta leading-snug text-ink-2">{hint}</p>
      </div>
    </div>
  )
}

function AlertRow({ record, onOpen, onOpenModule }: { record: RecordRow; onOpen: () => void; onOpenModule: () => void }) {
  const overdue = isOverdue(record.date, record.status)
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2 sm:px-5">
      <span className="grid size-9 shrink-0 place-items-center text-ink-3">
        {record.type === 'permit' ? <ShieldCheck size={18} /> : record.type === 'observation' ? <Eye size={18} /> : <AlertTriangle size={18} />}
      </span>
      <div className="min-w-0 flex-1 basis-[180px]">
        <div className="flex min-w-0 items-center gap-x-2">
          <span className="min-w-0 truncate text-ui font-bold text-ink">{record.name}</span>
          {isDocumentType(record.type) && <span className="font-mono text-meta font-bold text-action">{record.code}</span>}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-3">
          <span>{record.module}</span><span>{record.owner}</span>
          <span className={cn('inline-flex items-center gap-1', overdue && 'font-bold text-critical')}><Clock3 size={12} />{formatDate(record.date)}{overdue ? ', overdue' : ''}</span>
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <Badge tone={priorityTone(record.priority)}>{record.priority ?? 'Medium'}</Badge>
        <Badge tone={statusTone(record.status)} dot>{record.status}</Badge>
        <Button variant="secondary" size="xs" onClick={onOpen}>Open</Button>
        <Button variant="ghost" size="xs" onClick={onOpenModule} aria-label={`Open ${record.module} module`}><ArrowRight size={14} /></Button>
      </div>
    </li>
  )
}

function ApprovalRow({ record, onOpen }: { record: RecordRow; onOpen: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
      <span className="grid size-9 shrink-0 place-items-center text-ink-3"><ClipboardCheck size={18} /></span>
      <div className="min-w-0 flex-1 basis-[180px]">
        <div className="flex min-w-0 items-center gap-x-2">
          <span className="min-w-0 truncate text-ui font-bold text-ink">{record.name}</span>
          {isDocumentType(record.type) && <span className="shrink-0 font-mono text-meta font-bold text-action">{record.code}</span>}
        </div>
        <div className="mt-0.5 truncate text-meta text-ink-3">{record.module}, {record.owner}, {record.date ? formatDate(record.date) : 'No due date'}{record.location ? `, ${record.location}` : ''}</div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <Badge tone={statusTone(record.status)} dot>{record.status}</Badge>
        <Button variant="secondary" size="xs" onClick={onOpen}>Review</Button>
      </div>
    </li>
  )
}

function GateSnapshot({ gate, loading, projectId, canUseGate, onOpen, onTerminal }: { gate: GateData | undefined; loading: boolean; projectId: string; canUseGate: boolean; onOpen: () => void; onTerminal: () => void }) {
  return (
    <section className="surface overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lead font-semibold text-ink">Gate snapshot</h2>
          <p className="mt-0.5 text-meta text-ink-2">Who is on site now and today’s gate movements</p>
        </div>
        {gate && <Badge tone={gate.stats.deniedToday > 0 ? 'warning' : 'success'} dot>{gate.stats.deniedToday > 0 ? `${gate.stats.deniedToday} denied today` : 'Gates clear'}</Badge>}
      </div>
      {loading && !gate ? (
        <div className="grid grid-cols-2 gap-2 p-4">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-14 rounded-lg" />)}</div>
      ) : !gate ? (
        <div className="px-4 py-5 text-label text-ink-2">Gate data is not available right now.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 p-4">
            {[
              { label: 'Workers inside', value: `${gate.stats.insideWorkers}/${gate.stats.totalWorkforce}`, icon: Users },
              { label: 'Visitors inside', value: String(gate.stats.insideVisitors), icon: UserCheck },
              { label: 'Vehicles inside', value: String(gate.stats.vehiclesInside), icon: DoorOpen },
              { label: 'Pending approvals', value: String(gate.stats.pendingApprovals), icon: ClipboardCheck },
            ].map((item) => {
              const Icon = item.icon
              return (
                <div key={item.label} className="rounded-lg border border-line-soft bg-surface-2 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-1"><span className="text-meta font-semibold text-ink-2">{item.label}</span><Icon size={14} className="text-ink-3" /></div>
                  <div className="tabular mt-1 font-display text-h3 font-bold leading-none text-ink">{item.value}</div>
                </div>
              )
            })}
          </div>
          <ul className="space-y-1.5 px-4 pb-3">
            {gate.gateLocations.map((location) => (
              <li key={location.id} className="flex items-center gap-2 text-label">
                <span className={cn('size-1.5 rounded-full', location.status === 'Open' ? 'bg-success' : 'bg-warning')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink-2">{location.name}</span>
                <span className="text-meta text-ink-3">{location.type}</span>
                <Badge tone={statusTone(location.status)}>{location.status}</Badge>
              </li>
            ))}
          </ul>
        </>
      )}
      {canUseGate && (
        <div className="flex flex-wrap gap-2 border-t border-line-soft px-4 py-3">
          <Button variant="secondary" size="sm" icon={<DoorOpen size={14} />} onClick={onOpen} className="flex-1">Control room</Button>
          <Button variant="secondary" size="sm" icon={<ScanLine size={14} />} onClick={onTerminal} disabled={projectId === 'all'} className="flex-1">Gate terminal</Button>
        </div>
      )}
    </section>
  )
}

function NotificationsSnapshot({ notifications, loading, error, onOpen }: { notifications: NotificationRow[]; loading: boolean; error: string | null; onOpen: () => void }) {
  const sorted = [...notifications].sort((a, b) => Number(a.read) - Number(b.read)).slice(0, 4)
  const unread = notifications.filter((item) => !item.read).length
  return (
    <section className="surface overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lead font-semibold text-ink">Notifications</h2>
          <p className="mt-0.5 text-meta text-ink-2">{unread > 0 ? `${unread} unread of ${notifications.length}` : notifications.length ? 'All read' : 'None right now'}</p>
        </div>
        {unread > 0 && <Badge tone="gold" dot>{unread} new</Badge>}
      </div>
      {loading ? (
        <div className="space-y-2 p-4">{[...Array(3)].map((_, index) => <Skeleton key={index} className="h-11 rounded-lg" />)}</div>
      ) : error ? (
        <div className="px-4 py-4 text-label text-critical">{error}</div>
      ) : sorted.length === 0 ? (
        <div className="px-4 py-5 text-label text-ink-2">Nothing new. Alerts and approval requests will show here.</div>
      ) : (
        <ul className="divide-y divide-line-soft">
          {sorted.map((item) => (
            <li key={item.id} className={cn('px-4 py-2.5', !item.read && 'bg-info-soft')}>
              <div className="flex items-center gap-2">
                <Badge tone={severityTone(item.severity)} dot>{item.severity}</Badge>
                {!item.read && <span className="size-1.5 rounded-full bg-action" aria-label="Unread" />}
                <span className="ml-auto shrink-0 font-mono text-meta text-ink-3">{formatRelative(item.createdAt)}</span>
              </div>
              <div className="mt-1 truncate text-ui font-bold text-ink">{item.title}</div>
              <div className="mt-0.5 line-clamp-2 text-meta leading-snug text-ink-2">{item.body}</div>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-line-soft px-4 py-2.5">
        <Button variant="ghost" size="xs" icon={<ArrowRight size={12} />} onClick={onOpen}>Open notification centre</Button>
      </div>
    </section>
  )
}

function ZonesSnapshot({ overview, loading, onOpen }: { overview: OverviewData | undefined; loading: boolean; onOpen: () => void }) {
  return (
    <section className="surface overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lead font-semibold text-ink">Site zones</h2>
          <p className="mt-0.5 truncate text-meta text-ink-2">{overview?.project ? `${overview.project.name}, people and open items by zone` : 'Project site map'}</p>
        </div>
      </div>
      {loading ? (
        <div className="space-y-2 p-4">{[...Array(3)].map((_, index) => <Skeleton key={index} className="h-10 rounded-lg" />)}</div>
      ) : !overview ? (
        <div className="px-4 py-5 text-label text-ink-2">Site map data is not available right now.</div>
      ) : overview.zones.length === 0 ? (
        <EmptyState icon={<Layers size={20} />} title="No site zones yet" description="Zones show here once the site layout is added. Permits, observations and incidents are in their own registers meanwhile." className="py-7" />
      ) : (
        <ul className="space-y-1.5 p-3">
          {overview.zones.map((zone) => (
            <li key={zone.id} className="flex items-center gap-2.5 rounded-lg border border-line-soft bg-surface-2 px-3 py-2">
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: zone.color }} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-label font-bold text-ink">{zone.name}</div>
                <div className="text-meta text-ink-3">{plural(zone.permits, 'permit')}, {plural(zone.observations, 'observation')}, {plural(zone.incidents, 'incident')}</div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-meta font-bold text-ink-2"><Users size={14} />{zone.workforce}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-line-soft px-4 py-2.5">
        <Button variant="ghost" size="xs" onClick={onOpen}>Open site map</Button>
      </div>
    </section>
  )
}
