import { PERMIT_TRANSITIONS } from './permit-workflow.mjs'
import { catalogTransitionTables } from './workflow-catalog.mjs'

const transitions = {
  worker: {
    Draft: [{
      action: 'submit_for_verification',
      to: 'Pending verification',
      roles: ['org_admin', 'project_admin', 'workforce_admin'],
      evidence: ['identity_checked', 'eligibility_reviewed'],
    }],
    'Pending verification': [{
      action: 'verify_worker',
      to: 'Verified',
      roles: ['org_admin', 'project_admin', 'workforce_admin'],
      evidence: ['identity_checked'],
      reason: true,
    }, {
      // Sent back: the ID or documents did not match. The registration is fixed and sent again.
      action: 'reject_worker',
      to: 'Rejected',
      roles: ['org_admin', 'project_admin', 'workforce_admin'],
      reason: true,
    }],
    Rejected: [{
      action: 'submit_for_verification',
      to: 'Pending verification',
      roles: ['org_admin', 'project_admin', 'workforce_admin'],
      evidence: ['identity_checked', 'eligibility_reviewed'],
    }],
    Verified: [{
      action: 'schedule_induction',
      to: 'Pending induction',
      roles: ['org_admin', 'project_admin', 'workforce_admin'],
    }],
    'Pending induction': [{
      action: 'complete_induction',
      to: 'Active',
      roles: ['org_admin', 'project_admin', 'workforce_admin', 'safety_manager'],
      evidence: ['induction_completed'],
      reason: true,
    }],
    Active: [{
      action: 'suspend_worker',
      to: 'Suspended',
      roles: ['org_admin', 'project_admin', 'workforce_admin', 'safety_manager'],
      reason: true,
    }],
    Suspended: [{
      action: 'reinstate_worker',
      to: 'Active',
      roles: ['org_admin', 'project_admin', 'workforce_admin', 'safety_manager'],
      evidence: ['eligibility_reviewed'],
      reason: true,
    }],
  },
  // Permit to Work steps live in permit-workflow.mjs and run through the permit document (signature + checklist).
  permit: PERMIT_TRANSITIONS,
  observation: {
    Open: [{
      action: 'assign_corrective_action',
      to: 'In progress',
      roles: ['org_admin', 'project_admin', 'supervisor', 'safety_officer', 'safety_manager'],
      evidence: ['corrective_action_assigned'],
    }],
    'In progress': [{
      action: 'verify_corrective_action',
      to: 'Closed',
      roles: ['org_admin', 'project_admin', 'safety_officer', 'safety_manager'],
      evidence: ['corrective_action_verified'],
      reason: true,
    }],
  },
  incident: {
    Open: [{
      action: 'start_incident_review',
      to: 'Under review',
      roles: ['org_admin', 'project_admin', 'safety_officer', 'safety_manager'],
      evidence: ['immediate_controls_in_place'],
    }],
    'Under review': [{
      action: 'close_incident',
      to: 'Closed',
      roles: ['org_admin', 'project_admin', 'safety_manager'],
      evidence: ['investigation_complete', 'corrective_actions_assigned'],
      reason: true,
    }],
  },
  access: {
    Pending: [{
      action: 'verify_access',
      to: 'Verified',
      roles: ['org_admin', 'project_admin', 'gate_operator'],
      evidence: ['active_worker_confirmed'],
      reason: true,
    }],
    Verified: [{
      action: 'admit_worker',
      to: 'Inside',
      roles: ['org_admin', 'project_admin', 'gate_operator'],
      evidence: ['active_worker_confirmed'],
    }],
    Inside: [{
      action: 'record_exit',
      to: 'Outside',
      roles: ['org_admin', 'project_admin', 'gate_operator'],
      reason: true,
    }],
    Outside: [{
      action: 'admit_worker',
      to: 'Inside',
      roles: ['org_admin', 'project_admin', 'gate_operator'],
      evidence: ['active_worker_confirmed'],
    }],
  },
}

const allRoles = ['org_admin', 'project_admin', 'safety_manager', 'safety_officer', 'workforce_admin', 'supervisor', 'gate_operator', 'engineering_manager', 'quality_manager', 'procurement_manager']

// Registers without a bespoke state machine use this simple, audited lifecycle.
const genericLifecycle = {
  Draft: [{ action: 'submit_record', to: 'Submitted', roles: allRoles }],
  Open: [{ action: 'start_work', to: 'In progress', roles: allRoles }],
  Planned: [{ action: 'start_work', to: 'In progress', roles: allRoles }],
  Scheduled: [{ action: 'start_work', to: 'In progress', roles: allRoles }],
  Due: [{ action: 'start_work', to: 'In progress', roles: allRoles }],
  'Action required': [{ action: 'start_work', to: 'In progress', roles: allRoles }],
  'Inspection due': [{ action: 'start_work', to: 'In progress', roles: allRoles }],
  Pending: [{ action: 'start_review', to: 'In review', roles: allRoles }],
  Submitted: [{ action: 'approve_record', to: 'Approved', roles: allRoles }],
  'In review': [
    { action: 'approve_record', to: 'Approved', roles: allRoles },
    { action: 'close_record', to: 'Closed', roles: allRoles, reason: true },
  ],
  'In progress': [{ action: 'complete_record', to: 'Completed', roles: allRoles, reason: true }],
  Approved: [{ action: 'close_record', to: 'Closed', roles: allRoles, reason: true }],
}

// Every other record type gets its steps from shared/workflows.json (this replaces the observation and
// incident tables above with their fuller catalog versions). Permit, worker and gate pass keep the tables above.
Object.assign(transitions, catalogTransitionTables())

export function getWorkflowActions(record, role) {
  const table = transitions[record.type] ?? genericLifecycle
  return (table[record.status] ?? [])
    // Steps marked `document` (permits) need a signature, so they are offered on the permit document instead.
    .filter((transition) => transition.roles.includes(role) && !transition.document)
    .map(({ action, to, evidence = [], reason = false, needs = [] }) => ({ action, to, evidence, reason, ...(needs.length ? { needs } : {}) }))
}

export function validateTransition(record, input, role, { document = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Workflow action body must be an object.', status: 400 }
  }
  if (Object.keys(input).some((key) => !['action', 'expectedVersion', 'reason', 'evidence'].includes(key))) {
    return { error: 'Workflow action contains unsupported fields.', status: 400 }
  }
  if (input.reason !== undefined && typeof input.reason !== 'string') {
    return { error: 'reason must be a string.', status: 400 }
  }
  const action = typeof input?.action === 'string' ? input.action : ''
  const table = transitions[record.type] ?? genericLifecycle
  const transition = (table[record.status] ?? [])
    .find((candidate) => candidate.action === action)

  if (!transition) {
    return { error: 'This workflow action is not valid for the record’s current state.', status: 409 }
  }
  if (transition.document && !document) {
    return { error: 'Open the permit document to do this step. It needs a signature.', status: 409 }
  }
  if (!transition.roles.includes(role)) {
    return { error: 'Your configured role is not permitted to perform this workflow action.', status: 403 }
  }
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion !== record.version) {
    return { error: 'This record changed since it was loaded. Refresh it before trying again.', status: 409 }
  }
  if (transition.reason && (typeof input.reason !== 'string' || input.reason.trim().length < 8)) {
    return { error: 'Provide a reason of at least 8 characters for this action.', status: 400 }
  }
  if (typeof input.reason === 'string' && input.reason.trim().length > 500) {
    return { error: 'The reason must be 500 characters or fewer.', status: 400 }
  }
  const evidence = input.evidence
  if (evidence !== undefined && (!evidence || typeof evidence !== 'object' || Array.isArray(evidence))) {
    return { error: 'Workflow evidence must be an object.', status: 400 }
  }
  if (evidence && Object.values(evidence).some((value) => typeof value !== 'boolean' && typeof value !== 'string')) {
    return { error: 'Workflow evidence values must be boolean confirmations or strings.', status: 400 }
  }
  for (const requirement of transition.evidence ?? []) {
    if (!evidence || evidence[requirement] !== true) {
      return { error: `Required workflow condition not met: ${requirement}.`, status: 400 }
    }
  }
  const allowedEvidence = new Set(transition.evidence ?? [])
  if (action === 'verify_access' || action === 'admit_worker') allowedEvidence.add('workerCode')
  if (evidence && Object.keys(evidence).some((key) => !allowedEvidence.has(key))) {
    return { error: 'Workflow evidence contains an unsupported condition.', status: 400 }
  }
  if (action === 'verify_access' || action === 'admit_worker') {
    if (typeof evidence?.workerCode !== 'string' || !evidence.workerCode.trim()) {
      return { error: 'Provide the active worker reference being checked at the gate.', status: 400 }
    }
  }

  return { transition }
}

export function getInitialStatus(type, requestedStatus) {
  const initialStatuses = {
    project: 'Planning',
    worker: 'Draft',
    permit: 'Draft',
    observation: 'Open',
    incident: 'Open',
    access: 'Pending',
  }
  const required = initialStatuses[type]
  if (required && requestedStatus !== required) {
    return `New ${type} records must start in ${required}.`
  }
  return null
}
