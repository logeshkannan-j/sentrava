export type ThemeMode = 'dark' | 'light' | 'system'
export type PeriodKey = 'today' | 'week' | 'month' | 'quarter'

export interface ProjectSummary {
  id: string
  code: string
  name: string
  status: string
  client?: string
  location?: string
  manager?: string
  progress?: number
  startDate?: string
  endDate?: string
  description?: string
  accent?: string
  createdAt?: string
}

export interface ApiContext {
  actorId: string
  role: string
  projectId: string
  projects: ProjectSummary[]
  /** True when the scope has monthly safety reports this role may read. */
  hasMonthlyReports?: boolean
  user?: AuthUser | null
  authMode?: 'session' | 'dev-fallback' | 'anonymous' | string
  authRequired?: boolean
  name?: string
  roleLabel?: string
  department?: string
  departmentLabel?: string
  isAdmin?: boolean
  allowedTypes?: string[] | '*'
  createTypes?: string[] | '*'
  departments?: string[]
  canUseGate?: boolean
  canSendWhatsApp?: boolean
  canManageUsers?: boolean
  canManageStaff?: boolean
  canViewSecurityTeam?: boolean
  canManageSecurityTeam?: boolean
  canViewIdCardControl?: boolean
  canControlIdCards?: boolean
  canViewLegalDocs?: boolean
  canManageLegalDocs?: boolean
  canDeleteLegalDocs?: boolean
  canViewInductionDocs?: boolean
  canUploadInductionDocs?: boolean
  canReviewInductionDocs?: boolean
  canViewDownloadDocs?: boolean
  canUploadDownloadDocs?: boolean
  canDeleteDownloadDocs?: boolean
  capabilities?: Partial<WorkforceCapabilities>
}

export interface WorkflowAction {
  action: string
  to: string
  evidence: string[]
  reason: boolean
  /** Fields that must be filled in before this step (catalog workflows). */
  needs?: string[]
}

export interface RecordRow {
  id: string
  module: string
  type: string
  name: string
  code: string
  owner: string
  status: string
  date: string
  trade?: string
  description?: string
  location?: string
  priority?: string
  meta?: Record<string, unknown>
  projectId: string
  version: number
  workflowActions?: WorkflowAction[]
  createdAt: string
  updatedAt?: string
}

export interface WorkflowEvent {
  id: string
  recordId?: string
  actorId: string
  actorRole: string
  action: string
  fromStatus: string
  toStatus: string
  reason: string
  evidence: Record<string, unknown>
  createdAt: string
}

export interface AuditEvent {
  id: string
  projectId: string
  recordId?: string
  recordType?: string
  recordName?: string
  recordCode?: string
  module?: string
  actorId: string
  actorRole: string
  action: string
  fromStatus: string
  toStatus: string
  reason: string
  evidence: Record<string, unknown>
  createdAt: string
  /** workflow = record transition, activity = sign-ins, WhatsApp, user administration and other actions. */
  source?: 'workflow' | 'activity' | string
}

/** One GPS point a scanning device reported: where it is, how accurate that is, and when it was taken. */
export interface GateGpsReading {
  lat: number
  lng: number
  /** Metres of uncertainty the device reported for this reading. */
  accuracyM: number
  /** ISO time the reading was taken on the device. */
  capturedAt: string
}

/** The server's site-zone verdict for a scan: how far the reading was from the gate point. */
export interface GateZoneVerdict {
  enforced: boolean
  ok: boolean
  withinZone: boolean
  code: string
  message: string
  gateId: string
  distanceM: number | null
  accuracyM: number | null
  radiusM: number | null
  lat: number | null
  lng: number | null
  capturedAt: string | null
}

/** A security gate set up by an administrator: a named GPS point and the radius scanning is allowed within. */
export interface SecurityGate {
  id: string
  projectId: string
  name: string
  area: string
  lat: number
  lng: number
  radiusM: number
  active: boolean
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface SecurityGateInput {
  name?: string
  area?: string
  lat?: number
  lng?: number
  radiusM?: number
  active?: boolean
}

export interface GateEvent {
  id: string
  projectId?: string
  code: string
  kind: string
  name: string
  direction: string
  gate: string
  gateId?: string
  gpsLat?: number | null
  gpsLng?: number | null
  gpsAccuracyM?: number | null
  gpsDistanceM?: number | null
  shift?: string
  attendanceDate?: string
  manualReason?: string
  method: string
  result: string
  detail: string
  createdAt: string
}

/** A this-month / cumulative pair from the monthly safety report. */
export interface ReportFigure {
  month: number
  cumulative: number
}

export interface ReportTally {
  total: number
  closed: number
  open: number
}

/**
 * One month of a site's safety performance report, loaded from the workspace file.
 * Every field is optional: a report only shows what it contains.
 */
export interface MonthlyReportData {
  projectInCharge?: string
  safetyInCharge?: string
  averageManpower?: number
  daysWorked?: number
  statistics?: Partial<Record<
    'manDays' | 'manHours' | 'safeManHours' | 'inductionSessions' | 'inductionAttendees' | 'tbtSessions' | 'tbtAttendees'
    | 'trainingSessions' | 'trainingAttendees' | 'nearHits' | 'firstAid' | 'medicalTreatment' | 'permanentDisability' | 'fatality' | 'highPotential',
    ReportFigure
  >>
  manpowerTrend?: Array<{ month: string; averageManpower: number; daysWorked?: number }>
  trainingTrend?: Array<{ month: string; inducted?: number; tbtAttendees?: number; jobSpecific?: number }>
  scoreTrend?: Array<{ month: string; score: number | null }>
  scoreBands?: Array<{ label: string; min: number; max: number }>
  negativeScores?: Array<{ label: string; count: number; weight: number; points: number }>
  negativeScoreTotal?: number
  firstAidCases?: Array<{ bodyPart: string; count: number }>
  observations?: {
    month?: ReportTally
    tillDate?: ReportTally
    openAgeing?: Array<{ label: string; count: number }>
    byHazard?: Array<{ name: string; count: number }>
    byContractor?: Array<{ name: string } & ReportTally>
    byStaff?: Array<{ name: string; raised: number; closed: number; open: number }>
    byCause?: Array<{ name: string; open: number; closed: number }>
    violations?: Array<{ name: string; count: number }>
  }
  ncr?: {
    month?: ReportTally
    tillDate?: ReportTally
    byLevel?: Array<{ label: string; count: number }>
  }
  unsafeConditions?: string[]
  walkThroughs?: Array<{ label: string; date: string }>
}

export interface MonthlyReport {
  projectId: string
  /** YYYY-MM */
  month: string
  title: string
  source: string
  updatedAt: string
  data: MonthlyReportData
}

export interface WorkspaceInfo {
  id: string
  name: string
  appliedAt: string
}

export interface MonthlyReportsResponse {
  reports: MonthlyReport[]
  workspace: WorkspaceInfo | null
}

export interface DashboardData {
  /** "workspace" when a workspace file replaced the sample projects. */
  dataset: 'sample' | 'live' | 'local' | 'workspace'
  generatedAt: string
  kpis: {
    projects: number
    workforceInside: number
    activePermits: number
    openObservations: number
  }
  stats: {
    compliance: number
    complianceDelta: number
    complianceTarget: number
    totalWorkforce: number
    workforceInside: number
    activePermits: number
    pendingPermitApprovals: number
    expiringPermits: number
    openObservations: number
    openObservationsOverdue: number
    openNcr: number
    pendingNcr: number
    closedNcr: number
    incidents: number
    openIncidents: number
    nearMiss: number
    lostTime: number
    /** null when lost-time injuries are not tracked (a workspace without incident records). */
    daysSinceLti: number | null
    inspectionsTotal: number
    inspectionsCompleted: number
    inspectionRate: number
    pendingApprovals: number
    pendingVisitors: number
    activeProjects: number
  }
  safetyTrend: Array<{ name: string; score: number; lostTime: number }>
  manpower: Array<{ name: string; count: number }>
  riskDistribution: Array<{ name: string; value: number }>
  permitActivity: Array<{ name: string; count: number }>
  contractorPerformance: Array<{ name: string; workers: number; compliance: number; status: string }>
  correctiveActions: Array<{ name: string; value: number }>
  alerts: RecordRow[]
  approvals: RecordRow[]
  recentRecords: RecordRow[]
  projects: ProjectSummary[]
  activityFeed: AuditEvent[]
  expiringCertificates: RecordRow[]
  upcomingInspections: RecordRow[]
  upcomingInductions: RecordRow[]
  gateSummary: { inside: number; visitorsPending: number; gatesOpen: number }
  workspace?: WorkspaceInfo | null
  /** Latest monthly safety report for the scope (only when it covers a single project). */
  monthlyReport?: MonthlyReport | null
}

export interface GateStats {
  insideWorkers: number
  totalWorkforce: number
  insideVisitors: number
  visitorsOnSite: number
  pendingApprovals: number
  vehiclesInside: number
  vehicleScheduled: number
  invalidAlerts: number
  unauthorizedAttempts: number
  materialPending: number
  materialToday: number
  entriesToday: number
  exitsToday: number
  deniedToday: number
}

export interface GateLocation {
  id: string
  name: string
  type: string
  x: number
  y: number
  status: string
}

export interface GateData {
  generatedAt: string
  projectId: string
  workers: Array<RecordRow & { inside: boolean; idCardState?: IdCardState; idCardRejected?: boolean; idCardReason?: string }>
  passes: RecordRow[]
  visitors: RecordRow[]
  vehicles: RecordRow[]
  materials: RecordRow[]
  events: GateEvent[]
  stats: GateStats
  gateLocations: GateLocation[]
  /** Administrator-set gates with GPS points (active ones only); empty on sites that have none yet. */
  securityGates: SecurityGate[]
  pendingList: RecordRow[]
  insideWorkerList: RecordRow[]
  insideVisitorList: RecordRow[]
  insideVehicleList: RecordRow[]
  canOperate: boolean
  role: string
}

export interface GateCheck {
  label: string
  value: string
  verified: boolean
}

export type WorkShift = 'Day' | 'Night'

/** The shift window a worker scan falls in, and whether they are already marked in for it. */
export interface GateAttendanceInfo {
  shift: WorkShift
  attendanceDate: string
  rosteredShift: WorkShift
  alreadyIn: boolean
  lastInAt: string | null
}

/** Day/Night timing boundaries ("HH:MM") for one project. Night attendance belongs to its start date. */
export interface SecurityShiftConfig {
  day: { start: string; end: string }
  night: { start: string; end: string }
}

/** One weekly roster entry: a worker's shift from a date until superseded. */
export interface ShiftAssignment {
  id: string
  projectId: string
  workerId: string
  workerCode: string
  workerName: string
  shift: WorkShift
  effectiveFrom: string
  effectiveTo: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface ShiftAssignmentInput {
  workerId: string
  shift: WorkShift
  effectiveFrom: string
  effectiveTo?: string
}

export interface AttendanceWorker {
  workerId: string
  code: string
  name: string
  trade: string
  owner: string
  gender: string
  employmentType: string
  rosteredShift: WorkShift
  insideNow: boolean
  firstInAt: string | null
  manual: boolean
}

export interface GateAttendance {
  date: string
  shift: WorkShift
  config: SecurityShiftConfig
  window: { startsAt: string | null; endsAt: string | null }
  counts: {
    present: number
    insideNow: number
    male: number
    female: number
    other: number
    genderUnspecified: number
    inHouse: number
    contractor: number
    employmentUnspecified: number
  }
  assignedCount: number
  present: AttendanceWorker[]
}

export interface GateScan {
  found: boolean
  /** Version of the worker's stored photo (worker scans only). */
  photoTag?: string
  kind: string
  id?: string
  code: string
  name?: string
  subtitle?: string
  status?: string
  eligible: boolean
  currentState?: string
  suggestedDirection?: 'IN' | 'OUT'
  projectId?: string
  identification?: GateCheck
  induction?: GateCheck
  authorization?: GateCheck
  /** The site-zone check itself, shown as a fourth line when a gate point is enforced. */
  siteZone?: GateCheck
  gateId?: string
  gateName?: string
  geo?: GateZoneVerdict
  attendance?: GateAttendanceInfo
  idCard?: { state: IdCardState; rejected: boolean; reason: string; decidedBy: string; decidedAt: string | null }
  message: string
  /** Set when entry is allowed but the guard should pass something on, such as a card that runs out soon. */
  notice?: string
  worker?: RecordRow
  record?: RecordRow
}

export interface SiteZone {
  id: string
  name: string
  x: number
  y: number
  w: number
  h: number
  type: string
  color: string
  description: string
  permits: number
  observations: number
  incidents: number
  workforce: number
}

export interface SiteMarker {
  id: string
  code: string
  name: string
  type: string
  status: string
  priority: string
  zoneId: string
  x: number
  y: number
  location: string
  module: string
}

export interface OverviewData {
  project: ProjectSummary | null
  projectId: string
  generatedAt: string
  zones: SiteZone[]
  gates: GateLocation[]
  emergencyPoints: Array<{ id: string; name: string; type: string; x: number; y: number }>
  fireEquipment: Array<{ id: string; name: string; type: string; x: number; y: number }>
  markers: SiteMarker[]
  counts: { permits: number; observations: number; incidents: number; equipment: number; workforce: number; visitors: number }
}

export interface NotificationRow {
  id: string
  projectId: string
  type: string
  title: string
  body: string
  severity: string
  link: string
  read: boolean
  createdAt: string
}

export interface PromptAction {
  label: string
  action: 'navigate' | 'prompt'
  target?: string
  prompt?: string
}

export interface SourceRef {
  id: string
  code: string
  name: string
  module: string
  type: string
  status: string
  dueDate?: string
}

export interface AiProposal {
  kind: 'create_record'
  projectName: string
  label: string
  payload: CreateRecordInput
}

/** One thing Biggie looked at while working out an answer, in the order it happened. */
export interface AiStep {
  kind: 'records' | 'report' | 'guidance' | 'procedure' | 'checklist' | 'calculation' | 'document'
  label: string
  detail?: string
}

/** Where a fact that is not a record came from: a procedure, a checklist, safety guidance, a report or an uploaded document. */
export interface AiReference {
  kind: 'procedure' | 'checklist' | 'guidance' | 'report' | 'document'
  title: string
  note?: string
  /** For an uploaded Downloads document: open or download it directly from the answer. */
  documentId?: string
  /** For a built-in Downloads file: its public static URL. */
  url?: string
  fileName?: string
  mimeType?: string
  sectionId?: string
}

/** A question Biggie needs answered before it can go on. The options are offered as buttons. */
export interface AiAsk {
  question: string
  options?: string[]
}

/** Which brain wrote an answer: SANTRA's own rules, or a language model the administrator set up. */
export type AiEngine = 'rules' | 'model'

export interface MessageMeta {
  language?: string
  sources?: SourceRef[]
  suggestedActions?: PromptAction[]
  /** A drafted record waiting for the person's confirmation. Nothing is saved until they confirm. */
  proposal?: AiProposal | null
  /** Register type the reply was focused on (from the message, the active workspace or the follow-up context). */
  focusType?: string
  provider?: string
  model?: string
  steps?: AiStep[]
  references?: AiReference[]
  ask?: AiAsk | null
  engine?: AiEngine
  [key: string]: unknown
}

export interface AiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  meta: MessageMeta
  createdAt: string
}

export interface ConversationSummary {
  id: string
  projectId: string
  title: string
  language: string
  createdAt: string
  updatedAt: string
}

export interface Conversation extends ConversationSummary {
  messages: AiMessage[]
}

export interface AiBriefingItem {
  tone: 'critical' | 'warning' | 'info' | 'success'
  title: string
  detail: string
  action?: PromptAction
}

/** What Biggie shows before the first message: the things that need attention on this project, riskiest first. */
export interface AiBriefing {
  generatedAt: string
  projectName: string
  headline: string
  items: AiBriefingItem[]
  questions: string[]
}

export interface AiStatus {
  configured: boolean
  provider: 'deepseek' | 'local' | (string & {})
  model: string
  label: string
  engine?: AiEngine
  /** How many safety topics the built-in knowledge base holds. */
  knowledgeTopics?: number
}

export interface StorageUsage {
  count: number
  bytes: number
}

export interface SystemStorageInfo {
  driver: 'sqlite' | 's3' | string
  cloud: boolean
  bucket: string
  endpointHost: string
  region: string
  prefix: string
  pathStyle: string
  attachments: { local: StorageUsage; cloud: StorageUsage }
  backupKeep: number
}

export interface DatabaseBackupInfo {
  fileName: string
  sizeBytes: number
  createdAt?: string
  modifiedAt?: string
  uploaded?: boolean
  location: 'cloud' | 'local' | string
  key?: string
}

export interface DatabaseBackupList {
  cloudConfigured: boolean
  cloud: DatabaseBackupInfo[]
  local: DatabaseBackupInfo[]
  warning: string
}

export interface SystemInfo {
  status: string
  version: string
  dataset: string
  uptimeSeconds: number
  startedAt: string
  node: string
  platform: string
  actorId: string
  role: string
  database: { engine: string; mode: string; fileSizeBytes: number }
  storage?: SystemStorageInfo
  stats: { projects: number; records: number; workflowEvents: number; gateEvents: number; conversations: number; notifications: number; users?: number; activity?: number; whatsappMessages?: number }
  memory: { rssMb: number; heapMb: number }
  ai?: AiStatus
  checks: Array<{ name: string; status: string; detail: string }>
  recentEvents: AuditEvent[]
}

export interface OrgSettings {
  orgName: string
  orgShort: string
  orgTagline: string
  region: string
  timezone: string
  language: string
  dateFormat: string
  currency: string
  retentionYears: number
  mfaRequired: boolean
  ssoEnabled: boolean
  ssoProvider: string
  sessionTimeout: number
  aiLanguage: string
  weeklyDigest: boolean
  criticalAlerts: boolean
}

export interface CreateRecordInput {
  module: string
  type: string
  name: string
  /** Omit to let the server assign the next register reference (e.g. PTW-2026-197). */
  code?: string
  owner: string
  status: string
  date: string
  trade?: string
  location?: string
  description?: string
  priority?: string
  meta?: Record<string, unknown>
}

export type RecordUpdateInput = Partial<Pick<CreateRecordInput, 'name' | 'owner' | 'trade' | 'date' | 'location' | 'description' | 'priority' | 'meta' | 'code'>>

export interface TransitionInput {
  action: string
  expectedVersion: number
  reason?: string
  evidence?: Record<string, boolean | string>
  /** Values filled in during the step, such as the root cause or who will fix it. */
  fields?: Record<string, string | number>
}

export interface RecordListResponse {
  records: RecordRow[]
  total: number
  limit: number
  offset: number
}

// ---------- Identity, departments & users ----------

export interface AuthUser {
  id: string
  username: string
  name: string
  phone: string
  role: string
  roleLabel: string
  department: string
  departmentLabel: string
  projectIds: string[] | '*'
  lastLoginAt: string | null
  /** Sign-in and password-reset email (empty when none is set). */
  email?: string
  /** When the person finished or skipped the first-time guide; null shows it again. */
  tourCompletedAt?: string | null
}

export interface UserAccount extends AuthUser {
  active: boolean
  createdAt?: string
}

export interface AuthMeResponse {
  user: AuthUser | null
  authMode: 'session' | 'anonymous' | 'dev-fallback' | string
  authRequired: boolean
}

export interface LoginResponse {
  user: AuthUser
  token: string
  expiresAt: string
  authRequired: boolean
}

export interface DemoAccount {
  username: string
  displayName: string
  department: string
  departmentLabel: string
  role: string
  roleLabel: string
  projects: string[] | '*'
  password: string
}

export interface RoleCatalogEntry {
  id: string
  label: string
  department: string
  summary: string
  primary: boolean
  allowedTypes: string[] | '*'
  createTypes: string[] | '*'
}

export interface DepartmentCatalogEntry {
  id: string
  label: string
  description: string
  registers: Array<{ type: string; label: string; module: string; prefix: string }>
  accessible: boolean
}

export interface DepartmentRegisterSummary {
  type: string
  label: string
  module: string
  prefix: string
  dateLabel: string
  navKey: string | null
  total: number
  open: number
  overdue: number
  dueSoon: number
  statuses: Array<{ status: string; count: number }>
  recent: Array<{ id: string; code: string; name: string; status: string; date: string; priority?: string }>
}

export interface DepartmentScopeSummary {
  id: string
  label: string
  description: string
  totals: { registers: number; total: number; open: number; overdue: number; dueSoon: number; pending: number }
  registers: DepartmentRegisterSummary[]
  activity: AuditEvent[]
}

export interface DepartmentSummaryResponse {
  generatedAt: string
  actor: { name: string; actorId: string; role: string; roleLabel: string; department: string; departmentLabel: string }
  scopeProjectIds: string[]
  scope: string
  departments: DepartmentScopeSummary[]
  whatsapp: WhatsAppConfigStatus
}

export interface CreateUserInput {
  username: string
  displayName: string
  role: string
  department?: string
  password: string
  phone?: string
  email?: string
  projectIds?: string[] | '*'
  active?: boolean
}

export interface UpdateUserInput {
  displayName?: string
  role?: string
  department?: string
  phone?: string
  email?: string
  projectIds?: string[] | '*'
  active?: boolean
  password?: string
}

// ---------- Sign-in options, password reset, site access codes ----------

export interface AuthOptions {
  /** The site's name for the sign-in page: the project when there is one project, otherwise the organization. */
  siteName?: string
  email: { enabled: boolean }
  password: { minLength: number; rule: string }
  codeMinutes: number
}

/** Whether this site can send email (no addresses or passwords are ever sent to the browser). */
export interface MailStatus {
  enabled: boolean
  mode: 'smtp' | 'api' | 'outbox'
  provider: string | null
  from: string | null
}

export interface ForgotPasswordResponse {
  ok: true
  message: string
  emailEnabled: boolean
  codeMinutes: number
}

export interface ActivationStartResponse {
  verification: 'email' | 'none'
  /** The email the account will use: in full when typed, partly hidden when it came from the code. */
  emailHint: string
  sent?: boolean
  codeMinutes?: number
  name: string
  accessLabel: string
  roleLabel: string
  projects: string[]
  expiresAt: string
  suggestedUsername: string
}

export type AccessCodeStatus = 'waiting' | 'used' | 'expired' | 'revoked'

export interface AccessCode {
  id: string
  /** Shown as ABCD-EFGH. */
  code: string
  name: string
  email: string
  accessType: string
  accessLabel: string
  role: string
  department: string
  projectIds: string[] | '*'
  status: AccessCodeStatus
  createdAt: string
  createdBy: string
  createdByName: string
  expiresAt: string
  usedAt: string | null
  usedByUsername: string | null
  revokedAt: string | null
  lastEmailedAt: string | null
}

export interface AccessType {
  id: string
  label: string
  role: string
  roleLabel: string
  department: string
  description: string
}

export interface AccessCodesResponse {
  codes: AccessCode[]
  accessTypes: AccessType[]
  email: MailStatus
}

export interface CreateAccessCodeInput {
  name: string
  email?: string
  accessType: string
  projectIds: string[] | '*'
  expiresInDays: number
  sendEmail?: boolean
  appUrl?: string
}

// ---------- WhatsApp Business Cloud API ----------

export interface WhatsAppConfigStatus {
  configured: boolean
  mode: 'cloud-api' | 'unconfigured' | string
  graphVersion: string
  phoneNumberId: string | null
  missing: string[]
  webhookVerifyTokenSet: boolean
  appSecretSet: boolean
  authorizedSenders: number
}

/** The AI model answering inbound WhatsApp messages (local Ollama, DeepSeek, or rule-based when none is set). */
export interface WhatsAppAgentStatus {
  enabled: boolean
  provider: 'ollama' | 'deepseek' | 'rules' | string
  model: string | null
  local: boolean
  label: string
  fallback: string[]
}

export interface WhatsAppStatus extends WhatsAppConfigStatus {
  webhookPath: string
  apiBaseUrl: string
  canSend: boolean
  registeredPhoneUsers: number
  agent?: WhatsAppAgentStatus
  /** Inbound messages still being answered in the background. */
  pendingReplies?: number
  webhookPort?: number | null
  /** Full public callback URL while the free Cloudflare tunnel from dev:full is running. */
  publicWebhookUrl?: string | null
  messages: WhatsAppMessage[]
}

/** Live check of the Meta setup plus Meta's monthly free tier for replies (GET /api/whatsapp/health). */
export interface WhatsAppHealth {
  meta: {
    state: 'ok' | 'token_invalid' | 'error' | 'unreachable' | 'unconfigured'
    message?: string
    /** The business number Meta sends from, e.g. +919876543210. */
    number?: string | null
    name?: string | null
    /** Meta's free +1 555 test number, which only reaches up to five verified recipients. */
    testNumber?: boolean
    /** The callback URL Meta delivers this number's messages to (override first, then the app's). */
    deliveringTo?: string | null
    checkedAt: string
  }
  freeTier: { used: number; limit: number; remaining: number; resetsOn: string }
  publicWebhookUrl: string | null
}

export interface WhatsAppMessage {
  waMessageId: string
  direction: 'inbound' | 'outbound' | string
  phone: string
  recordId: string | null
  status: string
  detail: string
  projectId: string
  actorId: string
  createdAt: string
}

export interface WhatsAppSendResponse {
  ok: true
  messageId: string | null
  to: string
  recordId: string | null
  preview: string
}

// ---------- Workforce controls: staff directory, security team, ID card control, legal vault, induction documents ----------

export interface WorkforceCapabilities {
  canManageStaff: boolean
  canViewSecurityTeam: boolean
  canManageSecurityTeam: boolean
  canViewIdCardControl: boolean
  canControlIdCards: boolean
  canViewLegalDocs: boolean
  canManageLegalDocs: boolean
  canDeleteLegalDocs: boolean
  canViewInductionDocs: boolean
  canUploadInductionDocs: boolean
  canReviewInductionDocs: boolean
  canViewDownloadDocs: boolean
  canUploadDownloadDocs: boolean
  canDeleteDownloadDocs: boolean
}

export type StaffType = 'employee' | 'contractor'
export type StaffStatus = 'In' | 'Out' | 'Inactive'

export interface StaffMovement {
  id: string
  staffId: string
  projectId: string
  direction: 'IN' | 'OUT'
  recordedBy: string
  recordedByName: string
  note: string
  occurredAt: string
}

export interface StaffMember {
  id: string
  projectId: string
  staffType: StaffType
  code: string
  name: string
  company: string
  department: string
  roleTitle: string
  phone: string
  email: string
  idNumber: string
  status: StaffStatus
  joinedOn: string
  lastInAt: string | null
  lastOutAt: string | null
  notes: string
  active: boolean
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  movements: StaffMovement[]
}

export interface StaffSummary {
  total: number
  employees: number
  contractors: number
  in: number
  out: number
  inactive: number
}

export interface StaffListResponse {
  staff: StaffMember[]
  summary: StaffSummary
}

export interface StaffInput {
  staffType?: StaffType
  code?: string
  name?: string
  company?: string
  department?: string
  roleTitle?: string
  phone?: string
  email?: string
  idNumber?: string
  status?: 'In' | 'Out'
  joinedOn?: string
  notes?: string
  active?: boolean
}

export type SecurityStatus = 'On duty' | 'Off duty' | 'On leave'

export interface SecurityTeamMember {
  id: string
  projectId: string
  code: string
  name: string
  designation: string
  gateAssignment: string
  shift: string
  phone: string
  idNumber: string
  status: SecurityStatus
  joinedOn: string
  notes: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface SecurityTeamSummary {
  total: number
  onDuty: number
  offDuty: number
  onLeave: number
  gates: string[]
}

export interface SecurityTeamListResponse {
  members: SecurityTeamMember[]
  summary: SecurityTeamSummary
  canManage: boolean
}

export interface SecurityTeamInput {
  code?: string
  name?: string
  designation?: string
  gateAssignment?: string
  shift?: string
  phone?: string
  idNumber?: string
  status?: SecurityStatus
  joinedOn?: string
  notes?: string
}

export type IdCardState = 'Active' | 'Approved' | 'Pending' | 'Rejected'

export interface IdCardControlRow {
  workerId: string
  code: string
  name: string
  trade: string
  contractor: string
  workerStatus: string
  projectId: string
  dueDate: string
  priority: string
  meta?: Record<string, unknown>
  cardState: IdCardState
  decision: 'auto' | 'approved' | 'rejected'
  reason: string
  decidedBy: string
  decidedByName: string
  decidedAt: string | null
  controlUpdatedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface IdCardControlListResponse {
  cards: IdCardControlRow[]
  summary: { total: number; active: number; approved: number; pending: number; rejected: number }
  canControl: boolean
}

export type AttachmentEntityType = 'legal_document' | 'induction_document'

export interface AttachmentMeta {
  id: string
  projectId: string
  entityType: AttachmentEntityType
  entityId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  label: string
  uploadedBy: string
  uploaderName: string
  uploaderRole: string
  createdAt: string
}

export interface LegalDocument {
  id: string
  projectId: string
  title: string
  documentNumber: string
  category: string
  party: string
  issueDate: string
  expiryDate: string
  confidentiality: string
  status: 'Active' | 'Archived'
  version: string
  tags: string
  notes: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  attachments: AttachmentMeta[]
}

export interface LegalDocumentsResponse {
  documents: LegalDocument[]
  summary: { total: number; active: number; archived: number; expiringSoon: number; expired: number; copies: number; categories: string[] }
  canManage: boolean
  canDelete: boolean
}

export interface LegalDocumentInput {
  title?: string
  documentNumber?: string
  category?: string
  party?: string
  issueDate?: string
  expiryDate?: string
  confidentiality?: string
  status?: 'Active' | 'Archived'
  version?: string
  tags?: string
  notes?: string
}

export interface UploadFileInput {
  fileName: string
  dataBase64: string
  label?: string
}

/** A document uploaded into one of the Downloads sections (permits, checklists, ...). */
export interface DownloadDocument {
  id: string
  projectId: string
  sectionId: string
  title: string
  description: string
  fileName: string
  mimeType: string
  sizeBytes: number
  uploadedBy: string
  uploaderName: string
  uploaderRole: string
  createdAt: string
}

export interface DownloadDocumentsResponse {
  documents: DownloadDocument[]
  canUpload: boolean
  canDelete: boolean
}

export interface DownloadUploadInput {
  sectionId: string
  title?: string
  description?: string
  fileName: string
  dataBase64: string
  label?: string
}

export type InductionReviewStatus = 'Pending review' | 'Verified' | 'Rejected'

export interface InductionWorkerOption {
  id: string
  code: string
  name: string
  contractor: string
  trade: string
  status: string
  projectId: string
  joinedOn: string
  inductionRef: string
}

export interface InductionDocument {
  id: string
  projectId: string
  workerId: string
  workerCode: string
  workerName: string
  contractor: string
  inductionRef: string
  documentType: string
  title: string
  notes: string
  reviewStatus: InductionReviewStatus
  reviewedBy: string
  reviewedByName: string
  reviewedAt: string | null
  reviewNotes: string
  uploadedBy: string
  uploaderName: string
  uploaderRole: string
  createdAt: string
  updatedAt: string
  attachments: AttachmentMeta[]
}

export interface InductionDocumentsResponse {
  documents: InductionDocument[]
  summary: { total: number; pending: number; verified: number; rejected: number }
  workers: InductionWorkerOption[]
  documentTypes: string[]
  canUpload: boolean
  canReview: boolean
}

export interface InductionUploadInput {
  workerId: string
  documentType: string
  title?: string
  notes?: string
  inductionRef?: string
  fileName: string
  dataBase64: string
  label?: string
}
