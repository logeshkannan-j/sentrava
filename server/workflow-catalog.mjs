import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registers } from './registers.mjs'

/**
 * Workflow catalog: the steps, rules and procedure for every record type, read from
 * shared/workflows.json and shared/procedures.json. Pure data helpers only — no database access —
 * so server/workflows.mjs can import it without creating an import cycle.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = JSON.parse(readFileSync(resolve(root, 'shared/workflows.json'), 'utf8'))
const procedures = JSON.parse(readFileSync(resolve(root, 'shared/procedures.json'), 'utf8'))

export const ROLE_IDS = ['org_admin', 'project_admin', 'safety_manager', 'safety_officer', 'workforce_admin', 'supervisor', 'gate_operator', 'engineering_manager', 'quality_manager', 'procurement_manager', 'worker', 'contractor']
export const CORE_FIELDS = ['owner', 'date', 'location']

const clone = (value) => JSON.parse(JSON.stringify(value))
const list = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value])

function expandRoles(roles) {
  const out = []
  for (const name of list(roles)) {
    const group = source.roleGroups[name]
    for (const role of group ?? [name]) if (!out.includes(role)) out.push(role)
  }
  return out
}

function normaliseTransition(raw) {
  const reasonLabel = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : ''
  return {
    action: raw.action,
    label: raw.label ?? raw.action,
    from: list(raw.from),
    to: raw.to,
    roles: expandRoles(raw.roles),
    evidence: list(raw.confirm),
    reason: Boolean(raw.reason),
    reasonLabel,
    requires: list(raw.requires),
    asks: list(raw.asks).filter((key) => !list(raw.requires).includes(key)),
    sets: raw.sets && typeof raw.sets === 'object' ? { ...raw.sets } : {},
    checks: list(raw.checks),
    independentOf: list(raw.independentOf),
    when: raw.when && typeof raw.when === 'object' ? { ...raw.when } : null,
    tone: raw.tone ?? 'primary',
    hint: raw.hint ?? '',
  }
}

function buildWorkflow(type, definition) {
  const template = definition.template ? source.templates[definition.template] : null
  if (definition.template && !template) throw new Error(`Workflow for ${type} uses unknown template ${definition.template}.`)
  const base = clone(template ?? { states: definition.states ?? [], transitions: definition.transitions ?? [], aliases: definition.aliases ?? {}, cycle: definition.cycle })
  let states = base.states.map((state) => ({ ...state, templateId: state.id }))
  let transitions = base.transitions.map((transition) => ({ ...transition }))
  let aliases = { ...(base.aliases ?? {}) }

  if (template) {
    if (definition.roles) transitions.forEach((transition) => { transition.roles = definition.roles })
    const actionIds = definition.actionIds ?? {}
    for (const transition of transitions) {
      transition.action = actionIds[transition.action] ?? transition.action
      if (transition.independentOf) transition.independentOf = list(transition.independentOf).map((action) => actionIds[action] ?? action)
    }
    const rename = definition.rename ?? {}
    const renameState = (id) => rename[id] ?? id
    states = states.map((state) => ({ ...state, id: renameState(state.id) }))
    for (const transition of transitions) {
      transition.from = list(transition.from).map(renameState)
      transition.to = renameState(transition.to)
    }
    aliases = Object.fromEntries(Object.entries(aliases).map(([from, to]) => [from, renameState(to)]))
    for (const [action, patch] of Object.entries(definition.override ?? {})) {
      const index = transitions.findIndex((transition) => transition.action === action)
      if (index < 0) throw new Error(`Workflow for ${type} overrides unknown step ${action}.`)
      if (patch === false) transitions.splice(index, 1)
      else transitions[index] = { ...transitions[index], ...patch }
    }
    transitions.push(...list(definition.add))
    states.unshift(...list(definition.extraStates).map((state) => ({ ...state, templateId: null })))
    aliases = { ...aliases, ...(definition.aliases ?? {}) }
  }
  for (const [id, label] of Object.entries(definition.labels ?? {})) {
    const state = states.find((item) => item.id === id)
    if (state) state.label = label
  }

  const ordered = states
    .map((state, index) => ({ state, index }))
    .sort((a, b) => (a.state.step ?? 1) - (b.state.step ?? 1) || a.index - b.index)
    .map(({ state }) => ({
      id: state.id, label: state.label ?? state.id, step: state.step ?? 1, optional: Boolean(state.optional), end: Boolean(state.end),
      tone: state.tone ?? 'neutral', note: state.note ?? '', templateId: state.templateId ?? null,
    }))
  const stateIds = new Set(ordered.map((state) => state.id))
  const cleanAliases = Object.fromEntries(Object.entries(aliases).filter(([from, to]) => from !== to && !stateIds.has(from)))
  return {
    type,
    source: 'catalog',
    template: definition.template ?? null,
    cycle: Boolean(definition.cycle ?? base.cycle),
    states: ordered,
    aliases: cleanAliases,
    transitions: transitions.map(normaliseTransition),
  }
}

function buildBuiltin(type, definition) {
  return {
    type,
    source: 'builtin',
    template: null,
    cycle: Boolean(definition.cycle),
    states: definition.states.map((state) => ({
      id: state.id, label: state.label ?? state.id, step: state.step ?? 1, optional: Boolean(state.optional), end: Boolean(state.end),
      tone: state.tone ?? 'neutral', note: state.note ?? '', templateId: null,
    })).sort((a, b) => a.step - b.step),
    aliases: { ...(definition.aliases ?? {}) },
    transitions: [],
  }
}

const catalog = new Map(Object.entries(source.workflows).map(([type, definition]) => [type, buildWorkflow(type, definition)]))
const builtin = new Map(Object.entries(source.builtin ?? {}).map(([type, definition]) => [type, buildBuiltin(type, definition)]))

/** Workflow for a record type that is fully driven by the catalog, or null. */
export function catalogWorkflow(type) {
  return catalog.get(type) ?? null
}

/** Stepper description for a type that keeps its built-in steps (permit, worker, gate pass), or null. */
export function builtinWorkflow(type) {
  return builtin.get(type) ?? null
}

export function catalogTypes() {
  return [...catalog.keys()]
}

/** The state a stored status belongs to, following old status names. */
export function resolveState(workflow, status) {
  if (!workflow) return null
  const direct = workflow.states.find((state) => state.id === status)
  if (direct) return { state: direct, legacy: false }
  const target = workflow.aliases[status]
  const aliased = target ? workflow.states.find((state) => state.id === target) : null
  return aliased ? { state: aliased, legacy: true } : null
}

export function confirmationLabel(key) {
  return source.confirmations[key] ?? key.replace(/[_-]+/g, ' ').replace(/^\w/, (char) => char.toUpperCase())
}

/** Definition of a field a step may ask for: a register field, a workflow field or one of the record's own columns. */
export function fieldDefinition(type, key) {
  const register = registers[type]
  const field = register?.fields?.find((item) => item.key === key)
  if (field) return { key, label: field.label ?? key, type: field.type ?? 'text', options: field.options ?? null, core: false }
  const library = source.fields[key]
  if (library) return { key, label: library.label, type: library.type ?? 'text', options: library.options ?? null, core: false }
  if (key === 'owner') return { key, label: 'Responsible person', type: 'text', options: null, core: true }
  if (key === 'date') return { key, label: register?.dateLabel ?? 'Due date', type: 'date', options: null, core: true }
  if (key === 'location') return { key, label: 'Location', type: 'text', options: null, core: true }
  return null
}

export function fieldValue(record, definition) {
  if (!definition) return undefined
  if (definition.core) return record[definition.key]
  return record.meta?.[definition.key]
}

export function isEmptyValue(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

/** Whether a step applies to this record, given its 'when' rule (for example a material pass direction). */
export function transitionApplies(transition, record) {
  if (!transition.when) return true
  return Object.entries(transition.when).every(([key, allowed]) => {
    const value = record.meta?.[key]
    return isEmptyValue(value) || list(allowed).includes(value)
  })
}

/** Transition tables in the shape server/workflows.mjs uses, including old status names. */
export function catalogTransitionTables() {
  const tables = {}
  for (const workflow of catalog.values()) {
    const table = {}
    for (const state of workflow.states) table[state.id] = []
    for (const transition of workflow.transitions) {
      for (const from of transition.from) {
        table[from].push({ action: transition.action, to: transition.to, roles: transition.roles, evidence: transition.evidence, reason: transition.reason, needs: transition.requires })
      }
    }
    for (const [alias, target] of Object.entries(workflow.aliases)) table[alias] = table[target]
    tables[workflow.type] = table
  }
  return tables
}

/** Procedure text for one state: type-specific text first, then the shared template text. */
export function procedureFor(workflow, stateId) {
  if (!workflow) return null
  const state = workflow.states.find((item) => item.id === stateId)
  const own = procedures.types?.[workflow.type]?.states?.[stateId]
  const shared = workflow.template && state?.templateId ? procedures.templates?.[workflow.template]?.states?.[state.templateId] : null
  const entry = own ?? shared
  if (!entry) return null
  return { do: list(entry.do), evidence: list(entry.evidence) }
}

export function procedurePurpose(workflow) {
  if (!workflow) return ''
  return procedures.types?.[workflow.type]?.purpose ?? (workflow.template ? procedures.templates?.[workflow.template]?.purpose : '') ?? ''
}

/** Problems in the catalog data (unknown states, roles, fields or confirmations). Empty when the data is sound. */
export function catalogProblems() {
  const problems = []
  const roleSet = new Set(ROLE_IDS)
  for (const workflow of [...catalog.values(), ...builtin.values()]) {
    const ids = new Set(workflow.states.map((state) => state.id))
    if (ids.size !== workflow.states.length) problems.push(`${workflow.type}: duplicate state ids`)
    for (const [alias, target] of Object.entries(workflow.aliases)) if (!ids.has(target)) problems.push(`${workflow.type}: alias ${alias} points to unknown state ${target}`)
    const actions = new Set()
    for (const transition of workflow.transitions) {
      if (actions.has(transition.action)) problems.push(`${workflow.type}: step ${transition.action} is defined twice`)
      actions.add(transition.action)
      for (const from of transition.from) if (!ids.has(from)) problems.push(`${workflow.type}: ${transition.action} starts from unknown state ${from}`)
      if (!ids.has(transition.to)) problems.push(`${workflow.type}: ${transition.action} goes to unknown state ${transition.to}`)
      if (!transition.roles.length) problems.push(`${workflow.type}: ${transition.action} has no roles`)
      for (const role of transition.roles) if (!roleSet.has(role)) problems.push(`${workflow.type}: ${transition.action} uses unknown role ${role}`)
      for (const key of transition.evidence) if (!source.confirmations[key]) problems.push(`${workflow.type}: ${transition.action} uses unknown confirmation ${key}`)
      for (const key of [...transition.requires, ...transition.asks, ...Object.keys(transition.sets), ...transition.checks.map((check) => check.field), ...Object.keys(transition.when ?? {})]) {
        if (!fieldDefinition(workflow.type, key)) problems.push(`${workflow.type}: ${transition.action} uses unknown field ${key}`)
      }
      for (const key of Object.keys(transition.sets)) if (fieldDefinition(workflow.type, key)?.core) problems.push(`${workflow.type}: ${transition.action} cannot set ${key}`)
    }
    for (const transition of workflow.transitions) {
      for (const other of transition.independentOf) if (!actions.has(other)) problems.push(`${workflow.type}: ${transition.action} depends on unknown step ${other}`)
    }
  }
  return problems
}

const problems = catalogProblems()
if (problems.length) throw new Error(`shared/workflows.json has problems:\n${problems.join('\n')}`)
