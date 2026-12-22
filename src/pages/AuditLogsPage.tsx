import { useQuery } from '@tanstack/react-query'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { Activity, ArrowDownLeft, ArrowUpRight, History, RefreshCw, ScrollText, Users } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getAudit, getUsers } from '../lib/api'
import { registerDefinition } from '../lib/registers'
import type { AuditEvent, GateEvent } from '../lib/types'
import { cn, evidenceLabel, exportCsv, formatBytes, formatDate, formatDateTime, formatRelative, formatTime, humanizeAction, roleLabel, statusTone, titleCase, todayISO } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { DataTable } from '../components/ui/data-table'
import { KpiCard } from '../components/ui/kpi-card'
import { Tabs } from '../components/ui/tabs'
import { ErrorState, TableSkeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

type AuditTab = 'workflow' | 'gate'

/** Readable names for the areas that write to the audit log (activity rows carry a raw key such as legal_document). */
const MODULE_LABELS: Record<string, string> = {
  auth: 'Sign-in', user: 'User account', whatsapp: 'WhatsApp', legal_document: 'Legal document', induction_document: 'Induction document',
  staff: 'Staff directory', security_team: 'Security team', id_card: 'ID card', system: 'System', email: 'Email',
}

/** Where an activity row's subject lives in the app, for rows that are not a register record. */
const MODULE_PAGES: Record<string, string> = {
  auth: 'users', user: 'users', whatsapp: 'whatsapp', legal_document: 'legal-documents', induction_document: 'induction-documents',
  staff: 'staff-directory', security_team: 'security-team', id_card: 'id-card-control', system: 'system-health',
}

/** Plain wording for activity actions (record workflow actions use humanizeAction). */
const ACTION_LABELS: Record<string, string> = {
  login: 'Signed in', login_failed: 'Sign-in failed', logout: 'Signed out',
  user_created: 'User added', user_updated: 'User updated',
  whatsapp_sent: 'WhatsApp sent', whatsapp_send_failed: 'WhatsApp send failed', whatsapp_query: 'WhatsApp question',
  whatsapp_agent_reply: 'WhatsApp reply', whatsapp_inbound_failed: 'WhatsApp reply failed', whatsapp_webhook_rejected: 'WhatsApp message refused',
  whatsapp_denied: 'Unknown WhatsApp number refused', whatsapp_access_denied: 'WhatsApp request refused', whatsapp_create_denied: 'WhatsApp request refused',
  whatsapp_record_created: 'Record added on WhatsApp', whatsapp_record_transition: 'Status changed on WhatsApp',
  whatsapp_draft_cancelled: 'WhatsApp draft cancelled', whatsapp_project_switch: 'WhatsApp project changed',
  legal_document_stored: 'Legal document added', legal_document_updated: 'Legal document updated', legal_document_deleted: 'Legal document deleted',
  legal_copy_attached: 'Copy attached', legal_copy_removed: 'Copy removed',
  induction_document_uploaded: 'Induction document uploaded', induction_document_screened: 'Induction document checked', induction_document_deleted: 'Induction document removed',
  staff_created: 'Staff member added', staff_updated: 'Staff member updated', staff_deleted: 'Staff member removed',
  staff_checked_in: 'Staff checked in', staff_checked_out: 'Staff checked out',
  security_team_added: 'Security member added', security_team_updated: 'Security member updated', security_team_removed: 'Security member removed',
  id_card_approved: 'ID card approved', id_card_rejected: 'ID card rejected', id_card_reset: 'ID card reset',
  database_backup_created: 'Backup made', database_backup_uploaded: 'Backup saved to the cloud',
}

/** Short words that keep their capitals when an action key is turned into a sentence. */
const KEEP_CASE: Record<string, string> = { whatsapp: 'WhatsApp', id: 'ID', ppe: 'PPE', ncr: 'NCR', capa: 'CAPA', qr: 'QR', jsa: 'JSA', hira: 'HIRA', dpr: 'DPR', dlr: 'DLR', sms: 'SMS', hse: 'HSE', ptw: 'PTW', coshh: 'COSHH' }

function sentenceCase(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').trim().toLowerCase().split(/\s+/).map((word) => KEEP_CASE[word] ?? word)
  if (words.length && words[0] === words[0].toLowerCase()) words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1)
  return words.join(' ')
}

function actionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action]
  const known = humanizeAction(action)
  return known === titleCase(action) ? sentenceCase(action) : known
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A reference people can read: register codes stay, internal ids are hidden. */
function readableCode(code?: string): string {
  return code && !UUID.test(code.trim()) ? code : ''
}

function moduleLabel(event: AuditEvent): string {
  const key = event.module ?? event.recordType ?? ''
  if (!key) return 'Record'
  if (MODULE_LABELS[key]) return MODULE_LABELS[key]
  const register = registerDefinition(event.recordType ?? key) ?? registerDefinition(key)
  if (register) return register.label
  // Workflow rows already carry a readable module such as "Workforce".
  return /[A-Z]/.test(key) ? key : sentenceCase(key)
}

/** Turn server wording into site wording: byte counts become KB/MB and setup variable names become a plain sentence. */
function friendlyText(text: string): string {
  // A failed WhatsApp send is logged as "<masked number>: <Meta error>".
  const failedSend = /^(\d*•+\d*): (.+)$/.exec(text)
  if (failedSend) {
    const why = /authenticat|access token|oauth|session has expired/i.test(failedSend[2]) ? 'the WhatsApp access has expired' : failedSend[2]
    return `Not sent to ${failedSend[1]}: ${why}`
  }
  let value = text.replace(/\((\d+) bytes\)/g, (_, bytes: string) => `(${formatBytes(Number(bytes))})`)
  if (/\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/.test(value)) value = /WHATSAPP/.test(value) ? 'WhatsApp setup on the server is not finished.' : 'A server setting is missing.'
  return value
}

const SYSTEM_ACTORS: Record<string, string> = { 'local-developer': 'Local admin (not signed in)', 'whatsapp-webhook': 'WhatsApp (automatic)', 'local-actor': 'Local admin (not signed in)' }

function actorRoleLabel(role: string): string {
  return role === 'system' ? 'Automatic' : role === 'unauthenticated' ? 'Not signed in' : roleLabel(role)
}

/** The page an activity row belongs to when it has no register record to open. */
function eventPage(event: AuditEvent): string | null {
  return event.recordId ? null : MODULE_PAGES[event.module ?? ''] ?? null
}

/** "Draft → Pending" pills; nothing at all for activity rows, which have no status change. */
function TransitionPills({ from, to, className }: { from: string; to: string; className?: string }) {
  if (!from && !to) return null
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {from && <Badge tone={statusTone(from)}>{from}</Badge>}
      <span className="text-ink-3" aria-label="to">→</span>
      {to && <Badge tone={statusTone(to)}>{to}</Badge>}
    </div>
  )
}

export function AuditLogsPage() {
  const { projectId, projects, openRecord, navigate, context } = useApp()
  const toast = useToast()
  const canListUsers = Boolean(context?.canManageUsers)
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: ({ signal }) => getUsers(signal), enabled: canListUsers, staleTime: 60_000 })
  const me = context?.user ?? null
  const userList = usersQuery.data?.users
  const userNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const user of userList ?? []) {
      if (user.name) { names.set(user.username, user.name); names.set(user.id, user.name) }
    }
    if (me?.name) { names.set(me.username, me.name); names.set(me.id, me.name) }
    return names
  }, [userList, me])
  const actorName = useCallback((actorId: string) => {
    if (userNames.has(actorId)) return userNames.get(actorId) as string
    if (SYSTEM_ACTORS[actorId]) return SYSTEM_ACTORS[actorId]
    if (actorId.startsWith('whatsapp:')) return `WhatsApp ${actorId.slice('whatsapp:'.length)}`
    return actorId || 'Unknown'
  }, [userNames])
  const activeProject = projects.find((project) => project.id === projectId)
  const [tab, setTab] = useState<AuditTab>('workflow')
  const [actionFilter, setActionFilter] = useState('all')
  const [resultFilter, setResultFilter] = useState('all')

  const auditQuery = useQuery({ queryKey: ['audit', projectId], queryFn: ({ signal }) => getAudit(signal) })
  const events = useMemo(() => auditQuery.data?.events ?? [], [auditQuery.data])
  const gateEvents = useMemo(() => auditQuery.data?.gateEvents ?? [], [auditQuery.data])

  const actions = useMemo(() => Array.from(new Set(events.map((event) => event.action))).sort((a, b) => actionLabel(a).localeCompare(actionLabel(b))), [events])
  const filteredEvents = useMemo(() => events.filter((event) => actionFilter === 'all' || event.action === actionFilter), [events, actionFilter])
  const filteredGate = useMemo(() => gateEvents.filter((event) => resultFilter === 'all' || event.result === resultFilter), [gateEvents, resultFilter])

  const deniedCount = gateEvents.filter((event) => event.result === 'Denied').length
  const actorCount = new Set(events.map((event) => event.actorId)).size
  // Same split as System Health: record status changes are "workflow"; sign-ins, WhatsApp and documents are other activity.
  const recordChanges = events.filter((event) => event.source !== 'activity').length
  const otherActivity = events.length - recordChanges

  const openEventRecord = useCallback((event: AuditEvent) => {
    if (event.recordId) { openRecord({ id: event.recordId, module: event.module }); return }
    const page = eventPage(event)
    if (page) navigate(page)
  }, [openRecord, navigate])

  const workflowColumns = useMemo<LegacyColumnDef<AuditEvent, any>[]>(() => [
    {
      accessorKey: 'createdAt', header: 'When', size: 148,
      cell: ({ row }) => (
        <div>
          <div className="whitespace-nowrap tabular text-label font-semibold text-ink">{formatDateTime(row.original.createdAt)}</div>
          <div className="mt-0.5 text-meta text-ink-3">{formatRelative(row.original.createdAt)}</div>
        </div>
      ),
    },
    {
      id: 'record', header: 'Record', size: 260,
      accessorFn: (row) => `${readableCode(row.recordCode)} ${row.recordName ?? ''} ${moduleLabel(row)}`,
      cell: ({ row }) => {
        const code = readableCode(row.original.recordCode)
        const area = moduleLabel(row.original)
        const linked = Boolean(row.original.recordId || eventPage(row.original))
        return (
          <div className="min-w-0 max-w-[300px]">
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); openEventRecord(row.original) }}
              disabled={!linked}
              className={'text-ui font-semibold text-action hover:underline disabled:text-ink disabled:no-underline'}
              title={linked ? 'Open' : undefined}
            >
              {code || area}
            </button>
            <div className="mt-0.5 line-clamp-2 text-ui font-semibold leading-snug text-ink" title={row.original.recordName}>{row.original.recordName ? friendlyText(row.original.recordName) : '—'}</div>
            {code && <div className="truncate text-meta text-ink-2">{area}</div>}
          </div>
        )
      },
    },
    {
      accessorKey: 'action', header: 'Action', size: 160,
      accessorFn: (row) => actionLabel(row.action),
      cell: ({ row }) => (
        <div>
          <span className="text-ui font-semibold text-ink">{actionLabel(row.original.action)}</span>
          {/* Phones show the status change here; the Transition column is hidden there so activity rows have no empty label. */}
          <TransitionPills from={row.original.fromStatus} to={row.original.toStatus} className="mt-1 md:hidden" />
        </div>
      ),
    },
    {
      id: 'transition', header: 'Status change', size: 200, meta: { mobileHidden: true },
      accessorFn: (row) => `${row.fromStatus} ${row.toStatus}`,
      cell: ({ row }) => <TransitionPills from={row.original.fromStatus} to={row.original.toStatus} />,
    },
    {
      id: 'actor', header: 'Done by', size: 170,
      accessorFn: (row) => `${actorName(row.actorId)} ${row.actorId}`,
      cell: ({ row }) => (
        <div className="min-w-0 max-w-[180px]">
          <div className="truncate text-ui font-semibold text-ink" title={row.original.actorId}>{actorName(row.original.actorId)}</div>
          <div className="truncate text-meta text-ink-3">{actorRoleLabel(row.original.actorRole)}</div>
        </div>
      ),
    },
    {
      id: 'reason', header: 'Reason and evidence', size: 240,
      accessorFn: (row) => `${row.reason} ${Object.keys(row.evidence ?? {}).join(' ')}`,
      cell: ({ row }) => {
        const evidenceKeys = Object.keys(row.original.evidence ?? {})
        // Activity rows repeat their description as the reason; show it once, in the Record column.
        const reason = row.original.reason && row.original.reason !== row.original.recordName ? friendlyText(row.original.reason) : ''
        return (
          <div className="min-w-0 max-w-[280px]">
            {reason && <div className="line-clamp-2 text-label leading-snug text-ink-2">{reason}</div>}
            {evidenceKeys.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {evidenceKeys.slice(0, 3).map((key) => <span key={key} className="rounded-sm bg-surface-3 px-1.5 py-0.5 text-meta font-semibold text-ink-2" title={evidenceLabel(key)}>{evidenceLabel(key)}</span>)}
                {evidenceKeys.length > 3 && <span className="text-meta font-semibold text-ink-2">+{evidenceKeys.length - 3} more</span>}
              </div>
            )}
            {!reason && evidenceKeys.length === 0 && <span className="text-label text-ink-3">—</span>}
          </div>
        )
      },
    },
  ], [actorName, openEventRecord])

  const gateColumns = useMemo<LegacyColumnDef<GateEvent, any>[]>(() => [
    {
      accessorKey: 'createdAt', header: 'When', size: 140,
      cell: ({ row }) => (
        <div>
          <div className="whitespace-nowrap tabular text-label font-semibold text-ink">{formatTime(row.original.createdAt)}</div>
          <div className="mt-0.5 text-meta text-ink-3">{formatDate(row.original.createdAt)}</div>
        </div>
      ),
    },
    {
      accessorKey: 'code', header: 'Credential', size: 130,
      cell: ({ row }) => (
        <div>
          <div className="tabular text-ui font-semibold text-ink">{row.original.code}</div>
          <div className="text-meta text-ink-2">{titleCase(row.original.kind)}</div>
        </div>
      ),
    },
    {
      accessorKey: 'name', header: 'Holder', size: 170,
      cell: ({ row }) => <span className="block max-w-[180px] truncate text-ui font-semibold text-ink">{row.original.name || '—'}</span>,
    },
    {
      accessorKey: 'direction', header: 'Movement', size: 100,
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1 text-ui font-semibold text-ink">
          {row.original.direction === 'IN' ? <ArrowDownLeft size={15} className="text-ink-3" /> : <ArrowUpRight size={15} className="text-ink-3" />}{row.original.direction === 'IN' ? 'In' : 'Out'}
        </span>
      ),
    },
    {
      accessorKey: 'gate', header: 'Gate and method', size: 150,
      accessorFn: (row) => `${row.gate} ${row.method}`,
      cell: ({ row }) => <div><div className="text-ui text-ink">{row.original.gate}</div><div className="text-meta text-ink-2">{row.original.method}</div></div>,
    },
    {
      accessorKey: 'result', header: 'Result', size: 108,
      cell: ({ row }) => <Badge tone={row.original.result === 'Denied' ? 'critical' : 'success'}>{row.original.result}</Badge>,
    },
    {
      accessorKey: 'detail', header: 'Detail', size: 260,
      cell: ({ row }) => <span className="block max-w-[320px] text-label leading-snug text-ink-2">{row.original.detail || '—'}</span>,
    },
  ], [])

  const exportWorkflow = (rows: AuditEvent[]) => {
    exportCsv(`sentrava-audit-workflow-${todayISO()}.csv`, rows.map((event) => ({
      Timestamp: event.createdAt, Record: readableCode(event.recordCode), Description: event.recordName ? friendlyText(event.recordName) : '', Area: moduleLabel(event),
      Action: actionLabel(event.action), From: event.fromStatus, To: event.toStatus, DoneBy: actorName(event.actorId), Username: event.actorId, Role: actorRoleLabel(event.actorRole),
      Reason: event.reason && event.reason !== event.recordName ? friendlyText(event.reason) : '',
      Evidence: Object.keys(event.evidence ?? {}).join('; '),
    })))
    toast.success(`Exported ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`, 'The CSV file is in your downloads.')
  }

  const exportGate = (rows: GateEvent[]) => {
    exportCsv(`sentrava-audit-gate-${todayISO()}.csv`, rows.map((event) => ({
      Timestamp: event.createdAt, Code: event.code, Kind: event.kind, Holder: event.name, Direction: event.direction, Gate: event.gate,
      Method: event.method, Result: event.result, Detail: event.detail, Project: event.projectId ?? '',
    })))
    toast.success(`Exported ${rows.length} gate entr${rows.length === 1 ? 'y' : 'ies'}`, 'The CSV file is in your downloads.')
  }

  const refresh = () => { void auditQuery.refetch() }
  const scopeName = projectId === 'all' ? 'all your projects' : activeProject?.name ?? 'Active project'

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit logs"
        description={`Every record change, sign-in, WhatsApp message, document and gate movement for ${scopeName}, with who did it and when. Entries can't be edited or deleted.`}
        actions={<Button variant="secondary" icon={<RefreshCw size={15} className={auditQuery.isFetching ? 'animate-spin' : undefined} />} onClick={refresh} disabled={auditQuery.isFetching}>Refresh</Button>}
      />

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard label="Record changes" value={recordChanges} icon={<Activity size={16} />} hint="Status changes on records" loading={auditQuery.isLoading && !auditQuery.data} />
        <KpiCard label="Other activity" value={otherActivity} icon={<History size={16} />} hint="Sign-ins, WhatsApp, documents" loading={auditQuery.isLoading && !auditQuery.data} />
        <KpiCard label="Gate movements" value={gateEvents.length} icon={<ScrollText size={16} />} tone={deniedCount > 0 ? 'critical' : 'success'} hint={deniedCount > 0 ? `${deniedCount} refused at the gate` : 'None refused'} loading={auditQuery.isLoading && !auditQuery.data} />
        <KpiCard label="People involved" value={actorCount} icon={<Users size={16} />} hint="Who made these changes" loading={auditQuery.isLoading && !auditQuery.data} />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          value={tab}
          onValueChange={(id) => setTab(id as AuditTab)}
          tabs={[
            { id: 'workflow', label: 'Records and activity', count: events.length, icon: <Activity size={15} /> },
            { id: 'gate', label: 'Gate register', count: gateEvents.length, icon: <ScrollText size={15} /> },
          ]}
        />
      </div>

      {auditQuery.isLoading && !auditQuery.data ? (
        <TableSkeleton rows={8} />
      ) : auditQuery.isError && !auditQuery.data ? (
        <ErrorState message={(auditQuery.error as Error).message} onRetry={refresh} />
      ) : tab === 'workflow' ? (
        <DataTable<AuditEvent>
          key="workflow"
          tableId="audit-workflow"
          data={filteredEvents}
          columns={workflowColumns}
          getRowId={(row) => row.id}
          enableSelection={false}
          searchPlaceholder="Search by record, action, person or reason"
          onExport={exportWorkflow}
          exportLabel="Export CSV"
          onRowClick={openEventRecord}
          emptyTitle="Nothing recorded yet"
          emptyDescription="Submitting, approving or closing records, signing in and sending WhatsApp messages all show up here."
          filters={
            <select value={actionFilter} onChange={(event) => setActionFilter(event.target.value)} className="field w-auto min-w-[160px]" aria-label="Filter by action">
              <option value="all">All actions</option>
              {actions.map((action) => <option key={action} value={action}>{actionLabel(action)}</option>)}
            </select>
          }
        />
      ) : (
        <DataTable<GateEvent>
          key="gate"
          tableId="audit-gate"
          data={filteredGate}
          columns={gateColumns}
          getRowId={(row) => row.id}
          enableSelection={false}
          searchPlaceholder="Search by pass, name, gate or detail"
          onExport={exportGate}
          exportLabel="Export CSV"
          emptyTitle="No gate movements yet"
          emptyDescription="Scan a worker's ID card or pass at the gate terminal to record the first entry."
          filters={
            <select value={resultFilter} onChange={(event) => setResultFilter(event.target.value)} className="field w-auto min-w-[140px]" aria-label="Filter by result">
              <option value="all">All results</option>
              <option value="Granted">Granted</option>
              <option value="Denied">Denied</option>
            </select>
          }
        />
      )}

      <p className="max-w-[70ch] px-1 text-label leading-relaxed text-ink-2">
        Entries can't be changed or deleted. Record changes show who made them, their role, the reason and the evidence given. Gate movements show every entry, exit and refusal for the selected project, most recent first.
      </p>
    </div>
  )
}
