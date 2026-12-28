// Security Gate Phase 1: gate points in the database and the server-side site-zone check on gate scans.
// Distance/accuracy/freshness rules are unit-tested directly; the HTTP tests drive a real server and
// the seeded sample worker WRK-08421 (inside PR-2026-001).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer as createNetServer } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GPS_MAX_ACCURACY_M, distanceM, validateGpsReading } from './geo.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-gate-test-'))
const children = []

const GATE_POINT = { lat: 13.08268, lng: 80.27072 }
const readingAt = (lngOffset = 0, { accuracyM = 10, ageMs = 0 } = {}) => ({
  lat: GATE_POINT.lat,
  lng: GATE_POINT.lng + lngOffset,
  accuracyM,
  capturedAt: new Date(Date.now() - ageMs).toISOString(),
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
    env: { ...process.env, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '', HOST: '', SENTRAVA_SERVE_APP: '', SENTRAVA_DEMO_SIGN_IN: '', SENTRAVA_WORKSPACE_FILE: 'none', SENTRAVA_DEV_ROLE: 'org_admin', ...env, SENTRAVA_DB_PATH: join(tempDir, `${name}.sqlite`), WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port) },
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
      if (response.ok) return { baseUrl, stop: () => child.kill() }
    } catch { /* not listening yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

async function api(baseUrl, path, { method = 'GET', projectId, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(projectId ? { 'x-project-id': projectId } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: response.status, data }
}

let main
let gateOp
const PROJECT = 'PR-2026-001'
let gateId

before(async () => {
  main = await startServer('main')
  gateOp = await startServer('gateop', { SENTRAVA_DEV_ROLE: 'gate_operator' })
})

after(() => {
  for (const child of children) child.kill()
  try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* files may still be locked on Windows */ }
})

test('geo: distance and reading rules', () => {
  const gate = { id: 'g1', ...GATE_POINT, radiusM: 200 }
  const oneDegreeM = distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })
  assert.ok(Math.abs(oneDegreeM - 111_195) < 500, `one degree of longitude at the equator is about 111 km, got ${oneDegreeM}`)

  const inside = validateGpsReading(readingAt(0.0005), gate)
  assert.equal(inside.ok, true)
  assert.equal(inside.enforced, true)
  assert.ok(inside.distanceM <= 200)

  const outside = validateGpsReading(readingAt(0.01), gate)
  assert.equal(outside.ok, false)
  assert.equal(outside.code, 'OUT_OF_SITE_ZONE')
  assert.match(outside.message, /out of site zone/i)

  const vague = validateGpsReading(readingAt(0, { accuracyM: GPS_MAX_ACCURACY_M + 1 }), gate)
  assert.equal(vague.code, 'GPS_ACCURACY_POOR')

  const stale = validateGpsReading(readingAt(0, { ageMs: 10 * 60_000 }), gate)
  assert.equal(stale.code, 'LOCATION_STALE')

  const missing = validateGpsReading(undefined, gate)
  assert.equal(missing.code, 'LOCATION_REQUIRED')

  const noPoint = validateGpsReading(undefined, { id: 'legacy', lat: null, lng: null, radiusM: 200 })
  assert.equal(noPoint.enforced, false)
  assert.equal(noPoint.ok, true)
})

test('admin adds a gate; bad points and duplicates are refused', async () => {
  const created = await api(main.baseUrl, '/api/security-gates', {
    method: 'POST', projectId: PROJECT,
    body: { name: 'Main Gate', area: 'North side', ...GATE_POINT, radiusM: 200 },
  })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  gateId = created.data.gate.id
  assert.ok(gateId)
  assert.equal(created.data.gate.active, true)
  assert.equal(created.data.gate.radiusM, 200)

  const duplicate = await api(main.baseUrl, '/api/security-gates', {
    method: 'POST', projectId: PROJECT,
    body: { name: 'main gate', area: 'Again', ...GATE_POINT, radiusM: 200 },
  })
  assert.equal(duplicate.status, 409)

  const tooWide = await api(main.baseUrl, '/api/security-gates', {
    method: 'POST', projectId: PROJECT,
    body: { name: 'Too Wide', area: '', ...GATE_POINT, radiusM: 701 },
  })
  assert.equal(tooWide.status, 400)

  const badLat = await api(main.baseUrl, '/api/security-gates', {
    method: 'POST', projectId: PROJECT,
    body: { name: 'Bad Point', area: '', lat: 999, lng: GATE_POINT.lng, radiusM: 200 },
  })
  assert.equal(badLat.status, 400)

  const defaulted = await api(main.baseUrl, '/api/security-gates', {
    method: 'POST', projectId: PROJECT,
    body: { name: 'Store Gate', area: 'East', lat: GATE_POINT.lat + 0.02, lng: GATE_POINT.lng },
  })
  assert.equal(defaulted.status, 201)
  assert.equal(defaulted.data.gate.radiusM, 200, 'radius defaults to 200 m')

  const listed = await api(main.baseUrl, '/api/security-gates?includeInactive=1', { projectId: PROJECT })
  assert.equal(listed.status, 200)
  assert.equal(listed.data.canManage, true)
  assert.ok(listed.data.gates.some((entry) => entry.id === gateId))

  const patched = await api(main.baseUrl, `/api/security-gates/${gateId}`, {
    method: 'PATCH', projectId: PROJECT, body: { area: 'North side, car park' },
  })
  assert.equal(patched.status, 200)
  assert.equal(patched.data.gate.area, 'North side, car park')
})

test('only administrators can change gates', async () => {
  const view = await api(gateOp.baseUrl, '/api/security-gates', { projectId: PROJECT })
  assert.equal(view.status, 200)
  assert.equal(view.data.canManage, false)

  const create = await api(gateOp.baseUrl, '/api/security-gates', {
    method: 'POST', projectId: PROJECT,
    body: { name: 'Sneaky Gate', area: '', ...GATE_POINT, radiusM: 200 },
  })
  assert.equal(create.status, 403)
})

test('scan verdict follows the zone: inside passes, outside, vague, stale and missing readings refuse', async () => {
  const scan = (body) => api(main.baseUrl, '/api/gate/scan', { method: 'POST', projectId: PROJECT, body })

  const inside = await scan({ code: 'WRK-08421', gateId, gate: 'Main Gate', gps: readingAt(0.0005) })
  assert.equal(inside.status, 200)
  assert.equal(inside.data.geo.enforced, true)
  assert.equal(inside.data.geo.ok, true)
  assert.equal(inside.data.eligible, true, JSON.stringify(inside.data))
  assert.equal(inside.data.gateName, 'Main Gate')

  const outside = await scan({ code: 'WRK-08421', gateId, gate: 'Main Gate', gps: readingAt(0.01) })
  assert.equal(outside.data.eligible, false)
  assert.equal(outside.data.geo.code, 'OUT_OF_SITE_ZONE')
  assert.match(outside.data.message, /out of site zone/i)

  const vague = await scan({ code: 'WRK-08421', gateId, gps: readingAt(0, { accuracyM: 500 }) })
  assert.equal(vague.data.geo.code, 'GPS_ACCURACY_POOR')
  assert.equal(vague.data.eligible, false)

  const stale = await scan({ code: 'WRK-08421', gateId, gps: readingAt(0, { ageMs: 10 * 60_000 }) })
  assert.equal(stale.data.geo.code, 'LOCATION_STALE')

  const missing = await scan({ code: 'WRK-08421', gateId })
  assert.equal(missing.data.geo.code, 'LOCATION_REQUIRED')
  assert.equal(missing.data.eligible, false)

  // A gate from another project is not this project's gate: no zone is enforced for it here.
  const otherProject = await api(main.baseUrl, '/api/gate/scan', {
    method: 'POST', projectId: 'PR-2026-014', body: { code: 'WRK-08421', gateId, gps: readingAt(0.01) },
  })
  assert.equal(otherProject.data.geo.enforced, false)
})

test('legacy scans without a gate point keep working exactly as before', async () => {
  const legacy = await api(main.baseUrl, '/api/gate/scan', {
    method: 'POST', projectId: PROJECT, body: { code: 'WRK-08421', gate: 'North Gate', direction: 'IN' },
  })
  assert.equal(legacy.status, 200)
  assert.equal(legacy.data.geo.enforced, false)
  assert.equal(legacy.data.eligible, true)
})

test('the action re-checks the zone on the server and stores where the scan happened', async () => {
  const beforeGate = await api(main.baseUrl, '/api/gate', { projectId: PROJECT })
  const exitsBefore = beforeGate.data.stats.exitsToday

  const refused = await api(main.baseUrl, '/api/gate/action', {
    method: 'POST', projectId: PROJECT,
    body: { code: 'WRK-08421', direction: 'OUT', gate: 'Main Gate', gateId, gps: readingAt(0.01), method: 'QR scan' },
  })
  assert.equal(refused.status, 403)
  assert.equal(refused.data.code, 'OUT_OF_SITE_ZONE')

  const afterRefusal = await api(main.baseUrl, '/api/gate', { projectId: PROJECT })
  assert.equal(afterRefusal.data.stats.exitsToday, exitsBefore, 'a refused movement records no exit')

  const granted = await api(main.baseUrl, '/api/gate/action', {
    method: 'POST', projectId: PROJECT,
    body: { code: 'WRK-08421', direction: 'OUT', gate: 'Main Gate', gateId, gps: readingAt(0.0005), method: 'QR scan' },
  })
  assert.equal(granted.status, 200, JSON.stringify(granted.data))
  assert.equal(granted.data.event.gateId, gateId)
  assert.ok(granted.data.event.gpsDistanceM !== null && granted.data.event.gpsDistanceM <= 200)

  // Put the sample worker back inside for any later manual run against the same seeded data shape.
  const backIn = await api(main.baseUrl, '/api/gate/action', {
    method: 'POST', projectId: PROJECT,
    body: { code: 'WRK-08421', direction: 'IN', gate: 'Main Gate', gateId, gps: readingAt(0.0003), method: 'QR scan' },
  })
  assert.equal(backIn.status, 200, JSON.stringify(backIn.data))
})
