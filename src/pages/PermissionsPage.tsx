import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Users, Wrench } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getDepartments, getRoles } from '../lib/api'
import { registerCatalog } from '../lib/registers'
import type { RoleCatalogEntry } from '../lib/types'
import { cn, roleLabel, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { DetailGrid } from '../components/ui/tabs'

/** Departments that have no entry in the department list (site roles and shared areas). */
const EXTRA_DEPARTMENTS: Record<string, string> = {
  operations: 'Site operations', communication: 'Communication', intelligence: 'Intelligence',
}

function policyAllows(policy: string[] | '*' | undefined, type: string): boolean {
  if (!policy) return false
  return policy === '*' || policy.includes(type)
}

function policyCount(policy: string[] | '*' | undefined): number {
  if (!policy) return 0
  return policy === '*' ? Object.keys(registerCatalog).length : policy.length
}

function capabilityRow(label: string, enabled: boolean, detail: string) {
  return (
    <li key={label} className="flex min-h-10 items-start gap-2.5 py-2">
      <SignMark tone={enabled ? 'success' : 'neutral'} size={12} className="mt-1.5" />
      <span className="min-w-0 text-ui text-ink"><span className="font-semibold">{label}</span>, <span className="text-ink-2">{detail}</span></span>
    </li>
  )
}

function RoleCard({ role, selected, isCurrent, departmentName, onSelect }: { role: RoleCatalogEntry; selected: boolean; isCurrent: boolean; departmentName: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'flex min-h-10 flex-col rounded-lg border p-3 text-left transition-colors sm:p-3.5',
        selected ? 'border-action bg-action text-on-action' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-body font-bold leading-snug">{role.label}</span>
        <div className="flex flex-wrap justify-end gap-1">
          {isCurrent && (selected ? <span className="text-label font-semibold">Your role</span> : <Badge tone="gold">Your role</Badge>)}
        </div>
      </div>
      <div className={cn('mt-0.5 text-label font-semibold', selected ? 'text-on-action' : 'text-ink-3')}>{departmentName}</div>
      <p className={cn('mt-1.5 line-clamp-3 text-label leading-relaxed', selected ? 'text-on-action' : 'text-ink-2')}>{role.summary}</p>
      <div className={cn('mt-auto flex flex-wrap gap-x-3 gap-y-1 pt-2.5 text-meta font-semibold', selected ? 'text-on-action' : 'text-ink-2')}>
        <span>Sees {policyCount(role.allowedTypes)} registers</span>
        <span>Adds to {policyCount(role.createTypes)}</span>
      </div>
    </button>
  )
}

export function PermissionsPage() {
  const { context, projectId, projects, navigate } = useApp()
  const currentRole = context?.role ?? 'org_admin'
  const [previewId, setPreviewId] = useState<string>('')
  const activeProject = projects.find((project) => project.id === projectId)
  const projectName = projectId === 'all' ? 'All your projects' : activeProject?.name ?? 'Selected project'

  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: ({ signal }) => getRoles(signal), staleTime: 300_000 })
  const departmentsQuery = useQuery({ queryKey: ['departments'], queryFn: ({ signal }) => getDepartments(signal), staleTime: 300_000 })
  const roles = useMemo(() => rolesQuery.data?.roles ?? [], [rolesQuery.data])
  const departments = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data])
  const departmentLabels = useMemo(() => new Map(departments.map((department) => [department.id, department.label])), [departments])
  const departmentName = (id: string | undefined) => (id ? departmentLabels.get(id) ?? EXTRA_DEPARTMENTS[id] ?? titleCase(id) : 'All departments')

  const currentRoleEntry = roles.find((role) => role.id === currentRole)
  const previewRole: RoleCatalogEntry | null = roles.find((role) => role.id === (previewId || currentRole)) ?? currentRoleEntry ?? roles[0] ?? null
  const previewRegisterRows = useMemo(() => {
    if (!previewRole) return []
    return Object.entries(registerCatalog)
      .filter(([type]) => policyAllows(previewRole.allowedTypes, type) || policyAllows(previewRole.createTypes, type))
      .map(([type, register]) => ({
        type,
        label: register.label,
        module: register.module,
        department: register.department,
        canView: policyAllows(previewRole.allowedTypes, type),
        canCreate: policyAllows(previewRole.createTypes, type),
      }))
      .sort((a, b) => a.department.localeCompare(b.department) || a.module.localeCompare(b.module) || a.label.localeCompare(b.label))
  }, [previewRole])

  const departmentRoles = roles.filter((role) => role.primary)
  const otherRoles = roles.filter((role) => !role.primary)
  const viewCount = policyCount(previewRole?.allowedTypes)
  const createCount = policyCount(previewRole?.createTypes)
  const isPreviewingOther = Boolean(previewRole && previewRole.id !== currentRole)
  const isSession = context?.authMode === 'session'
  const allowedForRole = currentRoleEntry?.allowedTypes ?? context?.allowedTypes
  const viewableInRole = policyCount(allowedForRole)
  const creatableInRole = policyCount(currentRoleEntry?.createTypes ?? context?.createTypes)
  const myRoleLabel = context?.roleLabel ?? currentRoleEntry?.label ?? roleLabel(currentRole)
  // A signed-in person is shown by name; without a sign-in only the role is meaningful.
  const personName = isSession ? context?.user?.name ?? context?.name ?? myRoleLabel : null
  const myDepartments = (context?.departments ?? []).map((id) => departmentName(id))

  return (
    <div className="space-y-6">
      <PageHeader
        title="What each role can do"
        description="A guide to what each role can see and add. Pick a role to see its registers. This page doesn't change anyone's access."
        actions={context?.canManageUsers ? <Button variant="secondary" icon={<Users size={15} />} onClick={() => navigate('users')}>Manage users</Button> : undefined}
      />

      {/* Current access */}
      <section className="surface p-4 sm:p-5">
        <h2 className="font-display text-title font-semibold text-ink">Your access</h2>
        <p className="mt-1 font-display text-h3 font-semibold text-ink">
          {personName ?? myRoleLabel}
          {personName && personName !== myRoleLabel && <span className="text-ink-2">, {myRoleLabel}</span>}
        </p>
        <p className="mt-2 max-w-[70ch] text-body leading-relaxed text-ink-2">
          {isSession
            ? 'You are signed in. What you can see and do comes from your role, your department and the projects you are given.'
            : `Nobody is signed in on this computer, so it is using the built-in ${myRoleLabel} access.`}
        </p>
        <DetailGrid
          className="mt-4"
          columns={4}
          items={[
            { label: 'Role', value: myRoleLabel },
            { label: 'Department', value: context?.departmentLabel ?? departmentName(context?.department) },
            { label: 'Showing project', value: projectName },
            { label: 'Projects given to you', value: projects.length },
          ]}
        />
        <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
          {capabilityRow('Registers', viewableInRole > 0, `sees ${viewableInRole}, adds to ${creatableInRole}`)}
          {capabilityRow('Gate', Boolean(context?.canUseGate), context?.canUseGate ? 'scan and record entries' : 'no access')}
          {capabilityRow('WhatsApp', Boolean(context?.canSendWhatsApp), context?.canSendWhatsApp ? 'send and reply' : 'view only')}
          {capabilityRow('Users', Boolean(context?.canManageUsers), context?.canManageUsers ? 'add and edit people' : 'admins only')}
          {capabilityRow('Departments', myDepartments.length > 0, myDepartments.length ? myDepartments.join(', ') : 'none')}
        </ul>
      </section>

      <InlineAlert tone="info">
        Each person gets one role and one or more projects in <span className="font-semibold text-ink">Users &amp; Access</span>.{' '}
        {context?.canManageUsers
          ? <button type="button" onClick={() => navigate('users')} className="font-semibold text-action underline-offset-2 hover:underline">Open Users &amp; Access</button>
          : 'Ask your administrator if your role needs to change.'}
      </InlineAlert>

      {/* Role cards */}
      <section className="space-y-6">
        {rolesQuery.isError && <ErrorState message={(rolesQuery.error as Error).message} onRetry={() => { void rolesQuery.refetch() }} compact />}
        {rolesQuery.isLoading && (
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => <div key={index} className="surface space-y-2 p-3.5"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /><Skeleton className="h-3 w-full" /></div>)}
          </div>
        )}
        {[
          { id: 'department', title: 'Department roles', note: 'One main role for each department.', list: departmentRoles },
          { id: 'other', title: 'Site and other roles', note: 'Project admins, supervisors, workers and contractors.', list: otherRoles },
        ].filter((group) => group.list.length > 0).map((group) => (
          <div key={group.id}>
            <div className="mb-3">
              <h2 className="font-display text-title font-semibold text-ink">{group.title}</h2>
              <p className="text-label text-ink-2">{group.note}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
              {group.list.map((role) => (
                <RoleCard
                  key={role.id}
                  role={role}
                  selected={previewRole?.id === role.id}
                  isCurrent={role.id === currentRole}
                  departmentName={departmentName(role.department)}
                  onSelect={() => setPreviewId(role.id)}
                />
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* Policy preview */}
      {previewRole && (
        <section className="surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-4 py-3.5 sm:px-5">
            <div className="min-w-0">
              <h2 className="font-display text-sub font-semibold text-ink">Registers for {previewRole.label}</h2>
              <p className="mt-0.5 max-w-[70ch] text-label leading-relaxed text-ink-2">{previewRole.summary}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {isPreviewingOther && <Badge tone="info">Not your role</Badge>}
              <Badge tone="neutral">Sees {viewCount} of {Object.keys(registerCatalog).length} registers</Badge>
              <Badge tone="success">Adds to {createCount}</Badge>
            </div>
          </div>

          <div className="muted-scroll max-h-[560px] overflow-auto">
            <table className="w-full min-w-[620px] border-collapse text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-line-soft bg-surface-2 text-meta text-ink-2">
                  <th className="px-4 py-2.5 font-semibold sm:px-5">Register</th>
                  <th className="px-3 py-2.5 font-semibold">Department</th>
                  <th className="px-3 py-2.5 font-semibold">Area</th>
                  <th className="px-3 py-2.5 font-semibold">Can see</th>
                  <th className="px-3 py-2.5 font-semibold">Can add</th>
                </tr>
              </thead>
              <tbody>
                {previewRegisterRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-ui text-ink-2 sm:px-5">This role can't see any registers.</td>
                  </tr>
                )}
                {previewRegisterRows.map((row) => (
                  <tr key={row.type} className="border-b border-line-soft last:border-0 hover:bg-surface-2">
                    <td className="px-4 py-2.5 text-ui font-semibold text-ink sm:px-5">{row.label}</td>
                    <td className="px-3 py-2.5 text-label text-ink-2">{departmentName(row.department)}</td>
                    <td className="px-3 py-2.5 text-label text-ink-2">{row.module}</td>
                    <td className="px-3 py-2.5"><PermissionMark allowed={row.canView} /></td>
                    <td className="px-3 py-2.5"><PermissionMark allowed={row.canCreate} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line-soft bg-surface-2 px-4 py-3 text-label leading-relaxed text-ink-2 sm:px-5">
            <p className="max-w-[70ch]">A record can be edited only while it is at an early stage (such as Draft or Planned), and only by a role that can add to that register. After that it moves forward through approval steps that ask for evidence and a reason.</p>
          </div>
        </section>
      )}

      {departments.length > 0 && (
        <section>
          <h2 className="mb-3 font-display text-title font-semibold text-ink">Departments and their registers</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {departments.map((department) => (
              <div key={department.id} className={cn('surface p-3.5', !department.accessible && 'opacity-80')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ui font-bold text-ink">{department.label}</span>
                  {department.accessible ? <Badge tone="success">You have access</Badge> : <Badge tone="neutral">No access</Badge>}
                </div>
                <p className="mt-1 line-clamp-2 text-label leading-relaxed text-ink-2">{department.description}</p>
                <div className="mt-1.5 text-meta font-semibold text-ink-3">{department.registers.length} register{department.registers.length === 1 ? '' : 's'}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Safeguards */}
      <section>
        <h2 className="mb-3 font-display text-title font-semibold text-ink">Rules that always apply</h2>
        <div className="surface divide-y divide-line-soft lg:grid lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          <div className="p-4">
            <h3 className="font-display text-sub font-semibold text-ink">Project by project</h3>
            <p className="mt-1.5 text-ui leading-relaxed text-ink-2">People only see the projects they are given. “All projects” is for viewing: to add a record, log a gate entry, approve a step or change settings, pick one project first.</p>
          </div>
          <div className="p-4">
            <h3 className="font-display text-sub font-semibold text-ink">Nobody approves their own work</h3>
            <p className="mt-1.5 text-ui leading-relaxed text-ink-2">Each approval step checks the person’s role and asks for the evidence that step needs. Whoever raised or submitted a record can’t also approve or verify it: someone else must.</p>
          </div>
          <div className="p-4">
            <h3 className="font-display text-sub font-semibold text-ink">WhatsApp and Biggie follow the same rules</h3>
            <p className="mt-1.5 text-ui leading-relaxed text-ink-2">Answers on WhatsApp and from Biggie only use records that the person’s role and project allow, never another department’s private registers. Messages from unknown numbers are refused.</p>
          </div>
        </div>
      </section>

      <details className="group surface overflow-hidden">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-4 py-3 text-ui font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
          <Wrench size={15} className="text-ink-3" />
          For your IT person
          <ChevronDown size={15} className="ml-auto text-ink-3 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 border-t border-line-soft px-4 py-3.5 text-label leading-relaxed text-ink-2">
          <p className="max-w-[70ch]">
            {isSession ? 'You are signed in with a verified session.' : 'Nobody is signed in, so the built-in local account is used.'}{' '}
            Role rules are checked on the server for every create, edit, approval, gate, WhatsApp, assistant and user request, not only hidden in the screens.
          </p>
          <p className="max-w-[70ch]">
            Sign-in is required for every request when the setting <span className="font-semibold text-ink">SENTRAVA_AUTH_REQUIRED</span> is true. Passwords and session tokens are stored only as one-way hashes. Without sign-in, requests use the local account set with these settings:
          </p>
          <div className="space-y-1 rounded-md bg-surface-2 p-3 text-meta leading-relaxed text-ink">
            <div>SENTRAVA_DEV_ACTOR_ID: the username</div>
            <div>SENTRAVA_DEV_ROLE: the role, for example safety_manager</div>
            <div>SENTRAVA_DEV_PROJECTS: project names, separated by commas</div>
          </div>
          <p className="max-w-[70ch]">The “All projects” view is read-only. WhatsApp messages must carry a valid Meta signature, and repeated messages are ignored.</p>
        </div>
      </details>
    </div>
  )
}

function PermissionMark({ allowed }: { allowed: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-ui font-semibold text-ink">
      <SignMark tone={allowed ? 'success' : 'neutral'} size={12} />
      {allowed ? 'Yes' : 'No'}
    </span>
  )
}
