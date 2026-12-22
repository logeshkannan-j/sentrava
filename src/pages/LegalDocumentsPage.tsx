import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays, Copy, Download, Eye, FileText, FolderLock, FolderOpen, HardDrive, Loader2, MoreHorizontal, Paperclip, Pencil, Plus, RefreshCw, Search, Trash2, Upload,
} from 'lucide-react'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import {
  ApiError, MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, copyLegalAttachment, createLegalDocument, deleteLegalAttachment, deleteLegalDocument,
  fileToBase64, getLegalDocuments, isInlinePreviewable, updateLegalDocument, uploadLegalAttachment,
} from '../lib/api'
import type { AttachmentMeta, LegalDocument, LegalDocumentInput } from '../lib/types'
import { cn, formatBytes, formatDate, formatDateTime, type Tone } from '../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiCard } from '../components/ui/kpi-card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/menu'
import { Badge, Button, IconButton, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import {
  ErrorList, SelectField, TextAreaField, TextField, actorRoleLabel, formInputClass, formLabelClass, useAttachmentActions, useDebouncedValue,
} from '../components/workforce/shared'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const CATEGORIES = ['Statutory Licence', 'Labour Licence', 'Insurance Policy', 'Management System', 'Contract Agreement', 'Statutory Return', 'Safety Compliance', 'Other']
const CONFIDENTIALITY = ['Public', 'Internal', 'Confidential', 'Restricted']
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip'])

function expiryMeta(doc: Pick<LegalDocument, 'expiryDate'>): { tone: Tone; label: string } {
  if (!doc.expiryDate) return { tone: 'neutral', label: 'No expiry date' }
  const today = new Date().toISOString().slice(0, 10)
  if (doc.expiryDate < today) return { tone: 'critical', label: `Expired ${formatDate(doc.expiryDate)}` }
  const soon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10)
  if (doc.expiryDate <= soon) return { tone: 'warning', label: `Expiring ${formatDate(doc.expiryDate)}` }
  return { tone: 'success', label: `Valid to ${formatDate(doc.expiryDate)}` }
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
  return index > 0 ? fileName.slice(index + 1).toUpperCase().slice(0, 5) : 'FILE'
}

function confidentialityTone(value: string): Tone {
  if (value === 'Restricted') return 'critical'
  if (value === 'Confidential') return 'warning'
  if (value === 'Public') return 'info'
  return 'neutral'
}

// ---------- Store / edit legal document dialog ----------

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
  onSaved: (doc: LegalDocument, created: boolean) => void
}) {
  const [form, setForm] = useState<LegalFormState>(() => formFromDocument(editing))
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof LegalFormState>(key: K, value: LegalFormState[K]) => setForm((current) => ({ ...current, [key]: value }))
  const categories = useMemo(() => [...new Set([...CATEGORIES, ...knownCategories])], [knownCategories])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (form.title.trim().length < 2) clientIssues.push('Document title is required (at least 2 characters).')
    if (form.issueDate && form.expiryDate && form.expiryDate < form.issueDate) clientIssues.push('Expiry date cannot be before the issue date.')
    if (form.title.trim().length > 200) clientIssues.push('Document title must be 200 characters or fewer.')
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
      onSaved(result.document, !editing)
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
            <DialogTitle>{editing ? 'Edit legal document' : 'Store legal document'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Update the register entry. Attached copies and their uploader history are kept as they are.' : 'Create the register entry with version, expiry and confidentiality. Attach scanned copies from the document card after saving.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Document title" value={form.title} onChange={(value) => set('title', value)} placeholder="e.g. Factory Licence — Metro Rail Depot" required maxLength={200} className="sm:col-span-2" autoComplete="off" />
              <TextField label="Document / licence number" value={form.documentNumber} onChange={(value) => set('documentNumber', value)} placeholder="e.g. FL/TN/2026/0412" maxLength={80} />
              <label className="block min-w-0">
                <span className={formLabelClass}>Category</span>
                <select value={form.category} onChange={(event) => set('category', event.target.value)} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Category">
                  {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              <TextField label="Issuing authority / party" value={form.party} onChange={(value) => set('party', value)} placeholder="e.g. Directorate of Industrial Safety & Health" maxLength={160} className="sm:col-span-2" />
              <TextField label="Issue date" value={form.issueDate} onChange={(value) => set('issueDate', value)} type="date" maxLength={10} />
              <TextField label="Expiry date" value={form.expiryDate} onChange={(value) => set('expiryDate', value)} type="date" maxLength={10} hint="Leave blank if the document does not expire." />
              <label className="block min-w-0">
                <span className={formLabelClass}>Confidentiality</span>
                <select value={form.confidentiality} onChange={(event) => set('confidentiality', event.target.value)} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Confidentiality">
                  {CONFIDENTIALITY.map((level) => <option key={level} value={level}>{level}</option>)}
                </select>
              </label>
              <label className="block min-w-0">
                <span className={formLabelClass}>Status</span>
                <select value={form.status} onChange={(event) => set('status', event.target.value === 'Archived' ? 'Archived' : 'Active')} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Status">
                  <option value="Active">Active — in force</option>
                  <option value="Archived">Archived — superseded / historical</option>
                </select>
              </label>
              <TextField label="Version" value={form.version} onChange={(value) => set('version', value)} placeholder="1.0" maxLength={24} />
              <TextField label="Tags" value={form.tags} onChange={(value) => set('tags', value)} placeholder="comma, separated, keywords" maxLength={200} hint="Used by search." />
            </div>
            <TextAreaField label="Notes" value={form.notes} onChange={(value) => set('notes', value)} rows={2} maxLength={1000} placeholder="Renewal dates, original copy location or other remarks" />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} icon={editing ? <Pencil size={13} /> : <Plus size={13} />}>{editing ? 'Save changes' : 'Store document'}</Button>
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
  const targetDocResolved = docs.find((doc) => doc.id === destinationId) ?? targetDoc

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (!selectedSource) clientIssues.push('Choose the stored copy you want to reuse.')
    if (!destinationId) clientIssues.push('Choose the document that should receive the copy.')
    else if (selectedSource && selectedSource.attachment.entityId === destinationId) clientIssues.push('That copy already belongs to the destination document. Pick a different document.')
    if (label.trim().length > 120) clientIssues.push('Copy label must be 120 characters or fewer.')
    if (clientIssues.length || !selectedSource) { setIssues(clientIssues); return }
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
            <DialogTitle>{targetDoc ? 'Copy from another document' : 'Copy to another document'}</DialogTitle>
            <DialogDescription>
              {targetDoc
                ? `Reuse a stored copy from the vault inside “${targetDoc.title}”. The file bytes, filename and uploader history are copied; the original stays untouched.`
                : `Copy “${presetSource?.fileName ?? 'this file'}” into another legal document in this project. The source document is not changed.`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {allDocsQuery.isError && !allDocsQuery.data ? (
              <ErrorState message={(allDocsQuery.error as Error).message} onRetry={() => { void allDocsQuery.refetch() }} compact />
            ) : loading ? (
              <div className="space-y-2"><Skeleton className="h-14 w-full rounded-xl" /><Skeleton className="h-14 w-full rounded-xl" /><Skeleton className="h-9 w-40" /></div>
            ) : targetDoc ? (
              sourceOptions.length === 0 ? (
                <InlineAlert tone="info" title="No copies to reuse yet">Other documents in this project do not have any attached copies. Upload a copy from a document card first, or use “Attach copies” on this document.</InlineAlert>
              ) : (
                <fieldset>
                  <legend className={formLabelClass}>Stored copy to reuse</legend>
                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {sourceOptions.map(({ attachment, doc }) => {
                      const checked = sourceId === attachment.id
                      return (
                        <label key={attachment.id} className={cn('flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors', checked ? 'border-gold-bright/60 bg-gold-soft/60' : 'border-line bg-surface-2/50 hover:border-ink-3/40')}>
                          <input type="radio" name="copy-source" value={attachment.id} checked={checked} onChange={() => setSourceId(attachment.id)} className="mt-1 size-4 accent-[var(--gold-bright)]" />
                          <span className="min-w-0 flex-1">
                            <span className="block break-all text-[12.5px] font-bold leading-snug text-ink">{attachment.fileName}</span>
                            <span className="mt-0.5 block text-[11px] font-semibold text-ink-2">{doc.title}</span>
                            <span className="mt-0.5 block text-[10.5px] text-ink-3">
                              {attachment.label ? `${attachment.label} · ` : ''}{formatBytes(attachment.sizeBytes)} · uploaded {personLabel(attachment.uploaderName, attachment.uploadedBy, attachment.uploaderRole) ? `by ${personLabel(attachment.uploaderName, attachment.uploadedBy, attachment.uploaderRole)} · ` : ''}{formatDateTime(attachment.createdAt)}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )
            ) : (
              <>
                {(presetSource || selectedSource) && (
                  <div className="rounded-xl border border-line bg-surface-2/60 px-3 py-2.5">
                    <div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">Copy being reused</div>
                    <div className="mt-0.5 break-all text-[12.5px] font-bold text-ink">{selectedSource?.attachment.fileName}</div>
                    <div className="mt-0.5 text-[11px] text-ink-2">From: {selectedSource?.doc.title ?? 'current document'}</div>
                    {selectedSource && <div className="mt-0.5 text-[10.5px] text-ink-3">{formatBytes(selectedSource.attachment.sizeBytes)} · uploaded {personLabel(selectedSource.attachment.uploaderName, selectedSource.attachment.uploadedBy, selectedSource.attachment.uploaderRole) ? `by ${personLabel(selectedSource.attachment.uploaderName, selectedSource.attachment.uploadedBy, selectedSource.attachment.uploaderRole)} · ` : ''}{formatDateTime(selectedSource.attachment.createdAt)}</div>}
                  </div>
                )}
                {destinationOptions.length === 0 ? (
                  <InlineAlert tone="info" title="No other legal document available">Store another legal document first — a copy can only be attached to a different document.</InlineAlert>
                ) : (
                  <label className="block min-w-0">
                    <span className={formLabelClass}>Destination document<span className="ml-0.5 text-critical">*</span></span>
                    <select value={targetId} onChange={(event) => setTargetId(event.target.value)} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Destination document">
                      <option value="">Select destination document…</option>
                      {destinationOptions.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}{doc.documentNumber ? ` · ${doc.documentNumber}` : ''}</option>)}
                    </select>
                  </label>
                )}
              </>
            )}

            {targetDocResolved && selectedSource && (
              <>
                <TextField label="Copy label (optional)" value={label} onChange={setLabel} placeholder="e.g. Cross-reference copy for site display" maxLength={120} hint="Shown on the attached copy. Leave blank to label it as a copy of the original." />
                <p className="text-[10.5px] leading-relaxed text-ink-3">The copy will be attached to <span className="font-bold text-ink-2">{targetDocResolved.title}</span> with your name and the current time as the uploader stamp. The original attachment stays on its document.</p>
              </>
            )}
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} disabled={loading || !selectedSource || !destinationId || selectedSource.attachment.entityId === destinationId} icon={<Copy size={13} />}>Attach copy</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- One attached copy ----------

/**
 * An attached copy: View and Download up front; copying and removing sit in the “…” menu so a removal is
 * never one stray tap away (removing still asks for confirmation).
 */
function VaultCopyRow({ attachment, busy, onView, onDownload, onCopy, onRemove }: {
  attachment: AttachmentMeta
  busy: boolean
  onView: (attachment: AttachmentMeta) => void
  onDownload: (attachment: AttachmentMeta) => void
  onCopy?: (attachment: AttachmentMeta) => void
  onRemove?: (attachment: AttachmentMeta) => void
}) {
  const previewable = isInlinePreviewable(attachment.mimeType)
  const uploader = personLabel(attachment.uploaderName, attachment.uploadedBy, attachment.uploaderRole)
  const actionClass = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-[0.6rem] border border-line bg-surface px-2.5 text-[11.5px] font-bold text-ink transition-colors hover:border-ink-3/50 hover:bg-surface-3 disabled:pointer-events-none disabled:opacity-50'
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-3">
      <div className="flex items-start gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-2" aria-hidden="true">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 break-all text-[12.5px] font-bold leading-snug text-ink">{attachment.label || attachment.fileName}</span>
            <Badge tone="neutral">{fileTypeLabel(attachment.fileName)}</Badge>
            <span className="font-mono text-[10.5px] font-semibold text-ink-3">{formatBytes(attachment.sizeBytes)}</span>
          </div>
          {attachment.label && <div className="mt-0.5 break-all text-[10.5px] text-ink-3">{attachment.fileName}</div>}
          <div className="mt-1 text-[10.5px] text-ink-3">
            Uploaded {uploader && <>by <span className="font-bold text-ink-2">{uploader}</span> · </>}<time dateTime={attachment.createdAt}>{formatDateTime(attachment.createdAt)}</time>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {previewable && (
              <button type="button" disabled={busy} onClick={() => onView(attachment)} className={actionClass} aria-label={`View ${attachment.fileName} in a new tab`}>
                <Eye size={13} /> View
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => onDownload(attachment)} className={actionClass} aria-label={`Download ${attachment.fileName}`}>
              <Download size={13} /> Download
            </button>
          </div>
        </div>
        {(onCopy || onRemove) && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <IconButton label={`More actions for ${attachment.fileName}`} className="-mr-1 -mt-1 size-8" disabled={busy}><MoreHorizontal size={16} /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {onCopy && <DropdownMenuItem onSelect={() => onCopy(attachment)}><Copy size={14} />Copy to another document</DropdownMenuItem>}
              {onCopy && onRemove && <DropdownMenuSeparator />}
              {onRemove && <DropdownMenuItem onSelect={() => onRemove(attachment)} className="text-critical data-[highlighted]:bg-critical-soft data-[highlighted]:text-critical"><Trash2 size={14} />Remove this copy…</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

// ---------- Document card ----------

function LegalDocumentCard({ doc, storedBy, canManage, canDelete, canRecord, uploading, onEdit, onDelete, onPickFiles, onCopyFrom, onCopyTo, onView, onDownload, onRemoveAttachment, busyAttachmentId }: {
  doc: LegalDocument
  /** Who stored the document, already turned into a name or role (empty when unknown). */
  storedBy: string
  canManage: boolean
  canDelete: boolean
  canRecord: boolean
  uploading: boolean
  onEdit: () => void
  onDelete: () => void
  onPickFiles: () => void
  onCopyFrom: () => void
  onCopyTo: (attachment: AttachmentMeta) => void
  onView: (attachment: AttachmentMeta) => void
  onDownload: (attachment: AttachmentMeta) => void
  onRemoveAttachment: (attachment: AttachmentMeta) => void
  busyAttachmentId: string | null
}) {
  const expiry = expiryMeta(doc)
  const tags = doc.tags.split(',').map((tag) => tag.trim()).filter(Boolean)
  return (
    <article className="surface flex flex-col p-4 sm:p-5" aria-label={doc.title}>
      <div className="flex items-start gap-3">
        <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl border', doc.status === 'Archived' ? 'border-line bg-surface-2 text-ink-3' : 'border-gold-bright/35 bg-gold-soft text-gold')} aria-hidden="true">
          {doc.status === 'Archived' ? <FolderLock size={18} /> : <FolderOpen size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="violet">{doc.category}</Badge>
            <Badge tone={doc.status === 'Active' ? 'success' : 'neutral'} dot>{doc.status}</Badge>
            <Badge tone={expiry.tone}>{expiry.label}</Badge>
            <Badge tone={confidentialityTone(doc.confidentiality)}>{doc.confidentiality}</Badge>
          </div>
          <h3 className="mt-2 font-display text-[16px] font-semibold leading-snug tracking-[-0.01em] text-ink">{doc.title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-3">
            {doc.documentNumber && <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-2">{doc.documentNumber}</span>}
            <span>Version {doc.version}</span>
          </div>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-xl border border-line-soft bg-surface-2/50 px-3 py-2.5 text-[10.5px] sm:grid-cols-4">
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Issued</dt>
          <dd className="mt-0.5 font-semibold text-ink-2">{doc.issueDate ? formatDate(doc.issueDate) : '—'}</dd>
        </div>
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Expiry</dt>
          <dd className={cn('mt-0.5 font-semibold', expiry.tone === 'critical' ? 'text-critical' : expiry.tone === 'warning' ? 'text-warning' : 'text-ink-2')}>{doc.expiryDate ? formatDate(doc.expiryDate) : 'No expiry'}</dd>
        </div>
        <div className="col-span-2">
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Issuing authority / party</dt>
          <dd className="mt-0.5 font-semibold text-ink-2">{doc.party || '—'}</dd>
        </div>
        <div className="col-span-2 sm:col-span-4">
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Stored</dt>
          <dd className="mt-0.5 font-semibold text-ink-2">{storedBy ? `${storedBy} · ` : ''}{formatDateTime(doc.createdAt)}{doc.updatedAt !== doc.createdAt ? ` · updated ${formatDateTime(doc.updatedAt)}` : ''}</dd>
        </div>
      </dl>

      {tags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {tags.map((tag) => <span key={tag} className="rounded-full border border-line bg-surface-2/70 px-2.5 py-1 text-[10.5px] font-semibold text-ink-2">#{tag}</span>)}
        </div>
      )}
      {doc.notes && <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink-2">{doc.notes}</p>}

      <div className="mt-3.5 rounded-xl border border-line bg-surface-2/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="eyebrow flex items-center gap-1.5"><Paperclip size={12} /> Attached copies · {doc.attachments.length}</div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="secondary" size="xs" icon={<Upload size={12} />} loading={uploading} disabled={!canRecord || uploading} title={!canRecord ? 'Select a specific project to attach copies' : undefined} onClick={onPickFiles}>Attach copies</Button>
              <Button variant="secondary" size="xs" icon={<Copy size={12} />} disabled={!canRecord || uploading} title={!canRecord ? 'Select a specific project to reuse a copy' : undefined} onClick={onCopyFrom}>Reuse a copy</Button>
            </div>
          )}
        </div>
        {doc.attachments.length === 0 ? (
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
            No scanned copy yet.{canManage ? ' Use “Attach copies” to upload a PDF or photo (up to 10 MB each), or “Reuse a copy” to take one from another document.' : ''}
          </p>
        ) : (
          <div className="mt-2.5 space-y-2">
            {doc.attachments.map((attachment) => (
              <VaultCopyRow
                key={attachment.id}
                attachment={attachment}
                busy={busyAttachmentId === attachment.id}
                onView={onView}
                onDownload={onDownload}
                onCopy={canManage && canRecord && !uploading ? onCopyTo : undefined}
                onRemove={canManage && canRecord && !uploading ? onRemoveAttachment : undefined}
              />
            ))}
          </div>
        )}
      </div>

      {canManage && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
          <Button variant="ghost" size="xs" icon={<Pencil size={12} />} disabled={!canRecord} title={!canRecord ? 'Select a specific project to edit documents' : undefined} onClick={onEdit}>Edit details</Button>
          {canDelete && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <IconButton label={`More actions for ${doc.title}`} className="size-7" disabled={!canRecord}><MoreHorizontal size={15} /></IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={onDelete} className="text-critical data-[highlighted]:bg-critical-soft data-[highlighted]:text-critical"><Trash2 size={14} />Delete document…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </article>
  )
}

// ---------- Page ----------

export function LegalDocumentsPage() {
  const { context, projectId, projects, setProjectId, navigate } = useApp()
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
  const [expiryFilter, setExpiryFilter] = useState('')
  const [sort, setSort] = useState('newest')
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [formDialog, setFormDialog] = useState<{ editing: LegalDocument | null } | null>(null)
  const [deleting, setDeleting] = useState<LegalDocument | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [removing, setRemoving] = useState<{ doc: LegalDocument; attachment: AttachmentMeta } | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [copyDialog, setCopyDialog] = useState<{ target: LegalDocument | null; source: AttachmentMeta | null } | null>(null)
  const [uploading, setUploading] = useState<{ docId: string; fileName: string; index: number; total: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadTargetRef = useRef<LegalDocument | null>(null)
  const debouncedSearch = useDebouncedValue(search.trim(), 250)
  const { busyId: busyAttachmentId, download, view } = useAttachmentActions()

  const currentYear = new Date().getFullYear()
  const yearOptions = useMemo(() => [currentYear, currentYear - 1, currentYear - 2, currentYear - 3].map(String), [currentYear])

  const docsQuery = useQuery({
    queryKey: ['legal-documents', projectId, debouncedSearch, category, statusFilter, expiryFilter, sort, year, month],
    queryFn: ({ signal }) => getLegalDocuments({
      q: debouncedSearch || undefined,
      category: category || undefined,
      status: statusFilter || undefined,
      expiry: expiryFilter || undefined,
      sort,
      year: year || undefined,
      month: month || undefined,
    }, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const documents = useMemo(() => docsQuery.data?.documents ?? [], [docsQuery.data])
  const summary = docsQuery.data?.summary ?? { total: 0, active: 0, archived: 0, expiringSoon: 0, expired: 0, copies: 0, categories: [] as string[] }
  const hasFilters = Boolean(search.trim()) || Boolean(category) || Boolean(statusFilter) || Boolean(expiryFilter) || Boolean(year) || Boolean(month) || sort !== 'newest'

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['legal-documents'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }
  const clearFilters = () => { setSearch(''); setCategory(''); setStatusFilter(''); setExpiryFilter(''); setSort('newest'); setYear(''); setMonth('') }

  const onSaved = (doc: LegalDocument, created: boolean) => {
    setFormDialog(null)
    invalidate()
    toast.success(created ? `${doc.title} stored in the legal vault` : `${doc.title} updated`, created ? 'Use “Attach copies” on the document card to upload the scanned copy.' : `Version ${doc.version} · ${doc.status} · ${doc.confidentiality}`)
  }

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
      if (!ALLOWED_EXTENSIONS.has(extension)) failed.push(`${file.name}: unsupported file type.`)
      else if (file.size === 0) failed.push(`${file.name} is empty.`)
      else if (file.size > MAX_UPLOAD_BYTES) failed.push(`${file.name} is ${formatBytes(file.size)} — the maximum is 10 MB.`)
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
      toast.success(`${stored} cop${stored === 1 ? 'y' : 'ies'} attached to ${doc.title}`, 'Each copy is stamped with your name, role and the upload time.')
    }
    if (failed.length) toast.error(`${failed.length} file${failed.length === 1 ? '' : 's'} could not be attached`, failed.join(' '))
  }

  const onCopied = (doc: LegalDocument, fileName: string) => {
    setCopyDialog(null)
    invalidate()
    toast.success(`Copy of ${fileName} attached`, `Added to “${doc.title}” · stamped with your name and the current time.`)
  }

  const confirmRemoveAttachment = async () => {
    if (!removing || removeBusy) return
    setRemoveBusy(true)
    try {
      await deleteLegalAttachment(removing.doc.id, removing.attachment.id)
      toast.success(`Removed ${removing.attachment.fileName}`, `Detached from “${removing.doc.title}”. Other copies are not affected.`)
      setRemoving(null)
      invalidate()
    } catch (error) {
      toast.error('Could not remove the attached copy', (error as Error).message)
    } finally {
      setRemoveBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteLegalDocument(deleting.id)
      toast.success(`${deleting.title} deleted from the legal vault`, `${deleting.attachments.length} attached cop${deleting.attachments.length === 1 ? 'y was' : 'ies were'} deleted with it.`)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('Could not delete the legal document', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!canView) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Administration · Legal Document Vault" title="Legal Document Vault" description="Store statutory licences, policies and legal documents with attached copies." />
        <div className="surface">
          <EmptyState icon={<FolderLock size={22} />} title="Legal document vault restricted" description="Your role does not include access to the legal document vault. Administrators, the safety manager and safety officers can view, store and attach legal documents." action={<Button variant="secondary" size="sm" onClick={() => navigate('dashboard')}>Back to dashboard</Button>} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Administration · Legal Document Vault"
        title="Legal Document Vault"
        description="One safe place for licences, insurance policies and other legal papers. Attach scanned copies, keep versions, and see what expires soon."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={docsQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void docsQuery.refetch() }}>Refresh</Button>
            {canManage && (
              <Button variant="primary" size="sm" icon={<Plus size={14} />} disabled={needsProject} title={needsProject ? 'Select a specific project before storing a legal document.' : undefined} onClick={() => setFormDialog({ editing: null })}>Store legal document</Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Legal documents" value={summary.total} icon={<FolderLock size={16} />} tone="gold" hint={`${summary.active} active · ${summary.archived} archived`} loading={docsQuery.isLoading && !docsQuery.data} />
        <KpiCard label="Expiring within 60 days" value={summary.expiringSoon} icon={<CalendarDays size={16} />} tone="warning" hint="Renewal action needed soon" loading={docsQuery.isLoading && !docsQuery.data} />
        <KpiCard label="Expired" value={summary.expired} icon={<FileText size={16} />} tone="critical" hint="Past the recorded expiry date" loading={docsQuery.isLoading && !docsQuery.data} />
        <KpiCard label="Stored copies" value={summary.copies} icon={<HardDrive size={16} />} tone="info" hint="Attached files across the vault" loading={docsQuery.isLoading && !docsQuery.data} />
      </div>

      {canManage && needsProject && (
        <InlineAlert tone="warning" title="You are viewing all projects">
          Choose a project to store documents or attach copies.
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.slice(0, 4).map((project) => (
              <Button key={project.id} size="xs" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}
      {!canManage && (
        <InlineAlert tone="info" title="View only">
          You can search and open documents and their copies. Only administrators and the safety team can store, attach or change them.
        </InlineAlert>
      )}
      {canManage && summary.total > 0 && <InlineAlert tone="info" title="Attaching copies"><span className="font-semibold">Attach copies</span> takes PDF, photo, Office, text, CSV and ZIP files up to 10 MB each, several at once. <span className="font-semibold">Reuse a copy</span> takes a file already stored on another document. Every change is saved with your name and the time.</InlineAlert>}

      <div className="surface space-y-3 p-4">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <label className="relative block sm:col-span-2 lg:col-span-2 xl:col-span-2">
            <span className={cn(formLabelClass, 'sr-only')}>Search legal documents</span>
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, number, party, tags or notes…" className={cn(formInputClass, 'h-9 w-full py-0 pl-8 pr-8 text-[12.5px]')} aria-label="Search legal documents" />
            {search && <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search">Clear</button>}
          </label>
          <SelectField label="Category" value={category} onChange={setCategory} hideLabel>
            <option value="">All categories</option>
            {summary.categories.map((item) => <option key={item} value={item}>{item}</option>)}
          </SelectField>
          <SelectField label="Status" value={statusFilter} onChange={setStatusFilter} hideLabel>
            <option value="">All statuses</option>
            <option value="Active">Active</option>
            <option value="Archived">Archived</option>
          </SelectField>
          <SelectField label="Expiry" value={expiryFilter} onChange={setExpiryFilter} hideLabel>
            <option value="">Any expiry state</option>
            <option value="expiring">Expiring within 60 days</option>
            <option value="expired">Expired</option>
            <option value="valid">Valid</option>
            <option value="none">No expiry date</option>
          </SelectField>
          <SelectField label="Sort order" value={sort} onChange={setSort} hideLabel>
            <option value="newest">Newest stored first</option>
            <option value="oldest">Oldest stored first</option>
            <option value="issue-desc">Issue date — newest first</option>
            <option value="issue-asc">Issue date — oldest first</option>
            <option value="expiry-asc">Expiry date — soonest first</option>
            <option value="title">Title (A–Z)</option>
          </SelectField>
          <SelectField label="Issue year" value={year} onChange={(value) => { setYear(value); if (!value) setMonth('') }} hideLabel>
            <option value="">All issue years</option>
            {yearOptions.map((option) => <option key={option} value={option}>{option}</option>)}
          </SelectField>
          <SelectField label="Issue month" value={month} onChange={setMonth} hideLabel>
            <option value="">All issue months</option>
            {MONTHS.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
          </SelectField>
          <div className="flex items-end">
            <Button variant="secondary" size="sm" className="h-9 w-full" disabled={!hasFilters} onClick={clearFilters}>Clear filters</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-3">
          <span>Showing <span className="font-bold text-ink-2">{documents.length}</span> of <span className="font-bold text-ink-2">{summary.total}</span> legal documents</span>
          {year && <span>· issued {year}</span>}
          {month && <span>· {MONTHS[Number(month) - 1]}</span>}
        </div>
      </div>

      {docsQuery.isLoading && !docsQuery.data ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="surface p-5">
              <div className="flex gap-3"><Skeleton className="size-10 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-64" /><Skeleton className="h-3 w-40" /></div></div>
              <Skeleton className="mt-4 h-16 w-full rounded-xl" />
              <Skeleton className="mt-3 h-24 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : docsQuery.isError && !docsQuery.data ? (
        <div className="surface"><ErrorState message={(docsQuery.error as Error).message} onRetry={() => { void docsQuery.refetch() }} /></div>
      ) : documents.length === 0 && (summary.total === 0 || !hasFilters) ? (
        <div className="surface">
          <EmptyState
            icon={<FolderLock size={22} />}
            title="No legal documents yet"
            description={canRecord ? 'Store your first licence, insurance policy or certificate, then attach the scanned copy.' : canManage ? 'Choose a project in the top bar, then store your first document.' : 'The safety team or an administrator stores legal documents here.'}
            action={canRecord ? <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setFormDialog({ editing: null })}>Store legal document</Button> : undefined}
          />
        </div>
      ) : documents.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={<FolderLock size={22} />}
            title="No documents match these filters"
            description="Try a different search, category, status, expiry or issue date."
            action={<Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button>}
          />
        </div>
      ) : (
        <div className="grid items-start gap-3 xl:grid-cols-2">
          {documents.map((doc) => (
            <LegalDocumentCard
              key={doc.id}
              doc={doc}
              storedBy={personLabel(doc.createdByName, doc.createdBy, doc.createdBy && doc.createdBy === context?.actorId ? context?.role : undefined)}
              canManage={canManage}
              canDelete={canDelete}
              canRecord={canRecord}
              uploading={uploading?.docId === doc.id}
              busyAttachmentId={busyAttachmentId}
              onEdit={() => setFormDialog({ editing: doc })}
              onDelete={() => setDeleting(doc)}
              onPickFiles={() => pickFiles(doc)}
              onCopyFrom={() => setCopyDialog({ target: doc, source: null })}
              onCopyTo={(attachment) => setCopyDialog({ target: null, source: attachment })}
              onView={(attachment) => { void view(attachment) }}
              onDownload={(attachment) => { void download(attachment) }}
              onRemoveAttachment={(attachment) => setRemoving({ doc, attachment })}
            />
          ))}
        </div>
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

      {uploading && (
        <div className="fixed bottom-24 left-1/2 z-[70] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 rounded-2xl border border-line bg-surface px-4 py-3 shadow-pop lg:bottom-6" role="status" aria-live="polite">
          <div className="flex items-center gap-2.5">
            <Upload size={15} className="shrink-0 animate-pulse text-gold" />
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-bold text-ink">Uploading copy {uploading.index} of {uploading.total}…</div>
              <div className="truncate text-[10.5px] text-ink-3">{uploading.fileName}</div>
            </div>
          </div>
        </div>
      )}

      {formDialog && <LegalFormDialog editing={formDialog.editing} knownCategories={summary.categories} onClose={() => setFormDialog(null)} onSaved={onSaved} />}

      {copyDialog && <CopyAttachmentDialog targetDoc={copyDialog.target} presetSource={copyDialog.source} projectId={projectId} onClose={() => setCopyDialog(null)} onDone={onCopied} />}

      <Dialog open={Boolean(removing)} onOpenChange={(open) => { if (!open && !removeBusy) setRemoving(null) }}>
        {removing && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove this copy?</DialogTitle>
              <DialogDescription><span className="break-all font-semibold text-ink">{removing.attachment.label || removing.attachment.fileName}</span> will be taken off “{removing.doc.title}” and deleted. Copies of the same file on other documents stay. This cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setRemoving(null)} disabled={removeBusy}>Cancel</Button>
              <Button variant="danger" size="sm" loading={removeBusy} icon={<Trash2 size={13} />} onClick={() => { void confirmRemoveAttachment() }}>Remove copy</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="pr-6">Delete “{deleting.title}” from the vault?</DialogTitle>
              <DialogDescription>
                {deleting.attachments.length
                  ? `${deleting.attachments.length} attached cop${deleting.attachments.length === 1 ? 'y' : 'ies'} will be deleted with the document. Copies that were reused on other documents stay there.`
                  : 'This register entry has no attached copies and will be removed.'} This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" size="sm" loading={deleteBusy} icon={<Trash2 size={13} />} onClick={() => { void confirmDelete() }}>Delete document</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
