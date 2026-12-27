import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { CalendarClock, CalendarX2, Loader2, Lock, Plus, ShieldCheck, Upload, X } from 'lucide-react'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import {
  ApiError, MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, copyLegalAttachment, createLegalDocument, deleteLegalAttachment, deleteLegalDocument,
  fileToBase64, getLegalDocuments, isInlinePreviewable, updateLegalDocument, uploadLegalAttachment,
} from '../lib/api'
import type { AttachmentMeta, LegalDocument, LegalDocumentInput } from '../lib/types'
import { cn, formatBytes, formatDate, formatDateTime, todayISO, type Tone } from '../lib/utils'
import { DataTable } from '../components/ui/data-table'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuItem, DropdownMenuSeparator, MoreMenu } from '../components/ui/menu'
import { Badge, Button, PageHeader, RefreshButton } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { ErrorList, TextAreaField, TextField, actorRoleLabel, formInputClass, formLabelClass, useAttachmentActions } from '../components/workforce/shared'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const CATEGORIES = ['Statutory Licence', 'Labour Licence', 'Insurance Policy', 'Management System', 'Contract Agreement', 'Statutory Return', 'Safety Compliance', 'Other']
const CONFIDENTIALITY = ['Public', 'Internal', 'Confidential', 'Restricted']
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip'])
/** Documents expiring within this many days need renewal soon (the server uses the same window). */
const RENEWAL_DAYS = 60
/** Figures, search and filters appear from this many documents: fewer can be read at a glance. */
const TOOLS_FROM = 6

type ExpiryState = 'none' | 'expired' | 'expiring' | 'valid'

const EXPIRY_ORDER: ExpiryState[] = ['expired', 'expiring', 'valid', 'none']
const EXPIRY_LABEL: Record<ExpiryState, string> = { expired: 'Expired', expiring: 'Expiring soon', valid: 'Valid', none: 'No expiry date' }

function expiryState(doc: Pick<LegalDocument, 'expiryDate'>): ExpiryState {
  if (!doc.expiryDate) return 'none'
  if (doc.expiryDate < todayISO()) return 'expired'
  return doc.expiryDate <= todayISO(RENEWAL_DAYS) ? 'expiring' : 'valid'
}

function expiryMeta(doc: Pick<LegalDocument, 'expiryDate'>): { tone: Tone; label: string } {
  const state = expiryState(doc)
  if (state === 'none') return { tone: 'neutral', label: 'No expiry date' }
  if (state === 'expired') return { tone: 'critical', label: `Expired ${formatDate(doc.expiryDate)}` }
  if (state === 'expiring') return { tone: 'warning', label: `Expiring ${formatDate(doc.expiryDate)}` }
  return { tone: 'success', label: `Valid to ${formatDate(doc.expiryDate)}` }
}

/** Whole days from today to a YYYY-MM-DD date (negative when it has passed). */
function daysFromToday(iso: string): number {
  const today = new Date(`${todayISO()}T00:00:00`).getTime()
  return Math.round((new Date(`${iso}T00:00:00`).getTime() - today) / 86_400_000)
}

function relativeDays(days: number): string {
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return days > 0 ? `in ${days} days` : `${-days} days ago`
}

/** "in 4 days" or "12 days ago" for documents that need attention; nothing for the rest. */
function expiryWhen(doc: Pick<LegalDocument, 'expiryDate'>): string {
  const state = expiryState(doc)
  return state === 'expiring' || state === 'expired' ? relativeDays(daysFromToday(doc.expiryDate)) : ''
}

/**
 * The name to show for whoever stored or uploaded something. Account ids (such as the local developer account
 * "local-developer") are not names, so the role is shown instead, or nothing when the role is unknown.
 */
function personLabel(name: string | undefined, id: string | undefined, role?: string): string {
  const value = (name || id || '').trim()
  const looksLikeAccountId = !value || (value === id && /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(value))
  if (!looksLikeAccountId) return value
  return role ? actorRoleLabel(role) : ''
}

function fileTypeLabel(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index > 0 ? fileName.slice(index + 1).toUpperCase().slice(0, 5) : 'File'
}

/** "PDF, 183.5 KB. Uploaded by Asha, 12 Dec 2026, 10:30" */
function copyFacts(attachment: AttachmentMeta): string {
  const uploader = personLabel(attachment.uploaderName, attachment.uploadedBy, attachment.uploaderRole)
  return `${fileTypeLabel(attachment.fileName)}, ${formatBytes(attachment.sizeBytes)}. Uploaded ${uploader ? `by ${uploader}, ` : ''}${formatDateTime(attachment.createdAt)}`
}

/** Confidential and restricted papers carry a lock; public and internal ones need no mark. */
const isGuarded = (confidentiality: string) => confidentiality === 'Confidential' || confidentiality === 'Restricted'

const filterClass = 'field h-10 min-h-0 w-auto min-w-0 flex-1 cursor-pointer py-0 text-ui max-sm:basis-[40%] sm:max-w-[13rem] sm:flex-none'
const formSelectClass = cn(formInputClass, 'h-10 w-full cursor-pointer py-0 text-ui')
const dangerItemClass = 'text-critical data-[highlighted]:bg-critical-soft data-[highlighted]:text-critical'
/** One page of this list is short enough to show whole: the table grows with its rows and the page scrolls, not a box inside it. */
const WHOLE_TABLE = '[&>.muted-scroll]:max-h-none'
/** A list too short for search, filters or column choices: the table's tool row (its first block) is not drawn. */
const BARE_TABLE = '[&>div:first-child:has(button[aria-label="Columns_and_rows"])]:hidden'
/** Dialog buttons stay in view while a long form scrolls. */
const stickyFooter = 'sticky bottom-0 bg-surface'

// ---------- Add / edit document dialog ----------

interface LegalFormState {
  title: string
  documentNumber: string
  category: string
  party: string
  issueDate: string
  expiryDate: string
  confidentiality: string
  status: 'Active' | 'Archived'
  version: string
  tags: string
  notes: string
}

function formFromDocument(doc: LegalDocument | null): LegalFormState {
  if (!doc) return { title: '', documentNumber: '', category: 'Statutory Licence', party: '', issueDate: '', expiryDate: '', confidentiality: 'Internal', status: 'Active', version: '1.0', tags: '', notes: '' }
  return {
    title: doc.title, documentNumber: doc.documentNumber, category: doc.category, party: doc.party, issueDate: doc.issueDate, expiryDate: doc.expiryDate,
    confidentiality: doc.confidentiality, status: doc.status, version: doc.version, tags: doc.tags, notes: doc.notes,
  }
}

function LegalFormDialog({ editing, knownCategories, onClose, onSaved }: {
  editing: LegalDocument | null
  knownCategories: string[]
  onClose: () => void
  /** `files` are the scanned copies picked while adding a document; the page uploads them. */
  onSaved: (doc: LegalDocument, created: boolean, files: File[]) => void
}) {
  const [form, setForm] = useState<LegalFormState>(() => formFromDocument(editing))
  const [files, setFiles] = useState<File[]>([])
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof LegalFormState>(key: K, value: LegalFormState[K]) => setForm((current) => ({ ...current, [key]: value }))
  const categories = useMemo(() => [...new Set([...CATEGORIES, ...knownCategories])], [knownCategories])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (form.title.trim().length < 2) clientIssues.push('Enter the document’s title.')
    if (form.issueDate && form.expiryDate && form.expiryDate < form.issueDate) clientIssues.push('The expiry date is before the issue date. Check both dates.')
    if (clientIssues.length) { setIssues(clientIssues); return }
    const payload: LegalDocumentInput = {
      title: form.title.trim(), documentNumber: form.documentNumber.trim(), category: form.category, party: form.party.trim(),
      issueDate: form.issueDate, expiryDate: form.expiryDate, confidentiality: form.confidentiality, status: form.status,
      version: form.version.trim() || '1.0', tags: form.tags.trim(), notes: form.notes.trim(),
    }
    setSaving(true)
    setIssues([])
    try {
      const result = editing ? await updateLegalDocument(editing.id, payload) : await createLegalDocument(payload)
      onSaved(result.document, !editing, files)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="wide">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit document' : 'Add document'}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
              <TextField label="Document title" value={form.title} onChange={(value) => set('title', value)} required maxLength={200} className="sm:col-span-2" autoComplete="off" />
              <label className="block min-w-0">
                <span className={formLabelClass}>Category</span>
                <select value={form.category} onChange={(event) => set('category', event.target.value)} className={formSelectClass}>
                  {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              <TextField label="Document or licence number" value={form.documentNumber} onChange={(value) => set('documentNumber', value)} maxLength={80} autoComplete="off" />
              <TextField label="Issued by" value={form.party} onChange={(value) => set('party', value)} maxLength={160} className="sm:col-span-2" />
              <TextField label="Issue date" value={form.issueDate} onChange={(value) => set('issueDate', value)} type="date" maxLength={10} />
              <TextField label="Expiry date (if it expires)" value={form.expiryDate} onChange={(value) => set('expiryDate', value)} type="date" maxLength={10} />
              <label className="block min-w-0">
                <span className={formLabelClass}>Confidentiality</span>
                <select value={form.confidentiality} onChange={(event) => set('confidentiality', event.target.value)} className={formSelectClass}>
                  {CONFIDENTIALITY.map((level) => <option key={level} value={level}>{level}</option>)}
                </select>
              </label>
              <TextField label="Version" value={form.version} onChange={(value) => set('version', value)} maxLength={24} />
              {editing && (
                <label className="block min-w-0">
                  <span className={formLabelClass}>Status</span>
                  <select value={form.status} onChange={(event) => set('status', event.target.value === 'Archived' ? 'Archived' : 'Active')} className={formSelectClass}>
                    <option value="Active">Active</option>
                    <option value="Archived">Archived (replaced or no longer in force)</option>
                  </select>
                </label>
              )}
              <TextField label="Tags" value={form.tags} onChange={(value) => set('tags', value)} maxLength={200} hint="Words to search by, with commas between them." className={editing ? undefined : 'sm:col-span-2'} />
            </div>
            <TextAreaField label="Notes" value={form.notes} onChange={(value) => set('notes', value)} rows={2} maxLength={1000} />
            {!editing && (
              <label className="block min-w-0">
                <span className={formLabelClass}>Scanned copy</span>
                <input
                  type="file"
                  multiple
                  accept={UPLOAD_ACCEPT}
                  onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
                  className="block w-full min-w-0 cursor-pointer text-label text-ink-2 file:mr-3 file:h-10 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-line-control file:bg-surface file:px-3.5 file:text-label file:font-semibold file:text-ink hover:file:bg-surface-2"
                />
                <span className="mt-1.5 block text-meta leading-snug text-ink-3">A PDF, photo or Office file, up to 10 MB each. You can also add copies later.</span>
              </label>
            )}
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter className={stickyFooter}>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>{editing ? 'Save changes' : 'Add document'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Copy an existing attachment to another document ----------

function CopyAttachmentDialog({ targetDoc, presetSource, projectId, onClose, onDone }: {
  targetDoc: LegalDocument | null
  presetSource: AttachmentMeta | null
  projectId: string
  onClose: () => void
  onDone: (doc: LegalDocument, fileName: string) => void
}) {
  const allDocsQuery = useQuery({
    queryKey: ['legal-documents', projectId, 'all-copies'],
    queryFn: ({ signal }) => getLegalDocuments({ sort: 'newest' }, signal),
  })
  const docs = useMemo(() => allDocsQuery.data?.documents ?? [], [allDocsQuery.data])
  const [sourceId, setSourceId] = useState(presetSource?.id ?? '')
  const [targetId, setTargetId] = useState('')
  const [label, setLabel] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const allSources = useMemo(() => docs.flatMap((doc) => doc.attachments.map((attachment) => ({ attachment, doc }))), [docs])
  const sourceOptions = useMemo(() => allSources.filter((entry) => entry.attachment.entityId !== targetDoc?.id), [allSources, targetDoc])
  const selectedSource = allSources.find((entry) => entry.attachment.id === (presetSource?.id ?? sourceId))
  const destinationId = targetDoc?.id ?? targetId
  const destinationOptions = useMemo(() => docs.filter((doc) => doc.id !== selectedSource?.doc.id), [docs, selectedSource])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !selectedSource || !destinationId) return
    setSaving(true)
    setIssues([])
    try {
      const result = await copyLegalAttachment(destinationId, { attachmentId: selectedSource.attachment.id, label: label.trim() || undefined })
      onDone(result.document, selectedSource.attachment.fileName)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  const loading = allDocsQuery.isLoading

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="wide">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{targetDoc ? 'Reuse a copy' : 'Copy to another document'}</DialogTitle>
            <DialogDescription>
              {targetDoc
                ? `Add a file that is already stored on another document to “${targetDoc.title}”.`
                : <><span className="break-all font-semibold text-ink">{presetSource?.label || presetSource?.fileName}</span> stays on this document as well.</>}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {allDocsQuery.isError && !allDocsQuery.data ? (
              <ErrorState message={(allDocsQuery.error as Error).message} onRetry={() => { void allDocsQuery.refetch() }} compact />
            ) : loading ? (
              <div className="space-y-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
            ) : targetDoc ? (
              sourceOptions.length === 0 ? (
                <InlineAlert tone="info">No other document has a copy to reuse yet.</InlineAlert>
              ) : (
                <fieldset>
                  <legend className={formLabelClass}>Copy to reuse</legend>
                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {sourceOptions.map(({ attachment, doc }) => {
                      const checked = sourceId === attachment.id
                      return (
                        <label key={attachment.id} className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors', checked ? 'border-action bg-info-soft' : 'border-line-control hover:bg-surface-2')}>
                          <input type="radio" name="copy-source" value={attachment.id} checked={checked} onChange={() => setSourceId(attachment.id)} className="mt-1 size-4 accent-[var(--action)]" />
                          <span className="min-w-0 flex-1">
                            <span className="block break-all text-ui font-semibold leading-snug text-ink">{attachment.label || attachment.fileName}</span>
                            <span className="mt-0.5 block text-label text-ink-2">On {doc.title}</span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )
            ) : destinationOptions.length === 0 ? (
              <InlineAlert tone="info">Add another document first: a copy can only go to a different document.</InlineAlert>
            ) : (
              <label className="block min-w-0">
                <span className={formLabelClass}>Copy to</span>
                <select value={targetId} onChange={(event) => setTargetId(event.target.value)} className={formSelectClass}>
                  <option value="">Choose a document</option>
                  {destinationOptions.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}{doc.documentNumber ? `, ${doc.documentNumber}` : ''}</option>)}
                </select>
              </label>
            )}

            {selectedSource && destinationId && <TextField label="Name for the copy (optional)" value={label} onChange={setLabel} maxLength={120} />}
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter className={stickyFooter}>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving} disabled={loading || !selectedSource || !destinationId || selectedSource.attachment.entityId === destinationId}>Attach copy</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- One attached copy ----------

/** An attached copy: one button to open it, everything else in the menu so a removal is never one stray tap away. */
function VaultCopyRow({ attachment, busy, onView, onDownload, onCopy, onRemove }: {
  attachment: AttachmentMeta
  busy: boolean
  onView: (attachment: AttachmentMeta) => void
  onDownload: (attachment: AttachmentMeta) => void
  onCopy?: (attachment: AttachmentMeta) => void
  onRemove?: (attachment: AttachmentMeta) => void
}) {
  const previewable = isInlinePreviewable(attachment.mimeType)
  const name = attachment.label || attachment.fileName
  return (
    <li className="flex items-start gap-1.5 py-2.5">
      <div className="min-w-0 flex-1 pr-1.5">
        <div className="break-all text-ui font-semibold leading-snug text-ink">{name}</div>
        <div className="mt-0.5 break-words text-meta leading-snug text-ink-3">{attachment.label ? `${attachment.fileName}, ` : ''}{copyFacts(attachment)}</div>
      </div>
      <Button variant="secondary" size="sm" className="h-10" loading={busy} onClick={() => (previewable ? onView(attachment) : onDownload(attachment))} aria-label={`${previewable ? 'View' : 'Download'} ${name}`}>
        {previewable ? 'View' : 'Download'}
      </Button>
      {(previewable || onCopy || onRemove) && (
        <MoreMenu label={`More actions for ${name}`}>
          {previewable && <DropdownMenuItem onSelect={() => onDownload(attachment)}>Download</DropdownMenuItem>}
          {onCopy && <DropdownMenuItem onSelect={() => onCopy(attachment)}>Copy to another document</DropdownMenuItem>}
          {onRemove && (previewable || onCopy) && <DropdownMenuSeparator />}
          {onRemove && <DropdownMenuItem onSelect={() => onRemove(attachment)} className={dangerItemClass}>Remove this copy</DropdownMenuItem>}
        </MoreMenu>
      )}
    </li>
  )
}

// ---------- Details sheet ----------

function DocumentSheet({ doc, storedBy, canManage, canDelete, canRecord, canReuse, uploading, busyAttachmentId, onClose, onEdit, onDelete, onPickFiles, onCopyFrom, onCopyTo, onView, onDownload, onRemoveAttachment }: {
  doc: LegalDocument
  /** Who stored the document, already turned into a name or role (empty when unknown). */
  storedBy: string
  canManage: boolean
  canDelete: boolean
  canRecord: boolean
  /** Another document has a copy that could be reused here. */
  canReuse: boolean
  uploading: { fileName: string; index: number; total: number } | null
  busyAttachmentId: string | null
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
  onPickFiles: () => void
  onCopyFrom: () => void
  onCopyTo: (attachment: AttachmentMeta) => void
  onView: (attachment: AttachmentMeta) => void
  onDownload: (attachment: AttachmentMeta) => void
  onRemoveAttachment: (attachment: AttachmentMeta) => void
}) {
  const expiry = expiryMeta(doc)
  const when = expiryWhen(doc)
  const tags = doc.tags.split(',').map((tag) => tag.trim()).filter(Boolean)
  const busyUploading = Boolean(uploading)
  const projectHint = !canRecord ? 'Choose one project first' : undefined
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent variant="sheet" className="flex flex-col">
        <DialogHeader>
          <DialogTitle className="text-title sm:text-h3">{doc.title}</DialogTitle>
          <DialogDescription>
            {doc.category}{doc.documentNumber ? <>, <span className="tabular">{doc.documentNumber}</span></> : null}, version {doc.version}
          </DialogDescription>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={expiry.tone}>{expiry.label}</Badge>
            {when && <span className="text-label font-semibold text-ink-2">{when}</span>}
            {doc.status === 'Archived' && <Badge tone="neutral">Archived</Badge>}
            {isGuarded(doc.confidentiality) && <Badge tone="neutral" icon={<Lock size={12} />}>{doc.confidentiality}</Badge>}
          </div>
        </DialogHeader>
        <DialogBody className="flex-1 space-y-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-label">
            {doc.party && (
              <div className="col-span-2">
                <dt className="text-ink-3">Issued by</dt>
                <dd className="mt-0.5 font-semibold text-ink">{doc.party}</dd>
              </div>
            )}
            {doc.issueDate && (
              <div>
                <dt className="text-ink-3">Issued</dt>
                <dd className="mt-0.5 font-semibold text-ink">{formatDate(doc.issueDate)}</dd>
              </div>
            )}
            {!isGuarded(doc.confidentiality) && (
              <div>
                <dt className="text-ink-3">Confidentiality</dt>
                <dd className="mt-0.5 font-semibold text-ink">{doc.confidentiality}</dd>
              </div>
            )}
            <div className="col-span-2">
              <dt className="text-ink-3">Stored</dt>
              <dd className="mt-0.5 font-semibold text-ink">{storedBy ? `${storedBy}, ` : ''}{formatDateTime(doc.createdAt)}{doc.updatedAt !== doc.createdAt ? `. Updated ${formatDateTime(doc.updatedAt)}` : ''}</dd>
            </div>
          </dl>

          {(tags.length > 0 || doc.notes) && (
            <div className="space-y-2.5">
              {tags.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
                  {tags.map((tag) => <li key={tag} className="rounded-sm bg-surface-3 px-2 py-1 text-meta font-semibold text-ink-2">{tag}</li>)}
                </ul>
              )}
              {doc.notes && <p className="whitespace-pre-wrap break-words text-ui leading-relaxed text-ink-2">{doc.notes}</p>}
            </div>
          )}

          <section className="border-t border-line-soft pt-4" aria-labelledby="legal-copies-title">
            <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
              <h3 id="legal-copies-title" className="text-body font-semibold text-ink">
                Copies{doc.attachments.length > 0 && <span className="tabular ml-2 font-medium text-ink-3">{doc.attachments.length}</span>}
              </h3>
              {canManage && (
                <div className="flex items-center gap-1">
                  <Button variant="secondary" size="sm" className="h-10" icon={<Upload size={14} />} loading={busyUploading} disabled={!canRecord} title={projectHint} onClick={onPickFiles}>Attach copies</Button>
                  {canReuse && canRecord && !busyUploading && (
                    <MoreMenu label="More ways to add a copy">
                      <DropdownMenuItem onSelect={onCopyFrom}>Reuse a copy from another document</DropdownMenuItem>
                    </MoreMenu>
                  )}
                </div>
              )}
            </div>
            {uploading && (
              <p className="mt-2 flex items-center gap-2 text-label text-ink-2" role="status" aria-live="polite">
                <Loader2 size={15} className="shrink-0 animate-spin text-ink-3" aria-hidden="true" />
                <span className="min-w-0 truncate">Uploading {uploading.index} of {uploading.total}: {uploading.fileName}</span>
              </p>
            )}
            {doc.attachments.length === 0 ? (
              !uploading && <p className="mt-1 text-ui text-ink-2">No copies yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line-soft">
                {doc.attachments.map((attachment) => (
                  <VaultCopyRow
                    key={attachment.id}
                    attachment={attachment}
                    busy={busyAttachmentId === attachment.id}
                    onView={onView}
                    onDownload={onDownload}
                    onCopy={canManage && canRecord && !busyUploading ? onCopyTo : undefined}
                    onRemove={canManage && canRecord && !busyUploading ? onRemoveAttachment : undefined}
                  />
                ))}
              </ul>
            )}
          </section>
        </DialogBody>
        {canManage && (
          <DialogFooter className={cn(stickyFooter, 'justify-between')}>
            {canDelete ? (
              <Button variant="ghost" className="text-critical hover:bg-critical-soft hover:text-critical" disabled={!canRecord} title={projectHint} onClick={onDelete}>Delete</Button>
            ) : <span />}
            <Button variant="secondary" disabled={!canRecord} title={projectHint} onClick={onEdit}>Edit</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------- Page ----------

export function LegalDocumentsPage() {
  const { context, projectId } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const canView = Boolean(context?.canViewLegalDocs)
  const canManage = Boolean(context?.canManageLegalDocs)
  const canDelete = Boolean(context?.canDeleteLegalDocs)
  const needsProject = projectId === 'all'
  const canRecord = canManage && !needsProject

  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [expiryFilter, setExpiryFilter] = useState<ExpiryState | ''>('')
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [formDialog, setFormDialog] = useState<{ editing: LegalDocument | null } | null>(null)
  const [deleting, setDeleting] = useState<LegalDocument | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [removing, setRemoving] = useState<{ doc: LegalDocument; attachment: AttachmentMeta } | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [copyDialog, setCopyDialog] = useState<{ target: LegalDocument | null; source: AttachmentMeta | null } | null>(null)
  const [uploading, setUploading] = useState<{ docId: string; fileName: string; index: number; total: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadTargetRef = useRef<LegalDocument | null>(null)
  const { busyId: busyAttachmentId, download, view } = useAttachmentActions()

  // Every document in the project in one request (shared with the copy dialog); search and filters work on this list.
  const docsQuery = useQuery({
    queryKey: ['legal-documents', projectId, 'all-copies'],
    queryFn: ({ signal }) => getLegalDocuments({ sort: 'newest' }, signal),
    enabled: canView,
  })
  const documents = useMemo(() => docsQuery.data?.documents ?? [], [docsQuery.data])

  // What the filters can offer: a filter is shown only when it has at least two choices in these documents.
  const choices = useMemo(() => ({
    categories: [...new Set(documents.map((doc) => doc.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    statuses: [...new Set(documents.map((doc) => doc.status))],
    states: EXPIRY_ORDER.filter((state) => documents.some((doc) => expiryState(doc) === state)),
    years: [...new Set(documents.map((doc) => doc.issueDate.slice(0, 4)).filter(Boolean))].sort().reverse(),
  }), [documents])
  const months = useMemo(
    () => (year ? [...new Set(documents.filter((doc) => doc.issueDate.startsWith(year)).map((doc) => Number(doc.issueDate.slice(5, 7))))].filter(Boolean).sort((a, b) => a - b) : []),
    [documents, year],
  )

  const rows = useMemo(() => documents.filter((doc) => (
    (!category || doc.category === category)
    && (!statusFilter || doc.status === statusFilter)
    && (!expiryFilter || expiryState(doc) === expiryFilter)
    && (!year || doc.issueDate.startsWith(year))
    && (!month || Number(doc.issueDate.slice(5, 7)) === Number(month))
  )), [documents, category, statusFilter, expiryFilter, year, month])

  const expiryCounts = useMemo(() => {
    const counts: Record<ExpiryState, number> = { none: 0, expired: 0, expiring: 0, valid: 0 }
    let next: LegalDocument | null = null
    for (const doc of documents) {
      const state = expiryState(doc)
      counts[state] += 1
      if (state === 'expiring' && (!next || doc.expiryDate < next.expiryDate)) next = doc
    }
    return { ...counts, next }
  }, [documents])

  const columns = useMemo<LegacyColumnDef<LegalDocument, any>[]>(() => [
    {
      id: 'document', header: 'Document', accessorFn: (doc) => doc.title, size: 380, meta: { mobile: 'primary' },
      cell: ({ row }) => {
        const doc = row.original
        const archived = doc.status === 'Archived'
        const copies = doc.attachments.length
        return (
          <div className="min-w-0 py-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn('min-w-0 break-words text-ui font-semibold leading-snug', archived ? 'text-ink-2' : 'text-ink')}>{doc.title}</span>
              {archived && <Badge tone="neutral">Archived</Badge>}
            </div>
            <div className="mt-0.5 text-label leading-snug text-ink-2">
              {doc.category}
              {doc.documentNumber && <>, <span className="tabular">{doc.documentNumber}</span></>}
              {isGuarded(doc.confidentiality) && <span className="whitespace-nowrap">, <Lock size={12} className="mb-0.5 inline" aria-hidden="true" /> {doc.confidentiality}</span>}
              {/* On a phone the copies column is not drawn: the count joins this line. */}
              {copies > 0 && <span className="whitespace-nowrap md:hidden">, {copies} {copies === 1 ? 'copy' : 'copies'}</span>}
            </div>
          </div>
        )
      },
    },
    {
      id: 'party', header: 'Issued by', accessorFn: (doc) => doc.party, size: 240, meta: { mobileHidden: true },
      cell: ({ row }) => {
        const doc = row.original
        if (!doc.party && !doc.issueDate) return <span className="text-ink-3">—</span>
        return (
          <div className="min-w-0">
            {doc.party && <div className="truncate text-label text-ink" title={doc.party}>{doc.party}</div>}
            {doc.issueDate && <div className="whitespace-nowrap text-meta text-ink-3">Issued {formatDate(doc.issueDate)}</div>}
          </div>
        )
      },
    },
    {
      // A document that never expires sorts after every dated one.
      id: 'expiry', header: 'Expiry', accessorFn: (doc) => doc.expiryDate || '9999-12-31', size: 210, meta: { mobile: 'inline' },
      cell: ({ row }) => {
        const expiry = expiryMeta(row.original)
        const when = expiryWhen(row.original)
        return (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Badge tone={expiry.tone}>{expiry.label}</Badge>
            {when && <span className="whitespace-nowrap text-meta font-semibold text-ink-2">{when}</span>}
          </div>
        )
      },
    },
    {
      id: 'copies', header: 'Copies', accessorFn: (doc) => doc.attachments.length, size: 90, meta: { align: 'right', mobileHidden: true },
      cell: ({ row }) => (row.original.attachments.length ? <span className="tabular">{row.original.attachments.length}</span> : <span className="text-ink-3">—</span>),
    },
  ], [])

  // The open document follows the latest data.
  const openDoc = openId ? documents.find((doc) => doc.id === openId) ?? null : null

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['legal-documents'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }
  const clearFilters = () => { setSearch(''); setCategory(''); setStatusFilter(''); setExpiryFilter(''); setYear(''); setMonth('') }
  const showExpiry = (state: ExpiryState) => setExpiryFilter((current) => (current === state ? '' : state))
  const openAdd = () => setFormDialog({ editing: null })

  const pickFiles = (doc: LegalDocument) => {
    if (!canRecord || uploading) return
    uploadTargetRef.current = doc
    if (fileInputRef.current) { fileInputRef.current.value = ''; fileInputRef.current.click() }
  }

  const uploadFiles = async (doc: LegalDocument, files: File[]) => {
    const accepted: File[] = []
    const failed: string[] = []
    for (const file of files) {
      const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : ''
      if (!ALLOWED_EXTENSIONS.has(extension)) failed.push(`${file.name}: this kind of file can’t be stored.`)
      else if (file.size === 0) failed.push(`${file.name} is empty.`)
      else if (file.size > MAX_UPLOAD_BYTES) failed.push(`${file.name} is ${formatBytes(file.size)}. The most is 10 MB.`)
      else accepted.push(file)
    }
    let stored = 0
    for (let index = 0; index < accepted.length; index += 1) {
      const file = accepted[index]
      setUploading({ docId: doc.id, fileName: file.name, index: index + 1, total: accepted.length })
      try {
        const dataBase64 = await fileToBase64(file)
        await uploadLegalAttachment(doc.id, { fileName: file.name, dataBase64 })
        stored += 1
      } catch (error) {
        failed.push(`${file.name}: ${(error as Error).message}`)
      }
    }
    setUploading(null)
    if (stored) {
      invalidate()
      toast.success(`${stored} cop${stored === 1 ? 'y' : 'ies'} attached to ${doc.title}`)
    }
    if (failed.length) toast.error(`${failed.length} file${failed.length === 1 ? '' : 's'} not attached`, failed.join(' '))
  }

  const onSaved = (doc: LegalDocument, created: boolean, files: File[]) => {
    setFormDialog(null)
    invalidate()
    if (created) setOpenId(doc.id)
    toast.success(created ? `${doc.title} added` : `${doc.title} updated`)
    if (files.length) void uploadFiles(doc, files)
  }

  const onCopied = (doc: LegalDocument, fileName: string) => {
    setCopyDialog(null)
    invalidate()
    toast.success(`${fileName} copied to ${doc.title}`)
  }

  const confirmRemoveAttachment = async () => {
    if (!removing || removeBusy) return
    setRemoveBusy(true)
    try {
      await deleteLegalAttachment(removing.doc.id, removing.attachment.id)
      toast.success(`${removing.attachment.label || removing.attachment.fileName} removed`)
      setRemoving(null)
      invalidate()
    } catch (error) {
      toast.error('Copy not removed', (error as Error).message)
    } finally {
      setRemoveBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteLegalDocument(deleting.id)
      toast.success(`${deleting.title} deleted`)
      if (openId === deleting.id) setOpenId(null)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('Document not deleted', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Legal document vault" />
        <div className="surface">
          <EmptyState title="Your role can’t open the legal vault" description="Administrators, the safety manager and safety officers keep the legal documents." />
        </div>
      </div>
    )
  }

  const showTools = documents.length >= TOOLS_FROM
  const nextDays = expiryCounts.next ? daysFromToday(expiryCounts.next.expiryDate) : null
  const kpis: KpiItem[] = [
    {
      id: 'expired', label: 'Expired', value: expiryCounts.expired, icon: CalendarX2, tone: 'critical',
      onClick: () => showExpiry('expired'), active: expiryFilter === 'expired', actionLabel: `Show only the ${expiryCounts.expired} expired documents`,
    },
    {
      id: 'expiring', label: `Expiring within ${RENEWAL_DAYS} days`, value: expiryCounts.expiring, icon: CalendarClock, tone: 'warning',
      hint: expiryCounts.next && nextDays !== null ? `Next: ${expiryCounts.next.title}, ${relativeDays(nextDays)}` : undefined,
      onClick: () => showExpiry('expiring'), active: expiryFilter === 'expiring', actionLabel: `Show only the ${expiryCounts.expiring} documents expiring within ${RENEWAL_DAYS} days`,
    },
    {
      id: 'valid', label: 'Valid', value: expiryCounts.valid, icon: ShieldCheck, tone: 'success',
      onClick: () => showExpiry('valid'), active: expiryFilter === 'valid', actionLabel: `Show only the ${expiryCounts.valid} valid documents`,
    },
  ]

  // A figure that stands at zero is also a filter with nothing behind it, so it is left out.
  const shownKpis = kpis.filter((item) => item.value !== 0)

  const filtersOn = Boolean(search.trim() || category || statusFilter || expiryFilter || year || month)
  const filters = showTools ? (
    <>
      {choices.categories.length > 1 && (
        <select value={category} onChange={(event) => setCategory(event.target.value)} className={filterClass} aria-label="Filter by category">
          <option value="">All categories</option>
          {choices.categories.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      )}
      {choices.states.length > 1 ? (
        <select value={expiryFilter} onChange={(event) => setExpiryFilter(event.target.value as ExpiryState | '')} className={filterClass} aria-label="Filter by expiry">
          <option value="">Any expiry</option>
          {choices.states.map((state) => <option key={state} value={state}>{EXPIRY_LABEL[state]}</option>)}
        </select>
      ) : expiryFilter ? (
        <button type="button" onClick={() => setExpiryFilter('')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-action bg-info-soft px-3 text-label font-semibold text-ink transition-colors hover:bg-surface-3" aria-label={`Stop showing only: ${EXPIRY_LABEL[expiryFilter]}`}>
          {EXPIRY_LABEL[expiryFilter]}
          <X size={15} className="text-ink-2" aria-hidden="true" />
        </button>
      ) : null}
      {choices.statuses.length > 1 && (
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={filterClass} aria-label="Filter by status">
          <option value="">Active and archived</option>
          <option value="Active">Active</option>
          <option value="Archived">Archived</option>
        </select>
      )}
      {choices.years.length > 1 && (
        <select value={year} onChange={(event) => { setYear(event.target.value); setMonth('') }} className={filterClass} aria-label="Filter by issue year">
          <option value="">Issued any year</option>
          {choices.years.map((option) => <option key={option} value={option}>Issued in {option}</option>)}
        </select>
      )}
      {year && months.length > 1 && (
        <select value={month} onChange={(event) => setMonth(event.target.value)} className={filterClass} aria-label="Filter by issue month">
          <option value="">Any month</option>
          {months.map((number) => <option key={number} value={String(number)}>{MONTHS[number - 1]}</option>)}
        </select>
      )}
    </>
  ) : undefined

  return (
    <div className="space-y-6">
      <PageHeader
        title="Legal document vault"
        actions={
          <>
            <RefreshButton onClick={() => { void docsQuery.refetch() }} busy={docsQuery.isFetching} />
            {canManage && (
              <Button variant="primary" icon={<Plus size={15} />} disabled={needsProject} title={needsProject ? 'Choose one project first' : undefined} onClick={openAdd}>Add document</Button>
            )}
          </>
        }
      />

      {canManage && needsProject && <InlineAlert tone="warning">Choose one project in the top bar to add documents or copies.</InlineAlert>}

      {showTools && <KpiStrip items={shownKpis} hideWhenEmpty label="Legal documents by expiry" />}

      {docsQuery.isError && !docsQuery.data ? (
        <ErrorState message={(docsQuery.error as Error).message} onRetry={() => { void docsQuery.refetch() }} />
      ) : (
        <DataTable<LegalDocument>
          tableId="legal-documents"
          className={cn(WHOLE_TABLE, !showTools && BARE_TABLE)}
          data={rows}
          columns={columns}
          getRowId={(doc) => doc.id}
          loading={docsQuery.isLoading}
          blank={documents.length === 0}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search documents"
          hideSearch={!showTools}
          filters={filters}
          onRowClick={(doc) => setOpenId(doc.id)}
          initialPageSize={25}
          emptyTitle={documents.length === 0 ? 'No legal documents yet' : 'No documents match'}
          emptyDescription={documents.length > 0 ? undefined : canRecord ? 'Keep licences, insurance policies and certificates here with their scanned copies.' : canManage ? 'Choose one project in the top bar, then add the first document.' : 'The safety team or an administrator adds legal documents here.'}
          emptyAction={documents.length === 0
            ? (canRecord ? <Button variant="secondary" icon={<Plus size={15} />} onClick={openAdd}>Add document</Button> : undefined)
            : (filtersOn ? <Button size="sm" variant="secondary" onClick={clearFilters}>Clear filters</Button> : undefined)}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        className="sr-only"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          const target = uploadTargetRef.current
          uploadTargetRef.current = null
          if (target && files.length) void uploadFiles(target, files)
        }}
      />

      {uploading && !openDoc && (
        <div className="fixed bottom-24 left-1/2 z-[70] flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 shadow-pop lg:bottom-6" role="status" aria-live="polite">
          <Loader2 size={16} className="shrink-0 animate-spin text-ink-3" aria-hidden="true" />
          <span className="min-w-0 truncate text-ui text-ink">Uploading {uploading.index} of {uploading.total}: {uploading.fileName}</span>
        </div>
      )}

      {openDoc && (
        <DocumentSheet
          doc={openDoc}
          storedBy={personLabel(openDoc.createdByName, openDoc.createdBy, openDoc.createdBy && openDoc.createdBy === context?.actorId ? context?.role : undefined)}
          canManage={canManage}
          canDelete={canDelete}
          canRecord={canRecord}
          canReuse={documents.some((doc) => doc.id !== openDoc.id && doc.attachments.length > 0)}
          uploading={uploading && uploading.docId === openDoc.id ? uploading : null}
          busyAttachmentId={busyAttachmentId}
          onClose={() => setOpenId(null)}
          onEdit={() => setFormDialog({ editing: openDoc })}
          onDelete={() => setDeleting(openDoc)}
          onPickFiles={() => pickFiles(openDoc)}
          onCopyFrom={() => setCopyDialog({ target: openDoc, source: null })}
          onCopyTo={(attachment) => setCopyDialog({ target: null, source: attachment })}
          onView={(attachment) => { void view(attachment) }}
          onDownload={(attachment) => { void download(attachment) }}
          onRemoveAttachment={(attachment) => setRemoving({ doc: openDoc, attachment })}
        />
      )}

      {formDialog && <LegalFormDialog editing={formDialog.editing} knownCategories={choices.categories} onClose={() => setFormDialog(null)} onSaved={onSaved} />}

      {copyDialog && <CopyAttachmentDialog targetDoc={copyDialog.target} presetSource={copyDialog.source} projectId={projectId} onClose={() => setCopyDialog(null)} onDone={onCopied} />}

      <Dialog open={Boolean(removing)} onOpenChange={(open) => { if (!open && !removeBusy) setRemoving(null) }}>
        {removing && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove this copy?</DialogTitle>
              <DialogDescription><span className="break-all font-semibold text-ink">{removing.attachment.label || removing.attachment.fileName}</span> is deleted from this document. This cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRemoving(null)} disabled={removeBusy}>Cancel</Button>
              <Button variant="danger" loading={removeBusy} onClick={() => { void confirmRemoveAttachment() }}>Remove copy</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="pr-6">Delete “{deleting.title}”?</DialogTitle>
              <DialogDescription>
                {deleting.attachments.length > 0 && `Its ${deleting.attachments.length === 1 ? 'copy is' : `${deleting.attachments.length} copies are`} deleted with it. `}This cannot be undone.
              </DialogDescription>
            </DialogHeader>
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
