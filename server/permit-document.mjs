/**
 * Permit to Work documents: the filled-in permit, its compliance checklist, e-signatures and lifecycle.
 *
 * Status changes are written to `records` and `workflow_events` exactly like store.transitionRecord does,
 * so the record history, dashboards and audit log keep working. The signature, the checklist rules and the
 * status change happen in one database transaction.
 */
import { createHash, randomUUID } from 'node:crypto'
import { roleDefinition } from './identity.mjs'
import { validateTransition } from './workflows.mjs'
import {
  DEFAULT_PERMIT_TYPE, GAS_LIMITS, HAZARD_OPTIONS, ISOLATION_KINDS, PERMIT_TYPES, PPE_OPTIONS,
  builtInChecklist, isPermitType, normalizeItemText, permitTypeDefinition, publicTypeDefinition,
} from './permit-catalog.mjs'
import {
  EXPIRABLE_STATUSES, PERMIT_ACTION_LABELS, PERMIT_CHECKER_ROLES, PERMIT_EVIDENCE_LABELS, PERMIT_RECEIVER_ROLES,
  PERMIT_TEMPLATE_ROLES, SIGNATURE_SLOTS, canonicalPermitStatus, findPermitTransition, permitTransitionsFor,
} from './permit-workflow.mjs'

export const PERMIT_LIMITS = {
  maxValidityHours: 24,
  maxExtensions: 2,
  maxExtensionHours: 12,
  earlyStartMinutes: 15,
  maxSignatureBytes: 150 * 1024,
  maxChecklistItems: 250,
  maxUploadItems: 200,
}

const DEFAULT_TIMEZONE = 'Asia/Kolkata'
const DEFAULT_ORG_NAME = 'SENTRAVA Infra Projects'
const RISK_LEVELS = ['Low', 'Medium', 'High', 'Critical']
const HOUR = 3600 * 1000
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const STALE_MESSAGE = 'This permit was changed by someone else. Reload it and try again.'
const ALL_PROJECTS_MESSAGE = 'Choose a project at the top of the page before changing a permit.'

const nowIso = () => new Date().toISOString()
const parseJson = (value, fallback) => {
  try { return JSON.parse(value) ?? fallback } catch { return fallback }
}
const fail = (status, error, extra = {}) => ({ status, error, ...extra })
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const has = (object, key) => isObject(object) && Object.prototype.hasOwnProperty.call(object, key)
const roleLabelOf = (role) => (role === 'system' ? 'System' : roleDefinition(role).label)
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
const definitionFor = (type) => permitTypeDefinition(type) ?? permitTypeDefinition(DEFAULT_PERMIT_TYPE)

/** "3F2A 9C1B 77D0 41E5": the first 64 bits of the SHA-256 of the permit contents, easy to read aloud. */
export const fingerprintOf = (hash) => String(hash ?? '').slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, '$1 ')

// ---------- Time zone helpers: permits are written in the organisation's local time ----------

function validTimeZone(zone) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
    return zone
  } catch {
    return DEFAULT_TIMEZONE
  }
}

function zoneParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date)
  const get = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') }
}

const pad = (value) => String(value).padStart(2, '0')

/** "2026-12-19 08:00" in the organisation's time zone → ISO time, or '' when it is not a date and time. */
export function localTextToIso(text, timeZone = DEFAULT_TIMEZONE) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim())
  if (!match) return ''
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const check = new Date(wall)
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23) return ''
  let guess = wall
  for (let pass = 0; pass < 2; pass += 1) {
    const local = zoneParts(new Date(guess), timeZone)
    const offset = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - guess
    guess = wall - offset
  }
  return new Date(guess).toISOString()
}

export function isoToLocalText(iso, timeZone = DEFAULT_TIMEZONE) {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  const local = zoneParts(new Date(time), timeZone)
  return `${local.year}-${pad(local.month)}-${pad(local.day)} ${pad(local.hour)}:${pad(local.minute)}`
}

function readableTime(iso, timeZone) {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(time))
}

// ---------- Content fingerprint ----------

function stable(value) {
  if (Array.isArray(value)) return value.map(stable)
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]))
  return value
}

/** SHA-256 of everything written on the permit. Stored with each signature, so later changes are visible. */
export function permitContentHash(record, doc) {
  const content = {
    code: record.code, projectId: record.projectId, name: record.name, location: record.location ?? '',
    description: record.description ?? '', owner: record.owner ?? '', permitType: doc.permitType,
    risk: record.meta?.risk ?? '', workParty: record.meta?.workParty ?? '', data: doc.data,
    checklist: doc.checklist.map(({ id, section, text, mandatory, answer, remark }) => ({ id, section, text, mandatory, answer, remark })),
  }
  return createHash('sha256').update(JSON.stringify(stable(content))).digest('hex')
}

// ---------- Checklists ----------

/** Adds `extra` items to `base`, skipping items whose wording is already there. A duplicate marked mandatory makes the item mandatory. */
export function mergeChecklist(base, extra) {
  const items = base.map((item) => ({ section: item.section ?? '', text: item.text, mandatory: Boolean(item.mandatory) }))
  const index = new Map(items.map((item, position) => [normalizeItemText(item.text), position]))
  let added = 0
  let skipped = 0
  for (const item of extra) {
    const key = normalizeItemText(item.text)
    if (!key) { skipped += 1; continue }
    if (index.has(key)) {
      skipped += 1
      if (item.mandatory) items[index.get(key)].mandatory = true
      continue
    }
    index.set(key, items.length)
    items.push({ section: item.section ?? '', text: item.text, mandatory: Boolean(item.mandatory) })
    added += 1
  }
  return { items, added, skipped }
}

/** Checks an uploaded checklist (already read from Excel or CSV in the browser). */
export function sanitizeChecklistItems(input) {
  const issues = []
  if (!Array.isArray(input)) return { issues: ['The checklist must be a list of items.'], items: [], duplicates: 0 }
  if (!input.length) issues.push('The file has no checklist items.')
  if (input.length > PERMIT_LIMITS.maxUploadItems) issues.push(`A file can have up to ${PERMIT_LIMITS.maxUploadItems} items.`)
  const items = []
  const seen = new Map()
  let duplicates = 0
  input.slice(0, PERMIT_LIMITS.maxUploadItems).forEach((raw, position) => {
    const row = position + 1
    if (!isObject(raw)) { issues.push(`Item ${row} is not valid.`); return }
    const text = typeof raw.text === 'string' ? raw.text.replace(/\s+/g, ' ').trim() : ''
    const section = typeof raw.section === 'string' ? raw.section.replace(/\s+/g, ' ').trim() : ''
    if (text.length < 3) { issues.push(`Item ${row} has no requirement text.`); return }
    if (text.length > 400) { issues.push(`Item ${row} is longer than 400 characters.`); return }
    if (section.length > 80) { issues.push(`Item ${row}: the section name is longer than 80 characters.`); return }
    if (raw.mandatory !== undefined && typeof raw.mandatory !== 'boolean') { issues.push(`Item ${row}: mandatory must be yes or no.`); return }
    const key = normalizeItemText(text)
    if (seen.has(key)) {
      duplicates += 1
      if (raw.mandatory) items[seen.get(key)].mandatory = true
      return
    }
    seen.set(key, items.length)
    items.push({ section, text, mandatory: raw.mandatory === true })
  })
  return { issues: issues.slice(0, 8), items, duplicates }
}

/** Fills a permit's checklist from a template, keeping answers already given to items with the same wording. */
export function instantiateChecklist(items, previous = []) {
  const answers = new Map(previous.map((item) => [normalizeItemText(item.text), item]))
  return items.map((item, position) => {
    const before = answers.get(normalizeItemText(item.text))
    const mandatory = Boolean(item.mandatory)
    const answer = before?.answer && !(mandatory && before.answer === 'na') ? before.answer : ''
    return { id: `c${position + 1}`, section: item.section ?? '', text: item.text, mandatory, answer, remark: before?.remark ?? '' }
  })
}

// ---------- Gas tests ----------

const gasKeysRequired = (permitType) => (permitType === 'Confined space' ? ['o2', 'lel', 'h2s', 'co'] : ['o2', 'lel'])

export function gasReadingResult(reading, permitType) {
  const required = gasKeysRequired(permitType)
  const issues = []
  for (const [key, limit] of Object.entries(GAS_LIMITS)) {
    const value = reading?.[key]
    if (value === null || value === undefined || value === '') {
      if (required.includes(key)) issues.push(`${limit.label} not recorded`)
      continue
    }
    const number = Number(value)
    if (limit.min !== undefined && number < limit.min) issues.push(`${limit.label} too low (${number} ${limit.unit})`)
    if (limit.max !== undefined && (key === 'o2' ? number > limit.max : number >= limit.max)) issues.push(`${limit.label} too high (${number} ${limit.unit})`)
  }
  return { pass: issues.length === 0, issues }
}

const latestGasTest = (tests) => [...tests].sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null

// ---------- Input cleaning ----------

function cleanString(issues, value, label, max) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') { issues.push(`${label} must be text.`); return '' }
  const trimmed = value.trim()
  if (trimmed.length > max) { issues.push(`${label} must be ${max} characters or fewer.`); return trimmed.slice(0, max) }
  return trimmed
}

function cleanIso(issues, value, label) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) { issues.push(`${label} is not a valid date and time.`); return '' }
  return new Date(Date.parse(value)).toISOString()
}

function cleanList(issues, value, label, { max = 30, itemMax = 80 } = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) { issues.push(`${label} must be a list.`); return [] }
  const seen = new Set()
  const list = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.replace(/\s+/g, ' ').trim().slice(0, itemMax)
    if (trimmed && !seen.has(trimmed.toLowerCase())) { seen.add(trimmed.toLowerCase()); list.push(trimmed) }
  }
  if (list.length > max) issues.push(`${label}: choose up to ${max}.`)
  return list.slice(0, max)
}

const idPattern = /^[A-Za-z0-9_-]{1,40}$/
const cleanId = (value) => (typeof value === 'string' && idPattern.test(value) ? value : randomUUID().slice(0, 8))

function cleanNumber(issues, value, label, max) {
  if (value === undefined || value === null || value === '') return null
  const number = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isFinite(number) || number < 0 || number > max) { issues.push(`${label} must be a number from 0 to ${max}.`); return null }
  return Math.round(number * 100) / 100
}

function cleanWorkers(issues, value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) { issues.push('Workers must be a list.'); return [] }
  if (value.length > 60) issues.push('Add up to 60 workers on one permit.')
  return value.slice(0, 60).filter(isObject).map((worker) => ({
    name: cleanString(issues, worker.name, 'Worker name', 80),
    idNo: cleanString(issues, worker.idNo, 'Worker ID number', 40),
  })).filter((worker) => worker.name)
}

function cleanIsolations(issues, value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) { issues.push('Isolation points must be a list.'); return [] }
  if (value.length > 20) issues.push('Add up to 20 isolation points on one permit.')
  return value.slice(0, 20).filter(isObject).map((point) => {
    const kind = typeof point.kind === 'string' && ISOLATION_KINDS.includes(point.kind) ? point.kind : ISOLATION_KINDS[0]
    return {
      id: cleanId(point.id), point: cleanString(issues, point.point, 'Isolation point', 160), kind,
      lockNo: cleanString(issues, point.lockNo, 'Lock number', 40), tagNo: cleanString(issues, point.tagNo, 'Tag number', 40),
      isolatedBy: cleanString(issues, point.isolatedBy, 'Isolated by', 80), verified: point.verified === true,
    }
  }).filter((point) => point.point)
}

function cleanGasTests(issues, value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) { issues.push('Gas tests must be a list.'); return [] }
  if (value.length > 40) issues.push('Record up to 40 gas tests on one permit.')
  return value.slice(0, 40).filter(isObject).map((reading) => {
    const entry = {
      id: cleanId(reading.id), at: cleanIso(issues, reading.at, 'Gas test time') || nowIso(),
      o2: cleanNumber(issues, reading.o2, 'Oxygen', 100), lel: cleanNumber(issues, reading.lel, 'Flammable gas (LEL)', 100),
      h2s: cleanNumber(issues, reading.h2s, 'Hydrogen sulphide', 1000), co: cleanNumber(issues, reading.co, 'Carbon monoxide', 5000),
      testedBy: cleanString(issues, reading.testedBy, 'Tested by', 80),
    }
    if (entry.o2 === null && entry.lel === null && entry.h2s === null && entry.co === null) issues.push('Each gas test needs at least one reading.')
    if (!entry.testedBy) issues.push('Each gas test needs the name of the person who tested.')
    return entry
  })
}

function cleanTypeFields(issues, value, definition) {
  if (value === undefined || value === null) return {}
  if (!isObject(value)) { issues.push('Permit type details must be an object.'); return {} }
  const result = {}
  for (const field of definition.fields) {
    const raw = value[field.key]
    if (raw === undefined || raw === null || raw === '') continue
    if (field.kind === 'multi') {
      const list = cleanList(issues, raw, field.label, { max: field.options.length }).filter((item) => field.options.includes(item))
      if (list.length) result[field.key] = list
      continue
    }
    const text = cleanString(issues, raw, field.label, field.kind === 'textarea' ? 1000 : 300)
    if (field.kind === 'select' && text && !field.options.includes(text)) { issues.push(`${field.label} must be one of: ${field.options.join(', ')}.`); continue }
    if (text) result[field.key] = text
  }
  return result
}

function applyChecklistAnswers(issues, input, checklist) {
  if (input === undefined) return checklist
  if (!Array.isArray(input)) { issues.push('Checklist answers must be a list.'); return checklist }
  const byId = new Map(input.filter(isObject).map((entry) => [entry.id, entry]))
  return checklist.map((item, position) => {
    const entry = byId.get(item.id)
    if (!entry) return item
    const answer = entry.answer === undefined ? item.answer : entry.answer
    if (!['', 'yes', 'no', 'na'].includes(answer)) { issues.push(`Checklist item ${position + 1}: choose Yes, No or N/A.`); return item }
    if (item.mandatory && answer === 'na') { issues.push(`Checklist item ${position + 1} is mandatory, so it cannot be N/A.`); return item }
    const remark = entry.remark === undefined ? item.remark : cleanString(issues, entry.remark, `Remark for item ${position + 1}`, 300)
    return { ...item, answer, remark }
  })
}

const emptyData = () => ({
  validFromAt: '', validToAt: '', workers: [], equipment: '', hazards: [], hazardsOther: '', precautions: '',
  ppe: [], ppeOther: '', isolationRequired: false, isolations: [], gasTests: [], typeFields: {}, emergencyContact: '', safetyRemarks: '',
})
const normalizeData = (raw) => ({ ...emptyData(), ...(isObject(raw) ? raw : {}) })

/** Old permits have no permit type: guess it from the title so the right checklist is used. */
export function inferPermitType(record) {
  if (isPermitType(record.meta?.permitType)) return record.meta.permitType
  const text = `${record.name ?? ''} ${record.description ?? ''}`.toLowerCase()
  if (/hot work|weld|gas cutting|grinding|brazing/.test(text)) return 'Hot work'
  if (/confined|sump|manhole|tank entry/.test(text)) return 'Confined space'
  if (/height|scaffold|platform|roof/.test(text)) return 'Work at height'
  if (/electric|isolation|loto|lock ?out|panel/.test(text)) return 'Electrical'
  if (/excavat|trench|digging/.test(text)) return 'Excavation'
  if (/crane|lifting|rigging|hoist/.test(text)) return 'Lifting'
  return DEFAULT_PERMIT_TYPE
}

const toDocument = (row) => ({
  recordId: row.record_id, projectId: row.project_id, permitType: row.permit_type,
  data: normalizeData(parseJson(row.data_json, {})), checklist: parseJson(row.checklist_json, []),
  checklistSource: parseJson(row.checklist_source_json, {}), revision: row.revision,
  createdAt: row.created_at, updatedAt: row.updated_at, updatedBy: row.updated_by,
})

const toSignature = (row) => ({
  id: row.id, slot: row.slot, label: SIGNATURE_SLOTS[row.slot]?.label ?? row.slot, boxRole: SIGNATURE_SLOTS[row.slot]?.role ?? '',
  signerId: row.signer_id, signerName: row.signer_name, signerRole: row.signer_role, signerRoleLabel: row.signer_role_label || roleLabelOf(row.signer_role),
  method: row.method, image: row.image, typedName: row.typed_name, statement: row.statement, detail: parseJson(row.detail_json, {}),
  contentHash: row.content_hash, fingerprint: fingerprintOf(row.content_hash), revision: row.revision, eventId: row.event_id,
  signedAt: row.signed_at, voidedAt: row.voided_at ?? null, voidReason: row.void_reason ?? '',
})

const ACTION_BUTTONS = {
  activate_permit: 'Start work', suspend_permit: 'Stop work', resume_permit: 'Resume work', reject_permit: 'Send back', cancel_permit: 'Cancel permit',
}

const STEP_DEFINITIONS = [
  { key: 'request', label: 'Request', who: 'Permit receiver' },
  { key: 'check', label: 'Safety check', who: 'Safety officer' },
  { key: 'approve', label: 'Approval', who: 'Permit issuer' },
  { key: 'start', label: 'Start work', who: 'Permit receiver' },
  { key: 'handback', label: 'Hand-back', who: 'Permit receiver' },
  { key: 'closure', label: 'Closure', who: 'Safety officer' },
]
const STATUS_RANK = { Draft: 0, Submitted: 1, 'Safety checked': 2, Approved: 3, Active: 4, Suspended: 4, Expired: 4, Closed: 6 }

/**
 * `deps` are store functions: getRecord(id, projectIds), getProject(id), getSettings(), getWorkflowHistory(id, projectIds), logActivity(entry).
 */
export function createPermitStore(db, deps) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS permit_documents (
      record_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, permit_type TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}', checklist_json TEXT NOT NULL DEFAULT '[]', checklist_source_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS permit_signatures (
      id TEXT PRIMARY KEY, record_id TEXT NOT NULL, project_id TEXT NOT NULL, slot TEXT NOT NULL,
      signer_id TEXT NOT NULL, signer_user_id TEXT NOT NULL DEFAULT '', signer_name TEXT NOT NULL, signer_role TEXT NOT NULL,
      signer_role_label TEXT NOT NULL DEFAULT '', method TEXT NOT NULL, image TEXT NOT NULL DEFAULT '', typed_name TEXT NOT NULL DEFAULT '',
      statement TEXT NOT NULL DEFAULT '', detail_json TEXT NOT NULL DEFAULT '{}', content_hash TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      event_id TEXT NOT NULL DEFAULT '', signed_at TEXT NOT NULL, voided_at TEXT, void_reason TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_permit_signatures_record ON permit_signatures(record_id, signed_at);
    CREATE TABLE IF NOT EXISTS permit_checklist_templates (
      permit_type TEXT PRIMARY KEY, mode TEXT NOT NULL, items_json TEXT NOT NULL, source_name TEXT NOT NULL DEFAULT '',
      item_count INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '', updated_by_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
    );
  `)

  const sql = {
    document: db.prepare('SELECT * FROM permit_documents WHERE record_id = ?'),
    insertDocument: db.prepare(`INSERT OR IGNORE INTO permit_documents
      (record_id, project_id, permit_type, data_json, checklist_json, checklist_source_json, revision, created_at, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, '')`),
    refreshChecklist: db.prepare('UPDATE permit_documents SET permit_type = ?, checklist_json = ?, checklist_source_json = ?, revision = revision + 1, updated_at = ? WHERE record_id = ?'),
    saveDocument: db.prepare('UPDATE permit_documents SET permit_type = ?, data_json = ?, checklist_json = ?, checklist_source_json = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE record_id = ?'),
    saveData: db.prepare('UPDATE permit_documents SET data_json = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE record_id = ?'),
    signatures: db.prepare('SELECT * FROM permit_signatures WHERE record_id = ? ORDER BY signed_at, rowid'),
    insertSignature: db.prepare(`INSERT INTO permit_signatures
      (id, record_id, project_id, slot, signer_id, signer_user_id, signer_name, signer_role, signer_role_label, method, image, typed_name, statement, detail_json, content_hash, revision, event_id, signed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    voidSignatures: db.prepare('UPDATE permit_signatures SET voided_at = ?, void_reason = ? WHERE record_id = ? AND voided_at IS NULL'),
    template: db.prepare('SELECT * FROM permit_checklist_templates WHERE permit_type = ?'),
    saveTemplate: db.prepare(`INSERT INTO permit_checklist_templates (permit_type, mode, items_json, source_name, item_count, updated_by, updated_by_name, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(permit_type) DO UPDATE SET mode = excluded.mode, items_json = excluded.items_json, source_name = excluded.source_name,
        item_count = excluded.item_count, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at`),
    deleteTemplate: db.prepare('DELETE FROM permit_checklist_templates WHERE permit_type = ?'),
    status: db.prepare('UPDATE records SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?'),
    statusAndMeta: db.prepare('UPDATE records SET status = ?, meta_json = ?, due_date = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?'),
    recordFields: db.prepare('UPDATE records SET name = ?, location = ?, description = ?, owner = ?, meta_json = ?, due_date = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?'),
    event: db.prepare('INSERT INTO workflow_events (id, project_id, record_id, actor_id, actor_role, action, from_status, to_status, reason, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    lastRequestEvent: db.prepare("SELECT actor_id FROM workflow_events WHERE record_id = ? AND action IN ('request_permit', 'submit_for_approval') ORDER BY rowid DESC LIMIT 1"),
    notification: db.prepare('INSERT INTO notifications (id, project_id, type, title, body, severity, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'),
    userName: db.prepare('SELECT display_name FROM users WHERE username = ?'),
    expirable: db.prepare(`SELECT r.id, r.project_id, r.reference, r.name, r.status, r.version, r.meta_json, d.data_json
      FROM records r LEFT JOIN permit_documents d ON d.record_id = r.id
      WHERE r.record_type = 'permit' AND r.status IN (${EXPIRABLE_STATUSES.map(() => '?').join(', ')})`),
  }

  const orgSettings = () => {
    const settings = deps.getSettings?.() ?? {}
    const orgName = typeof settings.orgName === 'string' && settings.orgName.trim() ? settings.orgName.trim() : DEFAULT_ORG_NAME
    return { orgName, timeZone: validTimeZone(typeof settings.timezone === 'string' && settings.timezone ? settings.timezone : DEFAULT_TIMEZONE) }
  }

  function transaction(work) {
    db.exec('BEGIN')
    try {
      const result = work()
      if (result?.error) { db.exec('ROLLBACK'); return result }
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // ---------- Checklist templates ----------

  function effectiveTemplate(type) {
    const definition = definitionFor(type)
    const row = sql.template.get(definition.type)
    if (!row) {
      return { items: builtInChecklist(definition.type), source: { kind: 'built-in', sourceForm: definition.sourceForm } }
    }
    return {
      items: parseJson(row.items_json, []),
      source: {
        kind: 'company', mode: row.mode, sourceName: row.source_name, sourceForm: definition.sourceForm,
        updatedAt: row.updated_at, updatedByName: row.updated_by_name,
      },
    }
  }

  function listChecklistTemplates() {
    return PERMIT_TYPES.map((definition) => {
      const row = sql.template.get(definition.type)
      const effective = effectiveTemplate(definition.type)
      return {
        type: definition.type, title: definition.title, sourceForm: definition.sourceForm,
        builtInCount: definition.checklist.length,
        company: row ? { mode: row.mode, sourceName: row.source_name, itemCount: row.item_count, updatedAt: row.updated_at, updatedByName: row.updated_by_name } : null,
        items: effective.items,
        mandatoryCount: effective.items.filter((item) => item.mandatory).length,
      }
    })
  }

  function saveChecklistTemplate(type, input, context) {
    if (!PERMIT_TEMPLATE_ROLES.includes(context.role)) return fail(403, 'Only admins and safety managers can change permit checklists.')
    if (!isPermitType(type)) return fail(404, 'This permit type does not exist.')
    if (!isObject(input)) return fail(400, 'Send the checklist as an object.')
    if (input.mode !== 'merge' && input.mode !== 'replace') return fail(400, 'Choose whether to add the items to the current checklist or replace it.')
    const cleaned = sanitizeChecklistItems(input.items)
    if (cleaned.issues.length) return fail(400, 'The checklist was not saved.', { details: cleaned.issues })
    const current = effectiveTemplate(type).items
    const result = input.mode === 'merge'
      ? mergeChecklist(current, cleaned.items)
      : { items: cleaned.items, added: cleaned.items.length, skipped: 0 }
    if (result.items.length > PERMIT_LIMITS.maxChecklistItems) {
      return fail(400, `A permit checklist can have up to ${PERMIT_LIMITS.maxChecklistItems} items. This would make ${result.items.length}.`)
    }
    const sourceName = typeof input.sourceName === 'string' ? input.sourceName.trim().slice(0, 120) : ''
    const now = nowIso()
    sql.saveTemplate.run(type, input.mode, JSON.stringify(result.items), sourceName, result.items.length, context.actorId, context.name || context.actorId, now)
    deps.logActivity?.({
      projectId: '', actorId: context.actorId, actorRole: context.role, action: 'permit_checklist_saved', entityType: 'permit', entityId: type,
      detail: `${type} checklist ${input.mode === 'merge' ? 'updated' : 'replaced'} from ${sourceName || 'an uploaded file'}: ${result.items.length} items.`,
    })
    return {
      ok: true, added: result.added, skipped: result.skipped + cleaned.duplicates, total: result.items.length,
      template: listChecklistTemplates().find((entry) => entry.type === type),
    }
  }

  function resetChecklistTemplate(type, context) {
    if (!PERMIT_TEMPLATE_ROLES.includes(context.role)) return fail(403, 'Only admins and safety managers can change permit checklists.')
    if (!isPermitType(type)) return fail(404, 'This permit type does not exist.')
    const removed = sql.deleteTemplate.run(type).changes > 0
    if (removed) {
      deps.logActivity?.({ projectId: '', actorId: context.actorId, actorRole: context.role, action: 'permit_checklist_reset', entityType: 'permit', entityId: type, detail: `${type} checklist reset to the built-in list.` })
    }
    return { ok: true, removed, template: listChecklistTemplates().find((entry) => entry.type === type) }
  }

  // ---------- Loading ----------

  function createDocument(record) {
    const { timeZone } = orgSettings()
    const permitType = inferPermitType(record)
    const definition = definitionFor(permitType)
    const template = effectiveTemplate(permitType)
    const data = emptyData()
    data.validFromAt = localTextToIso(record.meta?.validFrom, timeZone)
    data.validToAt = localTextToIso(record.meta?.validTo, timeZone)
    data.isolationRequired = record.meta?.isolationRequired === 'Yes' || (record.meta?.isolationRequired !== 'No' && definition.isolation)
    // A new permit starts with the usual hazards and PPE for its type ticked; older permits show only what was recorded.
    if (canonicalPermitStatus(record.status) === 'Draft') {
      data.hazards = [...definition.hazards]
      data.ppe = [...definition.ppe]
    }
    const now = nowIso()
    sql.insertDocument.run(record.id, record.projectId, permitType, JSON.stringify(data), JSON.stringify(instantiateChecklist(template.items)), JSON.stringify(template.source), now, now)
    return toDocument(sql.document.get(record.id))
  }

  function ensureDocument(record) {
    const row = sql.document.get(record.id)
    if (!row) return createDocument(record)
    const doc = toDocument(row)
    // The permit type was changed with the general edit form while still a draft: switch to that type's checklist.
    const wanted = record.meta?.permitType
    if (canonicalPermitStatus(record.status) === 'Draft' && isPermitType(wanted) && wanted !== doc.permitType) {
      const template = effectiveTemplate(wanted)
      const checklist = instantiateChecklist(template.items, doc.checklist)
      sql.refreshChecklist.run(wanted, JSON.stringify(checklist), JSON.stringify(template.source), nowIso(), record.id)
      return toDocument(sql.document.get(record.id))
    }
    return doc
  }

  function load(id, projectIds) {
    const record = deps.getRecord(id, projectIds)
    if (!record || record.type !== 'permit') return null
    return { record, doc: ensureDocument(record) }
  }

  const listSignatures = (recordId) => sql.signatures.all(recordId).map(toSignature)

  function requesterOf(recordId, active) {
    return active.find((signature) => signature.slot === 'request')?.signerId ?? sql.lastRequestEvent.get(recordId)?.actor_id ?? ''
  }

  function historyFor(record) {
    const names = new Map()
    const nameOf = (actorId) => {
      if (actorId === 'system') return 'SENTRAVA (automatic)'
      if (!names.has(actorId)) names.set(actorId, sql.userName.get(actorId)?.display_name ?? actorId)
      return names.get(actorId)
    }
    return (deps.getWorkflowHistory?.(record.id, [record.projectId]) ?? []).map((event) => ({
      ...event, label: PERMIT_ACTION_LABELS[event.action] ?? event.action.replace(/_/g, ' '),
      actorName: nameOf(event.actorId), actorRoleLabel: roleLabelOf(event.actorRole),
    }))
  }

  // ---------- Rules ----------

  function requestMissing(record, doc, now) {
    const missing = []
    const data = doc.data
    const definition = definitionFor(doc.permitType)
    if (!String(record.owner ?? '').trim()) missing.push('Name the permit receiver.')
    if (!String(record.location ?? '').trim()) missing.push('Add the exact work location.')
    if (!String(record.description ?? '').trim()) missing.push('Describe the work to be done.')
    const from = Date.parse(data.validFromAt)
    const to = Date.parse(data.validToAt)
    if (!Number.isFinite(from) || !Number.isFinite(to)) missing.push('Set when the permit starts and ends.')
    else if (to <= from) missing.push('The end time must be after the start time.')
    else {
      if (to - from > PERMIT_LIMITS.maxValidityHours * HOUR) missing.push(`A permit can be valid for ${PERMIT_LIMITS.maxValidityHours} hours at most. It can be extended later.`)
      if (to <= now) missing.push('The end time has already passed. Choose a new time.')
    }
    if (!String(record.meta?.workParty ?? '').trim() && !data.workers.length) missing.push('Name the contractor or work party, or add the workers.')
    if (!data.hazards.length && !data.hazardsOther.trim()) missing.push('Tick the hazards of this work.')
    if (!data.ppe.length && !data.ppeOther.trim()) missing.push('Tick the PPE the workers need.')
    if (data.isolationRequired && !data.isolations.length) missing.push('List the isolation points.')
    for (const field of definition.fields.filter((item) => item.required)) {
      const value = data.typeFields?.[field.key]
      if (Array.isArray(value) ? !value.length : !String(value ?? '').trim()) missing.push(`Fill in "${field.label}".`)
    }
    return missing
  }

  function checkMissing(record, doc, now) {
    const missing = requestMissing(record, doc, now)
    const definition = definitionFor(doc.permitType)
    const unanswered = doc.checklist.filter((item) => !item.answer).length
    if (unanswered) missing.push(`Answer ${plural(unanswered, 'more checklist item', 'more checklist items')}.`)
    const noReason = doc.checklist.filter((item) => item.answer === 'no' && !String(item.remark ?? '').trim()).length
    if (noReason) missing.push(`Give a reason for every "No" answer (${noReason} missing).`)
    if (definition.gasTest && !doc.data.gasTests.length) missing.push('Record a gas test reading.')
    if (doc.data.isolationRequired) {
      if (doc.data.isolations.some((point) => !point.lockNo || !point.tagNo)) missing.push('Add the lock and tag number for every isolation point.')
      if (doc.data.isolations.some((point) => !point.verified)) missing.push('Confirm every isolation point is tested and verified.')
    }
    return missing
  }

  function approvalBlockers(record, doc, now) {
    const blockers = []
    const notYes = doc.checklist.filter((item) => item.mandatory && item.answer !== 'yes').length
    if (notYes) blockers.push(`${plural(notYes, 'mandatory checklist item is', 'mandatory checklist items are')} not ticked "Yes".`)
    if (definitionFor(doc.permitType).gasTest && doc.data.gasTests.length) {
      const result = gasReadingResult(latestGasTest(doc.data.gasTests), doc.permitType)
      if (!result.pass) blockers.push(`The latest gas test is not safe: ${result.issues.join(', ')}.`)
    }
    for (const item of checkMissing(record, doc, now)) if (!blockers.includes(item)) blockers.push(item)
    return blockers
  }

  function slotRequirements(record, doc, slot, now) {
    if (slot === 'request') return requestMissing(record, doc, now)
    if (slot === 'check') return checkMissing(record, doc, now)
    if (slot === 'approve') return approvalBlockers(record, doc, now)
    return []
  }

  function orderMessage(slot, status, active) {
    if (status === 'Closed' || status === 'Cancelled') return 'This permit is closed, so it cannot be signed.'
    if (slot !== 'extension' && active.some((signature) => signature.slot === slot)) return 'This box is already signed.'
    switch (slot) {
      case 'request': return 'The request is signed while the permit is a draft.'
      case 'check': return status === 'Draft' ? 'The permit receiver must sign the request first.' : 'The safety check is already done.'
      case 'approve':
        if (status === 'Draft') return 'The permit receiver must sign the request first.'
        if (status === 'Submitted') return 'The safety officer must check and sign the permit first.'
        return 'This permit is already approved.'
      case 'extension': return 'Only a permit with work in progress can be extended.'
      case 'handback': return status === 'Approved' ? 'Start the work before handing the permit back.' : 'The permit must be approved and started before it can be handed back.'
      case 'closure': return 'The permit receiver must hand back the permit first.'
      default: return 'This box cannot be signed now.'
    }
  }

  /** Order, role and separation-of-duties rules for one signature box. Returns null when the box may be signed. */
  function slotGate(record, active, slot, context) {
    const box = SIGNATURE_SLOTS[slot]
    const status = canonicalPermitStatus(record.status)
    const transition = permitTransitionsFor(record.status).find((candidate) => candidate.sign === slot)
    const signed = (key) => active.find((signature) => signature.slot === key)
    if (!transition) return fail(409, orderMessage(slot, status, active))
    if (!transition.roles.includes(context.role)) return fail(403, `The "${box.label}" box is signed by the ${box.role.toLowerCase()}. Your role cannot sign it.`)
    const requester = requesterOf(record.id, active)
    if (slot === 'check' && requester && requester === context.actorId) return fail(403, 'You requested this permit, so a different person must do the safety check.')
    if (slot === 'approve') {
      if (requester && requester === context.actorId) return fail(403, 'You requested this permit, so a different person must approve it.')
      if (signed('check')?.signerId === context.actorId) return fail(403, 'You did the safety check, so a different person must approve this permit.')
    }
    if (slot === 'extension') {
      if (signed('handback')) return fail(409, 'This permit was handed back, so it cannot be extended.')
      if (requester && requester === context.actorId) return fail(403, 'You requested this permit, so a different person must extend it.')
    }
    if (slot === 'handback' && signed('handback')) return fail(409, 'This permit is already handed back.')
    if (slot === 'closure') {
      const handback = signed('handback')
      if (!handback) return fail(409, 'The permit receiver must hand back the permit first.')
      if (handback.signerId === context.actorId) return fail(403, 'You handed this permit back, so a different person must close it.')
    }
    return null
  }

  function actionGate(record, doc, active, action, now) {
    const { timeZone } = orgSettings()
    const handedBack = active.some((signature) => signature.slot === 'handback')
    if (['activate_permit', 'suspend_permit', 'resume_permit'].includes(action) && handedBack) return 'This permit was handed back. Close it instead.'
    if (action === 'activate_permit' || action === 'resume_permit') {
      const from = Date.parse(doc.data.validFromAt)
      const to = Date.parse(doc.data.validToAt)
      if (Number.isFinite(to) && to <= now) return 'The permit validity has ended.'
      if (action === 'activate_permit' && Number.isFinite(from) && from - now > PERMIT_LIMITS.earlyStartMinutes * 60000) {
        return `Work can start from ${readableTime(doc.data.validFromAt, timeZone)}.`
      }
    }
    return ''
  }

  function editScope(record, doc, context) {
    if (!context || context.projectId === 'all') return 'none'
    const status = canonicalPermitStatus(record.status)
    if (status === 'Draft' && PERMIT_RECEIVER_ROLES.includes(context.role)) return 'full'
    if (status === 'Submitted' && PERMIT_CHECKER_ROLES.includes(context.role)) return 'checklist'
    if (['Approved', 'Active', 'Suspended'].includes(status) && PERMIT_CHECKER_ROLES.includes(context.role) && definitionFor(doc.permitType).gasTest) return 'gas'
    return 'none'
  }

  function editRefusal(record, context) {
    const status = canonicalPermitStatus(record.status)
    if (status === 'Draft') return 'Your role cannot change this permit.'
    if (status === 'Submitted') return 'Only the safety officer can change the checklist now. Other details are locked once the request is signed.'
    if (['Closed', 'Cancelled', 'Expired'].includes(status)) return 'This permit is finished, so it cannot be changed.'
    if (PERMIT_CHECKER_ROLES.includes(context.role)) return 'This permit is signed and locked. Send it back to make changes.'
    return 'This permit is signed and locked.'
  }

  function syncMeta(meta, doc, timeZone) {
    const definition = definitionFor(doc.permitType)
    const next = { ...meta, permitType: doc.permitType }
    if (doc.data.validFromAt) next.validFrom = isoToLocalText(doc.data.validFromAt, timeZone)
    if (doc.data.validToAt) next.validTo = isoToLocalText(doc.data.validToAt, timeZone)
    next.isolationRequired = doc.data.isolationRequired ? 'Yes' : 'No'
    if (definition.gasTest) {
      const latest = latestGasTest(doc.data.gasTests)
      next.gasTest = latest ? (gasReadingResult(latest, doc.permitType).pass ? 'Passed' : 'Failed') : ''
    } else {
      next.gasTest = 'Not required'
    }
    next.fireWatch = doc.permitType === 'Hot work' ? (doc.data.typeFields?.fireWatcher ? 'In place' : 'Required') : 'Not required'
    return next
  }

  function notify(record, { type, title, body, severity }) {
    sql.notification.run(randomUUID(), record.projectId, type, title.slice(0, 160), body.slice(0, 400), severity, 'Permit to Work', nowIso())
  }

  function notifyFor(record, action, { by, reason = '', data, timeZone }) {
    const code = record.code
    const name = record.name
    const until = data?.validToAt ? readableTime(data.validToAt, timeZone) : ''
    const messages = {
      request_permit: { type: 'approval', severity: 'warning', title: `${code} needs a safety check`, body: `${name} · requested by ${by}.` },
      safety_check_permit: { type: 'approval', severity: 'warning', title: `${code} is ready for approval`, body: `${name} · safety check signed by ${by}.` },
      approve_permit: { type: 'update', severity: 'success', title: `${code} is approved`, body: `${name} · approved by ${by}${until ? `. Valid until ${until}` : ''}.` },
      extend_permit: { type: 'update', severity: 'info', title: `${code} extended`, body: `${name} · now valid until ${until} (${by}).` },
      reject_permit: { type: 'alert', severity: 'warning', title: `${code} was sent back`, body: `${name} · ${by}: ${reason}` },
      suspend_permit: { type: 'alert', severity: 'critical', title: `${code} suspended: stop work`, body: `${name} · ${by}: ${reason}` },
      resume_permit: { type: 'update', severity: 'info', title: `${code} resumed`, body: `${name} · ${by}: ${reason}` },
      cancel_permit: { type: 'alert', severity: 'info', title: `${code} was cancelled`, body: `${name} · ${by}: ${reason}` },
      hand_back_permit: { type: 'approval', severity: 'warning', title: `${code} handed back: ready to close`, body: `${name} · handed back by ${by}. Inspect the area and close the permit.` },
      close_permit: { type: 'update', severity: 'success', title: `${code} is closed`, body: `${name} · closed by ${by}.` },
    }
    if (messages[action]) notify(record, messages[action])
  }

  // ---------- Progress for the stepper ----------

  function buildProgress(record, doc, active, history, capabilities, now) {
    const { timeZone } = orgSettings()
    const status = canonicalPermitStatus(record.status)
    const signed = (slot) => active.find((signature) => signature.slot === slot)
    const event = (action) => history.find((entry) => entry.action === action)
    const cancelledFrom = status === 'Cancelled' ? canonicalPermitStatus(event('cancel_permit')?.fromStatus ?? 'Draft') : null
    const rank = status === 'Cancelled' ? (STATUS_RANK[cancelledFrom] ?? 0) : (STATUS_RANK[status] ?? 0)
    const handedBack = Boolean(signed('handback'))
    const started = Boolean(event('activate_permit')) || (rank >= 4 && !signed('approve'))
    const done = {
      request: rank >= 1, check: rank >= 2, approve: rank >= 3,
      start: status === 'Closed' || started, handback: status === 'Closed' || handedBack, closure: status === 'Closed',
    }
    const signerFor = { request: signed('request'), check: signed('check'), approve: signed('approve'), handback: signed('handback'), closure: signed('closure') }
    const activated = event('activate_permit')
    let currentFound = status === 'Cancelled' || status === 'Closed'
    const steps = STEP_DEFINITIONS.map((definition) => {
      const signature = signerFor[definition.key]
      const base = {
        ...definition,
        signer: signature ? { name: signature.signerName, roleLabel: signature.signerRoleLabel, at: signature.signedAt, method: signature.method } : null,
      }
      if (definition.key === 'start' && activated) base.signer = { name: activated.actorName, roleLabel: activated.actorRoleLabel, at: activated.createdAt, method: 'confirmed' }
      if (done[definition.key]) return { ...base, state: 'done' }
      if (!currentFound) {
        currentFound = true
        return { ...base, state: ['Suspended', 'Expired'].includes(status) ? 'paused' : 'current' }
      }
      return { ...base, state: status === 'Cancelled' ? 'skipped' : 'upcoming' }
    })

    const signNext = (slot, title) => {
      const entry = capabilities.sign.find((item) => item.slot === slot)
      return { title, who: SIGNATURE_SLOTS[slot].role, slot, byYou: Boolean(entry?.allowed), missing: entry?.missing ?? [], blocked: entry?.blocked ?? '' }
    }
    const actionNext = (action, who, title) => {
      const entry = capabilities.actions.find((item) => item.action === action)
      return { title, who, action, byYou: Boolean(entry && !entry.blocked), missing: entry?.blocked ? [entry.blocked] : [], blocked: '' }
    }
    let next
    switch (status) {
      case 'Draft': next = signNext('request', 'Fill in the permit. Then the permit receiver signs the request.'); break
      case 'Submitted': next = signNext('check', 'The safety officer checks the site, answers the checklist and signs.'); break
      case 'Safety checked': next = signNext('approve', 'The permit issuer reviews the permit and signs to approve it.'); break
      case 'Approved': next = actionNext('activate_permit', 'Permit receiver', 'Give a toolbox talk and display the permit at the work spot. Then start work.'); break
      case 'Active': next = handedBack
        ? signNext('closure', 'The safety officer inspects the area and signs to close the permit.')
        : signNext('handback', 'Work is in progress. When it is finished, the permit receiver hands the permit back.'); break
      case 'Suspended': next = handedBack
        ? signNext('closure', 'The safety officer inspects the area and signs to close the permit.')
        : actionNext('resume_permit', 'Permit issuer', 'Work is stopped. The permit issuer can resume it once it is safe again.'); break
      case 'Expired': next = handedBack
        ? signNext('closure', 'The safety officer inspects the area and signs to close the permit.')
        : signNext('handback', 'The permit has expired. Stop work, then hand the permit back so it can be closed.'); break
      case 'Closed': next = { title: 'This permit is closed. It is kept as a record.', who: '', byYou: false, missing: [], blocked: '' }; break
      default: next = { title: 'This permit was cancelled. It is kept as a record.', who: '', byYou: false, missing: [], blocked: '' }
    }

    let banner = null
    const latest = history[0]
    if (status === 'Draft' && latest?.action === 'reject_permit') banner = { tone: 'warning', title: 'Sent back for changes', detail: `${latest.actorName}: ${latest.reason}`, at: latest.createdAt }
    if (status === 'Suspended') {
      const suspended = event('suspend_permit')
      banner = { tone: 'critical', title: 'Work is stopped', detail: suspended ? `${suspended.actorName}: ${suspended.reason}` : 'This permit is suspended.', at: suspended?.createdAt ?? '' }
    }
    if (status === 'Expired') {
      banner = { tone: 'critical', title: 'This permit has expired', detail: doc.data.validToAt ? `The validity ended at ${readableTime(doc.data.validToAt, timeZone)}. No work is allowed.` : 'No work is allowed.', at: event('expire_permit')?.createdAt ?? '' }
    }
    if (status === 'Cancelled') {
      const cancelled = event('cancel_permit')
      banner = { tone: 'neutral', title: 'Cancelled', detail: cancelled ? `${cancelled.actorName}: ${cancelled.reason}` : 'This permit was cancelled.', at: cancelled?.createdAt ?? '' }
    }
    if (status === 'Closed') {
      const closure = signed('closure')
      banner = { tone: 'success', title: 'Closed', detail: closure ? `Closed by ${closure.signerName}. The area was inspected and found safe.` : 'This permit is closed.', at: closure?.signedAt ?? '' }
    }
    if (status === 'Approved' && Number.isFinite(Date.parse(doc.data.validToAt)) && Date.parse(doc.data.validToAt) - now < 2 * HOUR) {
      banner = { tone: 'warning', title: 'Ends soon', detail: `This permit ends at ${readableTime(doc.data.validToAt, timeZone)}.`, at: '' }
    }
    if (status === 'Active' && !handedBack && Number.isFinite(Date.parse(doc.data.validToAt)) && Date.parse(doc.data.validToAt) - now < HOUR) {
      banner = { tone: 'warning', title: 'Ends within the hour', detail: `This permit ends at ${readableTime(doc.data.validToAt, timeZone)}. Extend it or hand it back.`, at: '' }
    }
    return { status: record.status, stage: status, steps, next, banner }
  }

  function capabilitiesFor(record, doc, active, context, now) {
    const allProjects = context.projectId === 'all'
    const transitions = permitTransitionsFor(record.status)
    const sign = transitions.filter((transition) => transition.sign).map((transition) => {
      const gate = allProjects ? fail(409, 'Choose a project at the top of the page to sign.') : slotGate(record, active, transition.sign, context)
      const missing = gate ? [] : slotRequirements(record, doc, transition.sign, now)
      return {
        slot: transition.sign, action: transition.action, label: SIGNATURE_SLOTS[transition.sign].label,
        allowed: !gate && !missing.length, blocked: gate?.error ?? '', missing, reason: Boolean(transition.reason),
      }
    })
    const actions = allProjects ? [] : transitions
      .filter((transition) => !transition.sign && transition.roles.includes(context.role))
      .map((transition) => ({
        action: transition.action, to: transition.to, label: ACTION_BUTTONS[transition.action] ?? transition.action,
        reason: Boolean(transition.reason),
        evidence: (transition.evidence ?? []).map((key) => ({ key, label: PERMIT_EVIDENCE_LABELS[key] ?? key })),
        blocked: actionGate(record, doc, active, transition.action, now),
      }))
    return {
      edit: allProjects ? 'none' : editScope(record, doc, context), sign, actions,
      manageChecklists: PERMIT_TEMPLATE_ROLES.includes(context.role),
      note: allProjects ? 'Choose a project at the top of the page to make changes.' : '',
    }
  }

  // ---------- Public API ----------

  function getPermit(id, context) {
    const loaded = load(id, context.projectIds)
    if (!loaded) return null
    const { record, doc } = loaded
    const signatures = listSignatures(record.id)
    const active = signatures.filter((signature) => !signature.voidedAt)
    const history = historyFor(record)
    const now = Date.now()
    const { orgName, timeZone } = orgSettings()
    const project = deps.getProject?.(record.projectId) ?? null
    const hash = permitContentHash(record, doc)
    const can = capabilitiesFor(record, doc, active, context, now)
    return {
      record,
      document: {
        permitType: doc.permitType, data: doc.data, checklist: doc.checklist, checklistSource: doc.checklistSource,
        revision: doc.revision, createdAt: doc.createdAt, updatedAt: doc.updatedAt,
      },
      type: publicTypeDefinition(doc.permitType),
      signatures: active,
      voided: signatures.filter((signature) => signature.voidedAt),
      contentHash: hash,
      fingerprint: fingerprintOf(hash),
      progress: buildProgress(record, doc, active, history, can, now),
      can,
      history,
      org: { name: orgName, timeZone },
      project: project ? { id: project.id, code: project.code, name: project.name, client: project.client ?? '', location: project.location ?? '' } : null,
      catalog: {
        types: PERMIT_TYPES.map((definition) => ({ type: definition.type, title: definition.title })),
        hazards: HAZARD_OPTIONS, ppe: PPE_OPTIONS, isolationKinds: ISOLATION_KINDS, gasLimits: GAS_LIMITS, riskLevels: RISK_LEVELS,
        slots: SIGNATURE_SLOTS, limits: PERMIT_LIMITS,
      },
    }
  }

  function savePermitDocument(id, input, context) {
    if (!isObject(input)) return fail(400, 'Send the permit details as an object.')
    if (context.projectId === 'all') return fail(409, ALL_PROJECTS_MESSAGE)
    const loaded = load(id, context.projectIds)
    if (!loaded) return fail(404, 'Permit not found in the selected project.')
    const { record, doc } = loaded
    const scope = editScope(record, doc, context)
    if (scope === 'none') return fail(403, editRefusal(record, context))
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion !== record.version) return fail(409, STALE_MESSAGE)
    const issues = []
    const { timeZone } = orgSettings()
    const next = { name: record.name, location: record.location, description: record.description, owner: record.owner, meta: { ...record.meta } }
    const recordInput = isObject(input.record) ? input.record : {}
    const dataInput = isObject(input.data) ? input.data : {}
    const data = { ...doc.data }
    let permitType = doc.permitType
    let checklist = doc.checklist
    let checklistSource = doc.checklistSource

    if (scope === 'full') {
      if (has(recordInput, 'name')) {
        next.name = cleanString(issues, recordInput.name, 'Permit title', 160)
        if (!next.name) issues.push('Give the permit a short title.')
      }
      if (has(recordInput, 'location')) next.location = cleanString(issues, recordInput.location, 'Location', 160)
      if (has(recordInput, 'description')) next.description = cleanString(issues, recordInput.description, 'Description of work', 2000)
      if (has(recordInput, 'owner')) {
        next.owner = cleanString(issues, recordInput.owner, 'Permit receiver', 120)
        if (!next.owner) issues.push('Name the permit receiver.')
      }
      if (has(recordInput, 'workParty')) next.meta.workParty = cleanString(issues, recordInput.workParty, 'Contractor / work party', 120)
      if (has(recordInput, 'risk')) {
        const risk = cleanString(issues, recordInput.risk, 'Risk level', 20)
        if (risk && !RISK_LEVELS.includes(risk)) issues.push(`Risk level must be one of: ${RISK_LEVELS.join(', ')}.`)
        else next.meta.risk = risk
      }
      if (has(recordInput, 'permitType')) {
        if (!isPermitType(recordInput.permitType)) issues.push('Choose a permit type from the list.')
        else if (recordInput.permitType !== permitType) {
          permitType = recordInput.permitType
          const template = effectiveTemplate(permitType)
          checklist = instantiateChecklist(template.items, checklist)
          checklistSource = template.source
        }
      }
      if (has(dataInput, 'validFromAt')) data.validFromAt = cleanIso(issues, dataInput.validFromAt, 'Start time')
      if (has(dataInput, 'validToAt')) data.validToAt = cleanIso(issues, dataInput.validToAt, 'End time')
      if (has(dataInput, 'workers')) data.workers = cleanWorkers(issues, dataInput.workers)
      if (has(dataInput, 'equipment')) data.equipment = cleanString(issues, dataInput.equipment, 'Tools and equipment', 1000)
      if (has(dataInput, 'emergencyContact')) data.emergencyContact = cleanString(issues, dataInput.emergencyContact, 'Emergency contact', 160)
      if (has(dataInput, 'typeFields') || permitType !== doc.permitType) {
        data.typeFields = cleanTypeFields(issues, has(dataInput, 'typeFields') ? dataInput.typeFields : data.typeFields, definitionFor(permitType))
      }
    }
    if (scope === 'full' || scope === 'checklist') {
      if (has(dataInput, 'hazards')) data.hazards = cleanList(issues, dataInput.hazards, 'Hazards')
      if (has(dataInput, 'hazardsOther')) data.hazardsOther = cleanString(issues, dataInput.hazardsOther, 'Other hazards', 300)
      if (has(dataInput, 'precautions')) data.precautions = cleanString(issues, dataInput.precautions, 'Precautions', 2000)
      if (has(dataInput, 'ppe')) data.ppe = cleanList(issues, dataInput.ppe, 'PPE')
      if (has(dataInput, 'ppeOther')) data.ppeOther = cleanString(issues, dataInput.ppeOther, 'Other PPE', 300)
      if (has(dataInput, 'isolationRequired')) {
        if (typeof dataInput.isolationRequired !== 'boolean') issues.push('Say whether isolation is needed.')
        else data.isolationRequired = dataInput.isolationRequired
      }
      if (has(dataInput, 'isolations')) data.isolations = cleanIsolations(issues, dataInput.isolations)
      if (has(dataInput, 'gasTests')) data.gasTests = cleanGasTests(issues, dataInput.gasTests)
      if (has(dataInput, 'safetyRemarks')) data.safetyRemarks = cleanString(issues, dataInput.safetyRemarks, 'Safety remarks', 1000)
      checklist = applyChecklistAnswers(issues, input.checklist, checklist)
    }
    if (scope === 'gas' && has(dataInput, 'gasTests')) {
      // After approval, gas readings can only be added (periodic re-tests). Earlier readings stay as signed.
      const known = new Set(doc.data.gasTests.map((reading) => reading.id))
      const added = cleanGasTests(issues, dataInput.gasTests).filter((reading) => !known.has(reading.id))
      data.gasTests = [...doc.data.gasTests, ...added]
    }
    if (issues.length) return fail(400, 'Check the permit details.', { details: [...new Set(issues)].slice(0, 10) })

    const nextDoc = { ...doc, permitType, data, checklist, checklistSource }
    next.meta = syncMeta(next.meta, nextDoc, timeZone)
    const dueDate = data.validToAt ? isoToLocalText(data.validToAt, timeZone).slice(0, 10) : record.date
    const now = nowIso()
    const result = transaction(() => {
      const updated = sql.recordFields.run(next.name, next.location, next.description, next.owner, JSON.stringify(next.meta), dueDate, now, record.id, record.version)
      if (updated.changes !== 1) return fail(409, STALE_MESSAGE)
      sql.saveDocument.run(permitType, JSON.stringify(data), JSON.stringify(checklist), JSON.stringify(checklistSource), now, context.actorId, record.id)
      return { ok: true }
    })
    if (result.error) return result
    return { ok: true, permit: getPermit(id, context) }
  }

  function readMark(input) {
    const method = input.method
    if (method !== 'drawn' && method !== 'typed') return fail(400, 'Choose to draw or type your signature.')
    const typedName = method === 'typed' && typeof input.typedName === 'string' ? input.typedName.replace(/\s+/g, ' ').trim() : ''
    if (method === 'typed' && (typedName.length < 2 || typedName.length > 80)) return fail(400, 'Type your full name to sign.')
    let image = ''
    if (input.image !== undefined && input.image !== null && input.image !== '') {
      if (typeof input.image !== 'string') return fail(400, 'The signature picture is not valid.')
      const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.image)
      if (!match) return fail(400, 'The signature must be a PNG picture.')
      const bytes = Buffer.from(match[1], 'base64')
      if (bytes.length > PERMIT_LIMITS.maxSignatureBytes) return fail(400, 'The signature picture is too large. Clear it and sign again.')
      if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString('ascii', 12, 16) !== 'IHDR') {
        return fail(400, 'The signature picture is not valid.')
      }
      const width = bytes.readUInt32BE(16)
      const height = bytes.readUInt32BE(20)
      if (width < 40 || height < 20 || width > 2400 || height > 1200) return fail(400, 'The signature picture has an unexpected size.')
      image = `data:image/png;base64,${bytes.toString('base64')}`
    }
    if (method === 'drawn' && !image) return fail(400, 'Draw your signature in the box first.')
    return { method, image, typedName }
  }

  function readExtension(input, doc, active, now) {
    const count = active.filter((signature) => signature.slot === 'extension').length
    if (count >= PERMIT_LIMITS.maxExtensions) return fail(409, `This permit was already extended ${PERMIT_LIMITS.maxExtensions} times. Close it and raise a new permit.`)
    const currentEnd = Date.parse(doc.data.validToAt)
    if (!Number.isFinite(currentEnd)) return fail(409, 'This permit has no end time to extend.')
    const nextEnd = typeof input.newValidToAt === 'string' ? Date.parse(input.newValidToAt) : Number.NaN
    if (!Number.isFinite(nextEnd)) return fail(400, 'Choose the new end time.')
    if (nextEnd <= currentEnd) return fail(400, 'The new end time must be later than the current end time.')
    if (nextEnd - currentEnd > PERMIT_LIMITS.maxExtensionHours * HOUR) return fail(400, `An extension can add up to ${PERMIT_LIMITS.maxExtensionHours} hours.`)
    if (nextEnd <= now) return fail(400, 'The new end time has already passed.')
    return { newValidToAt: new Date(nextEnd).toISOString(), number: count + 1 }
  }

  function signPermit(id, input, context) {
    if (!isObject(input)) return fail(400, 'Send the signature as an object.')
    if (context.projectId === 'all') return fail(409, ALL_PROJECTS_MESSAGE)
    const loaded = load(id, context.projectIds)
    if (!loaded) return fail(404, 'Permit not found in the selected project.')
    const { record, doc } = loaded
    const slot = typeof input.slot === 'string' && SIGNATURE_SLOTS[input.slot] ? input.slot : ''
    if (!slot) return fail(400, 'Choose which box to sign.')
    const active = listSignatures(record.id).filter((signature) => !signature.voidedAt)
    const gate = slotGate(record, active, slot, context)
    if (gate) return gate
    const transition = permitTransitionsFor(record.status).find((candidate) => candidate.sign === slot)
    const engineInput = { action: transition.action, expectedVersion: input.expectedVersion }
    if (input.reason !== undefined && input.reason !== '') engineInput.reason = input.reason
    const validation = validateTransition(record, engineInput, context.role, { document: true })
    if (validation.error) {
      if (validation.status === 409) return fail(409, STALE_MESSAGE)
      return validation
    }
    const mark = readMark(input)
    if (mark.error) return mark
    const now = Date.now()
    let data = doc.data
    const detail = {}
    if (slot === 'extension') {
      const extension = readExtension(input, doc, active, now)
      if (extension.error) return extension
      data = { ...doc.data, validToAt: extension.newValidToAt }
      Object.assign(detail, { previousValidToAt: doc.data.validToAt, newValidToAt: extension.newValidToAt, extensionNumber: extension.number })
    }
    const missing = slotRequirements(record, { ...doc, data }, slot, now)
    if (missing.length) {
      return fail(400, slot === 'approve' ? 'Approval is blocked.' : 'Finish the permit before signing.', { details: missing, missing })
    }
    const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
    if (reason) detail.note = reason
    const { timeZone } = orgSettings()
    const nextDoc = { ...doc, data }
    const hash = permitContentHash(record, nextDoc)
    const signedAt = nowIso()
    const signatureId = randomUUID()
    const eventId = randomUUID()
    const box = SIGNATURE_SLOTS[slot]
    const signerName = typeof context.name === 'string' && context.name.trim() ? context.name.trim() : context.actorId
    const result = transaction(() => {
      const meta = slot === 'extension' ? syncMeta(record.meta, nextDoc, timeZone) : record.meta
      const dueDate = slot === 'extension' ? isoToLocalText(data.validToAt, timeZone).slice(0, 10) : record.date
      const updated = sql.statusAndMeta.run(transition.to, JSON.stringify(meta), dueDate, signedAt, record.id, record.version)
      if (updated.changes !== 1) return fail(409, STALE_MESSAGE)
      sql.event.run(eventId, record.projectId, record.id, context.actorId, context.role, transition.action, record.status, transition.to, reason,
        JSON.stringify({ e_signature: `${box.label} (${mark.method === 'drawn' ? 'drawn' : 'typed'})`, document_fingerprint: fingerprintOf(hash) }), signedAt)
      sql.insertSignature.run(signatureId, record.id, record.projectId, slot, context.actorId, context.userId ?? '', signerName, context.role,
        context.roleLabel || roleLabelOf(context.role), mark.method, mark.image, mark.typedName, box.statement, JSON.stringify(detail), hash,
        doc.revision + (slot === 'extension' ? 1 : 0), eventId, signedAt)
      if (slot === 'extension') sql.saveData.run(JSON.stringify(data), signedAt, context.actorId, record.id)
      notifyFor(record, transition.action, { by: signerName, reason, data, timeZone })
      return { ok: true }
    })
    if (result.error) return result
    return { ok: true, signatureId, permit: getPermit(id, context) }
  }

  function actOnPermit(id, input, context) {
    if (!isObject(input)) return fail(400, 'Send the step as an object.')
    if (context.projectId === 'all') return fail(409, ALL_PROJECTS_MESSAGE)
    const loaded = load(id, context.projectIds)
    if (!loaded) return fail(404, 'Permit not found in the selected project.')
    const { record, doc } = loaded
    const action = typeof input.action === 'string' ? input.action : ''
    const transition = findPermitTransition(record.status, action)
    if (!transition) return fail(409, 'This step is not available for the permit right now.')
    if (transition.sign) return fail(409, 'This step needs a signature. Use the sign button on the permit.')
    const engineInput = { action, expectedVersion: input.expectedVersion }
    if (input.reason !== undefined && input.reason !== '') engineInput.reason = input.reason
    if (input.evidence !== undefined) engineInput.evidence = input.evidence
    const validation = validateTransition(record, engineInput, context.role, { document: true })
    if (validation.error) {
      if (validation.status === 403) return fail(403, 'Your role cannot do this step.')
      if (validation.status === 409) return fail(409, STALE_MESSAGE)
      if (/reason/i.test(validation.error)) return fail(400, 'Write a reason of at least 8 characters.')
      if (/condition/i.test(validation.error)) return fail(400, 'Tick every confirmation before you continue.')
      return validation
    }
    const active = listSignatures(record.id).filter((signature) => !signature.voidedAt)
    const now = Date.now()
    const blocked = actionGate(record, doc, active, action, now)
    if (blocked) return fail(409, blocked)
    const { timeZone } = orgSettings()
    const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
    const at = nowIso()
    const actorName = typeof context.name === 'string' && context.name.trim() ? context.name.trim() : context.actorId
    const result = transaction(() => {
      const updated = sql.status.run(transition.to, at, record.id, record.version)
      if (updated.changes !== 1) return fail(409, STALE_MESSAGE)
      sql.event.run(randomUUID(), record.projectId, record.id, context.actorId, context.role, action, record.status, transition.to, reason, JSON.stringify(input.evidence ?? {}), at)
      // Sending a permit back cancels its signatures: it must be signed again after the changes.
      if (action === 'reject_permit') sql.voidSignatures.run(at, `Sent back: ${reason}`, record.id)
      notifyFor(record, action, { by: actorName, reason, data: doc.data, timeZone })
      return { ok: true }
    })
    if (result.error) return result
    return { ok: true, permit: getPermit(id, context) }
  }

  /** Moves approved or running permits whose end time has passed to Expired. Returns the permit numbers. */
  function expireDuePermits(now = Date.now()) {
    const { timeZone } = orgSettings()
    const expired = []
    for (const row of sql.expirable.all(...EXPIRABLE_STATUSES)) {
      const data = row.data_json ? normalizeData(parseJson(row.data_json, {})) : null
      const meta = parseJson(row.meta_json || '{}', {})
      const end = data?.validToAt || localTextToIso(meta.validTo, timeZone)
      const endTime = Date.parse(end)
      if (!Number.isFinite(endTime) || endTime > now) continue
      const at = new Date(now).toISOString()
      const record = { projectId: row.project_id, code: row.reference, name: row.name }
      const result = transaction(() => {
        const updated = sql.status.run('Expired', at, row.id, row.version)
        if (updated.changes !== 1) return fail(409, STALE_MESSAGE)
        sql.event.run(randomUUID(), row.project_id, row.id, 'system', 'system', 'expire_permit', row.status, 'Expired',
          `The permit validity ended at ${isoToLocalText(end, timeZone)}.`, '{}', at)
        notify(record, { type: 'alert', severity: 'critical', title: `${row.reference} has expired`, body: `${row.name} · stop work, hand the permit back and close it.` })
        return { ok: true }
      })
      if (!result.error) expired.push(row.reference)
    }
    return expired
  }

  return {
    getPermit, savePermitDocument, signPermit, actOnPermit, expireDuePermits,
    listChecklistTemplates, saveChecklistTemplate, resetChecklistTemplate,
  }
}
