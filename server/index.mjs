import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.mjs'
import { loadWorkspaceFile } from './workspace.mjs'
import { createStaticApp } from './static.mjs'
import { attachmentObjectKey, createObjectStorage, ObjectStorageError } from './object-storage.mjs'
import { DEFAULT_BACKUP_KEEP, createDatabaseBackup, listCloudBackups, listLocalBackups, readBackupFile } from './backup.mjs'
import { cloudSyncSettings, restoreLatestSnapshot, startCloudSync } from './cloud-sync.mjs'
import { handleIdCardRoutes, handlePublicIdCardRoutes } from './id-card-routes.mjs'
import { allowedModules, allowedTypes, validateRecord } from './validation.mjs'
import {
  allowedTypesForRole, canAccessDepartment, canControlIdCards, canCreateRecord, canDeleteDownloadDocs, canDeleteLegalDocs, canEditRecord,
  canManageLegalDocs, canManageSecurityTeam, canManageStaff, canManageUsers, canReviewInductionDocs, canSendWhatsApp, canUploadDownloadDocs,
  canUploadInductionDocs, canUseGate, canViewDownloadDocs, canViewIdCardControl, canViewInductionDocs, canViewLegalDocs, canViewSecurityTeam,
  canViewType, capabilitiesForRole, createTypesForRole, getConfiguredActor, getConfiguredRole, getDepartmentCatalog, getPermittedProjectIds,
  getRoleCatalog, publicUser, resolveRequestContext, resolveUserContext,
} from './access.mjs'
import { getWorkflowActions } from './workflows.mjs'
import { handlePermitRequest, isPermitRoute, startPermitExpiryTimer } from './permit-routes.mjs'
import { describeRecordWorkflow } from './document-workflows.mjs'
import { detectRegisterFocus, generateAiReply } from './ai.mjs'
import { extractDocumentText } from './document-text.mjs'
import { builtinDownloadDocuments } from './download-catalogue.mjs'
import { answerWithModel, biggieStatus, chatModelConfig, modelMayAnswer } from './biggie-model.mjs'
import { buildBriefing } from './biggie-briefing.mjs'
import { registerFor, registers } from './registers.mjs'
import { DEMO_PASSWORD, DEMO_USERS, PUBLIC_DEMO_PASSWORD, DEPARTMENTS, ROLE_DEFINITIONS, departmentDefinition, normalizePhoneNumber, roleDefinition } from './identity.mjs'
import { normalizePhone, parseInboundPayload, sendWhatsAppText, sendWhatsAppTyping, verifyWhatsAppSignature, whatsappConfig, whatsappStatus } from './whatsapp.mjs'
import { agentConfig, agentStatus } from './agent.mjs'
import {
  CANCEL_PATTERN, CONFIRM_PATTERN, HISTORY_TURNS, HISTORY_WINDOW_MS, RESET_PATTERN, executePending, pendingIsLive, runWhatsAppAgent,
} from './whatsapp-agent.mjs'
import { createAuthRoutes } from './auth-routes.mjs'
import { passwordProblem } from './auth-policy.mjs'
import { createMailer } from './mailer.mjs'
import { siteDay, siteDayPlus } from './site-time.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const databasePath = resolve(root, process.env.SENTRAVA_DB_PATH ?? 'data/sentrava.sqlite')
mkdirSync(dirname(databasePath), { recursive: true })

// Optional workspace file, kept out of git: replaces the sample projects with your own projects and monthly reports.
// SENTRAVA_WORKSPACE_FILE=none keeps the sample dataset even when data/workspace.json exists (the tests use this).
const workspaceSetting = process.env.SENTRAVA_WORKSPACE_FILE?.trim() ?? ''
const workspace = /^(none|off|false)$/i.test(workspaceSetting) ? null : loadWorkspaceFile(resolve(root, workspaceSetting || 'data/workspace.json'))
const authRequired = process.env.SENTRAVA_AUTH_REQUIRED === 'true'
// A real site (your own data behind sign-in) never uses the public demo password. SENTRAVA_ADMIN_PASSWORD sets the
// administrator's password and only that account is created; a private SENTRAVA_DEMO_PASSWORD is accepted too.
const adminPassword = process.env.SENTRAVA_ADMIN_PASSWORD?.trim()
  || (workspace && authRequired && DEMO_PASSWORD !== PUBLIC_DEMO_PASSWORD ? DEMO_PASSWORD : '')
const realSite = Boolean(adminPassword) || Boolean(workspace && authRequired)
if (realSite) {
  const problem = !adminPassword
    ? 'This site holds your own data behind sign-in, so the administrator needs a private password. Set SENTRAVA_ADMIN_PASSWORD (at least 8 characters, with letters and numbers).'
    : adminPassword === PUBLIC_DEMO_PASSWORD ? 'SENTRAVA_ADMIN_PASSWORD must not be the public demo password.'
      : passwordProblem(adminPassword) ? `SENTRAVA_ADMIN_PASSWORD: ${passwordProblem(adminPassword)}` : ''
  if (problem) throw new Error(problem)
}
// Optional free cloud storage (S3-compatible) for documents and database snapshots. Defaults to local SQLite BLOBs.
const storage = createObjectStorage(process.env)
const backupDir = resolve(root, process.env.SENTRAVA_BACKUP_DIR?.trim() || 'data/backups')
// Hosts such as Render's free plan wipe the disk on every restart: the newest cloud snapshot is restored first.
const cloudSync = cloudSyncSettings(process.env, storage)
const restored = cloudSync.enabled ? await restoreLatestSnapshot({ storage, databasePath, backupDir }) : null
if (restored?.restored) console.log(`Restored the database from cloud snapshot ${restored.fileName} (${Math.round(restored.sizeBytes / 1024)} KB).`)
const store = createStore(databasePath, { seed: true, workspace, backupDir, adminPassword: realSite ? adminPassword : '' })
if (workspace) {
  const applied = store.workspaceResult
  const notes = []
  if (applied?.removedProjects.length) notes.push(`removed ${applied.removedProjects.length} other project(s) and their data`)
  if (applied?.backupFile) notes.push(`saved the previous database to ${relative(root, applied.backupFile)}`)
  console.log(`SANTRA workspace "${workspace.name}" (${relative(root, workspace.file)}) ${applied?.changed ? 'applied' : 'is up to date'}${notes.length ? `: ${notes.join('; ')}` : ''}.`)
}
// `npm start` (or SENTRAVA_SERVE_APP=true) also serves the built web app, so SANTRA can be hosted as one service.
const serveApp = process.argv.includes('--serve-app') || process.env.SENTRAVA_SERVE_APP === 'true'
const staticApp = serveApp ? createStaticApp(resolve(root, 'dist')) : null
if (serveApp && !staticApp) throw new Error('The built web app was not found in dist/. Run "npm run build" before "npm start".')
// Hosts such as Render pass the port in PORT and need HOST=0.0.0.0; local runs stay on 127.0.0.1.
const host = process.env.HOST?.trim() || '127.0.0.1'
const parsedPort = Number(process.env.API_PORT ?? (serveApp ? process.env.PORT : undefined) ?? 3001)
if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
  throw new Error('API_PORT must be an integer between 1 and 65535.')
}
const port = parsedPort
// Optional second listener that serves only the WhatsApp webhook, so a public tunnel never exposes the rest of the API.
const webhookPort = process.env.WHATSAPP_WEBHOOK_PORT?.trim() ? Number(process.env.WHATSAPP_WEBHOOK_PORT) : 0
if (webhookPort && (!Number.isInteger(webhookPort) || webhookPort < 1 || webhookPort > 65535 || webhookPort === port)) {
  throw new Error('WHATSAPP_WEBHOOK_PORT must be an integer between 1 and 65535 and different from API_PORT.')
}
// Where scripts/dev-all.mjs records the live tunnel URL; overridable so test servers never see a real tunnel.
const tunnelInfoPath = process.env.WHATSAPP_TUNNEL_INFO?.trim()
  ? resolve(process.env.WHATSAPP_TUNNEL_INFO.trim())
  : resolve(root, 'data/whatsapp-tunnel.json')
const configuredRole = getConfiguredRole()
const configuredActor = getConfiguredActor()
// SENTRAVA_DEMO_SIGN_IN=true lists the demo accounts on the sign-in page, for a hosted public demo.
const demoSignIn = process.env.SENTRAVA_DEMO_SIGN_IN === 'true'
// A real site never lists the sample accounts. A workspace without sign-in hides them unless this is set to true.
const demoCredentialsVisible = realSite ? false
  : process.env.SENTRAVA_SHOW_DEMO_CREDENTIALS !== undefined
    ? process.env.SENTRAVA_SHOW_DEMO_CREDENTIALS === 'true'
    : !workspace && (!authRequired || demoSignIn)
const sessionTtlHours = Number.isInteger(Number(process.env.SENTRAVA_SESSION_HOURS)) && Number(process.env.SENTRAVA_SESSION_HOURS) > 0 ? Number(process.env.SENTRAVA_SESSION_HOURS) : 12
// Sign-in emails (reset codes, access codes): SMTP_* settings, otherwise saved as text files in SENTRAVA_OUTBOX_DIR (data/outbox).
const mailer = createMailer({ outboxDir: resolve(root, process.env.SENTRAVA_OUTBOX_DIR?.trim() || 'data/outbox') })
// Sign-in, forgot password, account activation and access codes (server/auth-routes.mjs).
// SENTRAVA_TRUST_PROXY=true counts sign-in tries per visitor from X-Forwarded-For (behind a host such as Render).
const authRoutes = createAuthRoutes({ store, mailer, send, readJson, sessionCookie, isHttpsRequest, sessionTtlHours, authRequired, trustProxy: process.env.SENTRAVA_TRUST_PROXY === 'true' })
const startedAt = Date.now()
const GATE_ROLES = new Set(['org_admin', 'project_admin', 'gate_operator', 'supervisor'])
const ADMIN_ROLES = new Set(['org_admin', 'project_admin'])
// Security Gate setup: admins change gates; gate team and HR/Safety may view them.
const SECURITY_GATE_VIEW_ROLES = new Set([...GATE_ROLES, 'workforce_admin', 'safety_manager', 'safety_officer'])
// Shift roster: Admin/HR/Safety assign shifts; the gate team views the result through scan/attendance.
const SHIFT_WRITE_ROLES = new Set(['org_admin', 'project_admin', 'workforce_admin', 'safety_manager', 'safety_officer'])
const SESSION_COOKIE = 'sentrava_session'
const allowedTypesForRoleCache = Object.fromEntries(Object.keys(ROLE_DEFINITIONS).map((role) => [role, allowedTypesForRole(role)]))
const createTypesForRoleCache = Object.fromEntries(Object.keys(ROLE_DEFINITIONS).map((role) => [role, createTypesForRole(role)]))

// Upload limits and supported document copy types for the legal vault and induction documents.
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024
const UPLOAD_JSON_MAX_BYTES = 16 * 1024 * 1024
const UPLOAD_MIME_BY_EXTENSION = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
}
const INLINE_PREVIEW_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain'])
const LEGAL_CATEGORIES = ['Statutory Licence', 'Labour Licence', 'Insurance Policy', 'Management System', 'Contract Agreement', 'Statutory Return', 'Safety Compliance', 'Other']
const LEGAL_CONFIDENTIALITY = ['Public', 'Internal', 'Confidential', 'Restricted']
// Must match the six Upload/Downloads sections in src/lib/downloads.ts.
const DOWNLOAD_SECTION_IDS = ['work-permits', 'checklists', 'audits', 'worker-fitness', 'coshh', 'monthly']

function sendBuffer(response, status, buffer, headers = {}) {
  response.writeHead(status, {
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  })
  response.end(buffer)
}

const isDateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
const textValue = (value, max = 240) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/** Validate & decode a base64 file upload carried inside a JSON body. Only allow-listed office/PDF/image types are accepted. */
function parseUploadPayload(body) {
  const rawName = typeof body.fileName === 'string' ? body.fileName : typeof body.filename === 'string' ? body.filename : ''
  const fileName = rawName.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 180)
  if (!fileName) throw fail(400, 'fileName is required.')
  const extension = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : ''
  if (!UPLOAD_MIME_BY_EXTENSION[extension]) {
    throw fail(400, `Unsupported file type${extension ? ` ".${extension}"` : ''}. Allowed types: PDF, Word, Excel, PowerPoint, PNG, JPEG, WEBP, TXT, CSV and ZIP.`)
  }
  let data = typeof body.dataBase64 === 'string' ? body.dataBase64 : typeof body.data === 'string' ? body.data : ''
  if (data.startsWith('data:')) { const comma = data.indexOf(','); data = comma >= 0 ? data.slice(comma + 1) : '' }
  data = data.replace(/\s+/g, '')
  if (!data) throw fail(400, 'The uploaded file is empty.')
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(data)) throw fail(400, 'The uploaded file must be base64 encoded.')
  const buffer = Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  if (!buffer.length) throw fail(400, 'The uploaded file is empty.')
  if (buffer.length > UPLOAD_MAX_BYTES) throw fail(413, `File is ${(buffer.length / 1048576).toFixed(1)} MB. The maximum upload size is 10 MB.`)
  return {
    fileName, mimeType: UPLOAD_MIME_BY_EXTENSION[extension], sizeBytes: buffer.length, data: buffer,
    label: textValue(body.label, 120),
  }
}

/** Report a cloud-storage failure without leaking provider internals to the browser. */
function storageUnavailable(response, error, action) {
  console.error(`Cloud document storage could not ${action}:`, error?.message ?? error)
  const timedOut = error instanceof ObjectStorageError && error.code === 'TIMEOUT'
  const authIssue = error instanceof ObjectStorageError && (error.status === 401 || error.status === 403)
  send(response, 502, {
    error: authIssue
      ? `Cloud document storage rejected the server's credentials while trying to ${action}. Check the storage access key, secret and bucket permissions.`
      : timedOut
        ? `Cloud document storage timed out while trying to ${action}. Try again shortly.`
        : `Cloud document storage is unavailable right now, so SANTRA could not ${action}. Try again shortly or contact your administrator.`,
  })
}

/** Fetch the bytes for an attachment, from cloud storage when it was stored there, else from SQLite. */
async function readAttachmentBytes(attachment) {
  if (attachment.storageDriver === 's3' && attachment.storageKey) return storage.get(attachment.storageKey)
  return attachment.content
}

/** Readable text extracted from a stored upload, with the reason when a file has no readable text. */
function extractionOf(buffer, fileName, mimeType) {
  try {
    const extracted = extractDocumentText(buffer, { fileName, mimeType })
    return { text: typeof extracted?.text === 'string' ? extracted.text : '', format: String(extracted?.format ?? ''), note: String(extracted?.note ?? '') }
  } catch (error) {
    console.warn(`Could not extract text from ${fileName}: ${error?.message ?? error}`)
    return { text: '', format: '', note: 'The text of this file could not be read here.' }
  }
}

/**
 * The project's uploaded Downloads documents plus the static Downloads catalogue for Biggie, each with
 * their extracted text. Uploaded documents come first and stay distinct (`builtin` is only set on the
 * static files). Older uploads without cached text are read once; unreadable scans keep their metadata
 * and note.
 */
async function loadBiggieDocuments(store, projectId, role) {
  if (!canViewDownloadDocs(role)) return []
  const builtins = builtinDownloadDocuments()
  let docs
  try {
    docs = store.listDownloadDocuments([projectId])
  } catch (error) {
    console.warn(`Could not list download documents for ${projectId}:`, error?.message ?? error)
    docs = []
  }
  const out = []
  for (const doc of docs) {
    let extraction = null
    try {
      extraction = store.getDownloadDocumentExtraction(doc.id, [projectId])
    } catch { extraction = null }
    if (!extraction?.extracted) {
      let fresh = null
      try {
        const attachment = store.getDownloadDocumentAttachment(doc.id, [projectId])
        if (attachment) {
          const bytes = await readAttachmentBytes(attachment)
          fresh = extractionOf(bytes, doc.fileName, doc.mimeType)
          try { store.saveDownloadDocumentExtraction(doc.id, fresh, [projectId]) } catch (error) {
            console.warn(`Could not cache extracted text for download document ${doc.id}:`, error?.message ?? error)
          }
        }
      } catch (error) {
        console.warn(`Could not read download document ${doc.id} for Biggie:`, error?.message ?? error)
      }
      extraction = fresh ?? { text: '', format: '', note: 'The stored file could not be read from storage.' }
    }
    out.push({ ...doc, text: extraction.text ?? '', textFormat: extraction.format ?? '', textNote: extraction.note ?? '' })
  }
  return [...out, ...builtins]
}

/** Best-effort removal of cloud objects after their database rows were deleted. */
async function removeCloudObjects(entries, label = 'attachment') {
  for (const entry of entries ?? []) {
    if (!entry || entry.storageDriver !== 's3' || !entry.storageKey) continue
    try {
      await storage.remove(entry.storageKey)
    } catch (error) {
      console.warn(`Could not remove cloud object for ${label} ${entry.id ?? ''}: ${error?.message ?? error}`)
    }
  }
}

/** Upload `data` to cloud storage when configured, returning the storage columns for the attachment row. */
async function storeUploadInCloud({ projectId, entityType, attachmentId, fileName, mimeType, data }) {
  if (!storage.cloud) return { storageDriver: 'sqlite', storageKey: '' }
  const storageKey = attachmentObjectKey(storage.prefix, { projectId, entityType, attachmentId, fileName })
  await storage.put(storageKey, data, mimeType || 'application/octet-stream')
  return { storageDriver: 's3', storageKey }
}

function cleanUploadHeaders(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'document'
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

function validateEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) }
function validOptionalPhone(value) { return /^[+0-9()\-.\s]{6,24}$/.test(value) }

function validateStaffPayload(body, { partial = false } = {}) {
  const issues = []
  const value = {}
  const has = (key) => body[key] !== undefined
  if (!partial || has('staffType')) {
    const staffType = textValue(body.staffType, 20)
    if (!['employee', 'contractor'].includes(staffType)) issues.push('staffType must be employee or contractor.')
    else value.staffType = staffType
  }
  if (!partial || has('name')) {
    const name = textValue(body.name, 200)
    if (name.length < 2) issues.push('Full name is required (at least 2 characters).')
    else if (name.length > 120) issues.push('Full name must be 120 characters or fewer.')
    else value.name = name
  }
  if (!partial || has('company')) {
    const company = textValue(body.company, 400)
    if (company.length > 160) issues.push('Company must be 160 characters or fewer.')
    else value.company = company
  }
  if (!partial || has('department')) {
    const department = textValue(body.department, 300)
    if (department.length > 120) issues.push('Department must be 120 characters or fewer.')
    else value.department = department
  }
  if (!partial || has('roleTitle')) {
    const roleTitle = textValue(body.roleTitle, 300)
    if (roleTitle.length > 120) issues.push('Role / trade must be 120 characters or fewer.')
    else value.roleTitle = roleTitle
  }
  if (!partial || has('phone')) {
    const phone = textValue(body.phone, 60)
    if (phone && !validOptionalPhone(phone)) issues.push('Phone must contain 6–24 digits or standard phone characters.')
    else value.phone = phone
  }
  if (!partial || has('email')) {
    const email = textValue(body.email, 300)
    if (email && (email.length > 160 || !validateEmail(email))) issues.push('Enter a valid email address.')
    else value.email = email
  }
  if (!partial || has('idNumber')) {
    const idNumber = textValue(body.idNumber, 200)
    if (idNumber.length > 60) issues.push('ID / document number must be 60 characters or fewer.')
    else value.idNumber = idNumber
  }
  if (!partial || has('joinedOn')) {
    const joinedOn = textValue(body.joinedOn, 20)
    if (joinedOn && !isDateOnly(joinedOn)) issues.push('joinedOn must be a date in YYYY-MM-DD format.')
    else if (joinedOn) value.joinedOn = joinedOn
  }
  if (!partial || has('notes')) {
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    if (notes.length > 600) issues.push('Notes must be 600 characters or fewer.')
    else value.notes = notes
  }
  if (!partial || has('status')) {
    const status = textValue(body.status, 20)
    if (status && !['In', 'Out'].includes(status)) issues.push('status must be In or Out.')
    else if (status) value.status = status
  }
  if (!partial && value.staffType === 'contractor' && !value.company) issues.push('Company is required for contractors.')
  return { issues, value }
}

function validateSecurityPayload(body, { partial = false } = {}) {
  const issues = []
  const value = {}
  const has = (key) => body[key] !== undefined
  if (!partial || has('name')) {
    const name = textValue(body.name, 200)
    if (name.length < 2) issues.push('Full name is required (at least 2 characters).')
    else if (name.length > 120) issues.push('Full name must be 120 characters or fewer.')
    else value.name = name
  }
  if (!partial || has('designation')) {
    const designation = textValue(body.designation, 120)
    if (designation.length < 2) issues.push('Designation is required.')
    else value.designation = designation
  }
  if (!partial || has('gateAssignment')) {
    const gateAssignment = textValue(body.gateAssignment, 120)
    value.gateAssignment = gateAssignment
  }
  if (!partial || has('shift')) {
    const shift = textValue(body.shift, 60)
    value.shift = shift || 'General'
  }
  if (!partial || has('phone')) {
    const phone = textValue(body.phone, 60)
    if (phone && !validOptionalPhone(phone)) issues.push('Phone must contain 6–24 digits or standard phone characters.')
    else value.phone = phone
  }
  if (!partial || has('idNumber')) {
    const idNumber = textValue(body.idNumber, 200)
    if (idNumber.length > 60) issues.push('ID / licence number must be 60 characters or fewer.')
    else value.idNumber = idNumber
  }
  if (!partial || has('status')) {
    const status = textValue(body.status, 30) || 'On duty'
    if (!['On duty', 'Off duty', 'On leave'].includes(status)) issues.push('status must be On duty, Off duty or On leave.')
    else value.status = status
  }
  if (!partial || has('joinedOn')) {
    const joinedOn = textValue(body.joinedOn, 20)
    if (joinedOn && !isDateOnly(joinedOn)) issues.push('joinedOn must be a date in YYYY-MM-DD format.')
    else if (joinedOn) value.joinedOn = joinedOn
  }
  if (!partial || has('notes')) {
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    if (notes.length > 600) issues.push('Notes must be 600 characters or fewer.')
    else value.notes = notes
  }
  return { issues, value }
}

function validateLegalPayload(body, { partial = false } = {}) {
  const issues = []
  const value = {}
  const has = (key) => body[key] !== undefined
  if (!partial || has('title')) {
    const title = textValue(body.title, 400)
    if (title.length < 2) issues.push('Document title is required (at least 2 characters).')
    else if (title.length > 200) issues.push('Document title must be 200 characters or fewer.')
    else value.title = title
  }
  if (!partial || has('documentNumber')) value.documentNumber = textValue(body.documentNumber, 120)
  if (!partial || has('category')) {
    const category = textValue(body.category, 120) || 'Statutory Licence'
    if (!LEGAL_CATEGORIES.includes(category)) issues.push(`category must be one of: ${LEGAL_CATEGORIES.join(', ')}.`)
    else value.category = category
  }
  if (!partial || has('party')) value.party = textValue(body.party, 300)
  if (!partial || has('issueDate')) {
    const issueDate = textValue(body.issueDate, 20)
    if (issueDate && !isDateOnly(issueDate)) issues.push('issueDate must be a date in YYYY-MM-DD format.')
    else value.issueDate = issueDate
  }
  if (!partial || has('expiryDate')) {
    const expiryDate = textValue(body.expiryDate, 20)
    if (expiryDate && !isDateOnly(expiryDate)) issues.push('expiryDate must be a date in YYYY-MM-DD format.')
    else value.expiryDate = expiryDate
  }
  if (value.issueDate && value.expiryDate && value.expiryDate < value.issueDate) issues.push('Expiry date cannot be before the issue date.')
  if (!partial || has('confidentiality')) {
    const confidentiality = textValue(body.confidentiality, 60) || 'Internal'
    if (!LEGAL_CONFIDENTIALITY.includes(confidentiality)) issues.push(`confidentiality must be one of: ${LEGAL_CONFIDENTIALITY.join(', ')}.`)
    else value.confidentiality = confidentiality
  }
  if (!partial || has('status')) {
    const status = textValue(body.status, 30) || 'Active'
    if (!['Active', 'Archived'].includes(status)) issues.push('status must be Active or Archived.')
    else value.status = status
  }
  if (!partial || has('version')) value.version = textValue(body.version, 30) || '1.0'
  if (!partial || has('tags')) value.tags = textValue(body.tags, 300)
  if (!partial || has('notes')) value.notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : ''
  return { issues, value }
}

/** Activity log entity types tied to the new workforce controls, and who may see them in the audit trail. */
const WORKFORCE_ACTIVITY_VISIBILITY = {
  staff: () => true,
  security_team: (context) => Boolean(context.canViewSecurityTeam),
  id_card: (context) => Boolean(context.canViewIdCardControl),
  legal_document: (context) => Boolean(context.canViewLegalDocs),
  induction_document: (context) => Boolean(context.canViewInductionDocs),
}

function send(response, status, value, headers = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    ...headers,
  })
  response.end(JSON.stringify(value))
}

function sendText(response, status, text, headers = {}) {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers })
  response.end(text)
}

function parseCookies(header) {
  const cookies = {}
  if (typeof header !== 'string') return cookies
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    try { cookies[key] = decodeURIComponent(value) } catch { cookies[key] = value }
  }
  return cookies
}

function extractSessionToken(request) {
  const authorization = request.headers.authorization
  if (typeof authorization === 'string' && authorization.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7).trim()
  }
  return parseCookies(request.headers.cookie)[SESSION_COOKIE] ?? ''
}

function sessionCookie(token, maxAgeSeconds, secure = false) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`
}

// Behind a hosting proxy (Render, Cloudflare) the browser's original scheme arrives in x-forwarded-proto.
function isHttpsRequest(request) {
  return String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase() === 'https'
}

async function readRawBody(request, maxBytes = 1024 * 1024) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > maxBytes) throw fail(413, 'Request body exceeds the allowed size.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function fail(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, extra })
}

async function readJson(request, { optional = false, maxBytes = 1024 * 1024 } = {}) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > maxBytes) throw fail(413, 'Request body exceeds the allowed size.')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw && optional) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    return parsed
  } catch {
    throw fail(400, 'Request body must contain a valid JSON object.')
  }
}

const isUniqueError = (error) => error?.errcode === 2067 || error?.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/i.test(String(error?.message ?? ''))
const decodeId = (value) => { try { return decodeURIComponent(value) } catch { return value } }

function withWorkflowActions(records, context) {
  return records.map((record) => ({
    ...record,
    workflowActions: context.projectId === 'all' || !recordVisible(context, record) || !canCreateRecord(context.role, record.type)
      ? []
      : getWorkflowActions(record, context.role).filter((action) => store.canPerformWorkflowAction(record.id, action.action, context.actorId)),
  }))
}

function typesForContext(context) {
  return context.allowedTypes === '*' ? null : context.allowedTypes
}

/** Normalize an admin-supplied project assignment (array, comma list, or "*"). */
function normalizeUserProjects(value, projects) {
  if (value === undefined || value === null || value === '*') return '*'
  const known = projects.map((project) => project.id)
  const list = Array.isArray(value) ? value.map(String) : String(value).split(',').map((item) => item.trim()).filter(Boolean)
  if (list.includes('*')) return '*'
  const cleaned = [...new Set(list)]
  if (!cleaned.length) throw fail(400, 'Assign at least one project or "*" for all projects.')
  const unknown = cleaned.filter((id) => !known.includes(id))
  if (unknown.length) throw fail(400, `Unknown project: ${unknown.join(', ')}.`)
  return cleaned
}

function publicUserRecord(user) {
  return { ...publicUser(user), active: user.active, createdAt: user.createdAt }
}

function recordVisible(context, record) {
  return context.allowedTypes === '*' || context.allowedTypes.includes(record.type)
}

function maskPhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits.length <= 4 ? digits : `${digits.slice(0, 2)}•••${digits.slice(-4)}`
}

const terminalStatusPattern = /(closed|completed|approved|cancelled|rejected|finalised|published|verified|checked out|exited|issued|resolved|passed|delivered|in stock|in service|received|sent|tagged safe|re-inspected|compliant|certified|calibrated|accepted|released|returned|archived|withdrawn|removed|retired|inactive|^fit$|restricted|unfit|disabled)/i

/** Merge workflow events with general activity rows for the audit log, filtered to the caller's permitted registers. */
function mergedAudit(context, limit = 100) {
  const workflow = store.listAuditEvents(context.projectIds, limit)
    .filter((event) => context.isAdmin || context.allowedTypes === '*' || context.allowedTypes.includes(event.recordType ?? ''))
    .map((event) => ({ ...event, source: 'workflow' }))
  const activity = store.listActivity(context.projectIds, limit, { actorId: context.actorId, includeGlobal: context.isAdmin })
    .filter((entry) => {
      if (context.isAdmin || context.allowedTypes === '*') return true
      const personal = entry.entityType === 'auth' || entry.entityType === 'user' || entry.entityType === 'whatsapp' || entry.action.startsWith('whatsapp') || entry.action === 'login' || entry.action === 'login_failed'
      if (personal) return entry.actorId === context.actorId
      const workforceVisibility = WORKFORCE_ACTIVITY_VISIBILITY[entry.entityType]
      if (workforceVisibility) return workforceVisibility(context)
      if (entry.actorId === context.actorId) return true
      return entry.entityType === '' || context.allowedTypes.includes(entry.entityType)
    })
    .map((entry) => ({
      id: entry.id, projectId: entry.projectId, recordId: undefined, recordName: entry.detail, recordCode: entry.entityId || '',
      module: entry.entityType, recordType: entry.entityType, actorId: entry.actorId, actorRole: entry.actorRole, action: entry.action,
      fromStatus: '', toStatus: '', reason: entry.detail, evidence: {}, createdAt: entry.createdAt, source: 'activity',
    }))
  return [...workflow, ...activity].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limit)
}

/** Monthly safety reports summarise observations, injuries and staff performance: safety-facing roles only. */
function canSeeMonthlyReports(context) {
  if (context.isAdmin || context.allowedTypes === '*') return true
  return ['observation', 'incident', 'inspection'].some((type) => context.allowedTypes.includes(type))
}

/** Build a dashboard whose statistics only reflect the registers this role may see. */
function scopedDashboard(dashboard, records, context) {
  if (context.isAdmin || context.allowedTypes === '*') return dashboard
  const today = siteDay()
  const isOpen = (record) => !terminalStatusPattern.test(record.status) && !/^active$/i.test(record.status)
  const open = records.filter(isOpen)
  const overdue = open.filter((record) => record.date && record.date < today)
  const count = (type) => records.filter((record) => record.type === type)
  const inspections = count('inspection')
  const inspectionsDone = inspections.filter((record) => ['Completed', 'Closed', 'Findings closed'].includes(record.status)).length
  const pending = records.filter((record) => /^(pending|draft|submitted|in review|under review|action taken|pending approval|pending verification)/i.test(record.status))
  return {
    ...dashboard,
    monthlyReport: canSeeMonthlyReports(context) ? dashboard.monthlyReport : null,
    stats: {
      ...dashboard.stats,
      compliance: records.length ? Math.max(0, Math.min(100, Math.round(((records.length - overdue.length) / records.length) * 100))) : 100,
      complianceDelta: 0,
      totalWorkforce: count('worker').length,
      workforceInside: count('worker').filter((record) => record.status === 'Inside').length,
      activePermits: count('permit').filter((record) => ['Active', 'Approved', 'Expiring'].includes(record.status)).length,
      pendingPermitApprovals: count('permit').filter((record) => ['Submitted', 'Pending approval', 'Safety checked'].includes(record.status)).length,
      expiringPermits: count('permit').filter((record) => record.status === 'Expiring').length,
      openObservations: count('observation').filter((record) => record.status !== 'Closed').length,
      openObservationsOverdue: count('observation').filter((record) => record.status !== 'Closed' && record.date < today).length,
      openNcr: count('ncr').filter((record) => record.status !== 'Closed').length,
      pendingNcr: count('ncr').filter((record) => !['Open', 'Closed'].includes(record.status)).length,
      closedNcr: count('ncr').filter((record) => record.status === 'Closed').length,
      incidents: count('incident').length,
      openIncidents: count('incident').filter((record) => record.status !== 'Closed').length,
      nearMiss: count('incident').filter((record) => /near miss/i.test(record.name)).length,
      lostTime: 0,
      inspectionsTotal: inspections.length,
      inspectionsCompleted: inspectionsDone,
      inspectionRate: inspections.length ? Math.round((inspectionsDone / inspections.length) * 100) : 100,
      pendingApprovals: pending.length,
      pendingVisitors: count('visitor').filter((record) => ['Pending', 'Approved'].includes(record.status)).length,
    },
    alerts: open.slice(0, 8),
    approvals: pending.slice(0, 8),
    recentRecords: records.slice(0, 7),
    expiringCertificates: count('equipment').filter((record) => ['Due inspection', 'Expiring'].includes(record.status)).slice(0, 5),
    upcomingInspections: inspections.filter((record) => !['Completed', 'Closed', 'Findings closed'].includes(record.status)).slice(0, 5),
    upcomingInductions: count('induction').filter((record) => !['Completed', 'Closed', 'Cancelled', 'Verified'].includes(record.status)).slice(0, 5),
    riskDistribution: ['Critical', 'High', 'Medium', 'Low'].map((priority) => ({ name: priority, value: records.filter((record) => record.priority === priority).length })),
    permitActivity: dashboard.permitActivity?.filter((item) => item.name),
    contractorPerformance: count('contractor').slice(0, 20).map((record) => ({ name: record.name, workers: Number(record.meta?.workers ?? 0), compliance: Number(record.meta?.compliance ?? 0), status: record.status })),
    correctiveActions: [
      { name: 'Closed', value: count('ncr').filter((record) => record.status === 'Closed').length },
      { name: 'In progress', value: count('ncr').filter((record) => !['Open', 'Closed'].includes(record.status)).length },
      { name: 'Open', value: count('ncr').filter((record) => record.status === 'Open').length },
    ],
  }
}

function departmentSummary(context, requestedDepartment = '') {
  if (requestedDepartment && !canAccessDepartment(context.role, requestedDepartment)) {
    throw Object.assign(new Error('This department is not available to your role.'), { status: 403 })
  }
  const today = siteDay()
  const inSevenDays = siteDayPlus(7)
  const departmentIds = requestedDepartment ? [requestedDepartment] : (context.departments.length ? context.departments : [])
  const allRecords = store.listRecords({ projectIds: context.projectIds, limit: 1000 }).records.filter((record) => recordVisible(context, record))
  const activity = mergedAudit(context, 120)
  const scopes = departmentIds.map((departmentId) => {
    const meta = departmentDefinition(departmentId)
    const entries = Object.entries(registers)
      .filter(([type, register]) => register.department === departmentId && canViewType(context.role, type))
      .sort((a, b) => a[1].label.localeCompare(b[1].label))
    const registersForDept = entries.map(([type, register]) => {
      const rows = allRecords.filter((record) => record.type === type)
      const open = rows.filter((record) => !terminalStatusPattern.test(record.status) && !/^active$/i.test(record.status))
      const statusCounts = {}
      for (const record of rows) statusCounts[record.status] = (statusCounts[record.status] ?? 0) + 1
      return {
        type, label: register.label, module: register.module, prefix: register.prefix, dateLabel: register.dateLabel,
        navKey: register.nav ? type.replace(/_/g, '-') : null,
        total: rows.length, open: open.length,
        overdue: open.filter((record) => record.date && record.date < today).length,
        dueSoon: open.filter((record) => record.date >= today && record.date <= inSevenDays).length,
        statuses: Object.entries(statusCounts).map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
        recent: rows.slice(0, 3).map((record) => ({ id: record.id, code: record.code, name: record.name, status: record.status, date: record.date, priority: record.priority })),
      }
    })
    const scopeTypes = new Set(registersForDept.map((item) => item.type))
    const pendingStatuses = /^(pending|draft|submitted|in review|pending approval|pending verification|pending induction)/i
    const totals = {
      registers: registersForDept.length,
      total: registersForDept.reduce((sum, item) => sum + item.total, 0),
      open: registersForDept.reduce((sum, item) => sum + item.open, 0),
      overdue: registersForDept.reduce((sum, item) => sum + item.overdue, 0),
      dueSoon: registersForDept.reduce((sum, item) => sum + item.dueSoon, 0),
      pending: allRecords.filter((record) => scopeTypes.has(record.type) && pendingStatuses.test(record.status)).length,
    }
    const deptActivity = activity.filter((entry) => {
      if (entry.entityType === 'auth' || entry.entityType === 'user' || entry.entityType === 'whatsapp' || !entry.entityType) return true
      return scopeTypes.has(entry.entityType)
    }).slice(0, 12)
    return { id: departmentId, label: meta.label, description: meta.description, totals, registers: registersForDept, activity: deptActivity }
  })
  return {
    generatedAt: new Date().toISOString(),
    actor: { name: context.name, actorId: context.actorId, role: context.role, roleLabel: context.roleLabel, department: context.department, departmentLabel: context.departmentLabel },
    scopeProjectIds: context.projectIds, scope: context.projectId,
    departments: scopes,
    whatsapp: whatsappStatus(),
  }
}

function composeRecordMessage(record, intro = 'SANTRA notification') {
  const register = registerFor(record.type)
  const lines = [
    `*${intro}*`,
    `${register?.label ?? record.type} · ${record.code}`,
    record.name,
    `Status: ${record.status}`,
    `${register?.dateLabel ?? 'Due date'}: ${record.date}`,
    `${register?.ownerLabel ?? 'Owner'}: ${record.owner}`,
  ]
  const details = (register?.fields ?? [])
    .map((field) => ({ label: field.label, value: record.meta?.[field.key] }))
    .filter((item) => item.value !== undefined && item.value !== null && String(item.value).trim() !== '')
    .slice(0, 6)
    .map((item) => `${item.label}: ${item.value}`)
  if (details.length) lines.push(...details)
  if (record.type === 'permit' && (record.location || record.trade)) lines.push(`Work location / trade: ${[record.trade, record.location].filter(Boolean).join(' · ')}`)
  if (record.priority && record.priority !== 'Medium') lines.push(`Priority: ${record.priority}`)
  if (record.description) lines.push('', record.description.slice(0, 600))
  lines.push('', 'Open SANTRA to review the full record and audit history.')
  return lines.join('\n')
}

// ---------- WhatsApp inbound handling ----------

function registerEntriesForSubmission() {
  return Object.entries(registers).flatMap(([type, register]) => {
    const names = [register.label.toLowerCase(), type.replace(/_/g, ' '), type]
    return names.map((name) => ({ type, name }))
  }).sort((a, b) => b.name.length - a.name.length)
}

const SUBMISSION_ENTRIES = registerEntriesForSubmission()

function normalizeKey(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, '')
}

function parseWhatsAppSubmission(text) {
  const match = text.match(/^(?:create|log|raise|report|submit|add)\s+(?:a\s+|an\s+|new\s+)?([\s\S]+)$/i)
  if (!match) return null
  const rest = match[1].trim()
  const lower = rest.toLowerCase()
  const entry = SUBMISSION_ENTRIES.find((candidate) => lower.startsWith(candidate.name) && (rest.length === candidate.name.length || /[\s:|\-–—]/.test(rest[candidate.name.length])))
  if (!entry) return { matched: false, explicit: false }
  // "create observation: title | field=value" is the explicit command syntax; free sentences go to the agent when it is enabled.
  const explicit = /^\s*[:|]/.test(rest.slice(entry.name.length))
  let remainder = rest.slice(entry.name.length).replace(/^[\s:|\-–—]+/, '').trim()
  if (!remainder) return { matched: true, explicit, type: entry.type, name: '', meta: {}, extras: {} }
  const segments = remainder.split(/\s*[|\n;]\s*/).map((segment) => segment.trim()).filter(Boolean)
  const first = segments.shift() ?? ''
  const register = registerFor(entry.type)
  const meta = {}
  const extras = {}
  for (const segment of segments) {
    const pair = segment.match(/^([^=:]+)[=:]\s*(.+)$/)
    if (!pair) continue
    const rawKey = pair[1].trim()
    const value = pair[2].trim()
    const key = normalizeKey(rawKey)
    const field = (register?.fields ?? []).find((candidate) => normalizeKey(candidate.key) === key || normalizeKey(candidate.label) === key)
    if (field) {
      meta[field.key] = field.type === 'number' && Number.isFinite(Number(value)) ? Number(value) : value
      continue
    }
    if (['owner', 'date', 'duedate', 'priority', 'description', 'notes'].includes(key)) {
      extras[key === 'duedate' ? 'date' : key === 'notes' ? 'description' : key] = value
    }
  }
  return { matched: true, explicit, type: entry.type, name: first, meta, extras }
}

async function handleWhatsAppInbound(message) {
  const config = whatsappConfig()
  const phone = message.from
  const text = message.text.trim()
  let senderActorId = ''

  const replyToSender = async (body, meta = {}) => {
    const trimmed = body.length > 4090 ? `${body.slice(0, 4080)}…` : body
    try {
      const result = await sendWhatsAppText({ to: phone, body: trimmed })
      store.logWhatsAppMessage({
        waMessageId: result.messageId || `out-${randomUUID()}`, direction: 'outbound', phone, status: 'sent',
        detail: trimmed.slice(0, 500), recordId: meta.recordId ?? null, projectId: meta.projectId ?? '', actorId: senderActorId,
      })
    } catch (error) {
      store.logWhatsAppMessage({
        waMessageId: `failed-${randomUUID()}`, direction: 'outbound', phone, status: 'failed',
        detail: `${error.message} — ${trimmed.slice(0, 300)}`, recordId: meta.recordId ?? null, projectId: meta.projectId ?? '', actorId: senderActorId,
      })
    }
  }

  // Resolve the sender against authorized WhatsApp mappings or registered user phone numbers.
  const entry = config.authorized[phone]
  const mappedUser = entry ? null : store.getUserByPhone(phone)
  const identity = entry
    ? { actorId: entry.actorId, name: entry.name, role: entry.role, projects: entry.projects, projectId: entry.projectId, source: 'env' }
    : mappedUser && mappedUser.active
      ? { actorId: mappedUser.username, name: mappedUser.displayName, role: mappedUser.role, projects: mappedUser.projectIds, projectId: '', source: 'user' }
      : null
  const allProjects = store.listProjects()
  if (!identity || !ROLE_DEFINITIONS[identity.role]) {
    store.logActivity({ projectId: '', actorId: `whatsapp:${maskPhone(phone)}`, actorRole: 'unauthenticated', action: 'whatsapp_denied', entityType: 'whatsapp', entityId: message.id, detail: 'Sender is not an authorized WhatsApp user.' })
    await replyToSender('This WhatsApp number is not authorised to use SANTRA. Ask your Organization Admin to register your number and role before requesting project information.')
    return
  }
  const permittedProjects = getPermittedProjectIds(allProjects, identity.projects)
  if (!permittedProjects.length) {
    await replyToSender('Your SANTRA account has no project access. Contact your Organization Admin.')
    return
  }
  senderActorId = identity.actorId
  const previous = store.getWhatsAppSession(phone)
  let projectId = identity.projectId && permittedProjects.includes(identity.projectId)
    ? identity.projectId
    : previous?.projectId && permittedProjects.includes(previous.projectId)
      ? previous.projectId
      : permittedProjects[0]
  let project = store.getProject(projectId, permittedProjects)
  const projectName = project?.name ?? projectId
  store.setWhatsAppMessageProject(message.id, projectId)

  const allowedTypes = contextAllowedTypes(identity.role)
  const base = {
    actorId: identity.actorId, role: identity.role, projectId, projectIds: [projectId],
    allowedTypes, isAdmin: identity.role === 'org_admin' || identity.role === 'project_admin',
  }
  const agent = agentConfig()
  const firstName = String(identity.name).split(/\s+/)[0] || identity.name

  // "reset" / "new chat": forget the conversation and any waiting draft.
  if (RESET_PATTERN.test(text)) {
    store.clearWhatsAppTurns(phone)
    store.setWhatsAppSession(phone, { role: identity.role, projectId, focusType: '' })
    store.setWhatsAppPending(phone, null)
    await replyToSender(agent.enabled
      ? `Fresh start, ${firstName}. I'm Biggie, your SANTRA site-safety agent for ${projectName}. Ask me anything about permits, observations, incidents or your team, or tell me what happened on site and I'll log it for you.`
      : `Conversation cleared. Ask about a register (for example "Show observation register") or send "create <register>: <title> | field=value".`, { projectId })
    return
  }

  // Conversation memory: earlier turns are read before this message is added.
  const history = store.listWhatsAppTurns(phone, { limit: HISTORY_TURNS, sinceIso: new Date(Date.now() - HISTORY_WINDOW_MS).toISOString() })
    .map((turn) => ({ role: turn.role === 'assistant' ? 'assistant' : 'user', content: turn.content.slice(0, 700) }))
  store.addWhatsAppTurn(phone, 'user', text)
  const respond = async (body, meta = {}) => {
    await replyToSender(body, meta)
    store.addWhatsAppTurn(phone, 'assistant', body)
  }

  // A draft prepared by the agent is only saved when the sender replies YES (checked here, never by the model).
  const pending = pendingIsLive(previous?.pending) ? previous.pending : null
  if (previous?.pending && !pending) store.setWhatsAppPending(phone, null)
  // A step that is still waiting for its reason has nothing to confirm yet: the agent treats the text as the reason.
  if (pending && pending.kind !== 'awaiting_reason' && CONFIRM_PATTERN.test(text)) {
    store.setWhatsAppPending(phone, null)
    let outcome
    try {
      outcome = executePending({ pending, store, identity, permittedProjects, allowedTypes })
    } catch (error) {
      outcome = { ok: false, message: `That could not be saved: ${error.message}` }
    }
    if (outcome.ok) store.setWhatsAppSession(phone, { role: identity.role, projectId: pending.projectId, focusType: outcome.type ?? '' })
    await respond(outcome.message, { projectId: pending.projectId, recordId: outcome.recordId })
    return
  }
  if (pending && CANCEL_PATTERN.test(text)) {
    store.setWhatsAppPending(phone, null)
    store.logActivity({ projectId: pending.projectId, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_draft_cancelled', entityType: pending.type ?? 'whatsapp', entityId: message.id, detail: 'Draft cancelled on WhatsApp' })
    await respond('Cancelled — nothing was saved. What would you like to do next?', { projectId })
    return
  }

  // Project switching: "project PR-2026-014" or "switch project PR-2026-014"
  const switchMatch = text.match(/^(?:switch\s+)?project\s+#?([A-Z0-9]+(?:-[A-Z0-9]+)+)$/i)
  if (switchMatch) {
    const wanted = permittedProjects.find((id) => id.toLowerCase() === switchMatch[1].toLowerCase()) ?? switchMatch[1].toUpperCase()
    if (!permittedProjects.includes(wanted)) {
      await respond(`Project ${wanted} is not assigned to your SANTRA account. Your permitted projects: ${permittedProjects.join(', ')}.`, { projectId })
      return
    }
    projectId = wanted
    project = store.getProject(projectId, permittedProjects)
    store.setWhatsAppSession(phone, { role: identity.role, projectId, focusType: '' })
    store.logActivity({ projectId, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_project_switch', entityType: 'whatsapp', entityId: message.id, detail: `Switched WhatsApp context to ${wanted}` })
    await respond(`SANTRA context switched to ${project?.name ?? projectId} (${projectId}). ${agent.enabled ? 'What would you like to check or log?' : 'Ask about your registers or send "create <register>: <title> | field=value".'}`, { projectId })
    return
  }

  // Register submission: "create <register>: <title> | field=value | ...". With the agent on, only the explicit
  // colon/pipe syntax is handled here; free sentences such as "log an observation about…" go to the agent.
  const submission = parseWhatsAppSubmission(text)
  if (submission && (!agent.enabled || submission.explicit)) {
    if (!submission.matched || !submission.type) {
      const createTypes = allowedCreateTypes(identity.role)
      const labels = (createTypes === '*' ? Object.keys(registers) : createTypes).map((type) => registers[type]?.label ?? type).slice(0, 18)
      await respond(`I could not identify that register. Registers you can create include: ${labels.join(', ')}.\n\nFormat: create <register>: <title> | field=value | field=value`, { projectId })
      return
    }
    const register = registerFor(submission.type)
    if (!canCreateRecord(identity.role, submission.type) || !contextCanView(allowedTypes, submission.type)) {
      await respond(`Your role (${roleDefinition(identity.role).label}) is not permitted to create ${register.label} records.`, { projectId })
      store.logActivity({ projectId, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_create_denied', entityType: submission.type, detail: `Denied creating ${register.label} via WhatsApp` })
      return
    }
    const today = siteDay()
    const body = {
      module: register.module, type: submission.type, name: submission.name, owner: submission.extras.owner || identity.name,
      status: register.initialStatus, date: submission.extras.date || today, priority: submission.extras.priority || 'Medium',
      description: submission.extras.description || `Submitted via WhatsApp by ${identity.name}`, meta: submission.meta,
    }
    const issues = validateRecord(body)
    if (issues.length) {
      const usage = (register.fields ?? []).filter((field) => field.required).map((field) => `${field.key}=<${field.label}>`).join(' | ')
      await respond(`${register.label} was not created — please correct:\n${issues.map((issue) => `• ${issue}`).join('\n')}\n\nExample: create ${register.label.toLowerCase()}: <title>${usage ? ` | ${usage}` : ''}`, { projectId })
      return
    }
    try {
      const record = store.createRecord(body, { projectId })
      store.logActivity({ projectId, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_record_created', entityType: record.type, entityId: record.id, detail: `${record.code} · ${record.name} (via WhatsApp)` })
      store.setWhatsAppSession(phone, { role: identity.role, projectId, focusType: record.type })
      await respond(`${register.label} created successfully.\n\n• Reference: ${record.code}\n• Title: ${record.name}\n• Status: ${record.status}\n• ${register.dateLabel}: ${record.date}\n• ${register.ownerLabel}: ${record.owner}\n\nSaved in ${projectName} by ${identity.name}. Open SANTRA to attach evidence and run the workflow.`, { projectId, recordId: record.id })
    } catch (error) {
      await respond(`The ${register.label} could not be created: ${error.message}`, { projectId })
    }
    return
  }

  // Agentic conversation: the model plans, calls permission-scoped tools and answers in the sender's language.
  if (agent.enabled) {
    const keepTyping = setInterval(() => { void sendWhatsAppTyping(message.id) }, 20_000)
    let outcome = null
    try {
      outcome = await runWhatsAppAgent({ store, identity, text, projectId, permittedProjects, allowedTypes, scopedDashboard, history, pending, config: agent, loadDocuments: (targetProjectId) => loadBiggieDocuments(store, targetProjectId, identity.role) })
    } catch (error) {
      console.error('[whatsapp-agent] turn failed:', error)
      outcome = null
    } finally {
      clearInterval(keepTyping)
    }
    if (outcome && !outcome.rejected) {
      const nextProject = outcome.state.projectId
      store.setWhatsAppSession(phone, { role: identity.role, projectId: nextProject, focusType: '' })
      store.setWhatsAppPending(phone, outcome.state.pending ?? null)
      if (nextProject !== projectId) {
        store.setWhatsAppMessageProject(message.id, nextProject)
        store.logActivity({ projectId: nextProject, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_project_switch', entityType: 'whatsapp', entityId: message.id, detail: `Agent switched WhatsApp context to ${nextProject}` })
      }
      const tools = [...new Set(outcome.toolsUsed)]
      store.logActivity({ projectId: nextProject, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_agent_reply', entityType: 'whatsapp', entityId: message.id, detail: `${outcome.provider}/${outcome.model}${tools.length ? ` · ${tools.join(', ')}` : ''} · ${text.slice(0, 140)}` })
      await respond(outcome.reply, { projectId: nextProject })
      return
    }
    // No model answered in time (or its answer failed the grounding check): fall back to the rule-based reply below.
  }

  // Rule-based question answering grounded in authorized records for the selected project.
  const detectedFocus = detectRegisterFocus(text)
  let focusType = detectedFocus
  if (focusType && !contextCanView(allowedTypes, focusType)) {
    const label = registerFor(focusType)?.label ?? focusType
    await respond(`Your role (${roleDefinition(identity.role).label}) is not authorised to view ${label} records. Ask your Organization Admin if you need access.`, { projectId })
    store.logActivity({ projectId, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_access_denied', entityType: focusType, entityId: message.id, detail: `Denied WhatsApp query for ${label}` })
    return
  }
  if (!focusType && previous?.focusType && contextCanView(allowedTypes, previous.focusType) && text.length <= 120 && /\b(show|list|what|which|how many|count|open|closed|overdue|pending|status|details?)\b/i.test(text)) {
    focusType = previous.focusType
  }
  const records = store.listRecords({ projectIds: [projectId], limit: 500 }).records.filter((record) => contextCanView(allowedTypes, record.type))
  const documents = await loadBiggieDocuments(store, projectId, identity.role)
  const dashboard = scopedDashboard(store.getDashboard([projectId]), records, base)
  // The same role rules as the web chat: what this person may see and raise, and their role in each workflow.
  const result = generateAiReply({
    message: text, language: 'auto', dashboard, records, documents, projectName, focusType, role: identity.role,
    roleLabel: roleDefinition(identity.role).label, personName: identity.name ?? '', ownerName: identity.name || roleDefinition(identity.role).label,
    canView: (type) => contextCanView(allowedTypes, type), canCreate: (type) => canCreateRecord(identity.role, type),
  })
  const nextFocus = result.meta?.focusType || focusType || ''
  store.setWhatsAppSession(phone, { role: identity.role, projectId, focusType: nextFocus })
  const prefix = `SANTRA · ${projectName} · ${identity.name}\n\n`
  // Without the agent there is no YES step on WhatsApp, so a draft is not offered here: the sender gets the one-line
  // command that saves the record instead (handled above, with the same checks as the web form).
  const draftType = result.meta?.proposal?.payload?.type ?? (result.meta?.context?.intent === 'draft' ? result.meta.context.draft?.type : null)
  if (draftType && registerFor(draftType)) {
    const label = registerFor(draftType).label
    await respond(`${prefix}To log a ${label} from WhatsApp, send the details in one message, like this:\ncreate ${label.toLowerCase()}: <what happened, and where> | priority=High\n\nIt is saved when you send that line.`, { projectId })
    return
  }
  store.logActivity({ projectId, actorId: identity.actorId, actorRole: identity.role, action: 'whatsapp_query', entityType: nextFocus || 'whatsapp', entityId: message.id, detail: text.slice(0, 180) })
  await respond(`${prefix}${result.content}`, { projectId })
}

function contextAllowedTypes(role) {
  const policy = allowedTypesForRoleCache[role]
  return policy ?? '*'
}
function contextCanView(allowed, type) {
  return allowed === '*' || allowed.includes(type)
}
function allowedCreateTypes(role) {
  return createTypesForRoleCache[role] ?? []
}

function buildOverview(context) {
  const projectIds = context.projectIds
  const activeId = context.projectId === 'all' ? projectIds[0] : context.projectId
  const project = store.getProject(activeId, projectIds)
  const gate = store.getGateData(context.projectIds, context.projectId)
  const all = store.listRecords({ projectIds, limit: 500 }).records.filter((record) => recordVisible(context, record))
  const zoneFor = (record) => {
    const text = `${record.location} ${record.name}`.toLowerCase()
    if (text.includes('zone a') || text.includes('deck') || text.includes('roof') || text.includes('control')) return 'zone-a'
    if (text.includes('zone b') || text.includes('pier') || text.includes('laydown') || text.includes('gate 2')) return 'zone-b'
    if (text.includes('zone c') || text.includes('shaft') || text.includes('tunnel') || text.includes('drive') || text.includes('sump')) return 'zone-c'
    if (text.includes('zone d') || text.includes('store') || text.includes('waste') || text.includes('workshop')) return 'zone-d'
    return 'zone-e'
  }
  const layerTypes = new Set(['permit', 'observation', 'incident', 'equipment', 'inspection', 'lifting', 'emergency'])
  // Markers need a mapped zone; a workspace without a site layout has none.
  const markers = !store.sampleZones.length ? [] : all.filter((record) => layerTypes.has(record.type) && ['Open', 'Expiring', 'Pending', 'In progress', 'Under review', 'Due inspection', 'Action required', 'Low stock', 'Pending approval', 'Active', 'Approved'].includes(record.status))
    .map((record, index) => {
      const zoneId = zoneFor(record)
      const zone = store.sampleZones.find((item) => item.id === zoneId)
      const seed = [...record.id].reduce((sum, char) => sum + char.charCodeAt(0), 0)
      return {
        id: record.id, code: record.code, name: record.name, type: record.type, status: record.status, priority: record.priority,
        zoneId, x: Math.round(zone.x + 6 + (seed % Math.max(1, zone.w - 12))), y: Math.round(zone.y + 8 + ((seed * 7) % Math.max(1, zone.h - 16))),
        location: record.location, module: record.module,
      }
    })
  const zones = store.sampleZones.map((zone) => ({
    ...zone,
    permits: all.filter((r) => r.type === 'permit' && ['Active', 'Approved', 'Expiring', 'Pending approval'].includes(r.status) && zoneFor(r) === zone.id).length,
    observations: all.filter((r) => r.type === 'observation' && r.status !== 'Closed' && zoneFor(r) === zone.id).length,
    incidents: all.filter((r) => r.type === 'incident' && r.status !== 'Closed' && zoneFor(r) === zone.id).length,
    workforce: Math.round(gate.stats.insideWorkers * (zone.id === 'zone-a' ? 0.3 : zone.id === 'zone-b' ? 0.35 : zone.id === 'zone-c' ? 0.2 : zone.id === 'zone-d' ? 0.1 : 0.05)),
  }))
  return {
    project, projectId: activeId, generatedAt: new Date().toISOString(), zones,
    gates: gate.gateLocations.map((location) => ({ ...location, status: location.status })),
    emergencyPoints: store.sampleEmergencyPoints, fireEquipment: store.sampleFireEquipment, markers,
    counts: {
      permits: all.filter((r) => r.type === 'permit' && ['Active', 'Approved', 'Expiring', 'Pending approval'].includes(r.status)).length,
      observations: all.filter((r) => r.type === 'observation' && r.status !== 'Closed').length,
      incidents: all.filter((r) => r.type === 'incident' && r.status !== 'Closed').length,
      equipment: all.filter((r) => r.type === 'equipment').length,
      workforce: gate.stats.insideWorkers, visitors: gate.stats.insideVisitors,
    },
  }
}

// ---------- WhatsApp webhook ----------
// Meta gets its 200 straight away (it retries slow webhooks); replies are produced in the background,
// one message at a time per sender so a conversation is answered in order.
const whatsappQueues = new Map()
let whatsappInFlight = 0

function queueWhatsAppInbound(message) {
  whatsappInFlight += 1
  const previous = whatsappQueues.get(message.from) ?? Promise.resolve()
  const next = previous
    .then(() => handleWhatsAppInbound(message))
    .catch((error) => {
      console.error('WhatsApp inbound handling failed:', error)
      store.logActivity({ actorId: 'whatsapp-webhook', actorRole: 'system', action: 'whatsapp_inbound_failed', entityType: 'whatsapp', entityId: message.id, detail: String(error?.message ?? error).slice(0, 300) })
    })
    .finally(() => {
      whatsappInFlight -= 1
      if (whatsappQueues.get(message.from) === next) whatsappQueues.delete(message.from)
    })
  whatsappQueues.set(message.from, next)
}

async function handleWhatsAppWebhook(request, response, url) {
  const config = whatsappConfig()
  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode') ?? ''
    const token = url.searchParams.get('hub.verify_token') ?? ''
    const challenge = url.searchParams.get('hub.challenge') ?? ''
    if (!config.verifyToken) { send(response, 503, { error: 'WHATSAPP_VERIFY_TOKEN is not configured on the API server.', code: 'WHATSAPP_VERIFY_TOKEN_MISSING' }); return }
    if (mode === 'subscribe' && token === config.verifyToken && challenge) { sendText(response, 200, challenge); return }
    send(response, 403, { error: 'Webhook verification failed.' })
    return
  }
  if (request.method !== 'POST') { send(response, 405, { error: 'Method not allowed.' }); return }
  const raw = await readRawBody(request)
  const verification = verifyWhatsAppSignature(raw, request.headers['x-hub-signature-256'])
  if (!verification.ok) {
    const missingSecret = !config.appSecret
    store.logActivity({ actorId: 'whatsapp-webhook', actorRole: 'system', action: 'whatsapp_webhook_rejected', entityType: 'whatsapp', detail: verification.reason })
    send(response, missingSecret ? 503 : 401, { error: verification.reason, code: missingSecret ? 'WHATSAPP_APP_SECRET_MISSING' : 'WHATSAPP_SIGNATURE_INVALID' })
    return
  }
  let payload
  try { payload = JSON.parse(raw.toString('utf8')) } catch { send(response, 400, { error: 'Webhook body must be valid JSON.' }); return }
  const inbound = parseInboundPayload(payload)
  let processed = 0
  let duplicates = 0
  for (const message of inbound) {
    if (!message.from) continue
    if (store.hasWhatsAppMessage(message.id)) { duplicates += 1; continue }
    const inserted = store.logWhatsAppMessage({ waMessageId: message.id, direction: 'inbound', phone: message.from, status: 'received', detail: message.text.slice(0, 500), projectId: '' })
    if (!inserted) { duplicates += 1; continue }
    processed += 1
    void sendWhatsAppTyping(message.id)
    queueWhatsAppInbound(message)
  }
  send(response, 200, { received: true, processed, duplicates })
}

/** Public callback URL written by scripts/dev-all.mjs while a Cloudflare quick tunnel is running. */
function readTunnelWebhookUrl() {
  try {
    const info = JSON.parse(readFileSync(tunnelInfoPath, 'utf8'))
    if (typeof info?.url !== 'string' || !/^https:\/\/[a-z0-9.-]+$/i.test(info.url)) return null
    if (Number.isInteger(info.pid)) {
      try { process.kill(info.pid, 0) } catch { return null }
    }
    return `${info.url}/api/whatsapp/webhook`
  } catch {
    return null
  }
}

// Meta's free tier: 1,000 delivered service messages (replies inside the 24-hour window) per business number per month,
// since 1 October 2026. Without a payment method Meta stops delivering replies after that instead of billing.
const FREE_SERVICE_MESSAGES_PER_MONTH = 1000

/** Replies sent this calendar month (this PC's time zone) against Meta's monthly free tier. */
function whatsappFreeTier(now = new Date()) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const used = store.countWhatsAppOutbound(monthStart.toISOString())
  return {
    used,
    limit: FREE_SERVICE_MESSAGES_PER_MONTH,
    remaining: Math.max(0, FREE_SERVICE_MESSAGES_PER_MONTH - used),
    resetsOn: `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`,
  }
}

let whatsappHealthCache = null

/**
 * Live check of the Meta setup: is the access token still accepted, which number sends, and which callback URL
 * Meta delivers messages to. Cached for five minutes; a forced refresh is allowed every 30 seconds.
 */
async function whatsappHealth(force = false) {
  const config = whatsappConfig()
  if (!config.token || !config.phoneNumberId) {
    return { state: 'unconfigured', message: 'WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are not set in .env.', checkedAt: new Date().toISOString() }
  }
  const age = whatsappHealthCache ? Date.now() - whatsappHealthCache.at : Infinity
  if (age < (force ? 30_000 : 5 * 60_000)) return whatsappHealthCache.value
  let value
  try {
    const lookup = await fetch(`${config.apiBaseUrl}/${config.graphVersion}/${encodeURIComponent(config.phoneNumberId)}?fields=display_phone_number,verified_name,webhook_configuration`, {
      headers: { Authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(10_000),
    })
    const data = await lookup.json().catch(() => ({}))
    if (lookup.ok && !data?.error) {
      const digits = String(data.display_phone_number ?? '').replace(/\D/g, '')
      const hooks = data.webhook_configuration ?? {}
      const deliveringTo = hooks.phone_number || hooks.whatsapp_business_account || hooks.application || null
      value = {
        state: 'ok',
        number: digits ? `+${digits}` : null,
        name: typeof data.verified_name === 'string' ? data.verified_name : null,
        // Meta's free test numbers are +1 555 numbers; they can only message up to five verified recipients.
        testNumber: digits.startsWith('1555'),
        deliveringTo: typeof deliveringTo === 'string' ? deliveringTo : null,
      }
    } else {
      const code = Number(data?.error?.code)
      value = {
        state: code === 190 || lookup.status === 401 ? 'token_invalid' : 'error',
        message: String(data?.error?.message ?? `Meta answered HTTP ${lookup.status}`).slice(0, 300),
      }
    }
  } catch (error) {
    value = { state: 'unreachable', message: `Could not reach Meta: ${error.message}` }
  }
  value.checkedAt = new Date().toISOString()
  whatsappHealthCache = { at: Date.now(), value }
  return value
}

const server = createServer(async (request, response) => {
  let url
  try {
    url = new URL(request.url ?? '/', 'http://localhost')
  } catch {
    send(response, 400, { error: 'Invalid request URL.' })
    return
  }
  if (!url.pathname.startsWith('/api/')) {
    if (/^\/verify(\/|$)/i.test(url.pathname)) response.setHeader('x-robots-tag', 'noindex, nofollow, noarchive')
    if (staticApp?.(request, response, url)) return
    send(response, 404, { error: staticApp ? 'Not found.' : 'API route not found.' })
    return
  }
  try {
    if (request.method === 'GET' && url.pathname === '/api/health') {
      send(response, 200, { status: 'ok', database: 'sqlite', dataset: store.getDashboard().dataset, version: '2.0', time: new Date().toISOString() })
      return
    }

    // ---------- Public auth routes ----------
    // Sign in (username or email, with short lock-outs), forgot password and account activation.
    if (await authRoutes.handlePublic(request, response, url)) return
    if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
      const token = extractSessionToken(request)
      if (token) store.deleteSession(token)
      send(response, 200, { ok: true }, { 'set-cookie': sessionCookie('', 0, isHttpsRequest(request)) })
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/auth/me') {
      const token = extractSessionToken(request)
      const user = token ? store.getSessionUser(token) : null
      send(response, 200, { user: user ? publicUser(user) : null, authMode: user ? 'session' : (authRequired ? 'anonymous' : 'dev-fallback'), authRequired })
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/auth/demo-accounts') {
      const accounts = demoCredentialsVisible
        ? DEMO_USERS.map((demo) => ({
          username: demo.username, displayName: demo.displayName, department: demo.department,
          departmentLabel: departmentDefinition(demo.department).label, role: demo.role, roleLabel: roleDefinition(demo.role).label,
          projects: demo.projects, password: DEMO_PASSWORD,
        }))
        : []
      send(response, 200, { accounts, visible: demoCredentialsVisible, signIn: demoCredentialsVisible && demoSignIn })
      return
    }

    // ---------- WhatsApp webhook (verified by Meta verify token / HMAC signature) ----------
    if (url.pathname === '/api/whatsapp/webhook') {
      await handleWhatsAppWebhook(request, response, url)
      return
    }

    // ---------- Public ID card check (anyone who scans a card's QR; rate limited) ----------
    if (await handlePublicIdCardRoutes(request, response, url, store)) return

    // ---------- Session / dev-fallback request context ----------
    const sessionToken = extractSessionToken(request)
    const sessionUser = sessionToken ? store.getSessionUser(sessionToken) : null
    if (authRequired && !sessionUser) {
      send(response, 401, { error: 'Sign in to continue.', code: 'AUTH_REQUIRED' })
      return
    }
    const projects = store.listProjects()
    const pathname = url.pathname
    const context = sessionUser
      ? resolveUserContext(request, projects, sessionUser)
      : resolveRequestContext(request, projects, configuredRole)
    // Site access codes (organization admin) and the first-time guide (server/auth-routes.mjs).
    if (await authRoutes.handleSignedIn(request, response, url, context, sessionUser)) return
    if (await handleIdCardRoutes(request, response, url, context, store)) return

    if (request.method === 'GET' && pathname === '/api/projects') {
      send(response, 200, { projects: store.listProjects(context.permittedProjectIds) })
      return
    }
    if (request.method === 'GET' && pathname === '/api/context') {
      send(response, 200, {
        actorId: context.actorId, role: context.role, projectId: context.projectId,
        projects: store.listProjects(context.permittedProjectIds),
        hasMonthlyReports: canSeeMonthlyReports(context) && store.listMonthlyReports(context.permittedProjectIds).length > 0,
        user: sessionUser ? publicUser(sessionUser) : null,
        authMode: context.authMode, authRequired,
        name: context.name, roleLabel: context.roleLabel, department: context.department, departmentLabel: context.departmentLabel,
        isAdmin: context.isAdmin, allowedTypes: context.allowedTypes, createTypes: context.createTypes,
        departments: context.departments, canUseGate: context.canUseGate, canSendWhatsApp: context.canSendWhatsApp, canManageUsers: context.canManageUsers,
        ...capabilitiesForRole(context.role), capabilities: capabilitiesForRole(context.role),
      })
      return
    }
    if (request.method === 'GET' && pathname === '/api/registers') {
      send(response, 200, { registers })
      return
    }
    if (request.method === 'GET' && pathname === '/api/roles') {
      send(response, 200, { roles: getRoleCatalog() })
      return
    }
    if (request.method === 'GET' && pathname === '/api/departments') {
      send(response, 200, {
        departments: getDepartmentCatalog().map((department) => ({ ...department, accessible: canAccessDepartment(context.role, department.id) })),
        myDepartments: context.departments,
      })
      return
    }
    if (request.method === 'GET' && pathname === '/api/departments/summary') {
      send(response, 200, departmentSummary(context, (url.searchParams.get('department') ?? '').trim()))
      return
    }
    if (request.method === 'GET' && pathname === '/api/users') {
      if (!canManageUsers(context.role)) { send(response, 403, { error: 'Only the organization admin can manage users.' }); return }
      send(response, 200, { users: store.listUsers().map(publicUserRecord), email: authRoutes.mailStatus() })
      return
    }
    if (request.method === 'POST' && pathname === '/api/users') {
      if (!canManageUsers(context.role)) { send(response, 403, { error: 'Only the organization admin can manage users.' }); return }
      const body = await readJson(request)
      const username = typeof body.username === 'string' ? body.username.trim() : ''
      const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
      if (!username || !displayName) { send(response, 400, { error: 'Username and display name are required.' }); return }
      const role = typeof body.role === 'string' ? body.role.trim() : ''
      if (!ROLE_DEFINITIONS[role]) { send(response, 400, { error: `role must be one of: ${Object.keys(ROLE_DEFINITIONS).join(', ')}.` }); return }
      const department = typeof body.department === 'string' && body.department.trim() ? body.department.trim() : roleDefinition(role).department
      if (!DEPARTMENTS[department]) { send(response, 400, { error: `department must be one of: ${Object.keys(DEPARTMENTS).join(', ')}.` }); return }
      const phoneRaw = typeof body.phone === 'string' ? body.phone.trim() : ''
      const phone = phoneRaw ? normalizePhoneNumber(phoneRaw) : ''
      if (phoneRaw && !phone) { send(response, 400, { error: 'Phone must contain 8–15 digits including country code.' }); return }
      if (phone && store.getUserByPhone(phone)) { send(response, 409, { error: 'That phone number is already linked to another user.' }); return }
      const projectIds = normalizeUserProjects(body.projectIds, projects)
      const email = authRoutes.userEmailFromBody(body)
      const passwordIssue = passwordProblem(body.password)
      if (passwordIssue) { send(response, 400, { error: passwordIssue }); return }
      try {
        let user = store.createUser({
          username, displayName, department, role, password: typeof body.password === 'string' ? body.password : '',
          phone, projectIds, active: body.active === undefined ? true : Boolean(body.active),
        })
        if (email) user = store.setUserEmail(user.id, email)
        store.logActivity({ actorId: context.actorId, actorRole: context.role, action: 'user_created', entityType: 'user', entityId: user.id, detail: `${user.displayName} (${user.username}) · ${roleDefinition(role).label} · ${departmentDefinition(department).label}` })
        send(response, 201, { user: publicUserRecord(user) })
      } catch (error) {
        if (error.status) { send(response, error.status, { error: error.message }); return }
        throw error
      }
      return
    }
    const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/)
    if (userMatch && request.method === 'PATCH') {
      if (!canManageUsers(context.role)) { send(response, 403, { error: 'Only the organization admin can manage users.' }); return }
      const id = decodeId(userMatch[1])
      const existing = store.getUser(id)
      if (!existing) { send(response, 404, { error: 'User not found.' }); return }
      const body = await readJson(request)
      const patch = {}
      if (body.displayName !== undefined) {
        const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
        if (!displayName) { send(response, 400, { error: 'Display name cannot be empty.' }); return }
        patch.displayName = displayName
      }
      if (body.role !== undefined) {
        const role = typeof body.role === 'string' ? body.role.trim() : ''
        if (!ROLE_DEFINITIONS[role]) { send(response, 400, { error: `role must be one of: ${Object.keys(ROLE_DEFINITIONS).join(', ')}.` }); return }
        patch.role = role
        if (body.department === undefined) patch.department = roleDefinition(role).department
      }
      if (body.department !== undefined) {
        const department = typeof body.department === 'string' ? body.department.trim() : ''
        if (!DEPARTMENTS[department]) { send(response, 400, { error: `department must be one of: ${Object.keys(DEPARTMENTS).join(', ')}.` }); return }
        patch.department = department
      }
      if (body.phone !== undefined) {
        const phoneRaw = typeof body.phone === 'string' ? body.phone.trim() : ''
        const phone = phoneRaw ? normalizePhoneNumber(phoneRaw) : ''
        if (phoneRaw && !phone) { send(response, 400, { error: 'Phone must contain 8–15 digits including country code.' }); return }
        if (phone) {
          const owner = store.getUserByPhone(phone)
          if (owner && owner.id !== id) { send(response, 409, { error: 'That phone number is already linked to another user.' }); return }
        }
        patch.phone = phone
      }
      if (body.projectIds !== undefined) patch.projectIds = normalizeUserProjects(body.projectIds, projects)
      if (body.active !== undefined) {
        if (id === context.userId && !body.active) { send(response, 400, { error: 'You cannot deactivate your own account.' }); return }
        patch.active = Boolean(body.active)
      }
      if (body.password !== undefined) {
        const passwordIssue = passwordProblem(body.password)
        if (passwordIssue) { send(response, 400, { error: passwordIssue }); return }
        patch.password = body.password
      }
      const email = authRoutes.userEmailFromBody(body, { userId: id })
      let updated = store.updateUser(id, patch)
      if (email !== undefined && email !== updated.email) updated = store.setUserEmail(id, email)
      store.logActivity({
        actorId: context.actorId, actorRole: context.role, action: 'user_updated', entityType: 'user', entityId: id,
        detail: patch.password ? `${updated.displayName} updated (password reset)` : `${updated.displayName} updated · ${roleDefinition(updated.role).label}`,
      })
      send(response, 200, { user: publicUserRecord(updated) })
      return
    }
    if (request.method === 'GET' && pathname === '/api/dashboard') {
      const dashboard = store.getDashboard(context.projectIds)
      const records = store.listRecords({ projectIds: context.projectIds, limit: 1000 }).records.filter((record) => recordVisible(context, record))
      send(response, 200, scopedDashboard(dashboard, records, context))
      return
    }
    if (request.method === 'GET' && pathname === '/api/monthly-reports') {
      if (!canSeeMonthlyReports(context)) {
        send(response, 403, { error: 'Your role does not include safety performance reports.' })
        return
      }
      send(response, 200, { reports: store.listMonthlyReports(context.projectIds), workspace: store.getWorkspaceInfo() })
      return
    }
    if (request.method === 'GET' && pathname === '/api/overview') {
      send(response, 200, buildOverview(context))
      return
    }

    // ---------- WhatsApp Centre ----------
    if (request.method === 'GET' && pathname === '/api/whatsapp/status') {
      const config = whatsappConfig()
      send(response, 200, {
        ...whatsappStatus(),
        webhookPath: '/api/whatsapp/webhook',
        apiBaseUrl: config.apiBaseUrl,
        canSend: canSendWhatsApp(context.role),
        registeredPhoneUsers: store.listUsers().filter((user) => user.phone).length,
        agent: agentStatus(),
        pendingReplies: whatsappInFlight,
        webhookPort: webhookPort || null,
        publicWebhookUrl: readTunnelWebhookUrl(),
        messages: store.listWhatsAppMessages(100, context.permittedProjectIds, { actorId: context.actorId, isAdmin: context.isAdmin }),
      })
      return
    }
    if (request.method === 'GET' && pathname === '/api/whatsapp/health') {
      send(response, 200, {
        meta: await whatsappHealth(url.searchParams.get('refresh') === '1'),
        freeTier: whatsappFreeTier(),
        publicWebhookUrl: readTunnelWebhookUrl(),
      })
      return
    }
    if (request.method === 'POST' && pathname === '/api/whatsapp/send') {
      if (!canSendWhatsApp(context.role)) { send(response, 403, { error: 'Your role is not permitted to send WhatsApp notifications.' }); return }
      const body = await readJson(request)
      const phone = normalizePhone(typeof body.to === 'string' ? body.to : '')
      if (!phone) { send(response, 400, { error: 'Enter a valid WhatsApp number with country code (8–15 digits).' }); return }
      const recordId = typeof body.recordId === 'string' && body.recordId.trim() ? body.recordId.trim() : null
      let record = null
      let text = typeof body.message === 'string' ? body.message.trim() : ''
      if (recordId) {
        record = store.getRecord(recordId, context.projectIds)
        if (!record) { send(response, 404, { error: 'Record not found in the selected project scope.' }); return }
        if (!recordVisible(context, record)) { send(response, 403, { error: 'Your role is not permitted to share this record.' }); return }
        const intro = typeof body.intro === 'string' && body.intro.trim() ? body.intro.trim().slice(0, 80) : 'SANTRA notification'
        text = composeRecordMessage(record, intro)
      }
      if (!text) { send(response, 400, { error: 'Provide a message or select a record to share.' }); return }
      if (text.length > 4096) { send(response, 400, { error: 'WhatsApp text messages must be 4096 characters or fewer.' }); return }
      const logProject = record?.projectId ?? (context.projectId === 'all' ? '' : context.projectId)
      try {
        const result = await sendWhatsAppText({ to: phone, body: text })
        store.logWhatsAppMessage({ waMessageId: result.messageId || `out-${randomUUID()}`, direction: 'outbound', phone, recordId: record?.id ?? null, status: 'sent', detail: text.slice(0, 500), projectId: logProject, actorId: context.actorId })
        store.logActivity({ projectId: logProject, actorId: context.actorId, actorRole: context.role, action: 'whatsapp_sent', entityType: record?.type ?? 'whatsapp', entityId: record?.id ?? '', detail: `WhatsApp sent to ${maskPhone(phone)}${record ? ` for ${record.code}` : ''}` })
        send(response, 200, { ok: true, messageId: result.messageId, to: phone, recordId: record?.id ?? null, preview: text })
      } catch (error) {
        store.logWhatsAppMessage({ waMessageId: `failed-${randomUUID()}`, direction: 'outbound', phone, recordId: record?.id ?? null, status: 'failed', detail: `${error.message} — ${text.slice(0, 300)}`, projectId: logProject, actorId: context.actorId })
        store.logActivity({ projectId: logProject, actorId: context.actorId, actorRole: context.role, action: 'whatsapp_send_failed', entityType: record?.type ?? 'whatsapp', entityId: record?.id ?? '', detail: `${maskPhone(phone)}: ${error.message}` })
        if (error.status) { send(response, error.status, { error: error.message, code: error.code, missing: error.missing }); return }
        throw error
      }
      return
    }
    // Permit to Work documents, e-signatures and company checklists (server/permit-routes.mjs).
    if (isPermitRoute(pathname) && await handlePermitRequest({ request, response, pathname, context, store, send, readJson })) return
    if (request.method === 'GET' && (pathname === '/api/records' || pathname === '/api/search')) {
      const limit = Number(url.searchParams.get('limit') ?? 100)
      const offset = Number(url.searchParams.get('offset') ?? 0)
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
        send(response, 400, { error: 'limit must be 1–100 and offset must be a non-negative integer.' })
        return
      }
      const module = url.searchParams.get('module') ?? undefined
      if (module && !allowedModules.has(module)) { send(response, 400, { error: 'module is not supported.' }); return }
      const type = url.searchParams.get('type') ?? undefined
      if (type && !allowedTypes.has(type)) { send(response, 400, { error: 'type is not supported.' }); return }
      const types = url.searchParams.get('types')?.split(',').map((item) => item.trim()).filter(Boolean)
      if (types?.some((item) => !allowedTypes.has(item))) { send(response, 400, { error: 'type is not supported.' }); return }
      const sort = ['updated', 'due', 'name', 'priority'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'updated'
      // Department / role visibility: non-admin roles only receive registers their role may view.
      const allowed = typesForContext(context)
      if (type && allowed && !allowed.includes(type)) { send(response, 403, { error: 'Your role is not permitted to view this record type.' }); return }
      let effectiveTypes = types
      if (allowed) {
        if (effectiveTypes?.length) {
          effectiveTypes = effectiveTypes.filter((item) => allowed.includes(item))
          if (!effectiveTypes.length) { send(response, 403, { error: 'Your role is not permitted to view the requested record types.' }); return }
        } else if (!type) {
          effectiveTypes = module ? allowed.filter((item) => registers[item]?.module === module) : allowed
          if (!effectiveTypes.length) { send(response, 200, { records: [], total: 0, limit, offset }); return }
        }
      }
      const result = store.listRecords({
        module, type, types: effectiveTypes, query: url.searchParams.get('q')?.trim() ?? '', status: url.searchParams.get('status') ?? undefined,
        priority: url.searchParams.get('priority') ?? undefined, projectIds: context.projectIds, limit, offset, sort,
      })
      send(response, 200, { ...result, records: withWorkflowActions(result.records, context) })
      return
    }
    if (request.method === 'POST' && pathname === '/api/records') {
      if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before creating a record.' }); return }
      const body = await readJson(request)
      const issues = validateRecord(body)
      if (issues.length) { send(response, 400, { error: 'Record validation failed.', details: issues }); return }
      if (!canCreateRecord(context.role, body.type)) { send(response, 403, { error: 'Your configured role is not permitted to create this record type.' }); return }
      try {
        send(response, 201, { record: store.createRecord(body, { projectId: context.projectId }) })
      } catch (error) {
        if (isUniqueError(error)) { send(response, 409, { error: error.status === 409 ? error.message : 'A record with that reference already exists in this project.' }); return }
        throw error
      }
      return
    }
    const recordMatch = pathname.match(/^\/api\/records\/([^/]+)$/)
    if (request.method === 'GET' && recordMatch) {
      const id = decodeId(recordMatch[1])
      const record = store.getRecord(id, context.projectIds)
      if (!record) { send(response, 404, { error: 'Record not found in the selected project scope.' }); return }
      if (!recordVisible(context, record)) { send(response, 403, { error: 'Your role is not permitted to view this record type.' }); return }
      send(response, 200, { record: withWorkflowActions([record], context)[0] })
      return
    }
    if (request.method === 'PATCH' && recordMatch) {
      if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before updating a record.' }); return }
      const id = decodeId(recordMatch[1])
      const body = await readJson(request)
      const issues = validateRecord(body, { partial: true })
      if (issues.length) { send(response, 400, { error: 'Record validation failed.', details: issues }); return }
      const currentRecord = store.getRecord(id, context.projectIds)
      if (!currentRecord) { send(response, 404, { error: 'Record not found in the selected project scope.' }); return }
      if (!recordVisible(context, currentRecord)) { send(response, 403, { error: 'Your role is not permitted to view this record type.' }); return }
      if (!canEditRecord(context.role, currentRecord)) { send(response, 403, { error: 'Your configured role cannot edit this record in its current state.' }); return }
      try {
        const record = store.updateRecord(id, body, { projectIds: context.projectIds })
        if (!record) { send(response, 404, { error: 'Record not found.' }); return }
        send(response, 200, { record: { ...record, workflowActions: withWorkflowActions([record], context)[0].workflowActions } })
      } catch (error) {
        if (isUniqueError(error)) { send(response, 409, { error: 'A record with that reference already exists in this project.' }); return }
        if (error.status) { send(response, error.status, { error: error.message }); return }
        throw error
      }
      return
    }
    const historyMatch = pathname.match(/^\/api\/records\/([^/]+)\/history$/)
    if (request.method === 'GET' && historyMatch) {
      const id = decodeId(historyMatch[1])
      const record = store.getRecord(id, context.projectIds)
      if (!record) { send(response, 404, { error: 'Record not found in the selected project scope.' }); return }
      if (!recordVisible(context, record)) { send(response, 403, { error: 'Your role is not permitted to view this record type.' }); return }
      send(response, 200, { events: store.getWorkflowHistory(id, context.projectIds) })
      return
    }
    const workflowMatch = pathname.match(/^\/api\/records\/([^/]+)\/workflow$/)
    if (request.method === 'GET' && workflowMatch) {
      const id = decodeId(workflowMatch[1])
      const record = store.getRecord(id, context.projectIds)
      if (!record) { send(response, 404, { error: 'Record not found in the selected project scope.' }); return }
      if (!recordVisible(context, record)) { send(response, 403, { error: 'Your role is not permitted to view this record type.' }); return }
      const workflow = describeRecordWorkflow(record, {
        role: context.role, actorId: context.actorId, events: store.getWorkflowHistory(id, context.projectIds), details: store.getWorkflowStepDetails(id),
        canAct: context.projectId !== 'all', canPerform: (action) => store.canPerformWorkflowAction(id, action, context.actorId),
      })
      send(response, 200, { workflow })
      return
    }
    const transitionMatch = pathname.match(/^\/api\/records\/([^/]+)\/transitions$/)
    if (request.method === 'POST' && transitionMatch) {
      if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before changing workflow state.' }); return }
      const id = decodeId(transitionMatch[1])
      const currentRecord = store.getRecord(id, context.projectIds)
      if (!currentRecord) { send(response, 404, { error: 'Record not found in the selected project scope.' }); return }
      if (!recordVisible(context, currentRecord) || !canCreateRecord(context.role, currentRecord.type)) {
        send(response, 403, { error: 'Your role is not permitted to progress this register.' })
        return
      }
      const body = await readJson(request)
      const result = store.transitionRecord(id, body, context)
      if (result.error) { send(response, result.status, { error: result.error }); return }
      send(response, 200, result)
      return
    }

    // ---------- Workforce controls: staff directory, security team, ID card control, legal vault, induction documents ----------
    const requireSpecificProject = (message = 'Select a specific project before making this change.') => {
      if (context.projectId !== 'all') return true
      send(response, 409, { error: message })
      return false
    }

    // Staff directory: employees & contractors with IN / OUT movements.
    if (request.method === 'GET' && pathname === '/api/staff') {
      const sortOptions = ['newest', 'oldest', 'name', 'joined-desc', 'joined-asc', 'movement', 'code']
      const sort = sortOptions.includes(url.searchParams.get('sort') ?? '') ? url.searchParams.get('sort') : 'newest'
      const yearRaw = url.searchParams.get('year') ?? ''
      const monthRaw = Number(url.searchParams.get('month') ?? '')
      const result = store.listStaff(context.projectIds, {
        type: ['employee', 'contractor'].includes(url.searchParams.get('type') ?? '') ? url.searchParams.get('type') : undefined,
        status: ['In', 'Out', 'Inactive'].includes(url.searchParams.get('status') ?? '') ? url.searchParams.get('status') : undefined,
        q: url.searchParams.get('q') ?? '', sort,
        year: /^\d{4}$/.test(yearRaw) ? yearRaw : undefined,
        month: Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? String(monthRaw).padStart(2, '0') : undefined,
      })
      send(response, 200, result)
      return
    }
    if (request.method === 'POST' && pathname === '/api/staff') {
      if (!canManageStaff(context.role)) { send(response, 403, { error: 'Only administrators and the HR / workforce manager can add employees or contractors.' }); return }
      if (!requireSpecificProject('Select a specific project before adding a staff member.')) return
      const body = await readJson(request)
      const { issues, value } = validateStaffPayload(body)
      if (issues.length) { send(response, 400, { error: 'Staff validation failed.', details: issues }); return }
      try {
        const staff = store.createStaff(value, { projectId: context.projectId, actorId: context.actorId, actorName: context.name })
        store.logActivity({
          projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'staff_created', entityType: 'staff', entityId: staff.id,
          detail: `${staff.name} added as ${staff.staffType} (${staff.code})${staff.company ? ` · ${staff.company}` : ''}`,
        })
        send(response, 201, { staff })
      } catch (error) {
        if (isUniqueError(error)) { send(response, 409, { error: error.status === 409 ? error.message : 'A staff member with that code already exists in this project.' }); return }
        if (error.status) { send(response, error.status, { error: error.message }); return }
        throw error
      }
      return
    }
    const staffMovementMatch = pathname.match(/^\/api\/staff\/([^/]+)\/movements$/)
    if (staffMovementMatch && request.method === 'POST') {
      if (!canManageStaff(context.role)) { send(response, 403, { error: 'Only administrators and the HR / workforce manager can record staff IN / OUT movements.' }); return }
      if (!requireSpecificProject('Select a specific project before recording a staff movement.')) return
      const id = decodeId(staffMovementMatch[1])
      const body = await readJson(request)
      const direction = String(body.direction ?? '').trim().toUpperCase()
      if (!['IN', 'OUT'].includes(direction)) { send(response, 400, { error: 'direction must be IN or OUT.' }); return }
      if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 240)) { send(response, 400, { error: 'Movement note must be 240 characters or fewer.' }); return }
      const result = store.recordStaffMovement(id, direction, { projectIds: context.projectIds, actorId: context.actorId, name: context.name, note: typeof body.note === 'string' ? body.note : '' })
      if (result.error) { send(response, result.status, { error: result.error }); return }
      store.logActivity({
        projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: direction === 'IN' ? 'staff_checked_in' : 'staff_checked_out',
        entityType: 'staff', entityId: id, detail: `${result.staff.name} (${result.staff.code}) marked ${direction} · ${result.movement.note}`,
      })
      send(response, 200, result)
      return
    }
    const staffMatch = pathname.match(/^\/api\/staff\/([^/]+)$/)
    if (staffMatch && request.method === 'PATCH') {
      if (!canManageStaff(context.role)) { send(response, 403, { error: 'Only administrators and the HR / workforce manager can edit staff records.' }); return }
      if (!requireSpecificProject('Select a specific project before editing a staff record.')) return
      const id = decodeId(staffMatch[1])
      const body = await readJson(request)
      const { issues, value } = validateStaffPayload(body, { partial: true })
      if (body.active !== undefined) value.active = Boolean(body.active)
      if (issues.length) { send(response, 400, { error: 'Staff validation failed.', details: issues }); return }
      const staff = store.updateStaff(id, value, context.projectIds)
      if (!staff) { send(response, 404, { error: 'Staff member not found in the selected project scope.' }); return }
      store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'staff_updated', entityType: 'staff', entityId: id, detail: `${staff.name} (${staff.code}) updated${staff.active ? '' : ' · deactivated'}` })
      send(response, 200, { staff })
      return
    }
    if (staffMatch && request.method === 'DELETE') {
      if (!canManageStaff(context.role)) { send(response, 403, { error: 'Only administrators and the HR / workforce manager can remove staff records.' }); return }
      if (!requireSpecificProject('Select a specific project before removing a staff record.')) return
      const id = decodeId(staffMatch[1])
      const existing = store.getStaff(id, context.projectIds)
      if (!existing) { send(response, 404, { error: 'Staff member not found in the selected project scope.' }); return }
      store.deleteStaff(id, context.projectIds)
      store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'staff_deleted', entityType: 'staff', entityId: id, detail: `${existing.name} (${existing.code}) removed from the staff directory` })
      send(response, 200, { ok: true })
      return
    }

    // Security team roster.
    if (request.method === 'GET' && pathname === '/api/security-team') {
      if (!canViewSecurityTeam(context.role)) { send(response, 403, { error: 'Your role cannot view the security team roster.' }); return }
      const sortOptions = ['newest', 'oldest', 'name', 'joined', 'status']
      const result = store.listSecurityTeam(context.projectIds, {
        q: url.searchParams.get('q') ?? '',
        status: ['On duty', 'Off duty', 'On leave'].includes(url.searchParams.get('status') ?? '') ? url.searchParams.get('status') : undefined,
        gate: url.searchParams.get('gate') ?? undefined, shift: url.searchParams.get('shift') ?? undefined,
        sort: sortOptions.includes(url.searchParams.get('sort') ?? '') ? url.searchParams.get('sort') : 'newest',
      })
      send(response, 200, { ...result, canManage: canManageSecurityTeam(context.role) })
      return
    }
    if (request.method === 'POST' && pathname === '/api/security-team') {
      if (!canManageSecurityTeam(context.role)) { send(response, 403, { error: 'Only administrators and the safety manager can add security team members.' }); return }
      if (!requireSpecificProject('Select a specific project before adding a security team member.')) return
      const body = await readJson(request)
      const { issues, value } = validateSecurityPayload(body)
      if (issues.length) { send(response, 400, { error: 'Security team validation failed.', details: issues }); return }
      try {
        const member = store.createSecurityTeamMember(value, { projectId: context.projectId, actorId: context.actorId, actorName: context.name })
        store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'security_team_added', entityType: 'security_team', entityId: member.id, detail: `${member.name} added as ${member.designation} (${member.code}) · ${member.gateAssignment || 'Unassigned gate'} · ${member.shift}` })
        send(response, 201, { member })
      } catch (error) {
        if (isUniqueError(error)) { send(response, 409, { error: error.status === 409 ? error.message : 'A security team member with that code already exists in this project.' }); return }
        if (error.status) { send(response, error.status, { error: error.message }); return }
        throw error
      }
      return
    }
    const securityMatch = pathname.match(/^\/api\/security-team\/([^/]+)$/)
    if (securityMatch && request.method === 'PATCH') {
      if (!canManageSecurityTeam(context.role)) { send(response, 403, { error: 'Only administrators and the safety manager can update the security team roster.' }); return }
      if (!requireSpecificProject('Select a specific project before updating a security team member.')) return
      const id = decodeId(securityMatch[1])
      const body = await readJson(request)
      const { issues, value } = validateSecurityPayload(body, { partial: true })
      if (issues.length) { send(response, 400, { error: 'Security team validation failed.', details: issues }); return }
      const member = store.updateSecurityTeamMember(id, value, context.projectIds)
      if (!member) { send(response, 404, { error: 'Security team member not found in the selected project scope.' }); return }
      store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'security_team_updated', entityType: 'security_team', entityId: id, detail: `${member.name} (${member.code}) updated · ${member.designation} · ${member.status}` })
      send(response, 200, { member })
      return
    }
    if (securityMatch && request.method === 'DELETE') {
      if (!canManageSecurityTeam(context.role)) { send(response, 403, { error: 'Only administrators and the safety manager can remove security team members.' }); return }
      if (!requireSpecificProject('Select a specific project before removing a security team member.')) return
      const id = decodeId(securityMatch[1])
      const existing = store.getSecurityMember(id, context.projectIds)
      if (!existing) { send(response, 404, { error: 'Security team member not found in the selected project scope.' }); return }
      store.deleteSecurityTeamMember(id, context.projectIds)
      store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'security_team_removed', entityType: 'security_team', entityId: id, detail: `${existing.name} (${existing.code}) removed from the security team roster` })
      send(response, 200, { ok: true })
      return
    }

    // ID card control: approval / rejection overlays enforced at the gate.
    if (request.method === 'GET' && pathname === '/api/id-card-control') {
      if (!canViewIdCardControl(context.role)) { send(response, 403, { error: 'Your role cannot view the ID card control register.' }); return }
      const statusFilter = ['Active', 'Approved', 'Pending', 'Rejected'].includes(url.searchParams.get('status') ?? '') ? url.searchParams.get('status') : undefined
      const result = store.listIdCardControl(context.projectIds, { q: store.idCards.searchTermFor(url.searchParams.get('q') ?? ''), status: statusFilter })
      send(response, 200, { ...result, canControl: canControlIdCards(context.role) })
      return
    }
    const idCardMatch = pathname.match(/^\/api\/id-card-control\/([^/]+)$/)
    if (idCardMatch && request.method === 'POST') {
      if (!canControlIdCards(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can approve, reject or reset ID cards.' }); return }
      if (!requireSpecificProject('Select a specific project before changing ID card control.')) return
      const workerId = decodeId(idCardMatch[1])
      const body = await readJson(request)
      const decision = String(body.decision ?? '').trim().toLowerCase()
      if (!['approve', 'reject', 'reset'].includes(decision)) { send(response, 400, { error: 'decision must be approve, reject or reset.' }); return }
      const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
      if (decision === 'reject' && reason.length < 3) { send(response, 400, { error: 'A rejection reason of at least 3 characters is required.' }); return }
      if (reason.length > 300) { send(response, 400, { error: 'Rejection reason must be 300 characters or fewer.' }); return }
      const result = store.setIdCardControl(workerId, { decision, reason }, context)
      if (result.error) { send(response, result.status, { error: result.error }); return }
      const card = result.card
      const action = decision === 'reject' ? 'id_card_rejected' : decision === 'approve' ? 'id_card_approved' : 'id_card_reset'
      const detail = decision === 'reject'
        ? `${card.name} (${card.code}) ID card rejected — ${card.reason}`
        : decision === 'approve' ? `${card.name} (${card.code}) ID card approved` : `${card.name} (${card.code}) ID card control reset to automatic clearance`
      store.logActivity({ projectId: card.projectId, actorId: context.actorId, actorRole: context.role, action, entityType: 'id_card', entityId: card.workerId, detail })
      send(response, 200, { card })
      return
    }

    // Legal document vault with attached copies.
    if (request.method === 'GET' && pathname === '/api/legal-documents') {
      if (!canViewLegalDocs(context.role)) { send(response, 403, { error: 'Your role cannot view the legal document vault.' }); return }
      const sortOptions = ['newest', 'oldest', 'issue-desc', 'issue-asc', 'expiry-asc', 'title']
      const yearRaw = url.searchParams.get('year') ?? ''
      const monthRaw = Number(url.searchParams.get('month') ?? '')
      const result = store.listLegalDocuments(context.projectIds, {
        q: url.searchParams.get('q') ?? '',
        category: url.searchParams.get('category') ?? undefined,
        status: ['Active', 'Archived'].includes(url.searchParams.get('status') ?? '') ? url.searchParams.get('status') : undefined,
        expiry: ['expired', 'expiring', 'valid', 'none'].includes(url.searchParams.get('expiry') ?? '') ? url.searchParams.get('expiry') : undefined,
        sort: sortOptions.includes(url.searchParams.get('sort') ?? '') ? url.searchParams.get('sort') : 'newest',
        year: /^\d{4}$/.test(yearRaw) ? yearRaw : undefined,
        month: Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? String(monthRaw).padStart(2, '0') : undefined,
      })
      send(response, 200, { ...result, canManage: canManageLegalDocs(context.role), canDelete: canDeleteLegalDocs(context.role) })
      return
    }
    if (request.method === 'POST' && pathname === '/api/legal-documents') {
      if (!canManageLegalDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can store legal documents.' }); return }
      if (!requireSpecificProject('Select a specific project before storing a legal document.')) return
      const body = await readJson(request)
      const { issues, value } = validateLegalPayload(body)
      if (issues.length) { send(response, 400, { error: 'Legal document validation failed.', details: issues }); return }
      const document = store.createLegalDocument(value, { projectId: context.projectId, actorId: context.actorId, actorName: context.name })
      store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'legal_document_stored', entityType: 'legal_document', entityId: document.id, detail: `${document.title}${document.documentNumber ? ` · ${document.documentNumber}` : ''} stored in the legal vault` })
      send(response, 201, { document })
      return
    }
    const legalCopyMatch = pathname.match(/^\/api\/legal-documents\/([^/]+)\/attachments\/copy$/)
    if (legalCopyMatch && request.method === 'POST') {
      if (!canManageLegalDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can attach copies of legal documents.' }); return }
      if (!requireSpecificProject('Select a specific project before attaching a copy.')) return
      const id = decodeId(legalCopyMatch[1])
      const document = store.getLegalDocument(id, context.projectIds)
      if (!document) { send(response, 404, { error: 'Legal document not found in the selected project scope.' }); return }
      const body = await readJson(request)
      const sourceId = typeof body.attachmentId === 'string' ? body.attachmentId.trim() : ''
      if (!sourceId) { send(response, 400, { error: 'attachmentId is required.' }); return }
      const source = store.getAttachment(sourceId, context.projectIds)
      if (!source || source.entityType !== 'legal_document') { send(response, 404, { error: 'Source copy not found in the legal vault.' }); return }
      let sourceBytes
      try {
        sourceBytes = await readAttachmentBytes(source)
      } catch (error) {
        if (error instanceof ObjectStorageError && error.status === 404) { send(response, 502, { error: 'The source copy is missing from cloud storage and cannot be duplicated.' }); return }
        storageUnavailable(response, error, 'read the source copy from cloud storage')
        return
      }
      const copyId = randomUUID()
      let copyStorage = { storageDriver: 'sqlite', storageKey: '' }
      if (storage.cloud) {
        // A copied attachment always gets its own object, so deleting one copy never removes the source's file.
        try {
          copyStorage = await storeUploadInCloud({ projectId: document.projectId, entityType: 'legal_document', attachmentId: copyId, fileName: source.fileName, mimeType: source.mimeType, data: sourceBytes })
        } catch (error) {
          storageUnavailable(response, error, 'store the copied file in cloud storage')
          return
        }
      }
      let copied
      try {
        copied = store.copyAttachment(sourceId, {
          id: copyId, entityType: 'legal_document', entityId: document.id, projectId: document.projectId,
          label: typeof body.label === 'string' ? body.label : '', sourceData: sourceBytes, ...copyStorage,
        }, { ...context, actorRole: context.role })
      } catch (error) {
        await removeCloudObjects([{ id: copyId, ...copyStorage }], 'legal copy')
        throw error
      }
      if (copied.error) {
        await removeCloudObjects([{ id: copyId, ...copyStorage }], 'legal copy')
        send(response, copied.status, { error: copied.error })
        return
      }
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'legal_copy_attached', entityType: 'legal_document', entityId: document.id, detail: `Copy of ${copied.attachment.fileName} attached to ${document.title}` })
      send(response, 201, { document: store.getLegalDocument(document.id, context.projectIds) })
      return
    }
    const legalAttachmentDeleteMatch = pathname.match(/^\/api\/legal-documents\/([^/]+)\/attachments\/([^/]+)$/)
    if (legalAttachmentDeleteMatch && request.method === 'DELETE') {
      if (!canManageLegalDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can remove attached copies.' }); return }
      if (!requireSpecificProject('Select a specific project before removing an attached copy.')) return
      const id = decodeId(legalAttachmentDeleteMatch[1])
      const attachmentId = decodeId(legalAttachmentDeleteMatch[2])
      const document = store.getLegalDocument(id, context.projectIds)
      if (!document) { send(response, 404, { error: 'Legal document not found in the selected project scope.' }); return }
      const existingAttachment = store.getAttachment(attachmentId, context.projectIds)
      const removed = store.deleteAttachment(attachmentId, { entityType: 'legal_document', entityId: document.id, projectIds: context.projectIds })
      if (!removed) { send(response, 404, { error: 'Attached copy not found on this legal document.' }); return }
      await removeCloudObjects([existingAttachment], 'legal copy')
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'legal_copy_removed', entityType: 'legal_document', entityId: document.id, detail: `An attached copy was removed from ${document.title}` })
      send(response, 200, { document: store.getLegalDocument(document.id, context.projectIds) })
      return
    }
    const legalAttachmentMatch = pathname.match(/^\/api\/legal-documents\/([^/]+)\/attachments$/)
    if (legalAttachmentMatch && request.method === 'POST') {
      if (!canManageLegalDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can attach copies of legal documents.' }); return }
      if (!requireSpecificProject('Select a specific project before attaching a copy.')) return
      const id = decodeId(legalAttachmentMatch[1])
      const document = store.getLegalDocument(id, context.projectIds)
      if (!document) { send(response, 404, { error: 'Legal document not found in the selected project scope.' }); return }
      const body = await readJson(request, { maxBytes: UPLOAD_JSON_MAX_BYTES })
      const upload = parseUploadPayload(body)
      const attachmentId = randomUUID()
      let attachmentStorage
      try {
        attachmentStorage = await storeUploadInCloud({ projectId: document.projectId, entityType: 'legal_document', attachmentId, fileName: upload.fileName, mimeType: upload.mimeType, data: upload.data })
      } catch (error) {
        storageUnavailable(response, error, 'store the uploaded file in cloud storage')
        return
      }
      try {
        store.insertAttachment({ id: attachmentId, projectId: document.projectId, entityType: 'legal_document', entityId: document.id, ...upload, ...attachmentStorage }, { ...context, actorRole: context.role })
      } catch (error) {
        await removeCloudObjects([{ id: attachmentId, ...attachmentStorage }], 'legal copy')
        throw error
      }
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'legal_copy_attached', entityType: 'legal_document', entityId: document.id, detail: `Copy ${upload.fileName} (${upload.sizeBytes} bytes) attached to ${document.title}` })
      send(response, 201, { document: store.getLegalDocument(document.id, context.projectIds) })
      return
    }
    const legalMatch = pathname.match(/^\/api\/legal-documents\/([^/]+)$/)
    if (legalMatch && request.method === 'PATCH') {
      if (!canManageLegalDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can update legal documents.' }); return }
      if (!requireSpecificProject('Select a specific project before updating a legal document.')) return
      const id = decodeId(legalMatch[1])
      const existing = store.getLegalDocument(id, context.projectIds)
      if (!existing) { send(response, 404, { error: 'Legal document not found in the selected project scope.' }); return }
      const body = await readJson(request)
      const { issues, value } = validateLegalPayload(body, { partial: true })
      const nextIssue = value.issueDate ?? existing.issueDate
      const nextExpiry = value.expiryDate ?? existing.expiryDate
      if (nextIssue && nextExpiry && nextExpiry < nextIssue) issues.push('Expiry date cannot be before the issue date.')
      if (issues.length) { send(response, 400, { error: 'Legal document validation failed.', details: issues }); return }
      const document = store.updateLegalDocument(id, value, context.projectIds)
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'legal_document_updated', entityType: 'legal_document', entityId: document.id, detail: `${document.title} updated in the legal vault` })
      send(response, 200, { document })
      return
    }
    if (legalMatch && request.method === 'DELETE') {
      if (!canDeleteLegalDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety manager can delete legal documents.' }); return }
      if (!requireSpecificProject('Select a specific project before deleting a legal document.')) return
      const id = decodeId(legalMatch[1])
      const existing = store.getLegalDocument(id, context.projectIds)
      if (!existing) { send(response, 404, { error: 'Legal document not found in the selected project scope.' }); return }
      const cloudObjects = store.listAttachmentStorage('legal_document', id)
      store.deleteLegalDocument(id, context.projectIds)
      await removeCloudObjects(cloudObjects, 'legal document')
      store.logActivity({ projectId: existing.projectId, actorId: context.actorId, actorRole: context.role, action: 'legal_document_deleted', entityType: 'legal_document', entityId: id, detail: `${existing.title} deleted from the legal vault` })
      send(response, 200, { ok: true })
      return
    }
    const attachmentDownloadMatch = pathname.match(/^\/api\/attachments\/([^/]+)\/download$/)
    if (attachmentDownloadMatch && request.method === 'GET') {
      const id = decodeId(attachmentDownloadMatch[1])
      const attachment = store.getAttachment(id, context.projectIds)
      if (!attachment) { send(response, 404, { error: 'Attachment not found in the selected project scope.' }); return }
      const permitted = attachment.entityType === 'legal_document' ? canViewLegalDocs(context.role)
        : attachment.entityType === 'induction_document' ? canViewInductionDocs(context.role) : false
      if (!permitted) { send(response, 403, { error: 'Your role cannot download this attachment.' }); return }
      let bytes
      try {
        bytes = await readAttachmentBytes(attachment)
      } catch (error) {
        if (error instanceof ObjectStorageError && error.status === 404) {
          console.error(`Attachment ${attachment.id} is missing from cloud storage:`, error.message)
          send(response, 502, { error: 'The stored file could not be found in cloud storage. Contact your administrator.' })
          return
        }
        storageUnavailable(response, error, 'retrieve the file from cloud storage')
        return
      }
      const wantsInline = url.searchParams.get('disposition') === 'inline' && INLINE_PREVIEW_MIME.has(attachment.mimeType)
      sendBuffer(response, 200, bytes, {
        'content-type': attachment.mimeType,
        'content-length': String(bytes.length),
        'content-disposition': `${wantsInline ? 'inline' : 'attachment'}; ${cleanUploadHeaders(attachment.fileName)}`,
        'x-content-type-options': 'nosniff',
      })
      return
    }

    // Downloads library uploads: extra documents stored for each Downloads section (permits, checklists, ...).
    if (request.method === 'GET' && pathname === '/api/download-documents') {
      if (!canViewDownloadDocs(context.role)) { send(response, 403, { error: 'Your role cannot view uploaded download documents.' }); return }
      const sectionId = (url.searchParams.get('sectionId') ?? '').trim()
      if (sectionId && !DOWNLOAD_SECTION_IDS.includes(sectionId)) {
        send(response, 400, { error: `sectionId must be one of: ${DOWNLOAD_SECTION_IDS.join(', ')}.` })
        return
      }
      send(response, 200, {
        documents: store.listDownloadDocuments(context.projectIds, { sectionId: sectionId || undefined }),
        canUpload: canUploadDownloadDocs(context.role),
        canDelete: canDeleteDownloadDocs(context.role),
      })
      return
    }
    if (request.method === 'POST' && pathname === '/api/download-documents') {
      if (!canUploadDownloadDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety team can upload documents to Downloads.' }); return }
      if (!requireSpecificProject('Select a specific project before uploading a document.')) return
      const body = await readJson(request, { maxBytes: UPLOAD_JSON_MAX_BYTES })
      const sectionId = textValue(body.sectionId, 40)
      if (!DOWNLOAD_SECTION_IDS.includes(sectionId)) {
        send(response, 400, { error: `sectionId must be one of: ${DOWNLOAD_SECTION_IDS.join(', ')}.` })
        return
      }
      if (body.title !== undefined && (typeof body.title !== 'string' || body.title.trim().length > 160)) {
        send(response, 400, { error: 'Document title must be 160 characters or fewer.' }); return
      }
      if (body.description !== undefined && (typeof body.description !== 'string' || body.description.trim().length > 1000)) {
        send(response, 400, { error: 'Description must be 1000 characters or fewer.' }); return
      }
      const upload = parseUploadPayload(body)
      const title = typeof body.title === 'string' && body.title.trim()
        ? body.title.trim()
        : upload.fileName.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim().slice(0, 160) || upload.fileName
      const extraction = extractionOf(upload.data, upload.fileName, upload.mimeType)
      const attachmentId = randomUUID()
      let attachmentStorage
      try {
        attachmentStorage = await storeUploadInCloud({ projectId: context.projectId, entityType: 'download_document', attachmentId, fileName: upload.fileName, mimeType: upload.mimeType, data: upload.data })
      } catch (error) {
        storageUnavailable(response, error, 'store the uploaded document in cloud storage')
        return
      }
      let document
      try {
        document = store.createDownloadDocument({
          projectId: context.projectId, sectionId, title,
          description: typeof body.description === 'string' ? body.description.trim() : '',
          extraction,
        }, { ...upload, id: attachmentId, ...attachmentStorage }, { ...context, actorRole: context.role })
      } catch (error) {
        await removeCloudObjects([{ id: attachmentId, ...attachmentStorage }], 'download document')
        throw error
      }
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'download_document_uploaded', entityType: 'download_document', entityId: document.id, detail: `${document.fileName} uploaded to ${sectionId} downloads` })
      send(response, 201, { document })
      return
    }
    const downloadDocumentFileMatch = pathname.match(/^\/api\/download-documents\/([^/]+)\/download$/)
    if (downloadDocumentFileMatch && request.method === 'GET') {
      if (!canViewDownloadDocs(context.role)) { send(response, 403, { error: 'Your role cannot download uploaded download documents.' }); return }
      const id = decodeId(downloadDocumentFileMatch[1])
      const attachment = store.getDownloadDocumentAttachment(id, context.projectIds)
      if (!attachment) { send(response, 404, { error: 'Uploaded document not found in the selected project scope.' }); return }
      let bytes
      try {
        bytes = await readAttachmentBytes(attachment)
      } catch (error) {
        if (error instanceof ObjectStorageError && error.status === 404) {
          console.error(`Download document ${id} is missing from cloud storage:`, error.message)
          send(response, 502, { error: 'The stored file could not be found in cloud storage. Contact your administrator.' })
          return
        }
        storageUnavailable(response, error, 'retrieve the file from cloud storage')
        return
      }
      const wantsInline = url.searchParams.get('disposition') === 'inline' && INLINE_PREVIEW_MIME.has(attachment.mimeType)
      sendBuffer(response, 200, bytes, {
        'content-type': attachment.mimeType,
        'content-length': String(bytes.length),
        'content-disposition': `${wantsInline ? 'inline' : 'attachment'}; ${cleanUploadHeaders(attachment.fileName)}`,
        'x-content-type-options': 'nosniff',
      })
      return
    }
    const downloadDocumentMatch = pathname.match(/^\/api\/download-documents\/([^/]+)$/)
    if (downloadDocumentMatch && request.method === 'DELETE') {
      if (!canDeleteDownloadDocs(context.role)) { send(response, 403, { error: 'Only administrators and the safety manager can delete uploaded download documents.' }); return }
      if (!requireSpecificProject('Select a specific project before deleting an uploaded document.')) return
      const id = decodeId(downloadDocumentMatch[1])
      const existing = store.getDownloadDocument(id, context.projectIds)
      if (!existing) { send(response, 404, { error: 'Uploaded document not found in the selected project scope.' }); return }
      const cloudObjects = store.listAttachmentStorage('download_document', id)
      store.deleteDownloadDocument(id, context.projectIds)
      await removeCloudObjects(cloudObjects, 'download document')
      store.logActivity({ projectId: existing.projectId, actorId: context.actorId, actorRole: context.role, action: 'download_document_deleted', entityType: 'download_document', entityId: id, detail: `${existing.fileName} removed from ${existing.sectionId} downloads` })
      send(response, 200, { ok: true })
      return
    }

    // Induction documents: uploads by contractors / workforce team, screening by HR / safety.
    if (request.method === 'GET' && pathname === '/api/induction-documents') {
      if (!canViewInductionDocs(context.role)) { send(response, 403, { error: 'Your role cannot view induction documents.' }); return }
      const sortOptions = ['newest', 'oldest', 'worker', 'status']
      const result = store.listInductionDocuments(context.projectIds, {
        workerId: url.searchParams.get('workerId') ?? undefined,
        status: ['Pending review', 'Verified', 'Rejected'].includes(url.searchParams.get('status') ?? '') ? url.searchParams.get('status') : undefined,
        documentType: url.searchParams.get('documentType') ?? undefined,
        q: url.searchParams.get('q') ?? '',
        sort: sortOptions.includes(url.searchParams.get('sort') ?? '') ? url.searchParams.get('sort') : 'newest',
      })
      send(response, 200, {
        ...result, workers: store.listInductionWorkers(context.projectIds), documentTypes: store.INDUCTION_DOCUMENT_TYPES,
        canUpload: canUploadInductionDocs(context.role), canReview: canReviewInductionDocs(context.role),
      })
      return
    }
    if (request.method === 'POST' && pathname === '/api/induction-documents') {
      if (!canUploadInductionDocs(context.role)) { send(response, 403, { error: 'Your role cannot upload induction documents.' }); return }
      if (!requireSpecificProject('Select a specific project before uploading an induction document.')) return
      const body = await readJson(request, { maxBytes: UPLOAD_JSON_MAX_BYTES })
      const workerId = typeof body.workerId === 'string' ? body.workerId.trim() : ''
      if (!workerId) { send(response, 400, { error: 'Select the worker whose induction document you are uploading.' }); return }
      const documentType = textValue(body.documentType, 80)
      if (!store.INDUCTION_DOCUMENT_TYPES.includes(documentType)) { send(response, 400, { error: `documentType must be one of: ${store.INDUCTION_DOCUMENT_TYPES.join(', ')}.` }); return }
      if (body.title !== undefined && (typeof body.title !== 'string' || body.title.trim().length > 160)) { send(response, 400, { error: 'Document title must be 160 characters or fewer.' }); return }
      if (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.trim().length > 600)) { send(response, 400, { error: 'Notes must be 600 characters or fewer.' }); return }
      const upload = parseUploadPayload(body)
      const attachmentId = randomUUID()
      let attachmentStorage
      try {
        attachmentStorage = await storeUploadInCloud({ projectId: context.projectId, entityType: 'induction_document', attachmentId, fileName: upload.fileName, mimeType: upload.mimeType, data: upload.data })
      } catch (error) {
        storageUnavailable(response, error, 'store the induction document in cloud storage')
        return
      }
      let result
      try {
        result = store.createInductionDocument({
          workerId, documentType, title: typeof body.title === 'string' ? body.title.trim() : '',
          notes: typeof body.notes === 'string' ? body.notes.trim() : '', inductionRef: textValue(body.inductionRef, 60),
        }, { ...upload, id: attachmentId, ...attachmentStorage }, { ...context, actorRole: context.role })
      } catch (error) {
        await removeCloudObjects([{ id: attachmentId, ...attachmentStorage }], 'induction document')
        throw error
      }
      if (result.error) {
        await removeCloudObjects([{ id: attachmentId, ...attachmentStorage }], 'induction document')
        send(response, result.status, { error: result.error })
        return
      }
      const document = result.document
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'induction_document_uploaded', entityType: 'induction_document', entityId: document.id, detail: `${document.documentType} uploaded for ${document.workerName} (${document.workerCode}) · ${upload.fileName}` })
      send(response, 201, { document })
      return
    }
    const inductionReviewMatch = pathname.match(/^\/api\/induction-documents\/([^/]+)\/review$/)
    if (inductionReviewMatch && request.method === 'PATCH') {
      if (!canReviewInductionDocs(context.role)) { send(response, 403, { error: 'Only administrators, HR and the safety team can screen induction documents.' }); return }
      if (!requireSpecificProject('Select a specific project before screening induction documents.')) return
      const id = decodeId(inductionReviewMatch[1])
      const body = await readJson(request)
      const decision = String(body.decision ?? '').trim()
      if (!['Verified', 'Rejected', 'Pending review'].includes(decision)) { send(response, 400, { error: 'decision must be Verified, Rejected or Pending review.' }); return }
      const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
      if (notes.length > 600) { send(response, 400, { error: 'Review notes must be 600 characters or fewer.' }); return }
      const result = store.reviewInductionDocument(id, { decision, notes }, context)
      if (result.error) { send(response, result.status, { error: result.error }); return }
      const document = result.document
      store.logActivity({ projectId: document.projectId, actorId: context.actorId, actorRole: context.role, action: 'induction_document_screened', entityType: 'induction_document', entityId: document.id, detail: `${document.documentType} for ${document.workerName} marked ${decision}${notes ? ` — ${notes}` : ''}` })
      send(response, 200, { document })
      return
    }
    const inductionMatch = pathname.match(/^\/api\/induction-documents\/([^/]+)$/)
    if (inductionMatch && request.method === 'DELETE') {
      if (!canReviewInductionDocs(context.role)) { send(response, 403, { error: 'Only administrators, HR and the safety team can remove induction documents.' }); return }
      if (!requireSpecificProject('Select a specific project before removing an induction document.')) return
      const id = decodeId(inductionMatch[1])
      const existing = store.getInductionDocument(id, context.projectIds)
      if (!existing) { send(response, 404, { error: 'Induction document not found in the selected project scope.' }); return }
      const cloudObjects = store.listAttachmentStorage('induction_document', id)
      store.deleteInductionDocument(id, context.projectIds)
      await removeCloudObjects(cloudObjects, 'induction document')
      store.logActivity({ projectId: existing.projectId, actorId: context.actorId, actorRole: context.role, action: 'induction_document_deleted', entityType: 'induction_document', entityId: id, detail: `${existing.documentType} for ${existing.workerName} removed` })
      send(response, 200, { ok: true })
      return
    }

    // Gate operations
    if (request.method === 'GET' && pathname === '/api/gate') {
      const gate = store.getGateData(context.projectIds, context.projectId)
      const canOperate = context.projectId !== 'all' && GATE_ROLES.has(context.role)
      // Gate operators / admins get the full operational picture. Every other role only gets the
      // aggregate occupancy counts and gate list, plus rosters for registers their role may view.
      if (context.isAdmin || context.allowedTypes === '*' || GATE_ROLES.has(context.role)) {
        send(response, 200, { ...gate, canOperate, role: context.role })
        return
      }
      const allowed = context.allowedTypes ?? []
      const mayView = (type) => allowed.includes(type)
      const workers = mayView('worker') ? gate.workers : []
      const visitors = mayView('visitor') ? gate.visitors : []
      const vehicles = mayView('vehicle') ? gate.vehicles : []
      send(response, 200, {
        ...gate,
        workers,
        insideWorkerList: mayView('worker') ? gate.insideWorkerList : [],
        visitors,
        insideVisitorList: mayView('visitor') ? gate.insideVisitorList : [],
        vehicles,
        insideVehicleList: mayView('vehicle') ? gate.insideVehicleList : [],
        passes: mayView('access') ? gate.passes : [],
        materials: mayView('material') ? gate.materials : [],
        events: [],
        pendingList: gate.pendingList.filter((item) => mayView(item.type)),
        canOperate,
        role: context.role,
      })
      return
    }
    if (request.method === 'POST' && pathname === '/api/gate/scan') {
      if (!GATE_ROLES.has(context.role)) { send(response, 403, { error: 'Your configured role is not permitted to scan gate passes.' }); return }
      const body = await readJson(request)
      if (typeof body.code !== 'string' || !body.code.trim()) { send(response, 400, { error: 'Provide a worker ID, gate pass or visitor pass code.' }); return }
      const scan = store.getGateScan(body.code, context.projectIds, { gateId: body.gateId, gate: body.gate, gps: body.gps })
      if (!scan.found && body.logDenied) {
        const activeProject = context.projectId === 'all' ? context.projectIds[0] : context.projectId
        store.gateScanLog(String(scan.code || body.code.trim()).toUpperCase(), scan.logReason || 'Invalid ID — not registered', [activeProject], scan.gateName || (typeof body.gate === 'string' ? body.gate : 'North Gate'), body.direction === 'OUT' ? 'OUT' : 'IN', { gateId: scan.gateId ?? '', geo: scan.geo ?? null })
      }
      send(response, 200, scan)
      return
    }
    if (request.method === 'POST' && pathname === '/api/gate/action') {
      if (!GATE_ROLES.has(context.role)) { send(response, 403, { error: 'Your configured role is not permitted to perform gate actions.' }); return }
      if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before recording gate movements.' }); return }
      const body = await readJson(request)
      if (typeof body.code !== 'string' || !body.code.trim()) { send(response, 400, { error: 'Provide a worker ID or pass code.' }); return }
      const result = store.gateAction(body, { ...context, actorId: context.actorId })
      if (result.error) { send(response, result.status, { error: result.error, code: result.code ?? result.scan?.geo?.code ?? '', scan: result.scan }); return }
      if (result.ok && !result.duplicate && (body.method === 'Manual entry' || body.method === 'Manual')) {
        store.logActivity({ projectId: result.event.projectId ?? context.projectId, actorId: context.actorId, actorRole: context.role, action: 'gate_manual_entry', entityType: 'gate_event', entityId: result.event.id, detail: `${result.event.direction} ${result.event.code} (${result.event.name}) by manual entry at ${result.event.gate} — ${typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : ''}` })
      }
      send(response, 200, result)
      return
    }

    // Security gates: named GPS points with an allowed radius. Admins set them; gate/HR/Safety roles view them.
    if (pathname === '/api/security-gates' || pathname.startsWith('/api/security-gates/')) {
      if (!SECURITY_GATE_VIEW_ROLES.has(context.role) && !context.isAdmin) { send(response, 403, { error: 'Your role cannot view security gates.' }); return }
      if (request.method === 'GET' && pathname === '/api/security-gates') {
        const includeInactive = url.searchParams.get('includeInactive') === '1' || url.searchParams.get('includeInactive') === 'true'
        send(response, 200, { gates: store.listSecurityGates(context.projectIds, { includeInactive }), canManage: ADMIN_ROLES.has(context.role) })
        return
      }
      if (request.method === 'POST' && pathname === '/api/security-gates') {
        if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only administrators can add a gate.' }); return }
        if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before adding a gate.' }); return }
        const body = await readJson(request)
        const gate = store.createSecurityGate(body, { projectId: context.projectId, actorId: context.actorId, actorName: context.name })
        store.logActivity({ projectId: gate.projectId, actorId: context.actorId, actorRole: context.role, action: 'security_gate_created', entityType: 'security_gate', entityId: gate.id, detail: `${gate.name} (${gate.area}) — ${gate.lat}, ${gate.lng}, radius ${gate.radiusM} m` })
        send(response, 201, { gate })
        return
      }
      const gateMatch = pathname.match(/^\/api\/security-gates\/([^/]+)$/)
      if (request.method === 'PATCH' && gateMatch) {
        if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only administrators can change a gate.' }); return }
        const body = await readJson(request)
        const gate = store.updateSecurityGate(decodeId(gateMatch[1]), body, context.projectIds)
        if (!gate) { send(response, 404, { error: 'Gate not found in your projects.' }); return }
        store.logActivity({ projectId: gate.projectId, actorId: context.actorId, actorRole: context.role, action: gate.active ? 'security_gate_updated' : 'security_gate_deactivated', entityType: 'security_gate', entityId: gate.id, detail: `${gate.name} — ${gate.lat}, ${gate.lng}, radius ${gate.radiusM} m${gate.active ? '' : ' (inactive)'}` })
        send(response, 200, { gate })
        return
      }
      send(response, 405, { error: 'Only GET, POST and PATCH are supported.' })
      return
    }

    // Attendance for one date + shift, the project's shift timings, and the weekly worker roster.
    if (pathname === '/api/gate/attendance' || pathname === '/api/security-gate/shift-config' || pathname === '/api/shift-assignments' || pathname.startsWith('/api/shift-assignments/')) {
      if (!SECURITY_GATE_VIEW_ROLES.has(context.role) && !context.isAdmin) { send(response, 403, { error: 'Your role cannot view gate attendance.' }); return }
      const activeProject = context.projectId === 'all' ? context.projectIds[0] : context.projectId
      if (request.method === 'GET' && pathname === '/api/gate/attendance') {
        send(response, 200, store.getAttendance(context.projectIds, { date: url.searchParams.get('date') ?? '', shift: url.searchParams.get('shift') ?? 'Day' }))
        return
      }
      if (pathname === '/api/security-gate/shift-config' && request.method === 'GET') {
        send(response, 200, { config: store.getShiftConfig(activeProject), canManage: ADMIN_ROLES.has(context.role) })
        return
      }
      if (pathname === '/api/security-gate/shift-config' && request.method === 'PUT') {
        if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only administrators can change shift timings.' }); return }
        if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before changing shift timings.' }); return }
        const body = await readJson(request)
        const config = store.setShiftConfig(context.projectId, body.config ?? body)
        store.logActivity({ projectId: context.projectId, actorId: context.actorId, actorRole: context.role, action: 'shift_times_changed', entityType: 'settings', entityId: context.projectId, detail: `Day ${config.day.start}–${config.day.end}, Night ${config.night.start}–${config.night.end}` })
        send(response, 200, { config })
        return
      }
      if (pathname === '/api/shift-assignments' && request.method === 'GET') {
        send(response, 200, { assignments: store.listShiftAssignments(context.projectIds, { workerId: url.searchParams.get('workerId') ?? '', date: url.searchParams.get('date') ?? '' }), canManage: SHIFT_WRITE_ROLES.has(context.role) })
        return
      }
      if (pathname === '/api/shift-assignments' && request.method === 'POST') {
        if (!SHIFT_WRITE_ROLES.has(context.role)) { send(response, 403, { error: 'Only Admin, HR or Safety can assign shifts.' }); return }
        if (context.projectId === 'all') { send(response, 409, { error: 'Select a specific project before assigning a shift.' }); return }
        const body = await readJson(request)
        const assignment = store.createShiftAssignment(body, { projectId: context.projectId, actorId: context.actorId, actorName: context.name })
        store.logActivity({ projectId: assignment.projectId, actorId: context.actorId, actorRole: context.role, action: 'shift_assignment_created', entityType: 'shift_assignment', entityId: assignment.id, detail: `${assignment.workerName} (${assignment.workerCode}) on ${assignment.shift} shift from ${assignment.effectiveFrom}` })
        send(response, 201, { assignment })
        return
      }
      const assignmentMatch = pathname.match(/^\/api\/shift-assignments\/([^/]+)$/)
      if (request.method === 'DELETE' && assignmentMatch) {
        if (!SHIFT_WRITE_ROLES.has(context.role)) { send(response, 403, { error: 'Only Admin, HR or Safety can change shift assignments.' }); return }
        const existing = store.getShiftAssignment(decodeId(assignmentMatch[1]), context.projectIds)
        if (!existing) { send(response, 404, { error: 'Shift assignment not found in your projects.' }); return }
        store.deleteShiftAssignment(existing.id, context.projectIds)
        store.logActivity({ projectId: existing.projectId, actorId: context.actorId, actorRole: context.role, action: 'shift_assignment_removed', entityType: 'shift_assignment', entityId: existing.id, detail: `${existing.workerName} (${existing.workerCode}) ${existing.shift} shift from ${existing.effectiveFrom} removed` })
        send(response, 200, { ok: true })
        return
      }
      send(response, 405, { error: 'Only GET, POST, PUT and DELETE are supported here.' })
      return
    }

    // Biggie
    if (request.method === 'GET' && pathname === '/api/ai/status') { send(response, 200, biggieStatus()); return }
    const conversationVisible = (conversation) => Boolean(conversation)
      && context.projectIds.includes(conversation.projectId)
      && (context.isAdmin || conversation.actorId === context.actorId)
    // What Biggie may work from in one project: only the registers this role may see.
    const biggieScope = (projectId) => {
      const allowed = typesForContext(context)
      const records = store.listRecords({ projectIds: [projectId], limit: 500, types: allowed ?? undefined }).records
      // Account ids such as "local-developer" are not names: without a sign-in the record owner is the role.
      const signedIn = context.authMode === 'session'
      return {
        records,
        dashboard: scopedDashboard(store.getDashboard([projectId]), records, context),
        projectName: store.getProject(projectId, context.projectIds)?.name ?? 'the selected project',
        ownerName: signedIn ? (context.name || context.roleLabel) : context.roleLabel,
        personName: signedIn ? (context.name || '') : '',
        roleLabel: context.roleLabel,
        canView: (type) => recordVisible(context, { type }),
        canCreate: (type) => canCreateRecord(context.role, type),
      }
    }
    // The page the person is on is only a hint (a navigation key such as "permits").
    const biggiePage = (value) => (typeof value === 'string' && /^[a-z0-9-]{1,60}$/i.test(value.trim()) ? value.trim().toLowerCase() : null)
    if (request.method === 'GET' && pathname === '/api/ai/briefing') {
      const scope = biggieScope(context.projectId === 'all' ? context.projectIds[0] : context.projectId)
      const language = url.searchParams.get('language')
      const briefing = buildBriefing({ ...scope, page: biggiePage(url.searchParams.get('page')), now: new Date(), lang: ['ta', 'tanglish'].includes(language) ? language : 'en' })
      send(response, 200, { generatedAt: briefing.generatedAt, projectName: briefing.projectName, headline: briefing.headline, items: briefing.items, questions: briefing.questions })
      return
    }
    if (request.method === 'GET' && pathname === '/api/ai/conversations') {
      send(response, 200, { conversations: store.listConversations(context.projectIds, { actorId: context.actorId, isAdmin: context.isAdmin }) })
      return
    }
    if (request.method === 'POST' && pathname === '/api/ai/conversations') {
      const body = await readJson(request, { optional: true })
      const projectId = context.projectId === 'all' ? context.projectIds[0] : context.projectId
      send(response, 201, { conversation: store.createConversation({ projectId, title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : 'New conversation', language: ['en', 'ta', 'tanglish'].includes(body.language) ? body.language : 'en', actorId: context.actorId }) })
      return
    }
    const conversationMatch = pathname.match(/^\/api\/ai\/conversations\/([^/]+)$/)
    if (conversationMatch) {
      const id = decodeId(conversationMatch[1])
      const conversation = store.getConversation(id)
      if (!conversationVisible(conversation)) { send(response, 404, { error: 'Conversation not found in the selected project scope.' }); return }
      if (request.method === 'GET') { send(response, 200, { conversation }); return }
      if (request.method === 'DELETE') {
        if (context.projectId !== 'all' && conversation.projectId !== context.projectId) { send(response, 403, { error: 'This conversation belongs to another project.' }); return }
        store.deleteConversation(id); send(response, 200, { ok: true }); return
      }
    }
    if (request.method === 'POST' && pathname === '/api/ai/chat') {
      const body = await readJson(request)
      if (typeof body.message !== 'string' || !body.message.trim()) { send(response, 400, { error: 'Message cannot be empty.' }); return }
      if (body.message.length > 4000) { send(response, 400, { error: 'Message must be 4000 characters or fewer.' }); return }
      const focusType = typeof body.focusType === 'string' && body.focusType ? body.focusType : null
      if (focusType && !recordVisible(context, { type: focusType })) { send(response, 403, { error: 'Your role is not permitted to view this register.' }); return }
      let conversation
      if (body.conversationId) {
        conversation = store.getConversation(String(body.conversationId))
        if (!conversationVisible(conversation)) { send(response, 404, { error: 'Conversation not found in the selected project scope.' }); return }
      } else {
        const projectId = context.projectId === 'all' ? context.projectIds[0] : context.projectId
        conversation = store.createConversation({ projectId, language: ['en', 'ta', 'tanglish'].includes(body.language) ? body.language : 'en', actorId: context.actorId })
      }
      const message = body.message.trim()
      const userMessage = store.addMessage(conversation.id, 'user', message)
      const history = (store.getConversation(conversation.id)?.messages ?? []).filter((item) => item.id !== userMessage.id)
      const scope = biggieScope(conversation.projectId)
      const documents = await loadBiggieDocuments(store, conversation.projectId, context.role)
      const now = new Date()
      // The built-in engine always answers first, from the records this role may see; nothing leaves the server.
      let result = generateAiReply({ ...scope, documents, message, language: body.language ?? 'auto', focusType, page: biggiePage(body.page), history, now, role: context.role })
      // Safety net: a draft is only offered to a role that may raise that record.
      const checkProposal = () => {
        const proposalType = result.meta?.proposal?.kind === 'create_record' ? result.meta.proposal.payload?.type : null
        if (proposalType && !canCreateRecord(context.role, proposalType)) {
          result.content = `Your role (${context.roleLabel}) cannot create ${registerFor(proposalType)?.label ?? proposalType} records. Ask a colleague in the responsible department, or an organization administrator, to raise it.`
          result.meta = { ...result.meta, proposal: null, ask: null }
        }
      }
      checkProposal()
      // The optional language model (server/biggie-model.mjs) runs only when the administrator set one up. It starts
      // from the built-in answer, never handles drafts or questions back, and any failure, or a reply naming a record or
      // figure that no tool gave it, keeps the built-in answer.
      if (modelMayAnswer(result) && chatModelConfig().enabled) {
        const enhanced = await answerWithModel({ ...scope, documents, message, history, now, rules: result })
        if (enhanced) {
          result = enhanced
          checkProposal()
        }
      }
      if (result.meta?.engine !== 'model') result.meta = { ...result.meta, engine: 'rules', provider: 'local', model: 'local-deterministic' }
      const reply = store.addMessage(conversation.id, 'assistant', result.content, result.meta)
      send(response, 200, { conversation: store.getConversation(conversation.id), userMessage, reply })
      return
    }

    // Notifications
    if (request.method === 'GET' && pathname === '/api/notifications') {
      send(response, 200, { notifications: store.listNotifications(context.projectIds) })
      return
    }
    if (request.method === 'POST' && pathname === '/api/notifications/read') {
      const body = await readJson(request, { optional: true })
      if (body.id) store.markNotificationRead(String(body.id))
      else store.markAllNotificationsRead(context.projectIds)
      send(response, 200, { notifications: store.listNotifications(context.projectIds) })
      return
    }

    // Audit + system
    if (request.method === 'GET' && pathname === '/api/audit') {
      const limitValue = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 100) || 100))
      const gate = context.isAdmin || GATE_ROLES.has(context.role) ? store.getGateData(context.projectIds, context.projectId) : { events: [] }
      send(response, 200, { events: mergedAudit(context, limitValue), gateEvents: gate.events })
      return
    }
    // Database snapshots: local VACUUM INTO copy, uploaded to cloud storage when configured.
    if (request.method === 'POST' && pathname === '/api/system/backup') {
      if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only organization or project administrators can back up the database.' }); return }
      const result = await createDatabaseBackup({ store, storage, backupDir, keep: DEFAULT_BACKUP_KEEP })
      if (result.uploadError) {
        console.error('Database backup upload failed:', result.uploadError)
        send(response, 502, {
          error: `A local snapshot was created, but uploading it to cloud storage failed. ${result.uploadError}`,
          localBackupCreated: true, fileName: result.fileName,
        })
        return
      }
      store.logActivity({
        projectId: context.projectId !== 'all' ? context.projectId : '', actorId: context.actorId, actorRole: context.role,
        action: result.uploaded ? 'database_backup_uploaded' : 'database_backup_created', entityType: 'system', entityId: result.fileName,
        detail: `${result.fileName} (${result.sizeBytes} bytes) ${result.uploaded ? `backed up to cloud storage (${result.key})` : 'saved locally — cloud storage is not configured'}`,
      })
      send(response, 201, {
        backup: { fileName: result.fileName, sizeBytes: result.sizeBytes, createdAt: result.createdAt, uploaded: result.uploaded, location: result.uploaded ? 'cloud' : 'local' },
      })
      return
    }
    if (request.method === 'GET' && pathname === '/api/system/backups') {
      if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only organization or project administrators can view database backups.' }); return }
      const local = listLocalBackups(backupDir)
      let cloud = []
      let warning = ''
      if (storage.cloud) {
        try {
          cloud = await listCloudBackups(storage)
        } catch (error) {
          console.error('Cloud backup list failed:', error?.message ?? error)
          warning = error instanceof ObjectStorageError && (error.status === 401 || error.status === 403)
            ? 'Cloud storage rejected the server credentials, so cloud backups could not be listed.'
            : 'Cloud storage is unavailable right now, so only local snapshots are listed.'
        }
      }
      send(response, 200, { cloudConfigured: storage.cloud, cloud, local, warning })
      return
    }
    const backupDownloadMatch = pathname.match(/^\/api\/system\/backups\/([^/]+)\/download$/)
    if (backupDownloadMatch && request.method === 'GET') {
      if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only organization or project administrators can download database backups.' }); return }
      const fileName = decodeId(backupDownloadMatch[1])
      let file = null
      try {
        file = await readBackupFile({ storage, backupDir, fileName })
      } catch (error) {
        storageUnavailable(response, error, 'download the backup from cloud storage')
        return
      }
      if (!file) { send(response, 404, { error: 'Backup file not found.' }); return }
      sendBuffer(response, 200, file.bytes, {
        'content-type': 'application/vnd.sqlite3', 'content-length': String(file.bytes.length),
        'content-disposition': `attachment; filename="${file.fileName}"`,
      })
      return
    }
    if (request.method === 'GET' && pathname === '/api/system') {
      let fileSize = 0
      try { fileSize = statSync(databasePath).size } catch { fileSize = 0 }
      const attachmentStats = store.getAttachmentStorageStats()
      send(response, 200, {
        status: 'operational', version: '2.0.0', dataset: store.getDashboard().dataset,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), startedAt: new Date(startedAt).toISOString(),
        node: process.version, platform: process.platform, actorId: context.actorId, role: context.role, authMode: context.authMode,
        database: { engine: 'SQLite (node:sqlite)', mode: 'local embedded', fileSizeBytes: fileSize },
        storage: { ...storage.describe(), attachments: attachmentStats, backupKeep: DEFAULT_BACKUP_KEEP },
        stats: store.getStats(), memory: { rssMb: Math.round(process.memoryUsage().rss / 1048576), heapMb: Math.round(process.memoryUsage().heapUsed / 1048576) },
        ai: biggieStatus(),
        checks: [
          { name: 'API gateway', status: 'operational', detail: 'Responding normally' },
          { name: 'SQLite datastore', status: 'operational', detail: 'WAL-ready embedded database' },
          { name: 'Document storage', status: 'operational', detail: storage.cloud ? `Cloud object storage · bucket "${storage.bucket}"` : 'Local SQLite BLOB storage · cloud optional' },
          { name: 'Biggie engine', status: 'operational', detail: biggieStatus().label },
          { name: 'Gate scanner bridge', status: 'operational', detail: 'Manual & camera QR input available' },
        ],
        recentEvents: mergedAudit(context, 6),
      })
      return
    }

    // Settings
    if (pathname === '/api/settings') {
      const defaults = {
        orgName: 'SANTRA Infra Projects', orgShort: 'SI', orgTagline: 'Your site, your team, your intelligence.',
        region: 'India', timezone: 'Asia/Kolkata', language: 'en', dateFormat: 'DD MMM YYYY',
        currency: 'INR', retentionYears: 7, mfaRequired: true, ssoEnabled: false, ssoProvider: '', sessionTimeout: 30,
        aiLanguage: 'auto', weeklyDigest: true, criticalAlerts: true,
      }
      if (request.method === 'GET') { send(response, 200, { settings: { ...defaults, ...store.getSettings() } }); return }
      if (request.method === 'PATCH') {
        if (!ADMIN_ROLES.has(context.role)) { send(response, 403, { error: 'Only organization or project administrators can change settings.' }); return }
        const body = await readJson(request)
        const allowed = new Set(Object.keys(defaults))
        const entries = Object.entries(body).filter(([key]) => allowed.has(key))
        if (!entries.length) { send(response, 400, { error: 'No supported settings were provided.' }); return }
        for (const [key, value] of entries) store.setSetting(key, value)
        send(response, 200, { settings: { ...defaults, ...store.getSettings() } })
        return
      }
    }

    send(response, 404, { error: 'API route not found.' })
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500
    if (status === 500) console.error('SANTRA API request failed:', error)
    send(response, status, { error: status === 500 ? 'The API could not complete the request.' : error.message, ...(error.extra ?? {}) })
  }
})

server.listen(port, host, () => {
  console.log(`SANTRA API listening on http://${host}:${port}`)
  if (staticApp) console.log('Web app: serving the built app from dist/')
  console.log(`SQLite database: ${databasePath}`)
  console.log(storage.cloud
    ? `Document storage: cloud object storage (bucket "${storage.bucket}" at ${storage.describe().endpointHost}, prefix "${storage.prefix}")`
    : 'Document storage: local SQLite BLOBs (set SENTRAVA_STORAGE_DRIVER=s3 to use free cloud object storage)')
  console.log(`WhatsApp agent: ${agentStatus().label}`)
  if (realSite) console.log('Accounts: real site (administrator account only; demo sign-in is off)')
  if (cloudSync.enabled) console.log(`Database snapshots: uploaded to cloud storage within ${Math.round(cloudSync.intervalMs / 1000)} s of each change${restored?.reason === 'none' ? ' (no snapshot yet, uploading the first one now)' : ''}`)
})
// Upload a database snapshot shortly after each change (and the first one when the cloud has none yet).
const syncer = cloudSync.enabled
  ? startCloudSync({ store, storage, backupDir, intervalMs: cloudSync.intervalMs, keep: cloudSync.keep, uploadNow: restored?.reason === 'none' })
  : null
server.on('error', (error) => {
  console.error(`SANTRA API could not start on port ${port}: ${error.message}`)
  process.exit(1)
})
// Permits whose end time has passed move to Expired (checked at start-up and every minute).
startPermitExpiryTimer(store)

// Webhook-only listener: point a public tunnel here so only /api/whatsapp/webhook is reachable from the internet.
const webhookServer = webhookPort
  ? createServer(async (request, response) => {
    let url
    try { url = new URL(request.url ?? '/', 'http://localhost') } catch { send(response, 400, { error: 'Invalid request URL.' }); return }
    try {
      if (url.pathname === '/api/whatsapp/webhook') { await handleWhatsAppWebhook(request, response, url); return }
      send(response, 404, { error: 'Not found.' })
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500
      if (status === 500) console.error('WhatsApp webhook request failed:', error)
      send(response, status, { error: status === 500 ? 'The webhook could not be processed.' : error.message })
    }
  })
  : null
if (webhookServer) {
  webhookServer.listen(webhookPort, '127.0.0.1', () => {
    console.log(`WhatsApp webhook-only listener on http://127.0.0.1:${webhookPort}/api/whatsapp/webhook (safe to expose through a tunnel)`)
  })
  webhookServer.on('error', (error) => {
    console.error(`WhatsApp webhook listener could not start on port ${webhookPort}: ${error.message}`)
  })
}

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  webhookServer?.close()
  if (syncer) {
    const saved = await syncer.flush()
    console.log(saved ? 'Latest changes saved to cloud storage.' : 'Could not save the latest changes to cloud storage before stopping.')
  }
  const finish = () => { try { store.close() } catch { /* already closed */ } process.exit(0) }
  server.close(finish)
  // Open keep-alive connections can hold close() open; never wait more than a few seconds.
  setTimeout(finish, 5000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
