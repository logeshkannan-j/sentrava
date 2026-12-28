import type {
  AiMessage, AiStatus, ApiContext, AuditEvent, AuthMeResponse, Conversation, ConversationSummary, CreateRecordInput, CreateUserInput, DashboardData,
  DatabaseBackupInfo, DatabaseBackupList, DemoAccount, DepartmentCatalogEntry, DepartmentSummaryResponse, DownloadDocument, DownloadDocumentsResponse,
  DownloadUploadInput, GateAttendance, GateData, GateGpsReading, GateEvent, GateScan, IdCardControlListResponse, IdCardControlRow,
  InductionDocument, InductionDocumentsResponse, InductionReviewStatus, InductionUploadInput, LegalDocument, LegalDocumentsResponse, LegalDocumentInput,
  LoginResponse, MonthlyReportsResponse, NotificationRow, OrgSettings, OverviewData, ProjectSummary, RecordListResponse, RecordRow, RecordUpdateInput, RoleCatalogEntry,
  SecurityGate, SecurityGateInput, SecurityShiftConfig, SecurityTeamInput, SecurityTeamListResponse, SecurityTeamMember, ShiftAssignment, ShiftAssignmentInput, StaffInput, StaffListResponse, StaffMember, StaffMovement, SystemInfo,
  TransitionInput, UpdateUserInput, UploadFileInput, UserAccount, WhatsAppHealth, WhatsAppSendResponse, WhatsAppStatus, WorkflowEvent,
} from './types'
import type {
  AccessCode, AccessCodesResponse, ActivationStartResponse, AuthOptions, CreateAccessCodeInput, ForgotPasswordResponse, MailStatus,
} from './types'
import type { RecordWorkflow } from './workflow-types'
import type { AiBriefing } from './types'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '')
const STORAGE_KEY = 'sentrava.projectId'
const TOKEN_KEY = 'sentrava.sessionToken'
// No remembered project yet: the server answers for every permitted project (an empty header means "all"),
// and the app then opens the first one. A hard-coded id would be refused once the sample projects are replaced.
let activeProjectId = (() => {
  try { return window.localStorage.getItem(STORAGE_KEY) ?? '' } catch { return '' }
})()
let sessionToken = (() => {
  try { return window.localStorage.getItem(TOKEN_KEY) ?? '' } catch { return '' }
})()

export function getActiveProjectId() { return activeProjectId }
export function setActiveProjectId(projectId: string) {
  activeProjectId = projectId
  try { window.localStorage.setItem(STORAGE_KEY, projectId) } catch { /* storage unavailable */ }
}

export function getSessionToken() { return sessionToken }
export function setSessionToken(token: string) {
  sessionToken = token
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token)
    else window.localStorage.removeItem(TOKEN_KEY)
  } catch { /* storage unavailable */ }
}

let unauthorizedHandler: (() => void) | null = null
/** Called when an authenticated API request receives HTTP 401 (expired or revoked session). */
export function setUnauthorizedHandler(handler: (() => void) | null) { unauthorizedHandler = handler }

export class ApiError extends Error {
  status: number
  details: string[]
  payload: unknown
  constructor(message: string, status: number, details: string[] = [], payload: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
    this.payload = payload
  }
}

interface RequestOptions extends RequestInit {
  projectId?: string
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { projectId, ...init } = options
  const headers = new Headers(init.headers ?? {})
  if (!headers.has('x-project-id')) headers.set('x-project-id', projectId ?? activeProjectId)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (sessionToken && !headers.has('authorization')) headers.set('authorization', `Bearer ${sessionToken}`)
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'same-origin',
    })
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error
    throw new ApiError("SANTRA's server is unavailable or did not respond. Check your connection and try again.", 0)
  }

  const raw = await response.text()
  let payload: unknown = null
  if (raw) {
    try { payload = JSON.parse(raw) } catch { payload = null }
  }
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/login') && sessionToken) unauthorizedHandler?.()
    const object = payload && typeof payload === 'object' ? payload as Record<string, unknown> : null
    const details = Array.isArray(object?.details) ? object.details.filter((d): d is string => typeof d === 'string') : []
    let message = typeof object?.error === 'string' ? object.error : ''
    if (!message) {
      message = [502, 503, 504].includes(response.status) || response.status === 500
        ? "SANTRA's server is unavailable or did not respond. Check your connection and try again."
        : `The request could not be completed (HTTP ${response.status}).`
    }
    if (details.length) message = `${message} ${details.join(' ')}`
    throw new ApiError(message, response.status, details, payload)
  }
  if (payload === null) {
    if (response.status === 204) return undefined as T
    throw new ApiError('The API returned an empty or unreadable response. Check that the API server is running.', response.status)
  }
  return payload as T
}
/** The shared request helper (session, active project and error handling) for feature modules such as src/lib/id-cards.ts. */
export const apiRequest = request

// ---------- Authentication & session ----------

export async function authMe(signal?: AbortSignal) {
  return request<AuthMeResponse>('/auth/me', { signal })
}

export async function authLogin(username: string, password: string) {
  const result = await request<LoginResponse>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
  setSessionToken(result.token)
  return result
}

export async function authLogout() {
  try {
    await request<{ ok: true }>('/auth/logout', { method: 'POST' })
  } finally {
    setSessionToken('')
  }
}

export function getDemoAccounts(signal?: AbortSignal) {
  return request<{ accounts: DemoAccount[]; visible: boolean; signIn?: boolean }>('/auth/demo-accounts', { signal })
}

// ---------- Forgot password, account activation, first-time guide ----------

export const getAuthOptions = (signal?: AbortSignal) => request<AuthOptions>('/auth/options', { signal })

export const requestPasswordReset = (identifier: string) =>
  request<ForgotPasswordResponse>('/auth/password/forgot', { method: 'POST', body: JSON.stringify({ identifier }) })

/** Set a new password with the emailed code; signs in on success (other sessions of the account end). */
export async function resetPassword(input: { identifier: string; code: string; password: string }) {
  const result = await request<LoginResponse>('/auth/password/reset', { method: 'POST', body: JSON.stringify(input) })
  setSessionToken(result.token)
  return result
}

export const startActivation = (input: { code: string; email?: string }) =>
  request<ActivationStartResponse>('/auth/activate/start', { method: 'POST', body: JSON.stringify(input) })

export const verifyActivationEmail = (input: { code: string; email: string; verificationCode: string }) =>
  request<{ ok: true }>('/auth/activate/verify', { method: 'POST', body: JSON.stringify(input) })

/** Create the account an access code allows and sign in. */
export async function completeActivation(input: { code: string; email?: string; verificationCode?: string; username: string; password: string }) {
  const result = await request<LoginResponse>('/auth/activate/complete', { method: 'POST', body: JSON.stringify(input) })
  setSessionToken(result.token)
  return result
}

export const saveTourProgress = (done: boolean) =>
  request<{ saved: boolean; tourCompletedAt: string | null }>('/me/tour', { method: 'POST', body: JSON.stringify({ done }) })

// ---------- Site access codes (organization admin) ----------

export const getAccessCodes = (signal?: AbortSignal) => request<AccessCodesResponse>('/access-codes', { signal })
export const createAccessCode = (input: CreateAccessCodeInput) =>
  request<{ code: AccessCode; emailed: boolean; emailError: string | null }>('/access-codes', { method: 'POST', body: JSON.stringify(input) })
export const revokeAccessCode = (id: string) =>
  request<{ code: AccessCode }>(`/access-codes/${encodeURIComponent(id)}/revoke`, { method: 'POST' })
export const emailAccessCode = (id: string, appUrl: string) =>
  request<{ code: AccessCode; emailed: true }>(`/access-codes/${encodeURIComponent(id)}/email`, { method: 'POST', body: JSON.stringify({ appUrl }) })

// ---------- Roles, departments, users ----------

export const getRoles = (signal?: AbortSignal) => request<{ roles: RoleCatalogEntry[] }>('/roles', { signal })
export const getDepartments = (signal?: AbortSignal) =>
  request<{ departments: DepartmentCatalogEntry[]; myDepartments: string[] }>('/departments', { signal })

export function getDepartmentSummary(department?: string, signal?: AbortSignal) {
  const query = department ? `?department=${encodeURIComponent(department)}` : ''
  return request<DepartmentSummaryResponse>(`/departments/summary${query}`, { signal })
}

export const getUsers = (signal?: AbortSignal) => request<{ users: UserAccount[]; email?: MailStatus }>('/users', { signal })
export const createUser = (input: CreateUserInput) =>
  request<{ user: UserAccount }>('/users', { method: 'POST', body: JSON.stringify(input) })
export const updateUser = (id: string, input: UpdateUserInput) =>
  request<{ user: UserAccount }>(`/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) })

// ---------- WhatsApp Centre ----------

export const getWhatsAppStatus = (signal?: AbortSignal) => request<WhatsAppStatus>('/whatsapp/status', { signal })
export const getWhatsAppHealth = (signal?: AbortSignal, refresh = false) => request<WhatsAppHealth>(`/whatsapp/health${refresh ? '?refresh=1' : ''}`, { signal })
export const sendWhatsApp = (body: { to: string; message?: string; recordId?: string; intro?: string }) =>
  request<WhatsAppSendResponse>('/whatsapp/send', { method: 'POST', body: JSON.stringify(body) })

export const getContext = (signal?: AbortSignal) => request<ApiContext>('/context', { signal })
export const getProjects = (signal?: AbortSignal) => request<{ projects: ProjectSummary[] }>('/projects', { signal })
export const getDashboard = (signal?: AbortSignal) => request<DashboardData>('/dashboard', { signal })
export const getOverview = (signal?: AbortSignal) => request<OverviewData>('/overview', { signal })
export const getGate = (signal?: AbortSignal) => request<GateData>('/gate', { signal })

export interface RecordQuery {
  module?: string
  type?: string
  types?: string[]
  q?: string
  status?: string
  priority?: string
  sort?: 'updated' | 'due' | 'name' | 'priority'
  limit?: number
  offset?: number
}

export function getRecords(params: RecordQuery = {}, signal?: AbortSignal) {
  const search = new URLSearchParams()
  if (params.module) search.set('module', params.module)
  if (params.type) search.set('type', params.type)
  if (params.types?.length) search.set('types', params.types.join(','))
  if (params.q) search.set('q', params.q)
  if (params.status) search.set('status', params.status)
  if (params.priority) search.set('priority', params.priority)
  if (params.sort) search.set('sort', params.sort)
  if (params.limit) search.set('limit', String(params.limit))
  if (params.offset) search.set('offset', String(params.offset))
  const query = search.toString()
  return request<RecordListResponse>(`/records${query ? `?${query}` : ''}`, { signal })
}

export const searchRecords = (query: string, signal?: AbortSignal) =>
  request<RecordListResponse>(`/records?${new URLSearchParams({ q: query, limit: '20' })}`, { signal })

export const createRecord = (input: CreateRecordInput) =>
  request<{ record: RecordRow }>('/records', { method: 'POST', body: JSON.stringify(input) })

export const getRecord = (id: string, signal?: AbortSignal) =>
  request<{ record: RecordRow }>(`/records/${encodeURIComponent(id)}`, { signal })

export const updateRecord = (id: string, input: RecordUpdateInput) =>
  request<{ record: RecordRow }>(`/records/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) })

export const transitionRecord = (id: string, input: TransitionInput) =>
  request<{ record: RecordRow; event: WorkflowEvent }>(`/records/${encodeURIComponent(id)}/transitions`, { method: 'POST', body: JSON.stringify(input) })

export const getWorkflowHistory = (id: string, signal?: AbortSignal) =>
  request<{ events: WorkflowEvent[] }>(`/records/${encodeURIComponent(id)}/history`, { signal })

/** Steps, procedure, next actions and history for one record. */
export const getRecordWorkflow = (id: string, signal?: AbortSignal) =>
  request<{ workflow: RecordWorkflow }>(`/records/${encodeURIComponent(id)}/workflow`, { signal })

export const gateScan = (body: { code: string; logDenied?: boolean; gate?: string; gateId?: string; gps?: GateGpsReading; direction?: string }) =>
  request<GateScan>('/gate/scan', { method: 'POST', body: JSON.stringify(body) })

export const gateAction = (body: { code: string; direction?: 'IN' | 'OUT'; gate: string; gateId?: string; gps?: GateGpsReading; method: string; logDenied?: boolean; reason?: string; clientEventId?: string }) =>
  request<{ ok: true; duplicate?: boolean; event: GateEvent; scan: GateScan }>('/gate/action', { method: 'POST', body: JSON.stringify(body) })

export const getGateAttendance = (date: string, shift: 'Day' | 'Night', signal?: AbortSignal) =>
  request<GateAttendance>(`/gate/attendance?date=${encodeURIComponent(date)}&shift=${shift}`, { signal })

export const getShiftConfig = (signal?: AbortSignal) =>
  request<{ config: SecurityShiftConfig; canManage: boolean }>('/security-gate/shift-config', { signal })

export const updateShiftConfig = (config: SecurityShiftConfig) =>
  request<{ config: SecurityShiftConfig }>('/security-gate/shift-config', { method: 'PUT', body: JSON.stringify({ config }) })

export const getShiftAssignments = (signal?: AbortSignal) =>
  request<{ assignments: ShiftAssignment[]; canManage: boolean }>('/shift-assignments', { signal })

export const createShiftAssignment = (input: ShiftAssignmentInput) =>
  request<{ assignment: ShiftAssignment }>('/shift-assignments', { method: 'POST', body: JSON.stringify(input) })

export const deleteShiftAssignment = (id: string) =>
  request<{ ok: true }>(`/shift-assignments/${encodeURIComponent(id)}`, { method: 'DELETE' })

/** Administrator-set security gates (GPS point + allowed radius) for the selected project. */
export const getSecurityGates = (signal?: AbortSignal) =>
  request<{ gates: SecurityGate[]; canManage: boolean }>('/security-gates?includeInactive=1', { signal })

export const createSecurityGate = (input: SecurityGateInput) =>
  request<{ gate: SecurityGate }>('/security-gates', { method: 'POST', body: JSON.stringify(input) })

export const updateSecurityGate = (id: string, input: SecurityGateInput) =>
  request<{ gate: SecurityGate }>(`/security-gates/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) })

export const getConversations = (signal?: AbortSignal) => request<{ conversations: ConversationSummary[] }>('/ai/conversations', { signal })
export const getAiStatus = (signal?: AbortSignal) => request<AiStatus>('/ai/status', { signal })
export const getConversation = (id: string, signal?: AbortSignal) => request<{ conversation: Conversation }>(`/ai/conversations/${encodeURIComponent(id)}`, { signal })
export const deleteConversation = (id: string) => request<{ ok: true }>(`/ai/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })
/** `page` is the menu key of the page the person is on, so Biggie can answer about it when the question names no register. */
export const aiChat = (body: { message: string; conversationId?: string; language?: string; focusType?: string; page?: string }) =>
  request<{ conversation: Conversation; userMessage: AiMessage; reply: AiMessage }>('/ai/chat', { method: 'POST', body: JSON.stringify(body) })
/** What needs attention on this project, riskiest first. `page` (a menu key) narrows it to the page the person is on. */
export const getAiBriefing = (page?: string, signal?: AbortSignal) =>
  request<AiBriefing>(`/ai/briefing${page ? `?page=${encodeURIComponent(page)}` : ''}`, { signal })

export const getNotifications = (signal?: AbortSignal) => request<{ notifications: NotificationRow[] }>('/notifications', { signal })
export const markNotificationsRead = (id?: string) =>
  request<{ notifications: NotificationRow[] }>('/notifications/read', { method: 'POST', body: JSON.stringify(id ? { id } : {}) })

export const getAudit = (signal?: AbortSignal) => request<{ events: AuditEvent[]; gateEvents: GateEvent[] }>('/audit?limit=200', { signal })
export const getSystem = (signal?: AbortSignal) => request<SystemInfo>('/system', { signal })
export const getBackups = (signal?: AbortSignal) => request<DatabaseBackupList>('/system/backups', { signal })
export const createBackup = () => request<{ backup: DatabaseBackupInfo }>('/system/backup', { method: 'POST' })

/** Download a stored database snapshot (cloud copy first, local snapshot fallback) using the session token. */
export async function downloadBackup(fileName: string) {
  const headers = new Headers()
  headers.set('x-project-id', activeProjectId)
  if (sessionToken) headers.set('authorization', `Bearer ${sessionToken}`)
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}/system/backups/${encodeURIComponent(fileName)}/download`, { headers, credentials: 'same-origin' })
  } catch {
    throw new ApiError("SANTRA's server is unavailable or did not respond. Check your connection and try again.", 0)
  }
  if (!response.ok) {
    let payload: Record<string, unknown> | null = null
    try { payload = await response.json() as Record<string, unknown> } catch { payload = null }
    if (response.status === 401 && sessionToken) unauthorizedHandler?.()
    const message = typeof payload?.error === 'string' ? payload.error : `The backup could not be downloaded (HTTP ${response.status}).`
    throw new ApiError(message, response.status)
  }
  saveBlob(await response.blob(), fileName)
}

export const getSettings = (signal?: AbortSignal) => request<{ settings: OrgSettings }>('/settings', { signal })
export const getMonthlyReports = (signal?: AbortSignal) => request<MonthlyReportsResponse>('/monthly-reports', { signal })
export const updateSettings = (input: Partial<OrgSettings>) =>
  request<{ settings: OrgSettings }>('/settings', { method: 'PATCH', body: JSON.stringify(input) })

// ---------- Workforce controls: staff directory, security team, ID card control ----------

function withQuery(path: string, params: Record<string, string | number | undefined | null>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

export interface StaffQuery {
  type?: string
  status?: string
  q?: string
  sort?: string
  year?: string
  month?: string
}

export const getStaff = (params: StaffQuery = {}, signal?: AbortSignal) =>
  request<StaffListResponse>(withQuery('/staff', { ...params }), { signal })

export const createStaff = (input: StaffInput) =>
  request<{ staff: StaffMember }>('/staff', { method: 'POST', body: JSON.stringify(input) })

export const updateStaff = (id: string, input: StaffInput) =>
  request<{ staff: StaffMember }>(`/staff/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) })

export const deleteStaff = (id: string) =>
  request<{ ok: true }>(`/staff/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const recordStaffMovement = (id: string, input: { direction: 'IN' | 'OUT'; note?: string }) =>
  request<{ staff: StaffMember; movement: StaffMovement }>(`/staff/${encodeURIComponent(id)}/movements`, { method: 'POST', body: JSON.stringify(input) })

export interface SecurityTeamQuery {
  q?: string
  status?: string
  gate?: string
  shift?: string
  sort?: string
}

export const getSecurityTeam = (params: SecurityTeamQuery = {}, signal?: AbortSignal) =>
  request<SecurityTeamListResponse>(withQuery('/security-team', { ...params }), { signal })

export const createSecurityTeamMember = (input: SecurityTeamInput) =>
  request<{ member: SecurityTeamMember }>('/security-team', { method: 'POST', body: JSON.stringify(input) })

export const updateSecurityTeamMember = (id: string, input: SecurityTeamInput) =>
  request<{ member: SecurityTeamMember }>(`/security-team/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) })

export const deleteSecurityTeamMember = (id: string) =>
  request<{ ok: true }>(`/security-team/${encodeURIComponent(id)}`, { method: 'DELETE' })

export interface IdCardControlQuery {
  q?: string
  status?: string
}

export const getIdCardControl = (params: IdCardControlQuery = {}, signal?: AbortSignal) =>
  request<IdCardControlListResponse>(withQuery('/id-card-control', { ...params }), { signal })

export const setIdCardControl = (workerId: string, input: { decision: 'approve' | 'reject' | 'reset'; reason?: string }) =>
  request<{ card: IdCardControlRow }>(`/id-card-control/${encodeURIComponent(workerId)}`, { method: 'POST', body: JSON.stringify(input) })

// ---------- Legal document vault ----------

export interface LegalDocumentsQuery {
  q?: string
  category?: string
  status?: string
  expiry?: string
  sort?: string
  year?: string
  month?: string
}

export const getLegalDocuments = (params: LegalDocumentsQuery = {}, signal?: AbortSignal) =>
  request<LegalDocumentsResponse>(withQuery('/legal-documents', { ...params }), { signal })

export const createLegalDocument = (input: LegalDocumentInput) =>
  request<{ document: LegalDocument }>('/legal-documents', { method: 'POST', body: JSON.stringify(input) })

export const updateLegalDocument = (id: string, input: LegalDocumentInput) =>
  request<{ document: LegalDocument }>(`/legal-documents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) })

export const deleteLegalDocument = (id: string) =>
  request<{ ok: true }>(`/legal-documents/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const uploadLegalAttachment = (id: string, input: UploadFileInput) =>
  request<{ document: LegalDocument }>(`/legal-documents/${encodeURIComponent(id)}/attachments`, { method: 'POST', body: JSON.stringify(input) })

export const copyLegalAttachment = (id: string, input: { attachmentId: string; label?: string }) =>
  request<{ document: LegalDocument }>(`/legal-documents/${encodeURIComponent(id)}/attachments/copy`, { method: 'POST', body: JSON.stringify(input) })

export const deleteLegalAttachment = (id: string, attachmentId: string) =>
  request<{ document: LegalDocument }>(`/legal-documents/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' })

// ---------- Induction documents ----------

export interface InductionDocumentsQuery {
  workerId?: string
  status?: string
  documentType?: string
  q?: string
  sort?: string
}

export const getInductionDocuments = (params: InductionDocumentsQuery = {}, signal?: AbortSignal) =>
  request<InductionDocumentsResponse>(withQuery('/induction-documents', { ...params }), { signal })

export const uploadInductionDocument = (input: InductionUploadInput) =>
  request<{ document: InductionDocument }>('/induction-documents', { method: 'POST', body: JSON.stringify(input) })

export const reviewInductionDocument = (id: string, input: { decision: InductionReviewStatus; notes?: string }) =>
  request<{ document: InductionDocument }>(`/induction-documents/${encodeURIComponent(id)}/review`, { method: 'PATCH', body: JSON.stringify(input) })

export const deleteInductionDocument = (id: string) =>
  request<{ ok: true }>(`/induction-documents/${encodeURIComponent(id)}`, { method: 'DELETE' })

// ---------- Downloads library uploads ----------

export const getDownloadDocuments = (sectionId?: string, signal?: AbortSignal) =>
  request<DownloadDocumentsResponse>(withQuery('/download-documents', { sectionId }), { signal })

export const uploadDownloadDocument = (input: DownloadUploadInput) =>
  request<{ document: DownloadDocument }>('/download-documents', { method: 'POST', body: JSON.stringify(input) })

export const deleteDownloadDocument = (id: string) =>
  request<{ ok: true }>(`/download-documents/${encodeURIComponent(id)}`, { method: 'DELETE' })

// ---------- Stored attachments (authenticated binary download / preview) ----------

const INLINE_PREVIEW_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain'])

export function isInlinePreviewable(mimeType: string) {
  return INLINE_PREVIEW_MIME.has(mimeType)
}

async function fetchStoredBlob(path: string, disposition: 'inline' | 'attachment') {
  const headers = new Headers()
  headers.set('x-project-id', activeProjectId)
  if (sessionToken) headers.set('authorization', `Bearer ${sessionToken}`)
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}?disposition=${disposition}`, { headers, credentials: 'same-origin' })
  } catch {
    throw new ApiError("SANTRA's server is unavailable or did not respond. Check your connection and try again.", 0)
  }
  if (!response.ok) {
    let payload: Record<string, unknown> | null = null
    try { payload = await response.json() as Record<string, unknown> } catch { payload = null }
    if (response.status === 401 && sessionToken) unauthorizedHandler?.()
    const message = typeof payload?.error === 'string' ? payload.error : `The file could not be retrieved (HTTP ${response.status}).`
    throw new ApiError(message, response.status)
  }
  return response.blob()
}

function fetchAttachmentBlob(id: string, disposition: 'inline' | 'attachment') {
  return fetchStoredBlob(`/attachments/${encodeURIComponent(id)}/download`, disposition)
}

function fetchDownloadDocumentBlob(id: string, disposition: 'inline' | 'attachment') {
  return fetchStoredBlob(`/download-documents/${encodeURIComponent(id)}/download`, disposition)
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName || 'document'
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** Download a stored attachment using the session token and active project scope. */
export async function downloadAttachment(id: string, fileName: string) {
  const blob = await fetchAttachmentBlob(id, 'attachment')
  saveBlob(blob, fileName)
}

/** Open a blank tab synchronously inside a click handler so the later preview navigation is not popup-blocked. */
export function openAttachmentTab(): Window | null {
  try { return window.open('', '_blank') } catch { return null }
}

/**
 * Open an inline preview of a stored attachment. Pass the tab created by `openAttachmentTab()`; when no tab is
 * available (popup blocked) the file is saved as a download instead so the action never silently fails.
 */
export async function viewAttachment(id: string, fileName: string, preopened?: Window | null): Promise<'tab' | 'downloaded'> {
  const blob = await fetchAttachmentBlob(id, 'inline')
  const url = URL.createObjectURL(blob)
  let tab = preopened && !preopened.closed ? preopened : null
  if (!tab) {
    try { tab = window.open('', '_blank') } catch { tab = null }
  }
  if (tab) {
    try { tab.opener = null } catch { /* cross-origin or closed */ }
    tab.location.href = url
    window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
    return 'tab'
  }
  URL.revokeObjectURL(url)
  saveBlob(blob, fileName)
  return 'downloaded'
}

/** Download a document uploaded into a Downloads section (permits, checklists, ...). */
export async function downloadDownloadDocument(id: string, fileName: string) {
  const blob = await fetchDownloadDocumentBlob(id, 'attachment')
  saveBlob(blob, fileName)
}

/** Open an inline preview of an uploaded Downloads document, falling back to a download when a tab is blocked. */
export async function viewDownloadDocument(id: string, fileName: string, preopened?: Window | null): Promise<'tab' | 'downloaded'> {
  const blob = await fetchDownloadDocumentBlob(id, 'inline')
  const url = URL.createObjectURL(blob)
  let tab = preopened && !preopened.closed ? preopened : null
  if (!tab) {
    try { tab = window.open('', '_blank') } catch { tab = null }
  }
  if (tab) {
    try { tab.opener = null } catch { /* cross-origin or closed */ }
    tab.location.href = url
    window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
    return 'tab'
  }
  URL.revokeObjectURL(url)
  saveBlob(blob, fileName)
  return 'downloaded'
}

// ---------- Upload helpers (JSON base64 transport) ----------

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const UPLOAD_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip'

/** Read a browser File as base64 (data-URL prefix stripped) for the JSON upload endpoints. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.readAsDataURL(file)
  })
}
