/**
 * Permit to Work lifecycle, in the same format as the other tables in workflows.mjs.
 *
 * Draft → Submitted (receiver signs) → Safety checked (safety officer signs) → Approved (issuer signs)
 * → Active → Closed (hand-back + closure signatures). Rejected goes back to Draft with a reason;
 * Suspended, Cancelled and Expired cover the rest.
 *
 * Every step is marked `document: true`: it can only run through the permit document
 * (server/permit-document.mjs), which collects the signature and checks the checklist in the same step.
 */

export const PERMIT_RECEIVER_ROLES = ['org_admin', 'project_admin', 'safety_manager', 'safety_officer', 'supervisor']
export const PERMIT_CHECKER_ROLES = ['org_admin', 'project_admin', 'safety_manager', 'safety_officer']
export const PERMIT_ISSUER_ROLES = ['org_admin', 'project_admin', 'safety_manager']
/** Who may upload or reset the company checklist for a permit type. */
export const PERMIT_TEMPLATE_ROLES = ['org_admin', 'project_admin', 'safety_manager']

export const PERMIT_STATUSES = ['Draft', 'Submitted', 'Safety checked', 'Approved', 'Active', 'Suspended', 'Expired', 'Closed', 'Cancelled']
/** Older permits created before the permit document keep working: "Pending approval" acts as Submitted, "Expiring" as Active. */
export const LEGACY_PERMIT_STATUS = { 'Pending approval': 'Submitted', Expiring: 'Active' }
export const canonicalPermitStatus = (status) => LEGACY_PERMIT_STATUS[status] ?? status

/** The signature boxes on the document, in the order they are signed. */
export const SIGNATURE_SLOTS = {
  request: {
    label: 'Requested by', role: 'Permit receiver', roles: PERMIT_RECEIVER_ROLES,
    statement: 'I have read this permit. The work, hazards and precautions are described correctly, and my team will follow them.',
  },
  check: {
    label: 'Checked by', role: 'Safety officer', roles: PERMIT_CHECKER_ROLES,
    statement: 'I have checked the site and the compliance checklist. The answers recorded on this permit are true.',
  },
  approve: {
    label: 'Approved by', role: 'Permit issuer / area in-charge', roles: PERMIT_ISSUER_ROLES,
    statement: 'I authorise this work for the place and time written on this permit, with the precautions listed.',
  },
  extension: {
    label: 'Extension', role: 'Permit issuer', roles: PERMIT_ISSUER_ROLES,
    statement: 'I have rechecked the conditions and extend this permit to the new end time shown.',
  },
  handback: {
    label: 'Hand-back', role: 'Permit receiver', roles: PERMIT_RECEIVER_ROLES,
    statement: 'The work is finished or stopped. All my workers, tools and waste are out of the area.',
  },
  closure: {
    label: 'Closure', role: 'Safety officer / issuer', roles: PERMIT_CHECKER_ROLES,
    statement: 'I have inspected the area. It is safe, isolations are removed, and the permit is closed.',
  },
}

const step = (action, to, roles, extra = {}) => ({ action, to, roles, document: true, ...extra })

const submittedSteps = [
  step('safety_check_permit', 'Safety checked', PERMIT_CHECKER_ROLES, { sign: 'check' }),
  step('reject_permit', 'Draft', PERMIT_CHECKER_ROLES, { reason: true }),
  step('cancel_permit', 'Cancelled', PERMIT_ISSUER_ROLES, { reason: true }),
]

const activeSteps = (status) => [
  step('extend_permit', 'Active', PERMIT_ISSUER_ROLES, { sign: 'extension', reason: true }),
  step('suspend_permit', 'Suspended', PERMIT_CHECKER_ROLES, { reason: true }),
  step('hand_back_permit', status, PERMIT_RECEIVER_ROLES, { sign: 'handback' }),
  step('close_permit', 'Closed', PERMIT_CHECKER_ROLES, { sign: 'closure' }),
]

export const PERMIT_TRANSITIONS = {
  Draft: [
    step('request_permit', 'Submitted', PERMIT_RECEIVER_ROLES, { sign: 'request' }),
    step('cancel_permit', 'Cancelled', PERMIT_RECEIVER_ROLES, { reason: true }),
  ],
  Submitted: submittedSteps,
  'Pending approval': submittedSteps,
  'Safety checked': [
    step('approve_permit', 'Approved', PERMIT_ISSUER_ROLES, { sign: 'approve' }),
    step('reject_permit', 'Draft', PERMIT_ISSUER_ROLES, { reason: true }),
    step('cancel_permit', 'Cancelled', PERMIT_ISSUER_ROLES, { reason: true }),
  ],
  Approved: [
    step('activate_permit', 'Active', PERMIT_RECEIVER_ROLES, { evidence: ['toolbox_talk_done', 'permit_displayed'] }),
    step('cancel_permit', 'Cancelled', PERMIT_ISSUER_ROLES, { reason: true }),
  ],
  Active: activeSteps('Active'),
  Expiring: activeSteps('Expiring'),
  Suspended: [
    step('resume_permit', 'Active', PERMIT_ISSUER_ROLES, { reason: true, evidence: ['conditions_rechecked'] }),
    step('hand_back_permit', 'Suspended', PERMIT_RECEIVER_ROLES, { sign: 'handback' }),
    step('close_permit', 'Closed', PERMIT_CHECKER_ROLES, { sign: 'closure' }),
    step('cancel_permit', 'Cancelled', PERMIT_ISSUER_ROLES, { reason: true }),
  ],
  Expired: [
    step('hand_back_permit', 'Expired', PERMIT_RECEIVER_ROLES, { sign: 'handback' }),
    step('close_permit', 'Closed', PERMIT_CHECKER_ROLES, { sign: 'closure' }),
  ],
}

/** States the expiry job moves to Expired once the end of validity has passed. */
export const EXPIRABLE_STATUSES = ['Approved', 'Active', 'Expiring', 'Suspended']
export const CLOSED_STATUSES = ['Closed', 'Cancelled']

/** Plain-English names for every permit action (history, buttons, notifications). */
export const PERMIT_ACTION_LABELS = {
  request_permit: 'Sent for safety check',
  safety_check_permit: 'Safety check signed',
  approve_permit: 'Approved and issued',
  activate_permit: 'Work started',
  extend_permit: 'Validity extended',
  suspend_permit: 'Work stopped (suspended)',
  resume_permit: 'Work resumed',
  hand_back_permit: 'Handed back',
  close_permit: 'Permit closed',
  reject_permit: 'Sent back for changes',
  cancel_permit: 'Permit cancelled',
  expire_permit: 'Permit expired',
  submit_for_approval: 'Sent for approval',
}

export const PERMIT_EVIDENCE_LABELS = {
  toolbox_talk_done: 'A toolbox talk was given to everyone on this permit.',
  permit_displayed: 'A copy of the permit is displayed at the work spot.',
  conditions_rechecked: 'The conditions were rechecked and it is safe to restart.',
}

export function permitTransitionsFor(status) {
  return PERMIT_TRANSITIONS[status] ?? []
}

export function findPermitTransition(status, action) {
  return permitTransitionsFor(status).find((transition) => transition.action === action) ?? null
}
