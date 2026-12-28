import { useQuery } from '@tanstack/react-query'
import { Pencil, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useApp } from '../../lib/app-context'
import { getRecord, getRecordWorkflow } from '../../lib/api'
import { asChecklist, displayScalar, fieldLabel, humanizeKey, isSensitiveField } from '../../lib/record-display'
import { recordTypeLabel } from '../../lib/record-meta'
import { registerDefinition, registerFieldsForType } from '../../lib/registers'
import type { RecordRow, WorkflowAction } from '../../lib/types'
import { cn, formatDate, formatDateTime, isOverdue, priorityTone, statusTone } from '../../lib/utils'
import type { RecordWorkflow, WorkflowStepAction } from '../../lib/workflow-types'
import { Badge, Button, IconButton, SignMark } from '../ui/primitives'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog'
import { DropdownMenuItem, MoreMenu } from '../ui/menu'
import { DetailGrid, Tabs } from '../ui/tabs'
import { ErrorState, InlineAlert, Skeleton } from '../ui/states'
import { RecordFormDialog } from './RecordFormDialog'
import { WorkflowHistoryList, WorkflowPanel } from './WorkflowPanel'
import { WorkflowStepDialog } from './WorkflowStepDialog'
import { WorkflowTransitionDialog } from './WorkflowTransitionDialog'
import { WorkerPhotoSection } from '../idcards/PersonPhoto'
import { requestWorkerReview } from '../../lib/worker-review'

/** "A, B or C": the roles that may do a step. */
const anyOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0] ?? '')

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
            <li key={`${entry.label}-${index}`} className="flex items-start gap-2">
              <SignMark tone={entry.state === 'yes' ? 'success' : entry.state === 'no' ? 'critical' : 'neutral'} size={12} className="mt-1.5" />
              <span><span className="sr-only">{entry.state === 'yes' ? 'Yes: ' : entry.state === 'no' ? 'No: ' : ''}</span>{entry.label}{entry.note && <span className="text-ink-3">, {entry.note}</span>}</span>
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
    if (depth > 2) return entries.map(([key, item]) => `${humanizeKey(key)}: ${typeof item === 'object' ? '…' : displayScalar(item)}`).join(', ')
    return (
      <dl className="space-y-1 border-l-2 border-line pl-3">
        {entries.map(([key, item]) => (
          <div key={key} className="flex flex-wrap gap-x-1.5">
            <dt className="text-meta font-semibold text-ink-2">{humanizeKey(key)}:</dt>
            <dd className="text-label"><MetaValue type={type} fieldKey={key} value={item} meta={value as Record<string, unknown>} depth={depth + 1} /></dd>
          </div>
        ))}
      </dl>
    )
  }
  return displayScalar(value, { type: fieldType, sensitive: isSensitiveField(fieldKey, meta) })
}

/** A workflow step that keeps its own dialog (worker and gate pass) in the shape that dialog takes. */
const asBuiltin = (action: WorkflowStepAction): WorkflowAction => ({ action: action.action, to: action.to, evidence: action.evidence.map((item) => item.key), reason: action.reason })

export function RecordDetailSheet({ recordId, open, onClose }: { recordId: string; open: boolean; onClose: () => void }) {
  const { projectId, projects, navigate } = useApp()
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
  const workflowQuery = useQuery({
    queryKey: ['record', recordId, projectId, 'workflow'],
    queryFn: ({ signal }) => getRecordWorkflow(recordId, signal),
    enabled: open && Boolean(recordId),
  })
  const workflow = workflowQuery.data?.workflow
  const readOnly = projectId === 'all'
  const project = projects.find((item) => item.id === record?.projectId)
  const runStep = (action: WorkflowStepAction) => {
    // Accepting or rejecting a worker happens in ID cards, with the photo, the ID and the registration ticks in view.
    if (record?.type === 'worker' && (action.action === 'verify_worker' || action.action === 'reject_worker')) {
      requestWorkerReview(record.id)
      onClose()
      navigate('id-cards')
      return
    }
    if (action.kind === 'builtin') setPendingAction(asBuiltin(action)); else setPendingStep(action)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
        <DialogContent variant="sheet" hideClose className="flex max-w-[580px] flex-col gap-0 p-0" aria-describedby={undefined}>
          {recordQuery.isPending ? (
            <div className="p-6" aria-busy="true">
              <DialogTitle className="sr-only">Loading the record</DialogTitle>
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="mt-3 h-3 w-1/2" />
              <div className="mt-8 grid grid-cols-2 gap-4">{[...Array(6)].map((_, index) => <div key={index}><Skeleton className="h-2.5 w-16" /><Skeleton className="mt-2 h-4 w-28" /></div>)}</div>
            </div>
          ) : recordQuery.isError || !record ? (
            <div className="p-6">
              <DialogTitle className="sr-only">Record</DialogTitle>
              <div className="flex justify-end"><IconButton label="Close" onClick={onClose}><X size={18} /></IconButton></div>
              <ErrorState message={recordQuery.isError ? (recordQuery.error as Error).message : 'This record is not in the project you have chosen.'} onRetry={() => recordQuery.refetch()} />
            </div>
          ) : (
            <RecordBody
              record={record} projectName={readOnly ? project?.name ?? record.projectId : ''}
              workflow={workflow} workflowLoading={workflowQuery.isPending} workflowError={workflowQuery.error as Error | null} onRetryWorkflow={() => { void workflowQuery.refetch() }}
              tab={tab} setTab={setTab} readOnly={readOnly} onClose={onClose} onEdit={() => setEditOpen(true)} onRun={runStep}
            />
          )}
        </DialogContent>
      </Dialog>
      {record && editOpen && (
        <RecordFormDialog open={editOpen} onClose={() => setEditOpen(false)} mode="edit" record={record} />
      )}
      {record && (
        <WorkflowTransitionDialog open={Boolean(pendingAction)} onClose={() => setPendingAction(null)} record={record} action={pendingAction} />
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

function RecordBody({ record, projectName, workflow, workflowLoading, workflowError, onRetryWorkflow, tab, setTab, readOnly, onClose, onEdit, onRun }: {
  record: RecordRow
  /** Shown only when all projects are on screen together. */
  projectName: string
  workflow?: RecordWorkflow
  workflowLoading: boolean
  workflowError: Error | null
  onRetryWorkflow: () => void
  tab: string
  setTab: (tab: string) => void
  readOnly: boolean
  onClose: () => void
  onEdit: () => void
  onRun: (action: WorkflowStepAction) => void
}) {
  const register = registerDefinition(record.type)
  const overdue = isOverdue(record.date, record.status)
  const meta = record.meta ?? {}
  // The register's own fields first, in the order of its form; anything else kept on the record after them.
  const fieldOrder = registerFieldsForType(record.type).map((field) => field.key)
  const metaEntries = Object.entries(meta)
    .filter(([key, value]) => key !== 'photoDataUrl' && value !== '' && value !== null && value !== undefined)
    .sort(([a], [b]) => (fieldOrder.indexOf(a) + 1 || 999) - (fieldOrder.indexOf(b) + 1 || 999))
  const isLong = (key: string, value: unknown) => typeof value === 'object' || String(value).length > 60 || registerFieldsForType(record.type).find((field) => field.key === key)?.type === 'textarea'

  // The Steps tab shows while the steps load (nearly every record has them) and goes if this record has none.
  const hasSteps = workflowLoading || Boolean(workflowError) || Boolean(workflow?.available)
  const history = workflow?.history ?? []
  const tabs = [
    { id: 'overview', label: 'Overview' },
    ...(hasSteps ? [{ id: 'steps', label: 'Steps' }] : []),
    ...(history.length ? [{ id: 'history', label: 'History', count: history.length }] : []),
  ]
  const shown = tabs.some((item) => item.id === tab) ? tab : 'overview'

  // What can be done next. One step is the blue button; a second sits beside it; any others go into the menu.
  const allowed = readOnly ? [] : (workflow?.actions ?? []).filter((action) => action.allowed)
  const main = allowed.find((action) => action.tone !== 'danger' && action.tone !== 'neutral')
  const rest = allowed.filter((action) => action !== main)
  const waiting = !allowed.length && workflow?.available && !workflow.finished ? (workflow.actions.find((action) => action.tone !== 'danger' && action.tone !== 'neutral') ?? workflow.actions[0]) : undefined

  return (
    <>
      <div className="relative shrink-0 px-5 pt-5 sm:px-6">
        <IconButton label="Close" onClick={onClose} className="absolute right-3 top-3"><X size={18} /></IconButton>
        <DialogTitle className="pr-10 leading-snug">{record.name}</DialogTitle>
        <DialogDescription asChild>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-label text-ink-2">
            <span>{recordTypeLabel(record.type)}</span>
            <span className="tabular text-ink-3">{record.code}</span>
            <Badge tone={statusTone(record.status)} dot>{record.status}</Badge>
            {record.priority && <Badge tone={priorityTone(record.priority)}>{record.priority}</Badge>}
            {projectName && <span>{projectName}</span>}
          </div>
        </DialogDescription>
        {tabs.length > 1
          ? <Tabs value={shown} onValueChange={setTab} className="-mx-2 mt-3" tabs={tabs} />
          : <div className="mt-4 h-px bg-line-soft" />}
      </div>

      <div className="muted-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
        {shown === 'overview' && (
          <div className="space-y-5">
            {readOnly && <InlineAlert tone="warning">All projects are shown, so this record can only be read. Choose one project to change it.</InlineAlert>}
            {record.type === 'worker' && <WorkerPhotoSection workerId={record.id} name={record.name} code={record.code} projectId={record.projectId} />}
            {record.description && <p className="max-w-[70ch] whitespace-pre-line text-body leading-relaxed text-ink">{record.description}</p>}
            <DetailGrid
              columns={2}
              items={[
                { label: register?.ownerLabel ?? 'Owner', value: record.owner || '—' },
                { label: register?.dateLabel ?? 'Date', value: <span className={cn('tabular', overdue && 'font-semibold text-critical')}>{formatDate(record.date)}{overdue ? ', overdue' : ''}</span> },
                ...(record.location ? [{ label: 'Location', value: record.location }] : []),
                ...(record.trade ? [{ label: 'Trade', value: record.trade }] : []),
                ...metaEntries.map(([key, value]) => ({ label: fieldLabel(record.type, key), value: <MetaValue type={record.type} fieldKey={key} value={value} meta={meta} />, wide: isLong(key, value) })),
                { label: 'Created', value: formatDateTime(record.createdAt) },
                ...(record.updatedAt && record.updatedAt !== record.createdAt ? [{ label: 'Last changed', value: formatDateTime(record.updatedAt) }] : []),
              ]}
            />
          </div>
        )}

        {shown === 'steps' && (
          <WorkflowPanel workflow={workflow} loading={workflowLoading} error={workflowError} onRetry={onRetryWorkflow} />
        )}

        {shown === 'history' && <WorkflowHistoryList items={history} />}
      </div>

      {!readOnly && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line-soft px-5 py-3.5 sm:px-6">
          <Button variant="ghost" icon={<Pencil size={15} />} onClick={onEdit} className="-ml-2">Edit</Button>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            {waiting && (
              <p className="min-w-0 text-right text-label leading-snug text-ink-2">
                <span className="font-semibold text-ink">Next: {waiting.label}.</span> {waiting.blocked ?? `Done by ${anyOf(waiting.who) || 'another team'}.`}
              </p>
            )}
            {rest.length > 1 && (
              <MoreMenu label="Other steps" className="border border-line-control">
                {rest.map((action) => <DropdownMenuItem key={action.action} onSelect={() => onRun(action)} className={cn(action.tone === 'danger' && 'text-critical')}>{action.label}</DropdownMenuItem>)}
              </MoreMenu>
            )}
            {rest.length === 1 && <Button variant="secondary" onClick={() => onRun(rest[0])} className={cn(rest[0].tone === 'danger' && 'text-critical')}>{rest[0].label}</Button>}
            {main && <Button variant="primary" onClick={() => onRun(main)}>{main.label}</Button>}
          </div>
        </div>
      )}
    </>
  )
}
