import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, ExternalLink, Search, SearchX, Trash2, Upload, X } from 'lucide-react'
import { useMemo, useRef, useState, type DragEvent } from 'react'
import { useApp } from '../lib/app-context'
import {
  MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, deleteDownloadDocument, downloadDownloadDocument, fileToBase64, getDownloadDocuments,
  isInlinePreviewable, openAttachmentTab, uploadDownloadDocument, viewDownloadDocument,
} from '../lib/api'
import type { DownloadDocument } from '../lib/types'
import {
  canPreviewInBrowser, downloadSections, filterCardsByTitle, formatFileSize, groupArchiveCards, sortCardsByFormNumber,
  type DownloadFileEntry, type DownloadFileType, type DownloadFormCard, type DownloadGroup, type DownloadSection,
} from '../lib/downloads'
import { getNav } from '../lib/navigation'
import { cn, formatDateTime } from '../lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenuItem, MoreMenu } from '../components/ui/menu'
import { Badge, Button, ButtonLink, PageHeader, Panel } from '../components/ui/primitives'
import { EmptyState, ErrorState } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { actorRoleLabel } from '../components/workforce/shared'

/** The short name of a file's kind, for its badge. */
const TYPE_BADGE: Record<DownloadFileType, string> = { pdf: 'PDF', xlsx: 'Excel', xlsm: 'Excel', pptx: 'PowerPoint' }

/** A search box earns its place only when a section holds more than 8 files. */
const SEARCH_FROM = 9

const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip'])
const MAX_UPLOAD_MB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))

/** One width for the action of every row from a tablet up, so the kinds and sizes line up in columns. */
const actionButton = 'h-10 sm:w-28'

/** The section's name as the menu writes it (sentence case), falling back to the catalogue name. */
function sectionLabel(section: DownloadSection): string {
  const label = getNav(section.navKey).label
  return label && label !== 'Dashboard' ? label : section.name
}

/** True when a description says no more than the title does: most of the title's words are in it. */
function restatesTitle(title: string, description: string): boolean {
  const words = (text: string) => (text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).map((word) => word.replace(/s$/, ''))
  const inTitle = [...new Set(words(title))]
  if (!inTitle.length) return false
  const inDescription = new Set(words(description))
  return inTitle.filter((word) => inDescription.has(word)).length / inTitle.length >= 0.5
}

/** A file that can be fetched. One that has not been supplied yet is left off the page. */
const isReady = (file: DownloadFileEntry) => file.available && Boolean(file.url)

/** The cards of a group that have a file, in the order they are listed. */
function listedCards(group: DownloadGroup): DownloadFormCard[] {
  const ready = group.cards.filter((card) => card.files.some(isReady))
  if (!group.archive) return sortCardsByFormNumber(ready)
  return groupArchiveCards(ready).flatMap((year) => year.months.flatMap((month) => month.cards))
}

/** The one action of a file: a PDF opens in a new tab, where it can be read, printed or saved; the rest download. */
function FileAction({ file, title }: { file: DownloadFileEntry; title: string }) {
  if (!file.url) return null
  return canPreviewInBrowser(file.type)
    ? <ButtonLink variant="secondary" size="sm" className={actionButton} href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${title}`}><ExternalLink size={14} aria-hidden="true" />Open</ButtonLink>
    : <ButtonLink variant="secondary" size="sm" className={actionButton} href={file.url} download={file.fileName} aria-label={`Download ${title}`}><Download size={14} aria-hidden="true" />Download</ButtonLink>
}

/** One form: its number and name, then for each of its files the kind, the size and the action. */
function FormRow({ card }: { card: DownloadFormCard }) {
  const files = card.files.filter(isReady)
  const several = files.length > 1
  const notes = files.map((file) => file.note).filter((note): note is string => Boolean(note))
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-72">
        <h3 className="text-ui font-semibold leading-snug text-ink">
          {card.formNumber && <span className="tabular mr-2 text-ink-3">{card.formNumber}</span>}{card.title}
        </h3>
        {card.description && !restatesTitle(card.title, card.description) && <p className="mt-0.5 max-w-[68ch] text-label leading-relaxed text-ink-2">{card.description}</p>}
        {notes.map((note) => <p key={note} className="mt-0.5 text-label leading-snug text-ink-2">{note}{/[.!?]$/.test(note) ? '' : '.'}</p>)}
      </div>
      <div className="w-full space-y-2 sm:w-auto">
        {files.map((file) => (
          <div key={file.fileName} className="flex items-center gap-3 sm:justify-end">
            {several && file.label && <span className="min-w-0 text-label text-ink-2">{file.label}</span>}
            <Badge tone="neutral">{TYPE_BADGE[file.type]}</Badge>
            <span className="tabular shrink-0 text-label text-ink-3 sm:w-16 sm:text-right">{formatFileSize(file.sizeBytes)}</span>
            <span className="ml-auto shrink-0 sm:ml-0"><FileAction file={file} title={several && file.label ? `${card.title}, ${file.label.toLowerCase()}` : card.title} /></span>
          </div>
        ))}
      </div>
    </li>
  )
}

// ---------- Files the project's own team has added to a section ----------

function fileExtension(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index > 0 ? fileName.slice(index + 1).toUpperCase().slice(0, 5) : 'FILE'
}

/** Uploader name, falling back to the role label for account ids such as "local-developer". */
function uploaderLabel(doc: DownloadDocument): string {
  const value = (doc.uploaderName || doc.uploadedBy || '').trim()
  const looksLikeAccountId = !value || (value === doc.uploadedBy && /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(value))
  if (!looksLikeAccountId) return value
  return doc.uploaderRole ? actorRoleLabel(doc.uploaderRole) : ''
}

function filterUploadedDocuments(documents: DownloadDocument[], query: string): DownloadDocument[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return documents
  return documents.filter((doc) => `${doc.title} ${doc.fileName} ${doc.description} ${doc.uploaderName}`.toLowerCase().includes(needle))
}

function UploadedDocumentRow({ doc, canDelete, busy, onView, onDownload, onDelete }: {
  doc: DownloadDocument
  canDelete: boolean
  busy: boolean
  onView: () => void
  onDownload: () => void
  onDelete: () => void
}) {
  const opens = isInlinePreviewable(doc.mimeType)
  const uploader = uploaderLabel(doc)
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-72">
        <h3 className="break-words text-ui font-semibold leading-snug text-ink">{doc.title}</h3>
        {doc.description && !restatesTitle(doc.title, doc.description) && <p className="mt-0.5 max-w-[68ch] text-label leading-relaxed text-ink-2">{doc.description}</p>}
        <p className="mt-0.5 text-meta text-ink-3">{uploader ? `${uploader}, ` : ''}<time dateTime={doc.createdAt}>{formatDateTime(doc.createdAt)}</time></p>
      </div>
      <div className="flex w-full items-center gap-3 sm:w-auto sm:justify-end">
        <Badge tone="neutral">{fileExtension(doc.fileName)}</Badge>
        <span className="tabular shrink-0 text-label text-ink-3 sm:w-16 sm:text-right">{formatFileSize(doc.sizeBytes)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1 sm:ml-0">
          {opens
            ? <Button variant="secondary" size="sm" className={actionButton} loading={busy} onClick={onView} aria-label={`Open ${doc.title}`} icon={<ExternalLink size={14} aria-hidden="true" />}>Open</Button>
            : <Button variant="secondary" size="sm" className={actionButton} loading={busy} onClick={onDownload} aria-label={`Download ${doc.title}`} icon={<Download size={14} aria-hidden="true" />}>Download</Button>}
          {(opens || canDelete) && (
            <MoreMenu label={`More for ${doc.title}`}>
              {opens && <DropdownMenuItem disabled={busy} onSelect={onDownload}><Download size={16} aria-hidden="true" />Download</DropdownMenuItem>}
              {canDelete && <DropdownMenuItem disabled={busy} onSelect={onDelete} className="text-critical"><Trash2 size={16} aria-hidden="true" />Delete</DropdownMenuItem>}
            </MoreMenu>
          )}
        </span>
      </div>
    </li>
  )
}

/** "Uploaded by your team": one row to add files (they can also be dropped anywhere on the panel), then the files. */
function TeamFiles({ section, label, documents, error, canUpload, canDelete, needsProject, onRetry }: {
  section: DownloadSection
  /** The section's name as the menu shows it. */
  label: string
  documents: DownloadDocument[]
  error: string | null
  canUpload: boolean
  canDelete: boolean
  needsProject: boolean
  onRetry: () => void
}) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [uploading, setUploading] = useState<{ index: number; total: number; fileName: string } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [issues, setIssues] = useState<string[]>([])
  const [deleting, setDeleting] = useState<DownloadDocument | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const uploadEnabled = canUpload && !needsProject && !uploading

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['download-documents'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  const uploadFiles = async (files: File[]) => {
    if (!uploadEnabled) return
    const accepted: File[] = []
    const failed: string[] = []
    for (const file of files) {
      const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : ''
      if (!ALLOWED_EXTENSIONS.has(extension)) failed.push(`${file.name}: this kind of file cannot be added.`)
      else if (file.size === 0) failed.push(`${file.name} is empty.`)
      else if (file.size > MAX_UPLOAD_BYTES) failed.push(`${file.name} is ${formatFileSize(file.size)}. The most is ${MAX_UPLOAD_MB} MB.`)
      else accepted.push(file)
    }
    if (!accepted.length) {
      setIssues(failed)
      if (failed.length) toast.error('No files were added', failed.join(' '))
      return
    }
    let stored = 0
    for (let index = 0; index < accepted.length; index += 1) {
      const file = accepted[index]
      setUploading({ index: index + 1, total: accepted.length, fileName: file.name })
      try {
        const dataBase64 = await fileToBase64(file)
        const stem = file.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim() || file.name
        await uploadDownloadDocument({ sectionId: section.id, title: stem.slice(0, 160), fileName: file.name, dataBase64 })
        stored += 1
      } catch (caught) {
        failed.push(`${file.name}: ${(caught as Error).message}`)
      }
    }
    setUploading(null)
    setIssues(failed)
    if (stored) {
      invalidate()
      toast.success(`${stored} file${stored === 1 ? '' : 's'} added to ${label}`)
    }
    if (failed.length) toast.error(`${failed.length} file${failed.length === 1 ? '' : 's'} could not be added`, failed.join(' '))
  }

  const pickFiles = () => {
    if (!uploadEnabled || !fileInputRef.current) return
    fileInputRef.current.value = ''
    fileInputRef.current.click()
  }

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!uploadEnabled) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!dragActive) setDragActive(true)
  }
  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragActive(false)
  }
  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragActive(false)
    if (!uploadEnabled) return
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length) void uploadFiles(files)
  }

  const view = async (doc: DownloadDocument) => {
    if (busyId) return
    const tab = openAttachmentTab()
    setBusyId(doc.id)
    try {
      const result = await viewDownloadDocument(doc.id, doc.fileName, tab)
      if (result === 'downloaded') {
        toast.toast({ title: 'Saved as a download', description: 'Your browser blocked the new tab, so the file was downloaded instead.', variant: 'info' })
      }
    } catch (caught) {
      try { tab?.close() } catch { /* tab may already be closed */ }
      toast.error('Could not open the file', (caught as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const download = async (doc: DownloadDocument) => {
    if (busyId) return
    setBusyId(doc.id)
    try {
      await downloadDownloadDocument(doc.id, doc.fileName)
      toast.success('Download started', doc.fileName)
    } catch (caught) {
      toast.error('Download failed', (caught as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteDownloadDocument(deleting.id)
      toast.success(`${deleting.fileName} deleted`)
      setDeleting(null)
      invalidate()
    } catch (caught) {
      toast.error('Could not delete the file', (caught as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  // Nothing to add and nothing to list: the panel is left off the page.
  if (!canUpload && !documents.length && !error) return null

  return (
    <Panel
      title="Uploaded by your team"
      flush
      className={cn(dragActive && 'ring-2 ring-action')}
      onDragEnter={(event) => { if (uploadEnabled) { event.preventDefault(); setDragActive(true) } }}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {canUpload && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
          <p className="min-w-0 flex-1 basis-56 break-words text-label leading-snug text-ink-2" role={uploading ? 'status' : undefined}>
            {needsProject
              ? 'Pick one project to add files.'
              : uploading
                ? `Adding ${uploading.index} of ${uploading.total}: ${uploading.fileName}`
                : `Drop files here or choose them, up to ${MAX_UPLOAD_MB} MB each.`}
          </p>
          {!needsProject && (
            <Button variant="secondary" size="sm" className="h-10 shrink-0" icon={<Upload size={14} aria-hidden="true" />} loading={Boolean(uploading)} onClick={pickFiles} aria-label={`Choose files to add to ${label}`}>
              Choose files
            </Button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={UPLOAD_ACCEPT}
            className="sr-only"
            aria-label={`Add files to ${label}`}
            tabIndex={-1}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              if (files.length) void uploadFiles(files)
            }}
          />
        </div>
      )}

      {issues.length > 0 && (
        <ul className="mx-4 mb-3 space-y-1 rounded-md bg-critical-soft px-3 py-2 text-label text-ink-2 sm:mx-5" role="alert">
          {issues.map((issue) => <li key={issue}>{issue}</li>)}
        </ul>
      )}

      {error && !documents.length ? (
        <div className="px-4 pb-4 sm:px-5"><ErrorState compact message={error} onRetry={onRetry} /></div>
      ) : documents.length > 0 && (
        <ul className={cn('divide-y divide-line-soft', canUpload && 'border-t border-line-soft')}>
          {documents.map((doc) => (
            <UploadedDocumentRow
              key={doc.id}
              doc={doc}
              canDelete={canDelete && !needsProject}
              busy={busyId === doc.id}
              onView={() => { void view(doc) }}
              onDownload={() => { void download(doc) }}
              onDelete={() => setDeleting(doc)}
            />
          ))}
        </ul>
      )}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="pr-6">Delete “{deleting.title}”?</DialogTitle>
              <DialogDescription>
                <span className="break-all font-semibold text-ink">{deleting.fileName}</span> will be removed from {label} for everyone in the project. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" loading={deleteBusy} icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => { void confirmDelete() }}>Delete file</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Panel>
  )
}

/** One section of the forms library. The side menu lists the sections, so the page shows only the one that is open. */
export function DownloadsPage({ section }: { section?: DownloadSection }) {
  const { context, projectId } = useApp()
  const active = section ?? downloadSections[0]
  const activeLabel = sectionLabel(active)
  // The search belongs to one section: opening another section starts clean.
  const [search, setSearch] = useState({ sectionId: active.id, value: '' })
  const typed = search.sectionId === active.id ? search.value : ''
  const setQuery = (value: string) => setSearch({ sectionId: active.id, value })

  const uploadsQuery = useQuery({
    queryKey: ['download-documents', projectId, active.id],
    queryFn: ({ signal }) => getDownloadDocuments(active.id, signal),
  })
  const uploaded = useMemo(() => uploadsQuery.data?.documents ?? [], [uploadsQuery.data])
  const canUpload = uploadsQuery.data?.canUpload ?? Boolean(context?.canUploadDownloadDocs)
  const canDelete = uploadsQuery.data?.canDelete ?? Boolean(context?.canDeleteDownloadDocs)

  const groups = useMemo(() => active.groups.map((group) => ({ group, cards: listedCards(group) })).filter((entry) => entry.cards.length > 0), [active])
  const fileCount = groups.reduce((sum, entry) => sum + entry.cards.reduce((files, card) => files + card.files.filter(isReady).length, 0), 0) + uploaded.length
  const showSearch = fileCount >= SEARCH_FROM
  const query = showSearch ? typed : ''
  const searching = query.trim().length > 0

  const shownGroups = groups.map((entry) => ({ group: entry.group, cards: filterCardsByTitle(entry.cards, query) })).filter((entry) => entry.cards.length > 0)
  const shownUploads = filterUploadedDocuments(uploaded, query)
  const nothingMatches = searching && shownGroups.length === 0 && shownUploads.length === 0
  const nothingHere = !searching && groups.length === 0 && uploaded.length === 0 && !canUpload && !uploadsQuery.isLoading && !uploadsQuery.isError

  return (
    <div className="space-y-6">
      <PageHeader title={activeLabel} />

      {showSearch && (
        <div className="relative max-w-md">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
          <input
            type="search"
            value={typed}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by title"
            aria-label={`Search ${activeLabel}`}
            className="field h-10 !pl-10 !pr-10"
            autoComplete="off"
            spellCheck={false}
          />
          {typed && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-0 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-ink-3 transition-colors hover:text-ink">
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {nothingMatches ? (
        <Panel>
          <EmptyState icon={<SearchX size={22} strokeWidth={1.7} />} title="Nothing matches" action={<Button variant="secondary" size="sm" onClick={() => setQuery('')}>Clear search</Button>} />
        </Panel>
      ) : nothingHere ? (
        <Panel><EmptyState title="No forms here yet" /></Panel>
      ) : (
        <div className="space-y-5">
          {shownGroups.map(({ group, cards }) => (
            // With one group the page title already names it.
            <Panel key={group.id} title={groups.length > 1 ? group.title : undefined} flush aria-label={group.title ?? activeLabel}>
              <ul className="divide-y divide-line-soft">
                {cards.map((card) => <FormRow key={card.id} card={card} />)}
              </ul>
            </Panel>
          ))}

          <TeamFiles
            key={active.id}
            section={active}
            label={activeLabel}
            documents={shownUploads}
            error={uploadsQuery.isError ? (uploadsQuery.error as Error).message : null}
            canUpload={canUpload && !searching}
            canDelete={canDelete}
            needsProject={projectId === 'all'}
            onRetry={() => { void uploadsQuery.refetch() }}
          />
        </div>
      )}
    </div>
  )
}
