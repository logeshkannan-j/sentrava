import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from './store.mjs'
import { registers } from './registers.mjs'
import { getWorkflowActions } from './workflows.mjs'
import { describeRecordWorkflow } from './document-workflows.mjs'
import {
  builtinWorkflow, catalogProblems, catalogTypes, catalogWorkflow, procedureFor, procedurePurpose, resolveState,
} from './workflow-catalog.mjs'

const BUILTIN = ['permit', 'worker', 'access']

function withStore(run) {
  const store = createStore(':memory:', { seed: true })
  try { return run(store) } finally { store.close() }
}

const ctx = (record, actorId, role) => ({ projectIds: [record.projectId], actorId, role })
const latest = (store, id) => store.getRecord(id)
const step = (store, id, actorId, role, input) => {
  const record = latest(store, id)
  return store.transitionRecord(id, { expectedVersion: record.version, ...input }, ctx(record, actorId, role))
}
const create = (store, type, overrides = {}) => store.createRecord({
  module: registers[type].module, type, name: `Test ${type}`, owner: 'Site team', status: registers[type].initialStatus,
  date: '2026-12-30', priority: 'Medium', meta: {}, ...overrides,
}, { projectId: 'PR-2026-001' })
const describe = (store, id, role, actorId) => describeRecordWorkflow(latest(store, id), {
  role, actorId, events: store.getWorkflowHistory(id), details: store.getWorkflowStepDetails(id),
  canPerform: (action) => store.canPerformWorkflowAction(id, action, actorId),
})

test('every record type has a sound workflow and a procedure for every step', () => {
  assert.deepEqual(catalogProblems(), [])
  for (const type of Object.keys(registers)) {
    if (type === 'project') continue
    const workflow = catalogWorkflow(type) ?? builtinWorkflow(type)
    assert.ok(workflow, `${type} has a workflow`)
    assert.ok(procedurePurpose(workflow), `${type} has a purpose`)
    assert.equal(workflow.states[0].id, registers[type].initialStatus, `${type} starts at its first status`)
    for (const state of workflow.states) {
      const procedure = procedureFor(workflow, state.id)
      assert.ok(procedure?.do.length, `${type} / ${state.id} has a procedure`)
    }
  }
  for (const type of BUILTIN) assert.equal(catalogWorkflow(type), null, `${type} keeps its built-in steps`)
  assert.equal(catalogTypes().length, Object.keys(registers).length - BUILTIN.length - 1)
})

test('old statuses map to the new steps and existing records stay valid', () => {
  withStore((store) => {
    for (const record of store.listRecords({ limit: 5000 }).records) {
      const workflow = catalogWorkflow(record.type) ?? builtinWorkflow(record.type)
      if (!workflow) continue
      assert.ok(resolveState(workflow, record.status), `${record.code} (${record.type}) status ${record.status} maps to a step`)
    }
  })
  const expectations = [
    ['incident', 'Under review', 'Under investigation'], ['risk_assessment', 'Pending review', 'Under review'], ['jsa', 'In review', 'Under review'],
    ['inspection', 'Pending', 'Scheduled'], ['audit', 'Closed', 'Findings closed'], ['scaffolding', 'Tagged green', 'Tagged safe'],
    ['capa', 'In progress', 'Action plan'], ['equipment', 'Certified', 'Tagged safe'], ['activity', 'Complete', 'Completed'],
    ['training', 'Scheduled', 'Planned'], ['observation', 'Completed', 'Closed'], ['lifting_tools', 'Completed', 'Scheduled'],
  ]
  for (const [type, oldStatus, state] of expectations) {
    const resolved = resolveState(catalogWorkflow(type), oldStatus)
    assert.equal(resolved?.state.id, state, `${type} ${oldStatus}`)
    assert.equal(resolved.legacy, true)
  }
  // A legacy status offers the steps of the state it maps to, and the next step writes the new status.
  assert.deepEqual(getWorkflowActions({ type: 'incident', status: 'Under review' }, 'safety_officer').map((item) => item.action), ['record_corrective_actions'])
  withStore((store) => {
    const legacy = store.listRecords({ type: 'incident', status: 'Under review', limit: 5 }).records[0]
    const moved = step(store, legacy.id, 'officer.a', 'safety_officer', {
      action: 'record_corrective_actions', evidence: { investigation_complete: true },
      fields: { rootCause: 'Edge protection removed for material loading and not replaced', correctiveActions: 'Fixed guardrail gate; loading bay procedure briefed' },
    })
    assert.equal(moved.record.status, 'Corrective actions')
    // No record of who started the old review: the closing step is still possible for a safety manager.
    const closed = step(store, legacy.id, 'manager.b', 'safety_manager', { action: 'close_investigation', evidence: { corrective_actions_completed: true }, reason: 'Actions checked on site' })
    assert.equal(closed.record.status, 'Closed')
  })
})

test('incident: required fields, roles and a different person to close', () => {
  withStore((store) => {
    const incident = create(store, 'incident', { name: 'Worker slipped on wet stairs' })
    assert.equal(incident.status, 'Open')
    const noFields = step(store, incident.id, 'officer.a', 'safety_officer', { action: 'start_incident_review', evidence: { immediate_controls_in_place: true } })
    assert.equal(noFields.status, 400)
    assert.match(noFields.error, /Immediate action.*Investigation owner/)
    const noTick = step(store, incident.id, 'officer.a', 'safety_officer', { action: 'start_incident_review', fields: { immediateAction: 'Area mopped and signed', investigationOwner: 'Meera S.' } })
    assert.equal(noTick.status, 400)
    const started = step(store, incident.id, 'officer.a', 'safety_officer', {
      action: 'start_incident_review', evidence: { immediate_controls_in_place: true }, fields: { immediateAction: 'Area mopped and signed', investigationOwner: 'Meera S.' },
    })
    assert.equal(started.record.status, 'Under investigation')
    assert.equal(latest(store, incident.id).meta.investigationOwner, 'Meera S.')
    const actions = step(store, incident.id, 'officer.a', 'safety_officer', {
      action: 'record_corrective_actions', evidence: { investigation_complete: true },
      fields: { rootCause: 'Curing water flowing onto stairs', correctiveActions: 'Drain channel added; anti-slip strips fitted', owner: 'Civil team', date: '2027-01-05' },
    })
    assert.equal(actions.record.status, 'Corrective actions')
    assert.equal(latest(store, incident.id).owner, 'Civil team')
    assert.equal(latest(store, incident.id).date, '2027-01-05')

    const officerClose = step(store, incident.id, 'officer.a', 'safety_officer', { action: 'close_investigation', evidence: { corrective_actions_completed: true }, reason: 'All actions done' })
    assert.equal(officerClose.status, 403, 'a safety officer cannot close an incident')
    const view = describe(store, incident.id, 'safety_officer', 'officer.a')
    const close = view.actions.find((item) => item.action === 'close_investigation')
    assert.equal(close.allowed, false)
    assert.match(close.blocked, /Only Safety Manager/)
    assert.deepEqual(view.waitingFor, ['Safety Manager'])

    const ownClose = step(store, incident.id, 'officer.a', 'safety_manager', { action: 'close_investigation', evidence: { corrective_actions_completed: true }, reason: 'All actions done' })
    assert.equal(ownClose.status, 403, 'the person who started the investigation cannot close it')
    assert.equal(store.canPerformWorkflowAction(incident.id, 'close_investigation', 'officer.a'), false)
    const closed = step(store, incident.id, 'manager.b', 'safety_manager', { action: 'close_investigation', evidence: { corrective_actions_completed: true }, reason: 'All actions done' })
    assert.equal(closed.record.status, 'Closed')

    const done = describe(store, incident.id, 'safety_manager', 'manager.b')
    assert.equal(done.finished, true)
    assert.deepEqual(done.steps.map((item) => item.status), ['done', 'done', 'done', 'current'])
    assert.equal(done.history.length, 3)
    assert.ok(done.history[1].details.some((item) => item.label === 'Root cause'))
  })
})

test('observation: assign, act, verify by someone else, close', () => {
  withStore((store) => {
    const observation = create(store, 'observation', { name: 'Loose cable across walkway' })
    assert.equal(step(store, observation.id, 'sup.a', 'supervisor', { action: 'assign_corrective_action', evidence: { corrective_action_assigned: true } }).record.status, 'In progress')
    assert.equal(step(store, observation.id, 'sup.a', 'supervisor', { action: 'record_action_taken', fields: { actionTaken: 'Cable lifted onto hooks' } }).record.status, 'Action taken')
    assert.equal(step(store, observation.id, 'sup.a', 'supervisor', { action: 'verify_corrective_action', evidence: { corrective_action_verified: true }, reason: 'Checked on site' }).status, 403, 'a supervisor cannot verify')
    assert.equal(step(store, observation.id, 'sup.a', 'safety_officer', { action: 'verify_corrective_action', evidence: { corrective_action_verified: true }, reason: 'Checked on site' }).status, 403, 'not the same person')
    const sentBack = step(store, observation.id, 'officer.b', 'safety_officer', { action: 'send_back', reason: 'Second cable still on the floor' })
    assert.equal(sentBack.record.status, 'In progress')
    step(store, observation.id, 'sup.a', 'supervisor', { action: 'record_action_taken', fields: { actionTaken: 'Both cables lifted onto hooks' } })
    assert.equal(step(store, observation.id, 'officer.b', 'safety_officer', { action: 'verify_corrective_action', evidence: { corrective_action_verified: true }, reason: 'Walkway clear' }).record.status, 'Verified')
    assert.equal(step(store, observation.id, 'officer.b', 'safety_officer', { action: 'close_record' }).record.status, 'Closed')
  })
})

test('NCR and CAPA need a root cause, an action plan and an independent effectiveness check', () => {
  withStore((store) => {
    const ncr = create(store, 'ncr', { name: 'Honeycombing in column C4' })
    const q = (actorId, input) => step(store, ncr.id, actorId, 'quality_manager', input)
    assert.equal(q('qa.a', { action: 'start_work', fields: { containment: 'Column C4 held — no further pours above' } }).record.status, 'In progress')
    assert.equal(q('qa.a', { action: 'complete_record', reason: 'Repair done and crew trained', fields: { rootCause: 'Poor vibration at the lap zone', correctiveAction: 'Repair with micro-concrete; retrain vibrator operators' } }).record.status, 'Completed')
    assert.equal(q('qa.a', { action: 'verify_capa_effectiveness', evidence: { effectiveness_checked: true }, fields: { verification: 'Next 5 pours checked' } }).status, 403, 'not the person who implemented it')
    assert.equal(q('qa.b', { action: 'verify_capa_effectiveness', evidence: { effectiveness_checked: true }, fields: { verification: 'Next 5 pours checked' } }).record.status, 'Verified effective')
    assert.equal(q('qa.b', { action: 'close_record' }).record.status, 'Closed')
    assert.equal(latest(store, ncr.id).meta.containment, 'Column C4 held — no further pours above')

    // An NCR implemented without a written root cause cannot be verified until one is added.
    const quick = create(store, 'ncr', { name: 'Missing weld records' })
    step(store, quick.id, 'qa.a', 'quality_manager', { action: 'start_work' })
    step(store, quick.id, 'qa.a', 'quality_manager', { action: 'complete_record', reason: 'Records rebuilt from UT reports' })
    const blocked = step(store, quick.id, 'qa.b', 'quality_manager', { action: 'verify_capa_effectiveness', evidence: { effectiveness_checked: true } })
    assert.equal(blocked.status, 400)
    assert.match(blocked.error, /“Root cause”, “Corrective action plan” and “Verification method”/)

    const capa = create(store, 'capa', { name: 'Repeat housekeeping findings', meta: { source: 'Inspection' } })
    const c = (actorId, input) => step(store, capa.id, actorId, 'safety_manager', input)
    assert.equal(c('sm.a', { action: 'record_root_cause', fields: { rootCause: 'No daily clean-up slot in the plan' } }).record.status, 'Root cause identified')
    assert.equal(c('sm.a', { action: 'agree_action_plan', fields: { correctiveAction: 'Clean-up before lunch', preventiveAction: 'Add to the daily plan' } }).record.status, 'Action plan')
    assert.equal(c('sm.a', { action: 'mark_implemented', reason: 'Clean-up slot started this week' }).record.status, 'Implemented')
    assert.equal(c('sm.b', { action: 'verify_capa_effectiveness', evidence: { effectiveness_checked: true }, fields: { verification: 'Two weekly inspections clear' } }).record.status, 'Verified effective')
    assert.equal(c('sm.b', { action: 'close_record' }).record.status, 'Closed')
  })
})

test('inspection findings must all be closed; risk assessments need an independent approver', () => {
  withStore((store) => {
    const inspection = create(store, 'inspection', { name: 'Weekly scaffold walk' })
    step(store, inspection.id, 'officer.a', 'safety_officer', { action: 'start_inspection' })
    const done = step(store, inspection.id, 'officer.a', 'safety_officer', { action: 'complete_inspection', evidence: { inspection_checklist_done: true }, fields: { score: '86', findings: 3 } })
    assert.equal(done.record.status, 'Completed')
    assert.equal(latest(store, inspection.id).meta.score, 86, 'numbers are stored as numbers')
    const early = step(store, inspection.id, 'officer.a', 'safety_officer', { action: 'close_findings', fields: { closedFindings: 2 } })
    assert.equal(early.status, 400)
    assert.match(early.error, /Close every finding first/)
    assert.equal(step(store, inspection.id, 'officer.a', 'safety_officer', { action: 'close_findings', fields: { closedFindings: 3 } }).record.status, 'Findings closed')

    const ra = create(store, 'risk_assessment', { name: 'Shaft formwork', meta: { activity: 'Shaft formwork', hazards: 'Fall from height', likelihood: 3, severity: 4, controls: 'Harness, guardrails', risk: 'Medium' } })
    assert.equal(step(store, ra.id, 'sup.a', 'supervisor', { action: 'submit_for_review', evidence: { hazards_reviewed: true } }).record.status, 'Under review')
    assert.equal(step(store, ra.id, 'sup.a', 'supervisor', { action: 'approve_assessment', reason: 'Controls are adequate', fields: { reviewDate: '2027-06-30' } }).status, 403)
    const noDate = step(store, ra.id, 'mgr.b', 'safety_manager', { action: 'approve_assessment', reason: 'Controls are adequate' })
    assert.equal(noDate.status, 400)
    assert.match(noDate.error, /Next review/)
    assert.equal(step(store, ra.id, 'mgr.b', 'safety_manager', { action: 'approve_assessment', reason: 'Controls are adequate', fields: { reviewDate: '2027-06-30' } }).record.status, 'Approved')
    assert.equal(step(store, ra.id, 'mgr.b', 'safety_manager', { action: 'mark_due_for_review', reason: 'Method changed to jump form' }).record.status, 'Due for review')
    assert.equal(step(store, ra.id, 'sup.a', 'supervisor', { action: 'start_revision' }).record.status, 'Draft')
  })
})

test('step details are checked, saved with the history and fixed values are written', () => {
  withStore((store) => {
    const scaffold = create(store, 'scaffolding', { name: 'Tower B scaffold' })
    const unknown = step(store, scaffold.id, 'officer.a', 'safety_officer', { action: 'tag_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: { inspector: 'Ravi', height: '12' } })
    assert.equal(unknown.status, 400, 'only fields of this step can be filled in')
    const badType = step(store, scaffold.id, 'officer.a', 'safety_officer', { action: 'tag_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: ['Ravi'] })
    assert.equal(badType.status, 400)
    const safe = step(store, scaffold.id, 'officer.a', 'safety_officer', { action: 'tag_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: { inspector: 'Ravi K.' } })
    assert.equal(safe.record.status, 'Tagged safe')
    assert.equal(latest(store, scaffold.id).meta.tag, 'Green')
    const history = describe(store, scaffold.id, 'safety_officer', 'officer.a').history
    assert.deepEqual(history[0].details, [{ key: 'inspector', label: 'Scaffold inspector', value: 'Ravi K.' }])

    const crane = create(store, 'tower_crane', { name: 'TC-2 monthly', meta: { craneId: 'TC-2' } })
    const badOption = step(store, crane.id, 'eng.a', 'engineering_manager', { action: 'tag_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: { result: 'Maybe', lastInspection: '2026-12-20', loadTest: 'Pass' } })
    assert.equal(badOption.status, 400)
    const failedResult = step(store, crane.id, 'eng.a', 'engineering_manager', { action: 'tag_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: { result: 'Fail', lastInspection: '2026-12-20', loadTest: 'Pass' } })
    assert.equal(failedResult.status, 400, 'cannot tag safe with a failed result')
    const unsafe = step(store, crane.id, 'eng.a', 'engineering_manager', { action: 'tag_unsafe', evidence: { taken_out_of_use: true }, fields: { defects: 'Slew brake slipping' } })
    assert.equal(unsafe.record.status, 'Tagged unsafe')
    assert.equal(latest(store, crane.id).meta.result, 'Fail')
    step(store, crane.id, 'eng.a', 'engineering_manager', { action: 'mark_repaired', fields: { repairDetails: 'Brake pads replaced' } })
    assert.equal(step(store, crane.id, 'eng.a', 'engineering_manager', { action: 'reinspect_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: { result: 'Pass' } }).status, 403, 'the repairer cannot re-inspect')
    assert.equal(step(store, crane.id, 'admin.b', 'project_admin', { action: 'reinspect_safe', evidence: { inspection_checklist_done: true, tag_fixed: true }, fields: { result: 'Pass' } }).record.status, 'Re-inspected')
    const view = describe(store, crane.id, 'engineering_manager', 'eng.a')
    assert.deepEqual(view.steps.map((item) => item.status), ['done', 'done', 'done', 'current'])
  })
})

test('steps that only apply to some records, and roles from other departments', () => {
  withStore((store) => {
    const pass = create(store, 'material', { name: 'Rebar delivery', meta: { direction: 'Inbound', quantity: '12 t' } })
    step(store, pass.id, 'gate.a', 'gate_operator', { action: 'approve_pass' })
    const wrongWay = step(store, pass.id, 'gate.a', 'gate_operator', { action: 'release_material', evidence: { material_checked: true } })
    assert.equal(wrongWay.status, 409)
    const view = describe(store, pass.id, 'gate_operator', 'gate.a')
    assert.deepEqual(view.actions.map((item) => item.action), ['receive_material'])
    assert.equal(step(store, pass.id, 'gate.a', 'gate_operator', { action: 'receive_material', evidence: { material_checked: true } }).record.status, 'Received')

    const leave = create(store, 'leave', { name: 'Casual leave', meta: { employee: 'Arun', leaveType: 'Casual' } })
    assert.equal(step(store, leave.id, 'officer.a', 'safety_officer', { action: 'approve_leave', fields: { toDate: '2027-01-02', days: 2 } }).status, 403)
    assert.equal(step(store, leave.id, 'hr.a', 'workforce_admin', { action: 'approve_leave', fields: { toDate: '2027-01-02', days: 2 } }).record.status, 'Approved')
  })
})

test('built-in permit, worker and gate pass steps are unchanged and described for the record view', () => {
  // Permit steps need signatures, so they live on the permit document and are never offered as generic workflow buttons.
  assert.deepEqual(getWorkflowActions({ type: 'permit', status: 'Draft' }, 'supervisor').map((item) => item.action), [])
  assert.deepEqual(getWorkflowActions({ type: 'permit', status: 'Submitted' }, 'safety_officer').map((item) => item.action), [])
  assert.deepEqual(getWorkflowActions({ type: 'worker', status: 'Draft' }, 'workforce_admin').map((item) => item.action), ['submit_for_verification'])
  assert.deepEqual(getWorkflowActions({ type: 'access', status: 'Verified' }, 'gate_operator').map((item) => item.action), ['admit_worker'])
  assert.deepEqual(getWorkflowActions({ type: 'toolbox_talk', status: 'Scheduled' }, 'org_admin').map((item) => item.action), ['start_work'])
  withStore((store) => {
    const worker = store.listRecords({ type: 'worker', limit: 1 }).records[0]
    const view = describe(store, worker.id, 'workforce_admin', 'hr.z')
    assert.equal(view.source, 'builtin')
    assert.ok(view.steps.length > 1)
    assert.ok(view.steps.every((step) => step.procedure.do.length))
  })
})
