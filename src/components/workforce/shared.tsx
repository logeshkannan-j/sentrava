import { Copy, Download, Eye, FileText, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { downloadAttachment, isInlinePreviewable, openAttachmentTab, viewAttachment } from '../../lib/api'
import type { AttachmentMeta } from '../../lib/types'
import { cn, formatBytes, formatDateTime } from '../../lib/utils'
import { Badge } from '../ui/primitives'
import { useToast } from '../ui/toast'

export const formLabelClass = 'mb-1.5 block text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-3'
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
        'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
        active ? 'border-gold-bright/60 bg-gold-soft text-ink' : 'border-line bg-surface-2/70 text-ink-2 hover:border-ink-3/40 hover:text-ink',
      )}
    >
      {children}
      {count !== undefined && (
        <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] tabular-nums', active ? 'bg-gold-bright/35 text-ink' : 'bg-surface-3 text-ink-3')}>{count}</span>
      )}
    </button>
  )
}

/** Small labelled native select used across the workforce filter bars. */
export function SelectField({ label, value, onChange, children, className, hideLabel }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode; className?: string; hideLabel?: boolean }) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className={cn(formLabelClass, hideLabel && 'sr-only')}>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={cn(formInputClass, 'h-9 w-full cursor-pointer py-0 text-[12px] font-semibold')} aria-label={label}>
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
        className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')}
      />
      {hint && <span className="mt-1 block text-[10.5px] leading-relaxed text-ink-3">{hint}</span>}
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
        className={cn(formInputClass, 'w-full resize-y py-2 text-[12.5px] leading-relaxed')}
      />
      {hint && <span className="mt-1 block text-[10.5px] leading-relaxed text-ink-3">{hint}</span>}
    </label>
  )
}

export function ErrorList({ issues }: { issues: string[] }) {
  if (!issues.length) return null
  return (
    <ul className="mt-1.5 space-y-1 rounded-xl border border-critical/25 bg-critical-soft px-3 py-2 text-[11.5px] font-medium text-critical" role="alert">
      {issues.map((issue) => <li key={issue}>• {issue}</li>)}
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

const actionBase = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-[0.6rem] border px-2.5 text-[11.5px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:pointer-events-none disabled:opacity-50'

/** Uploader name with role; account ids such as "local-developer" are not names, so only the role is shown for them. */
function uploaderLabel(attachment: AttachmentMeta): string {
  const role = attachment.uploaderRole ? actorRoleLabel(attachment.uploaderRole) : ''
  const value = (attachment.uploaderName || attachment.uploadedBy || '').trim()
  const isAccountId = !value || (value === attachment.uploadedBy && /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(value))
  if (isAccountId) return role || 'Unknown'
  return role ? `${value} · ${role}` : value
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
    <div className="rounded-xl border border-line bg-surface-2/60 p-3">
      <div className="flex items-start gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-2" aria-hidden="true">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-all text-[12.5px] font-bold leading-snug text-ink">{attachment.fileName}</span>
            <Badge tone="neutral">{fileExtension(attachment.fileName)}</Badge>
            <span className="font-mono text-[10.5px] font-semibold text-ink-3">{formatBytes(attachment.sizeBytes)}</span>
          </div>
          {attachment.label && <div className="mt-0.5 text-[11px] font-semibold text-ink-2">{attachment.label}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-ink-3">
            <span>Uploaded by <span className="font-bold text-ink-2">{uploaderLabel(attachment)}</span></span>
            <span aria-hidden="true">·</span>
            <time dateTime={attachment.createdAt}>{formatDateTime(attachment.createdAt)}</time>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {previewable && (
              <button type="button" disabled={busy} onClick={() => onView(attachment)} className={cn(actionBase, 'border-line bg-surface text-ink hover:border-ink-3/50 hover:bg-surface-3')} aria-label={`View ${attachment.fileName} in a new tab`}>
                <Eye size={13} /> View
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => onDownload(attachment)} className={cn(actionBase, 'border-line bg-surface text-ink hover:border-ink-3/50 hover:bg-surface-3')} aria-label={`Download ${attachment.fileName}`}>
              <Download size={13} /> {onDownloadLabel ?? 'Download'}
            </button>
            {onCopy && (
              <button type="button" disabled={busy} onClick={() => onCopy(attachment)} className={cn(actionBase, 'border-line bg-surface text-ink-2 hover:border-ink-3/50 hover:bg-surface-3 hover:text-ink')} aria-label={`Copy ${attachment.fileName} to another document`}>
                <Copy size={13} /> Copy to…
              </button>
            )}
            {onDelete && (
              <button type="button" disabled={busy} onClick={() => onDelete(attachment)} className={cn(actionBase, 'border-critical/25 bg-critical-soft text-critical hover:brightness-105')} aria-label={`Remove ${attachment.fileName}`}>
                <Trash2 size={13} /> Remove
              </button>
            )}
            {!previewable && <span className="text-[10.5px] text-ink-3">In-browser preview is not available for this file type.</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
