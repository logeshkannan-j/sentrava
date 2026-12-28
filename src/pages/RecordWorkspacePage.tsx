import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { AlarmClock, Bookmark, BookmarkPlus, CalendarClock, Check, ClipboardCopy, ListTodo, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import workflowCatalog from '../../shared/workflows.json'
import { useApp } from '../lib/app-context'
import { getRecords, transitionRecord } from '../lib/api'
import { useCopyToClipboard, useLocalStorageState } from '../lib/hooks'
import { sentenceLabel, type NavItem } from '../lib/navigation'
import { displayScalar, isSensitiveField } from '../lib/record-display'
import { registerDefinition } from '../lib/registers'
import type { RecordRow } from '../lib/types'
import { cn, exportExcel, formatDate, formatDateShort, isDueSoon, isOverdue, priorityTone, statusTone, todayISO } from '../lib/utils'
import { Badge, Button, IconButton, PageHeader, RefreshButton } from '../components/ui/primitives'
import { DataTable } from '../components/ui/data-table'
import { KpiStrip, StatusBar, type KpiItem } from '../components/ui/kpi'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, MoreMenu } from '../components/ui/menu'
import { ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { useToast } from '../components/ui/toast'
import { RecordFormDialog } from '../components/records/RecordFormDialog'

/** A figure tile that also filters the list. */
type FigureFilter = 'open' | 'action' | 'overdue' | 'due' | 'done' | 'good'

interface SavedView { id: string; name: string; search: string; status: string; priority: string; figure?: FigureFilter }

const figureNames: Record<FigureFilter, string> = {
  open: 'Open', action: 'Needs action', overdue: 'Overdue', due: 'Due in 7 days', done: 'Done', good: 'In good standing',
}
const figureEmpty: Record<FigureFilter, string> = {
  open: 'Nothing open', action: 'Nothing needs action', overdue: 'Nothing overdue', due: 'Nothing due in the next 7 days', done: 'Nothing done yet', good: 'Nothing in good standing yet',
}

/** What a register holds, in the plural, where adding an "s" to its record name would read wrong. */
const pluralNames: Record<string, string> = {
  equipment: 'equipment', electrical_equipment: 'electrical equipment', training: 'training sessions', message: 'emails', toolbox_talk: 'toolbox talks',
  medical_fitness: 'medical fitness checks', purchase_request: 'requests', material_procurement: 'material purchases', attendance: 'attendance records',
  safety_statistics: 'statistics', induction: 'inductions', risk_assessment: 'risk assessments', environment: 'environmental checks',
  dlr: 'daily progress reports', accommodation: 'accommodation', ticket: 'support tickets', material: 'material gate passes', tpi: 'TPI certificates',
}

/** "permits", "gate passes", "site activities": the register's records in the plural, for "No permits yet". */
function pluralName(type: string, nameLabel: string | undefined): string {
  if (pluralNames[type]) return pluralNames[type]
  const name = sentenceLabel(nameLabel ?? 'record')
  if (/(s|x|ch|sh)$/i.test(name)) return `${name}es`
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`
  return `${name}s`
}

/** One empty list for every render while records load, so the lists worked out from it are not redone each time. */
const NO_RECORDS: RecordRow[] = []

const PRIORITY_ORDER = ['Critical', 'High', 'Medium', 'Low']

/*
 * Where a record is in its workflow, read from the shared workflow definitions (shared/workflows.json, the same file
 * the server runs the steps from): a state marked `end` is finished, `tone: good` is a good standing state (approved,
 * in service, cleared for site), `tone: bad` needs attention (expiring, failed, tagged unsafe). Older or imported
 * statuses that are not a workflow state fall back to the status words.
 */
interface WorkflowState { id: string; step?: number; end?: boolean; tone?: string }
interface WorkflowShape { template?: string; states?: WorkflowState[]; aliases?: Record<string, string> }
interface ResolvedWorkflow { states: WorkflowState[]; aliases: Record<string, string> }
type Phase = 'done' | 'good' | 'attention' | 'open'

const workflowSource = workflowCatalog as unknown as { templates: Record<string, WorkflowShape>; workflows: Record<string, WorkflowShape>; builtin: Record<string, WorkflowShape> }
const workflowCache = new Map<string, ResolvedWorkflow | null>()

function workflowFor(type: string): ResolvedWorkflow | null {
  const cached = workflowCache.get(type)
  if (cached !== undefined) return cached
  const builtin = workflowSource.builtin?.[type]
  const own = workflowSource.workflows?.[type]
  let resolved: ResolvedWorkflow | null = null
  if (builtin?.states?.length) resolved = { states: builtin.states, aliases: builtin.aliases ?? {} }
  else if (own) {
    const template = own.template ? workflowSource.templates?.[own.template] : undefined
    const states = own.states ?? template?.states ?? []
    if (states.length) resolved = { states, aliases: { ...(template?.aliases ?? {}), ...(own.aliases ?? {}) } }
  }
  workflowCache.set(type, resolved)
  return resolved
}

function workflowState(type: string, status: string): WorkflowState | null {
  const workflow = workflowFor(type)
  if (!workflow) return null
  const alias = workflow.aliases[status]
  return workflow.states.find((state) => state.id === status) ?? (alias ? workflow.states.find((state) => state.id === alias) : undefined) ?? null
}

const FINISHED_WORDS = /(closed|completed?|cancelled|rejected|finalised|published|checked out|exited|resolved|archived|withdrawn|removed|retired|returned|delivered|received)/i

function phaseOf(type: string, status: string): Phase {
  const state = workflowState(type, status)
  if (state) return state.end ? 'done' : state.tone === 'good' ? 'good' : state.tone === 'bad' ? 'attention' : 'open'
  if (FINISHED_WORDS.test(status)) return 'done'
  const tone = statusTone(status)
  return tone === 'success' ? 'good' : tone === 'critical' ? 'attention' : 'open'
}

/**
 * A standing register keeps things that are never "closed": workers, extinguishers, assets, vendors, assessments.
 * Its workflow has no finished state that counts as done, so its figures are "needs action" and "in good standing"
 * in place of "open" and "done".
 */
function isStandingRegister(type: string): boolean {
  const workflow = workflowFor(type)
  return Boolean(workflow) && !workflow!.states.some((state) => state.end && state.tone === 'good')
}

const DAY = 86_400_000
const dueTime = (date: string) => new Date(`${date}T23:59:59`).getTime()
const count = (total: number, word: string) => `${total.toLocaleString('en-IN')} ${word}${total === 1 ? '' : 's'}`

interface Place { phase: Phase; late: boolean; soon: boolean }

/** Where each record is: its workflow phase, and whether it is past its date or due in the next 7 days. */
function placeRecords(records: RecordRow[]): Map<string, Place> {
  const now = Date.now()
  return new Map(records.map((record) => {
    const phase = phaseOf(record.type, record.status)
    const late = phase !== 'done' && isOverdue(record.date, record.status)
    const soon = phase !== 'done' && !late && dueTime(record.date) >= now && isDueSoon(record.date, 7)
    return [record.id, { phase, late, soon }] as const
  }))
}

/** The register's figures: counts by phase, how late the oldest overdue record is, and the next due date. */
function registerStats(records: RecordRow[], places: Map<string, Place>) {
  const now = Date.now()
  let open = 0; let done = 0; let good = 0; let action = 0; let late = 0; let soon = 0; let maxLateDays = 0
  let nextSoon = Number.POSITIVE_INFINITY
  let nextSoonDate = ''
  for (const record of records) {
    const place = places.get(record.id)
    if (!place) continue
    if (place.phase === 'done') done += 1; else open += 1
    if (place.phase === 'good') good += 1
    if (place.phase === 'open' || place.phase === 'attention') action += 1
    if (place.late) { late += 1; maxLateDays = Math.max(maxLateDays, Math.ceil((now - dueTime(record.date)) / DAY)) }
    if (place.soon) { soon += 1; if (dueTime(record.date) < nextSoon) { nextSoon = dueTime(record.date); nextSoonDate = record.date } }
  }
  const nextSoonLabel = !nextSoonDate ? '' : nextSoonDate === todayISO() ? 'Next one today' : nextSoonDate === todayISO(1) ? 'Next one tomorrow' : `Next on ${formatDateShort(nextSoonDate)}`
  return { open, done, good, action, late, soon, maxLateDays: Math.max(1, maxLateDays), nextSoonLabel }
}

/** Each register keeps its own search, filters and saved views, so a different register starts the page afresh. */
export function RecordWorkspacePage({ item }: { item: NavItem }) {
  return <RegisterPage key={item.key} item={item} />
}

function RegisterPage({ item }: { item: NavItem }) {
  const { projectId, projects, openRecord } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [copied, copy] = useCopyToClipboard()
  const types = useMemo(() => item.types ?? (item.type ? [item.type] : []), [item.types, item.type])
  const type = types[0] ?? 'record'
  const register = useMemo(() => registerDefinition(type), [type])
  const registerFields = useMemo(() => register?.fields ?? [], [register])
  const things = useMemo(() => pluralName(type, register?.nameLabel), [register, type])
  const activeProject = projects.find((project) => project.id === projectId)
  const readOnlyScope = projectId === 'all'
  const standing = useMemo(() => isStandingRegister(type), [type])

  const [search, setSearch] = useState('')
  const [status, setStatus] = useLocalStorageState<string>(`sentrava.${item.key}.statusFilter`, item.initialStatus ?? 'all')
  const [figure, setFigure] = useLocalStorageState<FigureFilter | 'all'>(`sentrava.${item.key}.figureFilter`, 'all')
  const [priority, setPriority] = useState('all')
  const [formOpen, setFormOpen] = useState(false)
  const [editRecord, setEditRecord] = useState<RecordRow | null>(null)
  const [saveViewOpen, setSaveViewOpen] = useState(false)
  const [viewName, setViewName] = useState('')
  const [savedViews, setSavedViews] = useLocalStorageState<SavedView[]>(`sentrava.views.${item.key}`, [])
  const [bulkBusy, setBulkBusy] = useState(false)

  // A register page lists every record of its type. Only where two pages share one type does it keep to its own
  // module (`recordsModule`); `module` is the page's name in notifications and older links, not a filter.
  const recordsModule = item.recordsModule
  const recordsQuery = useQuery({
    queryKey: ['records', projectId, item.key, types.join(','), recordsModule ?? ''],
    queryFn: ({ signal }) => getRecords({ types, module: recordsModule, limit: 100, sort: 'updated' }, signal),
    placeholderData: (previous) => previous,
  })
  const allRecords = recordsQuery.data?.records ?? NO_RECORDS
  const serverTotal = recordsQuery.data?.total ?? allRecords.length
  const loading = recordsQuery.isPending
  const failed = recordsQuery.isError && !recordsQuery.data

  const statusOptions = useMemo(() => {
    const set = new Set(allRecords.map((record) => record.status))
    if (item.initialStatus) set.add(item.initialStatus)
    return Array.from(set).sort()
  }, [allRecords, item.initialStatus])

  const priorityOptions = useMemo(() => {
    const set = new Set(allRecords.map((record) => record.priority ?? 'Medium'))
    return Array.from(set).sort((a, b) => (PRIORITY_ORDER.indexOf(a) + 1 || 9) - (PRIORITY_ORDER.indexOf(b) + 1 || 9) || a.localeCompare(b))
  }, [allRecords])

  // A filter is offered only when there are at least two values to choose between; a stale saved value is ignored.
  const effectiveStatus = statusOptions.length > 1 && statusOptions.includes(status) ? status : 'all'
  const effectivePriority = priorityOptions.length > 1 && priorityOptions.includes(priority) ? priority : 'all'
  const allowedFigures: FigureFilter[] = standing ? ['action', 'overdue', 'due', 'good'] : ['open', 'overdue', 'due', 'done']
  const effectiveFigure: FigureFilter | 'all' = figure !== 'all' && allowedFigures.includes(figure) ? figure : 'all'

  /** Each record's place in its workflow and whether it is late or due this week, worked out once per load. */
  const classified = useMemo(() => placeRecords(allRecords), [allRecords])
  const stats = useMemo(() => registerStats(allRecords, classified), [allRecords, classified])

  /** How the register splits by status, in workflow order (first step first), for the bar above the list. */
  const statusSegments = useMemo(() => {
    const counts = new Map<string, number>()
    allRecords.forEach((record) => counts.set(record.status, (counts.get(record.status) ?? 0) + 1))
    return Array.from(counts.entries())
      .map(([label, value]) => ({ label, value, tone: statusTone(label), step: workflowState(type, label)?.step ?? 99 }))
      .sort((a, b) => a.step - b.step || b.value - a.value || a.label.localeCompare(b.label))
      .map(({ label, value, tone }) => ({ label, value, tone }))
  }, [allRecords, type])

  const filteredRecords = useMemo(() => allRecords.filter((record) => {
    if (effectiveStatus !== 'all' && record.status !== effectiveStatus) return false
    if (effectivePriority !== 'all' && (record.priority ?? 'Medium') !== effectivePriority) return false
    if (effectiveFigure !== 'all') {
      const place = classified.get(record.id)
      if (!place) return false
      if (effectiveFigure === 'open' && place.phase === 'done') return false
      if (effectiveFigure === 'action' && place.phase !== 'open' && place.phase !== 'attention') return false
      if (effectiveFigure === 'overdue' && !place.late) return false
      if (effectiveFigure === 'due' && !place.soon) return false
      if (effectiveFigure === 'done' && place.phase !== 'done') return false
      if (effectiveFigure === 'good' && place.phase !== 'good') return false
    }
    return true
  }), [allRecords, classified, effectiveFigure, effectivePriority, effectiveStatus])

  const createConfig = readOnlyScope ? undefined : item.create
  // Five rows can be counted by looking: figures and the status bar start at six.
  const enough = allRecords.length >= 6
  const showStatusBar = enough && statusSegments.length > 1

  // The figures, the status bar and the status list are three ways to filter by state: one at a time.
  const toggleFigure = (next: FigureFilter) => { setFigure(effectiveFigure === next ? 'all' : next); setStatus('all') }
  const chooseStatus = (next: string) => { setStatus(next); setFigure('all') }

  const exportRows = useCallback((rows: RecordRow[]) => {
    exportExcel(`santra-${item.key}-${todayISO()}.xls`, `SANTRA - ${item.label} - ${activeProject?.name ?? 'All projects'}`, rows.map((record) => ({
      Reference: record.code, Title: record.name, Status: record.status, Priority: record.priority ?? '', Owner: record.owner,
      ...(type === 'permit' ? { Trade: record.trade ?? '', Location: record.location ?? '' } : {}),
      Date: record.date,
      ...Object.fromEntries(registerFields.map((field) => [field.label, record.meta?.[field.key] ?? ''])),
      Description: record.description ?? '',
    })))
    toast.success(`Exported ${count(rows.length, 'record')}`)
  }, [activeProject?.name, item.key, item.label, registerFields, toast, type])

  const applyView = (view: SavedView) => {
    setSearch(view.search)
    setStatus(view.status)
    setPriority(view.priority)
    setFigure(view.figure ?? 'all')
  }

  const saveView = () => {
    const name = viewName.trim()
    if (!name) return
    setSavedViews((current) => [...current.filter((view) => view.name !== name), { id: `${Date.now()}`, name, search, status: effectiveStatus, priority: effectivePriority, ...(effectiveFigure !== 'all' ? { figure: effectiveFigure } : {}) }])
    setViewName('')
    setSaveViewOpen(false)
    toast.success(`View “${name}” saved`)
  }

  const clearFilters = () => { setSearch(''); setStatus('all'); setPriority('all'); setFigure('all') }
  const activeFilters = [Boolean(search.trim()), effectiveStatus !== 'all', effectivePriority !== 'all', effectiveFigure !== 'all'].filter(Boolean).length
  const hasFilters = activeFilters > 0
  const onlyFigure = effectiveFigure !== 'all' && activeFilters === 1

  const bulkCopy = async (rows: RecordRow[]) => {
    const ok = await copy(rows.map((record) => record.code).join(', '), 'references')
    if (ok) toast.success(`${count(rows.length, 'reference')} copied`)
  }

  /** The one workflow step every ticked record can take without filling anything in. */
  const commonAction = (rows: RecordRow[]) => {
    if (!rows.length) return null
    const candidates = (rows[0].workflowActions ?? []).filter((action) => action.evidence.length === 0 && !action.reason && !action.needs?.length)
    return candidates.find((action) => rows.every((row) => (row.workflowActions ?? []).some((candidate) => candidate.action === action.action && candidate.to === action.to))) ?? null
  }

  const runBulkAction = async (rows: RecordRow[], clear: () => void) => {
    const action = commonAction(rows)
    if (!action) return
    setBulkBusy(true)
    let moved = 0
    let stuck = 0
    for (const row of rows) {
      try {
        await transitionRecord(row.id, { action: action.action, expectedVersion: row.version })
        moved += 1
      } catch { stuck += 1 }
    }
    setBulkBusy(false)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['records'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['audit'] }),
    ])
    clear()
    if (moved) toast.success(`${count(moved, 'record')} moved to ${action.to}`, stuck ? `${count(stuck, 'record')} could not be moved. Open ${stuck === 1 ? 'it' : 'them'} to see why.` : undefined)
    else toast.error('The records could not be moved', 'They changed after this list loaded. Refresh and try again.')
  }

  const startCreate = () => { setEditRecord(null); setFormOpen(true) }

  /** The statuses behind the last figure. When it is a single status, the status bar already shows that number. */
  const lastFigureStatuses = useMemo(() => {
    const phase: Phase = standing ? 'good' : 'done'
    return new Set(allRecords.filter((record) => classified.get(record.id)?.phase === phase).map((record) => record.status)).size
  }, [allRecords, classified, standing])

  // The figures at the top. Each one filters the list; pressing it again shows everything.
  const figures: KpiItem[] = []
  if (enough && !loading) {
    const pressable = (key: FigureFilter, value: number) => (value > 0 || effectiveFigure === key
      ? { onClick: () => toggleFigure(key), active: effectiveFigure === key, actionLabel: `${figureNames[key]}: ${value}. ${effectiveFigure === key ? 'Press to show all' : 'Press to show only these'}` }
      : {})
    const waiting = standing ? stats.action : stats.open
    figures.push(
      standing
        ? { id: 'action', label: figureNames.action, value: stats.action, icon: ListTodo, tone: 'info', ...pressable('action', stats.action) }
        : { id: 'open', label: figureNames.open, value: stats.open, icon: ListTodo, tone: 'info', ...pressable('open', stats.open) },
      { id: 'overdue', label: figureNames.overdue, value: stats.late, icon: AlarmClock, tone: stats.late ? 'critical' : waiting ? 'success' : 'neutral', hint: stats.late ? `Oldest is ${count(stats.maxLateDays, 'day')} late` : undefined, ...pressable('overdue', stats.late) },
      { id: 'due', label: figureNames.due, value: stats.soon, icon: CalendarClock, tone: 'warning', hint: stats.soon ? stats.nextSoonLabel : undefined, ...pressable('due', stats.soon) },
    )
    if (!showStatusBar || lastFigureStatuses > 1) {
      figures.push(standing
        ? { id: 'good', label: figureNames.good, value: stats.good, icon: ShieldCheck, tone: stats.good ? 'success' : 'neutral', ...pressable('good', stats.good) }
        : { id: 'done', label: figureNames.done, value: stats.done, icon: Check, tone: stats.done ? 'success' : 'neutral', ...pressable('done', stats.done) })
    }
  }

  const showPriority = priorityOptions.length > 1
  const columns = useMemo<LegacyColumnDef<RecordRow, any>[]>(() => {
    const list: LegacyColumnDef<RecordRow, any>[] = [
      {
        accessorKey: 'name', header: register?.nameLabel ?? 'Title', meta: { mobile: 'primary' },
        cell: ({ row }) => {
          const record = row.original
          // One more fact under the name: the permit's trade and place, or the register's leading detail
          // (a worker's designation, an observation's category). Nothing when that detail is not filled in.
          let detail = ''
          if (type === 'permit') detail = [record.trade, record.location].filter(Boolean).join(', ')
          else {
            const field = registerFields.find((candidate) => candidate.type !== 'textarea' && !isSensitiveField(candidate.key, record.meta ?? {}))
            const raw = field ? record.meta?.[field.key] : undefined
            if (field && raw !== undefined && raw !== null && String(raw).trim() !== '') {
              const value = displayScalar(raw, { type: field.type })
              detail = field.type === 'select' ? value : `${field.label}: ${value}`
            }
          }
          return (
            <div className="min-w-0 md:max-w-[26rem]">
              <div className="text-ui font-semibold leading-snug text-ink md:truncate">{record.name}</div>
              <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-meta text-ink-3 md:flex-nowrap">
                <span className="tabular shrink-0 whitespace-nowrap">{record.code}</span>
                {detail && <span className="min-w-0 md:truncate">{detail}</span>}
              </div>
            </div>
          )
        },
      },
      {
        accessorKey: 'status', header: 'Status', size: 168, meta: { mobile: 'inline' },
        cell: ({ row }) => <Badge tone={statusTone(row.original.status)} dot>{row.original.status}</Badge>,
      },
    ]
    if (showPriority) {
      list.push({
        accessorKey: 'priority', header: 'Priority', size: 104, meta: { mobile: 'inline' },
        cell: ({ row }) => <Badge tone={priorityTone(row.original.priority)}>{row.original.priority ?? 'Medium'}</Badge>,
      })
    }
    list.push(
      {
        accessorKey: 'owner', header: register?.ownerLabel ?? 'Owner', size: 168,
        cell: ({ row }) => <span className="block text-ui text-ink-2 md:max-w-[10.5rem] md:truncate">{row.original.owner || '—'}</span>,
      },
      {
        accessorKey: 'date', header: register?.dateLabel ?? 'Due date', size: 176,
        cell: ({ row }) => {
          const overdue = isOverdue(row.original.date, row.original.status)
          return <span className={cn('tabular whitespace-nowrap text-ui', overdue ? 'font-semibold text-critical' : 'text-ink-2')}>{formatDate(row.original.date)}{overdue ? ', overdue' : ''}</span>
        },
      },
      {
        id: 'actions', header: () => <span className="sr-only">Actions</span>, enableSorting: false, enableHiding: false, size: 56,
        meta: { align: 'right', label: 'Actions', mobile: 'action' },
        cell: ({ row }) => (
          <RowMenu
            record={row.original}
            onEdit={readOnlyScope || row.original.type === 'permit' ? undefined : () => setEditRecord(row.original)}
          />
        ),
      },
    )
    return list
  }, [readOnlyScope, register, registerFields, showPriority, type])

  const notes = [
    readOnlyScope ? 'All projects together can only be read. Choose one project to add or change records.' : '',
    serverTotal > allRecords.length ? `Showing the latest ${allRecords.length.toLocaleString('en-IN')} of ${serverTotal.toLocaleString('en-IN')}.` : '',
  ].filter(Boolean).join(' ')

  // The blue button is in the page header; the empty state offers the same step as a quiet button.
  const newButton = (variant: 'primary' | 'secondary') => (createConfig ? <Button variant={variant} icon={<Plus size={16} strokeWidth={2.4} />} onClick={startCreate}>{createConfig.label}</Button> : undefined)

  return (
    <div className="space-y-6">
      <PageHeader
        title={item.label}
        note={notes || undefined}
        actions={
          <>
            <RefreshButton onClick={() => { void recordsQuery.refetch() }} busy={recordsQuery.isFetching} />
            {newButton('primary')}
          </>
        }
      />

      {figures.length > 0 && <KpiStrip items={figures} columns={4} hideWhenEmpty label={`${item.label} figures`} />}

      {recordsQuery.isError && !failed && <InlineAlert tone="warning">The list could not be refreshed. Check the connection, then press refresh.</InlineAlert>}

      {failed ? (
        <ErrorState message={(recordsQuery.error as Error).message} onRetry={() => { void recordsQuery.refetch() }} />
      ) : loading ? (
        <div className="surface divide-y divide-line-soft" aria-busy="true" aria-label={`Loading ${things}`}>
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4 px-4 py-4">
              <Skeleton className="h-3.5 max-w-[260px] flex-1" /><Skeleton className="hidden h-3.5 w-24 sm:block" /><Skeleton className="ml-auto h-6 w-20" />
            </div>
          ))}
        </div>
      ) : (
        <DataTable<RecordRow>
          tableId={`records-${item.key}`}
          data={filteredRecords}
          columns={columns}
          getRowId={(row) => row.id}
          blank={allRecords.length === 0}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={`Search ${things}`}
          onRowClick={(row) => openRecord({ id: row.id, type: row.type, module: row.module, status: row.status })}
          onExport={exportRows}
          exportLabel="Export"
          summary={showStatusBar ? (
            <StatusBar segments={statusSegments} selected={effectiveStatus === 'all' ? null : effectiveStatus} onSelect={(label) => chooseStatus(effectiveStatus === label ? 'all' : label)} label={`${item.label} by status`} />
          ) : undefined}
          filters={
            <>
              {statusOptions.length > 1 && (
                <select value={effectiveStatus} onChange={(event) => chooseStatus(event.target.value)} className="field h-10 min-h-0 w-auto max-w-[11rem] py-0 text-ui" aria-label="Status">
                  <option value="all">All statuses</option>
                  {statusOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              )}
              {showPriority && (
                <select value={effectivePriority} onChange={(event) => setPriority(event.target.value)} className="field h-10 min-h-0 w-auto max-w-[9rem] py-0 text-ui" aria-label="Priority">
                  <option value="all">Any priority</option>
                  {priorityOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              )}
              {effectiveFigure !== 'all' && (
                <button type="button" onClick={() => setFigure('all')} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-info-soft px-3 text-label font-semibold text-ink transition-colors hover:bg-surface-3" aria-label={`Showing ${figureNames[effectiveFigure].toLowerCase()} only. Show all`}>
                  {figureNames[effectiveFigure]}<X size={14} className="text-ink-2" aria-hidden="true" />
                </button>
              )}
              {activeFilters > 1 && <Button variant="ghost" onClick={clearFilters} className="px-2.5">Clear filters</Button>}
            </>
          }
          toolbarActions={(savedViews.length > 0 || hasFilters) ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="Saved views" className="border border-line-control bg-surface"><Bookmark size={17} /></IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-[260px]">
                {savedViews.length > 0 && <DropdownMenuLabel>Saved views</DropdownMenuLabel>}
                {savedViews.map((view) => (
                  <div key={view.id} className="flex items-center">
                    <DropdownMenuItem onSelect={() => applyView(view)} className="min-w-0 flex-1"><span className="truncate">{view.name}</span></DropdownMenuItem>
                    <button type="button" onClick={() => setSavedViews((current) => current.filter((entry) => entry.id !== view.id))} className="grid size-10 shrink-0 place-items-center rounded-md text-ink-3 transition-colors hover:bg-critical-soft hover:text-critical" aria-label={`Delete the view ${view.name}`}><Trash2 size={15} /></button>
                  </div>
                ))}
                {savedViews.length > 0 && hasFilters && <DropdownMenuSeparator />}
                {hasFilters && <DropdownMenuItem onSelect={() => { setViewName(''); setSaveViewOpen(true) }}><BookmarkPlus size={15} />Save this view</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined}
          bulkActions={allRecords.length > 1 && !readOnlyScope ? (rows, clear) => {
            const action = commonAction(rows)
            return (
              <>
                <Button variant="secondary" size="sm" icon={<ClipboardCopy size={14} />} onClick={() => void bulkCopy(rows)}>{copied === 'references' ? 'Copied' : 'Copy references'}</Button>
                {action && <Button variant="secondary" size="sm" loading={bulkBusy} onClick={() => void runBulkAction(rows, clear)}>Move to {action.to}</Button>}
              </>
            )
          } : undefined}
          emptyTitle={allRecords.length === 0 ? `No ${things} yet` : onlyFigure ? figureEmpty[effectiveFigure as FigureFilter] : 'Nothing matches these filters'}
          emptyDescription={allRecords.length === 0 ? item.description : undefined}
          emptyAction={allRecords.length === 0 ? newButton('secondary') : <Button size="sm" variant="secondary" onClick={clearFilters}>{onlyFigure ? 'Show all' : 'Clear filters'}</Button>}
        />
      )}

      {formOpen && createConfig && (
        <RecordFormDialog open={formOpen} onClose={() => setFormOpen(false)} mode="create" config={createConfig} onSaved={(record) => { if (record.type === 'permit') openRecord({ id: record.id, type: 'permit', module: record.module }) }} />
      )}
      {editRecord && (
        <RecordFormDialog open={Boolean(editRecord)} onClose={() => setEditRecord(null)} mode="edit" record={editRecord} onSaved={() => setEditRecord(null)} />
      )}

      <Dialog open={saveViewOpen} onOpenChange={setSaveViewOpen}>
        <DialogContent variant="center" className="max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Save this view</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="view-name" className="label">Name</label>
            <input id="view-name" value={viewName} onChange={(event) => setViewName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveView() } }} className="field" autoFocus maxLength={40} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSaveViewOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!viewName.trim()} onClick={saveView}>Save view</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** What can be done with a row besides opening it. Presses inside the menu must not open the row. */
function RowMenu({ record, onEdit }: { record: RecordRow; onEdit?: () => void }) {
  const toast = useToast()
  const [, copy] = useCopyToClipboard()
  return (
    <span className="inline-flex" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <MoreMenu label={`More for ${record.code}`}>
        {onEdit && <DropdownMenuItem onSelect={onEdit}><Pencil size={15} />Edit</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => { void copy(record.code, 'ref').then((ok) => { if (ok) toast.success(`${record.code} copied`) }) }}><ClipboardCopy size={15} />Copy reference</DropdownMenuItem>
      </MoreMenu>
    </span>
  )
}
