import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CalendarCheck, Check, CheckCircle2, FilePlus2, FileText, RefreshCw, ShieldCheck, Users, XCircle } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../lib/app-context'
import type { ApiContext, DashboardData } from '../lib/types'
import { cn, exportCsv, exportExcel as writeExcel, formatDate, formatDateTime, todayISO } from '../lib/utils'
import { useToast } from '../components/ui/toast'
import { Button, PageHeader } from '../components/ui/primitives'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { longMonth } from '../components/analytics/report-format'

export type ReportKind = 'executive' | 'safety' | 'workforce' | 'gate' | 'permit'

const reports: Array<{ id: ReportKind; title: string; description: string; icon: typeof FileText; scope: string }> = [
  { id: 'executive', title: 'Executive safety and operations brief', description: 'One page for leadership: compliance score, workforce, permits, observations, NCRs, incidents and approvals.', icon: ShieldCheck, scope: 'Leadership, monthly' },
  { id: 'safety', title: 'Safety performance report', description: 'Observations, NCRs, incidents and inspections, with corrective actions that are getting old.', icon: FileText, scope: 'Safety team, weekly' },
  { id: 'workforce', title: 'Workforce and induction report', description: 'Registered workers, who is on site, ID checks in progress and induction status.', icon: Users, scope: 'Workforce, weekly' },
  { id: 'gate', title: 'Gate and access report', description: 'Entries, exits, refused attempts, visitors, vehicles and material gate passes.', icon: ArrowUpRight, scope: 'Security, daily' },
  { id: 'permit', title: 'Permit to work register', description: 'Every permit with its status, risk level, valid hours and approvals still waiting.', icon: CheckCircle2, scope: 'Operations, daily' },
]

/** The signed-in person's name for "Prepared by"; account ids (e.g. local-developer) give way to the role. */
function preparedByName(context: ApiContext | null | undefined): string {
  const name = context?.authMode === 'session' ? (context?.user?.name || context?.name || '').trim() : ''
  const accountId = !name || name === context?.actorId || /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(name)
  if (!accountId) return name
  return context?.user?.roleLabel || context?.roleLabel || 'Site team'
}

/** A percentage, or "—" when there is nothing to measure it against (e.g. 0 of 0 inspections). */
function percentOf(value: number, total: number): string {
  return total > 0 ? `${value}%` : '—'
}

export function ReportsPage() {
  const [active, setActive] = useState<ReportKind>('executive')
  const { navigate, projectId } = useApp()
  // Shared with the dashboard and the preview below: tells whether a monthly safety report exists.
  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => import('../lib/api').then((api) => api.getDashboard(signal)) })
  const monthly = dashboardQuery.data?.monthlyReport ?? null

  return (
    <div className="space-y-5">
      <PageHeader title="Reports and exports" description="Ready-to-print reports made from your live site records. Pick a report, check the preview, then print it, save it as PDF or download it for Excel." />
      <div className={cn('grid gap-3 sm:grid-cols-2', monthly ? 'lg:grid-cols-3' : 'xl:grid-cols-5')}>
        {monthly && (
          <button type="button" onClick={() => navigate('monthly-report')} className="surface group flex flex-col p-4 text-left hover:border-line-strong">
            <span className="text-ink-3"><CalendarCheck size={20} /></span>
            <span className="mt-3 text-ui font-bold leading-snug text-ink">Monthly safety report</span>
            <span className="mt-1 text-meta font-semibold text-ink-3">Safety team, monthly</span>
            <span className="mt-2 text-label leading-relaxed text-ink-2">{monthly.month ? longMonth(monthly.month) : 'The latest month'}: manpower, safe man-hours, training, observations, injuries and the site score, as reported.</span>
            <span className="mt-auto inline-flex items-center gap-1 pt-3 text-meta font-bold text-ink-2 group-hover:text-action">Open monthly report <ArrowUpRight size={11} /></span>
          </button>
        )}
        {reports.map((report) => {
          const Icon = report.icon
          const selected = active === report.id
          return (
            <button key={report.id} type="button" onClick={() => setActive(report.id)} className={cn('surface group flex flex-col p-4 text-left hover:border-line-strong', selected && 'border-action bg-info-soft')}>
              <span className="text-ink-3"><Icon size={20} /></span>
              <span className="mt-3 text-ui font-bold leading-snug text-ink">{report.title}</span>
              <span className="mt-1 text-meta font-semibold text-ink-3">{report.scope}</span>
              <span className="mt-2 text-label leading-relaxed text-ink-2">{report.description}</span>
              <span className={cn('mt-auto inline-flex items-center gap-1 pt-3 text-meta font-bold', selected ? 'text-action' : 'text-ink-2')}>{selected ? <><Check size={11} />Viewing report</> : <>Open report <ArrowUpRight size={11} /></>}</span>
            </button>
          )
        })}
      </div>
      <ReportPreview key={active} kind={active} />
    </div>
  )
}

function ReportPreview({ kind }: { kind: ReportKind }) {
  const toast = useToast()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [evidence, setEvidence] = useState<{ name: string; dataUrl: string } | null>(null)
  const report = reports.find((item) => item.id === kind)!
  const { context, projectId, projects } = useApp()
  // Reports must never request record types the signed-in role cannot view (the API would reject them).
  const allowed = context?.allowedTypes ?? '*'
  const canViewType = (type: string) => allowed === '*' || allowed.includes(type)
  const canViewPermits = canViewType('permit')
  const canViewWorkers = canViewType('worker')
  const canViewGateData = canViewWorkers || Boolean(context?.canUseGate)
  const wantPermits = (kind === 'permit' || kind === 'executive') && canViewPermits
  const wantGateData = (kind === 'gate' || kind === 'executive' || kind === 'workforce') && canViewGateData

  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => import('../lib/api').then((api) => api.getDashboard(signal)) })
  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => import('../lib/api').then((api) => api.getGate(signal)), enabled: wantGateData })
  const permitsQuery = useQuery({ queryKey: ['records', 'permit', 'report'], queryFn: ({ signal }) => import('../lib/api').then((api) => api.getRecords({ types: ['permit'], limit: 100 }, signal)), enabled: wantPermits })
  const d = dashboardQuery.data

  const loading = dashboardQuery.isLoading
  const error = dashboardQuery.error

  const onEvidence = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 3 * 1024 * 1024) { toast.toast({ title: 'Image too large', description: 'Choose an image under 3 MB for the report appendix.', variant: 'warning' }); return }
    const dataUrl = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(file) })
    setEvidence({ name: file.name, dataUrl })
  }

  if (loading) {
    return <div className="surface p-6"><div className="flex items-center gap-3"><Skeleton className="size-11 rounded-xl" /><div className="space-y-2"><Skeleton className="h-4 w-56" /><Skeleton className="h-3 w-40" /></div></div><div className="mt-6 grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-20 rounded-xl" />)}</div><Skeleton className="mt-5 h-56 rounded-xl" /></div>
  }
  if (error || !d) {
    return <div className="surface p-6"><ErrorState message={(error as Error)?.message ?? 'Report data could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} /></div>
  }

  const s = d.stats
  const projectName = projects.find((project) => project.id === projectId)?.name ?? (d.projects.length === 1 ? d.projects[0].name : 'All projects')
  const preparedLine = `Prepared by ${preparedByName(context)}, ${formatDate(d.generatedAt)}, ${projectName}`
  const permits = permitsQuery.data?.records ?? []

  const sections: Array<{ label: string; value: string; hint?: string }> = [
    { label: 'Safety compliance score', value: `${s.compliance}%`, hint: `${s.complianceDelta >= 0 ? '+' : ''}${s.complianceDelta} pts vs previous period, target ${s.complianceTarget}%` },
    { label: 'Workforce inside site', value: `${s.workforceInside} / ${s.totalWorkforce}`, hint: `${s.activeProjects} active project${s.activeProjects === 1 ? '' : 's'} in scope` },
    { label: 'Active permits', value: String(s.activePermits), hint: `${s.pendingPermitApprovals} awaiting approval, ${s.expiringPermits} expiring` },
    { label: 'Open observations', value: String(s.openObservations), hint: `${s.openObservationsOverdue} overdue for closure` },
    { label: 'Open NCRs', value: String(s.openNcr), hint: `${s.pendingNcr} pending, ${s.closedNcr} closed` },
    { label: 'Incidents recorded', value: String(s.incidents), hint: `${s.nearMiss} near miss, ${s.lostTime} lost time, ${s.daysSinceLti == null ? 'LTI streak not recorded' : `${s.daysSinceLti} days since LTI`}` },
    { label: 'Inspection completion', value: percentOf(s.inspectionRate, s.inspectionsTotal), hint: s.inspectionsTotal > 0 ? `${s.inspectionsCompleted} of ${s.inspectionsTotal} completed` : 'No inspections recorded yet' },
    { label: 'Pending approvals', value: String(s.pendingApprovals), hint: `${s.pendingVisitors} visitor pass approvals pending` },
  ]

  const reportRows = (): Array<Record<string, string | number>> => {
    if (kind === 'permit') return permits.map((record) => ({ Reference: record.code, Permit: record.name, Status: record.status, Risk: String(record.meta?.risk ?? record.priority ?? '—'), Owner: record.owner, Location: record.location ?? '', 'Valid until': record.date }))
    return [
      { Metric: 'Generated at', Value: formatDateTime(d.generatedAt) },
      ...sections.map((section) => ({ Metric: section.label, Value: section.value, Detail: section.hint ?? '' })),
      { Metric: 'Safety trend (recent)', Value: d.safetyTrend.map((item) => `${item.name}: ${item.score}%`).join(' | ') },
      { Metric: 'Risk distribution', Value: d.riskDistribution.map((item) => `${item.name}: ${item.value}`).join(' | ') },
    ]
  }

  const exportExcel = () => {
    writeExcel(`sentrava-${kind}-report-${todayISO()}.xls`, `SENTRAVA, ${report.title}, ${projectName}`, reportRows())
    toast.success('Excel report downloaded', 'Open the .xls file in Excel, LibreOffice or Google Sheets.')
  }
  const exportCsvFile = () => {
    exportCsv(`sentrava-${kind}-report-${todayISO()}.csv`, reportRows())
    toast.success('CSV report downloaded')
  }

  const printReport = () => setPreviewOpen(true)

  return (
    <div className="surface overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-line-soft bg-surface-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="text-meta font-semibold text-ink-3">Live preview, {projectName}</div>
          <h2 className="mt-1 font-display text-title font-semibold text-ink">{report.title}</h2>
          <p className="mt-1 text-label text-ink-2">Figures as of {formatDateTime(d.generatedAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={() => { void dashboardQuery.refetch(); if (wantPermits) void permitsQuery.refetch(); if (wantGateData) void gateQuery.refetch() }}>Refresh</Button>
          <Button variant="secondary" size="sm" onClick={() => void exportCsvFile()}>CSV</Button>
          <Button variant="secondary" size="sm" onClick={() => void exportExcel()}>Excel</Button>
          <Button variant="primary" size="sm" icon={<FileText size={14} />} onClick={printReport}>Print or save as PDF</Button>
        </div>
      </div>

      <div className="bg-canvas p-3 sm:p-5">
        <div className="mx-auto max-w-5xl overflow-hidden rounded-xl border border-line bg-surface">
          <ReportCover kind={kind} data={d} projectName={projectName} />
          <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
            {sections.map((section) => (
              <div key={section.label} className="rounded-lg border border-line-soft bg-surface-2 p-3.5">
                <div className="text-micro font-semibold text-ink-3">{section.label}</div>
                <div className="mt-1.5 tabular font-display text-h2 font-bold leading-none text-ink">{section.value}</div>
                <div className="mt-1.5 text-meta leading-snug text-ink-2">{section.hint}</div>
              </div>
            ))}
          </div>

          {(kind === 'executive' || kind === 'safety') && (
            <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:px-6 sm:pb-6">
              <div className="rounded-lg border border-line-soft p-4">
                <h3 className="mb-3 font-display text-sub font-semibold text-ink">Safety score trend</h3>
                <div className="space-y-2">
                  {d.safetyTrend.slice(-6).map((point) => (
                    <div key={point.name} className="flex items-center gap-3">
                      <span className="w-14 shrink-0 text-label font-semibold text-ink-2">{point.name}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-sm bg-surface-3"><div className="h-full rounded-sm bg-[var(--chart-gold)]" style={{ width: `${point.score}%` }} /></div>
                      <span className="w-10 text-right font-mono text-label font-bold text-ink">{point.score}%</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-line-soft p-4">
                <h3 className="mb-3 font-display text-sub font-semibold text-ink">Risk distribution</h3>
                <div className="space-y-2">
                  {d.riskDistribution.map((item, index) => {
                    const colors = ['var(--chart-green)', 'var(--chart-gold)', 'var(--chart-orange)', 'var(--chart-red)']
                    const total = d.riskDistribution.reduce((sum, entry) => sum + entry.value, 0) || 1
                    return (
                      <div key={item.name} className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-label font-semibold text-ink-2">{item.name}</span>
                        <div className="h-2 flex-1 overflow-hidden rounded-sm bg-surface-3"><div className="h-full rounded-sm" style={{ width: `${Math.round((item.value / total) * 100)}%`, background: colors[index % colors.length] }} /></div>
                        <span className="w-10 text-right font-mono text-label font-bold text-ink">{item.value}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {kind === 'permit' && !canViewPermits && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="rounded-lg border border-dashed border-line p-4 text-ui text-ink-2">Your role cannot see work permits, so the permit list is left out of this report.</div>
            </div>
          )}

          {(kind === 'permit' || kind === 'executive') && canViewPermits && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <h3 className="mb-3 font-display text-sub font-semibold text-ink">Permit register ({permits.length})</h3>
              {permits.length === 0 ? <div className="rounded-lg border border-dashed border-line p-4 text-ui text-ink-2">No permits in this project yet.</div> : (
                <div className="overflow-x-auto rounded-xl border border-line-soft">
                  <table className="w-full min-w-[560px] border-collapse text-left text-label">
                    <thead><tr className="border-b border-line-soft bg-surface-2 text-meta text-ink-3"><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Permit</th><th className="px-3 py-2">Risk</th><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Valid until</th></tr></thead>
                    <tbody>{permits.map((permit) => <tr key={permit.id} className="border-b border-line-soft last:border-0"><td className="px-3 py-2 font-mono text-meta font-bold text-ink">{permit.code}</td><td className="px-3 py-2 font-semibold text-ink">{permit.name}</td><td className="px-3 py-2 text-ink-2">{String(permit.meta?.risk ?? permit.priority ?? '—')}</td><td className="px-3 py-2 text-ink-2">{permit.owner}</td><td className="px-3 py-2 text-ink-2">{permit.status}</td><td className="px-3 py-2 tabular text-meta text-ink-2">{permit.date}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {kind === 'workforce' && !canViewWorkers && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="rounded-lg border border-dashed border-line p-4 text-ui text-ink-2">Your role cannot see worker and gate details, so they are left out of this report.</div>
            </div>
          )}

          {kind === 'workforce' && canViewWorkers && gateQuery.data && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <h3 className="mb-3 font-display text-sub font-semibold text-ink">Workforce on site ({gateQuery.data.insideWorkerList.length} inside, {gateQuery.data.workers.length} registered)</h3>
              {gateQuery.data.workers.length === 0 ? <div className="rounded-lg border border-dashed border-line p-4 text-ui text-ink-2">No workers registered in this project yet.</div> : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {gateQuery.data.workers.slice(0, 12).map((worker) => (
                    <div key={worker.id} className="flex items-center gap-2.5 rounded-lg border border-line-soft px-3 py-2">
                      <span className={cn('size-2.5 shrink-0 rounded-full', worker.inside ? 'bg-success' : 'bg-ink-3')} />
                      <div className="min-w-0 flex-1"><div className="truncate text-ui font-bold text-ink">{worker.name}</div><div className="truncate font-mono text-meta text-ink-3">{worker.code}, {worker.trade || 'General'}</div></div>
                      <span className="text-meta font-bold text-ink-2">{worker.inside ? 'Inside' : worker.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {kind === 'gate' && !canViewGateData && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="rounded-lg border border-dashed border-line p-4 text-ui text-ink-2">Your role cannot see gate movements, so they are left out of this report.</div>
            </div>
          )}

          {kind === 'gate' && canViewGateData && gateQuery.data && (
            <div className="grid gap-3 px-4 pb-4 sm:grid-cols-3 sm:px-6 sm:pb-6">
              {[['Entries today', gateQuery.data.stats.entriesToday], ['Exits today', gateQuery.data.stats.exitsToday], ['Denied attempts', gateQuery.data.stats.deniedToday], ['Visitors inside', gateQuery.data.stats.insideVisitors], ['Vehicles inside', gateQuery.data.stats.vehiclesInside], ['Material passes pending', gateQuery.data.stats.materialPending]].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border border-line-soft bg-surface-2 p-3.5"><div className="text-micro font-semibold text-ink-3">{label}</div><div className="mt-1 font-display text-h2 font-semibold text-ink">{value}</div></div>
              ))}
            </div>
          )}

          {evidence && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <h3 className="mb-2 font-display text-sub font-semibold text-ink">Photo added: {evidence.name}</h3>
              <img src={evidence.dataUrl} alt={`Evidence: ${evidence.name}`} className="max-h-[360px] rounded-lg border border-line object-contain" />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft bg-surface-2 px-4 py-3 text-meta text-ink-3 sm:px-6">
            <span className="font-semibold text-ink-2">SENTRAVA. Your site, your team, your intelligence.</span>
            <span>{preparedLine}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3.5 sm:px-5">
        <label className="inline-flex cursor-pointer items-center gap-2 text-label font-semibold text-ink-2">
          <FilePlus2 size={14} className="text-action" />
          <span>Add a photo to this report (optional)</span>
          <input type="file" accept="image/*" className="sr-only" onChange={(event) => void onEvidence(event.target.files?.[0])} />
        </label>
        {evidence && <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 py-1 text-meta text-ink-2">{evidence.name}<button type="button" onClick={() => setEvidence(null)} className="text-ink-3 hover:text-critical" aria-label="Remove evidence image"><XCircle size={12} /></button></span>}
        <span className="ml-auto text-meta text-ink-3">The photo is only used for this report and is not saved.</span>
      </div>

      <ReportPrintDialog open={previewOpen} onClose={() => setPreviewOpen(false)} kind={kind} preparedLine={preparedLine} />
    </div>
  )
}

function ReportCover({ kind, data, projectName }: { kind: ReportKind; data: DashboardData; projectName: string }) {
  const report = reports.find((item) => item.id === kind)!
  const Icon = report.icon
  return (
    <div className="border-b border-line bg-surface-2 p-5 text-ink sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-label font-semibold text-ink-2">SENTRAVA, confidential</div>
          <h2 className="mt-2 max-w-xl font-display text-h2 font-bold leading-tight text-ink sm:text-d3">{report.title}</h2>
          <p className="mt-1.5 text-ui text-ink-2">{projectName}. Reporting scope: {report.scope}</p>
        </div>
        <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-3.5 py-2.5">
          <span className="text-ink-3"><Icon size={20} /></span>
          <div className="leading-tight"><div className="text-meta font-semibold text-ink-3">Prepared for</div><div className="text-ui font-bold text-ink">Executive leadership</div></div>
        </div>
      </div>
      <div className="mt-5 border-t border-line pt-3 text-meta text-ink-2">
        Generated <span className="tabular text-ink">{formatDateTime(data.generatedAt)}</span>
      </div>
    </div>
  )
}

function ReportPrintDialog({ open, onClose, kind, preparedLine }: { open: boolean; onClose: () => void; kind: ReportKind; preparedLine: string }) {
  const toast = useToast()
  const { context, projectId } = useApp()
  const allowed = context?.allowedTypes ?? '*'
  const canViewType = (type: string) => allowed === '*' || allowed.includes(type)
  const query = useQuery({
    queryKey: ['report-print', projectId, kind, allowed, context?.canUseGate ?? false],
    queryFn: async () => {
      const api = await import('../lib/api')
      const canPermits = canViewType('permit')
      const safetyTypes = ['observation', 'ncr', 'incident'].filter(canViewType)
      const canWorkers = canViewType('worker')
      const canGate = canWorkers || Boolean(context?.canUseGate)
      const [dashboard, gate, permits, safety, workers] = await Promise.all([
        api.getDashboard(),
        canGate ? api.getGate() : Promise.resolve(null),
        canPermits ? api.getRecords({ types: ['permit'], limit: 100 }) : Promise.resolve(null),
        safetyTypes.length ? api.getRecords({ types: safetyTypes, limit: 100 }) : Promise.resolve(null),
        canWorkers ? api.getRecords({ types: ['worker'], limit: 100 }) : Promise.resolve(null),
      ])
      return { dashboard, gate, canPermits, permits: permits?.records ?? [], safety: safety?.records ?? [], workers: workers?.records ?? [] }
    },
    enabled: open,
  })
  const report = reports.find((item) => item.id === kind)!
  const dataset = query.data
  const print = () => { window.print() }
  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
        <DialogContent variant="xl" className="max-w-[940px]" aria-describedby="report-print-desc">
          <DialogHeader>
            <DialogTitle>Print preview: {report.title}</DialogTitle>
            <DialogDescription id="report-print-desc">A print-optimised page opens in your browser dialog. Choose “Save as PDF” to keep a copy, or pick a printer.</DialogDescription>
          </DialogHeader>
          <DialogBody className="bg-canvas-2">
            {query.isLoading && <div className="space-y-3 rounded-xl bg-white p-6">{[...Array(8)].map((_, index) => <Skeleton key={index} className="h-4 w-full" />)}</div>}
            {query.isError && <InlineAlert tone="critical">Could not prepare the print view. Close this window and try again.</InlineAlert>}
            {dataset && (
              <div className="mx-auto max-w-[820px] rounded-lg bg-white p-6 text-[#111827] shadow-sm sm:p-8" style={{ fontFamily: '"Sofia Sans Semi Condensed Variable", sans-serif' }}>
                <div className="flex items-start justify-between border-b-2 border-[#111827] pb-4">
                  <div>
                    <div className="font-display text-h2 font-bold tracking-[0.18em] text-[#0B111C]">SENTRA<span className="text-[#2F659D]">VA</span></div>
                    <div className="mt-1 text-micro font-semibold text-[#5A6679]">Your site, your team, your intelligence.</div>
                  </div>
                  <div className="text-right text-meta text-[#4B5565]"><div className="font-bold text-[#111827]">{report.title}</div><div>{dataset.dashboard.projects.map((project) => project.name).join(' · ') || 'All projects'}</div><div>Generated {formatDateTime(dataset.dashboard.generatedAt)}</div></div>
                </div>
                <p className="mt-3 text-label leading-relaxed text-[#4B5565]">This preview mirrors the printed A4 report. Use your browser’s print dialog to output a PDF or send it to a printer.</p>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <span className="mr-auto hidden text-meta text-ink-3 sm:inline">Opens your browser’s print window. Nothing is sent anywhere.</span>
            <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
            <Button variant="primary" size="sm" disabled={!dataset} icon={<FileText size={14} />} onClick={() => { try { print() } catch { toast.error('Print dialog unavailable', 'Use Ctrl+P in your browser.') } }}>Print or save as PDF</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dataset && createPortal(
        <div id="print-root" className="mx-auto max-w-[820px] bg-white p-6 text-[#111827] sm:p-8" style={{ fontFamily: '"Sofia Sans Semi Condensed Variable", sans-serif' }}>
          <div className="flex items-start justify-between border-b-2 border-[#111827] pb-4">
            <div>
              <div className="font-display text-h2 font-bold tracking-[0.18em] text-[#0B111C]">SENTRA<span className="text-[#2F659D]">VA</span></div>
              <div className="mt-1 text-micro font-semibold text-[#5A6679]">Your site, your team, your intelligence.</div>
            </div>
            <div className="text-right text-meta text-[#4B5565]"><div className="font-bold text-[#111827]">{report.title}</div><div>{dataset.dashboard.projects.map((project) => project.name).join(' · ') || 'All projects'}</div><div>Generated {formatDateTime(dataset.dashboard.generatedAt)}</div></div>
          </div>
          <div className="mt-5 grid grid-cols-4 gap-3">
            {[
              ['Compliance', `${dataset.dashboard.stats.compliance}%`], ['Workforce inside', `${dataset.dashboard.stats.workforceInside}/${dataset.dashboard.stats.totalWorkforce}`],
              ['Active permits', String(dataset.dashboard.stats.activePermits)], ['Open observations', String(dataset.dashboard.stats.openObservations)],
              ['Open NCR', String(dataset.dashboard.stats.openNcr)], ['Incidents', String(dataset.dashboard.stats.incidents)], ['Inspection rate', percentOf(dataset.dashboard.stats.inspectionRate, dataset.dashboard.stats.inspectionsTotal)], ['Pending approvals', String(dataset.dashboard.stats.pendingApprovals)],
            ].map(([label, value]) => <div key={label} className="rounded-lg border border-[#D8DEE6] p-2.5"><div className="text-micro font-semibold text-[#5A6679]">{label}</div><div className="mt-1 font-display text-title font-bold text-[#111827]">{value}</div></div>)}
          </div>
          <div className="mt-6">
            <div className="text-meta font-semibold text-[#5A6679]">Key operational findings</div>
            <ul className="mt-2 space-y-1.5 text-label leading-relaxed text-[#1F2937]">
              <li>• Safety compliance is {dataset.dashboard.stats.compliance}% against a target of {dataset.dashboard.stats.complianceTarget}% ({dataset.dashboard.stats.complianceDelta >= 0 ? '+' : ''}{dataset.dashboard.stats.complianceDelta} points vs previous period).</li>
              {dataset.gate && <li>• {dataset.dashboard.stats.workforceInside} of {dataset.dashboard.stats.totalWorkforce} registered workers are currently inside site; {dataset.gate.stats.entriesToday} entries and {dataset.gate.stats.exitsToday} exits were recorded today.</li>}
              <li>• {dataset.dashboard.stats.activePermits} permits are active; {dataset.dashboard.stats.pendingPermitApprovals} are awaiting approval and {dataset.dashboard.stats.expiringPermits} are expiring soon.</li>
              <li>• {dataset.dashboard.stats.openObservations} observations remain open ({dataset.dashboard.stats.openObservationsOverdue} overdue); {dataset.dashboard.stats.openNcr} NCRs are open.</li>
              <li>• {dataset.dashboard.stats.incidents} incidents recorded ({dataset.dashboard.stats.nearMiss} near miss, {dataset.dashboard.stats.lostTime} lost time){dataset.dashboard.stats.daysSinceLti == null ? '.' : `; ${dataset.dashboard.stats.daysSinceLti} days since last lost-time injury.`}</li>
            </ul>
          </div>
          {(kind === 'permit' || kind === 'executive') && dataset.canPermits && (
            <div className="mt-6">
              <div className="text-meta font-semibold text-[#5A6679]">Permit to Work register</div>
              <table className="mt-2 w-full border-collapse text-left text-meta">
                <thead><tr className="border-b border-[#111827] text-micro text-[#5A6679]"><th className="py-1.5 pr-2">Reference</th><th className="py-1.5 pr-2">Permit</th><th className="py-1.5 pr-2">Owner</th><th className="py-1.5 pr-2">Status</th><th className="py-1.5">Valid until</th></tr></thead>
                <tbody>{dataset.permits.map((permit) => <tr key={permit.id} className="border-b border-[#E5E9EF]"><td className="py-1.5 pr-2 font-mono text-micro font-bold">{permit.code}</td><td className="py-1.5 pr-2">{permit.name}</td><td className="py-1.5 pr-2">{permit.owner}</td><td className="py-1.5 pr-2">{permit.status}</td><td className="py-1.5 font-mono text-micro">{permit.date}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {(kind === 'safety' || kind === 'executive') && dataset.safety.length > 0 && (
            <div className="mt-6">
              <div className="text-meta font-semibold text-[#5A6679]">Open safety actions</div>
              <table className="mt-2 w-full border-collapse text-left text-meta">
                <thead><tr className="border-b border-[#111827] text-micro text-[#5A6679]"><th className="py-1.5 pr-2">Reference</th><th className="py-1.5 pr-2">Item</th><th className="py-1.5 pr-2">Owner</th><th className="py-1.5 pr-2">Status</th><th className="py-1.5">Due</th></tr></thead>
                <tbody>{dataset.safety.slice(0, 14).map((record) => <tr key={record.id} className="border-b border-[#E5E9EF]"><td className="py-1.5 pr-2 font-mono text-micro font-bold">{record.code}</td><td className="py-1.5 pr-2">{record.name}</td><td className="py-1.5 pr-2">{record.owner}</td><td className="py-1.5 pr-2">{record.status}</td><td className="py-1.5 font-mono text-micro">{record.date}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {(kind === 'workforce' || kind === 'executive') && dataset.workers.length > 0 && (
            <div className="mt-6">
              <div className="text-meta font-semibold text-[#5A6679]">Workforce register</div>
              <table className="mt-2 w-full border-collapse text-left text-meta">
                <thead><tr className="border-b border-[#111827] text-micro text-[#5A6679]"><th className="py-1.5 pr-2">ID</th><th className="py-1.5 pr-2">Worker</th><th className="py-1.5 pr-2">Trade</th><th className="py-1.5 pr-2">Contractor</th><th className="py-1.5">Status</th></tr></thead>
                <tbody>{dataset.workers.map((worker) => <tr key={worker.id} className="border-b border-[#E5E9EF]"><td className="py-1.5 pr-2 font-mono text-micro font-bold">{worker.code}</td><td className="py-1.5 pr-2">{worker.name}</td><td className="py-1.5 pr-2">{worker.trade || '—'}</td><td className="py-1.5 pr-2">{worker.owner}</td><td className="py-1.5">{worker.status}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <div className="mt-7 flex items-center justify-between border-t border-[#D8DEE6] pt-3 text-micro text-[#5A6679]">
            <span>SENTRAVA, {preparedLine}</span><span>Confidential, page 1</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
