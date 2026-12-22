import type { LucideIcon } from 'lucide-react'
import {
  Activity, AlertTriangle, ArrowUpFromLine, BadgeCheck, BarChart3, Bell, BookOpen, Building2, CalendarCheck, Car, Contact,
  ClipboardCheck, ClipboardList, DoorOpen, Eye, FileBarChart, FileSearch, FileText, FileUp, FileWarning, FlaskConical, FolderKanban, FolderLock, Glasses, GraduationCap,
  HardHat, HeartPulse, IdCard, KeyRound, Layers, LayoutDashboard, Leaf, LifeBuoy, Mail, Map, MessageCircle, PackageCheck, Plug, Radar, ScanLine, ScrollText,
  SearchCheck, Server, Settings, ShieldAlert, ShieldCheck, Siren, Sparkles, TrendingUp, UserCheck, UserCog, UserPlus, Users, Wrench,
} from 'lucide-react'
import type { LucideProps } from 'lucide-react'
import { registerCatalog } from './registers'
import type { ApiContext } from './types'

export type NavKind = 'dashboard' | 'command-centre' | 'project-overview' | 'projects' | 'gate-dashboard' | 'gate-terminal' | 'worker-registration'
  | 'id-cards' | 'ai' | 'analytics' | 'reports' | 'predictive-risk' | 'notifications' | 'permissions' | 'audit' | 'system' | 'settings' | 'records'
  | 'departments' | 'users' | 'whatsapp' | 'downloads' | 'monthly-report'
  | 'staff-directory' | 'security-team' | 'id-card-control' | 'legal-documents' | 'induction-documents'

export interface NavCreateConfig {
  type: string
  module: string
  status: string
  prefix: string
  label: string
  dateLabel?: string
}

export interface NavItem {
  key: string
  label: string
  group: string
  icon: LucideIcon
  description: string
  kind: NavKind
  module?: string
  type?: string
  types?: string[]
  initialStatus?: string
  create?: NavCreateConfig
  accent?: string
}

export interface NavGroup {
  id: string
  label: string
}

export const navGroups: NavGroup[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'operations', label: 'Project Operations' },
  { id: 'safety', label: 'Safety Management' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'mep', label: 'MEP' },
  { id: 'quality', label: 'Quality' },
  { id: 'security', label: 'Security & Access' },
  { id: 'workforce', label: 'Workforce & HR' },
  { id: 'procurement', label: 'PPE & Materials' },
  { id: 'intelligence', label: 'Intelligence' },
  { id: 'communication', label: 'Communication' },
  { id: 'administration', label: 'Administration' },
  { id: 'downloads', label: 'Downloads' },
]

const create = (type: string, module: string, status: string, prefix: string, label: string, dateLabel?: string): NavCreateConfig => ({ type, module, status, prefix, label, dateLabel })

type RawNavItem = Omit<NavItem, 'description'> & { description?: string }
const groupLabelById = Object.fromEntries(navGroups.map((group) => [group.id, group.label])) as Record<string, string>

const rawNavItems: RawNavItem[] = [
  // OVERVIEW
  { key: 'dashboard', label: 'Global Dashboard', group: 'overview', icon: LayoutDashboard, kind: 'dashboard', description: 'Executive safety, workforce and operational performance across the active scope.' },
  { key: 'monthly-report', label: 'Monthly Safety Report', group: 'overview', icon: CalendarCheck, kind: 'monthly-report', description: 'Monthly safety performance: manpower, safe man-hours, training, observations, injuries, NCRs, walk-throughs and the site score.' },
  { key: 'departments', label: 'Department Dashboards', group: 'overview', icon: Layers, kind: 'departments', description: 'Live register status, workload and activity for every department your role can access.' },
  { key: 'command-centre', label: 'Command Centre', group: 'overview', icon: Radar, kind: 'command-centre', description: 'Live operational picture combining gates, alerts, approvals and site activity.' },
  { key: 'project-overview', label: 'Project Overview', group: 'overview', icon: Map, kind: 'project-overview', description: 'Interactive site map, zones, permits, incidents and emergency infrastructure.' },

  // PROJECT OPERATIONS
  { key: 'projects', label: 'Projects', group: 'operations', icon: FolderKanban, kind: 'projects', description: 'Portfolio of projects with progress, clients, locations and controls.' },
  { key: 'site-activities', label: 'Site Activities', group: 'operations', icon: Activity, kind: 'records', types: ['activity'], create: create('activity', 'Site Activities', 'Planned', 'ACT', 'New site activity', 'Planned date') },
  { key: 'dpr', label: 'Daily Progress Reports', group: 'operations', icon: FileText, kind: 'records', types: ['dlr'], create: create('dlr', 'Daily Progress Reports', 'Draft', 'DLR', 'New daily progress report', 'Report date') },
  { key: 'workforce', label: 'Workforce', group: 'operations', icon: HardHat, kind: 'records', types: ['worker'], create: create('worker', 'Workforce', 'Draft', 'WRK', 'Register worker', 'Induction date') },
  { key: 'contractors', label: 'Contractors', group: 'operations', icon: Building2, kind: 'records', types: ['contractor'], create: create('contractor', 'Contractors', 'Draft', 'CON', 'New contractor') },

  // SAFETY MANAGEMENT
  { key: 'permits', label: 'Permit to Work', group: 'safety', icon: ShieldCheck, kind: 'records', types: ['permit'], create: create('permit', 'Permit to Work', 'Draft', 'PTW', 'New permit', 'Valid until') },
  { key: 'risk-assessments', label: 'Risk Assessment', group: 'safety', icon: ClipboardList, kind: 'records', types: ['risk_assessment'], create: create('risk_assessment', 'Risk Assessment', 'Draft', 'RA', 'New risk assessment', 'Review date') },
  { key: 'jsa', label: 'JSA / HIRA', group: 'safety', icon: SearchCheck, kind: 'records', types: ['jsa'], create: create('jsa', 'JSA / HIRA', 'Draft', 'JSA', 'New JSA / HIRA', 'Review date') },
  { key: 'inspections', label: 'Inspections', group: 'safety', icon: ClipboardCheck, kind: 'records', types: ['inspection'], create: create('inspection', 'Inspections', 'Scheduled', 'INS', 'Schedule inspection', 'Scheduled date') },
  { key: 'observations', label: 'Observations', group: 'safety', icon: Eye, kind: 'records', types: ['observation'], create: create('observation', 'Observations', 'Open', 'OBS', 'Report observation', 'Due date') },
  { key: 'ncr', label: 'NCR / CAPA', group: 'safety', icon: FileWarning, kind: 'records', types: ['ncr'], create: create('ncr', 'NCR / CAPA', 'Open', 'NCR', 'Raise NCR', 'Target closure') },
  { key: 'incidents', label: 'Incidents', group: 'safety', icon: AlertTriangle, kind: 'records', types: ['incident'], create: create('incident', 'Incidents', 'Open', 'INC', 'Report incident', 'Target close') },
  { key: 'audits', label: 'Audits', group: 'safety', icon: ScrollText, kind: 'records', types: ['audit'], create: create('audit', 'Audits', 'Planned', 'AUD', 'Plan audit', 'Audit date') },
  { key: 'ppe', label: 'PPE', group: 'safety', icon: Glasses, kind: 'records', types: ['ppe'], create: create('ppe', 'PPE', 'In stock', 'PPE', 'Add PPE item', 'Re-order date') },
  { key: 'equipment', label: 'Equipment', group: 'safety', icon: Wrench, kind: 'records', types: ['equipment'], create: create('equipment', 'Equipment', 'Available', 'EQ', 'Register equipment', 'Inspection due') },
  { key: 'lifting', label: 'Lifting', group: 'safety', icon: ArrowUpFromLine, kind: 'records', types: ['lifting'], create: create('lifting', 'Lifting', 'In review', 'LFT', 'New lift plan', 'Lift date') },
  { key: 'scaffolding', label: 'Scaffolding', group: 'safety', icon: Building2, kind: 'records', types: ['scaffolding'], create: create('scaffolding', 'Scaffolding', 'Inspection due', 'SCF', 'Register scaffold', 'Next inspection') },
  { key: 'emergency', label: 'Emergency Management', group: 'safety', icon: Siren, kind: 'records', types: ['emergency'], create: create('emergency', 'Emergency Management', 'Open', 'EMR', 'New emergency item', 'Due date') },
  { key: 'environment', label: 'Environment', group: 'safety', icon: Leaf, kind: 'records', types: ['environment'], create: create('environment', 'Environment', 'Open', 'ENV', 'New environmental check', 'Due date') },

  // SECURITY & ACCESS
  { key: 'gate-dashboard', label: 'Gate Dashboard', group: 'security', icon: DoorOpen, kind: 'gate-dashboard', description: 'Control-room view of workers, visitors, vehicles and gate events.' },
  { key: 'worker-entry', label: 'Worker Entry / Exit', group: 'security', icon: ScanLine, kind: 'gate-terminal', description: 'Fast gate terminal with QR scanning, checks and entry / exit actions.' },
  { key: 'visitors', label: 'Visitor Management', group: 'security', icon: UserCheck, kind: 'records', types: ['visitor'], create: create('visitor', 'Visitor Management', 'Pending', 'VIS', 'Pre-register visitor', 'Visit date') },
  { key: 'vehicles', label: 'Vehicle Management', group: 'security', icon: Car, kind: 'records', types: ['vehicle'], create: create('vehicle', 'Vehicle Management', 'Scheduled', 'VEH', 'Register vehicle', 'Expected date') },
  { key: 'materials', label: 'Material Gate Pass', group: 'security', icon: PackageCheck, kind: 'records', types: ['material'], create: create('material', 'Material Gate Pass', 'Pending', 'MGP', 'New material gate pass', 'Movement date') },
  { key: 'access-control', label: 'Access Control', group: 'security', icon: KeyRound, kind: 'records', types: ['access'], create: create('access', 'Access Control', 'Pending', 'GA', 'Issue gate pass', 'Valid until') },
  { key: 'security-team', label: 'Security Team', group: 'security', icon: ShieldCheck, kind: 'security-team', description: 'Security roster with designations, gate assignments, shifts and on-duty status.' },

  // WORKFORCE
  { key: 'worker-registration', label: 'Worker Registration', group: 'workforce', icon: UserPlus, kind: 'worker-registration', description: 'Eight-step onboarding from personal details to digital ID.' },
  { key: 'staff-directory', label: 'Staff Directory', group: 'workforce', icon: Contact, kind: 'staff-directory', description: 'Employees and contractors with live IN / OUT status, movement history and date, month and year filters.' },
  { key: 'induction-documents', label: 'Induction Documents', group: 'workforce', icon: FileUp, kind: 'induction-documents', description: 'Contractor-uploaded worker induction documents with uploader details, timestamps and screening decisions.' },
  { key: 'identity-verification', label: 'Identity Verification', group: 'workforce', icon: BadgeCheck, kind: 'records', types: ['worker'], initialStatus: 'Pending verification', description: 'Review submitted worker identities and clear them for induction.' },
  { key: 'induction', label: 'Induction', group: 'workforce', icon: BookOpen, kind: 'records', types: ['induction'], create: create('induction', 'Induction', 'Scheduled', 'IND', 'Schedule induction', 'Induction date') },
  { key: 'id-cards', label: 'Digital ID Cards', group: 'workforce', icon: IdCard, kind: 'id-cards', description: 'Generate, verify and print premium digital workforce credentials.' },
  { key: 'id-card-control', label: 'ID Card Control', group: 'workforce', icon: ShieldAlert, kind: 'id-card-control', description: 'Approve, reject or reset worker ID cards; rejected cards are blocked at the gate terminal.' },
  { key: 'training', label: 'Training', group: 'workforce', icon: GraduationCap, kind: 'records', types: ['training'], create: create('training', 'Training', 'Planned', 'TRN', 'Plan training', 'Training date') },
  { key: 'attendance', label: 'Attendance', group: 'workforce', icon: CalendarCheck, kind: 'records', types: ['attendance'], create: create('attendance', 'Attendance', 'Draft', 'ATT', 'New attendance roll-up', 'Date') },
  { key: 'dlr', label: 'DLR', group: 'workforce', icon: FileText, kind: 'records', types: ['dlr'], create: create('dlr', 'Daily Progress Reports', 'Draft', 'DLR', 'New daily labour report', 'Report date') },

  // INTELLIGENCE
  { key: 'ai', label: 'Biggie', group: 'intelligence', icon: Sparkles, kind: 'ai', description: 'Biggie — SENTRAVA\'s safety companion, grounded in live project records.' },
  { key: 'analytics', label: 'Analytics', group: 'intelligence', icon: BarChart3, kind: 'analytics', description: 'Safety, workforce, risk and contractor performance analytics.' },
  { key: 'reports', label: 'Reports', group: 'intelligence', icon: FileBarChart, kind: 'reports', description: 'Board-ready reports with branded PDF and Excel export.' },
  { key: 'predictive-risk', label: 'Predictive Risk', group: 'intelligence', icon: TrendingUp, kind: 'predictive-risk', description: 'Leading-indicator risk model with heat map and 30-day outlook.' },
  { key: 'document-intelligence', label: 'Document Intelligence', group: 'intelligence', icon: FileSearch, kind: 'records', types: ['document'], create: create('document', 'Document Intelligence', 'Draft', 'DOC', 'Index document', 'Review date') },

  // COMMUNICATION
  { key: 'whatsapp', label: 'WhatsApp Centre', group: 'communication', icon: MessageCircle, kind: 'whatsapp', description: 'Send record-linked WhatsApp notifications and answer register questions from authorised data via the Business Cloud API.' },
  { key: 'email', label: 'Email Centre', group: 'communication', icon: Mail, kind: 'records', module: 'Email Centre', types: ['message'], create: create('message', 'Email Centre', 'Scheduled', 'MSG', 'New email', 'Send date') },
  { key: 'notifications', label: 'Notifications', group: 'communication', icon: Bell, kind: 'notifications', description: 'Alerts, approval requests and system signals across the active scope.' },
  { key: 'support-tickets', label: 'Support Tickets', group: 'communication', icon: LifeBuoy, kind: 'records', types: ['ticket'], create: create('ticket', 'Support Tickets', 'Open', 'TKT', 'Raise support ticket', 'Target date') },

  // ADMINISTRATION
  { key: 'users', label: 'Users & Access', group: 'administration', icon: Users, kind: 'users', description: 'Create department accounts, assign roles and projects, and manage phone numbers linked to WhatsApp.' },
  { key: 'org-settings', label: 'Organization Settings', group: 'administration', icon: Settings, kind: 'settings', description: 'Organization profile, regional formats, security and notification preferences.' },
  { key: 'user-permissions', label: 'User Permissions', group: 'administration', icon: UserCog, kind: 'permissions', description: 'Role-based access policy and project scope configuration.' },
  { key: 'integrations', label: 'Integrations', group: 'administration', icon: Plug, kind: 'records', types: ['integration'], create: create('integration', 'Integrations', 'Not configured', 'INT', 'Add integration', 'Review date') },
  { key: 'legal-documents', label: 'Legal Document Vault', group: 'administration', icon: FolderLock, kind: 'legal-documents', description: 'Store statutory licences, policies and legal documents with attached copies, version history and expiry tracking.' },
  { key: 'audit-logs', label: 'Audit Logs', group: 'administration', icon: ScrollText, kind: 'audit', description: 'Immutable trail of workflow transitions, gate actions and record events.' },
  { key: 'system-health', label: 'System Health', group: 'administration', icon: Server, kind: 'system', description: 'Live status of the local SENTRAVA API, datastore and services.' },

  // DOWNLOADS — exact sections in the listed order (1 → 6). Files are served from /downloads/<folder>/.
  { key: 'downloads-work-permits', label: 'Work Permits', group: 'downloads', icon: ShieldCheck, kind: 'downloads', description: 'Downloadable work permit soft copies for general, lifting, height, excavation, electrical, night and confined-space work.' },
  { key: 'downloads-checklists', label: 'Site Inspection Checklists', group: 'downloads', icon: ClipboardCheck, kind: 'downloads', description: 'Downloadable site inspection checklists and test sheets for gondolas, MIVAN platforms, RCCB / ELCB, earth pits and labour camps.' },
  { key: 'downloads-audits', label: 'Rapid Safety Audit Reports', group: 'downloads', icon: FileSearch, kind: 'downloads', description: 'Downloadable rapid safety audit reports for housekeeping and electrical inspections.' },
  { key: 'downloads-worker-fitness', label: 'Worker Fitness', group: 'downloads', icon: HeartPulse, kind: 'downloads', description: 'Downloadable worker fitness screening forms for height work.' },
  { key: 'downloads-coshh', label: 'Hazardous Substances (COSHH)', group: 'downloads', icon: FlaskConical, kind: 'downloads', description: 'Downloadable COSHH risk assessment sheets for hazardous substances.' },
  { key: 'downloads-monthly', label: 'Monthly Reporting', group: 'downloads', icon: FileBarChart, kind: 'downloads', description: 'Monthly safety data sheet, performance score card and archived monthly performance reports.' },
]

const registerNavGroup: Record<string, string> = {
  safety: 'safety', hr: 'workforce', engineering: 'engineering', mep: 'mep', quality: 'quality',
  administration: 'administration', security: 'security', procurement: 'procurement',
}

const registerNavIcon: Record<string, LucideIcon> = {
  safety: ShieldCheck, hr: UserCheck, engineering: Wrench, mep: Plug, quality: ClipboardCheck,
  administration: Building2, security: KeyRound, procurement: PackageCheck,
}

// PPE and material requests raised by safety staff stay in the Safety Management group.
const registerGroupFor = (type: string, department: string) => (type === 'purchase_request' ? 'safety' : registerNavGroup[department] ?? 'safety')

// Every register that declares `nav: true` in the shared catalog gets its own workspace, create form and numbering.
const catalogNavItems: RawNavItem[] = Object.entries(registerCatalog)
  .filter(([, register]) => register.nav)
  .map(([type, register]) => ({
    key: type.replace(/_/g, '-'),
    label: register.label,
    group: registerGroupFor(type, register.department),
    icon: registerNavIcon[register.department] ?? ClipboardList,
    kind: 'records',
    types: [type],
    create: create(type, register.module, register.initialStatus, register.prefix, `New ${register.label.toLowerCase()}`, register.dateLabel),
  }))

export const navItems: NavItem[] = [...rawNavItems, ...catalogNavItems].map((item) => ({
  ...item,
  description: item.description ?? (item.kind === 'records'
    ? `Search, filter, create and progress ${item.label.toLowerCase()} records for the active project with workflow controls and a full audit trail.`
    : `${item.label} · ${groupLabelById[item.group] ?? 'Workspace'}.`),
}))

export const navByKey: Record<string, NavItem> = Object.fromEntries(navItems.map((item) => [item.key, item]))

export function getNav(key: string): NavItem {
  return navByKey[key] ?? navByKey.dashboard
}

const typeToNav: Record<string, string> = {
  project: 'projects', permit: 'permits', inspection: 'inspections', observation: 'observations', incident: 'incidents', worker: 'workforce',
  access: 'access-control', visitor: 'visitors', vehicle: 'vehicles', material: 'materials', activity: 'site-activities', equipment: 'equipment',
  report: 'reports', risk_assessment: 'risk-assessments', jsa: 'jsa', ncr: 'ncr', ppe: 'ppe', lifting: 'lifting', scaffolding: 'scaffolding',
  emergency: 'emergency', environment: 'environment', induction: 'induction', training: 'training', attendance: 'attendance', dlr: 'dpr',
  contractor: 'contractors', document: 'document-intelligence', ticket: 'support-tickets', audit: 'audits', integration: 'integrations',
  setting: 'org-settings', system: 'system-health', message: 'whatsapp', notification: 'notifications', conversation: 'ai',
  ...Object.fromEntries(catalogNavItems.filter((item) => item.types?.[0]).map((item) => [item.types![0], item.key])),
}

export function navKeyForRecord(record: { type?: string; module?: string }): string {
  if (record.type === 'message' && record.module === 'Email Centre') return 'email'
  return typeToNav[record.type ?? ''] ?? 'dashboard'
}

/** Nav key for a register type, or null when the register has no dedicated workspace. */
export function navKeyForRegisterType(type: string): string | null {
  if (type === 'message') return null
  const key = typeToNav[type]
  return key && navByKey[key] && navByKey[key].kind !== 'dashboard' ? key : null
}

type NavScope = Pick<ApiContext, 'allowedTypes' | 'canUseGate' | 'canManageUsers' | 'createTypes' | 'departments' | 'hasMonthlyReports'
  | 'canViewSecurityTeam' | 'canViewIdCardControl' | 'canViewLegalDocs' | 'canViewInductionDocs'>

/**
 * Whether the signed-in role can open a navigation destination. Mirrors the server-side
 * register permissions so departments only see their own registers in the workspace.
 */
export function canViewNavItem(item: NavItem, scope: NavScope | null | undefined): boolean {
  if (!scope) return true
  const allowed = scope.allowedTypes ?? '*'
  const canView = (type: string) => allowed === '*' || allowed.includes(type)
  if (item.kind === 'gate-dashboard' || item.kind === 'gate-terminal') return Boolean(scope.canUseGate)
  if (item.kind === 'users') return Boolean(scope.canManageUsers)
  // The onboarding wizard creates worker records; viewing safety induction does not grant that.
  if (item.kind === 'worker-registration') return canCreateType('worker', scope)
  if (item.kind === 'id-cards') return canView('worker')
  // Capability-gated workspaces: roles without access never see the destination instead of hitting a 403 page.
  if (item.kind === 'security-team') return Boolean(scope.canViewSecurityTeam)
  if (item.kind === 'id-card-control') return Boolean(scope.canViewIdCardControl)
  if (item.kind === 'legal-documents') return Boolean(scope.canViewLegalDocs)
  if (item.kind === 'induction-documents') return Boolean(scope.canViewInductionDocs)
  // Shown only when the server reports monthly safety reports this role may read.
  if (item.kind === 'monthly-report') return scope.hasMonthlyReports === true
  if (item.kind === 'records') {
    if (!item.types?.length) return true
    return item.types.some(canView)
  }
  return true
}

export function visibleNavItems(scope: NavScope | null | undefined): NavItem[] {
  return navItems.filter((item) => canViewNavItem(item, scope))
}

type CreateScope = Pick<ApiContext, 'createTypes'>

/** Whether the current role may create records of this type (server-enforced on POST /api/records). */
export function canCreateType(type: string | undefined, scope: CreateScope | null | undefined): boolean {
  if (!type) return false
  const createTypes = scope?.createTypes ?? '*'
  return createTypes === '*' || createTypes.includes(type)
}

/**
 * Create actions available to the current role, with the actor's own departments and the
 * most-used registers first. No hard cap by default so every permitted register stays
 * reachable from the Quick create menu and command palette search, even when it has no workspace.
 */
const PREFERRED_CREATE_KEYS = ['permits', 'purchase-request', 'observations', 'inspections', 'incidents', 'ncr']

export function quickCreateNavItems(scope: (NavScope & CreateScope) | null | undefined, limit = Number.POSITIVE_INFINITY): NavItem[] {
  const owned = new Set(scope?.departments ?? [])
  const rank = (item: NavItem) => {
    const type = item.types?.[0]
    const department = type ? registerCatalog[type]?.department : undefined
    const foreign = department && owned.size > 0 && !owned.has(department) ? 1 : 0
    const index = PREFERRED_CREATE_KEYS.indexOf(item.key)
    return [foreign, index === -1 ? PREFERRED_CREATE_KEYS.length : index] as const
  }
  return visibleNavItems(scope)
    .filter((item) => item.kind === 'records' && item.create && item.types?.some((type) => canCreateType(type, scope)))
    .map((item, order) => ({ item, order, rank: rank(item) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item)
}

export function iconProps(props: LucideProps = {}) {
  return { size: 18, strokeWidth: 1.8, ...props }
}
