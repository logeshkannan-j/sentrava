import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2, Clock, FileCheck, FileText, FileUp, FileX, History, Paperclip, RefreshCw, RotateCcw, Search,
  Trash2, Upload, UserRound, XCircle,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import {
  ApiError, MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, deleteInductionDocument, fileToBase64, getInductionDocuments, reviewInductionDocument, uploadInductionDocument,
} from '../lib/api'
import type { AttachmentMeta, InductionDocument, InductionReviewStatus, InductionWorkerOption } from '../lib/types'
import { cn, formatBytes, formatDateTime, formatRelative, type Tone } from '../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiCard } from '../components/ui/kpi-card'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import {
  AttachmentRow, ErrorList, FilterChip, SelectField, TextAreaField, TextField, actorRoleLabel, useAttachmentActions, useDebouncedValue,
  formInputClass, formLabelClass,
} from '../components/workforce/shared'

type StatusFilter = 'all' | InductionReviewStatus

const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip'])

function reviewTone(status: InductionReviewStatus): Tone {
  if (status === 'Verified') return 'success'
  if (status === 'Rejected') return 'critical'
  return 'warning'
}

function reviewMark(status: InductionReviewStatus) {
  return <SignMark tone={reviewTone(status)} size={12} className="mt-1" />
}

// ---------- Upload dialog ----------

function UploadDialog({ workers, documentTypes, defaultWorkerId, onClose, onDone }: {
  workers: InductionWorkerOption[]
  documentTypes: string[]
  defaultWorkerId: string
  onClose: () => void
  onDone: (doc: InductionDocument) => void
}) {
  const [workerId, setWorkerId] = useState(defaultWorkerId || workers[0]?.id || '')
  const [documentType, setDocumentType] = useState('ID Proof')
  const [inductionRef, setInductionRef] = useState(() => workers.find((worker) => worker.id === (defaultWorkerId || workers[0]?.id))?.inductionRef ?? '')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const selectedWorker = workers.find((worker) => worker.id === workerId) ?? null

  const onWorkerChange = (value: string) => {
    setWorkerId(value)
    const next = workers.find((worker) => worker.id === value)
    if (next && !inductionRef.trim()) setInductionRef(next.inductionRef)
  }

  const onPickFile = (picked: File | null) => {
    if (!picked) { setFile(null); return }
    const extension = picked.name.includes('.') ? picked.name.split('.').pop()!.toLowerCase() : ''
    const fileIssues: string[] = []
    if (!ALLOWED_EXTENSIONS.has(extension)) fileIssues.push(`${picked.name}: unsupported file type. Upload PDF, image, Office, text, CSV or ZIP files.`)
    if (picked.size === 0) fileIssues.push(`${picked.name} is empty.`)
    if (picked.size > MAX_UPLOAD_BYTES) fileIssues.push(`${picked.name} is ${formatBytes(picked.size)}. The maximum size is 10 MB.`)
    setIssues(fileIssues)
    setFile(fileIssues.length ? null : picked)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (!workerId) clientIssues.push('Select the worker this induction document belongs to.')
    if (!documentTypes.includes(documentType)) clientIssues.push('Choose a document type.')
    if (title.trim().length > 160) clientIssues.push('Title must be 160 characters or fewer.')
    if (notes.trim().length > 600) clientIssues.push('Notes must be 600 characters or fewer.')
    if (!file) clientIssues.push('Choose the file you want to upload (up to 10 MB).')
    if (clientIssues.length || !file) { setIssues(clientIssues); return }
    setSaving(true)
    setIssues([])
    try {
      const dataBase64 = await fileToBase64(file)
      const result = await uploadInductionDocument({
        workerId, documentType, title: title.trim() || undefined, notes: notes.trim() || undefined,
        inductionRef: inductionRef.trim() || undefined, fileName: file.name, dataBase64, label: documentType,
      })
      onDone(result.document)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  if (workers.length === 0) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload induction document</DialogTitle>
            <DialogDescription>No workers are registered in the selected project yet.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <InlineAlert tone="info" title="Register the worker first">Induction documents are attached to a worker record. Add workers in Worker Registration, then return here to upload their ID proof, police verification, medical fitness or training certificates.</InlineAlert>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="wide">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Upload induction document</DialogTitle>
            <DialogDescription>
              Choose the worker and document type, then attach the file. Your name, role and the upload time are stamped automatically. The document starts as “Pending review” for the HR and safety team to check.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block min-w-0">
                <span className={formLabelClass}>Worker<span className="ml-0.5 text-critical">*</span></span>
                <select value={workerId} onChange={(event) => onWorkerChange(event.target.value)} className={cn(formInputClass, 'h-10 w-full py-0 text-ui')} aria-label="Worker">
                  <option value="">Select a worker</option>
                  {workers.map((worker) => (
                    <option key={worker.id} value={worker.id}>{worker.name}, {worker.code}{worker.contractor ? `, ${worker.contractor}` : ''}</option>
                  ))}
                </select>
                {selectedWorker && (
                  <span className="mt-1 block text-meta leading-relaxed text-ink-3">
                    {selectedWorker.trade || 'General operative'}, {selectedWorker.contractor || 'contractor not recorded'}. Worker status: {selectedWorker.status}.
                  </span>
                )}
              </label>
              <SelectField label="Document type" value={documentType} onChange={setDocumentType}>
                {documentTypes.map((type) => <option key={type} value={type}>{type}</option>)}
              </SelectField>
              <TextField label="Document title (optional)" value={title} onChange={setTitle} placeholder={`For example: ${documentType} for ${selectedWorker?.name ?? 'the worker'}`} maxLength={160} hint="Leave blank to use the document type and the worker's name." />
              <TextField label="Induction batch" value={inductionRef} onChange={setInductionRef} placeholder="e.g. IND-2026-001" maxLength={60} hint="Filled in from the worker's induction batch if you leave it." />
            </div>

            <TextAreaField label="Notes for the reviewer (optional)" value={notes} onChange={setNotes} rows={2} maxLength={600} placeholder="e.g. Original verified at site office; police verification valid until Dec 2027" />

            <div>
              <span className={formLabelClass}>File<span className="ml-0.5 text-critical">*</span></span>
              <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-line-strong bg-surface-2 px-3.5 py-3 transition-colors hover:border-action hover:bg-info-soft">
                <Upload size={20} className="shrink-0 text-ink-3" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui font-semibold text-ink">{file ? file.name : 'Click to choose a file'}</span>
                  <span className="mt-0.5 block text-meta text-ink-3">
                    {file ? `${formatBytes(file.size)}, ready to upload` : 'PDF, image, Word, Excel, PowerPoint, text, CSV or ZIP. Up to 10 MB.'}
                  </span>
                </span>
                <input
                  type="file"
                  accept={UPLOAD_ACCEPT}
                  className="sr-only"
                  aria-label="Induction document file"
                  onChange={(event) => { onPickFile(event.target.files?.[0] ?? null); event.target.value = '' }}
                />
                <span className="inline-flex h-10 shrink-0 items-center rounded-lg border border-line-strong bg-surface px-3 text-label font-semibold text-ink">{file ? 'Change' : 'Browse'}</span>
              </label>
            </div>
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving} icon={<FileUp size={14} />}>Upload for review</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Review dialog (verify / reject / reset) ----------

function ReviewDialog({ doc, decision, onClose, onDone }: {
  doc: InductionDocument
  decision: InductionReviewStatus
  onClose: () => void
  onDone: (doc: InductionDocument) => void
}) {
  const [notes, setNotes] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const needsReason = decision === 'Rejected'
  const copy = decision === 'Verified'
    ? { title: `Verify ${doc.documentType}`, subtitle: `Confirm that “${doc.title}” for ${doc.workerName} (${doc.workerCode}) is genuine, legible and valid.`, button: 'Mark as verified', icon: <FileCheck size={14} />, variant: 'success' as const, placeholder: 'Optional verification note, e.g. original sighted at site office' }
    : decision === 'Rejected'
      ? { title: `Reject ${doc.documentType}`, subtitle: `Tell ${doc.workerName}'s uploader why “${doc.title}” is not accepted so they can upload a corrected copy.`, button: 'Reject document', icon: <FileX size={14} />, variant: 'danger' as const, placeholder: 'Required. For example: blurred scan, expired certificate, name mismatch' }
      : { title: `Reset ${doc.documentType} to pending review`, subtitle: `Remove the previous screening decision on “${doc.title}” and place it back in the review queue.`, button: 'Reset to pending', icon: <RotateCcw size={14} />, variant: 'primary' as const, placeholder: 'Optional note (cleared when reset)' }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (needsReason && notes.trim().length < 3) { setIssues(['Add a short reason (at least 3 characters) when rejecting an induction document.']); return }
    setSaving(true)
    setIssues([])
    try {
      const result = await reviewInductionDocument(doc.id, { decision, notes: decision === 'Pending review' ? undefined : notes.trim() || undefined })
      onDone(result.document)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.subtitle}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {decision !== 'Pending review' && (
              <TextAreaField label={needsReason ? 'Rejection reason' : 'Review notes (optional)'} value={notes} onChange={setNotes} rows={3} maxLength={600} required={needsReason} placeholder={copy.placeholder} hint={`${notes.trim().length}/600 characters. Saved with your name, role and the current time.`} />
            )}
            {decision === 'Pending review' && (
              <InlineAlert tone="info" title="Previous screening will be cleared">The document returns to “Pending review” and the earlier reviewer stamp and notes are removed. The upload history stays recorded.</InlineAlert>
            )}
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant={copy.variant} loading={saving} icon={copy.icon}>{copy.button}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Document card ----------

function InductionDocumentCard({ doc, canReview, canRecord, expanded, busyAttachmentId, onToggle, onDownload, onView, onReview, onDelete }: {
  doc: InductionDocument
  canReview: boolean
  canRecord: boolean
  expanded: boolean
  busyAttachmentId: string | null
  onToggle: () => void
  onDownload: (attachment: AttachmentMeta) => void
  onView: (attachment: AttachmentMeta) => void
  onReview: (decision: InductionReviewStatus) => void
  onDelete: () => void
}) {
  const wasReviewed = Boolean(doc.reviewedAt)
  return (
    <article className={cn('surface flex flex-col p-4 sm:p-5', doc.reviewStatus === 'Rejected' && 'border-critical')} aria-label={`${doc.title}, ${doc.workerName}`}>
      <div className="flex items-start gap-3">
        <span className="mt-1 shrink-0 text-ink-3" aria-hidden="true">
          {doc.reviewStatus === 'Verified' ? <FileCheck size={20} /> : doc.reviewStatus === 'Rejected' ? <FileX size={20} /> : <FileText size={20} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="violet">{doc.documentType}</Badge>
            <Badge tone={reviewTone(doc.reviewStatus)} dot>{doc.reviewStatus}</Badge>
            {doc.inductionRef && <span className="rounded-sm bg-surface-3 px-1.5 py-0.5 font-mono text-meta font-bold text-ink-2">{doc.inductionRef}</span>}
          </div>
          <h3 className="mt-1.5 font-display text-sub font-semibold leading-snug text-ink">{doc.title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-label text-ink-2">
            <span className="inline-flex items-center gap-1 font-semibold"><UserRound size={14} className="text-ink-3" />{doc.workerName}</span>
            <span className="rounded-sm bg-surface-3 px-1.5 py-0.5 font-mono text-meta font-bold text-ink-2">{doc.workerCode}</span>
            <span className="text-ink-3">{doc.contractor || 'Contractor not recorded'}</span>
          </div>
        </div>
      </div>

      {doc.notes && <p className="mt-3 max-w-[70ch] text-ui leading-relaxed text-ink-2">{doc.notes}</p>}

      <div className="mt-4 border-t border-line-soft pt-4">
        <h4 className="flex items-center gap-1.5 font-display text-sub font-semibold text-ink"><Paperclip size={16} className="text-ink-3" /> Attached file ({doc.attachments.length})</h4>
        <div className="mt-2 space-y-2">
          {doc.attachments.map((attachment) => (
            <AttachmentRow key={attachment.id} attachment={attachment} busy={busyAttachmentId === attachment.id} onView={onView} onDownload={onDownload} />
          ))}
        </div>
      </div>

      <div className="mt-4 rounded-md bg-surface-2 px-3 py-3 text-ui leading-relaxed">
        <div className="flex items-start gap-2 font-semibold text-ink">
          {reviewMark(doc.reviewStatus)}
          <span>{doc.reviewStatus === 'Verified' ? 'Verified by the screening team' : doc.reviewStatus === 'Rejected' ? 'Rejected. A corrected copy is needed.' : 'Waiting for the HR and safety team to check it'}</span>
        </div>
        {wasReviewed ? (
          <>
            <p className="mt-1 text-label text-ink-2">
              {doc.reviewedByName || doc.reviewedBy || 'Reviewer'}, {doc.reviewedAt ? formatDateTime(doc.reviewedAt) : ''} <span className="text-ink-3">({doc.reviewedAt ? formatRelative(doc.reviewedAt) : ''})</span>
            </p>
            {doc.reviewNotes && <p className="mt-1 text-ui text-ink">{doc.reviewNotes}</p>}
          </>
        ) : (
          <p className="mt-1 text-label text-ink-2">Uploaded {formatDateTime(doc.createdAt)} ({formatRelative(doc.createdAt)}). {canReview ? 'Use Verify or Reject below to record your decision.' : 'The HR and safety team will verify or reject this upload.'}</p>
        )}
      </div>

      {expanded && (
        <div className="mt-4 border-t border-line-soft pt-4">
          <h4 className="flex items-center gap-1.5 font-display text-sub font-semibold text-ink"><History size={16} className="text-ink-3" /> Document history</h4>
          <ol className="mt-3 space-y-3">
            <li className="flex items-start gap-2.5">
              <SignMark tone="info" size={12} className="mt-1.5" />
              <div className="min-w-0 flex-1">
                <div className="text-ui font-semibold leading-snug text-ink">Uploaded by {doc.uploaderName || doc.uploadedBy || 'a team member'}{doc.uploaderRole ? `, ${actorRoleLabel(doc.uploaderRole)}` : ''}</div>
                <div className="text-label leading-snug text-ink-2">{formatDateTime(doc.createdAt)} ({formatRelative(doc.createdAt)}). “{doc.title}” uploaded as {doc.documentType}.</div>
              </div>
            </li>
            {wasReviewed && (
              <li className="flex items-start gap-2.5">
                <SignMark tone={reviewTone(doc.reviewStatus)} size={12} className="mt-1.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-ui font-semibold leading-snug text-ink">{doc.reviewStatus === 'Verified' ? 'Verified' : 'Rejected'} by {doc.reviewedByName || doc.reviewedBy || 'the reviewer'}</div>
                  <div className="text-label leading-snug text-ink-2">{doc.reviewedAt ? `${formatDateTime(doc.reviewedAt)} (${formatRelative(doc.reviewedAt)}). ` : ''}{doc.reviewNotes ? doc.reviewNotes : 'No note added.'}</div>
                </div>
              </li>
            )}
            {!wasReviewed && (
              <li className="flex items-start gap-2.5">
                <SignMark tone="neutral" size={12} className="mt-1.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-ui font-semibold leading-snug text-ink">Waiting to be checked</div>
                  <div className="text-label leading-snug text-ink-2">Nobody has verified or rejected this document yet.</div>
                </div>
              </li>
            )}
          </ol>
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {canReview && (
          <>
            <Button variant="success" icon={<CheckCircle2 size={14} />} disabled={!canRecord || doc.reviewStatus === 'Verified'} title={!canRecord ? 'Select a specific project to screen documents' : doc.reviewStatus === 'Verified' ? 'Already verified' : undefined} onClick={() => onReview('Verified')}>Verify</Button>
            <Button variant="danger" icon={<XCircle size={14} />} disabled={!canRecord || doc.reviewStatus === 'Rejected'} title={!canRecord ? 'Select a specific project to screen documents' : doc.reviewStatus === 'Rejected' ? 'Already rejected' : undefined} onClick={() => onReview('Rejected')}>Reject</Button>
            {wasReviewed && (
              <Button variant="secondary" icon={<RotateCcw size={14} />} disabled={!canRecord} title={!canRecord ? 'Select a specific project to screen documents' : undefined} onClick={() => onReview('Pending review')}>Reset</Button>
            )}
          </>
        )}
        <Button variant="ghost" icon={<History size={14} />} onClick={onToggle} aria-expanded={expanded}>{expanded ? 'Hide history' : 'Show history'}</Button>
        {canReview && (
          <Button variant="ghost" className="ml-auto" icon={<Trash2 size={14} />} disabled={!canRecord} title={!canRecord ? 'Select a specific project to remove documents' : undefined} onClick={onDelete}>Delete</Button>
        )}
      </div>
    </article>
  )
}

// ---------- Page ----------

export function InductionDocumentsPage() {
  const { context, projectId, projects, setProjectId, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const canView = Boolean(context?.canViewInductionDocs)
  const canUpload = Boolean(context?.canUploadInductionDocs)
  const canReview = Boolean(context?.canReviewInductionDocs)
  const needsProject = projectId === 'all'
  const canRecord = canUpload && !needsProject
  const canScreen = canReview && !needsProject

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [workerFilter, setWorkerFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [sort, setSort] = useState('newest')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [reviewTarget, setReviewTarget] = useState<{ doc: InductionDocument; decision: InductionReviewStatus } | null>(null)
  const [deleting, setDeleting] = useState<InductionDocument | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const debouncedSearch = useDebouncedValue(search.trim(), 250)
  const { busyId: busyAttachmentId, download, view } = useAttachmentActions()

  const docsQuery = useQuery({
    queryKey: ['induction-documents', projectId, debouncedSearch, statusFilter, workerFilter, typeFilter, sort],
    queryFn: ({ signal }) => getInductionDocuments({
      q: debouncedSearch || undefined,
      status: statusFilter === 'all' ? undefined : statusFilter,
      workerId: workerFilter || undefined,
      documentType: typeFilter || undefined,
      sort,
    }, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const documents = useMemo(() => docsQuery.data?.documents ?? [], [docsQuery.data])
  const workers = useMemo(() => docsQuery.data?.workers ?? [], [docsQuery.data])
  const documentTypes = useMemo(() => docsQuery.data?.documentTypes ?? [], [docsQuery.data])
  const summary = docsQuery.data?.summary ?? { total: 0, pending: 0, verified: 0, rejected: 0 }
  const hasFilters = Boolean(search.trim()) || statusFilter !== 'all' || Boolean(workerFilter) || Boolean(typeFilter) || sort !== 'newest'
  const reviewAllowed = docsQuery.data?.canReview ?? canReview

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['induction-documents'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }
  const clearFilters = () => { setSearch(''); setStatusFilter('all'); setWorkerFilter(''); setTypeFilter(''); setSort('newest') }

  const onUploaded = (doc: InductionDocument) => {
    setUploadOpen(false)
    setExpandedId(doc.id)
    invalidate()
    toast.success(`Uploaded for ${doc.workerName}`, `${doc.documentType}: ${doc.title}. Stamped with your name and the upload time. Now waiting for review.`)
  }

  const onReviewed = (doc: InductionDocument) => {
    const decision = reviewTarget?.decision ?? 'Pending review'
    setReviewTarget(null)
    setExpandedId(doc.id)
    invalidate()
    if (decision === 'Verified') toast.success(`${doc.documentType} verified`, `${doc.workerName} (${doc.workerCode}). Decision recorded with your name and the current time.`)
    else if (decision === 'Rejected') toast.toast({ title: `${doc.documentType} rejected`, description: `${doc.workerName} (${doc.workerCode}). The uploader and safety team can see the reason: ${doc.reviewNotes}`, variant: 'warning' })
    else toast.success(`Reset to pending review`, `${doc.workerName} (${doc.workerCode}) is back in the review queue.`)
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteInductionDocument(deleting.id)
      toast.success(`Removed ${deleting.documentType} for ${deleting.workerName}`, `“${deleting.title}” and its attached file were deleted.`)
      if (expandedId === deleting.id) setExpandedId(null)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('Could not remove the induction document', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!canView) {
    return (
      <div className="space-y-5">
        <PageHeader title="Induction documents" description="Worker induction documents uploaded by contractors and screened by the HR / safety team." />
        <div className="surface">
          <EmptyState icon={<FileUp size={22} />} title="Induction documents restricted" description="Your role does not include access to worker induction documents. Administrators, HR, the safety team and contractors can open this module." action={<Button variant="secondary" onClick={() => navigate('dashboard')}>Back to dashboard</Button>} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Induction documents"
        description="Contractors and the workforce team upload worker induction records: ID proof, police verification, medical fitness, training and skill certificates. Every upload is stamped with the uploader's name, role and time, then checked by the HR and safety team."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={14} className={docsQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void docsQuery.refetch() }}>Refresh</Button>
            {canUpload && (
              <Button variant="primary" icon={<FileUp size={15} />} disabled={needsProject} title={needsProject ? 'Select a specific project before uploading an induction document.' : undefined} onClick={() => setUploadOpen(true)}>Upload document</Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Induction documents" value={summary.total} icon={<FileText size={16} />} tone="gold" hint="Uploaded across workers in scope" loading={docsQuery.isLoading && !docsQuery.data} />
        <KpiCard label="Pending review" value={summary.pending} icon={<Clock size={16} />} tone="warning" hint="Awaiting HR / safety screening" loading={docsQuery.isLoading && !docsQuery.data} />
        <KpiCard label="Verified" value={summary.verified} icon={<FileCheck size={16} />} tone="success" hint="Accepted by the screening team" loading={docsQuery.isLoading && !docsQuery.data} />
        <KpiCard label="Rejected" value={summary.rejected} icon={<FileX size={16} />} tone="critical" hint="Corrected copy required" loading={docsQuery.isLoading && !docsQuery.data} />
      </div>

      {needsProject && (canUpload || canReview) && (
        <InlineAlert tone="warning" title="You are viewing all projects">
          Pick a project to upload, screen or remove induction documents.
          <div className="mt-3 flex flex-wrap gap-2">
            {projects.slice(0, 4).map((project) => (
              <Button key={project.id} variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}
      {!reviewAllowed && !needsProject && (
        <InlineAlert tone="info" title="You can upload. HR and safety do the checking.">
          You can upload induction documents for workers in your projects. Each upload shows your name, role and the submission time, and stays “Pending review” until the HR or safety team verifies or rejects it. Rejection reasons appear on the document card.
        </InlineAlert>
      )}
      {reviewAllowed && !needsProject && (
        <InlineAlert tone="info" title="Screening workflow">
          Uploads from contractors and the workforce team arrive as <span className="font-semibold">Pending review</span>. <span className="font-semibold">Verify</span> accepts the document; <span className="font-semibold">Reject</span> requires a reason for the uploader; <span className="font-semibold">Reset</span> returns a screened document to the queue. Your name and the time are recorded for every decision.
        </InlineAlert>
      )}

      <div className="surface space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip active={statusFilter === 'all'} onClick={() => setStatusFilter('all')} count={summary.total}>All documents</FilterChip>
          <FilterChip active={statusFilter === 'Pending review'} onClick={() => setStatusFilter('Pending review')} count={summary.pending}>Pending review</FilterChip>
          <FilterChip active={statusFilter === 'Verified'} onClick={() => setStatusFilter('Verified')} count={summary.verified}>Verified</FilterChip>
          <FilterChip active={statusFilter === 'Rejected'} onClick={() => setStatusFilter('Rejected')} count={summary.rejected}>Rejected</FilterChip>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <label className="relative block sm:col-span-2 lg:col-span-4">
            <span className={cn(formLabelClass, 'sr-only')}>Search induction documents</span>
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workers or documents" className={cn(formInputClass, 'h-9 w-full py-0 pl-9 pr-16 text-ui')} aria-label="Search induction documents" />
            {search && <button type="button" onClick={() => setSearch('')} className="absolute right-1 top-1/2 h-8 -translate-y-1/2 rounded-md px-2 text-label font-semibold text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search">Clear</button>}
          </label>
          <SelectField label="Worker" value={workerFilter} onChange={setWorkerFilter} className="lg:col-span-3" hideLabel>
            <option value="">All workers</option>
            {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}, {worker.code}</option>)}
          </SelectField>
          <SelectField label="Document type" value={typeFilter} onChange={setTypeFilter} className="lg:col-span-2" hideLabel>
            <option value="">All document types</option>
            {documentTypes.map((type) => <option key={type} value={type}>{type}</option>)}
          </SelectField>
          <SelectField label="Sort order" value={sort} onChange={setSort} className="lg:col-span-2" hideLabel>
            <option value="newest">Newest uploaded first</option>
            <option value="oldest">Oldest uploaded first</option>
            <option value="worker">Worker name, A to Z</option>
            <option value="status">Review status</option>
          </SelectField>
          <div className="flex items-end lg:col-span-1">
            <Button variant="secondary" className="w-full" disabled={!hasFilters} onClick={clearFilters}>Clear</Button>
          </div>
        </div>
        <div className="text-label text-ink-3">Showing <span className="font-semibold text-ink-2">{documents.length}</span> of <span className="font-semibold text-ink-2">{summary.total}</span> induction documents</div>
      </div>

      {docsQuery.isLoading && !docsQuery.data ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="surface p-5">
              <div className="flex gap-3"><Skeleton className="size-10" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-56" /><Skeleton className="h-3 w-40" /></div></div>
              <Skeleton className="mt-4 h-20 w-full" />
              <Skeleton className="mt-3 h-14 w-full" />
            </div>
          ))}
        </div>
      ) : docsQuery.isError && !docsQuery.data ? (
        <div className="surface"><ErrorState message={(docsQuery.error as Error).message} onRetry={() => { void docsQuery.refetch() }} /></div>
      ) : documents.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={<FileUp size={22} />}
            title={hasFilters ? 'No induction documents match these filters' : 'No induction documents uploaded yet'}
            description={hasFilters
              ? 'Try another worker, document type, review status or search term.'
              : canRecord
                ? 'Upload the first worker induction record. Your name, role and the upload time are recorded and the HR and safety team is asked to check it.'
                : 'Once contractors or the workforce team upload worker induction records for this project, they appear here to be checked.'}
            action={hasFilters
              ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>
              : canRecord
                ? <Button variant="secondary" icon={<FileUp size={14} />} onClick={() => setUploadOpen(true)}>Upload induction document</Button>
                : undefined}
          />
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {documents.map((doc) => (
            <InductionDocumentCard
              key={doc.id}
              doc={doc}
              canReview={reviewAllowed}
              canRecord={canScreen}
              expanded={expandedId === doc.id}
              busyAttachmentId={busyAttachmentId}
              onToggle={() => setExpandedId((current) => (current === doc.id ? null : doc.id))}
              onDownload={(attachment) => { void download(attachment) }}
              onView={(attachment) => { void view(attachment) }}
              onReview={(decision) => setReviewTarget({ doc, decision })}
              onDelete={() => setDeleting(doc)}
            />
          ))}
        </div>
      )}

      {uploadOpen && <UploadDialog workers={workers} documentTypes={documentTypes.length ? documentTypes : ['ID Proof', 'Police Verification', 'Medical Fitness', 'Safety Training Certificate', 'Skill Certificate', 'Insurance / WC Policy', 'Induction Acknowledgement', 'Other']} defaultWorkerId={workerFilter} onClose={() => setUploadOpen(false)} onDone={onUploaded} />}
      {reviewTarget && <ReviewDialog doc={reviewTarget.doc} decision={reviewTarget.decision} onClose={() => setReviewTarget(null)} onDone={onReviewed} />}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove this induction document?</DialogTitle>
              <DialogDescription>“{deleting.title}” ({deleting.documentType}) for {deleting.workerName} ({deleting.workerCode}) and its attached file will be deleted permanently. This cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" loading={deleteBusy} icon={<Trash2 size={14} />} onClick={() => { void confirmDelete() }}>Delete document</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
