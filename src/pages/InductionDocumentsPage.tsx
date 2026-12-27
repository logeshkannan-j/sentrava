import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileCheck, FileUp, FileX, Hourglass, Trash2, UserPlus, UserRoundX } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import {
  ApiError, MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, deleteInductionDocument, fileToBase64, getInductionDocuments, reviewInductionDocument, uploadInductionDocument,
} from '../lib/api'
import { usePhotoIndex, type PhotoIndex } from '../lib/id-cards'
import type { AttachmentMeta, InductionDocument, InductionReviewStatus, InductionWorkerOption } from '../lib/types'
import { cn, formatBytes, formatDateTime, type Tone } from '../lib/utils'
import { PersonAvatar } from '../components/idcards/PersonPhoto'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuItem, DropdownMenuSeparator } from '../components/ui/menu'
import { Badge, Button, PageHeader, RefreshButton } from '../components/ui/primitives'
import { EmptyState, ErrorState } from '../components/ui/states'
import { DetailGrid } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { AttachmentRow, ErrorList, SelectField, TextAreaField, TextField, actorRoleLabel, useAttachmentActions } from '../components/workforce/shared'
import { CodeTag, ProjectScopeNotice, RegisterPanel, RowMenu, RowsSkeleton, SearchField } from '../components/workforce/list'

type StatusFilter = 'all' | InductionReviewStatus
type SortKey = 'newest' | 'oldest' | 'worker' | 'status'

/** Figures, search and filters appear once there are enough documents to need them. */
const MANY_DOCUMENTS = 6
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip'])
const FALLBACK_TYPES = ['ID Proof', 'Police Verification', 'Medical Fitness', 'Safety Training Certificate', 'Skill Certificate', 'Insurance / WC Policy', 'Induction Acknowledgement', 'Other']
const STATUS_ORDER: Record<InductionReviewStatus, number> = { 'Pending review': 0, Rejected: 1, Verified: 2 }
/** Document, worker, upload, status, then the row's button and menu. */
const ROW_GRID = 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_8.5rem_8rem]'
const ROW_GRID_VIEW = 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_8.5rem]'

function reviewTone(status: InductionReviewStatus): Tone {
  if (status === 'Verified') return 'success'
  if (status === 'Rejected') return 'critical'
  return 'warning'
}

function namesLine(names: string[], limit = 2): string {
  if (names.length <= limit) return names.join(' and ')
  return `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`
}

const uploaderOf = (doc: InductionDocument) => doc.uploaderName || doc.uploadedBy

/**
 * What to call a document. An upload without a title of its own is stored as "type, dash, worker"; the worker is
 * shown beside it everywhere, so such a document goes by its type alone.
 */
function titleOf(doc: InductionDocument): string {
  const own = doc.title.replace(new RegExp(`\\s+[—–-]\\s+${doc.workerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '').trim()
  return own || doc.documentType
}
/** The document type, where the title does not already say it. */
const kindOf = (doc: InductionDocument) => (titleOf(doc) === doc.documentType ? '' : doc.documentType)
const reviewerOf = (doc: InductionDocument) => doc.reviewedByName || doc.reviewedBy

// ---------- Upload ----------

function UploadDialog({ workers, documentTypes, defaultWorkerId, onClose, onDone }: {
  workers: InductionWorkerOption[]
  documentTypes: string[]
  defaultWorkerId: string
  onClose: () => void
  onDone: (doc: InductionDocument) => void
}) {
  const [workerId, setWorkerId] = useState(defaultWorkerId || workers[0]?.id || '')
  const [documentType, setDocumentType] = useState(() => (documentTypes.includes('ID Proof') ? 'ID Proof' : documentTypes[0] ?? ''))
  const [inductionRef, setInductionRef] = useState(() => workers.find((worker) => worker.id === (defaultWorkerId || workers[0]?.id))?.inductionRef ?? '')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const onWorkerChange = (value: string) => {
    setWorkerId(value)
    const next = workers.find((worker) => worker.id === value)
    if (next && !inductionRef.trim()) setInductionRef(next.inductionRef)
  }

  const onPickFile = (picked: File | null) => {
    if (!picked) { setFile(null); return }
    const extension = picked.name.includes('.') ? picked.name.split('.').pop()!.toLowerCase() : ''
    const fileIssues: string[] = []
    if (!ALLOWED_EXTENSIONS.has(extension)) fileIssues.push(`${picked.name} is not a PDF, image, Office, text, CSV or ZIP file.`)
    if (picked.size === 0) fileIssues.push(`${picked.name} is empty.`)
    if (picked.size > MAX_UPLOAD_BYTES) fileIssues.push(`${picked.name} is ${formatBytes(picked.size)}. The largest file allowed is 10 MB.`)
    setIssues(fileIssues)
    setFile(fileIssues.length ? null : picked)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (!workerId) clientIssues.push('Choose the worker.')
    if (!documentTypes.includes(documentType)) clientIssues.push('Choose the document type.')
    if (!file) clientIssues.push('Choose the file to upload.')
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

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="wide" aria-describedby={undefined}>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Upload induction document</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SelectField label="Worker" value={workerId} onChange={onWorkerChange}>
                <option value="">Choose a worker</option>
                {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}, {worker.code}{worker.contractor ? `, ${worker.contractor}` : ''}</option>)}
              </SelectField>
              <SelectField label="Document type" value={documentType} onChange={setDocumentType}>
                {documentTypes.map((type) => <option key={type} value={type}>{type}</option>)}
              </SelectField>
            </div>

            <div>
              <span className="label">File</span>
              <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl bg-surface-2 px-3.5 py-2.5 transition-colors hover:bg-surface-3 focus-within:outline-2 focus-within:outline-focus">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui font-semibold text-ink">{file ? file.name : 'No file chosen'}</span>
                  <span className="block text-meta text-ink-3">{file ? formatBytes(file.size) : 'PDF, image or Office file, up to 10 MB'}</span>
                </span>
                <input type="file" accept={UPLOAD_ACCEPT} className="sr-only" aria-label="Induction document file" onChange={(event) => { onPickFile(event.target.files?.[0] ?? null); event.target.value = '' }} />
                <span className="inline-flex h-10 shrink-0 items-center rounded-lg border border-line-control bg-surface px-3.5 text-ui font-semibold text-ink" aria-hidden="true">{file ? 'Change' : 'Choose file'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label="Title (optional)" value={title} onChange={setTitle} maxLength={160} />
              <TextField label="Induction batch (optional)" value={inductionRef} onChange={setInductionRef} maxLength={60} />
            </div>
            <TextAreaField label="Notes for the reviewer (optional)" value={notes} onChange={setNotes} rows={2} maxLength={600} />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving} icon={<FileUp size={15} />}>Upload document</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- One document: its file, who uploaded and checked it, and the decision ----------

function DocumentDialog({ doc, canScreen, busyAttachmentId, onDownload, onView, onClose, onDone }: {
  doc: InductionDocument
  /** This person may verify and reject, and one project is chosen. */
  canScreen: boolean
  busyAttachmentId: string | null
  onDownload: (attachment: AttachmentMeta) => void
  onView: (attachment: AttachmentMeta) => void
  onClose: () => void
  onDone: (doc: InductionDocument, decision: InductionReviewStatus) => void
}) {
  const [notes, setNotes] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState<InductionReviewStatus | null>(null)
  const reviewed = Boolean(doc.reviewedAt)

  const decide = async (decision: InductionReviewStatus) => {
    if (saving) return
    if (decision === 'Rejected' && notes.trim().length < 3) { setIssues(['Write why the document is rejected.']); return }
    setSaving(decision)
    setIssues([])
    try {
      const result = await reviewInductionDocument(doc.id, { decision, notes: decision === 'Pending review' ? undefined : notes.trim() || undefined })
      onDone(result.document, decision)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(null)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{titleOf(doc)}</DialogTitle>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Badge tone={reviewTone(doc.reviewStatus)} dot>{doc.reviewStatus}</Badge>
            <span className="text-ui text-ink-2">{[kindOf(doc), `${doc.workerName}, ${doc.workerCode}`].filter(Boolean).join(', ')}</span>
          </div>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {doc.attachments.length > 0 && (
            <div className="space-y-1.5">
              {doc.attachments.map((attachment) => (
                <AttachmentRow key={attachment.id} attachment={attachment} busy={busyAttachmentId === attachment.id} onView={onView} onDownload={onDownload} showUploader={false} />
              ))}
            </div>
          )}
          <DetailGrid
            className="gap-y-3"
            items={[
              ...(doc.contractor ? [{ label: 'Company', value: doc.contractor }] : []),
              ...(doc.inductionRef ? [{ label: 'Induction batch', value: doc.inductionRef }] : []),
              { label: 'Uploaded', value: [uploaderOf(doc), doc.uploaderRole ? actorRoleLabel(doc.uploaderRole) : '', formatDateTime(doc.createdAt)].filter(Boolean).join(', ') },
              ...(reviewed ? [{ label: doc.reviewStatus === 'Rejected' ? 'Rejected' : 'Verified', value: [reviewerOf(doc), doc.reviewedAt ? formatDateTime(doc.reviewedAt) : ''].filter(Boolean).join(', ') }] : []),
              ...(doc.notes ? [{ label: 'Notes', value: doc.notes, wide: true }] : []),
              ...(doc.reviewNotes ? [{ label: doc.reviewStatus === 'Rejected' ? 'Reason' : 'Review note', value: doc.reviewNotes, wide: true }] : []),
            ]}
          />
          {canScreen && <TextAreaField label={doc.reviewStatus === 'Rejected' ? 'Review note' : 'Review note (needed to reject)'} value={notes} onChange={setNotes} rows={2} maxLength={600} />}
          <ErrorList issues={issues} />
        </DialogBody>
        {canScreen && (
          <DialogFooter>
            {reviewed && <Button variant="ghost" className="mr-auto" loading={saving === 'Pending review'} disabled={Boolean(saving)} onClick={() => { void decide('Pending review') }}>Reset to pending</Button>}
            {doc.reviewStatus !== 'Rejected' && <Button variant="danger" loading={saving === 'Rejected'} disabled={Boolean(saving)} onClick={() => { void decide('Rejected') }}>Reject</Button>}
            {doc.reviewStatus !== 'Verified' && <Button variant="success" loading={saving === 'Verified'} disabled={Boolean(saving)} onClick={() => { void decide('Verified') }}>Verify</Button>}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------- One document in the list ----------

function InductionDocumentRow({ doc, photoIndex, canScreen, onOpen, onDownload, onDelete }: {
  doc: InductionDocument
  photoIndex: PhotoIndex | undefined
  canScreen: boolean
  onOpen: () => void
  onDownload: () => void
  onDelete: () => void
}) {
  const rejected = doc.reviewStatus === 'Rejected'
  return (
    <li
      aria-label={`${titleOf(doc)}, ${doc.workerName}`}
      className={cn('relative grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-surface-2 sm:px-5 lg:items-center lg:gap-x-4', canScreen ? ROW_GRID : ROW_GRID_VIEW)}
    >
      {/* Document: pressing anywhere on the row opens it */}
      <div className="min-w-0 lg:order-1">
        <button type="button" onClick={onOpen} className="rounded-sm text-left text-ui font-semibold leading-snug text-ink after:absolute after:inset-0">{titleOf(doc)}</button>
        {(kindOf(doc) || doc.inductionRef) && <p className="mt-0.5 truncate text-label text-ink-2">{[kindOf(doc), doc.inductionRef].filter(Boolean).join(', ')}</p>}
        {rejected && doc.reviewNotes && <p className="mt-0.5 line-clamp-2 text-label leading-snug text-ink">{doc.reviewNotes}</p>}
      </div>

      <div className="lg:order-4"><Badge tone={reviewTone(doc.reviewStatus)} dot>{doc.reviewStatus}</Badge></div>

      <div className="col-span-2 flex min-w-0 items-center gap-2.5 lg:order-2 lg:col-span-1">
        <PersonAvatar type="worker" id={doc.workerId} name={doc.workerName} index={photoIndex} size="sm" />
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-ui font-medium leading-snug text-ink">{doc.workerName}</span>
          <CodeTag>{doc.workerCode}</CodeTag>
        </div>
      </div>

      <p className={cn('min-w-0 self-center text-label leading-snug text-ink-2 lg:order-3', !canScreen && 'col-span-2 lg:col-span-1')}>
        {uploaderOf(doc) && <span className="block truncate">{uploaderOf(doc)}</span>}
        <time dateTime={doc.createdAt} className="tabular block text-meta text-ink-3">{formatDateTime(doc.createdAt)}</time>
      </p>

      {canScreen && (
        <div className="relative z-[1] flex items-center justify-end gap-1 self-center lg:order-5">
          {doc.reviewStatus === 'Pending review' && <Button variant="secondary" size="sm" className="h-10 lg:h-9" onClick={onOpen} aria-label={`Review ${titleOf(doc)} of ${doc.workerName}`}>Review</Button>}
          <RowMenu label={`More for ${titleOf(doc)} of ${doc.workerName}`}>
            {doc.attachments.length > 0 && <DropdownMenuItem onSelect={onDownload}><Download size={16} className="text-ink-3" />Download</DropdownMenuItem>}
            {doc.attachments.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={onDelete} className="text-critical"><Trash2 size={16} />Delete document</DropdownMenuItem>
          </RowMenu>
        </div>
      )}
    </li>
  )
}

// ---------- Page ----------

export function InductionDocumentsPage() {
  const { context, projectId, projects, setProjectId, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { data: photoIndex } = usePhotoIndex()
  const canView = Boolean(context?.canViewInductionDocs)
  const canUpload = Boolean(context?.canUploadInductionDocs)
  const canReview = Boolean(context?.canReviewInductionDocs)
  const needsProject = projectId === 'all'
  const canRecord = canUpload && !needsProject
  const createTypes = context?.createTypes
  const canRegister = createTypes === '*' || (Array.isArray(createTypes) && createTypes.includes('worker'))

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [workerFilter, setWorkerFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [sort, setSort] = useState<SortKey>('newest')
  const [openId, setOpenId] = useState<string | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [deleting, setDeleting] = useState<InductionDocument | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const { busyId: busyAttachmentId, download, view } = useAttachmentActions()

  // One request for every document of the project; the figures, the search and the filters narrow it in the browser.
  const docsQuery = useQuery({
    queryKey: ['induction-documents', projectId],
    queryFn: ({ signal }) => getInductionDocuments({ sort: 'newest' }, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const documents = useMemo(() => docsQuery.data?.documents ?? [], [docsQuery.data])
  const workers = useMemo(() => docsQuery.data?.workers ?? [], [docsQuery.data])
  const documentTypes = docsQuery.data?.documentTypes?.length ? docsQuery.data.documentTypes : FALLBACK_TYPES
  const summary = docsQuery.data?.summary ?? { total: 0, pending: 0, verified: 0, rejected: 0 }
  const canScreen = (docsQuery.data?.canReview ?? canReview) && !needsProject
  const many = summary.total >= MANY_DOCUMENTS

  // Only what has documents behind it is offered as a filter, and a filter with one choice is not offered at all.
  const workerOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const doc of documents) if (!seen.has(doc.workerId)) seen.set(doc.workerId, `${doc.workerName}, ${doc.workerCode}`)
    return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label))
  }, [documents])
  const typeOptions = useMemo(() => [...new Set(documents.map((doc) => doc.documentType))].sort((a, b) => a.localeCompare(b)), [documents])
  const missing = useMemo(() => {
    const withUploads = new Set(documents.map((doc) => doc.workerId))
    return workers.filter((worker) => !withUploads.has(worker.id))
  }, [documents, workers])

  const statusValue: StatusFilter = many ? statusFilter : 'all'
  const workerValue = many && workerOptions.length > 1 && workerOptions.some((option) => option.id === workerFilter) ? workerFilter : ''
  const typeValue = many && typeOptions.length > 1 && typeOptions.includes(typeFilter) ? typeFilter : ''
  const sortValue: SortKey = many ? sort : 'newest'
  const text = many ? search.trim().toLowerCase() : ''
  const hasFilters = statusValue !== 'all' || Boolean(workerValue) || Boolean(typeValue) || Boolean(text)

  const shown = useMemo(() => {
    const list = documents.filter((doc) => {
      if (statusValue !== 'all' && doc.reviewStatus !== statusValue) return false
      if (workerValue && doc.workerId !== workerValue) return false
      if (typeValue && doc.documentType !== typeValue) return false
      if (text && !`${doc.title} ${doc.workerName} ${doc.workerCode} ${doc.contractor} ${doc.documentType} ${doc.inductionRef} ${uploaderOf(doc)}`.toLowerCase().includes(text)) return false
      return true
    })
    const newest = (a: InductionDocument, b: InductionDocument) => b.createdAt.localeCompare(a.createdAt)
    if (sortValue === 'oldest') return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    if (sortValue === 'worker') return list.sort((a, b) => a.workerName.localeCompare(b.workerName) || newest(a, b))
    if (sortValue === 'status') return list.sort((a, b) => STATUS_ORDER[a.reviewStatus] - STATUS_ORDER[b.reviewStatus] || newest(a, b))
    return list.sort(newest)
  }, [documents, statusValue, workerValue, typeValue, text, sortValue])
  const openDoc = openId ? documents.find((doc) => doc.id === openId) ?? null : null

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['induction-documents'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }
  const clearFilters = () => { setSearch(''); setStatusFilter('all'); setWorkerFilter(''); setTypeFilter('') }
  const toggleStatus = (value: InductionReviewStatus) => setStatusFilter((current) => (current === value ? 'all' : value))

  const onUploaded = (doc: InductionDocument) => {
    setUploadOpen(false)
    invalidate()
    toast.success(`Uploaded for ${doc.workerName}`)
  }

  const onReviewed = (doc: InductionDocument, decision: InductionReviewStatus) => {
    setOpenId(null)
    invalidate()
    if (decision === 'Verified') toast.success(`${doc.documentType} verified`, doc.workerName)
    else if (decision === 'Rejected') toast.toast({ title: `${doc.documentType} rejected`, description: doc.workerName, variant: 'warning' })
    else toast.success('Reset to pending review', doc.workerName)
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteInductionDocument(deleting.id)
      toast.success('Document deleted')
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('The document was not deleted', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Induction documents" />
        <div className="surface">
          <EmptyState icon={<FileUp size={22} strokeWidth={1.7} />} title="You can’t open induction documents" description="Ask an administrator for access." />
        </div>
      </div>
    )
  }

  const loading = docsQuery.isLoading && !docsQuery.data
  const failed = docsQuery.isError && !docsQuery.data
  const blank = !loading && !failed && summary.total === 0

  const statusFigure = (id: InductionReviewStatus, value: number, tone: Tone, icon: KpiItem['icon'], hint?: string): KpiItem => ({
    id, label: id, value, tone, icon, hint, onClick: () => toggleStatus(id), active: statusValue === id, actionLabel: `${id}, ${value}. Show only these documents`,
  })
  const figures: KpiItem[] = many ? [
    statusFigure('Pending review', summary.pending, 'warning', Hourglass),
    statusFigure('Verified', summary.verified, 'success', FileCheck, `of ${summary.total} documents`),
    statusFigure('Rejected', summary.rejected, 'critical', FileX),
    ...(missing.length ? [{ id: 'missing', label: missing.length === 1 ? 'Worker with no uploads' : 'Workers with no uploads', value: missing.length, tone: 'violet' as Tone, icon: UserRoundX, hint: namesLine(missing.map((worker) => worker.name)) }] : []),
  ] : []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Induction documents"
        actions={blank ? undefined : (
          <>
            <RefreshButton onClick={() => { void docsQuery.refetch() }} busy={docsQuery.isFetching} />
            {canRecord && workers.length > 0 && <Button variant="primary" icon={<FileUp size={15} />} onClick={() => setUploadOpen(true)}>Upload document</Button>}
          </>
        )}
      />

      {needsProject && (canUpload || canReview) && <ProjectScopeNotice title="Choose a project to upload or review documents" projects={projects} onPick={setProjectId} />}

      <KpiStrip items={figures} hideWhenEmpty label="Induction document figures. Press a figure to show only those documents." />

      {loading ? (
        <RegisterPanel label="Induction documents"><RowsSkeleton rows={4} /></RegisterPanel>
      ) : failed ? (
        <ErrorState message={(docsQuery.error as Error).message} onRetry={() => { void docsQuery.refetch() }} />
      ) : blank ? (
        <div className="surface">
          {workers.length === 0 && !needsProject ? (
            <EmptyState
              icon={<FileUp size={22} strokeWidth={1.7} />}
              title="No workers yet"
              description="Induction documents are kept for each worker. Register a worker first."
              action={canRegister ? <Button variant="primary" icon={<UserPlus size={15} />} onClick={() => navigate('worker-registration')}>Register worker</Button> : undefined}
            />
          ) : (
            <EmptyState
              icon={<FileUp size={22} strokeWidth={1.7} />}
              title="No induction documents yet"
              description="Upload a worker’s ID proof, medical fitness or training record to have it checked."
              action={canRecord ? <Button variant="primary" icon={<FileUp size={15} />} onClick={() => setUploadOpen(true)}>Upload document</Button> : undefined}
            />
          )}
        </div>
      ) : (
        <RegisterPanel
          label="Induction documents"
          toolbar={many ? (
            <>
              <SearchField value={search} onChange={setSearch} label="Search induction documents by title, worker, company or type" placeholder="Search documents" className="w-full md:w-auto md:min-w-[14rem] md:flex-1" />
              {workerOptions.length > 1 && (
                <SelectField label="Worker" value={workerValue} onChange={setWorkerFilter} className="min-w-[10rem] flex-1 md:max-w-[13rem] md:flex-none" hideLabel>
                  <option value="">All workers</option>
                  {workerOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </SelectField>
              )}
              {typeOptions.length > 1 && (
                <SelectField label="Document type" value={typeValue} onChange={setTypeFilter} className="min-w-[10rem] flex-1 md:max-w-[13rem] md:flex-none" hideLabel>
                  <option value="">All types</option>
                  {typeOptions.map((type) => <option key={type} value={type}>{type}</option>)}
                </SelectField>
              )}
              <SelectField label="Sort order" value={sortValue} onChange={(value) => setSort(value as SortKey)} className="min-w-[10rem] flex-1 md:flex-none" hideLabel>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="worker">Worker name</option>
                <option value="status">Review status</option>
              </SelectField>
              {hasFilters && <Button variant="ghost" onClick={clearFilters}>Reset</Button>}
            </>
          ) : undefined}
        >
          {shown.length === 0 ? (
            <EmptyState title="No documents match" action={<Button variant="secondary" onClick={clearFilters}>Show all documents</Button>} className="py-10" />
          ) : (
            <ul className="divide-y divide-line-soft">
              {shown.map((doc) => (
                <InductionDocumentRow
                  key={doc.id}
                  doc={doc}
                  photoIndex={photoIndex}
                  canScreen={canScreen}
                  onOpen={() => setOpenId(doc.id)}
                  onDownload={() => { if (doc.attachments[0]) void download(doc.attachments[0]) }}
                  onDelete={() => setDeleting(doc)}
                />
              ))}
            </ul>
          )}
        </RegisterPanel>
      )}

      {uploadOpen && <UploadDialog workers={workers} documentTypes={documentTypes} defaultWorkerId={workerValue} onClose={() => setUploadOpen(false)} onDone={onUploaded} />}
      {openDoc && (
        <DocumentDialog
          key={openDoc.id}
          doc={openDoc}
          canScreen={canScreen}
          busyAttachmentId={busyAttachmentId}
          onDownload={(attachment) => { void download(attachment) }}
          onView={(attachment) => { void view(attachment) }}
          onClose={() => setOpenId(null)}
          onDone={onReviewed}
        />
      )}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent className="max-w-md" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>Delete this document?</DialogTitle>
            </DialogHeader>
            <DialogBody className="py-4">
              <p className="text-ui leading-relaxed text-ink-2">{titleOf(deleting)} of {deleting.workerName} and its file will be deleted. It can’t be undone.</p>
            </DialogBody>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" loading={deleteBusy} onClick={() => { void confirmDelete() }}>Delete document</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
