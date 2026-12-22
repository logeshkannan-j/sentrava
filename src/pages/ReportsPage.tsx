import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CalendarCheck, Check, CheckCircle2, FilePlus2, FileText, RefreshCw, ShieldCheck, Users, XCircle } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../lib/app-context'
import type { ApiContext, DashboardData } from '../lib/types'
import { cn, exportCsv, exportExcel as writeExcel, formatDate, formatDateTime } from '../lib/utils'
import { useToast } from '../components/ui/toast'
import { Button } from '../components/ui/primitives'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { ErrorState, Skeleton } from '../components/ui/states'

export type ReportKind = 'executive' | 'safety' | 'workforce' | 'gate' | 'permit'

const reports: Array<{ id: ReportKind; title: string; description: string; icon: typeof FileText; accent: string; scope: string }> = [
  { id: 'executive', title: 'Executive Safety & Operations Brief', description: 'Board-ready snapshot of compliance score, workforce, permits, observations, NCRs, incidents and approvals.', icon: ShieldCheck, accent: 'gold', scope: 'Leadership · Monthly' },
  { id: 'safety', title: 'Safety Performance Report', description: 'Observation, NCR, incident and inspection performance with ageing corrective actions.', icon: FileText, accent: 'info', scope: 'HSE · Weekly' },
  { id: 'workforce', title: 'Workforce & Induction Report', description: 'Registered workforce, site presence, identity verification pipeline and induction status.', icon: Users, accent: 'violet', scope: 'Workforce · Weekly' },
  { id: 'gate', title: 'Gate & Access Control Report', description: 'Entries, exits, denied attempts, visitors, vehicles and material gate pass activity.', icon: ArrowUpRight, accent: 'success', scope: 'Security · Daily' },
  { id: 'permit', title: 'Permit to Work Register', description: 'Permit status, risk levels, validity windows and pending approvals for the selected project.', icon: CheckCircle2, accent: 'warning', scope: 'Operations · Daily' },
]

/** The signed-in person's name for "Prepared by"; account ids (e.g. local-developer) give way to the role. */
function preparedByName(context: ApiContext | null | undefined): string {
  const name = (context?.user?.name || context?.name || '').trim()
  const accountId = !name || name === context?.actorId || /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(name)
  if (!accountId) return name
  return context?.user?.roleLabel || context?.roleLabel || 'Site team'
}

/** A percentage, or "—" when there is nothing to measure it against (e.g. 0 of 0 inspections). */
function percentOf(value: number, total: number): string {
  return total > 0 ? `${value}%` : '—'
}

function toneText(accent: string) {
  return { gold: 'bg-gold-soft text-gold border-gold-bright/25', info: 'bg-info-soft text-info border-info/25', violet: 'bg-violet-soft text-violet border-violet/25', success: 'bg-success-soft text-success border-success/25', warning: 'bg-warning-soft text-warning border-warning/25' }[accent] ?? 'bg-surface-2 text-ink-2 border-line'
}

export function ReportsPage() {
  const [active, setActive] = useState<ReportKind>('executive')
  const { navigate, projectId } = useApp()
  // Shared with the dashboard and the preview below: tells whether a monthly safety report exists.
  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => import('../lib/api').then((api) => api.getDashboard(signal)) })
  const monthly = dashboardQuery.data?.monthlyReport ?? null

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-1">
        <div className="eyebrow text-gold">Intelligence · Reports</div>
        <h1 className="font-display text-[26px] font-semibold tracking-[-0.03em] text-ink sm:text-[30px]">Reports &amp; Exports</h1>
        <p className="max-w-2xl text-[12.5px] leading-relaxed text-ink-2">Ready-to-print reports made from your live site records. Pick a report, check the preview, then print it, save it as PDF or download it for Excel.</p>
      </div>
      <div className={cn('grid gap-3 sm:grid-cols-2', monthly ? 'lg:grid-cols-3' : 'xl:grid-cols-5')}>
        {monthly && (
          <button type="button" onClick={() => navigate('monthly-report')} className="surface-flat group flex flex-col p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-gold-bright/40">
            <span className={cn('grid size-9 place-items-center rounded-xl border', toneText('gold'))}><CalendarCheck size={17} /></span>
            <span className="mt-3 text-[12.5px] font-bold leading-snug text-ink">Monthly Safety Report</span>
            <span className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Safety · Monthly</span>
            <span className="mt-2 text-[11px] leading-relaxed text-ink-2">{monthly.title || 'The monthly safety report'}: manpower, safe man-hours, training, observations, injuries and the site score.</span>
            <span className="mt-auto inline-flex items-center gap-1 pt-3 text-[10.5px] font-bold text-ink-3 group-hover:text-gold">Open monthly report <ArrowUpRight size={11} /></span>
          </button>
        )}
        {reports.map((report) => {
          const Icon = report.icon
          const selected = active === report.id
          return (
            <button key={report.id} type="button" onClick={() => setActive(report.id)} className={cn('surface-flat group flex flex-col p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-gold-bright/40', selected && 'border-gold-bright/50 bg-gold-soft/40 shadow-[0_0_0_1px_var(--gold-ring)]')}>
              <span className={cn('grid size-9 place-items-center rounded-xl border', toneText(report.accent))}><Icon size={17} /></span>
              <span className="mt-3 text-[12.5px] font-bold leading-snug text-ink">{report.title}</span>
              <span className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{report.scope}</span>
              <span className="mt-2 text-[11px] leading-relaxed text-ink-2">{report.description}</span>
              <span className={cn('mt-auto inline-flex items-center gap-1 pt-3 text-[10.5px] font-bold', selected ? 'text-gold' : 'text-ink-3')}>{selected ? <><Check size={11} />Viewing report</> : <>Open report <ArrowUpRight size={11} /></>}</span>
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
  const preparedLine = `Prepared by ${preparedByName(context)} · ${formatDate(d.generatedAt)} · ${projectName}`
  const permits = permitsQuery.data?.records ?? []

  const sections: Array<{ label: string; value: string; hint?: string }> = [
    { label: 'Safety compliance score', value: `${s.compliance}%`, hint: `${s.complianceDelta >= 0 ? '+' : ''}${s.complianceDelta} pts vs previous period · target ${s.complianceTarget}%` },
    { label: 'Workforce inside site', value: `${s.workforceInside} / ${s.totalWorkforce}`, hint: `${s.activeProjects} active project${s.activeProjects === 1 ? '' : 's'} in scope` },
    { label: 'Active permits', value: String(s.activePermits), hint: `${s.pendingPermitApprovals} awaiting approval · ${s.expiringPermits} expiring` },
    { label: 'Open observations', value: String(s.openObservations), hint: `${s.openObservationsOverdue} overdue for closure` },
    { label: 'Open NCRs', value: String(s.openNcr), hint: `${s.pendingNcr} pending · ${s.closedNcr} closed` },
    { label: 'Incidents recorded', value: String(s.incidents), hint: `${s.nearMiss} near miss · ${s.lostTime} lost time · ${s.daysSinceLti == null ? 'LTI streak not recorded' : `${s.daysSinceLti} days since LTI`}` },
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
    writeExcel(`sentrava-${kind}-report-${new Date().toISOString().slice(0, 10)}.xls`, `SENTRAVA · ${report.title} · ${projectName}`, reportRows())
    toast.success('Excel report downloaded', 'Open the .xls file in Excel, LibreOffice or Google Sheets.')
  }
  const exportCsvFile = () => {
    exportCsv(`sentrava-${kind}-report-${new Date().toISOString().slice(0, 10)}.csv`, reportRows())
    toast.success('CSV report downloaded')
  }

  const printReport = () => setPreviewOpen(true)

  return (
    <div className="surface overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-line-soft bg-surface-2/40 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-gold">Live preview · {projectName}</div>
          <h2 className="mt-1 font-display text-[18px] font-semibold tracking-tight text-ink">{report.title}</h2>
          <p className="mt-1 text-[11.5px] text-ink-2">Figures as of {formatDateTime(d.generatedAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} onClick={() => { void dashboardQuery.refetch(); if (wantPermits) void permitsQuery.refetch(); if (wantGateData) void gateQuery.refetch() }}>Refresh</Button>
          <Button variant="secondary" size="sm" onClick={() => void exportCsvFile()}>CSV</Button>
          <Button variant="secondary" size="sm" onClick={() => void exportExcel()}>Excel</Button>
          <Button variant="primary" size="sm" icon={<FileText size={13} />} onClick={printReport}>Print / Save PDF</Button>
        </div>
      </div>

      <div className="dot-grid p-3 sm:p-5">
        <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <ReportCover kind={kind} data={d} projectName={projectName} />
          <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
            {sections.map((section) => (
              <div key={section.label} className="rounded-xl border border-line-soft bg-surface-2/50 p-3.5">
                <div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">{section.label}</div>
                <div className="mt-1.5 font-display text-[22px] font-semibold leading-none tracking-tight text-ink">{section.value}</div>
                <div className="mt-1.5 text-[10.5px] leading-snug text-ink-2">{section.hint}</div>
              </div>
            ))}
          </div>

          {(kind === 'executive' || kind === 'safety') && (
            <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:px-6 sm:pb-6">
              <div className="rounded-xl border border-line-soft p-4">
                <div className="eyebrow mb-2.5">Safety score trend</div>
                <div className="space-y-2">
                  {d.safetyTrend.slice(-6).map((point) => (
                    <div key={point.name} className="flex items-center gap-3">
                      <span className="w-14 shrink-0 text-[11px] font-semibold text-ink-2">{point.name}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-gradient-to-r from-[#6EA3E6] to-[#F5B69E]" style={{ width: `${point.score}%` }} /></div>
                      <span className="w-10 text-right font-mono text-[11px] font-bold text-ink">{point.score}%</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-line-soft p-4">
                <div className="eyebrow mb-2.5">Risk distribution</div>
                <div className="space-y-2">
                  {d.riskDistribution.map((item, index) => {
                    const colors = ['var(--chart-green)', 'var(--chart-gold)', 'var(--chart-orange)', 'var(--chart-red)']
                    const total = d.riskDistribution.reduce((sum, entry) => sum + entry.value, 0) || 1
                    return (
                      <div key={item.name} className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-[11px] font-semibold text-ink-2">{item.name}</span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full" style={{ width: `${Math.round((item.value / total) * 100)}%`, background: colors[index % colors.length] }} /></div>
                        <span className="w-10 text-right font-mono text-[11px] font-bold text-ink">{item.value}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {kind === 'permit' && !canViewPermits && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="rounded-xl border border-dashed border-line p-4 text-[12px] text-ink-2">Your role cannot see work permits, so the permit list is left out of this report.</div>
            </div>
          )}

          {(kind === 'permit' || kind === 'executive') && canViewPermits && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="eyebrow mb-2.5">Permit register ({permits.length})</div>
              {permits.length === 0 ? <div className="rounded-xl border border-dashed border-line p-4 text-[12px] text-ink-2">No permits in this project yet.</div> : (
                <div className="overflow-x-auto rounded-xl border border-line-soft">
                  <table className="w-full min-w-[560px] border-collapse text-left text-[11.5px]">
                    <thead><tr className="border-b border-line-soft bg-surface-2/60 text-[9.5px] uppercase tracking-[0.12em] text-ink-3"><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Permit</th><th className="px-3 py-2">Risk</th><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Valid until</th></tr></thead>
                    <tbody>{permits.map((permit) => <tr key={permit.id} className="border-b border-line-soft last:border-0"><td className="px-3 py-2 font-mono text-[10.5px] font-bold text-gold">{permit.code}</td><td className="px-3 py-2 font-semibold text-ink">{permit.name}</td><td className="px-3 py-2 text-ink-2">{String(permit.meta?.risk ?? permit.priority ?? '—')}</td><td className="px-3 py-2 text-ink-2">{permit.owner}</td><td className="px-3 py-2 text-ink-2">{permit.status}</td><td className="px-3 py-2 font-mono text-[10.5px] text-ink-2">{permit.date}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {kind === 'workforce' && !canViewWorkers && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="rounded-xl border border-dashed border-line p-4 text-[12px] text-ink-2">Your role cannot see worker and gate details, so they are left out of this report.</div>
            </div>
          )}

          {kind === 'workforce' && canViewWorkers && gateQuery.data && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="eyebrow mb-2.5">Workforce on site ({gateQuery.data.insideWorkerList.length} inside · {gateQuery.data.workers.length} registered)</div>
              {gateQuery.data.workers.length === 0 ? <div className="rounded-xl border border-dashed border-line p-4 text-[12px] text-ink-2">No workers registered in this project yet.</div> : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {gateQuery.data.workers.slice(0, 12).map((worker) => (
                    <div key={worker.id} className="flex items-center gap-2.5 rounded-xl border border-line-soft px-3 py-2">
                      <span className={cn('size-2 shrink-0 rounded-full', worker.inside ? 'bg-success' : 'bg-ink-3/50')} />
                      <div className="min-w-0 flex-1"><div className="truncate text-[12px] font-bold text-ink">{worker.name}</div><div className="truncate font-mono text-[10px] text-ink-3">{worker.code} · {worker.trade || 'General'}</div></div>
                      <span className="text-[10px] font-bold text-ink-2">{worker.inside ? 'Inside' : worker.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {kind === 'gate' && !canViewGateData && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="rounded-xl border border-dashed border-line p-4 text-[12px] text-ink-2">Your role cannot see gate movements, so they are left out of this report.</div>
            </div>
          )}

          {kind === 'gate' && canViewGateData && gateQuery.data && (
            <div className="grid gap-3 px-4 pb-4 sm:grid-cols-3 sm:px-6 sm:pb-6">
              {[['Entries today', gateQuery.data.stats.entriesToday], ['Exits today', gateQuery.data.stats.exitsToday], ['Denied attempts', gateQuery.data.stats.deniedToday], ['Visitors inside', gateQuery.data.stats.insideVisitors], ['Vehicles inside', gateQuery.data.stats.vehiclesInside], ['Material passes pending', gateQuery.data.stats.materialPending]].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-line-soft bg-surface-2/50 p-3.5"><div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">{label}</div><div className="mt-1 font-display text-[22px] font-semibold text-ink">{value}</div></div>
              ))}
            </div>
          )}

          {evidence && (
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
              <div className="eyebrow mb-2">Evidence appendix · {evidence.name}</div>
              <img src={evidence.dataUrl} alt={`Evidence: ${evidence.name}`} className="max-h-[360px] rounded-xl border border-line object-contain" />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft bg-surface-2/50 px-4 py-3 text-[10px] text-ink-3 sm:px-6">
            <span className="font-bold uppercase tracking-[0.16em] text-ink-2">SENTRAVA · Your Site. Your Team. Your Intelligence.</span>
            <span>{preparedLine}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3.5 sm:px-5">
        <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] font-semibold text-ink-2">
          <FilePlus2 size={14} className="text-gold" />
          <span>Add a photo to this report (optional)</span>
          <input type="file" accept="image/*" className="sr-only" onChange={(event) => void onEvidence(event.target.files?.[0])} />
        </label>
        {evidence && <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1 text-[10.5px] text-ink-2">{evidence.name}<button type="button" onClick={() => setEvidence(null)} className="text-ink-3 hover:text-critical" aria-label="Remove evidence image"><XCircle size={12} /></button></span>}
        <span className="ml-auto text-[10.5px] text-ink-3">The photo is only used for this report and is not saved.</span>
      </div>

      <ReportPrintDialog open={previewOpen} onClose={() => setPreviewOpen(false)} kind={kind} preparedLine={preparedLine} />
    </div>
  )
}

function ReportCover({ kind, data, projectName }: { kind: ReportKind; data: DashboardData; projectName: string }) {
  const report = reports.find((item) => item.id === kind)!
  const Icon = report.icon
  return (
    <div className="hero-band relative overflow-hidden border-b border-line p-5 text-ink sm:p-7">
      <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-50" />
      <div className="pointer-events-none absolute -right-24 -top-28 size-72 rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.45), transparent 64%)' }} />
      <div className="relative flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.22em] text-gold"><span className="h-px w-6 bg-gold-bright/70" />SENTRAVA · Confidential</div>
          <h2 className="mt-3 max-w-xl font-display text-[24px] font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-[30px]">{report.title}</h2>
          <p className="mt-1.5 text-[12px] text-ink-2">{projectName} · Reporting scope: {report.scope}</p>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface/70 px-3.5 py-2.5 backdrop-blur">
          <span className="grid size-9 place-items-center rounded-xl bg-gold-bright text-[#13213A]"><Icon size={17} /></span>
          <div className="leading-tight"><div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-ink-3">Prepared for</div><div className="text-[12px] font-bold text-ink">Executive leadership</div></div>
        </div>
      </div>
      <div className="relative mt-5 flex flex-wrap gap-x-6 gap-y-1.5 border-t border-line pt-3 text-[10.5px] text-ink-2">
        <span>Generated <span className="font-mono text-ink">{formatDateTime(data.generatedAt)}</span></span>
        <span className="ml-auto hidden text-gold sm:inline">ONE PLATFORM. EVERY RISK. ZERO COMPROMISE.</span>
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
            <DialogTitle>Print preview · {report.title}</DialogTitle>
            <DialogDescription id="report-print-desc">A print-optimised page opens in your browser dialog. Choose “Save as PDF” to keep a copy, or pick a printer.</DialogDescription>
          </DialogHeader>
          <DialogBody className="bg-canvas-2">
            {query.isLoading && <div className="space-y-3 rounded-xl bg-white p-6">{[...Array(8)].map((_, index) => <Skeleton key={index} className="h-4 w-full" />)}</div>}
            {query.isError && <div className="rounded-xl border border-critical/25 bg-critical-soft p-4 text-[12px] text-critical">Could not prepare the print view: {(query.error as Error).message}</div>}
            {dataset && (
              <div className="mx-auto max-w-[820px] rounded-lg bg-white p-6 text-[#111827] shadow-sm sm:p-8" style={{ fontFamily: '"Manrope Variable", sans-serif' }}>
                <div className="flex items-start justify-between border-b-2 border-[#111827] pb-4">
                  <div>
                    <div className="font-display text-[22px] font-bold tracking-[0.18em] text-[#0B111C]">SENTRA<span className="text-[#2F659D]">VA</span></div>
                    <div className="mt-1 text-[9px] font-bold uppercase tracking-[0.2em] text-[#5A6679]">Your Site. Your Team. Your Intelligence.</div>
                  </div>
                  <div className="text-right text-[10px] text-[#4B5565]"><div className="font-bold text-[#111827]">{report.title}</div><div>{dataset.dashboard.projects.map((project) => project.name).join(' · ') || 'All projects'}</div><div>Generated {formatDateTime(dataset.dashboard.generatedAt)}</div></div>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-[#4B5565]">This preview mirrors the printed A4 report. Use your browser’s print dialog to output a PDF or send it to a printer.</p>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <span className="mr-auto hidden text-[10.5px] text-ink-3 sm:inline">Opens your browser’s print window. Nothing is sent anywhere.</span>
            <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
            <Button variant="primary" size="sm" disabled={!dataset} icon={<FileText size={13} />} onClick={() => { try { print() } catch { toast.error('Print dialog unavailable', 'Use Ctrl+P in your browser.') } }}>Print / Save PDF</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dataset && createPortal(
        <div id="print-root" className="mx-auto max-w-[820px] bg-white p-6 text-[#111827] sm:p-8" style={{ fontFamily: '"Manrope Variable", sans-serif' }}>
          <div className="flex items-start justify-between border-b-2 border-[#111827] pb-4">
            <div>
              <div className="font-display text-[22px] font-bold tracking-[0.18em] text-[#0B111C]">SENTRA<span className="text-[#2F659D]">VA</span></div>
              <div className="mt-1 text-[9px] font-bold uppercase tracking-[0.2em] text-[#5A6679]">Your Site. Your Team. Your Intelligence.</div>
            </div>
            <div className="text-right text-[10px] text-[#4B5565]"><div className="font-bold text-[#111827]">{report.title}</div><div>{dataset.dashboard.projects.map((project) => project.name).join(' · ') || 'All projects'}</div><div>Generated {formatDateTime(dataset.dashboard.generatedAt)}</div></div>
          </div>
          <div className="mt-5 grid grid-cols-4 gap-3">
            {[
              ['Compliance', `${dataset.dashboard.stats.compliance}%`], ['Workforce inside', `${dataset.dashboard.stats.workforceInside}/${dataset.dashboard.stats.totalWorkforce}`],
              ['Active permits', String(dataset.dashboard.stats.activePermits)], ['Open observations', String(dataset.dashboard.stats.openObservations)],
              ['Open NCR', String(dataset.dashboard.stats.openNcr)], ['Incidents', String(dataset.dashboard.stats.incidents)], ['Inspection rate', percentOf(dataset.dashboard.stats.inspectionRate, dataset.dashboard.stats.inspectionsTotal)], ['Pending approvals', String(dataset.dashboard.stats.pendingApprovals)],
            ].map(([label, value]) => <div key={label} className="rounded-lg border border-[#D8DEE6] p-2.5"><div className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-[#5A6679]">{label}</div><div className="mt-1 font-display text-[18px] font-bold text-[#111827]">{value}</div></div>)}
          </div>
          <div className="mt-6">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#5A6679]">Key operational findings</div>
            <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[#1F2937]">
              <li>• Safety compliance is {dataset.dashboard.stats.compliance}% against a target of {dataset.dashboard.stats.complianceTarget}% ({dataset.dashboard.stats.complianceDelta >= 0 ? '+' : ''}{dataset.dashboard.stats.complianceDelta} points vs previous period).</li>
              {dataset.gate && <li>• {dataset.dashboard.stats.workforceInside} of {dataset.dashboard.stats.totalWorkforce} registered workers are currently inside site; {dataset.gate.stats.entriesToday} entries and {dataset.gate.stats.exitsToday} exits were recorded today.</li>}
              <li>• {dataset.dashboard.stats.activePermits} permits are active; {dataset.dashboard.stats.pendingPermitApprovals} are awaiting approval and {dataset.dashboard.stats.expiringPermits} are expiring soon.</li>
              <li>• {dataset.dashboard.stats.openObservations} observations remain open ({dataset.dashboard.stats.openObservationsOverdue} overdue); {dataset.dashboard.stats.openNcr} NCRs are open.</li>
              <li>• {dataset.dashboard.stats.incidents} incidents recorded ({dataset.dashboard.stats.nearMiss} near miss, {dataset.dashboard.stats.lostTime} lost time){dataset.dashboard.stats.daysSinceLti == null ? '.' : `; ${dataset.dashboard.stats.daysSinceLti} days since last lost-time injury.`}</li>
            </ul>
          </div>
          {(kind === 'permit' || kind === 'executive') && dataset.canPermits && (
            <div className="mt-6">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#5A6679]">Permit to Work register</div>
              <table className="mt-2 w-full border-collapse text-left text-[10.5px]">
                <thead><tr className="border-b border-[#111827] text-[8.5px] uppercase tracking-[0.1em] text-[#5A6679]"><th className="py-1.5 pr-2">Reference</th><th className="py-1.5 pr-2">Permit</th><th className="py-1.5 pr-2">Owner</th><th className="py-1.5 pr-2">Status</th><th className="py-1.5">Valid until</th></tr></thead>
                <tbody>{dataset.permits.map((permit) => <tr key={permit.id} className="border-b border-[#E5E9EF]"><td className="py-1.5 pr-2 font-mono text-[9.5px] font-bold">{permit.code}</td><td className="py-1.5 pr-2">{permit.name}</td><td className="py-1.5 pr-2">{permit.owner}</td><td className="py-1.5 pr-2">{permit.status}</td><td className="py-1.5 font-mono text-[9.5px]">{permit.date}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {(kind === 'safety' || kind === 'executive') && dataset.safety.length > 0 && (
            <div className="mt-6">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#5A6679]">Open safety actions</div>
              <table className="mt-2 w-full border-collapse text-left text-[10.5px]">
                <thead><tr className="border-b border-[#111827] text-[8.5px] uppercase tracking-[0.1em] text-[#5A6679]"><th className="py-1.5 pr-2">Reference</th><th className="py-1.5 pr-2">Item</th><th className="py-1.5 pr-2">Owner</th><th className="py-1.5 pr-2">Status</th><th className="py-1.5">Due</th></tr></thead>
                <tbody>{dataset.safety.slice(0, 14).map((record) => <tr key={record.id} className="border-b border-[#E5E9EF]"><td className="py-1.5 pr-2 font-mono text-[9.5px] font-bold">{record.code}</td><td className="py-1.5 pr-2">{record.name}</td><td className="py-1.5 pr-2">{record.owner}</td><td className="py-1.5 pr-2">{record.status}</td><td className="py-1.5 font-mono text-[9.5px]">{record.date}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {(kind === 'workforce' || kind === 'executive') && dataset.workers.length > 0 && (
            <div className="mt-6">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#5A6679]">Workforce register</div>
              <table className="mt-2 w-full border-collapse text-left text-[10.5px]">
                <thead><tr className="border-b border-[#111827] text-[8.5px] uppercase tracking-[0.1em] text-[#5A6679]"><th className="py-1.5 pr-2">ID</th><th className="py-1.5 pr-2">Worker</th><th className="py-1.5 pr-2">Trade</th><th className="py-1.5 pr-2">Contractor</th><th className="py-1.5">Status</th></tr></thead>
                <tbody>{dataset.workers.map((worker) => <tr key={worker.id} className="border-b border-[#E5E9EF]"><td className="py-1.5 pr-2 font-mono text-[9.5px] font-bold">{worker.code}</td><td className="py-1.5 pr-2">{worker.name}</td><td className="py-1.5 pr-2">{worker.trade || '—'}</td><td className="py-1.5 pr-2">{worker.owner}</td><td className="py-1.5">{worker.status}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <div className="mt-7 flex items-center justify-between border-t border-[#D8DEE6] pt-3 text-[8.5px] uppercase tracking-[0.14em] text-[#5A6679]">
            <span>SENTRAVA · {preparedLine}</span><span>Confidential · Page 1</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
