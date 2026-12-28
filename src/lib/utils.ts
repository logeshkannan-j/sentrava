import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/*
 * The class merger must know the app's own names from src/index.css. Without this it mistakes a text size
 * such as "text-ui" for a text colour and silently drops whichever of the two comes first.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['micro', 'meta', 'label', 'ui', 'body', 'lead', 'sub', 'title', 'h3', 'h2', 'h1', 'd3', 'd2', 'd1'],
      font: ['display'],
      shadow: ['card', 'raise', 'pop'],
      animate: ['fade-up', 'fade-in', 'scale-in', 'slide-in', 'shimmer', 'scan', 'pulse-soft', 'spin-slow'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export type Tone = 'neutral' | 'gold' | 'success' | 'warning' | 'critical' | 'info' | 'violet'

/** Colours for the workflow steps added in shared/workflows.json, checked before the general rules below. */
const workflowStatusTones: Record<string, Tone> = {
  'Action taken': 'info', 'Under investigation': 'warning', 'Corrective actions': 'warning', 'Root cause identified': 'info', 'Action plan': 'info',
  Implemented: 'info', 'Verified effective': 'success', 'Findings closed': 'success', 'Tagged safe': 'success', 'Tagged unsafe': 'critical',
  Repaired: 'info', 'Re-inspected': 'success', 'Under review': 'warning', 'Due for review': 'warning', Withdrawn: 'neutral', 'Check due': 'warning',
  'Out of service': 'critical', Serviced: 'info', 'Changes needed': 'warning', 'Lift in progress': 'info', 'Reorder raised': 'info', Conditional: 'warning',
  'Meeting held': 'info', 'Minutes approved': 'success', 'Sent for calibration': 'info', Calibrated: 'success', 'Under test': 'info', Accepted: 'success',
  'Sample sent': 'info', Ordered: 'info', Fit: 'success', Restricted: 'warning', Unfit: 'critical', Inactive: 'neutral', Retired: 'neutral',
  'Under repair': 'warning', Archived: 'neutral', Disabled: 'neutral', Removed: 'success', Returned: 'success', Cancelled: 'neutral', Failed: 'critical',
}

export function statusTone(status: string): Tone {
  if (workflowStatusTones[status]) return workflowStatusTones[status]
  const value = status.toLowerCase()
  if (/(closed|completed|approved|certified|active|inside|valid|compliant|released|received|resolved|published|connected|operational|issued|finalised|checked in|tagged green|available|operating|passed|sent|delivered|on track|verified|complete)/.test(value) && !/(pending|not|due|in review|in progress)/.test(value)) return 'success'
  if (/(expiring|pending|awaiting|in progress|in review|review due|due inspection|scheduled|planned|submitted|draft|low stock|action required|needs attention|scheduled|open|checked out|exited|warning|amber)/.test(value)) {
    if (/(expiring|low stock|due inspection|action required|review due|needs attention|overdue|amber)/.test(value)) return 'warning'
    if (/(draft|planned|scheduled)/.test(value)) return 'info'
    return 'warning'
  }
  if (/(critical|rejected|denied|failed|suspended|unauthor|invalid|overdue|error|not cleared)/.test(value)) return 'critical'
  if (/(approved|verified|released)/.test(value)) return 'success'
  return 'neutral'
}

export function priorityTone(priority?: string): Tone {
  switch ((priority ?? '').toLowerCase()) {
    case 'critical': return 'critical'
    case 'high': return 'warning'
    case 'medium': return 'info'
    case 'low': return 'neutral'
    default: return 'neutral'
  }
}

export function severityTone(severity: string): Tone {
  switch (severity) {
    case 'critical': return 'critical'
    case 'warning': return 'warning'
    case 'success': return 'success'
    case 'info': return 'info'
    default: return 'neutral'
  }
}

export function formatDate(value?: string, fallback = '—'): string {
  if (!value) return fallback
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
}

export function formatDateShort(value?: string, fallback = '—'): string {
  if (!value) return fallback
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(date)
}

export function formatDateTime(value?: string, fallback = '—'): string {
  if (!value) return fallback
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

export function formatTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(date)
}

export function formatRelative(value?: string, now = Date.now()): string {
  if (!value) return '—'
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return value
  const diff = Math.max(0, now - time)
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return formatDate(value)
}

/** Today's date on this device's clock (YYYY-MM-DD), or the day `addDays` days from today. */
export function todayISO(addDays = 0): string {
  const d = new Date()
  if (addDays) d.setDate(d.getDate() + addDays)
  const offset = d.getTimezoneOffset()
  return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 10)
}

export function greetingFor(date = new Date()): string {
  const hour = date.getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export function initials(name?: string, max = 2): string {
  if (!name) return '—'
  const parts = name.replace(/[^\p{L}\p{N}\s.-]/gu, ' ').split(/\s+/).filter(Boolean)
  if (!parts.length) return '—'
  return parts.slice(0, max).map((part) => part[0]?.toUpperCase()).join('')
}

/** The first two parts of an address ("Harbour Point, Chennai 600001, Tamil Nadu" → "Harbour Point, Chennai 600001"), for tight spaces such as an ID card. */
export function shortPlace(location?: string): string | undefined {
  const parts = (location ?? '').split(',').map((part) => part.trim()).filter(Boolean)
  return parts.length ? parts.slice(0, 2).join(', ') : undefined
}

export function titleCase(value: string): string {
  return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
}

export function humanizeAction(action: string): string {
  const map: Record<string, string> = {
    submit_for_verification: 'Submit for verification', verify_worker: 'Verify worker', reject_worker: 'Reject worker', schedule_induction: 'Schedule induction',
    complete_induction: 'Complete induction', suspend_worker: 'Suspend worker', reinstate_worker: 'Reinstate worker',
    submit_for_approval: 'Submit for approval', approve_permit: 'Approve permit', activate_permit: 'Activate permit', close_permit: 'Close permit',
    assign_corrective_action: 'Assign corrective action', verify_corrective_action: 'Verify corrective action',
    start_incident_review: 'Start incident review', close_incident: 'Close incident', verify_access: 'Verify access', admit_worker: 'Admit worker',
    record_exit: 'Record exit', verify_capa_effectiveness: 'Verify CAPA effectiveness', complete_inspection: 'Complete inspection',
    submit_record: 'Submit record', start_work: 'Start work', start_review: 'Start review',
    approve_record: 'Approve record', close_record: 'Close record', complete_record: 'Complete record',
  }
  return map[action] ?? titleCase(action)
}

export const evidenceLabels: Record<string, string> = {
  identity_checked: 'Identity documents checked against original',
  eligibility_reviewed: 'Eligibility and right-to-work reviewed',
  risk_assessment_complete: 'Risk assessment is complete and attached',
  controls_verified: 'Control measures verified on site',
  site_controls_verified: 'Site controls verified at location',
  isolations_confirmed: 'Isolations confirmed and locked out',
  permit_closeout_verified: 'Work area close-out verified',
  corrective_action_assigned: 'Corrective action owner and due date assigned',
  corrective_action_verified: 'Corrective action verified as effective',
  immediate_controls_in_place: 'Immediate controls in place',
  investigation_complete: 'Investigation report complete',
  corrective_actions_assigned: 'Corrective actions assigned and tracked',
  active_worker_confirmed: 'Active worker confirmed in this project',
  induction_completed: 'Induction completed and attendance signed',
}

export function roleLabel(role: string): string {
  return ({ org_admin: 'Organization Admin', project_admin: 'Project Admin', safety_manager: 'Safety Manager', safety_officer: 'Safety Officer', workforce_admin: 'Workforce Admin', supervisor: 'Supervisor', gate_operator: 'Gate Operator', worker: 'Worker', contractor: 'Contractor', engineering_manager: 'Engineering Manager', quality_manager: 'Quality Manager', procurement_manager: 'Procurement Manager' } as Record<string, string>)[role] ?? titleCase(role)
}

/** Human-readable file size for attached copies and uploaded induction documents. */
export function formatBytes(bytes: number, fallback = '—'): string {
  if (!Number.isFinite(bytes) || bytes < 0) return fallback
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function evidenceLabel(key: string): string {
  return evidenceLabels[key] ?? titleCase(key)
}

export function generateCode(prefix: string): string {
  const year = new Date().getFullYear()
  const random = Math.floor(100 + Math.random() * 900)
  return `${prefix}-${year}-${random}`
}

export function clampText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function exportCsv(filename: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return
  const headers = Object.keys(rows[0])
  const escape = (value: unknown) => {
    const str = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
  }
  const csv = [headers.map(escape).join(','), ...rows.map((row) => headers.map((header) => escape(row[header])).join(','))].join('\r\n')
  downloadFile(filename, `\ufeff${csv}`, 'text/csv;charset=utf-8')
}

export function exportExcel(filename: string, title: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return
  const headers = Object.keys(rows[0])
  const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><style>table{border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:6px 10px;font-family:Calibri;font-size:11pt}th{background:#2f659d;color:#f7f5ff;text-align:left}h1{font-family:Calibri;font-size:16pt}</style></head><body><h1>${escapeHtml(title)}</h1><table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((h) => `<td>${escapeHtml(row[h])}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`
  downloadFile(filename, html, 'application/vnd.ms-excel;charset=utf-8')
}

/** Due today or within the next `days` days. A date already past is overdue, not due soon. */
export function isDueSoon(date: string, days = 3): boolean {
  const due = new Date(`${date}T23:59:59`).getTime()
  if (Number.isNaN(due)) return false
  const left = due - Date.now()
  return left >= 0 && left <= days * 86400000
}

export function isOverdue(date: string, status?: string): boolean {
  if (status && /(closed|completed|approved|cancelled|resolved|published|finalised|exited|checked out|verified|tagged safe|re-inspected|compliant|certified|calibrated|accepted|received|released|returned|archived|withdrawn|removed|retired|rejected|^fit$)/i.test(status)) return false
  const due = new Date(`${date}T23:59:59`).getTime()
  return !Number.isNaN(due) && due < Date.now()
}
