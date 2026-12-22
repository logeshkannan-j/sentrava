import { roleDefinition } from './identity.mjs'

/** Passwords: at least 8 characters with letters and numbers (the same rule everywhere a password is set). */
export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 128
export const PASSWORD_RULE_TEXT = `Use at least ${PASSWORD_MIN_LENGTH} characters, with both letters and numbers.`

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) return `The password is too short. ${PASSWORD_RULE_TEXT}`
  if (password.length > PASSWORD_MAX_LENGTH) return `The password is too long. Use ${PASSWORD_MAX_LENGTH} characters or fewer.`
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return `The password needs both letters and numbers. ${PASSWORD_RULE_TEXT}`
  return null
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Emails are stored trimmed and in lower case, so matching never depends on capital letters. */
export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 160 && EMAIL_PATTERN.test(value)
}

/** "lo•••@gmail.com": enough to recognise your own address without showing it in full. */
export function maskEmail(email) {
  const [local, domain] = String(email ?? '').split('@')
  if (!local || !domain) return ''
  return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`
}

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,40}$/
export const USERNAME_RULE_TEXT = 'Use 3–41 letters or numbers. Dots, dashes and underscores are fine; no spaces.'

/** Suggest a username from an email address or a name: "meera.s@gmail.com" → "meera.s". */
export function usernameBase(source) {
  const text = String(source ?? '').trim().toLowerCase()
  const local = text.includes('@') ? text.split('@')[0] : text.replace(/\s+/g, '.')
  let base = local.normalize('NFKD').replace(/[^a-z0-9._-]/g, '').replace(/[._-]{2,}/g, '.').replace(/^[._-]+|[._-]+$/g, '')
  if (base.length > 36) base = base.slice(0, 36).replace(/[._-]+$/g, '')
  if (base.length < 3) base = `${base || 'user'}.site`.replace(/^[._-]+/, '')
  return base
}

export function suggestUsername(source, isTaken) {
  const base = usernameBase(source)
  if (USERNAME_PATTERN.test(base) && !isTaken(base)) return base
  for (let suffix = 2; suffix < 500; suffix += 1) {
    const candidate = `${base}${suffix}`
    if (USERNAME_PATTERN.test(candidate) && !isTaken(candidate)) return candidate
  }
  return ''
}

// ---------- Site access codes ----------

/** No 0/O, 1/I/L: every character is easy to read out over the phone and type on a site keypad. */
export const ACCESS_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const ACCESS_CODE_LENGTH = 8

/** Strip spaces and dashes and use capitals: "abcd efgh" and "ABCD-EFGH" are the same code. */
export function normalizeAccessCode(value) {
  return typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
}

export function formatAccessCode(code) {
  const clean = normalizeAccessCode(code)
  return clean.length === ACCESS_CODE_LENGTH ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

/**
 * What a person is joining as. Each access type maps to one of the roles in server/identity.mjs;
 * the organization admin role is never handed out by code (admins add other admins in Users & Access).
 */
export const ACCESS_TYPES = [
  { id: 'staff', label: 'Staff', role: 'supervisor', description: 'Site engineers and supervisors: raise observations, permits and toolbox talks.' },
  { id: 'contractor', label: 'Contractor', role: 'contractor', description: 'Contractor in-charge: sees their workers and uploads induction documents.' },
  { id: 'store', label: 'Store', role: 'procurement_manager', description: 'Stores and purchase: PPE and material requests, vendors and supplier documents.' },
  { id: 'security', label: 'Security', role: 'gate_operator', description: 'Gate team: entry and exit, visitors, vehicles and material passes.' },
  { id: 'safety_officer', label: 'Safety Officer', role: 'safety_officer', description: 'Raises and follows up permits, inspections and observations.' },
  { id: 'safety_manager', label: 'Safety Manager', role: 'safety_manager', description: 'Approves safety records and looks after safety across their sites.' },
  { id: 'hr', label: 'HR', role: 'workforce_admin', description: 'Workers, attendance, medical fitness and labour records.' },
  { id: 'engineering', label: 'Engineering & MEP', role: 'engineering_manager', description: 'Equipment, cranes, maintenance and electrical safety.' },
  { id: 'quality', label: 'Quality', role: 'quality_manager', description: 'NCRs, quality inspections, material tests and audits.' },
  { id: 'project_admin', label: 'Project Admin', role: 'project_admin', description: 'Runs everything on their assigned projects, except user accounts.' },
  { id: 'worker', label: 'View only', role: 'worker', description: 'Can look at project information but cannot change anything.' },
]

export function accessTypeFor(id) {
  return ACCESS_TYPES.find((entry) => entry.id === id) ?? null
}

export function accessTypeCatalog() {
  return ACCESS_TYPES.map((entry) => {
    const role = roleDefinition(entry.role)
    return { ...entry, roleLabel: role.label, department: role.department }
  })
}
