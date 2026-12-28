import { canCreateRecord } from './access.mjs'
import { ROLE_DEFINITIONS } from './identity.mjs'
import {
  CORE_FIELDS, ROLE_IDS, builtinWorkflow, catalogWorkflow, confirmationLabel, fieldDefinition, fieldValue, isEmptyValue,
  procedureFor, procedurePurpose, resolveState, transitionApplies,
} from './workflow-catalog.mjs'
import { getWorkflowActions } from './workflows.mjs'

/**
 * Step rules and the record-view description for every document workflow.
 * The checks here run on the server before a step is saved; the description tells the record
 * view which steps exist, what to do now, who may do it and what is still missing.
 */

const ADMIN_ROLES = new Set(['org_admin', 'project_admin'])

const BUILTIN_ACTION_LABELS = {
  submit_for_verification: 'Submit for verification', verify_worker: 'Verify worker', schedule_induction: 'Schedule induction',
  complete_induction: 'Complete induction', suspend_worker: 'Suspend worker', reinstate_worker: 'Reinstate worker',
  submit_for_approval: 'Submit for approval', approve_permit: 'Approve permit', activate_permit: 'Activate permit', close_permit: 'Close permit',
  verify_access: 'Verify gate pass', admit_worker: 'Admit worker', record_exit: 'Record exit',
  assign_corrective_action: 'Assign corrective action', verify_corrective_action: 'Verify corrective action',
  start_incident_review: 'Start investigation', close_incident: 'Close incident', verify_capa_effectiveness: 'Verify it worked',
  complete_inspection: 'Complete inspection', submit_record: 'Submit', start_work: 'Start work', start_review: 'Start review',
  approve_record: 'Approve', close_record: 'Close', complete_record: 'Complete',
}

const titleCase = (value) => String(value).replace(/[_-]+/g, ' ').replace(/^\w/, (char) => char.toUpperCase())
const roleLabel = (role) => ROLE_DEFINITIONS[role]?.label ?? titleCase(role)

/** Plain labels of the roles that can really do a step for this record type (admins only listed when nobody else can). */
function whoLabels(roles, type) {
  const able = roles.filter((role) => canCreateRecord(role, type))
  const named = able.filter((role) => !ADMIN_ROLES.has(role))
  return (named.length ? named : able).map(roleLabel)
}

function joinOr(items) {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

function joinAnd(items) {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function findTransition(workflow, record, action) {
  const resolved = resolveState(workflow, record.status)
  if (!resolved) return null
  return workflow.transitions.find((transition) => transition.action === action && transition.from.includes(resolved.state.id)) ?? null
}

function actionLabel(workflow, action) {
  return workflow?.transitions.find((transition) => transition.action === action)?.label ?? BUILTIN_ACTION_LABELS[action] ?? titleCase(action)
}

/**
 * Separation of duties from the catalog: a step marked independentOf other steps must be done by
 * someone other than the person who last did those steps on this record. Returns a message or null.
 */
export function independenceConflict(type, action, actorId, lastActorOf) {
  const workflow = catalogWorkflow(type)
  const transition = workflow?.transitions.find((item) => item.action === action)
  if (!transition || !actorId) return null
  for (const source of transition.independentOf) {
    if (lastActorOf(source) === actorId) {
      return `A different person must do this step. You did “${actionLabel(workflow, source)}” on this record.`
    }
  }
  return null
}

function cleanValue(definition, value) {
  if (value === undefined || value === null) return { value: '' }
  if (definition.type === 'number') {
    if (value === '') return { value: '' }
    const number = typeof value === 'number' ? value : Number(String(value).trim())
    if (!Number.isFinite(number)) return { error: `${definition.label} must be a number.` }
    return { value: number }
  }
  if (typeof value !== 'string' && typeof value !== 'number') return { error: `${definition.label} must be text.` }
  const text = String(value).trim()
  if (!text) return { value: '' }
  if (definition.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) return { error: `${definition.label} must be a date.` }
    return { value: text }
  }
  if (definition.type === 'select' && definition.options && !definition.options.includes(text)) {
    return { error: `${definition.label} must be one of: ${definition.options.join(', ')}.` }
  }
  const limit = definition.type === 'textarea' ? 2000 : 300
  if (text.length > limit) return { error: `${definition.label} must be ${limit} characters or fewer.` }
  return { value: text }
}

function checkFailures(type, transition, values) {
  const failures = []
  for (const check of transition.checks) {
    const definition = fieldDefinition(type, check.field)
    const value = values[check.field]
    if (isEmptyValue(value)) continue
    if (Array.isArray(check.in) && !check.in.includes(value)) {
      failures.push(check.message ?? `${definition?.label ?? check.field} must be ${joinOr(check.in)} for this step.`)
    }
    if (check.atLeast !== undefined) {
      const otherKey = typeof check.atLeast === 'object' ? check.atLeast.field : null
      const minimum = otherKey ? Number(values[otherKey] ?? 0) : Number(check.atLeast)
      if (Number(value) < minimum) {
        const otherLabel = otherKey ? fieldDefinition(type, otherKey)?.label ?? otherKey : String(minimum)
        failures.push(check.message ?? `${definition?.label ?? check.field} must be at least ${otherLabel}.`)
      }
    }
  }
  return failures
}

function currentValues(record, transition) {
  const values = {}
  for (const key of [...transition.requires, ...transition.asks, ...transition.checks.map((check) => check.field), ...transition.checks.flatMap((check) => (check.atLeast?.field ? [check.atLeast.field] : []))]) {
    values[key] = fieldValue(record, fieldDefinition(record.type, key))
  }
  return values
}

/**
 * Check a step before it is saved. Returns { input } for types with built-in steps (left untouched),
 * an { error, status } when the step cannot be done, or the cleaned input plus the record changes
 * (patch) and the step details to keep with the history entry.
 */
export function prepareStepTransition(record, input, context, lastActorOf) {
  const workflow = catalogWorkflow(record.type)
  if (!workflow || !input || typeof input !== 'object' || Array.isArray(input)) return { input }
  const { fields, ...core } = input
  const transition = findTransition(workflow, record, core.action)
  if (!transition) return { input: core }
  if (!transition.roles.includes(context.role)) {
    return { error: `This step is done by ${joinOr(whoLabels(transition.roles, record.type)) || 'another role'}.`, status: 403 }
  }
  if (!transitionApplies(transition, record)) {
    return { error: `“${transition.label}” does not apply to this record.`, status: 409 }
  }
  const conflict = independenceConflict(record.type, transition.action, context.actorId, lastActorOf)
  if (conflict) return { error: conflict, status: 403 }
  if (fields !== undefined && (fields === null || typeof fields !== 'object' || Array.isArray(fields))) {
    return { error: 'Step details must be a list of field values.', status: 400 }
  }
  const allowed = new Set([...transition.requires, ...transition.asks])
  const provided = {}
  for (const [key, raw] of Object.entries(fields ?? {})) {
    const definition = fieldDefinition(record.type, key)
    if (!allowed.has(key) || !definition) return { error: `“${definition?.label ?? key}” is not filled in at this step.`, status: 400 }
    const cleaned = cleanValue(definition, raw)
    if (cleaned.error) return { error: cleaned.error, status: 400 }
    provided[key] = cleaned.value
  }

  const values = { ...currentValues(record, transition), ...provided }
  const missing = transition.requires.filter((key) => isEmptyValue(values[key])).map((key) => fieldDefinition(record.type, key)?.label ?? key)
  if (missing.length) return { error: `Fill in ${joinAnd(missing.map((label) => `“${label}”`))} before you ${transition.label.toLowerCase()}.`, status: 400 }
  const failures = checkFailures(record.type, transition, values)
  if (failures.length) return { error: failures.join(' '), status: 400 }

  const metaChanges = {}
  const coreChanges = {}
  for (const [key, value] of Object.entries(provided)) {
    if (CORE_FIELDS.includes(key) && fieldDefinition(record.type, key)?.core) {
      if (value !== '') coreChanges[key] = String(value)
    } else {
      metaChanges[key] = value
    }
  }
  const sets = transition.sets
  const changed = Object.keys(metaChanges).length || Object.keys(coreChanges).length || Object.keys(sets).length
  const patch = changed
    ? {
      meta: { ...(record.meta ?? {}), ...metaChanges, ...sets },
      owner: coreChanges.owner ?? record.owner ?? '',
      date: coreChanges.date ?? record.date ?? '',
      location: coreChanges.location ?? record.location ?? '',
    }
    : null
  const filled = Object.fromEntries(Object.entries(provided).filter(([, value]) => value !== ''))
  const details = Object.keys(filled).length || Object.keys(sets).length ? { fields: filled, sets } : null
  return { input: core, patch, details, transition }
}

function stateLabel(workflow, status) {
  const resolved = resolveState(workflow, status)
  return resolved?.state.label ?? status
}

function describeFields(record, transition) {
  return [...transition.requires.map((key) => [key, true]), ...transition.asks.map((key) => [key, false])].map(([key, required]) => {
    const definition = fieldDefinition(record.type, key)
    const restriction = transition.checks.find((check) => check.field === key && Array.isArray(check.in))
    const options = definition.options ? (restriction ? definition.options.filter((option) => restriction.in.includes(option)) : definition.options) : null
    const value = fieldValue(record, definition)
    return { key, label: definition.label, type: definition.type, options, required, value: isEmptyValue(value) ? '' : value }
  })
}

/**
 * Everything the record view needs to show the workflow: the steps with their state, the
 * procedure for each step, the next actions (with why a step is blocked) and the history.
 */
export function describeRecordWorkflow(record, { role, actorId, events = [], details = {}, canAct = true, canPerform = () => true } = {}) {
  const catalog = catalogWorkflow(record.type)
  const workflow = catalog ?? builtinWorkflow(record.type)
  const lastActorOf = (action) => events.find((event) => event.action === action)?.actorId
  if (!workflow) {
    return { available: false, type: record.type, status: record.status, steps: [], actions: [], history: historyItems(null, events, details, record.type), notice: 'This record has no workflow steps. Use Edit to keep its details up to date.' }
  }
  const resolved = resolveState(workflow, record.status)
  const current = resolved?.state ?? null
  const visited = new Set([current?.id].filter(Boolean))
  for (const event of events) {
    for (const status of [event.toStatus, event.fromStatus]) {
      const state = resolveState(workflow, status)?.state
      if (state) visited.add(state.id)
    }
  }

  // Next actions.
  let actions = []
  if (catalog) {
    actions = current ? catalog.transitions.filter((transition) => transition.from.includes(current.id) && transitionApplies(transition, record)).map((transition) => {
      const who = whoLabels(transition.roles, record.type)
      const roleOk = transition.roles.includes(role) && canCreateRecord(role, record.type)
      const conflict = independenceConflict(record.type, transition.action, actorId, lastActorOf)
      const fields = describeFields(record, transition)
      const missing = fields.filter((field) => field.required && isEmptyValue(field.value)).map((field) => field.label)
      const blocked = !canAct ? 'Select a project to work on this record.' : !roleOk ? `Only ${joinOr(who)} can do this step.` : conflict ?? (!canPerform(transition.action) ? 'A different person must do this step.' : null)
      return {
        action: transition.action, label: transition.label, to: transition.to, toLabel: stateLabel(catalog, transition.to), tone: transition.tone, hint: transition.hint,
        evidence: transition.evidence.map((key) => ({ key, label: confirmationLabel(key) })),
        reason: transition.reason, reasonLabel: transition.reasonLabel, fields, missing, who,
        allowed: !blocked, mine: roleOk, blocked, kind: 'step',
      }
    }) : []
  } else {
    const byAction = new Map()
    for (const candidateRole of ROLE_IDS) {
      for (const action of getWorkflowActions(record, candidateRole)) {
        const entry = byAction.get(action.action) ?? { ...action, roles: [] }
        entry.roles.push(candidateRole)
        byAction.set(action.action, entry)
      }
    }
    actions = [...byAction.values()].map((action) => {
      const who = whoLabels(action.roles, record.type)
      const roleOk = action.roles.includes(role) && canCreateRecord(role, record.type)
      const blocked = !canAct ? 'Select a project to work on this record.' : !roleOk ? `Only ${joinOr(who)} can do this step.` : !canPerform(action.action) ? (['verify_worker', 'reject_worker'].includes(action.action) ? `The person who sent this worker for verification cannot also check it. Another ${joinOr(who)} must do it.` : 'A different person must do this step, or an earlier step is missing from the history.') : null
      return {
        action: action.action, label: actionLabel(null, action.action), to: action.to, toLabel: stateLabel(workflow, action.to), tone: 'primary', hint: '',
        evidence: action.evidence.map((key) => ({ key, label: confirmationLabel(key) })),
        reason: action.reason, reasonLabel: '', fields: [], missing: [], who, allowed: !blocked, mine: roleOk, blocked, kind: 'builtin',
      }
    })
  }

  // Steps for the stepper.
  const stepNumbers = [...new Set(workflow.states.map((state) => state.step))].sort((a, b) => a - b)
  const finished = Boolean(current?.end)
  const steps = stepNumbers.map((step) => {
    const states = workflow.states.filter((state) => state.step === step)
    const optional = states.every((state) => state.optional)
    const seen = states.filter((state) => visited.has(state.id))
    let status = 'upcoming'
    if (current && step === current.step) status = 'current'
    else if (current && step < current.step) status = optional && !seen.length ? 'skipped' : 'done'
    else if (finished && step > current.step) status = 'skipped'
    const shown = status === 'current' ? current : (status === 'done' && seen.length ? seen[seen.length - 1] : null)
    const labelStates = shown ? [shown] : (states.filter((state) => !state.optional).length ? states.filter((state) => !state.optional) : states)
    const procedureState = shown ?? labelStates[0]
    const doneEvent = status === 'done' || status === 'current'
      ? events.find((event) => states.some((state) => state.id === resolveState(workflow, event.toStatus)?.state.id))
      : null
    const outgoing = catalog ? catalog.transitions.filter((transition) => transition.from.includes(procedureState.id)) : []
    const who = [...new Set(outgoing.flatMap((transition) => whoLabels(transition.roles, record.type)))]
    const procedure = procedureFor(workflow, procedureState.id)
    return {
      step, status, optional,
      label: labelStates.map((state) => state.label).join(' / '),
      stateIds: states.map((state) => state.id),
      tone: shown?.tone ?? 'neutral',
      note: shown?.note ?? '',
      procedure: procedure ? { ...procedure, who } : (who.length ? { do: [], evidence: [], who } : null),
      doneBy: doneEvent ? { actorId: doneEvent.actorId, roleLabel: roleLabel(doneEvent.actorRole), at: doneEvent.createdAt, label: actionLabel(catalog, doneEvent.action) } : null,
    }
  })

  const myActions = actions.filter((action) => action.allowed)
  const others = actions.filter((action) => !action.mine)
  const waitingFor = !myActions.length && others.length ? [...new Set(others.flatMap((action) => action.who))] : []
  let notice = ''
  if (!current) notice = `The status “${record.status}” is not one of the steps for this record. Ask an admin to check it.`
  else if (resolved.legacy) notice = `This record uses an older status, “${record.status}”. It is shown here as “${current.label}” and the next step will update it.`

  return {
    available: true,
    type: record.type,
    source: workflow.source,
    cycle: workflow.cycle,
    purpose: procedurePurpose(workflow),
    status: record.status,
    current: current ? { id: current.id, label: current.label, step: current.step, end: current.end, tone: current.tone, note: current.note } : null,
    stepIndex: current ? stepNumbers.indexOf(current.step) + 1 : 0,
    totalSteps: stepNumbers.length,
    finished,
    notice,
    steps,
    actions,
    waitingFor,
    history: historyItems(workflow, events, details, record.type),
  }
}

function historyItems(workflow, events, details, type) {
  return events.map((event) => {
    const saved = details[event.id]?.fields ?? {}
    return {
      id: event.id,
      action: event.action,
      label: actionLabel(workflow?.source === 'catalog' ? workflow : null, event.action),
      fromStatus: event.fromStatus,
      fromLabel: workflow ? stateLabel(workflow, event.fromStatus) : event.fromStatus,
      toStatus: event.toStatus,
      toLabel: workflow ? stateLabel(workflow, event.toStatus) : event.toStatus,
      actorId: event.actorId,
      roleLabel: roleLabel(event.actorRole),
      reason: event.reason ?? '',
      confirmations: Object.entries(event.evidence ?? {}).filter(([key, value]) => value === true && key !== 'workerCode').map(([key]) => confirmationLabel(key)),
      workerCode: typeof event.evidence?.workerCode === 'string' ? event.evidence.workerCode : '',
      details: Object.entries(saved).map(([key, value]) => ({ key, label: fieldDefinition(type, key)?.label ?? key, value: String(value) })),
      at: event.createdAt,
    }
  })
}
