import { useQuery } from '@tanstack/react-query'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { ArrowRight, Download, Search } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getAudit, getUsers } from '../lib/api'
import { registerDefinition } from '../lib/registers'
import type { AuditEvent, GateEvent } from '../lib/types'
import { cn, evidenceLabel, exportCsv, formatBytes, formatDate, formatRelative, formatTime, humanizeAction, roleLabel, statusTone, titleCase, todayISO, type Tone } from '../lib/utils'
import { Badge, Button, IconButton, PageHeader, RefreshButton, SignMark } from '../components/ui/primitives'
import { DataTable } from '../components/ui/data-table'
import { Tabs } from '../components/ui/tabs'
import { EmptyState, ErrorState, TableSkeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

type AuditTab = 'workflow' | 'gate'

/** Readable names for the areas that write to the audit log (activity rows carry a raw key such as legal_document). */
const MODULE_LABELS: Record<string, string> = {
  auth: 'Sign-in', user: 'User account', whatsapp: 'WhatsApp', legal_document: 'Legal document', induction_document: 'Induction document', download_document: 'Downloads library',
  staff: 'Staff directory', security_team: 'Security team', id_card: 'ID card', system: 'System', email: 'Email',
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
  download_document_uploaded: 'Downloads document uploaded', download_document_deleted: 'Downloads document deleted',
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
  let value = text.replace(/\((\d+) bytes\)/g, (_, bytes: string) => `(${formatBytes(Number(bytes))})`).replace(/ · /g, ', ').replace(/ — /g, ': ')
  if (/\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/.test(value)) value = /WHATSAPP/.test(value) ? 'WhatsApp setup on the server is not finished.' : 'A server setting is missing.'
  return value
}

const SYSTEM_ACTORS: Record<string, string> = { 'local-developer': 'Local admin (not signed in)', 'whatsapp-webhook': 'WhatsApp (automatic)', 'local-actor': 'Local admin (not signed in)' }

function actorRoleLabel(role: string): string {
  return role === 'system' ? 'Automatic' : role === 'unauthenticated' ? 'Not signed in' : roleLabel(role)
}

/** "Draft, then Pending" pills; nothing at all for activity rows, which have no status change. */
function TransitionPills({ from, to, className }: { from: string; to: string; className?: string }) {
  if (!from && !to) return null
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {from && <Badge tone={statusTone(from)}>{from}</Badge>}
      <span className="inline-flex text-ink-3" role="img" aria-label="to"><ArrowRight size={14} aria-hidden="true" /></span>
      {to && <Badge tone={statusTone(to)}>{to}</Badge>}
    </div>
  )
}

// ---------- Timeline helpers ----------

type Period = 'all' | 'today' | 'week' | 'month'

const PERIODS: Array<{ value: Period; label: string }> = [
  { value: 'all', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
]
const PAGE_SIZE = 30
/** Search and filters appear from this many entries: fewer can be read at a glance. */
const TOOLS_FROM = 6
/** The server sends at most this many entries (see getAudit). */
const LOAD_LIMIT = 200
/** One page of this list is short enough to show whole: the table grows with its rows and the page scrolls, not a box inside it. */
const WHOLE_TABLE = '[&>.muted-scroll]:max-h-none'
/** The two kinds of entry, offered in the area filter next to the areas themselves. */
const KIND_RECORDS = 'kind:records'
const KIND_ACTIVITY = 'kind:activity'

const pad = (value: number) => String(value).padStart(2, '0')

/** The calendar day of a time on this device's clock, as YYYY-MM-DD. */
function dayKey(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dayHeading(day: string): string {
  if (day === todayISO()) return 'Today'
  if (day === todayISO(-1)) return 'Yesterday'
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long' }).format(new Date(`${day}T00:00:00`))
  return `${weekday}, ${formatDate(day)}`
}

function isRecordChange(event: AuditEvent): boolean {
  // Same split as System Health: record status changes are "workflow"; sign-ins, WhatsApp and documents are other activity.
  return event.source !== 'activity'
}

/** The sign beside an entry: red for anything refused or failed, blue for a record change, grey for other activity. */
function eventTone(event: AuditEvent): Tone {
  if (/failed|denied|rejected|refused/.test(event.action)) return 'critical'
  return isRecordChange(event) ? 'info' : 'neutral'
}

function withinPeriod(event: AuditEvent, period: Period, now: number): boolean {
  if (period === 'all') return true
  if (period === 'today') return dayKey(event.createdAt) === todayISO()
  const days = period === 'week' ? 7 : 30
  return new Date(event.createdAt).getTime() >= now - days * 86_400_000
}

const selectClass = 'field h-10 min-h-0 min-w-0 cursor-pointer py-0 text-ui sm:w-[10.5rem]'

export function AuditLogsPage() {
  const { projectId, openRecord, context } = useApp()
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
  const [tab, setTab] = useState<AuditTab>('workflow')
  const [search, setSearch] = useState('')
  const [actionFilter, setActionFilter] = useState('all')
  const [areaFilter, setAreaFilter] = useState('all')
  const [actorFilter, setActorFilter] = useState('all')
  const [period, setPeriod] = useState<Period>('all')
  const [shown, setShown] = useState(PAGE_SIZE)
  const [resultFilter, setResultFilter] = useState('all')

  const auditQuery = useQuery({ queryKey: ['audit', projectId], queryFn: ({ signal }) => getAudit(signal) })
  const events = useMemo(() => auditQuery.data?.events ?? [], [auditQuery.data])
  const gateEvents = useMemo(() => auditQuery.data?.gateEvents ?? [], [auditQuery.data])

  const actions = useMemo(() => Array.from(new Set(events.map((event) => event.action))).sort((a, b) => actionLabel(a).localeCompare(actionLabel(b))), [events])
  const areas = useMemo(() => Array.from(new Set(events.map(moduleLabel))).sort((a, b) => a.localeCompare(b)), [events])
  const actors = useMemo(() => Array.from(new Set(events.map((event) => event.actorId))).map((id) => ({ id, name: actorName(id) })).sort((a, b) => a.name.localeCompare(b.name)), [events, actorName])
  const recordChanges = useMemo(() => events.filter(isRecordChange).length, [events])
  const bothKinds = recordChanges > 0 && recordChanges < events.length
  const severalDays = useMemo(() => new Set(events.map((event) => dayKey(event.createdAt))).size > 1, [events])
  const bothResults = useMemo(() => new Set(gateEvents.map((event) => event.result)).size > 1, [gateEvents])

  const filteredEvents = useMemo(() => {
    const now = Date.now()
    const needle = search.trim().toLowerCase()
    return events.filter((event) => {
      if (actionFilter !== 'all' && event.action !== actionFilter) return false
      if (areaFilter === KIND_RECORDS ? !isRecordChange(event) : areaFilter === KIND_ACTIVITY ? isRecordChange(event) : areaFilter !== 'all' && moduleLabel(event) !== areaFilter) return false
      if (actorFilter !== 'all' && event.actorId !== actorFilter) return false
      if (!withinPeriod(event, period, now)) return false
      if (!needle) return true
      const text = [readableCode(event.recordCode), event.recordName, moduleLabel(event), actionLabel(event.action), event.fromStatus, event.toStatus, actorName(event.actorId), event.actorId, event.reason, ...Object.keys(event.evidence ?? {}).map(evidenceLabel)]
        .join(' ').toLowerCase()
      return needle.split(/\s+/).every((token) => text.includes(token))
    })
  }, [events, search, actionFilter, areaFilter, actorFilter, period, actorName])
  const filteredGate = useMemo(() => gateEvents.filter((event) => resultFilter === 'all' || event.result === resultFilter), [gateEvents, resultFilter])

  // Entries grouped by day, newest first (the server sends them newest first).
  const visibleEvents = useMemo(() => filteredEvents.slice(0, shown), [filteredEvents, shown])
  const dayGroups = useMemo(() => {
    const groups: Array<{ day: string; events: AuditEvent[] }> = []
    for (const event of visibleEvents) {
      const day = dayKey(event.createdAt)
      const last = groups[groups.length - 1]
      if (last && last.day === day) last.events.push(event)
      else groups.push({ day, events: [event] })
    }
    return groups
  }, [visibleEvents])

  const gateColumns = useMemo<LegacyColumnDef<GateEvent, any>[]>(() => [
    {
      accessorKey: 'createdAt', header: 'When', size: 130, meta: { mobile: 'eyebrow' },
      cell: ({ row }) => (
        <div>
          <div className="whitespace-nowrap tabular text-label font-semibold text-ink">{formatTime(row.original.createdAt)}</div>
          <div className="mt-0.5 whitespace-nowrap text-meta text-ink-3">{formatDate(row.original.createdAt)}</div>
        </div>
      ),
    },
    {
      id: 'person', header: 'Person', size: 220, accessorFn: (row) => `${row.name} ${row.code}`, meta: { mobile: 'primary' },
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="truncate text-ui font-semibold text-ink">{row.original.name || row.original.code}</div>
          <div className="tabular truncate text-meta text-ink-3">{row.original.name ? `${row.original.code}, ${titleCase(row.original.kind)}` : titleCase(row.original.kind)}</div>
        </div>
      ),
    },
    {
      id: 'gate', header: 'Gate', size: 190, accessorFn: (row) => `${row.direction} ${row.gate} ${row.method}`,
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="text-ui text-ink">{row.original.direction === 'IN' ? 'In' : 'Out'} at {row.original.gate}</div>
          <div className="text-meta text-ink-3">{row.original.method}</div>
        </div>
      ),
    },
    {
      accessorKey: 'result', header: 'Result', size: 108, meta: { mobile: 'inline' },
      cell: ({ row }) => <Badge tone={row.original.result === 'Denied' ? 'critical' : 'success'}>{row.original.result}</Badge>,
    },
    {
      accessorKey: 'detail', header: 'Detail', size: 300,
      cell: ({ row }) => <span className="block max-w-[340px] text-label leading-snug text-ink-2">{row.original.detail || '—'}</span>,
    },
  ], [])

  const exportWorkflow = (rows: AuditEvent[]) => {
    exportCsv(`santra-audit-workflow-${todayISO()}.csv`, rows.map((event) => ({
      Timestamp: event.createdAt, Record: readableCode(event.recordCode), Description: event.recordName ? friendlyText(event.recordName) : '', Area: moduleLabel(event),
      Action: actionLabel(event.action), From: event.fromStatus, To: event.toStatus, DoneBy: actorName(event.actorId), Username: event.actorId, Role: actorRoleLabel(event.actorRole),
      Reason: event.reason && event.reason !== event.recordName ? friendlyText(event.reason) : '',
      Evidence: Object.keys(event.evidence ?? {}).join('; '),
    })))
    toast.success(`Exported ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`)
  }

  const exportGate = (rows: GateEvent[]) => {
    exportCsv(`santra-audit-gate-${todayISO()}.csv`, rows.map((event) => ({
      Timestamp: event.createdAt, Code: event.code, Kind: event.kind, Holder: event.name, Direction: event.direction, Gate: event.gate,
      Method: event.method, Result: event.result, Detail: event.detail, Project: event.projectId ?? '',
    })))
    toast.success(`Exported ${rows.length} gate entr${rows.length === 1 ? 'y' : 'ies'}`)
  }

  const refresh = () => { void auditQuery.refetch() }
  const filtersOn = search.trim() !== '' || actionFilter !== 'all' || areaFilter !== 'all' || actorFilter !== 'all' || period !== 'all'
  const clearFilters = () => { setSearch(''); setActionFilter('all'); setAreaFilter('all'); setActorFilter('all'); setPeriod('all'); setShown(PAGE_SIZE) }
  // Any filter change starts the list from the top again.
  const filterSetter = <T,>(set: (value: T) => void) => (value: T) => { set(value); setShown(PAGE_SIZE) }

  const loading = auditQuery.isLoading && !auditQuery.data
  const hasEvents = events.length > 0
  const hasGate = gateEvents.length > 0
  // The two lists get tabs only when both have something in them.
  const view: AuditTab = hasEvents && hasGate ? tab : hasGate ? 'gate' : 'workflow'
  const showTools = events.length >= TOOLS_FROM
  const showFilters = showTools && (severalDays || areas.length > 1 || actions.length > 1 || actors.length > 1)

  return (
    <div className="space-y-6">
      <PageHeader title="Audit logs" actions={<RefreshButton onClick={refresh} busy={auditQuery.isFetching} />} />

      {hasEvents && hasGate && (
        <Tabs
          value={tab}
          onValueChange={(id) => setTab(id as AuditTab)}
          tabs={[{ id: 'workflow', label: 'Records and activity' }, { id: 'gate', label: 'Gate register' }]}
        />
      )}

      {loading ? (
        <TableSkeleton rows={8} />
      ) : auditQuery.isError && !auditQuery.data ? (
        <ErrorState message={(auditQuery.error as Error).message} onRetry={refresh} />
      ) : !hasEvents && !hasGate ? (
        <div className="surface">
          <EmptyState title="Nothing recorded yet" description="Record changes, sign-ins, WhatsApp messages, documents and gate entries are listed here as they happen." />
        </div>
      ) : view === 'workflow' ? (
        <section className="@container surface overflow-hidden" aria-label="Records and activity">
          {showTools && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-3 py-3 sm:px-5">
              <div className="relative min-w-0 flex-1 basis-40 sm:min-w-[220px]">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
                <input type="search" value={search} onChange={(event) => filterSetter(setSearch)(event.target.value)} placeholder="Record, action, person or reason" aria-label="Search the audit log" className="field h-10 min-h-0 py-0 pl-9 text-ui" />
              </div>
              <IconButton label="Export CSV" className="border border-line-control bg-surface sm:order-last" onClick={() => exportWorkflow(filteredEvents)} disabled={filteredEvents.length === 0}>
                <Download size={17} />
              </IconButton>
              {showFilters && (
                <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
                  {severalDays && (
                    <select value={period} onChange={(event) => filterSetter(setPeriod)(event.target.value as Period)} className={selectClass} aria-label="Filter by time">
                      {PERIODS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  )}
                  {areas.length > 1 && (
                    <select value={areaFilter} onChange={(event) => filterSetter(setAreaFilter)(event.target.value)} className={selectClass} aria-label="Filter by area">
                      <option value="all">All areas</option>
                      {bothKinds && <option value={KIND_RECORDS}>Record changes</option>}
                      {bothKinds && <option value={KIND_ACTIVITY}>Other activity</option>}
                      <optgroup label="Area">
                        {areas.map((area) => <option key={area} value={area}>{area}</option>)}
                      </optgroup>
                    </select>
                  )}
                  {actions.length > 1 && (
                    <select value={actionFilter} onChange={(event) => filterSetter(setActionFilter)(event.target.value)} className={selectClass} aria-label="Filter by action">
                      <option value="all">All actions</option>
                      {actions.map((action) => <option key={action} value={action}>{actionLabel(action)}</option>)}
                    </select>
                  )}
                  {actors.length > 1 && (
                    <select value={actorFilter} onChange={(event) => filterSetter(setActorFilter)(event.target.value)} className={selectClass} aria-label="Filter by person">
                      <option value="all">Everyone</option>
                      {actors.map((actor) => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
                    </select>
                  )}
                </div>
              )}
            </div>
          )}

          {filteredEvents.length === 0 ? (
            <EmptyState title="No entries match" description="Try another word or a longer time span." action={filtersOn ? <Button size="sm" variant="secondary" onClick={clearFilters}>Clear filters</Button> : undefined} />
          ) : (
            <div>
              {dayGroups.map((group) => (
                <section key={group.day} aria-label={dayHeading(group.day)}>
                  <h2 className="border-b border-line-soft bg-surface-2 px-4 py-2 text-meta font-semibold text-ink-2 sm:px-5">{dayHeading(group.day)}</h2>
                  <ol className="divide-y divide-line-soft border-b border-line-soft">
                    {group.events.map((event) => {
                      const code = readableCode(event.recordCode)
                      const area = moduleLabel(event)
                      const recordId = event.recordId
                      const evidenceKeys = Object.keys(event.evidence ?? {})
                      // Activity rows repeat their description as the reason; show it once.
                      const reason = event.reason && event.reason !== event.recordName ? friendlyText(event.reason) : ''
                      // A description that opens with the code (a backup's file name) does not say it twice.
                      const told = event.recordName ? friendlyText(event.recordName) : ''
                      const description = code && told.startsWith(code) ? told.slice(code.length).trimStart() : told
                      const open = recordId ? () => openRecord({ id: recordId, module: event.module }) : undefined
                      return (
                        <li
                          key={event.id}
                          className={cn('grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-3 px-4 py-3 sm:px-5 @3xl:grid-cols-[5rem_minmax(0,1fr)_minmax(0,14rem)] @3xl:gap-x-5', open && 'relative transition-colors hover:bg-surface-2')}
                        >
                          <time dateTime={event.createdAt} title={formatRelative(event.createdAt)} className="tabular whitespace-nowrap pt-0.5 text-label font-semibold text-ink-2">{formatTime(event.createdAt)}</time>
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <SignMark tone={eventTone(event)} size={10} />
                              <span className="text-ui font-semibold leading-snug text-ink">{actionLabel(event.action)}</span>
                            </div>
                            <div className="mt-0.5 text-label leading-snug text-ink-2">
                              {open ? (
                                // The record's code opens it, and its press area is the whole row.
                                <button type="button" onClick={open} className="font-semibold text-action underline-offset-2 after:absolute after:inset-0 hover:underline">{code || area}</button>
                              ) : (
                                <span className="font-semibold text-ink">{code || area}</span>
                              )}
                              {description && <span className="break-words">{` ${description}`}</span>}
                              {code && <span className="text-ink-3">{` (${area})`}</span>}
                            </div>
                            <TransitionPills from={event.fromStatus} to={event.toStatus} className="mt-1.5" />
                            {reason && <p className="mt-1.5 text-label leading-snug text-ink-2"><span className="text-ink-3">Reason: </span>{reason}</p>}
                            {evidenceKeys.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {evidenceKeys.slice(0, 4).map((key) => <span key={key} className="rounded-sm bg-surface-3 px-1.5 py-0.5 text-meta font-semibold text-ink-2">{evidenceLabel(key)}</span>)}
                                {evidenceKeys.length > 4 && <span className="text-meta font-semibold text-ink-2">+{evidenceKeys.length - 4} more</span>}
                              </div>
                            )}
                            <div className="mt-1 text-meta text-ink-3 @3xl:hidden"><span className="font-semibold text-ink-2" title={event.actorId}>{actorName(event.actorId)}</span>, {actorRoleLabel(event.actorRole)}</div>
                          </div>
                          <div className="hidden min-w-0 text-right @3xl:block">
                            <div className="truncate text-label font-semibold text-ink" title={event.actorId}>{actorName(event.actorId)}</div>
                            <div className="truncate text-meta text-ink-3">{actorRoleLabel(event.actorRole)}</div>
                          </div>
                        </li>
                      )
                    })}
                  </ol>
                </section>
              ))}
            </div>
          )}

          {shown < filteredEvents.length ? (
            <div className="-mt-px border-t border-line-soft px-4 py-2.5 sm:px-5">
              <Button variant="secondary" onClick={() => setShown((current) => current + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, filteredEvents.length - shown)} more</Button>
            </div>
          ) : events.length >= LOAD_LIMIT && !filtersOn ? (
            <p className="-mt-px border-t border-line-soft px-4 py-3 text-label text-ink-2 sm:px-5">Only the latest {LOAD_LIMIT} entries are listed.</p>
          ) : null}
        </section>
      ) : (
        <DataTable<GateEvent>
          key="gate"
          tableId="audit-gate"
          className={WHOLE_TABLE}
          data={filteredGate}
          columns={gateColumns}
          getRowId={(row) => row.id}
          enableSelection={false}
          initialPageSize={25}
          hideSearch={gateEvents.length < TOOLS_FROM}
          searchPlaceholder="Pass, name, gate or detail"
          onExport={exportGate}
          exportLabel="Export CSV"
          emptyTitle="No gate entries match"
          filters={bothResults ? (
            <select value={resultFilter} onChange={(event) => setResultFilter(event.target.value)} className="field h-10 min-h-0 w-auto min-w-[140px] cursor-pointer py-0 text-ui" aria-label="Filter by result">
              <option value="all">All results</option>
              <option value="Granted">Granted</option>
              <option value="Denied">Denied</option>
            </select>
          ) : undefined}
        />
      )}
    </div>
  )
}
