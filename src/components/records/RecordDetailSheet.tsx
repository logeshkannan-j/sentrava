import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, Clock3, History, Info, Minus, Pencil, ShieldCheck, Workflow, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useApp } from '../../lib/app-context'
import { getRecord, getRecordWorkflow, getWorkflowHistory } from '../../lib/api'
import { asChecklist, displayScalar, fieldLabel, humanizeKey, isSensitiveField } from '../../lib/record-display'
import { recordTypeLabel } from '../../lib/record-meta'
import { registerFieldsForType } from '../../lib/registers'
import type { RecordRow, WorkflowAction } from '../../lib/types'
import { cn, evidenceLabel, formatDate, formatDateTime, formatRelative, humanizeAction, priorityTone, roleLabel, statusTone } from '../../lib/utils'
import type { WorkflowStepAction } from '../../lib/workflow-types'
import { Badge, Button, IconButton } from '../ui/primitives'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { DetailGrid, Tabs } from '../ui/tabs'
import { EmptyState, ErrorState, Skeleton } from '../ui/states'
import { RecordFormDialog } from './RecordFormDialog'
import { WorkflowHistoryList, WorkflowPanel } from './WorkflowPanel'
import { WorkflowStepDialog } from './WorkflowStepDialog'
import { WorkflowTransitionDialog } from './WorkflowTransitionDialog'
import { WorkerPhotoSection } from '../idcards/PersonPhoto'

/** One record detail: dates in the app format, IDs masked, lists and checklists as readable rows instead of raw data. */
function MetaValue({ type, fieldKey, value, meta, depth = 0 }: { type: string; fieldKey: string; value: unknown; meta: Record<string, unknown>; depth?: number }): ReactNode {
  const fieldType = registerFieldsForType(type).find((field) => field.key === fieldKey)?.type
  if (Array.isArray(value)) {
    if (!value.length) return '—'
    if (value.every((item) => item === null || typeof item !== 'object')) return value.map((item) => displayScalar(item)).join(', ')
    const checklist = asChecklist(value)
    if (checklist) {
      return (
        <ul className="space-y-1">
          {checklist.map((entry, index) => (
            <li key={`${entry.label}-${index}`} className="flex items-start gap-1.5">
              <span className={cn('mt-[2px] grid size-4 shrink-0 place-items-center rounded-full', entry.state === 'yes' ? 'bg-success-soft text-success' : entry.state === 'no' ? 'bg-critical-soft text-critical' : 'bg-surface-3 text-ink-3')} aria-hidden>
                {entry.state === 'yes' ? <Check size={10} strokeWidth={3} /> : entry.state === 'no' ? <X size={10} strokeWidth={3} /> : <Minus size={10} />}
              </span>
              <span><span className="sr-only">{entry.state === 'yes' ? 'Yes: ' : entry.state === 'no' ? 'No: ' : ''}</span>{entry.label}{entry.note && <span className="text-ink-3"> — {entry.note}</span>}</span>
            </li>
          ))}
        </ul>
      )
    }
    return (
      <div className="space-y-1.5">
        {value.map((item, index) => <MetaValue key={index} type={type} fieldKey={fieldKey} value={item} meta={meta} depth={depth + 1} />)}
      </div>
    )
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== '' && item !== null && item !== undefined)
    if (!entries.length) return '—'
    if (depth > 2) return entries.map(([key, item]) => `${humanizeKey(key)}: ${typeof item === 'object' ? '…' : displayScalar(item)}`).join(' · ')
    return (
      <dl className="space-y-1 rounded-lg border border-line-soft bg-surface px-2.5 py-1.5">
        {entries.map(([key, item]) => (
          <div key={key} className="flex flex-wrap gap-x-1.5">
            <dt className="text-[10.5px] font-bold text-ink-2">{humanizeKey(key)}:</dt>
            <dd className="text-[11.5px]"><MetaValue type={type} fieldKey={key} value={item} meta={value as Record<string, unknown>} depth={depth + 1} /></dd>
          </div>
        ))}
      </dl>
    )
  }
  return displayScalar(value, { type: fieldType, sensitive: isSensitiveField(fieldKey, meta) })
}

export function RecordDetailSheet({ recordId, open, onClose }: { recordId: string; open: boolean; onClose: () => void }) {
  const { projectId, projects } = useApp()
  const [tab, setTab] = useState('overview')
  const [editOpen, setEditOpen] = useState(false)
  const [pendingAction, setPendingAction] = useState<WorkflowAction | null>(null)
  const [pendingStep, setPendingStep] = useState<WorkflowStepAction | null>(null)

  const recordQuery = useQuery({
    queryKey: ['record', recordId, projectId],
    queryFn: ({ signal }) => getRecord(recordId, signal),
    enabled: open && Boolean(recordId),
  })
  const record = recordQuery.data?.record
  const historyQuery = useQuery({
    queryKey: ['record-history', recordId, projectId],
    queryFn: ({ signal }) => getWorkflowHistory(recordId, signal),
    enabled: open && Boolean(recordId),
  })
  const events = historyQuery.data?.events ?? []
  const workflowQuery = useQuery({
    queryKey: ['record', recordId, projectId, 'workflow'],
    queryFn: ({ signal }) => getRecordWorkflow(recordId, signal),
    enabled: open && Boolean(recordId),
  })
  const workflow = workflowQuery.data?.workflow
  const readOnly = projectId === 'all'
  const project = projects.find((item) => item.id === record?.projectId)

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
        <DialogContent variant="sheet" hideClose className="flex max-w-[580px] flex-col gap-0 p-0" aria-describedby="record-detail-desc">
          {recordQuery.isLoading ? (
            <div className="p-6">
              <div className="flex items-center justify-between"><Skeleton className="h-4 w-24" /><Skeleton className="size-8 rounded-lg" /></div>
              <Skeleton className="mt-5 h-6 w-3/4" />
              <Skeleton className="mt-3 h-3 w-1/2" />
              <div className="mt-8 grid grid-cols-2 gap-4">{[...Array(8)].map((_, index) => <div key={index}><Skeleton className="h-2.5 w-16" /><Skeleton className="mt-2 h-4 w-28" /></div>)}</div>
            </div>
          ) : recordQuery.isError || !record ? (
            <div className="p-6">
              <div className="flex justify-end"><IconButton label="Close record" onClick={onClose}><X size={17} /></IconButton></div>
              <ErrorState message={recordQuery.isError ? (recordQuery.error as Error).message : 'This record is not available in the selected project scope.'} onRetry={() => recordQuery.refetch()} />
            </div>
          ) : (
            <RecordBody
              record={record} events={events} eventsLoading={historyQuery.isLoading} projectName={project?.name ?? record.projectId}
              tab={tab} setTab={setTab} readOnly={readOnly} onClose={onClose}
              onEdit={() => setEditOpen(true)} onAction={(action) => setPendingAction(action)}
              workflowPanel={(
                <WorkflowPanel
                  workflow={workflow} loading={workflowQuery.isLoading} error={workflowQuery.error as Error | null} onRetry={() => workflowQuery.refetch()}
                  readOnly={readOnly} onStepAction={(action) => setPendingStep(action)} onBuiltinAction={(action) => setPendingAction(action)}
                />
              )}
              workflowHistory={workflow ? <WorkflowHistoryList items={workflow.history} /> : null}
              nextStepCount={workflow ? workflow.actions.filter((action) => action.allowed).length : undefined}
            />
          )}
        </DialogContent>
      </Dialog>
      {record && editOpen && (
        <RecordFormDialog open={editOpen} onClose={() => setEditOpen(false)} mode="edit" record={record} />
      )}
      {record && (
        <WorkflowTransitionDialog
          open={Boolean(pendingAction)} onClose={() => setPendingAction(null)} record={record} action={pendingAction}
          onDone={() => { setTab('history') }}
        />
      )}
      {record && (
        <WorkflowStepDialog
          open={Boolean(pendingStep)} onClose={() => setPendingStep(null)} record={record} action={pendingStep}
          currentLabel={workflow?.current?.label ?? record.status}
          procedure={workflow?.steps.find((step) => step.status === 'current')?.procedure}
        />
      )}
    </>
  )
}

function RecordBody({ record, events, eventsLoading, projectName, tab, setTab, readOnly, onClose, onEdit, onAction, workflowPanel, workflowHistory, nextStepCount }: {
  record: RecordRow
  events: Array<{ id: string; action: string; fromStatus: string; toStatus: string; actorId: string; actorRole: string; reason: string; evidence: Record<string, unknown>; createdAt: string }>
  eventsLoading: boolean
  projectName: string
  tab: string
  setTab: (tab: string) => void
  readOnly: boolean
  onClose: () => void
  onEdit: () => void
  onAction: (action: WorkflowAction) => void
  workflowPanel?: ReactNode
  workflowHistory?: ReactNode
  nextStepCount?: number
}) {
  const metaEntries = Object.entries(record.meta ?? {}).filter(([key, value]) => key !== 'photoDataUrl' && value !== '' && value !== null && value !== undefined)
  const actions = record.workflowActions ?? []

  return (
    <>
      <DialogHeader className="sticky top-0 z-10 shrink-0 border-b border-line bg-surface px-5 pb-3.5 pt-4 pr-14 sm:px-6">
        <button type="button" onClick={onClose} className="absolute right-4 top-4 grid size-8 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink" aria-label="Close record"><X size={17} /></button>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] font-bold text-gold">{record.code}</span>
          <Badge tone={statusTone(record.status)} dot>{record.status}</Badge>
          {record.priority && <Badge tone={priorityTone(record.priority)}>{record.priority}</Badge>}
        </div>
        <DialogTitle className="mt-1 text-[19px] leading-snug">{record.name}</DialogTitle>
        <DialogDescription id="record-detail-desc">{recordTypeLabel(record.type)} · {projectName} · v{record.version}</DialogDescription>
        <div className="mt-3">
          <Tabs
            size="sm"
            value={tab}
            onValueChange={setTab}
            className="w-fit"
            tabs={[
              { id: 'overview', label: 'Overview', icon: <Info size={12} /> },
              { id: 'workflow', label: 'Workflow', icon: <Workflow size={12} />, count: nextStepCount ?? actions.length },
              { id: 'history', label: 'History', icon: <History size={12} />, count: events.length },
            ]}
          />
        </div>
      </DialogHeader>

      <div className="muted-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
        {tab === 'overview' && (
          <div className="space-y-5">
            {readOnly && <div className="rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[11.5px] leading-relaxed text-warning">Portfolio scope is read-only. Select a specific project to edit this record or run workflow actions.</div>}
            {record.type === 'worker' && <WorkerPhotoSection workerId={record.id} name={record.name} code={record.code} projectId={record.projectId} />}
            {record.description && (
              <div>
                <div className="eyebrow mb-1.5">Description</div>
                <p className="rounded-xl border border-line-soft bg-surface-2/60 px-3.5 py-3 text-[12.5px] leading-relaxed text-ink">{record.description}</p>
              </div>
            )}
            <DetailGrid
              columns={2}
              items={[
                { label: 'Module', value: record.module },
                { label: 'Record type', value: recordTypeLabel(record.type) },
                { label: 'Owner / responsible', value: record.owner },
                ...(record.trade ? [{ label: 'Trade / discipline', value: record.trade }] : []),
                ...(record.location ? [{ label: 'Location', value: record.location }] : []),
                { label: 'Due / effective date', value: <span className="font-mono text-[12px]">{formatDate(record.date)}</span> },
                { label: 'Created', value: formatDateTime(record.createdAt) },
                { label: 'Last updated', value: record.updatedAt ? formatDateTime(record.updatedAt) : '—' },
              ]}
            />
            {metaEntries.length > 0 && (
              <div>
                <div className="eyebrow mb-2">Record details</div>
                <div className="overflow-hidden rounded-xl border border-line-soft">
                  <dl className="divide-y divide-line-soft">
                    {metaEntries.map(([key, value]) => (
                      <div key={key} className="grid grid-cols-[40%_60%] gap-3 bg-surface-2/40 px-3.5 py-2.5">
                        <dt className="text-[11px] font-bold text-ink-2">{fieldLabel(record.type, key)}</dt>
                        <dd className="break-words text-[12px] font-medium text-ink"><MetaValue type={record.type} fieldKey={key} value={value} meta={record.meta ?? {}} /></dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            )}
            <div className="flex items-start gap-2 rounded-xl border border-line-soft bg-surface-2/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-3">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-success" />
              <span>The status only changes through the workflow steps, and every step is kept in the history with who did it and when.</span>
            </div>
          </div>
        )}

        {tab === 'workflow' && workflowPanel}

        {tab === 'workflow' && !workflowPanel && (
          <div className="space-y-3">
            <p className="text-[12px] leading-relaxed text-ink-2">The next steps depend on where this record is in its workflow and on your role.</p>
            {actions.length === 0 ? (
              <EmptyState
                icon={<Workflow size={21} />}
                title={readOnly ? 'Switch to a project to act' : 'No workflow actions available'}
                description={readOnly ? 'Workflow transitions need a specific project context.' : `“${record.status}” is not a state that your role can move forward${record.status === 'Expiring' ? '. Expiring permits are closed or extended by a safety manager from the Active state — use Edit to update details, or raise a fresh permit.' : '. Another role or a different state is required for the next step.'}`}
                className="rounded-xl border border-line-soft bg-surface-2/40"
              />
            ) : (
              actions.map((action) => (
                <div key={action.action} className="surface-flat flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-bold text-ink">{humanizeAction(action.action)}</span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-ink-2">{record.status}<ArrowRight size={10} className="text-gold" />{action.to}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {action.evidence.map((key) => <span key={key} className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[9.5px] font-semibold text-ink-2">✓ {evidenceLabel(key)}</span>)}
                      {action.reason && <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-[9.5px] font-semibold text-warning">Reason required</span>}
                    </div>
                  </div>
                  <Button size="sm" variant="primary" disabled={readOnly} onClick={() => onAction(action)} className="shrink-0">Run action</Button>
                </div>
              ))
            )}
            {events.length > 0 && (
              <div className="pt-2">
                <div className="eyebrow mb-2">Latest transition</div>
                <EventRow event={events[0]} latest />
              </div>
            )}
          </div>
        )}

        {tab === 'history' && workflowHistory}

        {tab === 'history' && !workflowHistory && (
          <div>
            {eventsLoading ? (
              <div className="space-y-3">{[...Array(4)].map((_, index) => <div key={index} className="surface-flat p-4"><Skeleton className="h-3 w-32" /><Skeleton className="mt-2 h-2.5 w-48" /><Skeleton className="mt-2 h-2.5 w-full" /></div>)}</div>
            ) : events.length === 0 ? (
              <EmptyState icon={<Clock3 size={21} />} title="No workflow history yet" description="This record has not been through a workflow transition. Changes made through Edit are captured in the audit log." className="rounded-xl border border-line-soft bg-surface-2/40" />
            ) : (
              <ol className="relative space-y-3 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-line">
                {events.map((event) => <li key={event.id} className="relative"><EventRow event={event} latest={event.id === events[0].id} /></li>)}
              </ol>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2/60 px-5 py-3.5 sm:px-6">
        <span className="text-[10.5px] text-ink-3">Version {record.version} · {record.code}</span>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
          <Button variant="primary" size="sm" icon={<Pencil size={13} />} onClick={onEdit} disabled={readOnly}>Edit record</Button>
        </div>
      </div>
    </>
  )
}

function EventRow({ event, latest = false }: { event: { id: string; action: string; fromStatus: string; toStatus: string; actorId: string; actorRole: string; reason: string; evidence: Record<string, unknown>; createdAt: string }; latest?: boolean }) {
  const evidenceEntries = Object.entries(event.evidence ?? {})
  return (
    <div className={cn('relative rounded-xl border bg-surface p-3.5', latest ? 'border-gold-bright/30' : 'border-line-soft')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn('grid size-[18px] place-items-center rounded-full', latest ? 'bg-gold-bright text-[#101827]' : 'bg-surface-3 text-ink-2')}><History size={10} /></span>
          <span className="text-[12px] font-bold text-ink">{humanizeAction(event.action)}</span>
          <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-ink-2">
            <Badge tone={statusTone(event.fromStatus)} className="!px-1.5 !py-0 !text-[9.5px]">{event.fromStatus}</Badge>
            <ArrowRight size={10} className="text-gold" />
            <Badge tone={statusTone(event.toStatus)} className="!px-1.5 !py-0 !text-[9.5px]">{event.toStatus}</Badge>
          </span>
        </div>
        <span className="text-[10px] font-medium text-ink-3" title={formatDateTime(event.createdAt)}>{formatRelative(event.createdAt)}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-2">
        <span className="font-semibold text-ink">{event.actorId}</span>
        <span className="text-ink-3">·</span>
        <span>{roleLabel(event.actorRole)}</span>
        <span className="text-ink-3">·</span>
        <span className="font-mono text-[10px]">{formatDateTime(event.createdAt)}</span>
      </div>
      {event.reason && <p className="mt-2 rounded-lg border border-line-soft bg-surface-2/60 px-2.5 py-2 text-[11.5px] leading-relaxed text-ink-2">{event.reason}</p>}
      {evidenceEntries.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {evidenceEntries.map(([key, value]) => (
            <span key={key} className={cn('rounded-md px-1.5 py-0.5 text-[9.5px] font-semibold', value ? 'bg-success-soft text-success' : 'bg-surface-3 text-ink-3')}>
              {key === 'workerCode' ? `Worker ${String(value)}` : evidenceLabel(key)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
