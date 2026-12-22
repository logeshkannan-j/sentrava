// HTTP routes for worker photos and QR ID cards.
// - handlePublicIdCardRoutes: the card check anyone can open by scanning a card (no sign-in, rate limited, noindex).
// - handleIdCardRoutes: signed-in routes for photos, cards, card re-issue and the scan address setting.
import {
  canControlIdCards, canCreateRecord, canManageStaff, canUseGate, canViewIdCardControl, canViewType,
} from './access.mjs'
import {
  PERSON_TYPES, PHOTO_MAX_BYTES, buildCardQrValue, isLocalAddress, normalizeCardCode, normalizeScanBase, parsePhotoUpload, todayIn,
} from './id-cards.mjs'

const ADMIN_ROLES = new Set(['org_admin', 'project_admin'])
const DEFAULT_ORG_NAME = 'SENTRAVA Infra Projects'
const isDateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
const decodeId = (value) => { try { return decodeURIComponent(value) } catch { return value } }

export const canSeeWorkerPhotos = (role) => canViewType(role, 'worker') || canUseGate(role) || canViewIdCardControl(role) || canControlIdCards(role)
export const canChangeWorkerPhoto = (role) => canCreateRecord(role, 'worker') || canControlIdCards(role)
export const canSeeWorkerCards = (role) => canViewType(role, 'worker') || canViewIdCardControl(role) || canControlIdCards(role)
export const canReissueCards = (role) => canControlIdCards(role) || canCreateRecord(role, 'worker')

function sendJson(response, status, value, headers = {}) {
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

function sendImage(response, photo, headers = {}) {
  response.writeHead(200, {
    'content-type': photo.mime_type,
    'content-length': photo.content.length,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
    ...headers,
  })
  response.end(photo.content)
}

const httpError = (status, message) => Object.assign(new Error(message), { status })

async function readBody(request, maxBytes) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > maxBytes) throw httpError(413, 'The photo is larger than 1 MB. Take the photo again or choose a smaller image.')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    return parsed
  } catch {
    throw httpError(400, 'Request body must contain a valid JSON object.')
  }
}

// ---------- Rate limit for the public card check ----------

/** Token bucket per client plus one for everyone, so a flood from many addresses is also capped. */
/** A typed address without "http://" or "https://": local network addresses get http, everything else https. */
export function withScheme(text) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text
  const local = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\]|[a-z0-9-]+(\.[a-z0-9-]+)*\.local)(:\d+)?(\/|$)/i.test(text)
  return `${local ? 'http' : 'https'}://${text}`
}

export function createRateLimiter({ limit = 60, windowMs = 60_000, globalLimit = limit * 10 } = {}) {
  const buckets = new Map()
  const global = { tokens: globalLimit, at: Date.now() }
  const refill = (bucket, capacity, now) => {
    bucket.tokens = Math.min(capacity, bucket.tokens + (Math.max(0, now - bucket.at) * capacity) / windowMs)
    bucket.at = now
  }
  return function take(key, now = Date.now()) {
    if (buckets.size > 5000) {
      for (const [name, bucket] of buckets) if (now - bucket.at > windowMs) buckets.delete(name)
      if (buckets.size > 5000) buckets.clear()
    }
    let bucket = buckets.get(key)
    if (!bucket) { bucket = { tokens: limit, at: now }; buckets.set(key, bucket) }
    refill(bucket, limit, now)
    refill(global, globalLimit, now)
    if (bucket.tokens < 1 || global.tokens < 1) {
      const missing = 1 - Math.min(bucket.tokens, global.tokens)
      return { ok: false, retryAfter: Math.max(1, Math.ceil((missing * windowMs) / Math.min(limit, globalLimit) / 1000)) }
    }
    bucket.tokens -= 1
    global.tokens -= 1
    return { ok: true }
  }
}

const configuredLimit = Number.parseInt(process.env.SENTRAVA_VERIFY_RATE_LIMIT ?? '', 10)
const takeToken = createRateLimiter({ limit: Number.isInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 60 })

/** The client as seen by this server or, behind a hosting proxy, by the proxy (the last forwarded address). */
function clientKey(request) {
  const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',').map((part) => part.trim()).filter(Boolean)
  return `${request.socket?.remoteAddress ?? ''}|${forwarded.at(-1) ?? ''}`
}

const PUBLIC_HEADERS = { 'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'no-store' }

function orgDetails(store) {
  const profile = store.idCards.orgProfile()
  return { orgName: profile.orgName || DEFAULT_ORG_NAME, timezone: profile.timezone || 'Asia/Kolkata' }
}

/** GET /api/verify/<card code> and GET /api/verify/<card code>/photo. Returns true when the request was handled. */
export async function handlePublicIdCardRoutes(request, response, url, store) {
  const match = url.pathname.match(/^\/api\/verify\/([^/]*)(\/photo)?\/?$/)
  if (!match) return false
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'Only GET is supported.' }, { ...PUBLIC_HEADERS, allow: 'GET' })
    return true
  }
  const allowed = takeToken(clientKey(request))
  if (!allowed.ok) {
    sendJson(response, 429, { error: 'Too many card checks from this device. Wait a minute and scan again.', status: 'rate_limited' }, { ...PUBLIC_HEADERS, 'retry-after': String(allowed.retryAfter) })
    return true
  }
  const raw = decodeId(match[1]).slice(0, 64)
  const code = normalizeCardCode(raw)
  if (match[2]) {
    const photo = code ? store.idCards.publicPhoto(code) : null
    if (!photo) { sendJson(response, 404, { error: 'No photo for this card.' }, PUBLIC_HEADERS); return true }
    sendImage(response, photo, PUBLIC_HEADERS)
    return true
  }
  const org = orgDetails(store)
  const checkedAt = new Date().toISOString()
  const result = code ? store.idCards.publicCheck(code, { today: todayIn(org.timezone) }) : { status: 'not_found' }
  const card = result.card
    ? { ...result.card, photoUrl: result.card.hasPhoto ? `/api/verify/${code}/photo` : '' }
    : undefined
  sendJson(response, 200, { status: result.status, checkedAt, timezone: org.timezone, orgName: org.orgName, ...(result.endedOn ? { endedOn: result.endedOn } : {}), ...(card ? { card } : {}) }, PUBLIC_HEADERS)
  return true
}

// ---------- Signed-in routes ----------

/** The address printed in QR codes: the setting, then SENTRAVA_PUBLIC_URL, then the address the browser is using. */
function scanBaseFor(store, url, request) {
  const setting = normalizeScanBase(store.idCards.getScanSetting())
  if (setting) return { base: setting, source: 'setting' }
  const fromEnv = normalizeScanBase(process.env.SENTRAVA_PUBLIC_URL)
  if (fromEnv) return { base: fromEnv, source: 'env' }
  const fromBrowser = normalizeScanBase(url.searchParams.get('origin'))
  if (fromBrowser) return { base: fromBrowser, source: 'browser' }
  const host = String(request.headers.host ?? '').trim()
  const protocol = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http'
  const fromHost = host ? normalizeScanBase(`${protocol}://${host}`) : null
  return { base: fromHost ?? 'http://localhost:5173', source: 'server' }
}

function cardView(card, worker, project, base, store) {
  const meta = (() => { try { return JSON.parse(worker.meta_json || '{}') } catch { return {} } })()
  const details = {
    name: worker.name, company: worker.owner ?? '', trade: worker.trade || (typeof meta.designation === 'string' ? meta.designation : ''),
    project: project?.name ?? '', cardNumber: worker.reference, validUntil: card.validUntil,
  }
  return {
    workerId: worker.id, code: card.code, issueNo: card.issueNo, validUntil: card.validUntil, issuedAt: card.issuedAt,
    issuedByName: card.issuedByName, reason: card.reason,
    verifyUrl: `${base}/verify/${card.code}`, qrValue: buildCardQrValue(base, card.code, details),
    blocked: store.idCards.controlStatus(worker.id) === 'rejected',
    expired: Boolean(card.validUntil) && card.validUntil < todayIn(orgDetails(store).timezone),
  }
}

function workerIdsInScope(store, projectIds, requested) {
  const ids = store.idCards.workerIdsIn(projectIds)
  if (!requested) return ids
  const wanted = new Set(requested)
  return ids.filter((id) => wanted.has(id))
}

/** Returns true when the request was handled. `context` is the signed-in (or developer) request context. */
export async function handleIdCardRoutes(request, response, url, context, store) {
  const { pathname } = url
  if (!pathname.startsWith('/api/photos') && !pathname.startsWith('/api/id-cards')) return false
  const idCards = store.idCards
  const projectsById = new Map(store.listProjects(context.permittedProjectIds).map((project) => [project.id, project]))

  // ---------- Scan address setting ----------
  if (pathname === '/api/id-cards/settings') {
    const env = normalizeScanBase(process.env.SENTRAVA_PUBLIC_URL) ?? ''
    const view = () => {
      const scan = scanBaseFor(store, url, request)
      return { scanUrl: normalizeScanBase(idCards.getScanSetting()) ?? '', envUrl: env, effectiveUrl: scan.base, source: scan.source, isLocal: isLocalAddress(scan.base), canEdit: ADMIN_ROLES.has(context.role) }
    }
    if (request.method === 'GET') { sendJson(response, 200, view()); return true }
    if (request.method === 'PUT') {
      if (!ADMIN_ROLES.has(context.role)) { sendJson(response, 403, { error: 'Only organization or project administrators can change the ID card scan address.' }); return true }
      const body = await readBody(request, 16 * 1024)
      const text = typeof body.scanUrl === 'string' ? body.scanUrl.trim() : ''
      const value = text ? normalizeScanBase(withScheme(text)) : ''
      if (value === null) { sendJson(response, 400, { error: 'Enter a full web address, for example https://sentrava-safety.onrender.com or http://192.168.1.20:3001' }); return true }
      idCards.setScanSetting(value)
      store.logActivity({ actorId: context.actorId, actorRole: context.role, action: 'id_card_scan_address_changed', entityType: 'settings', entityId: 'idCardScanUrl', detail: value ? `ID card scan address set to ${value}` : 'ID card scan address cleared' })
      sendJson(response, 200, view())
      return true
    }
    sendJson(response, 405, { error: 'Only GET and PUT are supported.' })
    return true
  }

  // ---------- Cards ----------
  if (pathname === '/api/id-cards' && request.method === 'GET') {
    if (!canSeeWorkerCards(context.role)) { sendJson(response, 403, { error: 'Your role cannot view worker ID cards.' }); return true }
    const requested = (url.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean).slice(0, 1000)
    const ids = workerIdsInScope(store, context.projectIds, requested.length ? requested : null)
    const scan = scanBaseFor(store, url, request)
    const cards = idCards.ensureCards(ids, { actorId: context.actorId, name: context.name })
    const result = {}
    for (const [workerId, card] of Object.entries(cards)) {
      const worker = idCards.getWorkerRow(workerId)
      if (worker) result[workerId] = cardView(card, worker, projectsById.get(worker.project_id), scan.base, store)
    }
    sendJson(response, 200, { scanUrl: scan.base, source: scan.source, isLocal: isLocalAddress(scan.base), canReissue: canReissueCards(context.role), cards: result })
    return true
  }
  const reissueMatch = pathname.match(/^\/api\/id-cards\/([^/]+)\/reissue$/)
  if (reissueMatch && request.method === 'POST') {
    if (!canReissueCards(context.role)) { sendJson(response, 403, { error: 'Only administrators, the HR / workforce team and the safety team can issue new ID cards.' }); return true }
    const worker = idCards.getWorkerRow(decodeId(reissueMatch[1]))
    if (!worker || !context.projectIds.includes(worker.project_id)) { sendJson(response, 404, { error: 'Worker not found in the selected project.' }); return true }
    const body = await readBody(request, 16 * 1024)
    const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
    if (reason.length < 3 || reason.length > 200) { sendJson(response, 400, { error: 'Give a reason for the new card (3 to 200 characters), for example "Card lost".' }); return true }
    let validUntil
    if (body.validUntil !== undefined) {
      validUntil = typeof body.validUntil === 'string' ? body.validUntil.trim() : ''
      if (validUntil && !isDateOnly(validUntil)) { sendJson(response, 400, { error: 'Valid until must be a date (YYYY-MM-DD), or empty for no end date.' }); return true }
      if (validUntil && validUntil < todayIn(orgDetails(store).timezone)) { sendJson(response, 400, { error: 'Valid until cannot be in the past.' }); return true }
    }
    const card = idCards.reissueCard(worker.id, { reason, validUntil }, { actorId: context.actorId, name: context.name })
    store.logActivity({ projectId: worker.project_id, actorId: context.actorId, actorRole: context.role, action: 'id_card_reissued', entityType: 'id_card', entityId: worker.id, detail: `${worker.name} (${worker.reference}) new ID card no. ${card.issueNo} — ${reason}. The previous card no longer works.` })
    const scan = scanBaseFor(store, url, request)
    sendJson(response, 200, { card: cardView(card, worker, projectsById.get(worker.project_id), scan.base, store) })
    return true
  }
  const historyMatch = pathname.match(/^\/api\/id-cards\/([^/]+)\/history$/)
  if (historyMatch && request.method === 'GET') {
    if (!canSeeWorkerCards(context.role)) { sendJson(response, 403, { error: 'Your role cannot view worker ID cards.' }); return true }
    const worker = idCards.getWorkerRow(decodeId(historyMatch[1]))
    if (!worker || !context.projectIds.includes(worker.project_id)) { sendJson(response, 404, { error: 'Worker not found in the selected project.' }); return true }
    idCards.ensureCard(worker.id, { actorId: context.actorId, name: context.name })
    const history = idCards.cardHistory(worker.id).map(({ code, ...card }) => ({ ...card, codeEnd: code.slice(-4) }))
    sendJson(response, 200, { history })
    return true
  }

  // ---------- Photos ----------
  if (pathname === '/api/photos' && request.method === 'GET') {
    const index = idCards.photoIndex(context.projectIds)
    sendJson(response, 200, { worker: canSeeWorkerPhotos(context.role) ? index.worker : {}, staff: index.staff })
    return true
  }
  const photoMatch = pathname.match(/^\/api\/photos\/([a-z]+)\/([^/]+)$/)
  if (!photoMatch) return false
  const type = photoMatch[1]
  if (!PERSON_TYPES.includes(type)) { sendJson(response, 404, { error: 'Unknown person type.' }); return true }
  const person = idCards.getPerson(type, decodeId(photoMatch[2]))
  const canSee = type === 'worker' ? canSeeWorkerPhotos(context.role) : true
  const canChange = type === 'worker' ? canChangeWorkerPhoto(context.role) : canManageStaff(context.role)
  const notFound = () => sendJson(response, 404, { error: type === 'worker' ? 'Worker not found in your projects.' : 'Staff member not found in your projects.' })

  if (request.method === 'GET' || request.method === 'HEAD') {
    if (!canSee) { sendJson(response, 403, { error: 'Your role cannot view worker photos.' }); return true }
    // Image requests cannot choose a project, so any project the person may open is accepted.
    if (!person || !context.permittedProjectIds.includes(person.projectId)) { notFound(); return true }
    const photo = idCards.getPhoto(type, person.id)
    if (!photo) { sendJson(response, 404, { error: 'No photo yet.' }); return true }
    const versioned = url.searchParams.get('v') === photo.tag
    sendImage(response, photo, { 'cache-control': versioned ? 'private, max-age=86400, immutable' : 'private, no-cache', etag: `"${photo.tag}"` })
    return true
  }
  if (request.method === 'PUT' || request.method === 'POST') {
    if (!canChange) { sendJson(response, 403, { error: type === 'worker' ? 'Your role cannot change worker photos.' : 'Only administrators and the HR / workforce manager can change staff photos.' }); return true }
    if (!person || !context.projectIds.includes(person.projectId)) { notFound(); return true }
    const body = await readBody(request, Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + 64 * 1024)
    const image = parsePhotoUpload(body)
    const saved = idCards.setPhoto({ type, id: person.id, projectId: person.projectId, ...image }, { actorId: context.actorId, name: context.name })
    if (type === 'worker') idCards.clearLegacyPhoto(person.id)
    store.logActivity({ projectId: person.projectId, actorId: context.actorId, actorRole: context.role, action: 'photo_updated', entityType: type === 'worker' ? 'worker' : 'staff', entityId: person.id, detail: `Photo updated for ${person.name} (${person.code})` })
    sendJson(response, 200, { photo: { type, id: person.id, ...saved } })
    return true
  }
  if (request.method === 'DELETE') {
    if (!canChange) { sendJson(response, 403, { error: type === 'worker' ? 'Your role cannot change worker photos.' : 'Only administrators and the HR / workforce manager can change staff photos.' }); return true }
    if (!person || !context.projectIds.includes(person.projectId)) { notFound(); return true }
    const removed = idCards.deletePhoto(type, person.id)
    if (type === 'worker') idCards.clearLegacyPhoto(person.id)
    if (removed) store.logActivity({ projectId: person.projectId, actorId: context.actorId, actorRole: context.role, action: 'photo_removed', entityType: type === 'worker' ? 'worker' : 'staff', entityId: person.id, detail: `Photo removed for ${person.name} (${person.code})` })
    sendJson(response, 200, { ok: true, removed })
    return true
  }
  sendJson(response, 405, { error: 'Only GET, PUT and DELETE are supported.' })
  return true
}
