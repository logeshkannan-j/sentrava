import type { LucideIcon } from 'lucide-react'
import {
  Activity, AlertTriangle, ArrowUpFromLine, BadgeCheck, BarChart3, Bell, BookOpen, Building2, CalendarCheck, Car, Contact,
  ClipboardCheck, ClipboardList, DoorOpen, Eye, FileBarChart, FileSearch, FileText, FileUp, FileWarning, FlaskConical, FolderKanban, FolderLock, Glasses, GraduationCap,
  HardHat, HeartPulse, House, IdCard, KeyRound, Layers, LayoutDashboard, Leaf, LifeBuoy, ListChecks, Mail, Map, MapPin, MessageCircle, PackageCheck, Plug, Radar, ScanLine, ScrollText,
  SearchCheck, Server, Settings, ShieldAlert, ShieldCheck, Siren, Sparkles, TrendingUp, UserCheck, UserCog, UserPlus, Users, Wrench,
} from 'lucide-react'
import type { LucideProps } from 'lucide-react'
import { registerCatalog } from './registers'
import type { ApiContext } from './types'

export type NavKind = 'dashboard' | 'command-centre' | 'project-overview' | 'projects' | 'gate-dashboard' | 'gate-terminal' | 'security-gate' | 'worker-registration'
  | 'id-cards' | 'ai' | 'analytics' | 'reports' | 'predictive-risk' | 'notifications' | 'permissions' | 'audit' | 'system' | 'settings' | 'records'
  | 'departments' | 'users' | 'whatsapp' | 'downloads' | 'monthly-report'
  | 'staff-directory' | 'security-team' | 'id-card-control' | 'legal-documents' | 'induction-documents'
  | 'permit-checklists'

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
  /** The page's name in sentence case: shown in the menus and as the page title. */
  label: string
  /** One short word for the phone's bottom menu, where there is room for about ten letters. */
  short?: string
  group: string
  icon: LucideIcon
  /** One plain line: what the page is for. Shown in search and in the Quick create menu. */
  description: string
  /** Other words people may search for (older names, abbreviations). Never shown. */
  keywords?: string
  kind: NavKind
  /**
   * The name notifications and older links use for this page (a register's module name, or the page's earlier
   * title). Never shown. For the module a register page filters its records by, see `recordsModule`.
   */
  module?: string
  /** Only where two pages share one record type: this page lists just the records filed under this module. */
  recordsModule?: string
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
  { id: 'operations', label: 'Project operations' },
  { id: 'safety', label: 'Safety management' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'mep', label: 'MEP' },
  { id: 'quality', label: 'Quality' },
  { id: 'security', label: 'Security and access' },
  { id: 'workforce', label: 'Workforce and HR' },
  { id: 'procurement', label: 'PPE and materials' },
  { id: 'intelligence', label: 'Intelligence' },
  { id: 'communication', label: 'Communication' },
  { id: 'administration', label: 'Administration' },
  { id: 'downloads', label: 'Downloads' },
]

const create = (type: string, module: string, status: string, prefix: string, label: string, dateLabel?: string): NavCreateConfig => ({ type, module, status, prefix, label, dateLabel })

type RawNavItem = Omit<NavItem, 'description'> & { description?: string }
const groupLabelById = Object.fromEntries(navGroups.map((group) => [group.id, group.label])) as Record<string, string>

/*
 * Every page of the app. `key` is the page's address (#key), so keys, kinds and record types never change.
 * `label` is what people read. Where the label differs from the name used in notifications and older links,
 * `module` keeps that earlier name (register pages get it from their create settings further down).
 */
const rawNavItems: RawNavItem[] = [
  // OVERVIEW
  { key: 'dashboard', label: 'Dashboard', module: 'Global Dashboard', group: 'overview', icon: LayoutDashboard, kind: 'dashboard', description: 'The site’s safety figures and what needs attention today.' },
  { key: 'monthly-report', label: 'Monthly safety report', module: 'Monthly Safety Report', group: 'overview', icon: CalendarCheck, kind: 'monthly-report', description: 'The month’s safety figures: manpower, safe man-hours, training, observations, injuries and the site score.' },
  { key: 'departments', label: 'Department dashboards', short: 'Departments', module: 'Department Dashboards', group: 'overview', icon: Layers, kind: 'departments', description: 'Each department’s registers, open work and recent activity.' },
  { key: 'command-centre', label: 'Command centre', module: 'Command Centre', group: 'overview', icon: Radar, kind: 'command-centre', description: 'What is happening on site right now: gates, alerts, approvals and activity.' },
  { key: 'project-overview', label: 'Project overview', module: 'Project Overview', group: 'overview', icon: Map, kind: 'project-overview', description: 'The site map with its zones, active permits, incidents and emergency points.' },

  // PROJECT OPERATIONS
  { key: 'projects', label: 'Projects', group: 'operations', icon: FolderKanban, kind: 'projects', description: 'Your projects with progress, client and site location.' },
  { key: 'site-activities', label: 'Site activities', group: 'operations', icon: Activity, kind: 'records', types: ['activity'], create: create('activity', 'Site Activities', 'Planned', 'ACT', 'New site activity', 'Planned date') },
  // One daily site report covers both progress and manpower. It was once listed twice, as the daily progress
  // report (DPR) and the daily labour report (DLR): old #dlr links open this page, and searching either name finds it.
  { key: 'dpr', label: 'Daily progress reports', keywords: 'DPR DLR daily labour report daily site report manpower report', group: 'operations', icon: FileText, kind: 'records', types: ['dlr'], create: create('dlr', 'Daily Progress Reports', 'Draft', 'DLR', 'New daily progress report', 'Report date') },
  { key: 'workforce', label: 'Workforce', keywords: 'workers labour list', group: 'operations', icon: HardHat, kind: 'records', types: ['worker'], create: create('worker', 'Workforce', 'Draft', 'WRK', 'Add worker record', 'Induction date') },
  { key: 'contractors', label: 'Contractors', group: 'operations', icon: Building2, kind: 'records', types: ['contractor'], create: create('contractor', 'Contractors', 'Draft', 'CON', 'New contractor') },

  // SAFETY MANAGEMENT
  { key: 'permits', label: 'Permit to work', short: 'Permits', keywords: 'PTW work permit hot work height', group: 'safety', icon: ShieldCheck, kind: 'records', types: ['permit'], create: create('permit', 'Permit to Work', 'Draft', 'PTW', 'New permit', 'Valid until') },
  { key: 'permit-checklists', label: 'Permit checklists', module: 'Permit Checklists', group: 'safety', icon: ListChecks, kind: 'permit-checklists', description: 'The checks to tick for each type of permit. You can upload your company’s list from Excel.' },
  { key: 'risk-assessments', label: 'Risk assessment', group: 'safety', icon: ClipboardList, kind: 'records', types: ['risk_assessment'], create: create('risk_assessment', 'Risk Assessment', 'Draft', 'RA', 'New risk assessment', 'Review date') },
  { key: 'jsa', label: 'JSA / HIRA', keywords: 'job safety analysis hazard identification', group: 'safety', icon: SearchCheck, kind: 'records', types: ['jsa'], create: create('jsa', 'JSA / HIRA', 'Draft', 'JSA', 'New JSA / HIRA', 'Review date') },
  { key: 'inspections', label: 'Inspections', group: 'safety', icon: ClipboardCheck, kind: 'records', types: ['inspection'], create: create('inspection', 'Inspections', 'Scheduled', 'INS', 'Schedule inspection', 'Scheduled date') },
  { key: 'observations', label: 'Observations', group: 'safety', icon: Eye, kind: 'records', types: ['observation'], create: create('observation', 'Observations', 'Open', 'OBS', 'Report observation', 'Due date') },
  { key: 'ncr', label: 'NCR / CAPA', keywords: 'non-conformance corrective preventive action', group: 'safety', icon: FileWarning, kind: 'records', types: ['ncr'], create: create('ncr', 'NCR / CAPA', 'Open', 'NCR', 'Raise NCR', 'Target closure') },
  { key: 'incidents', label: 'Incidents', keywords: 'accident injury', group: 'safety', icon: AlertTriangle, kind: 'records', types: ['incident'], create: create('incident', 'Incidents', 'Open', 'INC', 'Report incident', 'Target close') },
  { key: 'audits', label: 'Audits', group: 'safety', icon: ScrollText, kind: 'records', types: ['audit'], create: create('audit', 'Audits', 'Planned', 'AUD', 'Plan audit', 'Audit date') },
  { key: 'ppe', label: 'PPE', keywords: 'helmet harness gloves safety shoes', group: 'safety', icon: Glasses, kind: 'records', types: ['ppe'], create: create('ppe', 'PPE', 'In stock', 'PPE', 'Add PPE item', 'Re-order date') },
  { key: 'equipment', label: 'Equipment', keywords: 'plant machinery', group: 'safety', icon: Wrench, kind: 'records', types: ['equipment'], create: create('equipment', 'Equipment', 'Available', 'EQ', 'Register equipment', 'Inspection due') },
  { key: 'lifting', label: 'Lifting', keywords: 'lift plan crane', group: 'safety', icon: ArrowUpFromLine, kind: 'records', types: ['lifting'], create: create('lifting', 'Lifting', 'In review', 'LFT', 'New lift plan', 'Lift date') },
  { key: 'scaffolding', label: 'Scaffolding', keywords: 'scaffold tag', group: 'safety', icon: Building2, kind: 'records', types: ['scaffolding'], create: create('scaffolding', 'Scaffolding', 'Inspection due', 'SCF', 'Register scaffold', 'Next inspection') },
  { key: 'emergency', label: 'Emergency management', group: 'safety', icon: Siren, kind: 'records', types: ['emergency'], create: create('emergency', 'Emergency Management', 'Open', 'EMR', 'Add emergency item', 'Due date') },
  { key: 'environment', label: 'Environment', group: 'safety', icon: Leaf, kind: 'records', types: ['environment'], create: create('environment', 'Environment', 'Open', 'ENV', 'New environmental check', 'Due date') },

  // SECURITY & ACCESS
  { key: 'gate-dashboard', label: 'Gate dashboard', short: 'Gate', module: 'Gate Dashboard', group: 'security', icon: DoorOpen, kind: 'gate-dashboard', description: 'Who and what has come through the gate: workers, visitors and vehicles.' },
  { key: 'worker-entry', label: 'Worker entry and exit', module: 'Worker Entry / Exit', keywords: 'gate terminal scan QR', group: 'security', icon: ScanLine, kind: 'gate-terminal', description: 'The gate terminal: scan an ID card to let a worker in or out.' },
  { key: 'security-gate', label: 'Security Gate', short: 'Gate setup', module: 'Security Gate', keywords: 'gates gps location radius site zone setup', group: 'security', icon: MapPin, kind: 'security-gate', description: 'Set up the site gates: name, area and GPS point with the radius scanning is allowed within.' },
  { key: 'visitors', label: 'Visitor management', group: 'security', icon: UserCheck, kind: 'records', types: ['visitor'], create: create('visitor', 'Visitor Management', 'Pending', 'VIS', 'Pre-register visitor', 'Visit date') },
  { key: 'vehicles', label: 'Vehicle management', group: 'security', icon: Car, kind: 'records', types: ['vehicle'], create: create('vehicle', 'Vehicle Management', 'Scheduled', 'VEH', 'Register vehicle', 'Expected date') },
  { key: 'materials', label: 'Material gate pass', group: 'security', icon: PackageCheck, kind: 'records', types: ['material'], create: create('material', 'Material Gate Pass', 'Pending', 'MGP', 'New material gate pass', 'Movement date') },
  { key: 'access-control', label: 'Access control', keywords: 'gate pass', group: 'security', icon: KeyRound, kind: 'records', types: ['access'], create: create('access', 'Access Control', 'Pending', 'GA', 'Issue gate pass', 'Valid until') },
  { key: 'security-team', label: 'Security team', module: 'Security Team', keywords: 'guards roster', group: 'security', icon: ShieldCheck, kind: 'security-team', description: 'The security guards, their gates and shifts, and who is on duty.' },

  // WORKFORCE
  { key: 'worker-registration', label: 'Worker registration', short: 'Register', module: 'Worker Registration', keywords: 'onboarding new worker sign up', group: 'workforce', icon: UserPlus, kind: 'worker-registration', description: 'Sign up a new worker step by step, from personal details to the ID card.' },
  { key: 'staff-directory', label: 'Staff directory', module: 'Staff Directory', group: 'workforce', icon: Contact, kind: 'staff-directory', description: 'Employees and contractors’ people, with who is in or out and their gate history.' },
  { key: 'induction-documents', label: 'Induction documents', module: 'Induction Documents', group: 'workforce', icon: FileUp, kind: 'induction-documents', description: 'Induction papers uploaded by contractors, checked and then accepted or sent back.' },
  { key: 'identity-verification', label: 'Identity verification', module: 'Identity Verification', group: 'workforce', icon: BadgeCheck, kind: 'records', types: ['worker'], initialStatus: 'Pending verification', description: 'Check a new worker’s identity papers and clear them for induction.' },
  { key: 'induction', label: 'Induction', group: 'workforce', icon: BookOpen, kind: 'records', types: ['induction'], create: create('induction', 'Induction', 'Scheduled', 'IND', 'Schedule induction', 'Induction date') },
  { key: 'id-cards', label: 'Digital ID cards', module: 'Digital ID Cards', group: 'workforce', icon: IdCard, kind: 'id-cards', description: 'Create, check and print worker ID cards.' },
  { key: 'id-card-control', label: 'ID card control', module: 'ID Card Control', group: 'workforce', icon: ShieldAlert, kind: 'id-card-control', description: 'Approve, reject or reset worker ID cards. A rejected card is stopped at the gate.' },
  { key: 'training', label: 'Training', group: 'workforce', icon: GraduationCap, kind: 'records', types: ['training'], create: create('training', 'Training', 'Planned', 'TRN', 'Plan training', 'Training date') },
  { key: 'attendance', label: 'Attendance', keywords: 'head count muster roll present absent', group: 'workforce', icon: CalendarCheck, kind: 'records', types: ['attendance'], create: create('attendance', 'Attendance', 'Draft', 'ATT', 'Add daily attendance', 'Date') },

  // INTELLIGENCE
  { key: 'ai', label: 'Biggie', keywords: 'assistant ask chat AI', group: 'intelligence', icon: Sparkles, kind: 'ai', description: 'Ask Biggie, the safety assistant, about your site’s records and safe ways of working.' },
  { key: 'analytics', label: 'Analytics', keywords: 'charts trends', group: 'intelligence', icon: BarChart3, kind: 'analytics', description: 'Charts of safety, workforce, risk and contractor performance over time.' },
  { key: 'reports', label: 'Reports', group: 'intelligence', icon: FileBarChart, kind: 'reports', description: 'Ready-made reports to download as PDF or Excel.' },
  { key: 'predictive-risk', label: 'Predictive risk', module: 'Predictive Risk', group: 'intelligence', icon: TrendingUp, kind: 'predictive-risk', description: 'Where risk is building up on site, with a heat map and a 30-day outlook.' },
  { key: 'document-intelligence', label: 'Document intelligence', group: 'intelligence', icon: FileSearch, kind: 'records', types: ['document'], create: create('document', 'Document Intelligence', 'Draft', 'DOC', 'Add document', 'Review date') },

  // COMMUNICATION
  { key: 'whatsapp', label: 'WhatsApp centre', short: 'WhatsApp', module: 'WhatsApp Centre', group: 'communication', icon: MessageCircle, kind: 'whatsapp', description: 'Send WhatsApp messages about records, and let your team ask SANTRA questions on WhatsApp.' },
  { key: 'email', label: 'Email centre', group: 'communication', icon: Mail, kind: 'records', module: 'Email Centre', recordsModule: 'Email Centre', types: ['message'], create: create('message', 'Email Centre', 'Scheduled', 'MSG', 'New email', 'Send date') },
  { key: 'notifications', label: 'Notifications', keywords: 'alerts approvals', group: 'communication', icon: Bell, kind: 'notifications', description: 'Alerts and approvals waiting for you on this project.' },
  { key: 'support-tickets', label: 'Support tickets', keywords: 'help', group: 'communication', icon: LifeBuoy, kind: 'records', types: ['ticket'], create: create('ticket', 'Support Tickets', 'Open', 'TKT', 'Raise support ticket', 'Target date') },

  // ADMINISTRATION
  { key: 'users', label: 'Users and access', module: 'Users & Access', keywords: 'accounts roles passwords', group: 'administration', icon: Users, kind: 'users', description: 'Add people, give them a role and projects, and manage their WhatsApp numbers.' },
  { key: 'org-settings', label: 'Organization settings', module: 'Organization Settings', keywords: 'workspace settings preferences', group: 'administration', icon: Settings, kind: 'settings', description: 'Your organization’s name, date and number formats, security and alert settings.' },
  { key: 'user-permissions', label: 'User permissions', module: 'User Permissions', keywords: 'roles rights', group: 'administration', icon: UserCog, kind: 'permissions', description: 'What each role can see and do, and which projects it covers.' },
  { key: 'integrations', label: 'Integrations', group: 'administration', icon: Plug, kind: 'records', types: ['integration'], create: create('integration', 'Integrations', 'Not configured', 'INT', 'Add integration', 'Review date') },
  { key: 'legal-documents', label: 'Legal document vault', module: 'Legal Document Vault', keywords: 'licences statutory policies', group: 'administration', icon: FolderLock, kind: 'legal-documents', description: 'Licences, policies and legal papers, with copies, earlier versions and expiry dates.' },
  { key: 'audit-logs', label: 'Audit logs', module: 'Audit Logs', keywords: 'history who changed', group: 'administration', icon: ScrollText, kind: 'audit', description: 'A permanent record of approvals, gate actions and changes to records.' },
  { key: 'system-health', label: 'System health', module: 'System Health', group: 'administration', icon: Server, kind: 'system', description: 'Whether SANTRA’s server, database and connected services are working.' },

  // DOWNLOADS — exact sections in the listed order (1 → 6). Files are served from /downloads/<folder>/.
  { key: 'downloads-work-permits', label: 'Work permits', module: 'Work Permits', keywords: 'blank forms soft copy', group: 'downloads', icon: ShieldCheck, kind: 'downloads', description: 'Blank work permit forms to download: general, lifting, height, excavation, electrical, night and confined space.' },
  { key: 'downloads-checklists', label: 'Site inspection checklists', module: 'Site Inspection Checklists', group: 'downloads', icon: ClipboardCheck, kind: 'downloads', description: 'Checklists and test sheets to download: gondolas, MIVAN platforms, RCCB / ELCB, earth pits and labour camps.' },
  { key: 'downloads-audits', label: 'Rapid safety audit reports', module: 'Rapid Safety Audit Reports', group: 'downloads', icon: FileSearch, kind: 'downloads', description: 'Rapid safety audit report forms to download, for housekeeping and electrical inspections.' },
  { key: 'downloads-worker-fitness', label: 'Worker fitness', module: 'Worker Fitness', group: 'downloads', icon: HeartPulse, kind: 'downloads', description: 'Fitness screening forms to download, for workers who will work at height.' },
  { key: 'downloads-coshh', label: 'Hazardous substances (COSHH)', module: 'Hazardous Substances (COSHH)', keywords: 'chemicals', group: 'downloads', icon: FlaskConical, kind: 'downloads', description: 'COSHH risk assessment sheets to download, for hazardous substances.' },
  { key: 'downloads-monthly', label: 'Monthly reporting', module: 'Monthly Reporting', group: 'downloads', icon: FileBarChart, kind: 'downloads', description: 'The monthly safety data sheet, the score card and past monthly performance reports.' },
]

const registerNavGroup: Record<string, string> = {
  safety: 'safety', hr: 'workforce', engineering: 'engineering', mep: 'mep', quality: 'quality',
  administration: 'administration', security: 'security', procurement: 'procurement',
}

const registerNavIcon: Record<string, LucideIcon> = {
  safety: ShieldCheck, hr: UserCheck, engineering: Wrench, mep: Plug, quality: ClipboardCheck,
  administration: Building2, security: KeyRound, procurement: PackageCheck,
}

// PPE and material requests raised by safety staff stay in the Safety management group.
const registerGroupFor = (type: string, department: string) => (type === 'purchase_request' ? 'safety' : registerNavGroup[department] ?? 'safety')

/** Words kept in capitals when a register name is used inside a sentence ("New PPE & material request"). */
const KEEP_UPPER = /^(?:[A-Z]{2,}|[A-Z]+\d+|\d+[A-Z]+)$/

/** Lower-case a register name for use inside a sentence, keeping acronyms such as PPE, NCR, TPI or LOTO in capitals. */
export function sentenceLabel(label: string): string {
  return label.split(/(\s+|\/)/).map((word) => (KEEP_UPPER.test(word.replace(/[^A-Za-z0-9]/g, '')) ? word : word.toLowerCase())).join('')
}

/** A register name as a title in sentence case: "Tower Crane Inspection" becomes "Tower crane inspection". */
export function titleLabel(label: string): string {
  const lower = sentenceLabel(label)
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

/** Action wording for the create button of each catalog register (falls back to "New <register>"). */
const catalogCreateLabels: Record<string, string> = {
  toolbox_talk: 'Record toolbox talk', near_miss: 'Report near miss', unsafe_act: 'Report unsafe act', unsafe_condition: 'Report unsafe condition',
  safety_committee: 'Record committee meeting', mock_drill: 'Plan mock drill', fire_extinguisher: 'Add fire extinguisher',
  fire_equipment: 'New fire equipment inspection', tpi: 'Add TPI certificate', tower_crane: 'New tower crane inspection', hoist: 'New hoist inspection',
  lifting_tools: 'Add lifting tool or tackle', medical_fitness: 'New medical fitness check', labour_welfare: 'New labour welfare check', capa: 'New CAPA',
  safety_statistics: 'Add safety statistics', employee: 'Add employee', deployment: 'New deployment', labour_document: 'Add labour document',
  leave: 'New leave request', maintenance: 'New maintenance job', preventive_maintenance: 'New maintenance schedule', material_register: 'Add material received',
  equipment_inspection: 'New equipment inspection', calibration: 'New calibration', electrical_inspection: 'New electrical inspection', earthing: 'New earthing test',
  loto: 'New LOTO isolation', electrical_equipment: 'Add electrical equipment', generator_inspection: 'New generator inspection', cable_inspection: 'New cable inspection',
  quality_inspection: 'New quality inspection', material_testing: 'New material test', quality_audit: 'New quality audit', corrective_action: 'New corrective action',
  facility: 'Add facility', accommodation: 'Add accommodation', transport: 'Add transport service', welfare_facility: 'Add welfare facility', asset: 'Add asset',
  security_incident: 'Report security incident', purchase_request: 'Request PPE or material', vendor: 'Add vendor', material_procurement: 'New material purchase',
  supplier_document: 'Add supplier document',
}

// Every register that declares `nav: true` in the shared catalog gets its own workspace, create form and numbering.
const catalogNavItems: RawNavItem[] = Object.entries(registerCatalog)
  .filter(([, register]) => register.nav)
  .map(([type, register]) => ({
    key: type.replace(/_/g, '-'),
    label: titleLabel(register.label).replace(/ & /g, ' and '),
    group: registerGroupFor(type, register.department),
    icon: registerNavIcon[register.department] ?? ClipboardList,
    kind: 'records',
    types: [type],
    create: create(type, register.module, register.initialStatus, register.prefix, catalogCreateLabels[type] ?? `New ${sentenceLabel(register.label)}`, register.dateLabel),
  }))

/** One plain line per register page: what it is for. Keyed by navigation key. */
const registerDescriptions: Record<string, string> = {
  'site-activities': 'Plan and track the work going on in each area of the site.',
  dpr: 'One report for each day: the work done, progress, weather and how many workers were on site.',
  workforce: 'Every worker on the project, with induction, documents and ID card status.',
  contractors: 'Contractors working on the project, with contacts and compliance status.',
  permits: 'Issue, approve and close permits for hot work, work at height, electrical and other high-risk jobs.',
  'risk-assessments': 'Assess the hazards of a task or area and record the controls in place.',
  jsa: 'Job safety analysis (JSA) and hazard identification (HIRA) for each step of a job.',
  inspections: 'Plan site safety inspections and record what was found.',
  observations: 'Report unsafe acts, unsafe conditions and good practice seen on site.',
  ncr: 'Raise non-conformance reports (NCR) and follow up corrective and preventive actions (CAPA).',
  incidents: 'Report injuries, damage and dangerous occurrences, and follow the investigation.',
  audits: 'Plan safety audits and follow the findings until they are closed.',
  ppe: 'PPE stock: items, sizes, quantities issued and re-order dates.',
  equipment: 'Plant and equipment on site, with inspection due dates.',
  lifting: 'Lift plans for crane and hoist lifts, reviewed before the lift goes ahead.',
  scaffolding: 'Scaffolds on site, their tag status and next inspection date.',
  emergency: 'Emergency plans, equipment and contacts, kept ready for use.',
  environment: 'Environmental checks for dust, noise, waste, water and spills.',
  visitors: 'Pre-register visitors and follow each visit.',
  vehicles: 'Vehicles expected at, or entering, the site gate.',
  materials: 'Gate passes for materials moving in or out of the site.',
  'access-control': 'Issue and track the gate passes that allow entry to the site.',
  induction: 'Schedule safety inductions for new workers and record who attended.',
  training: 'Plan safety training sessions and record who attended.',
  attendance: 'The daily head count: how many workers were present, absent or on leave.',
  'document-intelligence': 'Project documents, each with the date it must be reviewed.',
  email: 'Write and schedule emails about records.',
  'support-tickets': 'Ask for help with SANTRA and follow the request until it is solved.',
  integrations: 'Links between SANTRA and the other systems your organization uses.',
  'toolbox-talk': 'Daily toolbox talks: topic, presenter, attendees and actions agreed.',
  'near-miss': 'Events that could have caused injury or damage, and what was done about them.',
  'unsafe-act': 'Unsafe behaviour seen on site and how it was corrected.',
  'unsafe-condition': 'Unsafe site conditions and the controls put in place.',
  'safety-committee': 'Safety committee meetings: who attended, decisions and actions.',
  'mock-drill': 'Emergency mock drills with evacuation times and findings.',
  'fire-extinguisher': 'Fire extinguishers on site with location, pressure and service dates.',
  'fire-equipment': 'Inspections of hydrants, hose reels, sprinklers and other fire equipment.',
  tpi: 'Third-party inspection (TPI) certificates for cranes, hoists and lifting gear.',
  'tower-crane': 'Tower crane inspections, load tests and defects.',
  hoist: 'Passenger and material hoist inspections and load tests.',
  'lifting-tools': 'Shackles, slings, chains and hooks with safe working load and inspection dates.',
  'medical-fitness': 'Medical fitness of workers, with any restrictions and the next check-up date.',
  'labour-welfare': 'Checks on drinking water, toilets, rest shelters and canteens for workers.',
  capa: 'Corrective and preventive actions (CAPA) from incidents, NCRs and audits.',
  'safety-statistics': 'Man-hours, lost-time incidents, first-aid cases and frequency rates for each period.',
  employee: 'The master list of company employees with designation and contact details.',
  deployment: 'Which employee works in which zone and shift.',
  'labour-document': 'Worker ID proofs, bank details and other labour documents, with expiry dates.',
  leave: 'Leave requests and approvals.',
  maintenance: 'Breakdown and service jobs carried out on equipment.',
  'preventive-maintenance': 'Planned maintenance schedules for equipment.',
  'material-register': 'Materials received on site with grade, quantity and test status.',
  'equipment-inspection': 'Daily, weekly and pre-use equipment inspections.',
  calibration: 'Calibration of measuring instruments, with certificates and due dates.',
  'electrical-inspection': 'Inspections of panels and electrical equipment, including earthing and RCD trip tests.',
  earthing: 'Earth pit resistance tests and results.',
  loto: 'Lock-out tag-out (LOTO) isolations: when they were applied and removed.',
  'electrical-equipment': 'Electrical equipment on site with rating, location and condition.',
  'generator-inspection': 'Generator inspections, load tests, fuel and oil levels.',
  'cable-inspection': 'Cable insulation and continuity tests.',
  'quality-inspection': 'Quality inspections of work in progress and incoming materials.',
  'material-testing': 'Laboratory tests on materials, such as concrete cubes and steel.',
  'quality-audit': 'Quality audits, scores and findings.',
  'corrective-action': 'Corrective actions for quality findings and complaints.',
  facility: 'Site offices, stores, workshops and canteens, and their condition.',
  accommodation: 'Labour camp and staff accommodation with occupancy and condition.',
  transport: 'Buses, vans and ambulances provided for the team, with routes and condition.',
  'welfare-facility': 'Drinking water, toilets and rest areas provided on site.',
  asset: 'Company assets such as computers and furniture, with tag and location.',
  'security-incident': 'Unauthorised entry, theft, lost ID cards and other security events.',
  'purchase-request': 'Request PPE, materials or equipment and follow approval and delivery.',
  vendor: 'Vendors and suppliers, with approval status and performance rating.',
  'material-procurement': 'Material purchase orders, deliveries and inspection status.',
  'supplier-document': 'Supplier certificates such as GST, insurance and ISO, with expiry dates.',
}

export const navItems: NavItem[] = [...rawNavItems, ...catalogNavItems].map((item) => ({
  ...item,
  // The name notifications and older links know this page by: a register's module name, or the earlier title.
  module: item.module ?? item.create?.module,
  description: item.description ?? registerDescriptions[item.key] ?? (item.kind === 'records'
    ? `${item.label} records for the selected project.`
    : `${item.label}, in ${groupLabelById[item.group] ?? 'the workspace'}.`),
}))

/*
 * WORKSPACES: how the side menu is organised.
 *
 * The rail on the far left shows a handful of workspaces; the list beside it shows the pages of the chosen workspace
 * under short section headings. Every page appears in exactly one workspace. Pages are placed by key below; any page
 * not placed (for example a register added to shared/registers.json later) falls into its group's workspace, under
 * "More", so nothing is ever missing from the menu.
 */
export interface NavWorkspaceSection {
  id: string
  label: string
  keys: string[]
}

export interface NavWorkspace {
  id: string
  /** One short word for the rail, shown under the icon (about 11 letters fit). */
  label: string
  icon: LucideIcon
  /** One plain line: what the workspace holds. Shown as a tooltip and in the phone menu. */
  description: string
  sections: NavWorkspaceSection[]
}

export const navWorkspaces: NavWorkspace[] = [
  {
    id: 'home', label: 'Home', icon: House, description: 'The site at a glance: dashboard, monthly report and what is happening now.',
    sections: [
      { id: 'overview', label: 'Overview', keys: ['dashboard', 'monthly-report', 'command-centre', 'project-overview', 'departments'] },
      { id: 'project', label: 'Project', keys: ['projects', 'site-activities', 'dpr'] },
    ],
  },
  {
    id: 'safety', label: 'Safety', icon: ShieldCheck, description: 'Permits, observations, incidents, inspections and the safety registers.',
    sections: [
      { id: 'permits', label: 'Permits and planning', keys: ['permits', 'permit-checklists', 'risk-assessments', 'jsa', 'lifting'] },
      { id: 'report', label: 'Report and investigate', keys: ['observations', 'unsafe-act', 'unsafe-condition', 'near-miss', 'incidents', 'ncr'] },
      { id: 'inspect', label: 'Inspections and meetings', keys: ['inspections', 'audits', 'toolbox-talk', 'safety-committee', 'mock-drill', 'safety-statistics'] },
      { id: 'plant', label: 'Equipment and lifting gear', keys: ['equipment', 'scaffolding', 'lifting-tools', 'tpi'] },
      { id: 'fire', label: 'Fire, emergency and environment', keys: ['emergency', 'fire-extinguisher', 'fire-equipment', 'environment'] },
      { id: 'ppe', label: 'PPE', keys: ['ppe', 'purchase-request'] },
    ],
  },
  {
    id: 'people', label: 'People', icon: HardHat, description: 'Workers, contractors, ID cards, induction, training and staff records.',
    sections: [
      { id: 'workers', label: 'Workers', keys: ['worker-registration', 'workforce', 'contractors', 'identity-verification', 'attendance'] },
      { id: 'cards', label: 'ID cards', keys: ['id-cards', 'id-card-control'] },
      { id: 'training', label: 'Induction and training', keys: ['induction', 'induction-documents', 'training'] },
      { id: 'health', label: 'Health and welfare', keys: ['medical-fitness', 'labour-welfare'] },
      { id: 'staff', label: 'Staff', keys: ['staff-directory', 'employee', 'deployment', 'labour-document', 'leave'] },
    ],
  },
  {
    id: 'gate', label: 'Gate', icon: DoorOpen, description: 'The site gate: entry and exit, visitors, vehicles, materials and security.',
    sections: [
      { id: 'gate', label: 'Entry and exit', keys: ['gate-dashboard', 'worker-entry', 'access-control'] },
      { id: 'visitors', label: 'Visitors and vehicles', keys: ['visitors', 'vehicles', 'materials'] },
      { id: 'security', label: 'Security', keys: ['security-team', 'security-incident'] },
    ],
  },
  {
    id: 'departments', label: 'Departments', icon: Building2, description: 'Engineering, electrical, quality, facilities and procurement registers.',
    sections: [
      { id: 'engineering', label: 'Engineering', keys: ['tower-crane', 'hoist', 'maintenance', 'preventive-maintenance', 'equipment-inspection', 'calibration', 'material-register'] },
      { id: 'mep', label: 'Electrical (MEP)', keys: ['electrical-inspection', 'earthing', 'loto', 'electrical-equipment', 'generator-inspection', 'cable-inspection'] },
      { id: 'quality', label: 'Quality', keys: ['quality-inspection', 'material-testing', 'quality-audit', 'corrective-action', 'capa'] },
      { id: 'facilities', label: 'Facilities', keys: ['facility', 'accommodation', 'transport', 'welfare-facility', 'asset'] },
      { id: 'procurement', label: 'Procurement', keys: ['vendor', 'material-procurement', 'supplier-document'] },
    ],
  },
  {
    id: 'insights', label: 'Insights', icon: BarChart3, description: 'Biggie, analytics, reports, predictive risk and forms to download.',
    sections: [
      { id: 'analysis', label: 'Analysis', keys: ['analytics', 'predictive-risk', 'reports'] },
      // Two one-page sections read as clutter; Biggie also answers from the project's documents.
      { id: 'assistant', label: 'Biggie and documents', keys: ['ai', 'document-intelligence'] },
      { id: 'downloads', label: 'Forms to download', keys: ['downloads-work-permits', 'downloads-checklists', 'downloads-audits', 'downloads-worker-fitness', 'downloads-coshh', 'downloads-monthly'] },
    ],
  },
  {
    id: 'messages', label: 'Messages', icon: MessageCircle, description: 'WhatsApp, email, notifications and help requests.',
    sections: [
      { id: 'messages', label: 'Messages', keys: ['whatsapp', 'email', 'notifications', 'support-tickets'] },
    ],
  },
  {
    id: 'admin', label: 'Admin', icon: Settings, description: 'Users and access, organization settings, legal documents and system health.',
    sections: [
      { id: 'access', label: 'Access', keys: ['users', 'user-permissions'] },
      { id: 'organization', label: 'Organization', keys: ['org-settings', 'integrations', 'legal-documents'] },
      { id: 'system', label: 'System', keys: ['audit-logs', 'system-health'] },
    ],
  },
]

/** The workspace a menu group falls into when one of its pages is not placed by key above. */
const groupWorkspace: Record<string, string> = {
  overview: 'home', operations: 'home', safety: 'safety', engineering: 'departments', mep: 'departments', quality: 'departments',
  procurement: 'departments', security: 'gate', workforce: 'people', intelligence: 'insights', communication: 'messages',
  administration: 'admin', downloads: 'insights',
}

const workspaceByKey: Record<string, string> = Object.fromEntries(
  navWorkspaces.flatMap((workspace) => workspace.sections.flatMap((section) => section.keys.map((key) => [key, workspace.id]))),
)

export const navWorkspaceById: Record<string, NavWorkspace> = Object.fromEntries(navWorkspaces.map((workspace) => [workspace.id, workspace]))

/** The workspace that holds a page (by its key, or an older key that now opens it). */
export function workspaceIdForNavKey(key: string): string {
  const resolved = navAliases[key] ?? key
  if (workspaceByKey[resolved]) return workspaceByKey[resolved]
  const item = navByKey[resolved]
  return (item && groupWorkspace[item.group]) || 'home'
}

export interface WorkspaceSectionView {
  id: string
  label: string
  items: NavItem[]
}

export interface WorkspaceView {
  id: string
  label: string
  icon: LucideIcon
  description: string
  sections: WorkspaceSectionView[]
  /** How many pages the role can open in this workspace. */
  count: number
}

/**
 * The workspaces and their sections with only the pages the role may open. Empty sections and workspaces are left out.
 * Pages not placed by key are added to their group's workspace under "More".
 */
export function workspaceViews(scope: NavScope | null | undefined): WorkspaceView[] {
  const visible = visibleNavItems(scope)
  const visibleKeys = new Set(visible.map((item) => item.key))
  const placed = new Set(Object.keys(workspaceByKey))
  const extras: Record<string, NavItem[]> = {}
  for (const item of visible) {
    if (placed.has(item.key)) continue
    const workspaceId = groupWorkspace[item.group] ?? 'home'
    ;(extras[workspaceId] ??= []).push(item)
  }
  return navWorkspaces.map((workspace) => {
    const sections: WorkspaceSectionView[] = workspace.sections
      .map((section) => ({ id: section.id, label: section.label, items: section.keys.filter((key) => visibleKeys.has(key)).map((key) => navByKey[key]) }))
      .filter((section) => section.items.length > 0)
    if (extras[workspace.id]?.length) sections.push({ id: 'more', label: 'More', items: extras[workspace.id] })
    return { id: workspace.id, label: workspace.label, icon: workspace.icon, description: workspace.description, sections, count: sections.reduce((sum, section) => sum + section.items.length, 0) }
  }).filter((workspace) => workspace.count > 0)
}

export interface NavLocation {
  workspaceId: string
  /** The workspace's short name, as on the rail ("Safety"). */
  workspaceLabel: string
  /** The heading the page is listed under in its workspace ("Permits and planning"), or "More". */
  sectionLabel: string
}

/** Where a page sits in the menu: its workspace and section. Used for the breadcrumb and the search results. */
export function navLocation(key: string): NavLocation {
  const resolved = resolveNavKey(key)
  const workspaceId = workspaceIdForNavKey(resolved)
  const workspace = navWorkspaceById[workspaceId] ?? navWorkspaces[0]
  const section = workspace.sections.find((candidate) => candidate.keys.includes(resolved))
  return { workspaceId: workspace.id, workspaceLabel: workspace.label, sectionLabel: section?.label ?? 'More' }
}

/** A page key that exists, for a key that may be old or unknown (null when nothing matches). */
export function knownNavKey(key: string | null | undefined): string | null {
  if (!key) return null
  const resolved = resolveNavKey(key)
  return navByKey[resolved] ? resolved : null
}

/** Old page addresses that now open another page (kept so saved links and favourites keep working). */
const navAliases: Record<string, string> = { dlr: 'dpr' }

/** The current navigation key for a possibly old or aliased key. */
export function resolveNavKey(key: string): string {
  return navAliases[key] ?? key
}

export const navByKey: Record<string, NavItem> = Object.fromEntries(navItems.map((item) => [item.key, item]))

export function getNav(key: string): NavItem {
  return navByKey[key] ?? navByKey[resolveNavKey(key)] ?? navByKey.dashboard
}

/** The name a group of pages is listed under in the menus. */
export function navGroupLabel(groupId: string): string {
  return groupLabelById[groupId] ?? groupId
}

/**
 * The page a notification points to. Notifications name a page by its register's module ("Permit to Work")
 * or by a page title, in any letter case; returns null when no page matches.
 */
export function navKeyForLink(link: string | null | undefined): string | null {
  const wanted = (link ?? '').trim().toLowerCase()
  if (!wanted) return null
  const match = navItems.find((item) => item.label.toLowerCase() === wanted || item.module?.toLowerCase() === wanted || item.create?.module.toLowerCase() === wanted)
  return match?.key ?? null
}

/** Whether a page matches what someone typed in a search box: its name, description, group or other known names. */
export function navItemMatches(item: NavItem, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [item.label, item.short, item.description, item.keywords, item.module, groupLabelById[item.group], item.create?.label]
    .some((value) => value?.toLowerCase().includes(q))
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

type NavScope = Pick<ApiContext, 'allowedTypes' | 'canUseGate' | 'canManageUsers' | 'createTypes' | 'departments' | 'hasMonthlyReports' | 'isAdmin' | 'role'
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
  if (item.kind === 'security-gate') return Boolean(scope.isAdmin || scope.canUseGate || ['workforce_admin', 'safety_manager', 'safety_officer'].includes(scope.role ?? ''))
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
  if (item.kind === 'permit-checklists') return canView('permit')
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

/** Create actions a site safety in-charge uses most, shown first in Quick create. */
export const COMMON_CREATE_KEYS = ['permits', 'observations', 'incidents', 'inspections', 'toolbox-talk']
const PREFERRED_CREATE_KEYS = [...COMMON_CREATE_KEYS, 'purchase-request', 'ncr']

/** Every create action the role may use, ranked: the person's own departments first, then the most-used registers. */
function rankedCreateItems(scope: (NavScope & CreateScope) | null | undefined) {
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
}

/**
 * Create actions available to the current role, with the actor's own departments and the
 * most-used registers first. No hard cap by default so every permitted register stays
 * reachable from the Quick create menu and command palette search, even when it has no workspace.
 */
export function quickCreateNavItems(scope: (NavScope & CreateScope) | null | undefined, limit = Number.POSITIVE_INFINITY): NavItem[] {
  return rankedCreateItems(scope).slice(0, limit).map((entry) => entry.item)
}

export interface NavItemGroup {
  id: string
  label: string
  items: NavItem[]
}

/**
 * The same create actions under the side menu's headings. The person's own departments come first, then the
 * group with the most-used registers, then the side menu's order; inside a group the most-used come first.
 */
export function quickCreateGroups(scope: (NavScope & CreateScope) | null | undefined): NavItemGroup[] {
  // (`Map` in this file is the map icon, so a plain object keeps the buckets.)
  const buckets: Record<string, { items: NavItem[]; foreign: number; preferred: number }> = {}
  for (const { item, rank } of rankedCreateItems(scope)) {
    const bucket = buckets[item.group] ?? (buckets[item.group] = { items: [], foreign: 1, preferred: 1 })
    bucket.items.push(item)
    bucket.foreign = Math.min(bucket.foreign, rank[0])
    if (rank[1] < PREFERRED_CREATE_KEYS.length) bucket.preferred = 0
  }
  const order = (id: string) => { const index = navGroups.findIndex((group) => group.id === id); return index === -1 ? navGroups.length : index }
  return Object.entries(buckets)
    .sort(([a, x], [b, y]) => x.foreign - y.foreign || x.preferred - y.preferred || order(a) - order(b))
    .map(([id, bucket]) => ({ id, label: navGroupLabel(id), items: bucket.items }))
}

export function iconProps(props: LucideProps = {}) {
  return { size: 18, strokeWidth: 1.8, ...props }
}
