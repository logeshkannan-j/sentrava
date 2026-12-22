import { registerFieldsForType } from './registers'
import { formatDate, formatDateTime } from './utils'

/** Plain labels for record details that are not register fields (older data, workflow step details, nested items). */
const FIELD_LABELS: Record<string, string> = {
  workParty: 'Work party', validFrom: 'Valid from', validTo: 'Valid to', capaOwner: 'CAPA owner', bloodGroup: 'Blood group',
  emergencyContact: 'Emergency contact', idNumber: 'Government ID', validUntil: 'Valid until', docType: 'Document type', minStock: 'Minimum stock',
  nextInspection: 'Next inspection', workerCode: 'Worker / pass code', actionTaken: 'What was done to fix it', correctiveActions: 'Corrective actions',
  correctiveAction: 'Corrective action plan', repairDetails: 'What was repaired', issues: 'Problem found', poNumber: 'Purchase order number',
  resolution: 'How it was fixed', rootCause: 'Root cause', checklist: 'Checklist', signatures: 'Signatures', signedBy: 'Signed by', signedAt: 'Signed on',
  attachments: 'Attachments', photo: 'Photo', photos: 'Photos', contractor: 'Contractor', trade: 'Trade', workers: 'Workers', compliance: 'Compliance (%)',
  aadhaar: 'Aadhaar', aadhaarNumber: 'Aadhaar', pan: 'PAN', panNumber: 'PAN', uan: 'UAN', esic: 'ESIC number', esiNumber: 'ESI number', pfNumber: 'PF number',
  passportNumber: 'Passport number', voterId: 'Voter ID', bankAccount: 'Bank account', accountNumber: 'Account number', ifsc: 'IFSC',
  createdBy: 'Created by', updatedBy: 'Updated by', notes: 'Notes', remarks: 'Remarks', qrCode: 'QR code', cardNumber: 'Card number',
}

/** Turn a field key such as "lostTimeDays" into "Lost time days". */
export function humanizeKey(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key
}

export function fieldLabel(type: string, key: string): string {
  return registerFieldsForType(type).find((field) => field.key === key)?.label ?? FIELD_LABELS[key] ?? humanizeKey(key)
}

const SENSITIVE_KEY = /^(idnumber|aadhaar|aadhar|aadhaarnumber|aadharnumber|governmentid|govtid|nationalid|pan|pannumber|passport|passportnumber|voterid|drivinglicen[cs]e|licen[cs]enumber|uan|esic|esinumber|pfnumber|bankaccount|accountnumber)$/i
const SENSITIVE_DOCUMENTS = /(id proof|address proof|bank|pf|esi|police|aadhaar|pan|passport)/i

/** Government IDs and account numbers are only ever shown with their last 4 characters. */
export function isSensitiveField(key: string, meta: Record<string, unknown> = {}): boolean {
  if (SENSITIVE_KEY.test(key)) return true
  return key === 'number' && typeof meta.documentType === 'string' && SENSITIVE_DOCUMENTS.test(meta.documentType)
}

export function maskId(value: string): string {
  const compact = value.replace(/[\s-]/g, '')
  if (compact.length <= 4) return '••••'
  return `•••• ${compact.slice(-4)}`
}

/** Display text for a single value: dates in the app's date format, numbers grouped, yes/no for true/false. */
export function displayScalar(value: unknown, { type, sensitive = false }: { type?: string; sensitive?: boolean } = {}): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString('en-IN') : '—'
  const text = String(value)
  if (sensitive) return maskId(text)
  if (type === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(text)) return formatDate(text)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return formatDateTime(text)
  return text
}

const CHECK_LABEL_KEYS = ['label', 'item', 'name', 'title', 'question', 'text', 'requirement', 'check']
const CHECK_STATE_KEYS = ['done', 'checked', 'ok', 'passed', 'complete', 'completed', 'compliant', 'value', 'status', 'result']

export interface ChecklistEntry { label: string; state: 'yes' | 'no' | 'na' | 'text'; note: string }

/** Lists of { label, done } style items read as a checklist; returns null when the list has another shape. */
export function asChecklist(items: unknown[]): ChecklistEntry[] | null {
  if (!items.length || !items.every((item) => item && typeof item === 'object' && !Array.isArray(item))) return null
  const entries: ChecklistEntry[] = []
  for (const raw of items as Array<Record<string, unknown>>) {
    const labelKey = CHECK_LABEL_KEYS.find((key) => typeof raw[key] === 'string')
    const stateKey = CHECK_STATE_KEYS.find((key) => key in raw)
    if (!labelKey || !stateKey) return null
    const value = raw[stateKey]
    const text = String(value ?? '').toLowerCase()
    const state = value === true || ['yes', 'pass', 'passed', 'ok', 'done', 'complete', 'completed', 'compliant', 'true'].includes(text) ? 'yes'
      : value === false || ['no', 'fail', 'failed', 'not done', 'false', 'non-compliant'].includes(text) ? 'no'
        : ['na', 'n/a', 'not applicable', 'not required'].includes(text) ? 'na' : 'text'
    const note = [state === 'text' ? String(value ?? '') : '', typeof raw.note === 'string' ? raw.note : typeof raw.remarks === 'string' ? raw.remarks : ''].filter(Boolean).join(' — ')
    entries.push({ label: String(raw[labelKey]), state, note })
  }
  return entries
}
