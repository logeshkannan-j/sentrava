// Security Gate Phase 3: shift windows, the weekly roster, manual-entry reasons and repeat-IN handling.
// Store tests pin the day/night attribution rules (night belongs to its start date) against the site
// clock; HTTP tests drive a real server with the seeded sample worker WRK-07764 (Outside at seed).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer as createNetServer } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.mjs'
import { siteDay } from './site-time.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-attendance-test-'))
const children = []
const PROJECT = 'PR-2026-001'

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

async function api(baseUrl, path, { method = 'GET', projectId, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(projectId ? { 'x-project-id': projectId } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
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

before(async () => {
  main = await startServer('main')
  gateOp = await startServer('gateop', { SENTRAVA_DEV_ROLE: 'gate_operator' })
})

after(() => {
  for (const child of children) child.kill()
  try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* files may still be locked on Windows */ }
})

test('shift windows: day is today, night after midnight belongs to the day it started', () => {
  const store = createStore(join(tempDir, 'store-shifts.sqlite'), { seed: true })
  try {
    const config = store.setShiftConfig(PROJECT, { day: { start: '08:00', end: '20:00' }, night: { start: '20:00', end: '08:00' } })
    assert.deepEqual(store.getShiftConfig(PROJECT), config)
    const win = (iso) => store.resolveShiftWindow(new Date(iso), config)
    // Asia/Kolkata is UTC+5:30.
    assert.deepEqual([win('2026-12-21T03:30:00.000Z').shift, win('2026-12-21T03:30:00.000Z').attendanceDate], ['Day', '2026-12-21'], '09:00 IST is Day')
    assert.deepEqual([win('2026-12-21T16:00:00.000Z').shift, win('2026-12-21T16:00:00.000Z').attendanceDate], ['Night', '2026-12-21'], '21:30 IST is Night of the same date')
    assert.deepEqual([win('2026-12-21T20:00:00.000Z').shift, win('2026-12-21T20:00:00.000Z').attendanceDate], ['Night', '2026-12-21'], '01:30 IST next day still belongs to the night that started on the 21st')
    assert.deepEqual([win('2026-12-22T02:00:00.000Z').shift, win('2026-12-22T02:00:00.000Z').attendanceDate], ['Night', '2026-12-21'], '07:30 IST is still that night')
    assert.deepEqual([win('2026-12-22T03:00:00.000Z').shift, win('2026-12-22T03:00:00.000Z').attendanceDate], ['Day', '2026-12-22'], '08:30 IST starts the next Day')
    assert.throws(() => store.setShiftConfig(PROJECT, { day: { start: '25:00', end: '20:00' }, night: { start: '20:00', end: '08:00' } }), /Day shift start/)
  } finally {
    store.close()
  }
})

test('roster: an assignment runs from its date until a later one supersedes it', () => {
  const store = createStore(join(tempDir, 'store-roster.sqlite'), { seed: true })
  try {
    const worker = store.createRecord({
      module: 'Workforce', type: 'worker', name: 'Rostered Rani', owner: 'Metro Contractors', status: 'Active', date: '2026-12-01', trade: 'Mason',
      meta: { gender: 'Female', employmentType: 'Contractor', shift: 'Day' },
    }, { projectId: PROJECT })
    assert.equal(store.resolveWorkerShift(worker.id, '2026-12-21', [PROJECT], 'Day'), 'Day', 'default shift before any assignment')

    const night = store.createShiftAssignment({ workerId: worker.id, shift: 'Night', effectiveFrom: '2026-12-21' }, { projectId: PROJECT, actorName: 'Test' })
    assert.equal(night.workerName, 'Rostered Rani')
    assert.equal(store.resolveWorkerShift(worker.id, '2026-12-20', [PROJECT], 'Day'), 'Day')
    assert.equal(store.resolveWorkerShift(worker.id, '2026-12-21', [PROJECT], 'Day'), 'Night')
    assert.equal(store.resolveWorkerShift(worker.id, '2026-12-27', [PROJECT], 'Day'), 'Night', 'open-ended until replaced')

    const day = store.createShiftAssignment({ workerId: worker.id, shift: 'Day', effectiveFrom: '2026-12-28' }, { projectId: PROJECT, actorName: 'Test' })
    assert.equal(store.resolveWorkerShift(worker.id, '2026-12-27', [PROJECT], 'Day'), 'Night')
    assert.equal(store.resolveWorkerShift(worker.id, '2026-12-28', [PROJECT], 'Day'), 'Day')
    const previous = store.getShiftAssignment(night.id, [PROJECT])
    assert.equal(previous.effectiveTo, '2026-12-27', 'the new assignment closes the earlier open-ended one')
    assert.equal(day.effectiveTo, '')

    assert.throws(() => store.createShiftAssignment({ workerId: worker.id, shift: 'Evening', effectiveFrom: '2026-12-21' }, { projectId: PROJECT }), /Day or Night/)
    assert.throws(() => store.createShiftAssignment({ workerId: 'missing', shift: 'Day', effectiveFrom: '2026-12-21' }, { projectId: PROJECT }), /not found/i)
  } finally {
    store.close()
  }
})

test('manual entry needs a reason; a repeat IN is “Attendance already marked”', () => {
  const store = createStore(join(tempDir, 'store-attendance.sqlite'), { seed: true })
  try {
    const context = { projectIds: [PROJECT], actorId: 'guard-1' }
    const scan = store.getGateScan('WRK-07764', [PROJECT])
    assert.equal(scan.found, true)
    assert.equal(scan.attendance.alreadyIn, false)
    assert.ok(['Day', 'Night'].includes(scan.attendance.shift))
    assert.equal(scan.attendance.attendanceDate, siteDay())

    const noReason = store.gateAction({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'Manual entry' }, context)
    assert.equal(noReason.status, 400)
    assert.equal(noReason.code, 'MANUAL_REASON_REQUIRED')

    const shortReason = store.gateAction({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'Manual entry', reason: 'forgot' }, context)
    assert.equal(shortReason.status, 400)

    const granted = store.gateAction({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'Manual entry', reason: 'Card forgotten, photo checked' }, context)
    assert.equal(granted.ok, true, JSON.stringify(granted))
    assert.equal(granted.event.manualReason, 'Card forgotten, photo checked')
    assert.equal(granted.event.shift, scan.attendance.shift)
    assert.equal(granted.event.attendanceDate, scan.attendance.attendanceDate)
    assert.match(granted.event.detail, /Manual entry: Card forgotten/)

    const repeat = store.gateAction({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'QR scan' }, context)
    assert.equal(repeat.status, 409)
    assert.equal(repeat.code, 'ALREADY_MARKED_IN')
    assert.match(repeat.error, /Attendance already marked/)

    const rescan = store.getGateScan('WRK-07764', [PROJECT])
    assert.equal(rescan.attendance.alreadyIn, true)
    assert.match(rescan.message, /Attendance already marked/)

    const attendance = store.getAttendance([PROJECT], { date: granted.event.attendanceDate, shift: granted.event.shift })
    const present = attendance.present.find((entry) => entry.code === 'WRK-07764')
    assert.ok(present, 'the manual IN appears in attendance')
    assert.equal(present.manual, true)
    assert.equal(present.insideNow, true)
    assert.ok(attendance.counts.present >= 1)
  } finally {
    store.close()
  }
})

test('HTTP: shift config and roster are Admin/HR/Safety writes; the gate team only views', async () => {
  const badTime = await api(main.baseUrl, '/api/security-gate/shift-config', {
    method: 'PUT', projectId: PROJECT, body: { config: { day: { start: '8am', end: '20:00' }, night: { start: '20:00', end: '08:00' } } },
  })
  assert.equal(badTime.status, 400)

  const saved = await api(main.baseUrl, '/api/security-gate/shift-config', {
    method: 'PUT', projectId: PROJECT, body: { config: { day: { start: '08:00', end: '20:00' }, night: { start: '20:00', end: '08:00' } } },
  })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal(saved.data.config.night.end, '08:00')

  const gateView = await api(gateOp.baseUrl, '/api/security-gate/shift-config', { projectId: PROJECT })
  assert.equal(gateView.status, 200)
  assert.equal(gateView.data.canManage, false)
  const gateWrite = await api(gateOp.baseUrl, '/api/security-gate/shift-config', {
    method: 'PUT', projectId: PROJECT, body: { config: { day: { start: '09:00', end: '21:00' }, night: { start: '21:00', end: '09:00' } } },
  })
  assert.equal(gateWrite.status, 403)
  const gateAssign = await api(gateOp.baseUrl, '/api/shift-assignments', {
    method: 'POST', projectId: PROJECT, body: { workerId: 'any', shift: 'Day', effectiveFrom: siteDay() },
  })
  assert.equal(gateAssign.status, 403)

  const workers = await api(main.baseUrl, '/api/records?type=worker&limit=100', { projectId: PROJECT })
  const joseph = workers.data.records.find((record) => record.code === 'WRK-07764')
  assert.ok(joseph, 'sample worker WRK-07764 exists')
  const assigned = await api(main.baseUrl, '/api/shift-assignments', {
    method: 'POST', projectId: PROJECT, body: { workerId: joseph.id, shift: 'Night', effectiveFrom: siteDay() },
  })
  assert.equal(assigned.status, 201, JSON.stringify(assigned.data))
  assert.equal(assigned.data.assignment.shift, 'Night')
  assert.equal(assigned.data.assignment.workerCode, 'WRK-07764')

  const listed = await api(main.baseUrl, '/api/shift-assignments', { projectId: PROJECT })
  assert.ok(listed.data.assignments.some((entry) => entry.id === assigned.data.assignment.id))

  const removed = await api(main.baseUrl, `/api/shift-assignments/${assigned.data.assignment.id}`, { method: 'DELETE', projectId: PROJECT })
  assert.equal(removed.status, 200)
  const afterRemoval = await api(main.baseUrl, '/api/shift-assignments', { projectId: PROJECT })
  assert.equal(afterRemoval.data.assignments.some((entry) => entry.id === assigned.data.assignment.id), false)
})

test('HTTP: manual IN over the wire, repeat IN message, attendance list and induction block', async () => {
  const scan = (body) => api(main.baseUrl, '/api/gate/scan', { method: 'POST', projectId: PROJECT, body })
  const action = (body) => api(main.baseUrl, '/api/gate/action', { method: 'POST', projectId: PROJECT, body })

  const before = await scan({ code: 'WRK-07764' })
  assert.equal(before.data.found, true)
  assert.equal(before.data.attendance.alreadyIn, false, JSON.stringify(before.data.attendance))

  const noReason = await action({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'Manual entry' })
  assert.equal(noReason.status, 400)
  assert.equal(noReason.data.code, 'MANUAL_REASON_REQUIRED')

  const granted = await action({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'Manual entry', reason: 'Card forgotten, photo checked' })
  assert.equal(granted.status, 200, JSON.stringify(granted.data))
  assert.equal(granted.data.event.manualReason, 'Card forgotten, photo checked')
  assert.equal(granted.data.event.attendanceDate, before.data.attendance.attendanceDate)

  const repeat = await action({ code: 'WRK-07764', direction: 'IN', gate: 'North Gate', method: 'QR scan' })
  assert.equal(repeat.status, 409)
  assert.equal(repeat.data.code, 'ALREADY_MARKED_IN')
  assert.match(repeat.data.error, /Attendance already marked/)

  const rescan = await scan({ code: 'WRK-07764' })
  assert.equal(rescan.data.attendance.alreadyIn, true)
  assert.match(rescan.data.message, /Attendance already marked/)

  const attendance = await api(main.baseUrl, `/api/gate/attendance?date=${granted.data.event.attendanceDate}&shift=${granted.data.event.shift}`, { projectId: PROJECT })
  assert.equal(attendance.status, 200)
  assert.equal(attendance.data.shift, granted.data.event.shift)
  const present = attendance.data.present.find((entry) => entry.code === 'WRK-07764')
  assert.ok(present, 'present list contains the manually marked worker')
  assert.equal(present.manual, true)
  assert.equal(present.insideNow, true)

  // A worker without completed induction is blocked with that reason, manual entry included.
  const draft = await api(main.baseUrl, '/api/records', {
    method: 'POST', projectId: PROJECT,
    body: { module: 'Workforce', type: 'worker', name: 'Not Inducted', owner: 'Metro Contractors', status: 'Draft', date: '2026-12-20' },
  })
  assert.equal(draft.status, 201, JSON.stringify(draft.data))
  const blockedScan = await scan({ code: draft.data.record.code })
  assert.equal(blockedScan.data.eligible, false)
  assert.match(blockedScan.data.message, /Induction is not completed/)
  const blockedAction = await action({ code: draft.data.record.code, direction: 'IN', gate: 'North Gate', method: 'Manual entry', reason: 'Card forgotten, photo checked' })
  assert.equal(blockedAction.status, 403)
  assert.match(blockedAction.data.error, /Induction is not completed/)
})
