import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, ImagePlus, Printer, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard, getGate, getRecords } from '../lib/api'
import type { ApiContext, RecordRow } from '../lib/types'
import { cn, exportCsv, exportExcel as writeExcel, formatDate, formatDateTime, statusTone, todayISO } from '../lib/utils'
import { useToast } from '../components/ui/toast'
import { Badge, Button, PageHeader, RefreshButton, SignMark } from '../components/ui/primitives'
import { ErrorState, Skeleton } from '../components/ui/states'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { RiskDistributionChart, SafetyTrendChart } from '../components/analytics/Charts'
import { ExportMenu, type ExportKind } from '../components/analytics/ExportMenu'
import { ScoreTrendChart } from '../components/analytics/ReportCharts'
import { recordsHas } from '../components/analytics/chart-data'
import { reportKpiItems } from '../components/analytics/kpi-items'
import { formatCount, formatDecimal, longMonth, monthRange, plural } from '../components/analytics/report-format'

/*
 * Reports: the list of ready-made reports on the left, and on the right the chosen report as a document. The
 * document on screen is the document that prints: "Print" prints the page as itself, without the list, the page
 * title or the document's own buttons. Each report shows the figures that belong to it, and a section with
 * nothing in it is left out.
 */

export type ReportKind = 'executive' | 'safety' | 'workforce' | 'gate' | 'permit'

const reports: Array<{ id: ReportKind; title: string; scope: string }> = [
  { id: 'executive', title: 'Executive safety and operations brief', scope: 'Leadership, monthly' },
  { id: 'safety', title: 'Safety performance report', scope: 'Safety team, weekly' },
  { id: 'workforce', title: 'Workforce and induction report', scope: 'Workforce, weekly' },
  { id: 'gate', title: 'Gate and access report', scope: 'Security, daily' },
  { id: 'permit', title: 'Permit to work register', scope: 'Operations, daily' },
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

/** Short facts joined into one hint; nothing when there are none. */
const facts = (parts: Array<string | false | null | undefined>) => (parts.filter(Boolean) as string[]).join(', ') || undefined

/** Statuses that mean a safety item needs nobody any more. */
const SETTLED = /closed|completed|resolved|cancelled|rejected|verified|approved/i

/** The rows of the report list: a quiet line between rows, and the one being viewed marked with a blue edge. */
const listItem = 'flex min-h-14 w-full items-center gap-3 bg-surface px-4 py-2.5 text-left transition-colors hover:bg-surface-2'

/** The side padding of the document, shared by every section. */
const pad = 'px-4 sm:px-6'

export function ReportsPage() {
  const [active, setActive] = useState<ReportKind>('executive')
  const { navigate, projectId } = useApp()
  // Shared with the dashboard and the preview below: tells whether a monthly safety report exists.
  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const monthly = dashboardQuery.data?.monthlyReport ?? null

  return (
    <div className="space-y-6">
      <div className="print:hidden"><PageHeader title="Reports" /></div>
      <div className="grid items-start gap-5 print:block lg:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label="Reports" className="surface overflow-hidden print:hidden lg:sticky lg:top-4">
          <ul className="grid gap-px bg-line-soft md:grid-cols-2 lg:grid-cols-1 md:[&>li:last-child:nth-child(odd)]:col-span-2 lg:[&>li:last-child:nth-child(odd)]:col-span-1">
            {reports.map((report) => {
              const selected = active === report.id
              return (
                <li key={report.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setActive(report.id)}
                    aria-current={selected ? 'true' : undefined}
                    className={cn(listItem, selected && 'bg-surface-2 shadow-[inset_3px_0_0_var(--action)]')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-ui font-semibold leading-snug text-ink">{report.title}</span>
                      <span className="mt-0.5 block text-meta text-ink-3">{report.scope}</span>
                    </span>
                  </button>
                </li>
              )
            })}
            {monthly && (
              <li className="min-w-0">
                <button type="button" onClick={() => navigate('monthly-report')} className={listItem}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-ui font-semibold leading-snug text-ink">Monthly safety report</span>
                    <span className="mt-0.5 block text-meta text-ink-3">{monthly.month ? longMonth(monthly.month) : 'The latest month'}</span>
                  </span>
                  <ArrowUpRight size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
                </button>
              </li>
            )}
          </ul>
        </nav>
        <ReportPreview key={active} kind={active} />
      </div>
    </div>
  )
}

/** The frame of the document: a panel on screen, plain paper in print (and free to run over several pages). */
const sheet = 'min-w-0 overflow-hidden rounded-2xl border border-line bg-surface [print-color-adjust:exact] print:overflow-visible print:rounded-none print:border-0'

function ReportPreview({ kind }: { kind: ReportKind }) {
  const toast = useToast()
  const [photo, setPhoto] = useState<{ name: string; dataUrl: string } | null>(null)
  const report = reports.find((item) => item.id === kind)!
  const { context, projectId, projects } = useApp()
  // Reports must never request record types the signed-in role cannot view (the API would reject them).
  const allowed = context?.allowedTypes ?? '*'
  const canViewType = (type: string) => allowed === '*' || allowed.includes(type)
  const canViewPermits = canViewType('permit')
  const canViewWorkers = canViewType('worker')
  const canViewGateData = canViewWorkers || Boolean(context?.canUseGate)
  const safetyTypes = ['observation', 'ncr', 'incident'].filter(canViewType)
  const wantPermits = (kind === 'permit' || kind === 'executive') && canViewPermits
  const wantGateData = (kind === 'gate' || kind === 'workforce') && canViewGateData
  const wantSafety = (kind === 'safety' || kind === 'executive') && safetyTypes.length > 0

  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal), enabled: wantGateData })
  const permitsQuery = useQuery({ queryKey: ['records', 'permit', 'report', projectId], queryFn: ({ signal }) => getRecords({ types: ['permit'], limit: 100 }, signal), enabled: wantPermits })
  const safetyQuery = useQuery({ queryKey: ['records', 'safety', 'report', projectId, safetyTypes.join()], queryFn: ({ signal }) => getRecords({ types: safetyTypes, limit: 100 }, signal), enabled: wantSafety })
  const d = dashboardQuery.data

  const onPhoto = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 3 * 1024 * 1024) { toast.toast({ title: 'Image too large', description: 'Choose an image under 3 MB.', variant: 'warning' }); return }
    const dataUrl = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(file) })
    setPhoto({ name: file.name, dataUrl })
  }

  if (dashboardQuery.isLoading) {
    return (
      <div className={cn(sheet, 'p-5 sm:p-6')} aria-busy="true">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="mt-3 h-8 w-80 max-w-full" />
        <div className="mt-6"><KpiStrip items={[]} loading columns={4} /></div>
        <Skeleton className="mt-5 h-56 rounded-xl" />
      </div>
    )
  }
  if (dashboardQuery.error || !d) {
    return <div className="surface p-6"><ErrorState message={(dashboardQuery.error as Error)?.message ?? 'Report data could not be loaded.'} onRetry={() => { void dashboardQuery.refetch() }} /></div>
  }

  const s = d.stats
  const projectName = projects.find((project) => project.id === projectId)?.name ?? (d.projects.length === 1 ? d.projects[0].name : 'All projects')
  const permits = permitsQuery.data?.records ?? []
  const openSafety = (safetyQuery.data?.records ?? []).filter((record) => !SETTLED.test(record.status))
  const gate = wantGateData ? gateQuery.data : undefined
  const monthly = d.monthlyReport ?? null
  const scored = (monthly?.data.scoreTrend ?? []).filter((point) => typeof point.score === 'number')

  // The figures from the live registers. A hint is written only when it carries a count that is not zero.
  const live = {
    compliance: { id: 'compliance', label: 'Safety compliance', value: formatDecimal(s.compliance), unit: '%', hint: `Target ${s.complianceTarget}%` },
    workforce: { id: 'workforce', label: 'Workers on site', value: s.workforceInside, unit: `/ ${formatCount(s.totalWorkforce)}` },
    permits: { id: 'permits', label: 'Active permits', value: s.activePermits, hint: facts([s.pendingPermitApprovals > 0 && `${formatCount(s.pendingPermitApprovals)} waiting for approval`, s.expiringPermits > 0 && `${formatCount(s.expiringPermits)} expiring`]) },
    observations: { id: 'observations', label: 'Open observations', value: s.openObservations, hint: s.openObservationsOverdue > 0 ? `${formatCount(s.openObservationsOverdue)} overdue` : undefined },
    ncr: { id: 'ncr', label: 'Open NCRs', value: s.openNcr, hint: facts([s.pendingNcr > 0 && `${formatCount(s.pendingNcr)} in progress`, s.closedNcr > 0 && `${formatCount(s.closedNcr)} closed`]) },
    incidents: { id: 'incidents', label: 'Incidents recorded', value: s.incidents, hint: facts([s.nearMiss > 0 && plural(s.nearMiss, 'near miss', 'near misses'), s.lostTime > 0 && `${formatCount(s.lostTime)} lost time`]) },
    inspections: { id: 'inspections', label: 'Inspection completion', value: percentOf(s.inspectionRate, s.inspectionsTotal), hint: s.inspectionsTotal > 0 ? `${formatCount(s.inspectionsCompleted)} of ${formatCount(s.inspectionsTotal)} completed` : undefined },
    approvals: { id: 'approvals', label: 'Awaiting approval', value: s.pendingApprovals, hint: s.pendingVisitors > 0 ? plural(s.pendingVisitors, 'visitor pass', 'visitor passes') : undefined },
  } satisfies Record<string, KpiItem>

  // With a monthly safety report, the safety reports lead with its figures; the registers add what it does not cover.
  const fromMonthly = monthly && (kind === 'executive' || kind === 'safety') ? reportKpiItems(monthly, ['safeManHours', 'observations', 'firstAid', 'nearHits'], { icons: false }) : []
  const workerCount = (status: RegExp) => (gate?.workers ?? []).filter((worker) => status.test(worker.status)).length
  const fromRegisters: KpiItem[] = kind === 'executive'
    ? (fromMonthly.length ? [live.workforce, live.permits, live.ncr, live.approvals] : [live.compliance, live.workforce, live.permits, live.observations, live.ncr, live.incidents, live.inspections, live.approvals])
    : kind === 'safety'
      ? (fromMonthly.length ? [live.compliance, live.ncr, live.inspections] : [live.observations, live.ncr, live.incidents, live.inspections])
      : kind === 'workforce'
        ? [
          { id: 'registered', label: 'Registered workers', value: s.totalWorkforce },
          { id: 'inside', label: 'Inside the site', value: s.workforceInside },
          ...(gate && canViewWorkers ? [
            { id: 'verification', label: 'Not yet verified', value: workerCount(/verification/i) },
            { id: 'induction', label: 'Not yet inducted', value: workerCount(/induction/i) },
          ] : []),
        ]
        : kind === 'gate'
          ? (gate ? [
            { label: 'Entries today', value: gate.stats.entriesToday }, { label: 'Exits today', value: gate.stats.exitsToday }, { label: 'Denied attempts', value: gate.stats.deniedToday },
            { label: 'Visitors inside', value: gate.stats.insideVisitors }, { label: 'Vehicles inside', value: gate.stats.vehiclesInside }, { label: 'Material passes pending', value: gate.stats.materialPending },
          ] : [])
          : [
            { id: 'active', label: 'Active permits', value: s.activePermits },
            { id: 'waiting', label: 'Awaiting approval', value: s.pendingPermitApprovals },
            { id: 'expiring', label: 'Expiring soon', value: s.expiringPermits },
          ]
  // On paper every figure is drawn on the same quiet tile: the document is read, not scanned for colour.
  const quiet = (items: KpiItem[]): KpiItem[] => items.map((item) => ({ ...item, tone: 'neutral', keepTone: false }))
  const columnsFor = (count: number) => (kind === 'gate' ? 3 : (Math.max(2, Math.min(4, count)) as 2 | 3 | 4))

  // The same rows as before for the files: every register figure, then the two series behind the charts.
  const reportRows = (): Array<Record<string, string | number>> => {
    if (kind === 'permit') return permits.map((record) => ({ Reference: record.code, Permit: record.name, Status: record.status, Risk: String(record.meta?.risk ?? record.priority ?? '—'), Owner: record.owner, Location: record.location ?? '', 'Valid until': record.date }))
    return [
      { Metric: 'Generated at', Value: formatDateTime(d.generatedAt) },
      ...Object.values(live).map((item: KpiItem) => ({ Metric: item.label, Value: `${item.value}${item.unit ? ` ${item.unit}` : ''}`, Detail: typeof item.hint === 'string' ? item.hint : '' })),
      { Metric: 'Safety trend (recent)', Value: d.safetyTrend.map((item) => `${item.name}: ${item.score}%`).join(' | ') },
      { Metric: 'Risk distribution', Value: d.riskDistribution.map((item) => `${item.name}: ${item.value}`).join(' | ') },
    ]
  }
  const doExport = (format: ExportKind) => {
    const stamp = todayISO()
    if (format === 'csv') exportCsv(`santra-${kind}-report-${stamp}.csv`, reportRows())
    else writeExcel(`santra-${kind}-report-${stamp}.xls`, `SANTRA, ${report.title}, ${projectName}`, reportRows())
    toast.success(`${format === 'csv' ? 'CSV' : 'Excel'} file downloaded`)
  }
  const refresh = () => {
    void dashboardQuery.refetch()
    if (wantPermits) void permitsQuery.refetch()
    if (wantGateData) void gateQuery.refetch()
    if (wantSafety) void safetyQuery.refetch()
  }

  const showTrend = (kind === 'executive' || kind === 'safety') && (monthly && scored.length ? true : recordsHas.compliance(d))
  const showRisk = (kind === 'executive' || kind === 'safety') && recordsHas.risk(d)
  const block = cn('border-t border-line-soft py-5', pad)

  return (
    <article aria-label={report.title} className={sheet}>
      <header className={cn('flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pb-5 pt-4 sm:pt-5', pad)}>
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-label font-semibold text-ink-2">SANTRA, confidential</p>
          <h2 className="mt-1 font-display text-h3 font-bold leading-tight text-ink sm:text-h2">{report.title}</h2>
          <p className="mt-1.5 text-label leading-snug text-ink-2">{projectName}. {report.scope}. Figures as of <span className="tabular">{formatDateTime(d.generatedAt)}</span>.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <RefreshButton onClick={refresh} busy={dashboardQuery.isFetching} label="Refresh the figures" />
          <ExportMenu onExport={doExport} />
          <Button variant="primary" icon={<Printer size={16} />} onClick={() => window.print()}>Print</Button>
        </div>
      </header>

      {(fromMonthly.length > 0 || fromRegisters.length > 0) && (
        // On paper the tiles are drawn a little smaller, so four fit across the page as they do on screen.
        <div className={cn(block, 'space-y-5 print:[zoom:0.8]')}>
          {fromMonthly.length > 0 && monthly && (
            <section aria-label={`Figures from the ${longMonth(monthly.month)} monthly report`}>
              <h3 className="mb-2.5 text-label font-semibold text-ink-2">{longMonth(monthly.month)}, from the monthly safety report</h3>
              <KpiStrip items={quiet(fromMonthly)} columns={columnsFor(fromMonthly.length)} />
            </section>
          )}
          {fromRegisters.length > 0 && (
            <section aria-label="Figures from the live registers">
              {fromMonthly.length > 0 && <h3 className="mb-2.5 text-label font-semibold text-ink-2">Today, from the live registers</h3>}
              <KpiStrip items={quiet(fromRegisters)} columns={columnsFor(fromRegisters.length)} />
            </section>
          )}
        </div>
      )}

      {(showTrend || showRisk) && (
        <div className={cn(block, 'grid gap-x-8 gap-y-6', showTrend && showRisk && 'xl:grid-cols-2 print:grid-cols-2')}>
          {showTrend && (
            <section aria-label={monthly && scored.length ? 'Site safety score by month' : 'Safety compliance by month'} className="min-w-0">
              {monthly && scored.length ? (
                <>
                  <h3 className="text-lead font-semibold text-ink">Site safety score by month</h3>
                  <p className="mt-0.5 text-label text-ink-3">Out of 100, {monthRange(scored.map((point) => point.month))}</p>
                  <div className="-mx-2 mt-3"><ScoreTrendChart data={monthly.data.scoreTrend ?? []} bands={monthly.data.scoreBands} height={220} /></div>
                </>
              ) : (
                <>
                  <h3 className="text-lead font-semibold text-ink">Safety compliance by month</h3>
                  <div className="-mx-2 mt-3"><SafetyTrendChart data={d.safetyTrend.slice(-6)} target={s.complianceTarget} height={220} /></div>
                </>
              )}
            </section>
          )}
          {showRisk && (
            <section aria-label="Records by risk level" className={cn('min-w-0', showTrend && 'border-t border-line-soft pt-5 xl:border-l xl:border-t-0 xl:pl-8 xl:pt-0 print:border-l print:border-t-0 print:pl-8 print:pt-0')}>
              <h3 className="text-lead font-semibold text-ink">Records by risk level</h3>
              <div className="-mx-2 mt-4"><RiskDistributionChart data={d.riskDistribution} /></div>
            </section>
          )}
        </div>
      )}

      {(kind === 'safety' || kind === 'executive') && openSafety.length > 0 && (
        <RecordsTable
          title="Open observations, NCRs and incidents"
          records={openSafety}
          limit={kind === 'executive' ? 8 : 14}
          columns={[
            { head: 'Reference', cell: (record) => <span className="tabular whitespace-nowrap text-meta font-semibold text-ink">{record.code}</span> },
            { head: 'Item', cell: (record) => <span className="font-semibold text-ink">{record.name}</span> },
            { head: 'Owner', cell: (record) => record.owner },
            { head: 'Status', cell: (record) => <Badge tone={statusTone(record.status)}>{record.status}</Badge> },
            { head: 'Due', cell: (record) => <span className="tabular whitespace-nowrap text-meta">{formatDate(record.date)}</span> },
          ]}
        />
      )}

      {kind === 'permit' && !canViewPermits && <p className={cn(block, 'text-ui text-ink-2')}>Your role cannot see work permits, so they are left out of this report.</p>}
      {((kind === 'permit' && canViewPermits) || (kind === 'executive' && permits.length > 0)) && (
        <RecordsTable
          title="Permit register"
          records={permits}
          limit={kind === 'executive' ? 8 : undefined}
          empty="No permits in this project yet."
          columns={[
            { head: 'Reference', cell: (record) => <span className="tabular whitespace-nowrap text-meta font-semibold text-ink">{record.code}</span> },
            { head: 'Permit', cell: (record) => <span className="font-semibold text-ink">{record.name}</span> },
            { head: 'Risk', cell: (record) => String(record.meta?.risk ?? record.priority ?? '—') },
            { head: 'Owner', cell: (record) => <span className="whitespace-nowrap">{record.owner}</span> },
            { head: 'Status', cell: (record) => <Badge tone={statusTone(record.status)}>{record.status}</Badge> },
            { head: 'Valid until', cell: (record) => <span className="tabular whitespace-nowrap text-meta">{formatDate(record.date)}</span> },
          ]}
        />
      )}

      {kind === 'workforce' && !canViewWorkers && <p className={cn(block, 'text-ui text-ink-2')}>Your role cannot see worker details, so they are left out of this report.</p>}
      {kind === 'workforce' && canViewWorkers && gate && (
        <RecordsTable
          title="Workforce register"
          records={gate.workers}
          empty="No workers registered in this project yet."
          columns={[
            { head: 'ID', cell: (record) => <span className="tabular whitespace-nowrap text-meta font-semibold text-ink">{record.code}</span> },
            { head: 'Worker', cell: (record) => <span className="font-semibold text-ink">{record.name}</span> },
            { head: 'Trade', cell: (record) => record.trade || '—' },
            { head: 'Contractor', cell: (record) => record.owner },
            { head: 'Status', cell: (record) => <Badge tone={statusTone(record.status)}>{record.status}</Badge> },
            // Where the status is the gate status itself ("Inside", "Outside"), a second column would only repeat it.
            ...(gate.workers.some((worker) => !/^(inside|outside)$/i.test(worker.status)) ? [{ head: 'On site', cell: (record: RecordRow) => ((record as RecordRow & { inside?: boolean }).inside ? <span className="inline-flex items-center gap-1.5 text-ink"><SignMark tone="success" size={10} />Inside</span> : '—') }] : []),
          ]}
        />
      )}

      {kind === 'gate' && !canViewGateData && <p className={cn(block, 'text-ui text-ink-2')}>Your role cannot see gate movements, so they are left out of this report.</p>}

      {photo && (
        <section aria-label="Photo" className={block}>
          <h3 className="text-lead font-semibold text-ink">Photo</h3>
          <img src={photo.dataUrl} alt={photo.name} className="mt-3 max-h-[360px] rounded-lg border border-line object-contain" />
        </section>
      )}

      <footer className={cn('border-t border-line-soft py-3 text-meta text-ink-3', pad)}>
        SANTRA. Prepared by {preparedByName(context)}, {formatDate(d.generatedAt)}, {projectName}
      </footer>

      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-soft bg-surface-2 py-1.5 print:hidden', pad)}>
        <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-label font-semibold text-action hover:underline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
          <ImagePlus size={16} aria-hidden="true" />
          <span>{photo ? 'Change the photo' : 'Add a photo to this report'}</span>
          <input type="file" accept="image/*" className="sr-only" onChange={(event) => { void onPhoto(event.target.files?.[0]); event.target.value = '' }} />
        </label>
        {photo && (
          <span className="inline-flex min-w-0 items-center gap-1 text-meta text-ink-2">
            <span className="truncate">{photo.name}</span>
            <button type="button" onClick={() => setPhoto(null)} className="grid size-10 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Remove the photo"><X size={16} /></button>
          </span>
        )}
        <span className="ml-auto text-meta text-ink-3">The photo is not saved</span>
      </div>
    </article>
  )
}

interface Column { head: string; cell: (record: RecordRow) => ReactNode }

/** One list of records in the document: a heading with the count, then a table. `limit` cuts a long list short and says how many more there are. */
function RecordsTable({ title, records, columns, limit, empty }: { title: string; records: RecordRow[]; columns: Column[]; limit?: number; empty?: string }) {
  const shown = limit ? records.slice(0, limit) : records
  const edge = (index: number) => cn(index === 0 && 'pl-4 sm:pl-6', index === columns.length - 1 && 'pr-4 sm:pr-6')
  return (
    <section aria-label={title} className="border-t border-line-soft py-5">
      <h3 className={cn('text-lead font-semibold text-ink', pad)}>{title}<span className="tabular ml-2 font-medium text-ink-3">{formatCount(records.length)}</span></h3>
      {records.length === 0 ? <p className={cn('pt-2 text-ui text-ink-2', pad)}>{empty}</p> : (
        <div className="muted-scroll mt-3 overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[600px] border-collapse text-left text-label print:min-w-0">
            <thead>
              <tr className="border-y border-line bg-surface-2 text-meta text-ink-2">
                {columns.map((column, index) => <th key={column.head} scope="col" className={cn('px-3 py-2 font-semibold', edge(index))}>{column.head}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {shown.map((record) => (
                <tr key={record.id} className="break-inside-avoid">
                  {columns.map((column, index) => <td key={column.head} className={cn('px-3 py-2 text-ink-2', edge(index))}>{column.cell(record)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {records.length > shown.length && <p className={cn('pt-2.5 text-label text-ink-3', pad)}>and {formatCount(records.length - shown.length)} more</p>}
    </section>
  )
}
