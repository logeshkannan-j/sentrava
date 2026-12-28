// Worker photos, QR ID cards and the public card check.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer as createNetServer } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import qrcode from 'qrcode-generator'
import { createStore } from './store.mjs'
import {
  CARD_CODE_ALPHABET, QR_VALUE_MAX_BYTES, buildCardQrValue, extractCardCode, generateCardCode, isLocalAddress, legacyWorkerCode,
  normalizeCardCode, normalizeScanBase, parsePhotoUpload, sniffImage, todayIn,
} from './id-cards.mjs'
import { createRateLimiter } from './id-card-routes.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-idcard-test-'))
const children = []
const PROJECT = 'PR-2026-001'
const OTHER_PROJECT = 'PR-2026-014'
const DEMO_PASSWORD = 'Sentrava@2026'
const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{20}$/

after(() => {
  for (const child of children) child.kill()
  try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* files may still be locked on Windows */ }
})

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolvePort(port))
    })
  })
}

async function startServer(name, env = {}) {
  const port = await freePort()
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    env: {
      ...process.env, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '', HOST: '', SENTRAVA_SERVE_APP: '',
      SENTRAVA_DEMO_SIGN_IN: '', SENTRAVA_WORKSPACE_FILE: 'none', SENTRAVA_PUBLIC_URL: '', SENTRAVA_VERIFY_RATE_LIMIT: '', SENTRAVA_AUTH_REQUIRED: 'true',
      ...env, SENTRAVA_DB_PATH: join(tempDir, `${name}.sqlite`), WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  children.push(child)
  const baseUrl = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} server exited early (${child.exitCode}): ${output}`)
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return { baseUrl, output: () => output }
    } catch { /* not listening yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

async function api(baseUrl, path, { method = 'GET', projectId, body, token, raw = false } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(projectId ? { 'x-project-id': projectId } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (raw) return { status: response.status, headers: response.headers, buffer: Buffer.from(await response.arrayBuffer()) }
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: response.status, data, headers: response.headers, text }
}

async function signIn(baseUrl, username) {
  const result = await api(baseUrl, '/api/auth/login', { method: 'POST', body: { username, password: DEMO_PASSWORD } })
  assert.equal(result.status, 200, `${username} should sign in`)
  return result.data.token
}

/** A tiny file with a real JPEG header (SOI, JFIF, SOF0 with the pixel size). The server checks headers, not pixels. */
function fakeJpeg(width = 480, height = 600, padding = 3000) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])
  const sof = Buffer.alloc(19)
  sof.writeUInt16BE(0xffc0, 0); sof.writeUInt16BE(17, 2); sof[4] = 8; sof.writeUInt16BE(height, 5); sof.writeUInt16BE(width, 7); sof[9] = 3
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(padding, 0x11), Buffer.from([0xff, 0xd9])])
}

function fakePng(width = 400, height = 500) {
  const header = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0)
  header.writeUInt32BE(13, 8); header.write('IHDR', 12, 'ascii'); header.writeUInt32BE(width, 16); header.writeUInt32BE(height, 20)
  return Buffer.concat([header, Buffer.alloc(400, 0x22)])
}

const dataUrl = (buffer, mime = 'image/jpeg') => `data:${mime};base64,${buffer.toString('base64')}`
const qrVersion = (value) => {
  const qr = qrcode(0, 'M')
  qr.addData(value)
  qr.make()
  return (qr.getModuleCount() - 17) / 4
}
const daysFromToday = (days) => {
  const [year, month, day] = todayIn('Asia/Kolkata').split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

async function workerIds(baseUrl, token, projectId = PROJECT) {
  const list = await api(baseUrl, '/api/id-card-control', { projectId, token })
  assert.equal(list.status, 200)
  return Object.fromEntries(list.data.cards.map((card) => [card.code, card.workerId]))
}

// ---------- Pure helpers ----------

test('card codes are random, 100-bit, URL-safe and survive typing, scanning and upper-casing', () => {
  const codes = new Set(Array.from({ length: 2000 }, () => generateCardCode()))
  assert.equal(codes.size, 2000, 'codes must not repeat')
  for (const code of codes) assert.match(code, CODE_PATTERN)
  assert.equal(CARD_CODE_ALPHABET.length, 32, '20 characters × 5 bits = 100 bits')
  const used = new Set([...codes].join(''))
  assert.equal(used.size, 32, 'every character of the alphabet is used')

  const code = [...codes][0]
  assert.equal(normalizeCardCode(code.toLowerCase()), code)
  assert.equal(normalizeCardCode(`${code.slice(0, 5)}-${code.slice(5, 10)} ${code.slice(10)}`), code)
  assert.equal(normalizeCardCode('0123456789ABCDEFGHJK'.replace(/0/g, 'O').replace(/1/g, 'I')), '0123456789ABCDEFGHJK')
  assert.equal(normalizeCardCode('WRK-08421'), '')
  assert.equal(normalizeCardCode('U'.repeat(20)), '', 'U is not in the alphabet')

  for (const scanned of [
    `https://sentrava-safety.onrender.com/verify/${code}#n=Arun+Kumar&no=WRK-08421`,
    `https://sentrava-safety.onrender.com/verify/${code}#n=Arun+Kumar`.toUpperCase(),
    `http://192.168.1.20:3001/#verify/${code}`,
    `http://192.168.1.20:3001/verify/${code.toLowerCase()}/`,
    code.toLowerCase(),
  ]) assert.equal(extractCardCode(scanned), code, scanned)
  assert.equal(extractCardCode('WRK-08421'), '')
  assert.equal(extractCardCode('https://example.com/verify/short'), '')
  assert.equal(legacyWorkerCode('SENTRAVA:WORKER:wrk-08421'), 'WRK-08421')
  assert.equal(legacyWorkerCode('WRK-08421'), '')
})

test('the QR carries only the random card code: no personal data, short enough for a printed card', () => {
  const code = generateCardCode()
  const long = {
    name: 'Arunachalam Venkataraman Subramaniam Krishnamurthy', company: 'Metro Infrastructure Contractors Private Limited',
    trade: 'Bar bender and steel fixer (structural)', project: 'Harbour Point Residential Towers Phase 2 Block C',
    cardNumber: 'WRK-08421', validUntil: '2027-03-31',
  }
  for (const base of ['https://sentrava-safety.onrender.com', 'http://192.168.100.200:3001', 'https://a-very-long-company-subdomain.example-hosting-provider.co.in/site']) {
    const value = buildCardQrValue(base, code, long)
    assert.equal(value, `${base}/verify/${code}`, 'the QR value is exactly the check address with the random code')
    assert.ok(!value.includes('#'), 'no fragment')
    assert.ok(!value.includes('Arunachalam') && !value.includes('WRK-08421') && !value.includes('Metro'), 'no personal data in the QR')
    assert.ok(Buffer.byteLength(value) <= QR_VALUE_MAX_BYTES, `${value} is ${Buffer.byteLength(value)} bytes`)
    assert.ok(qrVersion(value) <= 10, `QR version ${qrVersion(value)} for ${value}`)
    assert.equal(extractCardCode(value), code)
  }
  assert.ok(qrVersion(buildCardQrValue('https://sentrava-safety.onrender.com', code)) <= 9, 'a bare code address fits in QR version 9')

  assert.equal(normalizeScanBase('https://Sentrava-Safety.onrender.com/'), 'https://sentrava-safety.onrender.com')
  assert.equal(normalizeScanBase('javascript:alert(1)'), null)
  assert.equal(normalizeScanBase('https://user:pass@example.com'), null)
  assert.equal(normalizeScanBase('https://example.com/?a=1'), null)
  assert.ok(isLocalAddress('http://localhost:5173'))
  assert.ok(isLocalAddress('http://127.0.0.1:3001'))
  assert.ok(!isLocalAddress('http://192.168.1.20:3001'))
})

test('photo checks read the file itself: JPEG, PNG and WebP only, 1 MB at most, sensible size', () => {
  assert.deepEqual(sniffImage(fakeJpeg(480, 600)), { mime: 'image/jpeg', width: 480, height: 600 })
  assert.deepEqual(sniffImage(fakePng(400, 500)), { mime: 'image/png', width: 400, height: 500 })
  const webp = Buffer.alloc(300)
  webp.write('RIFF', 0, 'ascii'); webp.writeUInt32LE(292, 4); webp.write('WEBPVP8X', 8, 'ascii'); webp.writeUIntLE(479, 24, 3); webp.writeUIntLE(599, 27, 3)
  assert.deepEqual(sniffImage(webp), { mime: 'image/webp', width: 480, height: 600 })

  const status = (body) => { try { parsePhotoUpload(body); return 200 } catch (error) { return error.status } }
  assert.equal(status({ dataUrl: dataUrl(fakeJpeg()) }), 200)
  assert.equal(status({ dataUrl: dataUrl(fakePng(), 'image/png') }), 200)
  assert.equal(status({ dataUrl: dataUrl(Buffer.from(`GIF89a${'x'.repeat(400)}`), 'image/gif') }), 415)
  assert.equal(status({ dataUrl: dataUrl(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(400)}</svg>`), 'image/svg+xml') }), 415)
  assert.equal(status({ dataUrl: dataUrl(Buffer.from(`<html><script>alert(1)</script>${' '.repeat(400)}</html>`), 'image/jpeg') }), 415, 'the claimed type is ignored')
  assert.equal(status({ dataUrl: dataUrl(fakeJpeg(40, 50)) }), 400, 'too small to show a face')
  assert.equal(status({ dataUrl: dataUrl(fakeJpeg(480, 600, 1024 * 1024)) }), 413)
  assert.equal(status({ dataUrl: 'data:image/jpeg;base64,@@@not-base64@@@' }), 400)
  assert.equal(status({ dataUrl: 'data:image/jpeg,plain' }), 400)
  assert.equal(status({}), 400)
  assert.equal(status({ dataUrl: dataUrl(fakeJpeg(480, 600, 0).subarray(0, 150)) }), 400)
})

test('the public check rate limit allows a burst, refuses the excess and recovers', () => {
  const take = createRateLimiter({ limit: 3, windowMs: 60_000, globalLimit: 5 })
  const now = 1_000_000
  assert.ok(take('a', now).ok && take('a', now).ok && take('a', now).ok)
  const refused = take('a', now)
  assert.equal(refused.ok, false)
  assert.ok(refused.retryAfter >= 1)
  assert.ok(take('b', now).ok && take('b', now).ok)
  assert.equal(take('c', now).ok, false, 'the shared limit caps many addresses together')
  assert.ok(take('a', now + 60_000).ok, 'tokens come back over time')
})

// ---------- Store ----------

test('cards: first issue, re-issue, expiry, suspension and older photos moved out of worker records', () => {
  const path = join(tempDir, 'store-cards.sqlite')
  const store = createStore(path, { seed: true })
  const workers = store.listIdCardControl([PROJECT]).cards
  const arun = workers.find((card) => card.code === 'WRK-08421')
  const first = store.idCards.ensureCard(arun.workerId, { name: 'Test' })
  assert.match(first.code, CODE_PATTERN)
  assert.equal(first.issueNo, 1)
  assert.equal(first.validUntil, '', 'no ID validity recorded → no end date')
  assert.equal(store.idCards.ensureCard(arun.workerId).code, first.code, 'the same card until it is replaced')

  // QR address, upper-cased address, bare code, older QR payload and the worker code all reach the same worker.
  const address = `https://site.example/verify/${first.code}#n=Arun`
  for (const input of [address, address.toUpperCase(), first.code.toLowerCase(), 'SENTRAVA:WORKER:WRK-08421', 'wrk-08421']) {
    const scan = store.getGateScan(input, [PROJECT])
    assert.equal(scan.found, true, input)
    assert.equal(scan.code, 'WRK-08421', input)
    assert.equal(scan.eligible, true, input)
  }
  assert.equal(store.getGateScan(address, [OTHER_PROJECT]).found, false, 'a card only works in its own project')

  const second = store.idCards.reissueCard(arun.workerId, { reason: 'Card lost', validUntil: '2020-01-31' }, { name: 'Test' })
  assert.notEqual(second.code, first.code)
  assert.equal(second.issueNo, 2)
  const old = store.getGateScan(address, [PROJECT])
  assert.equal(old.found, false)
  assert.match(old.message, /replaced by a newer card/)
  assert.equal(store.idCards.publicCheck(first.code, { today: '2026-12-22' }).status, 'replaced')

  // The new card has already expired: refused at the gate, even when the worker code is typed.
  const expired = store.getGateScan(second.code, [PROJECT])
  assert.equal(expired.found, true)
  assert.equal(expired.eligible, false)
  assert.match(expired.message, /expired on 2020-01-31/)
  assert.equal(store.getGateScan('WRK-08421', [PROJECT]).eligible, false)
  assert.equal(store.idCards.publicCheck(second.code, { today: '2026-12-22' }).status, 'expired')
  const history = store.idCards.cardHistory(arun.workerId)
  assert.deepEqual(history.map((card) => [card.issueNo, card.status]), [[2, 'active'], [1, 'replaced']])

  // A card that still works but runs out soon: allowed in, with a heads-up for the guard.
  const soon = store.idCards.reissueCard(arun.workerId, { reason: 'Renewed', validUntil: daysFromToday(5) }, { name: 'Test' })
  const soonScan = store.getGateScan(soon.code, [PROJECT])
  assert.equal(soonScan.eligible, true)
  assert.match(soonScan.notice, /runs out in 5 days, on \d{4}-\d{2}-\d{2}/)
  const lastDay = store.idCards.reissueCard(arun.workerId, { reason: 'Renewed', validUntil: daysFromToday(0) }, { name: 'Test' })
  const lastDayScan = store.getGateScan(lastDay.code, [PROJECT])
  assert.equal(lastDayScan.eligible, true, 'a card works through its last day')
  assert.match(lastDayScan.notice, /runs out today/)
  const longCard = store.idCards.reissueCard(arun.workerId, { reason: 'Renewed', validUntil: daysFromToday(60) }, { name: 'Test' })
  assert.equal(store.getGateScan(longCard.code, [PROJECT]).notice, '', 'no heads-up while the card has more than two weeks left')

  // A card issued while cleared keeps existing through suspension; a worker who was never cleared gets none.
  const clearedFirst = store.createRecord({ module: 'Workforce', type: 'worker', name: 'Ravi S.', owner: 'Metro Contractors', status: 'Active', date: '2026-12-01', trade: 'Mason', meta: { validUntil: '2030-06-30' } }, { projectId: PROJECT })
  const suspendedCard = store.idCards.ensureCard(clearedFirst.id)
  assert.equal(suspendedCard.validUntil, '2030-06-30', 'the first card uses the ID validity from screening')
  const suspended = store.transitionRecord(clearedFirst.id, {
    action: 'suspend_worker', expectedVersion: clearedFirst.version, reason: 'Under enquiry',
  }, { projectIds: [PROJECT], actorId: 'safety-1', role: 'safety_manager' })
  assert.equal(suspended.record.status, 'Suspended', JSON.stringify(suspended))
  assert.equal(store.idCards.ensureCard(clearedFirst.id).code, suspendedCard.code, 'the existing card is kept while suspended')
  assert.equal(store.idCards.publicCheck(suspendedCard.code, { today: '2026-12-22' }).status, 'suspended')

  // No card is issued (or re-issued) before induction is completed, whatever the earlier status.
  for (const status of ['Draft', 'Pending verification', 'Verified', 'Pending induction', 'Suspended']) {
    const waiting = store.createRecord({ module: 'Workforce', type: 'worker', name: `Waiting ${status}`, owner: 'Metro Contractors', status, date: '2026-12-01', meta: {} }, { projectId: PROJECT })
    assert.equal(store.idCards.ensureCard(waiting.id), null, `no first card while ${status}`)
    assert.equal(store.idCards.reissueCard(waiting.id, { reason: 'Lost card' }), null, `no re-issue while ${status}`)
  }

  // A photo saved inside the worker record by an older version moves into the photo table on the next start.
  const legacy = store.createRecord({ module: 'Workforce', type: 'worker', name: 'Old Photo', owner: 'Metro Contractors', status: 'Draft', date: '2026-12-01', meta: { photoDataUrl: dataUrl(fakeJpeg(420, 525)), bloodGroup: 'O+' } }, { projectId: PROJECT })
  store.close()
  const reopened = createStore(path, { seed: true })
  const moved = reopened.getRecord(legacy.id, [PROJECT])
  assert.equal(moved.meta.photoDataUrl, undefined)
  assert.equal(moved.meta.bloodGroup, 'O+')
  assert.equal(moved.version, 1, 'moving the photo does not change the record version')
  const photo = reopened.idCards.getPhoto('worker', legacy.id)
  assert.equal(photo.mime_type, 'image/jpeg')
  assert.equal(photo.width, 420)
  assert.equal(reopened.idCards.findCard(longCard.code).status, 'active', 'cards are kept across restarts')
  assert.equal(reopened.idCards.findCard(second.code).status, 'replaced', 'so is the history of older cards')
  reopened.close()
})

test('a QR card is issued only when the induction workflow completes', () => {
  const store = createStore(join(tempDir, 'store-induction.sqlite'), { seed: true })
  try {
    const worker = store.createRecord({
      module: 'Workforce', type: 'worker', name: 'Meena New', owner: 'Metro Contractors', status: 'Draft', date: '2026-12-01', trade: 'Electrician',
      meta: { gender: 'Female', employmentType: 'Contractor', shift: 'Night', phone: '+91 98000 00000' },
    }, { projectId: PROJECT })
    const stored = store.getRecord(worker.id, [PROJECT])
    assert.equal(stored.meta.gender, 'Female')
    assert.equal(stored.meta.employmentType, 'Contractor')
    assert.equal(stored.meta.shift, 'Night')

    const step = (action, actorId, role, extra = {}) => store.transitionRecord(worker.id, { action, ...extra }, { projectIds: [PROJECT], actorId, role })
    assert.equal(store.idCards.ensureCard(worker.id), null, 'no card while Draft')

    const submitted = step('submit_for_verification', 'hr-1', 'workforce_admin', { expectedVersion: worker.version, evidence: { identity_checked: true, eligibility_reviewed: true } })
    assert.equal(submitted.record.status, 'Pending verification', JSON.stringify(submitted))
    assert.equal(store.idCards.ensureCard(worker.id), null, 'no card while Pending verification')

    const verified = step('verify_worker', 'hr-2', 'workforce_admin', { expectedVersion: submitted.record.version, reason: 'Identity documents checked', evidence: { identity_checked: true } })
    assert.equal(verified.record.status, 'Verified', JSON.stringify(verified))
    assert.equal(store.idCards.ensureCard(worker.id), null, 'no card while Verified')

    const scheduled = step('schedule_induction', 'hr-1', 'workforce_admin', { expectedVersion: verified.record.version })
    assert.equal(scheduled.record.status, 'Pending induction', JSON.stringify(scheduled))
    assert.equal(store.idCards.ensureCard(worker.id), null, 'no card while Pending induction')
    assert.equal(store.idCards.reissueCard(worker.id, { reason: 'Lost card' }), null, 'no re-issue before induction either')

    const completed = step('complete_induction', 'safety-1', 'safety_manager', { expectedVersion: scheduled.record.version, reason: 'Briefing given and PPE issued', evidence: { induction_completed: true } })
    assert.equal(completed.record.status, 'Active', JSON.stringify(completed))

    const card = store.idCards.ensureCard(worker.id, { name: 'Test' })
    assert.match(card.code, CODE_PATTERN)
    assert.equal(card.issueNo, 1)
    const scan = store.getGateScan(card.code, [PROJECT])
    assert.equal(scan.found, true)
    assert.equal(scan.eligible, true, 'the newly issued card works at the gate')
  } finally {
    store.close()
  }
})

test('a worker waiting for a check can be rejected by someone else, fixed and sent again', () => {
  const store = createStore(join(tempDir, 'store-reject.sqlite'), { seed: true })
  try {
    const worker = store.createRecord({ module: 'Workforce', type: 'worker', name: 'Arun Sent Back', owner: 'Metro Contractors', status: 'Draft', date: '2026-12-01', trade: 'Fitter' }, { projectId: PROJECT })
    const step = (action, actorId, extra = {}) => store.transitionRecord(worker.id, { action, ...extra }, { projectIds: [PROJECT], actorId, role: 'workforce_admin' })
    const submitted = step('submit_for_verification', 'hr-1', { expectedVersion: worker.version, evidence: { identity_checked: true, eligibility_reviewed: true } })
    assert.equal(submitted.record.status, 'Pending verification')

    const own = step('reject_worker', 'hr-1', { expectedVersion: submitted.record.version, reason: 'The ID does not match the person' })
    assert.equal(own.status, 403, 'the person who sent it cannot reject it either')
    assert.match(own.error, /another person must check it/)
    const noReason = step('reject_worker', 'hr-2', { expectedVersion: submitted.record.version })
    assert.equal(noReason.status, 400)

    const rejected = step('reject_worker', 'hr-2', { expectedVersion: submitted.record.version, reason: 'The ID does not match the person' })
    assert.equal(rejected.record.status, 'Rejected', JSON.stringify(rejected))
    assert.equal(store.idCards.ensureCard(worker.id), null, 'no card while rejected')

    const again = step('submit_for_verification', 'hr-1', { expectedVersion: rejected.record.version, evidence: { identity_checked: true, eligibility_reviewed: true } })
    assert.equal(again.record.status, 'Pending verification', JSON.stringify(again))
    const verified = step('verify_worker', 'hr-2', { expectedVersion: again.record.version, reason: 'Original ID seen and matches the worker.', evidence: { identity_checked: true } })
    assert.equal(verified.record.status, 'Verified', JSON.stringify(verified))
  } finally {
    store.close()
  }
})

test('a worker brought in already waiting for a check can still be checked', () => {
  const store = createStore(join(tempDir, 'store-imported.sqlite'), { seed: true })
  try {
    const worker = store.createRecord({ module: 'Workforce', type: 'worker', name: 'Imported Waiting', owner: 'Metro Contractors', status: 'Pending verification', date: '2026-12-01', trade: 'Mason' }, { projectId: PROJECT })
    assert.equal(store.canPerformWorkflowAction(worker.id, 'verify_worker', 'hr-1'), true)
    const verified = store.transitionRecord(worker.id, { action: 'verify_worker', expectedVersion: worker.version, reason: 'Original ID seen and matches the worker.', evidence: { identity_checked: true } }, { projectIds: [PROJECT], actorId: 'hr-1', role: 'workforce_admin' })
    assert.equal(verified.record.status, 'Verified', JSON.stringify(verified))
  } finally {
    store.close()
  }
})

// ---------- HTTP ----------

test('photos over HTTP: sign-in, type and size checks, role permissions and project scope', async () => {
  const server = await startServer('photos')
  const { baseUrl } = server
  const [admin, hr, contractor, quality, gate, safetyOfficer] = await Promise.all(
    ['admin', 'hr.manager', 'contractor', 'quality.manager', 'security.officer', 'safety.officer'].map((user) => signIn(baseUrl, user)),
  )
  const ids = await workerIds(baseUrl, admin)
  const arun = ids['WRK-08421']
  const photoPath = `/api/photos/worker/${arun}`

  assert.equal((await api(baseUrl, photoPath)).status, 401, 'photos need sign-in')
  assert.equal((await api(baseUrl, photoPath, { method: 'PUT', body: { dataUrl: dataUrl(fakeJpeg()) } })).status, 401)
  assert.equal((await api(baseUrl, photoPath, { token: admin })).status, 404, 'no photo yet')

  const bad = [
    [{ dataUrl: dataUrl(Buffer.from(`GIF89a${'x'.repeat(400)}`), 'image/gif') }, 415],
    [{ dataUrl: dataUrl(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(400)}</svg>`), 'image/svg+xml') }, 415],
    [{ dataUrl: dataUrl(fakeJpeg(30, 30)) }, 400],
    [{ dataUrl: 'data:image/jpeg;base64,!!!!' }, 400],
    [{ dataUrl: dataUrl(fakeJpeg(480, 600, 1100 * 1024)) }, 413],
  ]
  for (const [body, expected] of bad) {
    const result = await api(baseUrl, photoPath, { method: 'PUT', projectId: PROJECT, token: admin, body })
    assert.equal(result.status, expected, JSON.stringify(result.data))
    assert.equal(typeof result.data.error, 'string')
  }

  assert.equal((await api(baseUrl, photoPath, { method: 'PUT', projectId: PROJECT, token: contractor, body: { dataUrl: dataUrl(fakeJpeg()) } })).status, 403, 'contractors can only look')
  assert.equal((await api(baseUrl, photoPath, { method: 'PUT', projectId: PROJECT, token: gate, body: { dataUrl: dataUrl(fakeJpeg()) } })).status, 403, 'gate staff can only look')
  const jpeg = fakeJpeg(480, 600)
  const saved = await api(baseUrl, photoPath, { method: 'PUT', projectId: PROJECT, token: hr, body: { dataUrl: dataUrl(jpeg) } })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.match(saved.data.photo.tag, /^[0-9a-f]{16}$/)

  for (const token of [admin, hr, contractor, gate, safetyOfficer]) {
    const image = await api(baseUrl, `${photoPath}?v=${saved.data.photo.tag}`, { token, raw: true })
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('content-type'), 'image/jpeg')
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff')
    assert.match(image.headers.get('cache-control'), /private/)
    assert.ok(image.buffer.equals(jpeg), 'the stored photo is returned unchanged')
  }
  assert.equal((await api(baseUrl, photoPath, { token: quality })).status, 403, 'roles without worker access cannot see worker photos')

  const index = await api(baseUrl, '/api/photos', { projectId: PROJECT, token: gate })
  assert.equal(index.data.worker[arun], saved.data.photo.tag)
  assert.deepEqual((await api(baseUrl, '/api/photos', { projectId: PROJECT, token: quality })).data.worker, {})
  const scan = await api(baseUrl, '/api/gate/scan', { method: 'POST', projectId: PROJECT, token: gate, body: { code: 'WRK-08421' } })
  assert.equal(scan.data.photoTag, saved.data.photo.tag, 'the gate result says which photo to show')

  // Project scope: a worker in another project stays hidden from someone who only works on PR-2026-001.
  const other = await api(baseUrl, '/api/records', { method: 'POST', projectId: OTHER_PROJECT, token: hr, body: { module: 'Workforce', type: 'worker', name: 'Prakash M.', owner: 'North Infra Ltd.', status: 'Draft', date: '2026-12-20', trade: 'Electrician' } })
  assert.equal(other.status, 201, JSON.stringify(other.data))
  assert.equal((await api(baseUrl, `/api/photos/worker/${other.data.record.id}`, { method: 'PUT', projectId: OTHER_PROJECT, token: hr, body: { dataUrl: dataUrl(fakePng(), 'image/png') } })).status, 200)
  assert.equal((await api(baseUrl, `/api/photos/worker/${other.data.record.id}`, { token: safetyOfficer })).status, 404)
  assert.equal((await api(baseUrl, `/api/photos/worker/${other.data.record.id}`, { token: hr, raw: true })).headers.get('content-type'), 'image/png')

  // Staff photos: anyone signed in may look, only administrators and HR may change them.
  const staff = await api(baseUrl, '/api/staff', { projectId: PROJECT, token: hr })
  const member = staff.data.staff?.[0] ?? staff.data.items?.[0] ?? staff.data.members?.[0]
  assert.ok(member?.id, `a sample staff member exists: ${Object.keys(staff.data)}`)
  const staffPath = `/api/photos/staff/${member.id}`
  assert.equal((await api(baseUrl, staffPath, { method: 'PUT', projectId: PROJECT, token: safetyOfficer, body: { dataUrl: dataUrl(fakeJpeg()) } })).status, 403)
  assert.equal((await api(baseUrl, staffPath, { method: 'PUT', projectId: PROJECT, token: hr, body: { dataUrl: dataUrl(fakeJpeg(600, 750)) } })).status, 200)
  assert.equal((await api(baseUrl, staffPath, { token: quality, raw: true })).status, 200)
  assert.ok((await api(baseUrl, '/api/photos', { projectId: PROJECT, token: quality })).data.staff[member.id])
  assert.equal((await api(baseUrl, '/api/photos/visitor/x', { token: admin })).status, 404)

  // Removing a photo.
  assert.equal((await api(baseUrl, photoPath, { method: 'DELETE', projectId: PROJECT, token: contractor })).status, 403)
  const removed = await api(baseUrl, photoPath, { method: 'DELETE', projectId: PROJECT, token: hr })
  assert.deepEqual(removed.data, { ok: true, removed: true })
  assert.equal((await api(baseUrl, photoPath, { token: hr })).status, 404)
})

test('ID cards over HTTP: QR address, re-issue rules, gate scanning and ID Card Control search', async () => {
  const { baseUrl } = await startServer('cards')
  const [admin, hr, contractor, gate, safetyManager, safetyOfficer] = await Promise.all(
    ['admin', 'hr.manager', 'contractor', 'security.officer', 'safety.manager', 'safety.officer'].map((user) => signIn(baseUrl, user)),
  )
  assert.equal((await api(baseUrl, '/api/id-cards')).status, 401)
  const list = await api(baseUrl, `/api/id-cards?origin=${encodeURIComponent('http://192.168.1.20:3001')}`, { projectId: PROJECT, token: hr })
  assert.equal(list.status, 200, JSON.stringify(list.data))
  assert.equal(list.data.source, 'browser')
  assert.equal(list.data.isLocal, false)
  assert.equal(list.data.canReissue, true)
  const cards = Object.values(list.data.cards)
  assert.ok(cards.length >= 3)
  assert.equal(new Set(cards.map((card) => card.code)).size, cards.length, 'every worker has a different code')
  const ids = await workerIds(baseUrl, admin)
  const arunCard = list.data.cards[ids['WRK-08421']]
  assert.match(arunCard.code, CODE_PATTERN)
  assert.equal(arunCard.verifyUrl, `http://192.168.1.20:3001/verify/${arunCard.code}`)
  assert.equal(arunCard.qrValue, arunCard.verifyUrl, 'the QR holds only the random-code check address')
  assert.ok(!arunCard.qrValue.includes('#') && !arunCard.qrValue.includes('Arun') && !arunCard.qrValue.includes('WRK-08421'), 'no personal data in the QR value')
  assert.ok(qrVersion(arunCard.qrValue) <= 10)

  const again = await api(baseUrl, '/api/id-cards?origin=http://localhost:5173', { projectId: PROJECT, token: contractor })
  assert.equal(again.data.cards[ids['WRK-08421']].code, arunCard.code, 'codes stay the same until a card is re-issued')
  assert.equal(again.data.isLocal, true, 'phones cannot open localhost')
  assert.equal(again.data.canReissue, false)
  assert.equal((await api(baseUrl, '/api/id-cards', { projectId: PROJECT, token: gate })).status, 200, 'the gate can see cards it checks')

  // The gate accepts the new QR (as scanned, upper-cased by a scanner, or the bare code) and still accepts older codes.
  for (const code of [arunCard.qrValue, arunCard.qrValue.toUpperCase(), arunCard.code, 'SENTRAVA:WORKER:WRK-08421', 'wrk-08421']) {
    const scan = await api(baseUrl, '/api/gate/scan', { method: 'POST', projectId: PROJECT, token: gate, body: { code } })
    assert.equal(scan.data.found, true, code)
    assert.equal(scan.data.code, 'WRK-08421', code)
  }
  const search = await api(baseUrl, `/api/id-card-control?q=${encodeURIComponent(arunCard.qrValue)}`, { projectId: PROJECT, token: safetyManager })
  assert.deepEqual(search.data.cards.map((card) => card.code), ['WRK-08421'], 'scanning a card into the search finds its worker')

  // Re-issue rules.
  const reissuePath = `/api/id-cards/${ids['WRK-08421']}/reissue`
  assert.equal((await api(baseUrl, reissuePath, { method: 'POST', projectId: PROJECT, token: contractor, body: { reason: 'Lost card' } })).status, 403)
  assert.equal((await api(baseUrl, reissuePath, { method: 'POST', projectId: PROJECT, token: gate, body: { reason: 'Lost card' } })).status, 403)
  assert.equal((await api(baseUrl, reissuePath, { method: 'POST', projectId: PROJECT, token: safetyOfficer, body: { reason: '' } })).status, 400)
  assert.equal((await api(baseUrl, reissuePath, { method: 'POST', projectId: PROJECT, token: safetyOfficer, body: { reason: 'Lost card', validUntil: daysFromToday(-1) } })).status, 400)
  assert.equal((await api(baseUrl, reissuePath, { method: 'POST', projectId: PROJECT, token: safetyOfficer, body: { reason: 'Lost card', validUntil: '31-12-2027' } })).status, 400)
  const reissued = await api(baseUrl, reissuePath, { method: 'POST', projectId: PROJECT, token: safetyOfficer, body: { reason: 'Card lost on site', validUntil: daysFromToday(365) } })
  assert.equal(reissued.status, 200, JSON.stringify(reissued.data))
  const newCard = reissued.data.card
  assert.notEqual(newCard.code, arunCard.code)
  assert.equal(newCard.issueNo, 2)
  assert.equal(newCard.validUntil, daysFromToday(365))
  assert.equal(newCard.qrValue, newCard.verifyUrl, 'the re-issued QR is likewise only the random-code address')

  const oldScan = await api(baseUrl, '/api/gate/scan', { method: 'POST', projectId: PROJECT, token: gate, body: { code: arunCard.qrValue, logDenied: true, gate: 'North Gate' } })
  assert.equal(oldScan.data.found, false)
  assert.match(oldScan.data.message, /replaced by a newer card/)
  const gateLog = await api(baseUrl, '/api/gate', { projectId: PROJECT, token: gate })
  const denied = gateLog.data.events.find((event) => event.result === 'Denied' && /replaced/.test(event.detail))
  assert.ok(denied, 'the refused old card is in the gate log')
  assert.equal(denied.code, arunCard.code, 'the gate log shows the card code, not the whole address')
  const newScan = await api(baseUrl, '/api/gate/scan', { method: 'POST', projectId: PROJECT, token: gate, body: { code: newCard.qrValue } })
  assert.equal(newScan.data.found, true)
  assert.equal(newScan.data.eligible, true)
  assert.equal((await api(baseUrl, `/api/verify/${arunCard.code}`)).data.status, 'replaced')
  assert.equal((await api(baseUrl, `/api/verify/${newCard.code}`)).data.status, 'valid')

  const history = await api(baseUrl, `/api/id-cards/${ids['WRK-08421']}/history`, { projectId: PROJECT, token: safetyManager })
  assert.deepEqual(history.data.history.map((card) => [card.issueNo, card.status, card.reason]), [[2, 'active', 'Card lost on site'], [1, 'replaced', 'First card']])
  assert.ok(history.data.history.every((card) => !('code' in card) && card.codeEnd.length === 4), 'the history never shows full card codes')

  // No card for a worker whose induction is not completed, and no re-issue either.
  const draftWorker = await api(baseUrl, '/api/records', { method: 'POST', projectId: PROJECT, token: hr, body: { module: 'Workforce', type: 'worker', name: 'Not Inducted', owner: 'Metro Contractors', status: 'Draft', date: '2026-12-20' } })
  assert.equal(draftWorker.status, 201, JSON.stringify(draftWorker.data))
  const draftList = await api(baseUrl, '/api/id-cards', { projectId: PROJECT, token: hr })
  assert.equal(draftList.data.cards[draftWorker.data.record.id], undefined, 'a draft worker is issued no card')
  const draftReissue = await api(baseUrl, `/api/id-cards/${draftWorker.data.record.id}/reissue`, { method: 'POST', projectId: PROJECT, token: safetyOfficer, body: { reason: 'Lost card' } })
  assert.equal(draftReissue.status, 403)
  assert.match(draftReissue.data.error, /induction is not completed/i)

  // Another project's worker cannot be re-issued from here.
  const other = await api(baseUrl, '/api/records', { method: 'POST', projectId: OTHER_PROJECT, token: hr, body: { module: 'Workforce', type: 'worker', name: 'Prakash M.', owner: 'North Infra Ltd.', status: 'Draft', date: '2026-12-20' } })
  assert.equal((await api(baseUrl, `/api/id-cards/${other.data.record.id}/reissue`, { method: 'POST', projectId: PROJECT, token: safetyOfficer, body: { reason: 'Lost card' } })).status, 404)
})

test('scan address setting: administrators only, checked, and used in every QR', async () => {
  const { baseUrl } = await startServer('scan-address', { SENTRAVA_PUBLIC_URL: 'https://public.example.org/' })
  const [admin, safetyManager] = await Promise.all(['admin', 'safety.manager'].map((user) => signIn(baseUrl, user)))
  const initial = await api(baseUrl, '/api/id-cards/settings', { token: safetyManager })
  assert.deepEqual(
    { scanUrl: initial.data.scanUrl, envUrl: initial.data.envUrl, effectiveUrl: initial.data.effectiveUrl, source: initial.data.source, canEdit: initial.data.canEdit },
    { scanUrl: '', envUrl: 'https://public.example.org', effectiveUrl: 'https://public.example.org', source: 'env', canEdit: false },
  )
  assert.equal((await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: safetyManager, body: { scanUrl: 'https://x.example' } })).status, 403)
  assert.equal((await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: admin, body: { scanUrl: 'ftp://files.example' } })).status, 400)
  assert.equal((await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: admin, body: { scanUrl: 'javascript:alert(1)' } })).status, 400)
  const saved = await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: admin, body: { scanUrl: 'site.example.com/' } })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.scanUrl, 'https://site.example.com')
  const lan = await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: admin, body: { scanUrl: '192.168.1.20:3001' } })
  assert.equal(lan.data.scanUrl, 'http://192.168.1.20:3001')
  assert.equal(lan.data.isLocal, false)
  assert.equal((await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: admin, body: { scanUrl: 'site.example.com/' } })).status, 200)
  assert.equal(saved.data.source, 'setting')
  const cards = await api(baseUrl, '/api/id-cards?origin=http://localhost:5173', { projectId: PROJECT, token: admin })
  assert.ok(Object.values(cards.data.cards).every((card) => card.qrValue.startsWith('https://site.example.com/verify/')))
  assert.equal(cards.data.isLocal, false)
  const cleared = await api(baseUrl, '/api/id-cards/settings', { method: 'PUT', token: admin, body: { scanUrl: '' } })
  assert.equal(cleared.data.source, 'env')
})

test('public card check: no sign-in, only the allowed details, every status, not found, noindex and rate limit', async () => {
  const { baseUrl } = await startServer('verify', { SENTRAVA_VERIFY_RATE_LIMIT: '40' })
  const [admin, hr, safetyManager] = await Promise.all(['admin', 'hr.manager', 'safety.manager'].map((user) => signIn(baseUrl, user)))
  const secrets = { phone: '9876543210', idNumber: '4321 8765 2109', aadhaar: '4321 8765 2109', address: '12 Anna Salai, Chennai', email: 'ravi.worker@example.com', emergencyContact: 'Lakshmi 9123456780', bloodGroup: 'B+' }
  const created = await api(baseUrl, '/api/records', {
    method: 'POST', projectId: PROJECT, token: hr,
    body: { module: 'Workforce', type: 'worker', name: 'Ravi Shankar', owner: 'Metro Contractors', status: 'Draft', date: '2026-12-20', trade: 'Scaffolder', meta: { ...secrets, validUntil: daysFromToday(200), designation: 'Scaffolder' } },
  })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const ravi = created.data.record.id
  // Walk the real induction workflow to Active: only then may a card be issued.
  const transition = async (action, token, extra = {}) => {
    const response = await api(baseUrl, `/api/records/${ravi}/transitions`, { method: 'POST', projectId: PROJECT, token, body: { action, expectedVersion: extra.expectedVersion, ...extra } })
    assert.equal(response.status, 200, `${action}: ${JSON.stringify(response.data)}`)
    return response.data.record
  }
  let current = created.data.record
  current = await transition('submit_for_verification', hr, { expectedVersion: current.version, evidence: { identity_checked: true, eligibility_reviewed: true } })
  current = await transition('verify_worker', admin, { expectedVersion: current.version, reason: 'Identity documents checked', evidence: { identity_checked: true } })
  current = await transition('schedule_induction', hr, { expectedVersion: current.version })
  current = await transition('complete_induction', admin, { expectedVersion: current.version, reason: 'Briefing given and PPE issued', evidence: { induction_completed: true } })
  assert.equal(current.status, 'Active')
  await api(baseUrl, `/api/photos/worker/${ravi}`, { method: 'PUT', projectId: PROJECT, token: hr, body: { dataUrl: dataUrl(fakeJpeg()) } })
  const cards = await api(baseUrl, '/api/id-cards', { projectId: PROJECT, token: admin })
  const raviCard = cards.data.cards[ravi]
  assert.equal(raviCard.validUntil, daysFromToday(200), 'the first card uses the ID validity from screening')
  const ids = await workerIds(baseUrl, admin)
  const arunCard = cards.data.cards[ids['WRK-08421']]
  const meenaCard = cards.data.cards[ids['WRK-09118']]

  // Induction-completed worker: the issued card checks as valid, still without any private fields.
  const pending = await api(baseUrl, `/api/verify/${raviCard.code}`)
  assert.equal(pending.status, 200)
  assert.equal(pending.data.status, 'valid')
  assert.match(pending.headers.get('x-robots-tag'), /noindex/)
  assert.equal(pending.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Object.keys(pending.data).sort(), ['card', 'checkedAt', 'orgName', 'status', 'timezone'])
  assert.deepEqual(Object.keys(pending.data.card).sort(), ['cardNumber', 'company', 'fitness', 'hasPhoto', 'inductionDate', 'issueNo', 'name', 'photoUrl', 'project', 'site', 'trade', 'validUntil'])
  for (const value of Object.values(secrets)) assert.ok(!pending.text.includes(value), `the public check must never include ${value}`)
  assert.equal(pending.data.card.name, 'Ravi Shankar')
  assert.equal(pending.data.card.company, 'Metro Contractors')
  assert.equal(pending.data.card.trade, 'Scaffolder')
  assert.equal(pending.data.card.cardNumber, created.data.record.code)
  assert.equal(pending.data.card.hasPhoto, true)
  const photo = await api(baseUrl, pending.data.card.photoUrl, { raw: true })
  assert.equal(photo.status, 200)
  assert.equal(photo.headers.get('content-type'), 'image/jpeg')
  assert.match(photo.headers.get('x-robots-tag'), /noindex/)

  // Cleared worker: valid. Lower-case or dashed codes are read the same way.
  const valid = await api(baseUrl, `/api/verify/${arunCard.code.toLowerCase()}`)
  assert.equal(valid.data.status, 'valid')
  assert.equal(valid.data.card.cardNumber, 'WRK-08421')
  assert.ok(valid.data.card.project.length > 0)
  assert.ok(!Number.isNaN(Date.parse(valid.data.checkedAt)))
  assert.equal(valid.data.card.hasPhoto, false)
  assert.equal(valid.data.card.photoUrl, '')

  // Blocked in ID Card Control: shown as blocked, without the private reason.
  const rejected = await api(baseUrl, `/api/id-card-control/${ids['WRK-09118']}`, { method: 'POST', projectId: PROJECT, token: safetyManager, body: { decision: 'reject', reason: 'Medical certificate looks altered' } })
  assert.equal(rejected.status, 200)
  const blocked = await api(baseUrl, `/api/verify/${meenaCard.code}`)
  assert.equal(blocked.data.status, 'blocked')
  assert.ok(!blocked.text.includes('altered'), 'the rejection reason stays inside the site')

  // Replaced card: no photo any more.
  const reissued = await api(baseUrl, `/api/id-cards/${ravi}/reissue`, { method: 'POST', projectId: PROJECT, token: admin, body: { reason: 'Name spelling corrected' } })
  assert.equal(reissued.status, 200)
  assert.equal((await api(baseUrl, `/api/verify/${raviCard.code}`)).data.status, 'replaced')
  assert.equal((await api(baseUrl, `/api/verify/${raviCard.code}/photo`, { raw: true })).status, 404)

  // Not found: unknown, malformed or overlong codes.
  for (const code of [generateCardCode(), 'abc', 'WRK-08421', 'x'.repeat(300), '%E0%A4%A']) {
    const missing = await api(baseUrl, `/api/verify/${code}`)
    assert.equal(missing.status, 200, code)
    assert.deepEqual(Object.keys(missing.data).sort(), ['checkedAt', 'orgName', 'status', 'timezone'])
    assert.equal(missing.data.status, 'not_found')
  }
  assert.equal((await api(baseUrl, `/api/verify/${arunCard.code}`, { method: 'POST', body: {} })).status, 405)

  // The page itself is never indexed, even before the web app is built.
  const page = await fetch(`${baseUrl}/verify/${arunCard.code}`)
  assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/)

  // Rate limit: a flood from one device is refused with a wait time.
  let limited
  for (let attempt = 0; attempt < 60 && !limited; attempt += 1) {
    const result = await api(baseUrl, `/api/verify/${arunCard.code}`)
    if (result.status === 429) limited = result
  }
  assert.ok(limited, 'the public check is rate limited')
  assert.equal(limited.data.status, 'rate_limited')
  assert.ok(Number(limited.headers.get('retry-after')) >= 1)
  assert.match(limited.data.error, /Wait a minute/)
})
