// Worker photos and real QR ID cards.
// - person_photos: one portrait per worker record or staff member, served only to signed-in roles.
// - id_card_issues: every card ever printed for a worker. Each card has a random, unguessable card code that its
//   QR address carries. Re-issuing a card replaces the old code, so the old printed QR stops working.
import { createHash, randomBytes, randomUUID } from 'node:crypto'

/** Crockford base32: no I, L, O or U, so a code survives being read aloud, typed by hand or upper-cased by a scanner. */
export const CARD_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** 20 characters × 5 bits = 100 random bits. */
export const CARD_CODE_LENGTH = 20
const CARD_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{20}$/
/** Longest QR address we print. 213 bytes is the limit of QR version 10 at error correction level M. */
export const QR_VALUE_MAX_BYTES = 200

export const PHOTO_MAX_BYTES = 1024 * 1024
export const PHOTO_MIN_BYTES = 200
export const PHOTO_MIN_SIDE = 64
export const PHOTO_MAX_SIDE = 4096
export const PERSON_TYPES = ['worker', 'staff']

const GATE_STATUSES = ['Active', 'Inside', 'Outside']
/** The gate tells the guard when a working card has this many days left, or fewer. */
const CARD_NOTICE_DAYS = 14
const isDateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
const parseJson = (value, fallback) => { try { return JSON.parse(value) } catch { return fallback } }
const nowIso = () => new Date().toISOString()
const inClause = (items) => items.map(() => '?').join(', ')

export function generateCardCode() {
  // 256 is a multiple of 32, so the low 5 bits of each random byte are evenly spread over the alphabet.
  return [...randomBytes(CARD_CODE_LENGTH)].map((byte) => CARD_CODE_ALPHABET[byte & 31]).join('')
}

/** A typed or scanned card code in canonical form, or '' when it is not a card code. */
export function normalizeCardCode(value) {
  const cleaned = String(value ?? '').trim().toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
  return CARD_CODE_PATTERN.test(cleaned) ? cleaned : ''
}

/** Card code from a scanned QR address (".../verify/CODE#...", "#verify/CODE") or from the bare code. */
export function extractCardCode(text) {
  const value = String(text ?? '').trim()
  if (!value || value.length > 2000) return ''
  const fromAddress = value.match(/(?:^|[/#])verify\/([0-9a-z-]{16,40})/i)
  if (fromAddress) return normalizeCardCode(fromAddress[1])
  return /^[0-9a-z\s-]{20,30}$/i.test(value) ? normalizeCardCode(value) : ''
}

/** Worker code from the QR payload printed on older cards ("SENTRAVA:WORKER:WRK-08421"). */
export function legacyWorkerCode(text) {
  const match = String(text ?? '').trim().match(/^SENTRAVA:WORKER:([A-Z0-9][A-Z0-9-]{1,40})$/i)
  return match ? match[1].toUpperCase() : ''
}

/** "https://site.example/path/" → "https://site.example/path"; null when it is not a plain http(s) address. */
export function normalizeScanBase(value) {
  const text = String(value ?? '').trim()
  if (!text || text.length > 200) return null
  let url
  try { url = new URL(text) } catch { return null }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password || url.search || url.hash || !url.hostname) return null
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export function isLocalAddress(base) {
  try {
    const host = new URL(base).hostname.toLowerCase()
    return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host.startsWith('127.') || host === '[::1]' || host === '::1' || host === '0.0.0.0'
  } catch { return false }
}

/**
 * The address printed in a card's QR: "<base>/verify/<code>#n=...&o=...". The part after "#" is a short copy of the
 * printed details; browsers never send it to the server. Optional details are dropped until the address fits.
 */
export function buildCardQrValue(base, code, details = {}) {
  const address = `${base}/verify/${code}`
  const fields = [
    ['n', details.name, 40], ['o', details.company, 40], ['t', details.trade, 30],
    ['p', details.project, 40], ['no', details.cardNumber, 24], ['u', details.validUntil, 10],
  ].filter(([, value]) => typeof value === 'string' && value.trim())
  const build = (list, nameMax = 40) => {
    const params = new URLSearchParams()
    for (const [key, value, max] of list) params.set(key, value.trim().replace(/\s+/g, ' ').slice(0, key === 'n' ? nameMax : max))
    const fragment = params.toString()
    return fragment ? `${address}#${fragment}` : address
  }
  let kept = fields
  let value = build(kept)
  for (const key of ['p', 't', 'o', 'u']) {
    if (Buffer.byteLength(value) <= QR_VALUE_MAX_BYTES) break
    kept = kept.filter(([name]) => name !== key)
    value = build(kept)
  }
  for (const nameMax of [24, 12]) {
    if (Buffer.byteLength(value) <= QR_VALUE_MAX_BYTES) break
    value = build(kept, nameMax)
  }
  return Buffer.byteLength(value) <= QR_VALUE_MAX_BYTES ? value : address
}

// ---------- Image checks (by content, never by the name or type the browser claims) ----------

function jpegSize(buffer) {
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null
    let marker = buffer[offset + 1]
    while (marker === 0xff && offset + 2 < buffer.length) { offset += 1; marker = buffer[offset + 1] }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
    if (marker === 0xd9 || marker === 0xda) return null
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 2) return null
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    offset += 2 + length
  }
  return null
}

function webpSize(buffer) {
  const chunk = buffer.toString('ascii', 12, 16)
  if (chunk === 'VP8 ' && buffer.length >= 30 && buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === 'VP8L' && buffer.length >= 25 && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8X' && buffer.length >= 30) {
    return { width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 }
  }
  return null
}

/** JPEG, PNG or WebP with its pixel size, or null for anything else (GIF, SVG, HTML, PDF, ...). */
export function sniffImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const size = jpegSize(buffer)
    return size ? { mime: 'image/jpeg', ...size } : null
  }
  if (buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.readUInt32BE(4) === 0x0d0a1a0a && buffer.toString('ascii', 12, 16) === 'IHDR') {
    return { mime: 'image/png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const size = webpSize(buffer)
    return size ? { mime: 'image/webp', ...size } : null
  }
  return null
}

/** Decode and check an uploaded portrait. Throws an error with an HTTP status and a plain-English message. */
export function parsePhotoUpload(body) {
  const fail = (status, message) => Object.assign(new Error(message), { status })
  let data = typeof body?.dataUrl === 'string' ? body.dataUrl : typeof body?.dataBase64 === 'string' ? body.dataBase64 : ''
  if (data.startsWith('data:')) {
    const comma = data.indexOf(',')
    if (comma < 0 || !/;base64$/i.test(data.slice(0, comma))) throw fail(400, 'The photo could not be read. Take or choose the photo again.')
    data = data.slice(comma + 1)
  }
  data = data.replace(/\s+/g, '')
  if (!data) throw fail(400, 'No photo was received. Take or choose a photo first.')
  if (data.length > Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + 8) throw fail(413, 'The photo is larger than 1 MB. Take the photo again or choose a smaller image.')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw fail(400, 'The photo could not be read. Take or choose the photo again.')
  const buffer = Buffer.from(data, 'base64')
  if (buffer.length > PHOTO_MAX_BYTES) throw fail(413, 'The photo is larger than 1 MB. Take the photo again or choose a smaller image.')
  if (buffer.length < PHOTO_MIN_BYTES) throw fail(400, 'The photo is empty or damaged. Take or choose the photo again.')
  const image = sniffImage(buffer)
  if (!image) throw fail(415, 'Only JPG, PNG or WebP photos can be used.')
  if (image.width < PHOTO_MIN_SIDE || image.height < PHOTO_MIN_SIDE) throw fail(400, 'The photo is too small. Use a clearer photo of the face.')
  if (image.width > PHOTO_MAX_SIDE || image.height > PHOTO_MAX_SIDE) throw fail(400, 'The photo is too large. Take or choose a smaller photo.')
  return { buffer, mime: image.mime, width: image.width, height: image.height }
}

// ---------- Database ----------

/** `db` is the node:sqlite DatabaseSync of the main store. Tables are created if missing; nothing is ever dropped. */
export function createIdCardStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS person_photos (
      person_type TEXT NOT NULL, person_id TEXT NOT NULL, project_id TEXT NOT NULL,
      mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0,
      content BLOB NOT NULL, tag TEXT NOT NULL,
      uploaded_by TEXT NOT NULL DEFAULT '', uploaded_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (person_type, person_id)
    );
    CREATE INDEX IF NOT EXISTS idx_person_photos_project ON person_photos(project_id);
    CREATE TABLE IF NOT EXISTS id_card_issues (
      id TEXT PRIMARY KEY, person_type TEXT NOT NULL, person_id TEXT NOT NULL, project_id TEXT NOT NULL,
      card_code TEXT NOT NULL UNIQUE, issue_no INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      valid_until TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
      issued_by TEXT NOT NULL DEFAULT '', issued_by_name TEXT NOT NULL DEFAULT '', issued_at TEXT NOT NULL,
      ended_at TEXT, ended_by_name TEXT NOT NULL DEFAULT '', ended_reason TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_id_card_issues_person ON id_card_issues(person_type, person_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_id_card_issues_active ON id_card_issues(person_type, person_id) WHERE status = 'active';
  `)

  const workerSelect = "SELECT id, project_id, reference, name, owner, trade, status, due_date, meta_json FROM records WHERE record_type = 'worker'"
  const getWorkerRow = (id) => db.prepare(`${workerSelect} AND id = ?`).get(String(id ?? '')) ?? null
  const getStaffRow = (id) => db.prepare('SELECT id, project_id, code, name FROM staff_members WHERE id = ?').get(String(id ?? '')) ?? null

  /** Project, display name and code of a worker or staff member, or null when they do not exist. */
  function getPerson(type, id) {
    if (type === 'worker') {
      const row = getWorkerRow(id)
      return row ? { type, id: row.id, projectId: row.project_id, name: row.name, code: row.reference } : null
    }
    if (type === 'staff') {
      const row = getStaffRow(id)
      return row ? { type, id: row.id, projectId: row.project_id, name: row.name, code: row.code } : null
    }
    return null
  }

  // ---------- Photos ----------

  function getPhoto(type, id) {
    const row = db.prepare('SELECT * FROM person_photos WHERE person_type = ? AND person_id = ?').get(type, String(id ?? ''))
    return row ? { ...row, content: Buffer.from(row.content) } : null
  }

  function setPhoto({ type, id, projectId, buffer, mime, width, height }, actor = {}) {
    const now = nowIso()
    const tag = createHash('sha256').update(buffer).digest('hex').slice(0, 16)
    db.prepare(`INSERT INTO person_photos (person_type, person_id, project_id, mime_type, size_bytes, width, height, content, tag, uploaded_by, uploaded_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(person_type, person_id) DO UPDATE SET project_id = excluded.project_id, mime_type = excluded.mime_type, size_bytes = excluded.size_bytes,
        width = excluded.width, height = excluded.height, content = excluded.content, tag = excluded.tag,
        uploaded_by = excluded.uploaded_by, uploaded_by_name = excluded.uploaded_by_name, updated_at = excluded.updated_at`)
      .run(type, id, projectId, mime, buffer.length, width ?? 0, height ?? 0, buffer, tag, actor.actorId ?? '', actor.name ?? '', now, now)
    return { tag, sizeBytes: buffer.length, width: width ?? 0, height: height ?? 0, updatedAt: now }
  }

  function deletePhoto(type, id) {
    return db.prepare('DELETE FROM person_photos WHERE person_type = ? AND person_id = ?').run(type, String(id ?? '')).changes > 0
  }

  function removeOrphanPhotos() {
    db.exec(`
      DELETE FROM person_photos WHERE person_type = 'staff' AND person_id NOT IN (SELECT id FROM staff_members);
      DELETE FROM person_photos WHERE person_type = 'worker' AND person_id NOT IN (SELECT id FROM records WHERE record_type = 'worker');
    `)
  }

  /** { worker: { id: tag }, staff: { id: tag } } for the people in these projects. */
  function photoIndex(projectIds) {
    const index = { worker: {}, staff: {} }
    if (!projectIds?.length) return index
    moveLegacyPhotos()
    removeOrphanPhotos()
    const rows = db.prepare(`SELECT person_type, person_id, tag FROM person_photos WHERE project_id IN (${inClause(projectIds)})`).all(...projectIds)
    for (const row of rows) if (index[row.person_type]) index[row.person_type][row.person_id] = row.tag
    return index
  }

  const photoTag = (type, id) => db.prepare('SELECT tag FROM person_photos WHERE person_type = ? AND person_id = ?').get(type, String(id ?? ''))?.tag ?? ''

  // Photos taken before this feature were kept inside the worker record (meta.photoDataUrl). Move them into
  // person_photos so they are no longer sent with every record list; a photo that cannot be read stays where it is.
  function moveLegacyPhotos() {
    const rows = db.prepare(`${workerSelect} AND meta_json LIKE '%photoDataUrl%'`).all()
    for (const row of rows) {
      const meta = parseJson(row.meta_json || '{}', {})
      if (typeof meta.photoDataUrl !== 'string' || !meta.photoDataUrl) continue
      let photo
      try { photo = parsePhotoUpload({ dataUrl: meta.photoDataUrl }) } catch { continue }
      db.exec('BEGIN')
      try {
        if (!photoTag('worker', row.id)) setPhoto({ type: 'worker', id: row.id, projectId: row.project_id, ...photo }, { name: 'Moved from the worker record' })
        delete meta.photoDataUrl
        db.prepare('UPDATE records SET meta_json = ? WHERE id = ?').run(JSON.stringify(meta), row.id)
        db.exec('COMMIT')
      } catch (error) { db.exec('ROLLBACK'); throw error }
    }
  }

  /** Remove a photo copy that an older screen saved inside the worker record, so a deleted photo never comes back. */
  function clearLegacyPhoto(workerId) {
    const row = getWorkerRow(workerId)
    if (!row || !row.meta_json?.includes('photoDataUrl')) return
    const meta = parseJson(row.meta_json || '{}', {})
    if (!('photoDataUrl' in meta)) return
    delete meta.photoDataUrl
    db.prepare('UPDATE records SET meta_json = ? WHERE id = ?').run(JSON.stringify(meta), row.id)
  }

  // ---------- Cards ----------

  const toCard = (row) => row ? ({
    id: row.id, personType: row.person_type, personId: row.person_id, projectId: row.project_id, code: row.card_code,
    issueNo: row.issue_no, status: row.status, validUntil: row.valid_until ?? '', reason: row.reason ?? '',
    issuedBy: row.issued_by ?? '', issuedByName: row.issued_by_name ?? '', issuedAt: row.issued_at,
    endedAt: row.ended_at ?? null, endedByName: row.ended_by_name ?? '', endedReason: row.ended_reason ?? '',
  }) : null

  const activeCardRow = (workerId) => db.prepare("SELECT * FROM id_card_issues WHERE person_type = 'worker' AND person_id = ? AND status = 'active'").get(String(workerId ?? ''))
  const findCardRow = (code) => {
    const normalized = normalizeCardCode(code)
    return normalized ? db.prepare('SELECT * FROM id_card_issues WHERE card_code = ?').get(normalized) : undefined
  }

  /** First card validity: the worker's ID document validity when it was recorded at screening. */
  function defaultValidUntil(workerRow) {
    const meta = parseJson(workerRow.meta_json || '{}', {})
    return isDateOnly(meta.cardValidUntil) ? meta.cardValidUntil : isDateOnly(meta.validUntil) ? meta.validUntil : ''
  }

  function insertCard(workerRow, { validUntil, reason }, actor = {}) {
    const issueNo = (db.prepare("SELECT MAX(issue_no) AS n FROM id_card_issues WHERE person_type = 'worker' AND person_id = ?").get(workerRow.id)?.n ?? 0) + 1
    const id = randomUUID()
    let code = generateCardCode()
    while (db.prepare('SELECT 1 FROM id_card_issues WHERE card_code = ?').get(code)) code = generateCardCode()
    db.prepare(`INSERT INTO id_card_issues (id, person_type, person_id, project_id, card_code, issue_no, status, valid_until, reason, issued_by, issued_by_name, issued_at)
      VALUES (?, 'worker', ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`)
      .run(id, workerRow.id, workerRow.project_id, code, issueNo, validUntil, String(reason ?? '').slice(0, 200), actor.actorId ?? '', actor.name ?? '', nowIso())
    return toCard(db.prepare('SELECT * FROM id_card_issues WHERE id = ?').get(id))
  }

  /** The worker's current card, issuing the first one when the worker has none yet. */
  function ensureCard(workerId, actor = {}) {
    const existing = activeCardRow(workerId)
    if (existing) return toCard(existing)
    const worker = getWorkerRow(workerId)
    if (!worker) return null
    return insertCard(worker, { validUntil: defaultValidUntil(worker), reason: 'First card' }, actor)
  }

  /** Current cards for many workers at once (issued where missing), keyed by worker id. */
  function ensureCards(workerIds, actor = {}) {
    const cards = {}
    if (!workerIds.length) return cards
    db.exec('BEGIN')
    try {
      for (const id of workerIds) {
        const card = ensureCard(id, actor)
        if (card) cards[id] = card
      }
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return cards
  }

  /** Replace the worker's card with a new one. The old card code stops working immediately. */
  function reissueCard(workerId, { reason, validUntil }, actor = {}) {
    const worker = getWorkerRow(workerId)
    if (!worker) return null
    const now = nowIso()
    db.exec('BEGIN')
    try {
      db.prepare(`UPDATE id_card_issues SET status = 'replaced', ended_at = ?, ended_by_name = ?, ended_reason = ? WHERE person_type = 'worker' AND person_id = ? AND status = 'active'`)
        .run(now, actor.name ?? '', String(reason ?? '').slice(0, 200), worker.id)
      const card = insertCard(worker, { validUntil: validUntil === undefined ? defaultValidUntil(worker) : validUntil, reason }, actor)
      db.exec('COMMIT')
      return card
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  function cardHistory(workerId) {
    return db.prepare("SELECT * FROM id_card_issues WHERE person_type = 'worker' AND person_id = ? ORDER BY issue_no DESC").all(String(workerId ?? '')).map(toCard)
  }

  const findCard = (code) => toCard(findCardRow(code))
  /** 'approved', 'rejected' or '' (automatic) from ID Card Control. */
  const controlStatus = (workerId) => db.prepare('SELECT status FROM id_card_controls WHERE worker_id = ?').get(String(workerId ?? ''))?.status ?? ''
  /** The worker's current card without issuing one. */
  const activeCard = (workerId) => toCard(activeCardRow(workerId))

  /** Worker record ids in these projects, by name. */
  function workerIdsIn(projectIds) {
    if (!projectIds?.length) return []
    return db.prepare(`SELECT id FROM records WHERE record_type = 'worker' AND project_id IN (${inClause(projectIds)}) ORDER BY name LIMIT 5000`).all(...projectIds).map((row) => row.id)
  }

  /** Cards whose worker record no longer exists can never be valid again. */
  function cancelOrphanCards() {
    db.prepare(`UPDATE id_card_issues SET status = 'cancelled', ended_at = ?, ended_reason = 'Worker record removed'
      WHERE status = 'active' AND person_type = 'worker' AND person_id NOT IN (SELECT id FROM records WHERE record_type = 'worker')`).run(nowIso())
  }

  // ---------- Scanning ----------

  const deniedScan = (code, message, logReason) => ({
    found: false, code, kind: 'unknown', eligible: false, logReason,
    identification: { label: 'ID card', value: 'Card not valid', verified: false },
    induction: { label: 'Induction', value: 'Not available', verified: false },
    authorization: { label: 'Authorization', value: 'Not authorised', verified: false },
    message,
  })
  const unknownCard = (code) => deniedScan(code, 'This ID card is not in the site records. Send the person to the safety office.', 'ID card not in the site records')

  /**
   * What a gate scan refers to: a card QR address or card code (resolved to the worker it belongs to), the payload of
   * an older card ("SENTRAVA:WORKER:..."), or any other code. `result` is set when the scan must be refused outright.
   */
  function resolveScanInput(raw) {
    const text = String(raw ?? '').trim()
    const cardCode = extractCardCode(text)
    if (cardCode) {
      const card = findCardRow(cardCode)
      if (!card) return { code: cardCode, result: unknownCard(cardCode) }
      if (card.status !== 'active') {
        return { code: cardCode, result: deniedScan(cardCode, 'This ID card was replaced by a newer card and no longer works. Ask for the new card.', 'Old ID card, replaced by a newer card') }
      }
      const worker = getWorkerRow(card.person_id)
      if (!worker) return { code: cardCode, result: unknownCard(cardCode) }
      return { code: worker.reference, workerId: worker.id, card: toCard(card) }
    }
    return { code: legacyWorkerCode(text) || text }
  }

  /** Why a scanned card cannot be used even though the worker is cleared, or '' when the card is fine. */
  function cardProblem(scanned, today = todayIn(orgProfile().timezone)) {
    const card = scanned?.card
    if (card?.validUntil && card.validUntil < today) return `This ID card expired on ${card.validUntil}. Ask the safety office for a new card.`
    return ''
  }

  /** A heads-up for the guard when a card that still works is about to run out, or '' when there is nothing to say. */
  function cardNotice(scanned, today = todayIn(orgProfile().timezone)) {
    const until = scanned?.card?.validUntil
    if (!until || until < today) return ''
    const daysLeft = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
    if (!Number.isFinite(daysLeft) || daysLeft > CARD_NOTICE_DAYS) return ''
    if (daysLeft === 0) return 'This ID card runs out today. Send the worker to the safety office for a new card.'
    return `This ID card runs out in ${daysLeft} day${daysLeft === 1 ? '' : 's'}, on ${until}. Remind the worker to get a new card.`
  }

  /** ID Card Control search: a scanned card address finds the worker it belongs to. */
  function searchTermFor(query) {
    const text = String(query ?? '').trim()
    const cardCode = extractCardCode(text)
    if (!cardCode) return legacyWorkerCode(text) || text
    const card = findCardRow(cardCode)
    const worker = card ? getWorkerRow(card.person_id) : null
    return worker ? worker.reference : cardCode
  }

  // ---------- Public check ----------

  function fitnessFor(workerRow, meta) {
    const certificate = db.prepare("SELECT reviewed_at FROM induction_documents WHERE worker_id = ? AND document_type = 'Medical Fitness' AND review_status = 'Verified' ORDER BY reviewed_at DESC LIMIT 1").get(workerRow.id)
    if (certificate) return { label: 'Medical certificate checked', date: String(certificate.reviewed_at ?? '').slice(0, 10) }
    if (meta?.documents?.medicalFitness === true || meta?.eligibility?.medicalConfirmed === true) return { label: 'Confirmed fit for work at screening', date: '' }
    return null
  }

  /**
   * What anyone who scans the card may see. Only these fields ever leave the server: never phone numbers,
   * ID numbers, addresses, emails, blood group or emergency contacts.
   */
  function publicCheck(codeInput, { today }) {
    const card = findCardRow(codeInput)
    if (!card || card.person_type !== 'worker') return { status: 'not_found' }
    if (card.status !== 'active') return { status: 'replaced', endedOn: String(card.ended_at ?? '').slice(0, 10) }
    const worker = getWorkerRow(card.person_id)
    if (!worker) return { status: 'not_found' }
    const meta = parseJson(worker.meta_json || '{}', {})
    const control = db.prepare('SELECT status FROM id_card_controls WHERE worker_id = ?').get(worker.id)
    const project = db.prepare('SELECT name, location FROM projects WHERE id = ?').get(worker.project_id)
    const expired = Boolean(card.valid_until) && card.valid_until < today
    const status = control?.status === 'rejected' ? 'blocked'
      : worker.status === 'Suspended' ? 'suspended'
        : !GATE_STATUSES.includes(worker.status) ? 'pending'
          : expired ? 'expired' : 'valid'
    const induction = meta?.induction && typeof meta.induction === 'object' ? meta.induction : {}
    return {
      status,
      card: {
        name: worker.name,
        company: worker.owner ?? '',
        trade: worker.trade || (typeof meta.designation === 'string' ? meta.designation : ''),
        project: project?.name ?? '',
        site: project?.location ?? '',
        cardNumber: worker.reference,
        issueNo: card.issue_no,
        validUntil: card.valid_until ?? '',
        inductionDate: isDateOnly(induction.completedOn) ? induction.completedOn : isDateOnly(worker.due_date) ? worker.due_date : '',
        fitness: fitnessFor(worker, meta),
        hasPhoto: Boolean(photoTag('worker', worker.id)),
      },
    }
  }

  /** The photo for a public card check: only for a card that is still the worker's current card. */
  function publicPhoto(codeInput) {
    const card = findCardRow(codeInput)
    if (!card || card.status !== 'active' || card.person_type !== 'worker') return null
    return getPhoto('worker', card.person_id)
  }

  // ---------- Scan address setting ----------

  function getScanSetting() {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'idCardScanUrl'").get()
    const value = row ? parseJson(row.value, '') : ''
    return typeof value === 'string' ? value : ''
  }

  function setScanSetting(value) {
    db.prepare("INSERT INTO app_settings (key, value) VALUES ('idCardScanUrl', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(value))
  }

  function orgProfile() {
    const rows = db.prepare("SELECT key, value FROM app_settings WHERE key IN ('orgName', 'timezone')").all()
    const settings = Object.fromEntries(rows.map((row) => [row.key, parseJson(row.value, row.value)]))
    return { orgName: typeof settings.orgName === 'string' ? settings.orgName : '', timezone: typeof settings.timezone === 'string' ? settings.timezone : '' }
  }

  moveLegacyPhotos()
  cancelOrphanCards()

  return {
    getPerson, getWorkerRow, getPhoto, setPhoto, deletePhoto, photoIndex, photoTag, clearLegacyPhoto,
    ensureCard, ensureCards, reissueCard, cardHistory, findCard, activeCard, workerIdsIn, controlStatus,
    resolveScanInput, cardProblem, cardNotice, searchTermFor, publicCheck, publicPhoto,
    getScanSetting, setScanSetting, orgProfile,
  }
}

/** Today's date (YYYY-MM-DD) in the organization's time zone, so a card expires at local midnight. */
export function todayIn(timeZone = 'Asia/Kolkata', at = new Date()) {
  for (const zone of [timeZone, 'Asia/Kolkata']) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: zone || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
    } catch { /* unknown time zone: try the default */ }
  }
  return at.toISOString().slice(0, 10)
}
