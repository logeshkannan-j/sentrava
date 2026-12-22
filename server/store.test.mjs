import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createStore } from './store.mjs'
import { validateRecord } from './validation.mjs'
import { getWorkflowActions } from './workflows.mjs'
import { canCreateRecord, canEditRecord, canAccessDepartment, canManageUsers, canSendWhatsApp, canUseGate, canViewType, createTypesForRole, departmentsForRole, allowedTypesForRole, getRoleCatalog, resolveRequestContext } from './access.mjs'
import { DEMO_PASSWORD, DEMO_USERS, PRIMARY_ROLES, hashPassword, hashToken, normalizePhoneNumber, verifyPassword } from './identity.mjs'
import { detectRegisterFocus, generateAiReply } from './ai.mjs'
import { nextReference } from './registers.mjs'
import { setSiteTimeZone, siteDay, siteDayPlus, siteTimeZone } from './site-time.mjs'

test('record validation rejects unsupported categories and invalid calendar dates', () => {
  const invalid = validateRecord({
    module: 'Unknown module',
    type: 'observation',
    name: 'Unsafe condition',
    code: 'OBS-TEST-002',
    owner: 'Safety team',
    status: 'Open',
    date: '2026-02-31',
  })
  assert.ok(invalid.includes('module is not supported.'))
  assert.ok(invalid.includes('date must be a valid calendar date in YYYY-MM-DD format.'))
  assert.ok(validateRecord({ trade: 'x'.repeat(81) }, { partial: true }).includes('trade must be a string of 80 characters or fewer.'))
  assert.ok(validateRecord({ status: 'Closed' }, { partial: true }).includes('status must be changed through a workflow transition.'))
  assert.ok(validateRecord({
    module: 'Workforce', type: 'worker', name: 'New worker', code: 'WRK-TEST-099',
    owner: 'Contractor', status: 'Active', date: '2026-12-20',
  }).some((issue) => issue.includes('must start in Draft')))
  const project = {
    module: 'Projects', type: 'project', name: 'New project', code: 'PR-TEST-001',
    owner: 'Project administrator', status: 'Planning', date: '2026-12-20',
  }
  assert.deepEqual(validateRecord(project), [])
  assert.ok(validateRecord({ ...project, status: 'Pending' }).some((issue) => issue.includes('must start in Planning')))
  assert.deepEqual(validateRecord({ name: 'Updated worker name' }, { partial: true }), [])
})

test('dashboard aggregates persisted records instead of frontend constants', () => {
  const store = createStore(':memory:', { seed: true })
  try {
    const dashboard = store.getDashboard()
    assert.equal(dashboard.dataset, 'sample')
    assert.deepEqual(dashboard.kpis, {
      projects: 2,
      workforceInside: 2,
      activePermits: 2,
      openObservations: 2,
    })
  } finally {
    store.close()
  }
})

test('record search, module filtering, and pagination use database results', () => {
  const store = createStore(':memory:', { seed: true })
  try {
    const results = store.listRecords({ module: 'Workforce', query: 'Arun', limit: 1 })
    assert.equal(results.total, 1)
    assert.equal(results.records[0].name, 'Arun Kumar')
    assert.equal(results.records[0].code, 'WRK-08421')
  } finally {
    store.close()
  }
})

test('created observations advance only through validated workflow actions', () => {
  const store = createStore(':memory:')
  try {
    const created = store.createRecord({
      module: 'Safety Management',
      type: 'observation',
      name: 'Loose cable near access route',
      code: 'OBS-TEST-001',
      owner: 'Site Safety',
      status: 'Open',
      date: '2026-12-20',
    })

    assert.equal(store.listRecords({ module: 'Safety Management' }).total, 1)
    const transition = store.transitionRecord(created.id, {
      action: 'assign_corrective_action',
      expectedVersion: created.version,
      evidence: { corrective_action_assigned: true },
    }, { projectIds: [created.projectId], actorId: 'test-user', role: 'safety_officer' })
    assert.equal(transition.record.status, 'In progress')
    assert.equal(store.listRecords({ status: 'In progress' }).records[0].code, 'OBS-TEST-001')
  } finally {
    store.close()
  }
})

test('permit steps need the permit document: the general workflow route cannot skip signatures', () => {
  // The full permit lifecycle (signatures, checklist, approval rules, expiry) is tested in permit-document.test.mjs.
  const store = createStore(':memory:')
  try {
    const permit = store.createRecord({
      module: 'Safety Management',
      type: 'permit',
      name: 'Tower crane lift',
      code: 'PTW-FLOW-001',
      owner: 'Lift supervisor',
      status: 'Draft',
      date: '2026-12-20',
    })
    const author = { projectIds: [permit.projectId], actorId: 'permit-author', role: 'safety_officer' }
    assert.deepEqual(getWorkflowActions(permit, 'org_admin'), [])
    const generic = store.transitionRecord(permit.id, { action: 'request_permit', expectedVersion: permit.version }, author)
    assert.equal(generic.status, 409)
    assert.match(generic.error, /permit document/)
    const oldStep = store.transitionRecord(permit.id, {
      action: 'submit_for_approval',
      expectedVersion: permit.version,
      evidence: { risk_assessment_complete: true, controls_verified: true },
    }, author)
    assert.equal(oldStep.status, 409)
    assert.equal(store.getRecord(permit.id).status, 'Draft')

    const document = store.permits.getPermit(permit.id, author)
    assert.equal(document.document.permitType, 'Lifting')
    assert.equal(document.progress.next.slot, 'request')
    assert.ok(document.document.checklist.length > 0)
    assert.equal(store.getWorkflowHistory(permit.id, author.projectIds).length, 0)
  } finally {
    store.close()
  }
})

test('project scoping keeps records and mutations within the selected project', () => {
  const store = createStore(':memory:', { seed: true })
  try {
    const created = store.createRecord({
      module: 'Workforce',
      type: 'worker',
      name: 'North Project Worker',
      code: 'WRK-NORTH-001',
      owner: 'North Contractor',
      status: 'Draft',
      date: '2026-12-20',
    }, { projectId: 'PR-2026-014' })
    assert.equal(store.listRecords({ projectIds: ['PR-2026-001'], type: 'worker' }).total, 3)
    assert.deepEqual(store.listRecords({ projectIds: ['PR-2026-014'], type: 'worker' }).records.map((record) => record.code), ['WRK-NORTH-001'])
    assert.equal(store.getRecord(created.id, ['PR-2026-001']), null)
    assert.equal(store.updateRecord(created.id, { name: 'Unauthorized edit' }, { projectIds: ['PR-2026-001'] }), null)
  } finally {
    store.close()
  }
})

test('workflow transitions enforce role, required evidence, version, and audit history', () => {
  const store = createStore(':memory:')
  try {
    const worker = store.createRecord({
      module: 'Workforce',
      type: 'worker',
      name: 'Ravi Kumar',
      code: 'WRK-FLOW-001',
      owner: 'Metro Contractors',
      trade: 'Electrician',
      status: 'Draft',
      date: '2026-12-20',
    })
    const context = { projectIds: [worker.projectId], actorId: 'reviewer-1', role: 'workforce_admin' }
    assert.deepEqual(getWorkflowActions(worker, 'workforce_admin').map((item) => item.action), ['submit_for_verification'])

    const missingEvidence = store.transitionRecord(worker.id, {
      action: 'submit_for_verification',
      expectedVersion: worker.version,
      evidence: { identity_checked: true },
    }, context)
    assert.equal(missingEvidence.status, 400)
    assert.match(missingEvidence.error, /eligibility_reviewed/)

    const denied = store.transitionRecord(worker.id, {
      action: 'submit_for_verification',
      expectedVersion: worker.version,
      evidence: { identity_checked: true, eligibility_reviewed: true },
    }, { ...context, role: 'worker' })
    assert.equal(denied.status, 403)

    const submitted = store.transitionRecord(worker.id, {
      action: 'submit_for_verification',
      expectedVersion: worker.version,
      evidence: { identity_checked: true, eligibility_reviewed: true },
    }, context)
    assert.equal(submitted.record.status, 'Pending verification')
    assert.equal(submitted.record.version, worker.version + 1)
    assert.equal(store.getWorkflowHistory(worker.id, context.projectIds).length, 1)
    assert.equal(store.canPerformWorkflowAction(worker.id, 'verify_worker', context.actorId), false)

    const stale = store.transitionRecord(worker.id, {
      action: 'verify_worker',
      expectedVersion: worker.version,
      reason: 'Identity reviewed and approved',
      evidence: { identity_checked: true },
    }, context)
    assert.equal(stale.status, 409)

    const selfApproved = store.transitionRecord(worker.id, {
      action: 'verify_worker',
      expectedVersion: submitted.record.version,
      reason: 'Identity reviewed and approved',
      evidence: { identity_checked: true },
    }, context)
    assert.equal(selfApproved.status, 403)

    const reviewed = store.transitionRecord(worker.id, {
      action: 'verify_worker',
      expectedVersion: submitted.record.version,
      reason: 'Identity reviewed and approved',
      evidence: { identity_checked: true },
    }, { ...context, actorId: 'reviewer-2' })
    assert.equal(reviewed.record.status, 'Verified')
    assert.equal(store.getWorkflowHistory(worker.id, context.projectIds).length, 2)
  } finally {
    store.close()
  }
})

test('project context and role policy reject unauthorized scope and record types', () => {
  const projects = [
    { id: 'PR-2026-001' },
    { id: 'PR-2026-014' },
  ]
  const context = resolveRequestContext(
    { headers: { 'x-project-id': 'PR-2026-014' } },
    projects,
    'gate_operator',
    'PR-2026-014',
  )
  assert.deepEqual(context.projectIds, ['PR-2026-014'])
  assert.throws(
    () => resolveRequestContext(
      { headers: { 'x-project-id': 'PR-2026-001' } },
      projects,
      'gate_operator',
      'PR-2026-014',
    ),
    (error) => error.status === 403,
  )
  assert.equal(canCreateRecord('gate_operator', 'access'), true)
  assert.equal(canCreateRecord('gate_operator', 'incident'), false)
  assert.equal(canEditRecord('workforce_admin', { type: 'worker', status: 'Draft' }), true)
  assert.equal(canEditRecord('workforce_admin', { type: 'worker', status: 'Active' }), false)
})

test('gate access requires an active worker in the same project', () => {
  const store = createStore(':memory:')
  try {
    const worker = store.createRecord({
      module: 'Workforce',
      type: 'worker',
      name: 'Active worker',
      code: 'WRK-GATE-001',
      owner: 'Metro Contractors',
      trade: 'Electrician',
      status: 'Active',
      date: '2026-12-20',
    })
    const pass = store.createRecord({
      module: 'Security & Access',
      type: 'access',
      name: 'North gate check',
      code: 'GA-FLOW-001',
      owner: 'Gate team',
      status: 'Pending',
      date: '2026-12-20',
    })
    const context = { projectIds: [worker.projectId], actorId: 'gate-operator', role: 'gate_operator' }
    const invalidWorker = store.transitionRecord(pass.id, {
      action: 'verify_access',
      expectedVersion: pass.version,
      reason: 'Gate identity and project access checked',
      evidence: { active_worker_confirmed: true, workerCode: 'WRK-NOT-ACTIVE' },
    }, context)
    assert.equal(invalidWorker.status, 400)

    const verified = store.transitionRecord(pass.id, {
      action: 'verify_access',
      expectedVersion: pass.version,
      reason: 'Gate identity and project access checked',
      evidence: { active_worker_confirmed: true, workerCode: worker.code },
    }, context)
    assert.equal(verified.record.status, 'Verified')

    const admitted = store.transitionRecord(pass.id, {
      action: 'admit_worker',
      expectedVersion: verified.record.version,
      evidence: { active_worker_confirmed: true, workerCode: worker.code },
    }, context)
    assert.equal(admitted.record.status, 'Inside')
  } finally {
    store.close()
  }
})

test('legacy SQLite database migration adds project scope and version safely', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sentrava-migration-'))
  const databasePath = join(directory, 'legacy.sqlite')
  const legacyDb = new DatabaseSync(databasePath)
  legacyDb.exec(`
    CREATE TABLE records (
      id TEXT PRIMARY KEY, module TEXT NOT NULL, record_type TEXT NOT NULL,
      name TEXT NOT NULL, reference TEXT NOT NULL UNIQUE, owner TEXT NOT NULL,
      trade TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, due_date TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE safety_metrics (
      month TEXT PRIMARY KEY, compliance REAL NOT NULL, lost_time_incidents INTEGER NOT NULL
    );
    CREATE TABLE attendance_metrics (
      day_label TEXT PRIMARY KEY, attendance_count INTEGER NOT NULL
    );
    INSERT INTO records VALUES
      ('legacy-1', 'Workforce', 'worker', 'Legacy worker', 'WRK-LEGACY-001',
       'Legacy Contractor', 'Mason', 'Draft', '2026-12-20', '2026-12-16T00:00:00.000Z',
       '2026-12-16T00:00:00.000Z');
  `)
  legacyDb.close()

  const store = createStore(databasePath)
  try {
    const legacy = store.getRecord('legacy-1', ['PR-2026-001'])
    assert.equal(legacy.projectId, 'PR-2026-001')
    assert.equal(legacy.version, 1)
    assert.equal(legacy.trade, 'Mason')
    assert.deepEqual(store.listProjects().map((project) => project.id), ['PR-2026-014', 'PR-2026-001', 'PR-2026-021'].sort())
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('worker registration trade is stored and can be updated', () => {
  const store = createStore(':memory:')
  try {
    const worker = store.createRecord({
      module: 'Workforce',
      type: 'worker',
      name: 'Ravi Kumar',
      code: 'WRK-TEST-001',
      owner: 'Metro Contractors',
      trade: 'Electrician',
      status: 'Draft',
      date: '2026-12-20',
    })
    assert.equal(store.listRecords({ module: 'Workforce' }).records[0].trade, 'Electrician')
    const updated = store.updateRecord(worker.id, { trade: 'Electrical supervisor' })
    assert.equal(updated.trade, 'Electrical supervisor')
  } finally {
    store.close()
  }
})

test('each register validates its own structured fields', () => {
  const base = { module: 'Toolbox Talks', type: 'toolbox_talk', name: 'Work near live traffic', owner: 'Safety Officer', status: 'Scheduled', date: '2026-12-20' }
  const missing = validateRecord(base)
  assert.ok(missing.some((issue) => /Topic is required/.test(issue)))
  assert.ok(missing.some((issue) => /Presenter is required/.test(issue)))
  assert.ok(missing.some((issue) => /Attendees is required/.test(issue)), 'missing required meta fields are reported on create')

  const invalidOption = validateRecord({ ...base, module: 'Unsafe Acts', type: 'unsafe_act', status: 'Open', meta: { actType: 'Not a real act' } })
  assert.ok(invalidOption.some((issue) => /Act type must be one of/.test(issue)))
  assert.ok(invalidOption.every((issue) => !/module is not supported|type is not supported/.test(issue)))

  const valid = validateRecord({ ...base, meta: { topic: 'Live traffic', presenter: 'Meera S.', attendees: 18, durationMinutes: 15 } })
  assert.deepEqual(valid, [])

  const observation = validateRecord({ module: 'Observations', type: 'observation', name: 'Edge protection gap', code: 'OBS-TEST-100', owner: 'Safety team', status: 'Open', date: '2026-12-20' })
  assert.deepEqual(observation, [], 'existing register stays compatible without meta')
})

test('server assigns the next reference from each register sequence', () => {
  const store = createStore(':memory:')
  try {
    const first = store.createRecord({ module: 'Toolbox Talks', type: 'toolbox_talk', name: 'First talk', owner: 'Meera S.', status: 'Scheduled', date: '2026-12-20', meta: { topic: 'PPE', presenter: 'Meera S.', attendees: 10 } })
    const second = store.createRecord({ module: 'Toolbox Talks', type: 'toolbox_talk', name: 'Second talk', owner: 'Meera S.', status: 'Scheduled', date: '2026-12-21', meta: { topic: 'Lifting', presenter: 'Meera S.', attendees: 12 } }, { projectId: 'PR-2026-014' })
    const year = new Date().getUTCFullYear()
    assert.equal(first.code, `TBT-${year}-001`)
    assert.equal(second.code, `TBT-${year}-001`, 'numbering is per project')
    const third = store.createRecord({ module: 'Toolbox Talks', type: 'toolbox_talk', name: 'Third talk', owner: 'Meera S.', status: 'Scheduled', date: '2026-12-22', meta: { topic: 'Heat', presenter: 'Meera S.', attendees: 8 } })
    assert.equal(third.code, `TBT-${year}-002`)
    assert.throws(() => store.createRecord({ module: 'Projects', type: 'project', name: 'No code project', owner: 'Admin', status: 'Planning', date: '2026-12-22' }), /Project code is required/)
  } finally {
    store.close()
  }
})

test('new registers can progress through the generic audited lifecycle', () => {
  const store = createStore(':memory:')
  try {
    const record = store.createRecord({ module: 'Toolbox Talks', type: 'toolbox_talk', name: 'Working at height', owner: 'Safety Officer', status: 'Scheduled', date: '2026-12-20', meta: { topic: 'Height', presenter: 'Kavya M.', attendees: 14 } })
    const context = { projectIds: [record.projectId], actorId: 'test-safety', role: 'safety_officer' }
    assert.deepEqual(getWorkflowActions(record, 'safety_officer').map((item) => item.action), ['start_work'])
    const started = store.transitionRecord(record.id, { action: 'start_work', expectedVersion: record.version }, context)
    assert.equal(started.record.status, 'In progress')
    const shortReason = store.transitionRecord(record.id, { action: 'complete_record', expectedVersion: started.record.version, reason: 'ok' }, context)
    assert.equal(shortReason.status, 400)
    const completed = store.transitionRecord(record.id, { action: 'complete_record', expectedVersion: started.record.version, reason: 'Talk delivered and attendance recorded' }, context)
    assert.equal(completed.record.status, 'Completed')
    assert.equal(store.getWorkflowHistory(record.id, context.projectIds).length, 2)
  } finally {
    store.close()
  }
})

test('password hashing, token hashing and phone normalisation are safe and deterministic', () => {
  const first = hashPassword('Sentrava@2026')
  const second = hashPassword('Sentrava@2026')
  assert.match(first, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/)
  assert.notEqual(first, second, 'each password hash uses a fresh salt')
  assert.equal(verifyPassword('Sentrava@2026', first), true)
  assert.equal(verifyPassword('wrong-password', first), false)
  assert.equal(verifyPassword('Sentrava@2026', 'plain-text'), false)
  const token = 'session-token-value'
  assert.match(hashToken(token), /^[a-f0-9]{64}$/)
  assert.equal(hashToken(token), hashToken(token))
  assert.notEqual(hashToken(token), token)
  assert.equal(normalizePhoneNumber('+91 98765 43210'), '919876543210')
  assert.equal(normalizePhoneNumber('(044) 2345-6789'), '04423456789')
  assert.equal(normalizePhoneNumber('12345'), '')
  assert.equal(normalizePhoneNumber(null), '')
})

test('department roles receive isolated register, department and capability policies', () => {
  const catalog = getRoleCatalog()
  assert.equal(new Set(catalog.map((role) => role.id)).size, catalog.length)
  assert.equal(catalog.filter((role) => role.primary).length, PRIMARY_ROLES.length)
  assert.ok(catalog.every((role) => role.allowedTypes === '*' || Array.isArray(role.allowedTypes)))
  assert.ok(catalog.every((role) => role.createTypes === '*' || Array.isArray(role.createTypes)))

  // Safety officers own safety registers, not HR or security registers.
  assert.equal(canViewType('safety_officer', 'observation'), true)
  assert.equal(canViewType('safety_officer', 'permit'), true)
  assert.equal(canViewType('safety_officer', 'leave'), false)
  assert.equal(canViewType('safety_officer', 'visitor'), false)
  assert.equal(canCreateRecord('safety_officer', 'observation'), true)
  assert.equal(canCreateRecord('safety_officer', 'leave'), false)
  assert.ok(allowedTypesForRole('safety_officer').includes('observation'))
  assert.ok(!allowedTypesForRole('safety_officer').includes('leave'))

  // HR manager creates HR registers only.
  assert.equal(canViewType('workforce_admin', 'leave'), true)
  assert.equal(canCreateRecord('workforce_admin', 'leave'), true)
  assert.equal(canCreateRecord('workforce_admin', 'permit'), false)
  assert.ok(createTypesForRole('workforce_admin').includes('worker'))

  // Engineering manager also owns MEP registers.
  assert.deepEqual(departmentsForRole('engineering_manager'), ['engineering', 'mep'])
  assert.equal(canAccessDepartment('engineering_manager', 'mep'), true)
  assert.equal(canAccessDepartment('engineering_manager', 'security'), false)
  assert.equal(canAccessDepartment('org_admin', 'procurement'), true)

  // Capability flags.
  assert.equal(canUseGate('gate_operator'), true)
  assert.equal(canUseGate('supervisor'), true)
  assert.equal(canUseGate('safety_officer'), false)
  assert.equal(canSendWhatsApp('worker'), false)
  assert.equal(canSendWhatsApp('quality_manager'), true)
  assert.equal(canManageUsers('org_admin'), true)
  assert.equal(canManageUsers('project_admin'), false, 'only the organization admin manages accounts')
  assert.equal(canManageUsers('hr_manager_fake'), false)
  assert.equal(canManageUsers('workforce_admin'), false)

  // Editing drafts only for permitted types and editable statuses.
  assert.equal(canEditRecord('safety_officer', { type: 'observation', status: 'Draft' }), true)
  assert.equal(canEditRecord('safety_officer', { type: 'observation', status: 'Closed' }), false)
  assert.equal(canEditRecord('safety_officer', { type: 'leave', status: 'Pending' }), false)
})

test('demo accounts authenticate with hashed passwords and sessions resolve identity', () => {
  const store = createStore(':memory:', { seed: true })
  try {
    const users = store.listUsers()
    assert.equal(users.length, DEMO_USERS.length)
    const manager = store.authenticate('safety.manager', DEMO_PASSWORD)
    assert.equal(manager.username, 'safety.manager')
    assert.equal(manager.role, 'safety_manager')
    assert.equal(store.authenticate('safety.manager', 'not-the-password'), null)
    assert.equal(store.authenticate('safety.officer', DEMO_PASSWORD).department, 'safety')

    const session = store.createSession(manager.id)
    assert.ok(session.token.length > 20)
    assert.equal(store.getSessionUser(session.token).username, 'safety.manager')
    store.deleteSession(session.token)
    assert.equal(store.getSessionUser(session.token), null)

    const created = store.createUser({ username: 'hr.new', displayName: 'New HR User', role: 'workforce_admin', department: 'hr', password: 'StrongPass@123', phone: '+91 90000 00001', projectIds: ['PR-2026-001'] })
    assert.equal(created.username, 'hr.new')
    assert.equal(created.phone, '919000000001')
    assert.equal(store.authenticate('hr.new', 'StrongPass@123').id, created.id)
    assert.equal(store.getUserByPhone('919000000001').username, 'hr.new')
  } finally {
    store.close()
  }
})

test('register focus detection recognises labels, record references and common shorthand', () => {
  assert.equal(detectRegisterFocus('Show me open permits'), 'permit')
  assert.equal(detectRegisterFocus('Which inspections are overdue?'), 'inspection')
  assert.equal(detectRegisterFocus('How many quality audits are open'), 'quality_audit')
  assert.equal(detectRegisterFocus('Show employee leave requests'), 'leave')
  assert.equal(detectRegisterFocus('List observations and their owners'), 'observation')
  assert.equal(detectRegisterFocus('Show me the JSA for deck works'), 'jsa')
  assert.equal(detectRegisterFocus('Crane inspection status please'), 'tower_crane')
  assert.equal(detectRegisterFocus('What is PTW-2026-014?'), 'permit')
  assert.equal(detectRegisterFocus('Give me today\u2019s briefing'), null)
  assert.equal(detectRegisterFocus('Who is on site right now?'), null)
  assert.equal(detectRegisterFocus('Show workers and their phone numbers'), 'worker')
})

test('AI focus keeps the shown register for follow-ups but yields to an explicitly named register', () => {
  const records = [
    { id: 'obs-1', module: 'Safety Management', type: 'observation', name: 'Edge protection gap', code: 'OBS-2026-001', owner: 'Safety', status: 'Open', date: '2026-12-18', projectId: 'PR-TEST', version: 1, meta: {} },
    { id: 'ptw-1', module: 'Permit to Work', type: 'permit', name: 'Hot work at Deck 4', code: 'PTW-2026-001', owner: 'MEP', status: 'Draft', date: '2026-12-31', projectId: 'PR-TEST', version: 1, meta: {} },
    { id: 'ptw-2', module: 'Permit to Work', type: 'permit', name: 'Confined space entry', code: 'PTW-2026-002', owner: 'MEP', status: 'Active', date: '2026-12-31', projectId: 'PR-TEST', version: 1, meta: {} },
  ]
  const explicit = generateAiReply({ message: 'Show me open permits', records, projectName: 'Test project', focusType: 'observation' })
  assert.equal(explicit.meta.focusType, 'permit')
  assert.match(explicit.content, /PTW-2026-001/)
  assert.doesNotMatch(explicit.content, /PTW-2026-002/)
  assert.doesNotMatch(explicit.content, /OBS-2026-001/)
  const filteredOut = generateAiReply({ message: 'Show overdue permits', records, projectName: 'Test project', focusType: 'observation' })
  assert.equal(filteredOut.meta.focusType, 'permit')
  assert.match(filteredOut.content, /No work permit records match this filter \(Overdue\)\. 2 work permit records exist/)
  const followUp = generateAiReply({ message: 'How many are open?', records, projectName: 'Test project', focusType: 'observation' })
  assert.equal(followUp.meta.focusType, 'observation')
  assert.match(followUp.content, /OBS-2026-001/)
  assert.doesNotMatch(followUp.content, /PTW-2026-001/)
})
test('a real site has only the administrator account, and a changed password setting is the way back in', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sentrava-real-site-'))
  const file = join(dir, 'site.sqlite')
  try {
    // A sample database first: nine accounts on the public demo password.
    let store = createStore(file, { seed: true })
    assert.equal(store.listUsers().length, DEMO_USERS.length)
    const keptId = store.createUser({ username: 'site.engineer', displayName: 'Site Engineer', role: 'engineering_manager', department: 'engineering', password: 'Engineer2026x', projectIds: '*' }).id
    store.close()

    // Opened as a real site: sample people are switched off, the administrator gets the private password.
    store = createStore(file, { seed: true, adminPassword: 'Harbour2026site' })
    assert.equal(store.authenticate('admin', DEMO_PASSWORD), null)
    assert.equal(store.authenticate('safety.manager', DEMO_PASSWORD), null)
    const admin = store.authenticate('admin', 'Harbour2026site')
    assert.equal(admin.role, 'org_admin')
    assert.equal(store.authenticate('site.engineer', 'Engineer2026x').id, keptId)
    // The administrator then picks their own password in the app; a restart keeps it.
    store.updateUser(admin.id, { password: 'MyOwnChoice77' })
    store.close()
    store = createStore(file, { seed: true, adminPassword: 'Harbour2026site' })
    assert.equal(store.authenticate('admin', 'Harbour2026site'), null)
    assert.ok(store.authenticate('admin', 'MyOwnChoice77'))
    store.close()

    // Forgotten password: changing the setting resets it.
    store = createStore(file, { seed: true, adminPassword: 'NewSetting2027' })
    assert.equal(store.authenticate('admin', 'MyOwnChoice77'), null)
    assert.ok(store.authenticate('admin', 'NewSetting2027'))
    store.close()

    // A brand-new real site never gets the sample people at all.
    const fresh = createStore(':memory:', { seed: true, adminPassword: 'Harbour2026site' })
    assert.deepEqual(fresh.listUsers().map((user) => user.username), ['admin'])
    fresh.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('"today" is the site\'s day: India unless Settings name another time zone, never the UTC date', () => {
  // 20:15 UTC on 22 December is already 01:45 on 23 December in India.
  const lateUtc = new Date('2026-12-22T20:15:00.000Z')
  assert.equal(siteDay(lateUtc, 'Asia/Kolkata'), '2026-12-23')
  assert.equal(siteDay(lateUtc, 'UTC'), '2026-12-22')
  assert.equal(siteDayPlus(7, new Date('2026-12-28T20:00:00.000Z'), 'Asia/Kolkata'), '2027-01-05')
  assert.equal(siteDayPlus(-1, lateUtc, 'Asia/Kolkata'), '2026-12-22')
  assert.equal(siteDay('not a date'), '')
  const store = createStore(':memory:', { seed: true })
  try {
    assert.equal(siteTimeZone(), 'Asia/Kolkata')
    // A permit raised at 00:30 on 1 January in India gets the new year's reference.
    assert.match(nextReference([], 'permit', new Date('2026-12-31T19:00:00.000Z')), /^PTW-2027-/)
    store.setSetting('timezone', 'Asia/Dubai')
    assert.equal(siteTimeZone(), 'Asia/Dubai')
    assert.equal(siteDay(lateUtc), '2026-12-23')
    assert.match(nextReference([], 'permit', new Date('2026-12-31T19:00:00.000Z')), /^PTW-2026-/)
    store.setSetting('timezone', 'Not/A_Zone')
    assert.equal(siteTimeZone(), 'Asia/Kolkata')
  } finally {
    store.close()
    setSiteTimeZone('Asia/Kolkata')
  }
})
