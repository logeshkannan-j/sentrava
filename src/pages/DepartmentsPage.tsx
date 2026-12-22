import { useQuery } from '@tanstack/react-query'
import {
  Activity, AlertTriangle, ArrowRight, ArrowUpRight, Building2, CalendarClock, Clock3, FolderKanban, Layers, MessageCircle, RefreshCw, ShieldAlert,
} from 'lucide-react'
import { createElement, useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getDepartmentSummary, getWhatsAppHealth } from '../lib/api'
import { navByKey, navKeyForRegisterType } from '../lib/navigation'
import { registerCatalog } from '../lib/registers'
import type { AuditEvent, DepartmentRegisterSummary, DepartmentScopeSummary } from '../lib/types'
import { cn, formatRelative, humanizeAction, priorityTone, roleLabel, statusTone } from '../lib/utils'
import { KpiCard } from '../components/ui/kpi-card'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, KpiSkeleton, Skeleton } from '../components/ui/states'

/** Real documents keep their reference number in lists; other records lead with their name only. */
const isDocumentType = (type?: string) => /permit|ncr|incident|gate_pass|^access$|^visitor$/.test(type ?? '')
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Sign-ins, WhatsApp delivery and other system events belong in Audit Logs, not on a department dashboard. */
function isSiteActivity(event: AuditEvent) {
  if (event.source !== 'activity') return true
  if (!event.actorRole || event.actorRole === 'system' || /webhook|system/i.test(event.actorId)) return false
  if (/^(login|logout|sign_?in|sign_?out|session|password|token|whatsapp|email|user_|role_)/i.test(event.action)) return false
  return true
}

/** Past-tense wording for the common workflow steps; anything else falls back to the status change. */
const ACTION_SENTENCES: Record<string, string> = {
  submit_for_verification: 'sent {record} for verification', verify_worker: 'verified {record}', schedule_induction: 'scheduled the induction for {record}',
  complete_induction: 'completed the induction for {record}', suspend_worker: 'suspended {record}', reinstate_worker: 'reinstated {record}',
  submit_for_approval: 'sent {record} for approval', approve_permit: 'approved {record}', activate_permit: 'activated {record}', close_permit: 'closed {record}',
  assign_corrective_action: 'assigned a corrective action on {record}', verify_corrective_action: 'verified the corrective action on {record}',
  start_incident_review: 'started reviewing {record}', close_incident: 'closed {record}', complete_inspection: 'completed {record}',
  submit_record: 'submitted {record}', start_review: 'started reviewing {record}', approve_record: 'approved {record}', close_record: 'closed {record}', complete_record: 'completed {record}',
}

function activitySentence(event: AuditEvent, actor: string) {
  const record = event.recordName || 'a record'
  const template = ACTION_SENTENCES[event.action]
  if (template) return `${actor} ${template.replace('{record}', record)}.`
  if (event.source !== 'activity' && event.fromStatus && event.toStatus) return `${actor} moved ${record} from ${event.fromStatus} to ${event.toStatus}.`
  // Other activity: the server's own note, without file sizes or internal IDs.
  const note = (event.reason || event.recordName || humanizeAction(event.action)).replace(/\s*\(\d+ bytes\)/g, '').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '').trim()
  const attached = note.match(/^Copy .+ attached to (.+?)\.?$/i)
  if (attached) return `${actor} attached a copy to ${attached[1]}.`
  const stored = note.match(/^(.+) stored in the (.+?)\.?$/i)
  if (stored) return `${actor} stored ${stored[1]} in the ${stored[2]}.`
  const lead = /^[A-Z]{2}/.test(note) ? note : `${note.charAt(0).toLowerCase()}${note.slice(1)}`
  return `${actor}: ${lead}${/[.!?]$/.test(note) ? '' : '.'}`
}

/** "legal_document" → "Legal document"; module names that are already words pass through. */
const moduleLabel = (module: string) => (/_/.test(module) ? `${module.charAt(0).toUpperCase()}${module.slice(1).replace(/_/g, ' ')}` : module)

function ActivityList({ events, emptyLabel, currentActorId }: { events: AuditEvent[]; emptyLabel: string; currentActorId?: string }) {
  const shown = events.filter(isSiteActivity)
  if (!shown.length) {
    return <EmptyState icon={<Activity size={20} />} title="No activity yet" description={emptyLabel} className="py-8" />
  }
  return (
    <ul className="divide-y divide-line-soft">
      {shown.map((event) => {
        const you = Boolean(currentActorId) && event.actorId === currentActorId
        const actor = you ? 'You' : roleLabel(event.actorRole)
        return (
          <li key={event.id} className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
            <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border', event.source === 'activity' ? 'border-info/25 bg-info-soft text-info' : 'border-gold-bright/25 bg-gold-soft text-gold')}>
              {event.source === 'activity' ? <Activity size={13} /> : <ShieldAlert size={13} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[12px] leading-snug text-ink">{activitySentence(event, actor)}</p>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-ink-3">
                {isDocumentType(event.recordType) && event.recordCode && <><span className="font-mono font-semibold">{event.recordCode}</span><span aria-hidden="true">·</span></>}
                {event.module && <><span>{moduleLabel(event.module)}</span><span aria-hidden="true">·</span></>}
                <span>{formatRelative(event.createdAt)}</span>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** The register's own icon from the navigation, in place of its reference prefix. */
function RegisterIcon({ type, size = 16 }: { type: string; size?: number }) {
  const navKey = navKeyForRegisterType(type)
  return createElement((navKey && navByKey[navKey]?.icon) || Layers, { size })
}

function RegisterCard({ register, onOpenRegister, onOpenRecord }: {
  register: DepartmentRegisterSummary
  onOpenRegister: (key: string) => void
  onOpenRecord: (record: { id: string; type: string; module: string }) => void
}) {
  const navKey = navKeyForRegisterType(register.type)
  const definition = registerCatalog[register.type]
  return (
    <article className="surface flex flex-col overflow-hidden">
      <div className="flex items-start gap-3 border-b border-line-soft px-4 py-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-gold-bright/25 bg-gold-soft text-gold" aria-hidden="true"><RegisterIcon type={register.type} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[13.5px] font-semibold tracking-tight text-ink">{register.label}</h3>
          <div className="mt-0.5 truncate text-[10.5px] text-ink-3">{register.module}</div>
        </div>
        <Badge tone={register.overdue > 0 ? 'critical' : 'neutral'}>{plural(register.total, 'record')}</Badge>
      </div>

      <div className="grid grid-cols-4 gap-px border-b border-line-soft bg-line-soft">
        {[
          { label: 'Open', value: register.open, tone: register.open > 0 ? 'text-ink' : 'text-ink-3' },
          { label: 'Overdue', value: register.overdue, tone: register.overdue > 0 ? 'text-critical' : 'text-ink-3' },
          { label: 'Due ≤ 7d', value: register.dueSoon, tone: register.dueSoon > 0 ? 'text-warning' : 'text-ink-3' },
          { label: 'Total', value: register.total, tone: 'text-ink-2' },
        ].map((metric) => (
          <div key={metric.label} className="bg-surface px-2 py-2 text-center">
            <div className={cn('font-display text-[16px] font-semibold leading-none', metric.tone)}>{metric.value}</div>
            <div className="mt-1 text-[8.5px] font-extrabold uppercase tracking-[0.09em] text-ink-3">{metric.label}</div>
          </div>
        ))}
      </div>

      <div className="flex-1 space-y-2.5 px-4 py-3">
        {register.statuses.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {register.statuses.slice(0, 4).map((entry) => (
              <Badge key={entry.status} tone={statusTone(entry.status)} className="!px-1.5 !py-0 !text-[9.5px]">{entry.status} · {entry.count}</Badge>
            ))}
            {register.statuses.length > 4 && <span className="text-[9.5px] font-semibold text-ink-3">+{register.statuses.length - 4} more</span>}
          </div>
        )}
        {register.recent.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-ink-3">No records yet for this project. {navKey ? 'Open the register to add the first one.' : ''}</p>
        ) : (
          <ul className="space-y-1">
            {register.recent.slice(0, 3).map((record) => (
              <li key={record.id}>
                <button
                  type="button"
                  onClick={() => onOpenRecord({ id: record.id, type: register.type, module: register.module })}
                  className="group flex w-full items-center gap-2 rounded-lg border border-transparent px-1.5 py-1 text-left transition-colors hover:border-line hover:bg-surface-2"
                >
                  <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink-2 group-hover:text-ink">{record.name}</span>
                  {isDocumentType(register.type) && <span className="hidden shrink-0 font-mono text-[9.5px] font-bold text-ink-3 sm:inline">{record.code}</span>}
                  {record.priority && <Badge tone={priorityTone(record.priority)} className="!px-1.5 !py-0 !text-[9px]">{record.priority}</Badge>}
                  <Badge tone={statusTone(record.status)} className="!px-1.5 !py-0 !text-[9px]">{record.status}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line-soft bg-surface-2/40 px-4 py-2">
        <span className="truncate text-[10px] text-ink-3">{definition?.dateLabel ?? register.dateLabel}</span>
        {navKey ? (
          <Button size="xs" variant="secondary" icon={<ArrowUpRight size={12} />} onClick={() => onOpenRegister(navKey)}>Open register</Button>
        ) : (
          <span className="text-[10px] font-semibold text-ink-3">Module workspace</span>
        )}
      </div>
    </article>
  )
}

function DepartmentDetail({ scope, onOpenRegister, onOpenRecord, currentActorId }: {
  scope: DepartmentScopeSummary
  onOpenRegister: (key: string) => void
  onOpenRecord: (record: { id: string; type: string; module: string }) => void
  currentActorId?: string
}) {
  const activity = scope.activity.filter(isSiteActivity)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Registers" value={scope.totals.registers} icon={<Layers size={16} />} tone="gold" hint={`${scope.label} department`} />
        <KpiCard label="Total records" value={scope.totals.total} icon={<FolderKanban size={16} />} tone="info" hint="Across this department" />
        <KpiCard label="Open items" value={scope.totals.open} icon={<Clock3 size={16} />} tone="neutral" hint="Not yet closed or completed" />
        <KpiCard label="Overdue" value={scope.totals.overdue} icon={<AlertTriangle size={16} />} tone={scope.totals.overdue > 0 ? 'critical' : 'success'} hint={scope.totals.overdue > 0 ? 'Past their due date' : 'Nothing overdue'} />
        <KpiCard label="Due within 7 days" value={scope.totals.dueSoon} icon={<CalendarClock size={16} />} tone={scope.totals.dueSoon > 0 ? 'warning' : 'neutral'} hint="Upcoming due dates" />
        <KpiCard label="Pending action" value={scope.totals.pending} icon={<Activity size={16} />} tone={scope.totals.pending > 0 ? 'violet' : 'neutral'} hint="Drafts, submitted & pending" />
      </div>

      {scope.registers.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<Layers size={20} />} title="No registers in this department" description="Your role does not have access to any registers in this department, or none are configured." />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {scope.registers.map((register) => (
            <RegisterCard key={register.type} register={register} onOpenRegister={onOpenRegister} onOpenRecord={onOpenRecord} />
          ))}
        </div>
      )}

      <section className="surface overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg border border-info/25 bg-info-soft text-info"><Activity size={14} /></span>
            <div>
              <div className="eyebrow">{scope.label}</div>
              <h3 className="font-display text-[13.5px] font-semibold tracking-tight text-ink">Recent activity</h3>
            </div>
          </div>
          <Badge tone="neutral">{plural(activity.length, 'update')}</Badge>
        </div>
        <ActivityList events={activity} currentActorId={currentActorId} emptyLabel={`Submissions, approvals and closures in ${scope.label} will appear here.`} />
      </section>
    </div>
  )
}

export function DepartmentsPage() {
  const { context, projectId, projects, navigate, openRecord } = useApp()
  const [selected, setSelected] = useState('all')

  const summaryQuery = useQuery({
    queryKey: ['department-summary', projectId],
    queryFn: ({ signal }) => getDepartmentSummary(undefined, signal),
    staleTime: 15_000,
  })
  const summary = summaryQuery.data
  const scopes = useMemo(() => summary?.departments ?? [], [summary])
  const activeScope = selected !== 'all' ? scopes.find((scope) => scope.id === selected) : null
  const activeProject = projects.find((project) => project.id === projectId)
  const scopeLabel = projectId === 'all' ? 'All authorised projects' : activeProject?.name ?? projectId

  const attention = useMemo(() => {
    return scopes
      .flatMap((scope) => scope.registers.map((register) => ({ scope, register })))
      .filter(({ register }) => register.overdue > 0 || register.dueSoon > 0)
      .sort((a, b) => b.register.overdue - a.register.overdue || b.register.dueSoon - a.register.dueSoon)
      .slice(0, 9)
  }, [scopes])

  const combinedActivity = useMemo(() => {
    const seen = new Map<string, AuditEvent>()
    for (const scope of scopes) for (const event of scope.activity) if (!seen.has(event.id)) seen.set(event.id, event)
    return [...seen.values()].filter(isSiteActivity).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 12)
  }, [scopes])

  const whatsapp = summary?.whatsapp
  // "Connected" only when Meta has accepted the access token, not merely when settings are filled in.
  const whatsappHealthQuery = useQuery({
    queryKey: ['whatsapp-health'],
    queryFn: ({ signal }) => getWhatsAppHealth(signal),
    enabled: Boolean(whatsapp?.configured),
    staleTime: 60_000,
    retry: false,
  })
  const whatsappState: { label: string; tone: 'success' | 'warning' | 'muted' } = !whatsapp
    ? { label: 'Checking…', tone: 'muted' }
    : !whatsapp.configured
      ? { label: 'Not set up', tone: 'warning' }
      : whatsappHealthQuery.data?.meta.state === 'ok'
        ? { label: 'Connected', tone: 'success' }
        : whatsappHealthQuery.isLoading
          ? { label: 'Checking…', tone: 'muted' }
          : { label: 'Not connected', tone: 'warning' }
  const openRegister = (key: string) => navigate(key)
  const openDepartment = (id: string) => { setSelected(id); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Overview · Department dashboards"
        title="Department Dashboards"
        description="How each department you can see is doing: open, overdue and upcoming items in every register, and the latest activity."
        actions={
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={summaryQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void summaryQuery.refetch() }}>Refresh</Button>
        }
      />

      {/* Actor & scope strip */}
      <section className="relative overflow-hidden rounded-[1.35rem] border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-gold-bright/25 bg-gold-soft text-gold"><Building2 size={20} /></span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-bold text-ink">{summary?.actor.name ?? context?.name ?? context?.actorId}</div>
              <div className="truncate text-[11px] text-ink-2">
                {summary?.actor.roleLabel ?? context?.roleLabel ?? roleLabel(context?.role ?? '')} · {summary?.actor.departmentLabel ?? context?.departmentLabel ?? 'All departments'}
              </div>
            </div>
          </div>
          <div className="hidden h-9 w-px bg-line sm:block" />
          <div className="min-w-0">
            <div className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Project</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[12px] font-semibold text-ink"><FolderKanban size={13} className="text-gold" /><span className="truncate">{scopeLabel}</span></div>
          </div>
          <div className="hidden h-9 w-px bg-line sm:block" />
          <div className="min-w-0">
            <div className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Your departments</div>
            <div className="mt-0.5 text-[12px] font-semibold text-ink">{scopes.length || '—'}</div>
          </div>
          <button
            type="button"
            onClick={() => navigate('whatsapp')}
            className="ml-auto flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-left transition-colors hover:border-gold-bright/40"
          >
            <MessageCircle size={15} className={whatsappState.tone === 'success' ? 'text-success' : 'text-ink-3'} />
            <span className="min-w-0">
              <span className="block text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">WhatsApp</span>
              <span className={cn('block text-[11.5px] font-bold', whatsappState.tone === 'success' ? 'text-success' : whatsappState.tone === 'warning' ? 'text-warning' : 'text-ink-3')}>
                {whatsappState.label}
              </span>
            </span>
            <ArrowRight size={13} className="text-ink-3" />
          </button>
        </div>
      </section>

      {summaryQuery.isError && <ErrorState message={(summaryQuery.error as Error).message} onRetry={() => { void summaryQuery.refetch() }} />}

      {summaryQuery.isLoading && (
        <div className="space-y-4">
          <KpiSkeleton count={4} />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="surface space-y-3 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-2.5 w-1/3" /><div className="grid grid-cols-4 gap-2"><Skeleton className="h-9" /><Skeleton className="h-9" /><Skeleton className="h-9" /><Skeleton className="h-9" /></div><Skeleton className="h-2.5 w-full" /><Skeleton className="h-2.5 w-4/5" /></div>
            ))}
          </div>
        </div>
      )}

      {summary && scopes.length === 0 && (
        <div className="surface">
          <EmptyState
            icon={<Layers size={22} />}
            title="No department dashboards assigned"
            description="Your role does not have a department register scope. Ask an organization administrator to assign a department role or project access."
          />
        </div>
      )}

      {summary && scopes.length > 0 && (
        <>
          {/* Department tabs */}
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Department dashboards">
            {scopes.length > 1 && (
              <button
                type="button"
                role="tab"
                aria-selected={selected === 'all'}
                onClick={() => setSelected('all')}
                className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-bold transition-colors', selected === 'all' ? 'border-gold-bright/45 bg-gold-soft text-gold' : 'border-line bg-surface-2 text-ink-2 hover:border-ink-3/40 hover:text-ink')}
              >
                <Layers size={13} />All my departments <span className="font-mono text-[10px] opacity-75">{scopes.length}</span>
              </button>
            )}
            {scopes.map((scope) => (
              <button
                key={scope.id}
                type="button"
                role="tab"
                aria-selected={selected === scope.id}
                onClick={() => setSelected(scope.id)}
                className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-bold transition-colors', selected === scope.id ? 'border-gold-bright/45 bg-gold-soft text-gold' : 'border-line bg-surface-2 text-ink-2 hover:border-ink-3/40 hover:text-ink')}
              >
                {scope.label}
                {scope.totals.overdue > 0 && <span className="rounded-full bg-critical px-1.5 py-px font-mono text-[9px] font-extrabold text-white">{scope.totals.overdue}</span>}
              </button>
            ))}
          </div>

          {activeScope ? (
            <DepartmentDetail scope={activeScope} onOpenRegister={openRegister} onOpenRecord={openRecord} currentActorId={context?.actorId} />
          ) : (
            <div className="space-y-5">
              {/* Department summary cards */}
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {scopes.map((scope) => (
                  <button key={scope.id} type="button" onClick={() => openDepartment(scope.id)} className="surface group flex flex-col p-4 text-left transition-all hover:-translate-y-0.5 hover:border-gold-bright/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate font-display text-[15px] font-semibold tracking-tight text-ink">{scope.label}</h3>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-2">{scope.description}</p>
                      </div>
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2 transition-colors group-hover:border-gold-bright/40 group-hover:text-gold"><ArrowUpRight size={15} /></span>
                    </div>
                    <div className="mt-3 grid grid-cols-4 gap-1.5">
                      {[
                        { label: 'Registers', value: scope.totals.registers, tone: 'text-ink' },
                        { label: 'Open', value: scope.totals.open, tone: 'text-ink' },
                        { label: 'Overdue', value: scope.totals.overdue, tone: scope.totals.overdue > 0 ? 'text-critical' : 'text-ink-3' },
                        { label: 'Pending', value: scope.totals.pending, tone: 'text-ink-2' },
                      ].map((metric) => (
                        <div key={metric.label} className="rounded-lg border border-line-soft bg-surface-2/50 px-1.5 py-1.5 text-center">
                          <div className={cn('font-display text-[16px] font-semibold leading-none', metric.tone)}>{metric.value}</div>
                          <div className="mt-1 text-[8px] font-extrabold uppercase tracking-[0.08em] text-ink-3">{metric.label}</div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-line-soft pt-2.5 text-[10.5px] text-ink-3">
                      <span>{plural(scope.totals.total, 'record')} in total</span>
                      <span className="font-bold text-gold opacity-0 transition-opacity group-hover:opacity-100">Open dashboard →</span>
                    </div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
                {/* Registers needing attention */}
                <section className="surface overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
                    <div className="flex items-center gap-2">
                      <span className="grid size-8 place-items-center rounded-lg border border-warning/25 bg-warning-soft text-warning"><AlertTriangle size={14} /></span>
                      <div>
                        <div className="eyebrow">Needs attention</div>
                        <h3 className="font-display text-[13.5px] font-semibold tracking-tight text-ink">Overdue &amp; due within 7 days</h3>
                      </div>
                    </div>
                    <Badge tone={attention.length ? 'warning' : 'success'}>{attention.length ? `${attention.length} register${attention.length === 1 ? '' : 's'}` : 'All clear'}</Badge>
                  </div>
                  {attention.length === 0 ? (
                    <EmptyState icon={<CalendarClock size={20} />} title="Nothing overdue right now" description="No open records in your departments are past due or due within the next seven days." className="py-8" />
                  ) : (
                    <ul className="divide-y divide-line-soft">
                      {attention.map(({ scope, register }) => {
                        const navKey = navKeyForRegisterType(register.type)
                        return (
                          <li key={`${scope.id}:${register.type}`} className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:px-5">
                            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2" aria-hidden="true"><RegisterIcon type={register.type} size={14} /></span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12px] font-bold text-ink">{register.label}</div>
                              <div className="text-[10px] text-ink-3">{scope.label} · {plural(register.total, 'record')} · {register.open} open</div>
                            </div>
                            {register.overdue > 0 && <Badge tone="critical">{register.overdue} overdue</Badge>}
                            {register.dueSoon > 0 && <Badge tone="warning">{register.dueSoon} due soon</Badge>}
                            {navKey && <Button size="xs" variant="secondary" onClick={() => openRegister(navKey)}>Open</Button>}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>

                {/* Combined activity */}
                <section className="surface overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
                    <div className="flex items-center gap-2">
                      <span className="grid size-8 place-items-center rounded-lg border border-info/25 bg-info-soft text-info"><Activity size={14} /></span>
                      <div>
                        <div className="eyebrow">Across your departments</div>
                        <h3 className="font-display text-[13.5px] font-semibold tracking-tight text-ink">Recent activity</h3>
                      </div>
                    </div>
                    <Badge tone="neutral">Live</Badge>
                  </div>
                  <ActivityList events={combinedActivity} currentActorId={context?.actorId} emptyLabel="Submissions, approvals and closures in your departments will appear here." />
                </section>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
