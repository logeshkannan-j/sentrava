import { Copy, Download, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { downloadAttachment, isInlinePreviewable, openAttachmentTab, viewAttachment } from '../../lib/api'
import type { AttachmentMeta } from '../../lib/types'
import { cn, formatBytes, formatDateTime } from '../../lib/utils'
import { Button, SignMark } from '../ui/primitives'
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

/** A filter that is on or off. Its count shows only when there is something behind it. */
export function FilterChip({ active, onClick, children, count, title }: { active: boolean; onClick: () => void; children: ReactNode; count?: number; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={cn(
        'inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-label font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        active ? 'border-action bg-info-soft text-ink' : 'border-line-control bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink',
      )}
    >
      {children}
      {count !== undefined && count > 0 && (
        <span className={cn('tabular rounded-sm px-1.5 text-meta leading-5', active ? 'bg-surface text-ink' : 'bg-surface-3 text-ink-2')}>{count}</span>
      )}
    </button>
  )
}

/**
 * A native select. With its label on show it is a form field; with `hideLabel` it is a filter in a toolbar and
 * takes the height of the buttons and the search box beside it.
 */
export function SelectField({ label, value, onChange, children, className, hideLabel }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode; className?: string; hideLabel?: boolean }) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className={cn(formLabelClass, hideLabel && 'sr-only')}>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={cn(formInputClass, 'w-full cursor-pointer py-0', hideLabel ? 'h-10 min-h-0 text-ui font-semibold' : 'h-10')} aria-label={label}>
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
      {hint && <span className="mt-1 block text-meta leading-snug text-ink-3">{hint}</span>}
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
      {hint && <span className="mt-1 block text-meta leading-snug text-ink-3">{hint}</span>}
    </label>
  )
}

/** What stopped a form from saving, drawn like the app's other alerts. */
export function ErrorList({ issues }: { issues: string[] }) {
  if (!issues.length) return null
  return (
    <div className="flex gap-2.5 rounded-xl bg-tile-critical px-3.5 py-3 text-ui leading-relaxed" role="alert">
      <SignMark tone="critical" size={12} className="mt-[0.35rem]" />
      <ul className="min-w-0 space-y-1 text-ink">
        {issues.map((issue) => <li key={issue}>{issue}</li>)}
      </ul>
    </div>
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

/**
 * A stored file on one line: its type, name and size, then View (when the browser can show it) and Download.
 * Less common actions (copy, remove) are icon buttons with their names on hover and for screen readers.
 */
export function AttachmentRow({ attachment, busy, onDownload, onView, onCopy, onDelete, onDownloadLabel, className, showUploader = true }: {
  attachment: AttachmentMeta
  busy?: boolean
  onDownload: (attachment: AttachmentMeta) => void
  onView: (attachment: AttachmentMeta) => void
  onCopy?: (attachment: AttachmentMeta) => void
  onDelete?: (attachment: AttachmentMeta) => void
  onDownloadLabel?: string
  className?: string
  /** Say who uploaded it and when (leave out when the row around it already does). */
  showUploader?: boolean
}) {
  const previewable = isInlinePreviewable(attachment.mimeType)
  const downloadLabel = `${onDownloadLabel ?? 'Download'} ${attachment.fileName}`
  return (
    <div className={cn('flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-3 pr-1.5', className)}>
      <span className="grid h-6 min-w-10 shrink-0 place-items-center rounded-sm bg-surface-3 px-1.5 text-micro font-semibold text-ink-2" aria-hidden="true">
        {busy ? <Loader2 size={14} className="animate-spin" /> : fileExtension(attachment.fileName)}
      </span>
      <div className="min-w-0 flex-1 py-0.5">
        <div className="truncate text-label font-semibold text-ink" title={attachment.fileName}>{attachment.fileName}</div>
        <div className="mt-0.5 flex flex-wrap gap-x-2 text-meta text-ink-3">
          <span className="tabular">{formatBytes(attachment.sizeBytes)}</span>
          {showUploader && <span>{uploaderLabel(attachment)}, <time dateTime={attachment.createdAt}>{formatDateTime(attachment.createdAt)}</time></span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {previewable && (
          <Button size="sm" variant="secondary" className="max-lg:h-10" disabled={busy} onClick={() => onView(attachment)} aria-label={`View ${attachment.fileName} in a new tab`}>View</Button>
        )}
        {previewable ? (
          <Button size="icon-sm" variant="ghost" className="max-lg:size-10" disabled={busy} onClick={() => onDownload(attachment)} aria-label={downloadLabel} title={downloadLabel} icon={<Download size={16} />} />
        ) : (
          <Button size="sm" variant="secondary" className="max-lg:h-10" disabled={busy} onClick={() => onDownload(attachment)} aria-label={downloadLabel} icon={<Download size={15} />}>{onDownloadLabel ?? 'Download'}</Button>
        )}
        {onCopy && (
          <Button size="icon-sm" variant="ghost" className="max-lg:size-10" disabled={busy} onClick={() => onCopy(attachment)} aria-label={`Copy ${attachment.fileName} to another document`} title="Copy to another document" icon={<Copy size={16} />} />
        )}
        {onDelete && (
          <Button size="icon-sm" variant="ghost" className="text-critical max-lg:size-10" disabled={busy} onClick={() => onDelete(attachment)} aria-label={`Remove ${attachment.fileName}`} title="Remove" icon={<Trash2 size={16} />} />
        )}
      </div>
    </div>
  )
}
