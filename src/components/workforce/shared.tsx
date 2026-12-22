import { Copy, Download, Eye, FileText, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { downloadAttachment, isInlinePreviewable, openAttachmentTab, viewAttachment } from '../../lib/api'
import type { AttachmentMeta } from '../../lib/types'
import { cn, formatBytes, formatDateTime } from '../../lib/utils'
import { Badge, Button } from '../ui/primitives'
import { useToast } from '../ui/toast'

export const formLabelClass = 'label'
export const formInputClass = 'field'

/** Debounce a rapidly changing value (search inputs) before it is sent to the API. */
export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function FilterChip({ active, onClick, children, count, title }: { active: boolean; onClick: () => void; children: ReactNode; count?: number; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={cn(
        'inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-label font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        active ? 'border-action bg-info-soft text-ink' : 'border-line-strong bg-surface text-ink-2 hover:bg-surface-3 hover:text-ink',
      )}
    >
      {children}
      {count !== undefined && (
        <span className={cn('rounded-sm px-1.5 py-0.5 text-meta tabular-nums', active ? 'bg-surface text-ink' : 'bg-surface-3 text-ink-3')}>{count}</span>
      )}
    </button>
  )
}

/** Small labelled native select used across the workforce filter bars. */
export function SelectField({ label, value, onChange, children, className, hideLabel }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode; className?: string; hideLabel?: boolean }) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className={cn(formLabelClass, hideLabel && 'sr-only')}>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={cn(formInputClass, 'h-10 w-full cursor-pointer py-0')} aria-label={label}>
        {children}
      </select>
    </label>
  )
}

export function TextField({ label, value, onChange, placeholder, type = 'text', required, maxLength, hint, className, autoComplete }: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: string
  required?: boolean
  maxLength?: number
  hint?: string
  className?: string
  autoComplete?: string
}) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className={formLabelClass}>{label}{required && <span className="ml-0.5 text-critical">*</span>}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        maxLength={maxLength}
        autoComplete={autoComplete}
        className={cn(formInputClass, 'h-10 w-full py-0')}
      />
      {hint && <span className="mt-1 block text-meta leading-relaxed text-ink-3">{hint}</span>}
    </label>
  )
}

export function TextAreaField({ label, value, onChange, placeholder, rows = 3, maxLength, hint, required, className }: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  rows?: number
  maxLength?: number
  hint?: string
  required?: boolean
  className?: string
}) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className={formLabelClass}>{label}{required && <span className="ml-0.5 text-critical">*</span>}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={rows}
        maxLength={maxLength}
        required={required}
        className={cn(formInputClass, 'w-full resize-y py-2 leading-relaxed')}
      />
      {hint && <span className="mt-1 block text-meta leading-relaxed text-ink-3">{hint}</span>}
    </label>
  )
}

export function ErrorList({ issues }: { issues: string[] }) {
  if (!issues.length) return null
  return (
    <ul className="mt-1.5 space-y-1 rounded-md bg-critical-soft px-3 py-2 text-label font-medium text-ink" role="alert">
      {issues.map((issue) => <li key={issue}>{issue}</li>)}
    </ul>
  )
}

/** Role labels for the uploader / reviewer stamps shown on induction documents and vault copies. */
export function actorRoleLabel(role: string): string {
  const map: Record<string, string> = {
    org_admin: 'Organization Admin', project_admin: 'Project Admin', safety_manager: 'Safety Manager', safety_officer: 'Safety Officer',
    workforce_admin: 'Workforce Admin', contractor: 'Contractor', gate_operator: 'Gate Operator', supervisor: 'Supervisor', worker: 'Worker',
  }
  return map[role] ?? (role ? role.replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()) : 'Team member')
}

function fileExtension(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index > 0 ? fileName.slice(index + 1).toUpperCase().slice(0, 5) : 'FILE'
}

/**
 * Download / inline-preview a stored attachment with the session token. The blank tab is opened synchronously
 * inside the click handler so browsers do not block the preview after the authenticated fetch resolves.
 */
export function useAttachmentActions() {
  const toast = useToast()
  const [busyId, setBusyId] = useState<string | null>(null)

  const download = async (attachment: AttachmentMeta) => {
    if (busyId) return
    setBusyId(attachment.id)
    try {
      await downloadAttachment(attachment.id, attachment.fileName)
      toast.success('Download started', attachment.fileName)
    } catch (error) {
      toast.error('Download failed', (error as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const view = async (attachment: AttachmentMeta) => {
    if (busyId) return
    const tab = openAttachmentTab()
    setBusyId(attachment.id)
    try {
      const result = await viewAttachment(attachment.id, attachment.fileName, tab)
      if (result === 'downloaded') {
        toast.toast({ title: 'Preview saved as a download', description: 'Your browser blocked the new tab, so the file was downloaded instead.', variant: 'info' })
      }
    } catch (error) {
      try { tab?.close() } catch { /* tab may already be closed */ }
      toast.error('Could not open the file', (error as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return { busyId, download, view }
}

/** Uploader name with role; account ids such as "local-developer" are not names, so only the role is shown for them. */
function uploaderLabel(attachment: AttachmentMeta): string {
  const role = attachment.uploaderRole ? actorRoleLabel(attachment.uploaderRole) : ''
  const value = (attachment.uploaderName || attachment.uploadedBy || '').trim()
  const isAccountId = !value || (value === attachment.uploadedBy && /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(value))
  if (isAccountId) return role || 'Unknown'
  return role ? `${value}, ${role}` : value
}

export function AttachmentRow({ attachment, busy, onDownload, onView, onCopy, onDelete, onDownloadLabel }: {
  attachment: AttachmentMeta
  busy?: boolean
  onDownload: (attachment: AttachmentMeta) => void
  onView: (attachment: AttachmentMeta) => void
  onCopy?: (attachment: AttachmentMeta) => void
  onDelete?: (attachment: AttachmentMeta) => void
  onDownloadLabel?: string
}) {
  const previewable = isInlinePreviewable(attachment.mimeType)
  return (
    <div className="rounded-lg bg-surface-2 p-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true">
          {busy ? <Loader2 size={18} className="animate-spin" /> : <FileText size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-all text-ui font-semibold leading-snug text-ink">{attachment.fileName}</span>
            <Badge tone="neutral">{fileExtension(attachment.fileName)}</Badge>
            <span className="tabular text-meta font-semibold text-ink-3">{formatBytes(attachment.sizeBytes)}</span>
          </div>
          {attachment.label && <div className="mt-0.5 text-label font-semibold text-ink-2">{attachment.label}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta text-ink-3">
            <span>Uploaded by <span className="font-semibold text-ink-2">{uploaderLabel(attachment)}</span></span>
            <time dateTime={attachment.createdAt}>{formatDateTime(attachment.createdAt)}</time>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {previewable && (
              <Button size="md" variant="secondary" disabled={busy} onClick={() => onView(attachment)} aria-label={`View ${attachment.fileName} in a new tab`} icon={<Eye size={14} />}>View</Button>
            )}
            <Button size="md" variant="secondary" disabled={busy} onClick={() => onDownload(attachment)} aria-label={`Download ${attachment.fileName}`} icon={<Download size={14} />}>{onDownloadLabel ?? 'Download'}</Button>
            {onCopy && (
              <Button size="md" variant="secondary" disabled={busy} onClick={() => onCopy(attachment)} aria-label={`Copy ${attachment.fileName} to another document`} icon={<Copy size={14} />}>Copy to another document</Button>
            )}
            {onDelete && (
              <Button size="md" variant="danger" disabled={busy} onClick={() => onDelete(attachment)} aria-label={`Remove ${attachment.fileName}`} icon={<Trash2 size={14} />}>Remove</Button>
            )}
            {!previewable && <span className="text-meta text-ink-3">In-browser preview is not available for this file type.</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
