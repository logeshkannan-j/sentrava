import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import {
  Bookmark, BookmarkPlus, ClipboardCopy, Download, MoreHorizontal, Pencil, Plus, RefreshCw, RotateCcw, Trash2, Eye, Workflow as WorkflowIcon,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getRecords, transitionRecord } from '../lib/api'
import { useCopyToClipboard, useLocalStorageState } from '../lib/hooks'
import type { NavItem } from '../lib/navigation'
import type { RecordRow } from '../lib/types'
import { cn, exportExcel, formatDate, humanizeAction, isOverdue, priorityTone, statusTone } from '../lib/utils'
import { registerDefinition } from '../lib/registers'
import { Badge, Button, IconButton, PageHeader } from '../components/ui/primitives'
import { DataTable } from '../components/ui/data-table'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/menu'
import { StatPill } from '../components/ui/tabs'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { useToast } from '../components/ui/toast'
import { RecordFormDialog } from '../components/records/RecordFormDialog'

interface SavedView { id: string; name: string; search: string; status: string; priority: string }

const dateLabels: Record<string, string> = {
  worker: 'Induction / valid date', permit: 'Valid until', inspection: 'Scheduled date', observation: 'Due date', incident: 'Target close', ncr: 'Target closure',
  access: 'Valid until', visitor: 'Visit date', vehicle: 'Expected date', material: 'Movement date', activity: 'Planned date', equipment: 'Inspection due',
  risk_assessment: 'Review date', jsa: 'Review date', ppe: 'Re-order date', lifting: 'Lift date', scaffolding: 'Next inspection', emergency: 'Due date',
  environment: 'Due date', induction: 'Induction date', training: 'Training date', attendance: 'Date', dlr: 'Report date', contractor: 'Contract expiry',
  document: 'Review date', ticket: 'Target date', audit: 'Audit date', integration: 'Review date', message: 'Send date',
}

const nameLabels: Record<string, string> = {
  worker: 'Worker', permit: 'Permit', observation: 'Observation', incident: 'Incident', inspection: 'Inspection', ncr: 'NCR', ppe: 'PPE item', equipment: 'Equipment',
  document: 'Document', ticket: 'Ticket', visitor: 'Visitor', contractor: 'Contractor', access: 'Gate pass', message: 'Subject', audit: 'Audit', training: 'Programme',
  induction: 'Induction', vehicle: 'Vehicle', material: 'Material movement', lifting: 'Lift plan', scaffolding: 'Scaffold', emergency: 'Emergency item', environment: 'Check', activity: 'Activity', dlr: 'Report', integration: 'Integration',
}

const ownerLabels: Record<string, string> = { worker: 'Contractor', permit: 'Permit holder', document: 'Custodian', equipment: 'Custodian', ppe: 'Store', access: 'Issued by', ticket: 'Raised by' }

const groupEyebrows: Record<string, string> = {
  overview: 'Overview', operations: 'Project Operations', safety: 'Safety Management', engineering: 'Engineering',
  mep: 'MEP', quality: 'Quality', security: 'Security & Access', workforce: 'Workforce & HR',
  procurement: 'Procurement', intelligence: 'Intelligence', communication: 'Communication', administration: 'Administration',
}

export function RecordWorkspacePage({ item }: { item: NavItem }) {
  const { projectId, projects, openRecord } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [copied, copy] = useCopyToClipboard()
  const types = useMemo(() => item.types ?? (item.type ? [item.type] : []), [item.types, item.type])
  const type = types[0] ?? 'record'
  const register = useMemo(() => registerDefinition(type), [type])
  const registerFields = useMemo(() => register?.fields ?? [], [register])
  const activeProject = projects.find((project) => project.id === projectId)
  const readOnlyScope = projectId === 'all'
  const statusFilterKey = `sentrava.${item.key}.statusFilter`

  const [search, setSearch] = useState('')
  const [status, setStatus] = useLocalStorageState<string>(statusFilterKey, item.initialStatus ?? 'all')
  const [priority, setPriority] = useState('all')
  const [formOpen, setFormOpen] = useState(false)
  const [editRecord, setEditRecord] = useState<RecordRow | null>(null)
  const [saveViewOpen, setSaveViewOpen] = useState(false)
  const [viewName, setViewName] = useState('')
  const [savedViews, setSavedViews] = useLocalStorageState<SavedView[]>(`sentrava.views.${item.key}`, [])
  const [bulkBusy, setBulkBusy] = useState(false)

  const recordsQuery = useQuery({
    queryKey: ['records', projectId, item.key, types.join(','), item.module ?? ''],
    queryFn: ({ signal }) => getRecords({ types, module: item.module, limit: 100, sort: 'updated' }, signal),
    placeholderData: (previous) => previous,
  })
  const allRecords = recordsQuery.data?.records ?? []

  const statusOptions = useMemo(() => {
    const set = new Set(allRecords.map((record) => record.status))
    if (item.initialStatus) set.add(item.initialStatus)
    return Array.from(set).sort()
  }, [allRecords, item.initialStatus])

  // If the persisted status filter is not valid for this module (e.g. stale), ignore it.
  const effectiveStatus = status === 'all' || statusOptions.includes(status) ? status : 'all'

  const filteredByStatus = useMemo(() => allRecords.filter((record) => {
    if (effectiveStatus !== 'all' && record.status !== effectiveStatus) return false
    if (priority !== 'all' && (record.priority ?? 'Medium') !== priority) return false
    return true
  }), [allRecords, effectiveStatus, priority])

  const stats = useMemo(() => {
    const counts = new Map<string, number>()
    allRecords.forEach((record) => counts.set(record.status, (counts.get(record.status) ?? 0) + 1))
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3)
    return { total: allRecords.length, top }
  }, [allRecords])

  const createConfig = item.create

  const exportRows = useCallback((rows: RecordRow[]) => {
    exportExcel(`sentrava-${item.key}-${new Date().toISOString().slice(0, 10)}.xls`, `SENTRAVA · ${item.label} · ${activeProject?.name ?? 'All projects'}`, rows.map((record) => ({
      Reference: record.code, Title: record.name, Status: record.status, Priority: record.priority ?? '', Owner: record.owner,
      ...(type === 'permit' ? { Trade: record.trade ?? '', Location: record.location ?? '' } : {}),
      Date: record.date,
      ...Object.fromEntries(registerFields.map((field) => [field.label, record.meta?.[field.key] ?? ''])),
      Description: record.description ?? '',
    })))
    toast.success(`Exported ${rows.length} record${rows.length === 1 ? '' : 's'}`, `Excel-compatible file with ${registerFields.length} ${item.label} detail field${registerFields.length === 1 ? '' : 's'}.`)
  }, [activeProject?.name, item.key, item.label, registerFields, toast, type])

  const applyView = (view: SavedView) => {
    setSearch(view.search)
    setStatus(view.status)
    setPriority(view.priority)
  }

  const saveView = () => {
    const name = viewName.trim()
    if (!name) return
    setSavedViews((current) => [...current.filter((view) => view.name !== name), { id: `${Date.now()}`, name, search, status: effectiveStatus, priority }])
    setViewName('')
    setSaveViewOpen(false)
    toast.success(`View “${name}” saved`, 'Apply it any time from Saved views.')
  }

  const resetFilters = () => { setSearch(''); setStatus('all'); setPriority('all') }
  const hasFilters = Boolean(search.trim()) || effectiveStatus !== 'all' || priority !== 'all'

  const bulkCopy = async (rows: RecordRow[]) => {
    const ok = await copy(rows.map((record) => record.code).join(', '), 'references')
    if (ok) toast.success(`${rows.length} reference${rows.length === 1 ? '' : 's'} copied`, 'Paste into email, WhatsApp or a handover note.')
  }

  const commonAction = (rows: RecordRow[]) => {
    if (!rows.length) return null
    const candidates = (rows[0].workflowActions ?? []).filter((action) => action.evidence.length === 0 && !action.reason && !action.needs?.length)
    return candidates.find((action) => rows.every((row) => (row.workflowActions ?? []).some((candidate) => candidate.action === action.action && candidate.to === action.to))) ?? null
  }

  const runBulkAction = async (rows: RecordRow[], clear: () => void) => {
    const action = commonAction(rows)
    if (!action) return
    setBulkBusy(true)
    let ok = 0
    let failed = 0
    for (const row of rows) {
      try {
        await transitionRecord(row.id, { action: action.action, expectedVersion: row.version })
        ok += 1
      } catch { failed += 1 }
    }
    setBulkBusy(false)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['records'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['audit'] }),
    ])
    clear()
    if (ok) toast.success(`${humanizeAction(action.action)} applied to ${ok} record${ok === 1 ? '' : 's'}`, failed ? `${failed} record${failed === 1 ? '' : 's'} could not be moved — check their workflow state.` : 'All selected records moved to the next state.')
    else toast.error('Bulk action could not be applied', 'The selected records changed since they were loaded. Refresh and try again.')
  }

  const columns = useMemo<LegacyColumnDef<RecordRow, any>[]>(() => [
    {
      accessorKey: 'code', header: 'Reference', size: 112,
      cell: ({ row }) => <span className="font-mono text-[11px] font-bold text-gold">{row.original.code}</span>,
    },
    {
      accessorKey: 'name', header: register?.nameLabel ?? nameLabels[type] ?? 'Title',
      cell: ({ row }) => {
        const detail = type === 'permit'
          ? [row.original.trade, row.original.location].filter(Boolean).join(' · ')
          : (() => {
              const field = registerFields.find((candidate) => {
                const value = row.original.meta?.[candidate.key]
                return value !== undefined && value !== null && String(value).trim() !== ''
              })
              return field ? `${field.label}: ${String(row.original.meta?.[field.key])}` : ''
            })()
        return (
          <div className="min-w-0 max-w-[340px]">
            <div className="truncate text-[12.5px] font-semibold text-ink">{row.original.name}</div>
            {detail && <div className="mt-0.5 truncate text-[10.5px] text-ink-3">{detail}</div>}
          </div>
        )
      },
    },
    {
      accessorKey: 'status', header: 'Status', size: 132,
      cell: ({ row }) => <Badge tone={statusTone(row.original.status)} dot>{row.original.status}</Badge>,
    },
    {
      accessorKey: 'priority', header: 'Priority', size: 88,
      cell: ({ row }) => <Badge tone={priorityTone(row.original.priority)}>{row.original.priority ?? 'Medium'}</Badge>,
    },
    {
      accessorKey: 'owner', header: register?.ownerLabel ?? ownerLabels[type] ?? 'Owner', size: 130,
      cell: ({ row }) => <span className="block max-w-[130px] truncate text-[12px] text-ink-2">{row.original.owner}</span>,
    },
    {
      accessorKey: 'date', header: register?.dateLabel ?? dateLabels[type] ?? 'Due date', size: 112,
      cell: ({ row }) => {
        const overdue = isOverdue(row.original.date, row.original.status)
        return <span className={cn('whitespace-nowrap font-mono text-[11px]', overdue ? 'font-bold text-critical' : 'text-ink-2')} title={overdue ? 'Past due and not closed' : undefined}>{formatDate(row.original.date)}{overdue ? ' · overdue' : ''}</span>
      },
    },
    {
      id: 'actions', header: 'Actions', enableSorting: false, size: 54,
      meta: { align: 'right', label: 'Actions' },
      cell: ({ row }) => <RowActions record={row.original} onView={() => openRecord({ id: row.original.id, type: row.original.type, module: row.original.module })} onEdit={() => (row.original.type === 'permit' ? openRecord({ id: row.original.id, type: 'permit', module: row.original.module }) : setEditRecord(row.original))} />,
    },
  ], [openRecord, register, registerFields, type])

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={groupEyebrows[item.group] ?? 'Workspace'}
        title={item.label}
        description={item.description}
        actions={
          <>
            <IconButton label="Refresh records" onClick={() => { void recordsQuery.refetch() }} className="border border-line bg-surface"><RefreshCw size={15} className={cn(recordsQuery.isFetching && 'animate-spin')} /></IconButton>
            {createConfig && (
              <Button variant="primary" size="sm" icon={<Plus size={15} strokeWidth={2.4} />} disabled={readOnlyScope} onClick={() => { if (readOnlyScope) { toast.toast({ title: 'Select a specific project first', description: 'Portfolio scope is read-only.', variant: 'warning' }); return } setEditRecord(null); setFormOpen(true) }}>
                {createConfig.label}
              </Button>
            )}
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <StatPill label="Total records" value={stats.total} tone="gold" />
        {stats.top.map(([label, count]) => <StatPill key={label} label={label} value={count} tone={statusTone(label) === 'critical' ? 'critical' : statusTone(label) === 'success' ? 'success' : statusTone(label) === 'warning' ? 'warning' : 'neutral'} />)}
        {readOnlyScope && <span className="rounded-full border border-warning/25 bg-warning-soft px-3 py-1 text-[10.5px] font-bold text-warning">Portfolio scope · read-only</span>}
      </div>

      <DataTable<RecordRow>
        tableId={`records-${item.key}`}
        data={filteredByStatus}
        columns={columns}
        getRowId={(row) => row.id}
        search={search}
        onSearchChange={setSearch}
        loading={recordsQuery.isLoading}
        searchPlaceholder={`Search ${item.label.toLowerCase()} by title, reference, owner…`}
        onRowClick={(row) => openRecord({ id: row.id, type: row.type, module: row.module })}
        onExport={exportRows}
        exportLabel="Export"
        filters={
          <>
            <select value={effectiveStatus} onChange={(event) => setStatus(event.target.value)} className="field h-9 min-h-0 w-auto max-w-[150px] text-[12px] font-semibold" aria-label="Filter by status">
              <option value="all">All statuses</option>
              {statusOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
            <select value={priority} onChange={(event) => setPriority(event.target.value)} className="field h-9 min-h-0 w-auto max-w-[130px] text-[12px] font-semibold" aria-label="Filter by priority">
              <option value="all">Any priority</option>
              <option value="Critical">Critical</option><option value="High">High</option><option value="Medium">Medium</option><option value="Low">Low</option>
            </select>
            {hasFilters && <Button variant="ghost" size="sm" icon={<RotateCcw size={13} />} onClick={resetFilters} className="px-2">Reset</Button>}
          </>
        }
        toolbarActions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" icon={<Bookmark size={14} />} className="px-2"><span className="hidden lg:inline">Views</span>{savedViews.length > 0 && <span className="rounded-md bg-gold-soft px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-gold">{savedViews.length}</span>}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-[240px]">
                <DropdownMenuLabel>Saved views · {item.label}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={resetFilters}><RotateCcw size={13} />Default view (all records)</DropdownMenuItem>
                {savedViews.map((view) => (
                  <div key={view.id} className="group flex items-center">
                    <DropdownMenuItem onSelect={() => applyView(view)} className="flex-1"><Bookmark size={13} className="text-gold" /><span className="flex-1 truncate">{view.name}</span></DropdownMenuItem>
                    <button type="button" onClick={() => setSavedViews((current) => current.filter((entry) => entry.id !== view.id))} className="grid size-7 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-critical-soft hover:text-critical" aria-label={`Delete saved view ${view.name}`}><Trash2 size={12} /></button>
                  </div>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!hasFilters} onSelect={() => { setViewName(''); setSaveViewOpen(true) }}><BookmarkPlus size={13} />Save current filters as view…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        bulkActions={(rows, clear) => {
          const action = commonAction(rows)
          return (
            <>
              <Button size="xs" variant="secondary" icon={<ClipboardCopy size={12} />} onClick={() => void bulkCopy(rows)}>{copied === 'references' ? 'Copied' : 'Copy references'}</Button>
              <Button size="xs" variant="secondary" icon={<Download size={12} />} onClick={() => exportRows(rows)}>Export selected</Button>
              {action && (
                <Button size="xs" variant="primary" icon={<WorkflowIcon size={12} />} loading={bulkBusy} onClick={() => void runBulkAction(rows, clear)}>
                  {humanizeAction(action.action)} → {action.to}
                </Button>
              )}
            </>
          )
        }}
        emptyTitle={hasFilters ? `No ${item.label.toLowerCase()} match these filters` : `No ${item.label.toLowerCase()} in this project yet`}
        emptyDescription={hasFilters ? 'Adjust the search, status or priority filters, reset to show everything, or save this combination as a view.' : `Create the first record for ${activeProject?.name ?? 'this project'}${createConfig ? ` using “${createConfig.label}”` : ''}.`}
        emptyAction={hasFilters ? <Button size="sm" variant="secondary" icon={<RotateCcw size={13} />} onClick={resetFilters}>Reset filters</Button> : createConfig ? <Button size="sm" variant="primary" icon={<Plus size={14} />} disabled={readOnlyScope} onClick={() => { setEditRecord(null); setFormOpen(true) }}>{createConfig.label}</Button> : undefined}
      />

      {recordsQuery.isError && (
        <div className="rounded-xl border border-critical/25 bg-critical-soft px-4 py-3 text-[12px] text-critical" role="alert">
          Could not load records: {(recordsQuery.error as Error).message}
        </div>
      )}

      {formOpen && createConfig && (
        <RecordFormDialog open={formOpen} onClose={() => setFormOpen(false)} mode="create" config={createConfig} onSaved={(record) => { if (record.type === 'permit') openRecord({ id: record.id, type: 'permit', module: record.module }) }} />
      )}
      {editRecord && (
        <RecordFormDialog open={Boolean(editRecord)} onClose={() => setEditRecord(null)} mode="edit" record={editRecord} onSaved={() => setEditRecord(null)} />
      )}

      <Dialog open={saveViewOpen} onOpenChange={setSaveViewOpen}>
        <DialogContent variant="center" className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save current view</DialogTitle>
            <DialogDescription>Store the current search, status and priority filters for {item.label}. Views are saved on this device.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="view-name" className="label">View name</label>
            <input id="view-name" value={viewName} onChange={(event) => setViewName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveView() } }} className="field" placeholder={`e.g. Critical & overdue ${item.label.toLowerCase()}`} autoFocus maxLength={40} />
            <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px] text-ink-2">
              <span className="rounded-md border border-line bg-surface-2 px-2 py-1">Search: <span className="font-semibold text-ink">{search.trim() || 'none'}</span></span>
              <span className="rounded-md border border-line bg-surface-2 px-2 py-1">Status: <span className="font-semibold text-ink">{effectiveStatus === 'all' ? 'Any' : effectiveStatus}</span></span>
              <span className="rounded-md border border-line bg-surface-2 px-2 py-1">Priority: <span className="font-semibold text-ink">{priority === 'all' ? 'Any' : priority}</span></span>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setSaveViewOpen(false)}>Cancel</Button>
            <Button variant="primary" size="sm" disabled={!viewName.trim()} onClick={saveView} icon={<BookmarkPlus size={13} />}>Save view</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  )
}

function RowActions({ record, onView, onEdit }: { record: RecordRow; onView: () => void; onEdit: () => void }) {
  const toast = useToast()
  const [, copy] = useCopyToClipboard()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" onClick={(event) => event.stopPropagation()} className="grid size-8 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink" aria-label={`Actions for ${record.code}`}>
          <MoreHorizontal size={16} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        <DropdownMenuLabel>{record.code}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={onView}><Eye size={13} />View details &amp; history</DropdownMenuItem>
        <DropdownMenuItem onSelect={onEdit}><Pencil size={13} />Edit record</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { void copy(record.code, 'ref').then((ok) => { if (ok) toast.success('Reference copied', record.code) }) }}><ClipboardCopy size={13} />Copy reference</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
