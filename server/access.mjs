import { registers } from './registers.mjs'
import { DEPARTMENT_ORDER, DEPARTMENTS, PRIMARY_ROLES, ROLE_DEFINITIONS, departmentDefinition, roleDefinition } from './identity.mjs'

const roles = new Set(Object.keys(ROLE_DEFINITIONS))

const uniq = (items) => [...new Set(items)]
const deptTypes = (department) => Object.keys(registers).filter((type) => registers[type].department === department)

const safetyTypes = deptTypes('safety')
const hrTypes = deptTypes('hr')
const engineeringTypes = deptTypes('engineering')
const mepTypes = deptTypes('mep')
const qualityTypes = deptTypes('quality')
const administrationTypes = deptTypes('administration')
const securityTypes = deptTypes('security')
const procurementTypes = deptTypes('procurement')

/** Registers every department may see (never other departments' confidential registers). */
const sharedTypes = ['project', 'activity', 'dlr', 'document', 'report', 'ticket']

const viewPermissions = {
  org_admin: '*',
  project_admin: '*',
  safety_manager: uniq([...safetyTypes, 'ncr', 'capa', 'equipment', 'purchase_request', ...sharedTypes]),
  safety_officer: uniq([...safetyTypes, 'ncr', 'equipment', 'purchase_request', ...sharedTypes]),
  supervisor: uniq(['permit', 'inspection', 'observation', 'incident', 'risk_assessment', 'toolbox_talk', 'near_miss', 'unsafe_act', 'unsafe_condition', 'safety_committee', 'purchase_request', ...sharedTypes]),
  workforce_admin: uniq([...hrTypes, 'contractor', 'training', 'induction', ...sharedTypes]),
  engineering_manager: uniq([...engineeringTypes, ...mepTypes, ...sharedTypes]),
  quality_manager: uniq([...qualityTypes, ...sharedTypes]),
  gate_operator: uniq([...securityTypes, ...sharedTypes]),
  procurement_manager: uniq([...procurementTypes, ...sharedTypes]),
  worker: [...sharedTypes],
  // Contractors work only with their assigned project's workforce and induction records.
  contractor: ['worker', 'induction', 'project', 'activity', 'dlr', 'ticket'],
}

const createPermissions = {
  org_admin: '*',
  project_admin: '*',
  safety_manager: uniq([...safetyTypes, 'ncr', 'capa', 'purchase_request']),
  safety_officer: uniq([...safetyTypes, 'ncr', 'purchase_request']),
  supervisor: ['permit', 'inspection', 'observation', 'incident', 'risk_assessment', 'activity', 'report', 'toolbox_talk', 'near_miss', 'unsafe_act', 'unsafe_condition', 'safety_committee', 'purchase_request'],
  workforce_admin: uniq([...hrTypes, 'worker', 'contractor', 'training', 'induction', 'attendance']),
  engineering_manager: uniq([...engineeringTypes, ...mepTypes]),
  quality_manager: uniq([...qualityTypes]),
  gate_operator: uniq([...securityTypes]),
  procurement_manager: uniq([...procurementTypes]),
  worker: [],
  contractor: [],
}

/** Statuses in which a record may still be corrected through PATCH before or during workflow handling. */
const EDITABLE_STATUSES = new Set(['Draft', 'Scheduled', 'Planned', 'Pending', 'Action required', 'Inspection due', 'Review due', 'Low stock', 'Due'])

function hasPermission(policy, role, type) {
  const allowed = policy[role]
  return allowed === '*' || allowed?.includes(type) === true
}

export function getConfiguredRole(value = process.env.SENTRAVA_DEV_ROLE ?? 'org_admin') {
  if (!roles.has(value)) {
    throw new Error(`SENTRAVA_DEV_ROLE must be one of: ${[...roles].join(', ')}.`)
  }
  return value
}

export function getConfiguredActor(value = process.env.SENTRAVA_DEV_ACTOR_ID ?? 'local-developer') {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 100) {
    throw new Error('SENTRAVA_DEV_ACTOR_ID must contain 1–100 characters.')
  }
  return value.trim()
}

export function getRoleNames() {
  return [...roles]
}

export function getRoleCatalog() {
  return Object.entries(ROLE_DEFINITIONS).map(([id, definition]) => ({
    id, ...definition, primary: PRIMARY_ROLES.includes(id),
    allowedTypes: allowedTypesForRole(id),
    createTypes: createTypesForRole(id),
  }))
}

export function getDepartmentCatalog() {
  return DEPARTMENT_ORDER.map((id) => ({
    id, ...DEPARTMENTS[id],
    registers: deptTypes(id).map((type) => ({ type, label: registers[type].label, module: registers[type].module, prefix: registers[type].prefix })),
  }))
}

export function allowedTypesForRole(role) {
  const policy = viewPermissions[role]
  if (policy === '*') return '*'
  return [...(policy ?? [])]
}

export function createTypesForRole(role) {
  const policy = createPermissions[role]
  if (policy === '*') return '*'
  return [...(policy ?? [])]
}

export function departmentsForRole(role) {
  if (role === 'org_admin' || role === 'project_admin') return [...DEPARTMENT_ORDER]
  if (role === 'engineering_manager') return ['engineering', 'mep']
  if (role === 'supervisor' || role === 'worker') return role === 'supervisor' ? ['safety'] : []
  const department = roleDefinition(role).department
  return DEPARTMENT_ORDER.includes(department) ? [department] : []
}

export function canViewType(role, type) {
  return hasPermission(viewPermissions, role, type)
}

export function canAccessDepartment(role, department) {
  if (role === 'org_admin' || role === 'project_admin') return true
  return departmentsForRole(role).includes(department) || department === 'operations' || department === 'intelligence' || department === 'communication'
}

export function canCreateRecord(role, type) {
  return hasPermission(createPermissions, role, type)
}

export function canEditRecord(role, record) {
  return EDITABLE_STATUSES.has(record.status) && hasPermission(createPermissions, role, record.type)
}

export function canUseGate(role) {
  return ['org_admin', 'project_admin', 'gate_operator', 'supervisor'].includes(role)
}

export function canSendWhatsApp(role) {
  return role !== 'worker'
}

/** The organization admin holds the master login: only it manages accounts, access codes and password resets. */
export function canManageUsers(role) {
  return role === 'org_admin'
}

// ---------- Workforce, security team, ID card, legal vault & induction document capabilities ----------

/** Admin and HR add / edit employees & contractors and record their IN / OUT movements. */
export function canManageStaff(role) {
  return ['org_admin', 'project_admin', 'workforce_admin'].includes(role)
}

/** Admin and Safety management control the security team roster; security officers can read it. */
export function canManageSecurityTeam(role) {
  return ['org_admin', 'project_admin', 'safety_manager'].includes(role)
}

export function canViewSecurityTeam(role) {
  return canManageSecurityTeam(role) || ['safety_officer', 'gate_operator'].includes(role)
}

/** Admin and Safety control ID card approval / rejection; HR can review the card register. */
export function canControlIdCards(role) {
  return ['org_admin', 'project_admin', 'safety_manager', 'safety_officer'].includes(role)
}

export function canViewIdCardControl(role) {
  return canControlIdCards(role) || ['workforce_admin', 'gate_operator'].includes(role)
}

/** Legal document vault: Admin and Safety store documents and attach copies. */
export function canManageLegalDocs(role) {
  return ['org_admin', 'project_admin', 'safety_manager', 'safety_officer'].includes(role)
}

export function canDeleteLegalDocs(role) {
  return ['org_admin', 'project_admin', 'safety_manager'].includes(role)
}

export function canViewLegalDocs(role) {
  return canManageLegalDocs(role)
}

/** Induction documents: contractors and the workforce / safety team upload; the workforce / safety team screens. */
export function canUploadInductionDocs(role) {
  return ['org_admin', 'project_admin', 'workforce_admin', 'safety_manager', 'safety_officer', 'contractor'].includes(role)
}

export function canReviewInductionDocs(role) {
  return ['org_admin', 'project_admin', 'workforce_admin', 'safety_manager', 'safety_officer'].includes(role)
}

export function canViewInductionDocs(role) {
  return canUploadInductionDocs(role) || canReviewInductionDocs(role)
}

/** Downloads library: every signed-in role may open it; administrators and the safety team add documents. */
export function canViewDownloadDocs(role) {
  return roles.has(role)
}

export function canUploadDownloadDocs(role) {
  return ['org_admin', 'project_admin', 'safety_manager', 'safety_officer'].includes(role)
}

export function canDeleteDownloadDocs(role) {
  return ['org_admin', 'project_admin', 'safety_manager'].includes(role)
}

/** Capability flags exposed through /api/context so the UI can hide actions a role cannot perform. */
export function capabilitiesForRole(role) {
  return {
    canManageStaff: canManageStaff(role),
    canViewSecurityTeam: canViewSecurityTeam(role),
    canManageSecurityTeam: canManageSecurityTeam(role),
    canViewIdCardControl: canViewIdCardControl(role),
    canControlIdCards: canControlIdCards(role),
    canViewLegalDocs: canViewLegalDocs(role),
    canManageLegalDocs: canManageLegalDocs(role),
    canDeleteLegalDocs: canDeleteLegalDocs(role),
    canViewInductionDocs: canViewInductionDocs(role),
    canUploadInductionDocs: canUploadInductionDocs(role),
    canReviewInductionDocs: canReviewInductionDocs(role),
    canViewDownloadDocs: canViewDownloadDocs(role),
    canUploadDownloadDocs: canUploadDownloadDocs(role),
    canDeleteDownloadDocs: canDeleteDownloadDocs(role),
  }
}

export function getPermittedProjectIds(projects, configured = process.env.SENTRAVA_DEV_PROJECTS ?? '*') {
  const configuredProjects = Array.isArray(configured)
    ? configured.map((projectId) => String(projectId).trim()).filter(Boolean)
    : String(configured ?? '*').split(',').map((projectId) => projectId.trim()).filter(Boolean)
  const all = projects.map((project) => project.id)
  return configuredProjects.includes('*') ? all : all.filter((projectId) => configuredProjects.includes(projectId))
}

function applyProjectScope(projects, identity, configuredProjects, requestedHeader) {
  const permittedProjectIds = getPermittedProjectIds(projects, configuredProjects)
  const requestedProject = String(requestedHeader ?? '').trim() || 'all'
  if (!permittedProjectIds.length) {
    throw Object.assign(new Error('No projects are assigned to this account.'), { status: 403, code: 'NO_PROJECT_SCOPE' })
  }
  const base = {
    actorId: identity.actorId,
    userId: identity.userId ?? null,
    name: identity.name ?? identity.actorId,
    role: identity.role,
    department: identity.department ?? roleDefinition(identity.role).department,
    departmentLabel: departmentDefinition(identity.department ?? roleDefinition(identity.role).department).label,
    roleLabel: roleDefinition(identity.role).label,
    isAdmin: identity.role === 'org_admin' || identity.role === 'project_admin',
    authMode: identity.authMode ?? 'dev-fallback',
    permittedProjectIds,
    allowedTypes: allowedTypesForRole(identity.role),
    createTypes: createTypesForRole(identity.role),
    departments: departmentsForRole(identity.role),
    canUseGate: canUseGate(identity.role),
    canSendWhatsApp: canSendWhatsApp(identity.role),
    canManageUsers: canManageUsers(identity.role),
    ...capabilitiesForRole(identity.role),
  }
  if (requestedProject === 'all') {
    return { ...base, projectId: 'all', projectIds: permittedProjectIds }
  }
  if (!permittedProjectIds.includes(requestedProject)) {
    throw Object.assign(new Error('The active project is not available to this user.'), { status: 403, code: 'PROJECT_FORBIDDEN' })
  }
  return { ...base, projectId: requestedProject, projectIds: [requestedProject] }
}

/** The name shown for the not-signed-in local account. Its id ("local-developer") is not a name, so pages,
    signatures and ID cards say "Local admin" instead; a custom SENTRAVA_DEV_ACTOR_ID is shown as it is. */
export function localActorName(actorId) {
  return actorId === 'local-developer' ? 'Local admin' : actorId
}

/** Legacy / dev-fallback context used when no session is supplied and authentication is not enforced. */
export function resolveRequestContext(
  request,
  projects,
  role = getConfiguredRole(),
  configuredProjects = process.env.SENTRAVA_DEV_PROJECTS ?? '*',
  actorId = getConfiguredActor(),
) {
  const department = roleDefinition(role).department
  return applyProjectScope(
    projects,
    { actorId, userId: null, name: localActorName(actorId), role, department, authMode: 'dev-fallback' },
    configuredProjects,
    request.headers['x-project-id'],
  )
}

/** Session-backed context for an authenticated user row. */
export function resolveUserContext(request, projects, user) {
  const department = user.department ?? roleDefinition(user.role).department
  return applyProjectScope(
    projects,
    {
      actorId: user.username, userId: user.id, name: user.displayName, role: user.role, department,
      authMode: 'session',
    },
    user.projectIds ?? '*',
    request.headers['x-project-id'],
  )
}

/** Public projection of the signed-in user (no password hash). */
export function publicUser(user) {
  const role = roleDefinition(user.role)
  const department = departmentDefinition(user.department)
  return {
    id: user.id, username: user.username, name: user.displayName, phone: user.phone ?? '',
    role: user.role, roleLabel: role.label, department: user.department, departmentLabel: department.label,
    projectIds: user.projectIds, lastLoginAt: user.lastLoginAt ?? null,
    email: user.email ?? '', tourCompletedAt: user.tourCompletedAt ?? null,
  }
}
