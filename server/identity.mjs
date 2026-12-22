import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/** The eight operational departments of the platform. */
export const DEPARTMENTS = {
  safety: { label: 'Safety', description: 'EHS governance, permits, inspections, incidents and field assurance.' },
  hr: { label: 'Human Resources', description: 'Workforce onboarding, attendance, medical fitness, welfare and labour compliance.' },
  engineering: { label: 'Engineering', description: 'Plant, lifting equipment, maintenance, inspection and calibration.' },
  mep: { label: 'MEP', description: 'Electrical safety, LOTO, earthing, generators and temporary power.' },
  quality: { label: 'Quality', description: 'NCR, CAPA, inspections, material testing and quality audits.' },
  administration: { label: 'Administration', description: 'Facilities, accommodation, transport, assets and organization administration.' },
  security: { label: 'Security', description: 'Gate access, visitors, vehicles, materials and security incidents.' },
  procurement: { label: 'Procurement', description: 'Purchase requests, vendors, material procurement and supplier documents.' },
  operations: { label: 'Project Operations', description: 'Projects, site activities, contractors and daily progress.' },
  intelligence: { label: 'Intelligence', description: 'Reports and analytics.' },
  communication: { label: 'Communication', description: 'Notifications and messaging.' },
}

export const DEPARTMENT_ORDER = ['safety', 'hr', 'engineering', 'mep', 'quality', 'administration', 'security', 'procurement']

/** Role catalogue. The first eight entries are the standard departmental roles. */
export const ROLE_DEFINITIONS = {
  org_admin: {
    label: 'Organization Admin', department: 'administration', summary: 'Full organization-wide access to every department, register, user and setting.',
  },
  safety_manager: {
    label: 'Safety Manager', department: 'safety', summary: 'Owns safety registers, approvals and EHS governance across assigned projects.',
  },
  safety_officer: {
    label: 'Safety Officer', department: 'safety', summary: 'Raises and progresses field safety records, inspections and observations.',
  },
  workforce_admin: {
    label: 'HR Manager', department: 'hr', summary: 'Manages workforce, HR, medical, welfare and labour registers.',
  },
  engineering_manager: {
    label: 'Engineering & MEP Manager', department: 'engineering', summary: 'Manages engineering and MEP registers, maintenance and inspections.',
  },
  quality_manager: {
    label: 'Quality Manager', department: 'quality', summary: 'Manages quality, NCR, CAPA, material testing and audit registers.',
  },
  gate_operator: {
    label: 'Security & Gate Officer', department: 'security', summary: 'Controls gate entry/exit, visitors, vehicles, materials and security incidents.',
  },
  procurement_manager: {
    label: 'Procurement Manager', department: 'procurement', summary: 'Manages purchase requests, vendors, procurement and supplier documents.',
  },
  project_admin: {
    label: 'Project Admin', department: 'administration', summary: 'Manages registers, approvals and settings across assigned projects.',
  },
  supervisor: {
    label: 'Site Supervisor', department: 'operations', summary: 'Raises field observations, permits, toolbox talks and site activities.',
  },
  worker: {
    label: 'Worker', department: 'operations', summary: 'Read-only access to assigned project information.',
  },
  contractor: {
    label: 'Contractor', department: 'operations', summary: 'Views workforce and induction records for assigned projects and uploads worker induction documents for screening.',
  },
}

export const PRIMARY_ROLES = ['org_admin', 'safety_manager', 'safety_officer', 'workforce_admin', 'engineering_manager', 'quality_manager', 'gate_operator', 'procurement_manager']

export function roleDefinition(role) {
  return ROLE_DEFINITIONS[role] ?? { label: role, department: 'operations', summary: '' }
}

export function departmentDefinition(department) {
  return DEPARTMENTS[department] ?? { label: department, description: '' }
}

/** The sample accounts' password, printed in the README and on the demo sign-in page, so never safe for real data. */
export const PUBLIC_DEMO_PASSWORD = 'Sentrava@2026'
export const DEMO_PASSWORD = process.env.SENTRAVA_DEMO_PASSWORD?.trim() || PUBLIC_DEMO_PASSWORD

/** Seeded local demo accounts — one for each of the eight department roles. */
export const DEMO_USERS = [
  { username: 'admin', displayName: 'Logesh Kannan', department: 'administration', role: 'org_admin', projects: '*', phone: '' },
  { username: 'safety.manager', displayName: 'David Raj', department: 'safety', role: 'safety_manager', projects: ['PR-2026-001', 'PR-2026-014'], phone: '' },
  { username: 'safety.officer', displayName: 'Meera S.', department: 'safety', role: 'safety_officer', projects: ['PR-2026-001'], phone: '' },
  { username: 'hr.manager', displayName: 'Kavya M.', department: 'hr', role: 'workforce_admin', projects: ['PR-2026-001', 'PR-2026-014', 'PR-2026-021'], phone: '' },
  { username: 'engineering.manager', displayName: 'Anand R.', department: 'engineering', role: 'engineering_manager', projects: ['PR-2026-001', 'PR-2026-014'], phone: '' },
  { username: 'quality.manager', displayName: 'Priya N.', department: 'quality', role: 'quality_manager', projects: '*', phone: '' },
  { username: 'security.officer', displayName: 'Senthil V.', department: 'security', role: 'gate_operator', projects: ['PR-2026-001'], phone: '' },
  { username: 'procurement.manager', displayName: 'Vishal Steel', department: 'procurement', role: 'procurement_manager', projects: '*', phone: '' },
  { username: 'contractor', displayName: 'Rajesh Kumar', department: 'operations', role: 'contractor', projects: ['PR-2026-001', 'PR-2026-014'], phone: '' },
]

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(String(password), salt, 32).toString('hex')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  try {
    const actual = scryptSync(String(password), parts[1], 32)
    const expected = Buffer.from(parts[2], 'hex')
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex')
}

export function normalizePhoneNumber(value) {
  if (typeof value !== 'string') return ''
  const digits = value.replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : ''
}
