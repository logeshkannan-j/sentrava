import { useQuery } from '@tanstack/react-query'
import {
  ChevronDown, CheckCircle2, Info, Layers, Lock, MessageCircle, ShieldAlert, ShieldCheck, UserCog, Users, Wrench, XCircle,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getDepartments, getRoles } from '../lib/api'
import { registerCatalog } from '../lib/registers'
import type { RoleCatalogEntry } from '../lib/types'
import { cn, roleLabel, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { ErrorState, Skeleton } from '../components/ui/states'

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

function capabilityChip(label: string, enabled: boolean, detail: string) {
  return (
    <span className={cn('inline-flex max-w-full items-start gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold leading-4', enabled ? 'border-success/25 bg-success-soft text-success' : 'border-line bg-surface-2 text-ink-3')}>
      {enabled ? <CheckCircle2 size={12} className="mt-0.5 shrink-0" /> : <XCircle size={12} className="mt-0.5 shrink-0" />}
      <span className="min-w-0">{label} <span className="font-medium opacity-80">· {detail}</span></span>
    </span>
  )
}

function RoleCard({ role, selected, isCurrent, departmentName, onSelect }: { role: RoleCatalogEntry; selected: boolean; isCurrent: boolean; departmentName: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'surface-flat flex flex-col p-3 text-left transition-all hover:-translate-y-0.5 hover:border-gold-bright/40 sm:p-3.5',
        selected && 'border-gold-bright/50 bg-gold-soft/40 shadow-[0_0_0_1px_var(--gold-ring)]',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={cn('grid size-8 place-items-center rounded-xl border sm:size-9', selected ? 'border-gold-bright/35 bg-gold-bright text-[#101827]' : 'border-line bg-surface-2 text-ink-2')}><UserCog size={16} /></span>
        <div className="flex flex-wrap justify-end gap-1">
          {isCurrent && <Badge tone="gold">Your role</Badge>}
          {selected && !isCurrent && <Badge tone="info">Showing</Badge>}
        </div>
      </div>
      <div className="mt-2.5 text-[13px] font-bold leading-snug text-ink">{role.label}</div>
      <div className="mt-0.5 text-[11px] font-semibold text-ink-3">{departmentName}</div>
      <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-ink-2">{role.summary}</p>
      <div className="mt-auto flex flex-wrap gap-1 pt-2.5 text-[10.5px] font-bold text-ink-2">
        <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5">Sees {policyCount(role.allowedTypes)} registers</span>
        <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5">Adds to {policyCount(role.createTypes)}</span>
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
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration · Roles"
        title="What each role can do"
        description="A guide to what each role can see and add. Pick a role to see its registers. This page doesn't change anyone's access."
        actions={context?.canManageUsers ? <Button variant="secondary" size="sm" icon={<Users size={13} />} onClick={() => navigate('users')}>Manage users</Button> : undefined}
      />

      {/* Current access */}
      <section className="hero-band relative overflow-hidden rounded-[1.35rem] border border-line p-4 text-ink shadow-[var(--shadow-card)] sm:p-5">
        <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-50" />
        <div className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.32), transparent 64%)' }} />
        <div className="relative flex flex-wrap items-start gap-4">
          <span className="hidden size-12 shrink-0 place-items-center rounded-2xl border border-gold-bright/35 bg-gold-soft text-gold sm:grid"><ShieldCheck size={22} /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-gold">Your access</div>
            <h2 className="mt-1 font-display text-[20px] font-semibold tracking-tight text-ink sm:text-[23px]">
              {personName ?? myRoleLabel}
              {personName && personName !== myRoleLabel && <><span className="text-ink-3"> · </span><span className="text-gold">{myRoleLabel}</span></>}
            </h2>
            <p className="mt-1.5 max-w-3xl text-[12.5px] leading-relaxed text-ink-2">
              {isSession
                ? 'You are signed in. What you can see and do comes from your role, your department and the projects you are given.'
                : `Nobody is signed in on this computer, so it is using the built-in ${myRoleLabel} access.`}{' '}
              Showing: <span className="font-semibold text-ink">{projectName}</span>.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 text-[11px] font-bold text-ink-2 backdrop-blur">Role · {myRoleLabel}</span>
              <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 text-[11px] font-bold text-ink-2 backdrop-blur">Department · {context?.departmentLabel ?? departmentName(context?.department)}</span>
              <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 text-[11px] font-bold text-ink-2 backdrop-blur">Project · {projectName}</span>
              <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 text-[11px] font-bold text-ink-2 backdrop-blur">{projects.length} project{projects.length === 1 ? '' : 's'} given to you</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {capabilityChip('Registers', viewableInRole > 0, `sees ${viewableInRole} · adds to ${creatableInRole}`)}
              {capabilityChip('Gate', Boolean(context?.canUseGate), context?.canUseGate ? 'scan and record entries' : 'no access')}
              {capabilityChip('WhatsApp', Boolean(context?.canSendWhatsApp), context?.canSendWhatsApp ? 'send and reply' : 'view only')}
              {capabilityChip('Users', Boolean(context?.canManageUsers), context?.canManageUsers ? 'add and edit people' : 'admins only')}
              {capabilityChip('Departments', myDepartments.length > 0, myDepartments.length ? myDepartments.join(', ') : 'none')}
            </div>
          </div>
        </div>
      </section>

      <div className="flex items-start gap-2.5 rounded-xl border border-info/25 bg-info-soft px-3.5 py-3 text-[12px] leading-relaxed text-ink-2">
        <Info size={15} className="mt-0.5 shrink-0 text-info" />
        <span>
          Each person gets one role and one or more projects in <span className="font-semibold text-ink">Users &amp; Access</span>.{' '}
          {context?.canManageUsers
            ? <button type="button" onClick={() => navigate('users')} className="font-bold text-gold hover:underline">Open Users &amp; Access</button>
            : 'Ask your administrator if your role needs to change.'}
        </span>
      </div>

      {/* Role cards */}
      <section className="space-y-4">
        {rolesQuery.isError && <ErrorState message={(rolesQuery.error as Error).message} onRetry={() => { void rolesQuery.refetch() }} compact />}
        {rolesQuery.isLoading && (
          <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => <div key={index} className="surface-flat space-y-2 p-3.5"><Skeleton className="size-9 rounded-xl" /><Skeleton className="h-3 w-2/3" /><Skeleton className="h-2.5 w-1/3" /><Skeleton className="h-2.5 w-full" /></div>)}
          </div>
        )}
        {[
          { id: 'department', title: 'Department roles', note: 'One main role for each department.', list: departmentRoles },
          { id: 'other', title: 'Site and other roles', note: 'Project admins, supervisors, workers and contractors.', list: otherRoles },
        ].filter((group) => group.list.length > 0).map((group) => (
          <div key={group.id}>
            <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <div className="eyebrow flex items-center gap-1.5"><Users size={12} />{group.title}</div>
              <span className="text-[11px] text-ink-3">{group.note}</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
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
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-gold-bright/25 bg-gold-soft text-gold"><Lock size={16} /></span>
              <div>
                <div className="eyebrow">Registers for this role</div>
                <h2 className="mt-0.5 font-display text-[16px] font-semibold tracking-tight text-ink">{previewRole.label}</h2>
                <p className="mt-0.5 max-w-2xl text-[11.5px] leading-relaxed text-ink-2">{previewRole.summary}</p>
              </div>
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
                <tr className="border-b border-line-soft bg-surface-2 text-[10px] uppercase tracking-[0.12em] text-ink-2">
                  <th className="px-4 py-2.5 font-extrabold sm:px-5">Register</th>
                  <th className="px-3 py-2.5 font-extrabold">Department</th>
                  <th className="px-3 py-2.5 font-extrabold">Area</th>
                  <th className="px-3 py-2.5 font-extrabold">Can see</th>
                  <th className="px-3 py-2.5 font-extrabold">Can add</th>
                </tr>
              </thead>
              <tbody>
                {previewRegisterRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[12px] text-ink-2 sm:px-5">This role can't see any registers.</td>
                  </tr>
                )}
                {previewRegisterRows.map((row) => (
                  <tr key={row.type} className="border-b border-line-soft last:border-0 hover:bg-surface-2/40">
                    <td className="px-4 py-2.5 text-[12.5px] font-semibold text-ink sm:px-5">{row.label}</td>
                    <td className="px-3 py-2.5 text-[11.5px] text-ink-2">{departmentName(row.department)}</td>
                    <td className="px-3 py-2.5 text-[11.5px] text-ink-3">{row.module}</td>
                    <td className="px-3 py-2.5"><PermissionMark allowed={row.canView} /></td>
                    <td className="px-3 py-2.5"><PermissionMark allowed={row.canCreate} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line-soft px-4 py-2.5 text-[11px] leading-relaxed text-ink-3 sm:px-5">
            A record can be edited only while it is at an early stage (such as Draft or Planned), and only by a role that can add to that register. After that it moves forward through approval steps that ask for evidence and a reason.
          </div>
        </section>
      )}

      {departments.length > 0 && (
        <section>
          <div className="eyebrow mb-2 flex items-center gap-1.5"><Layers size={12} />Departments and their registers</div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {departments.map((department) => (
              <div key={department.id} className={cn('surface-flat p-3', !department.accessible && 'opacity-70')}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-bold text-ink">{department.label}</span>
                  {department.accessible ? <Badge tone="success">You have access</Badge> : <Badge tone="neutral">No access</Badge>}
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-2">{department.description}</p>
                <div className="mt-1.5 text-[10.5px] font-semibold text-ink-3">{department.registers.length} register{department.registers.length === 1 ? '' : 's'}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Safeguards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="surface p-4">
          <span className="grid size-9 place-items-center rounded-xl border border-info/25 bg-info-soft text-info"><Layers size={16} /></span>
          <h3 className="mt-3 font-display text-[14.5px] font-semibold tracking-tight text-ink">Project by project</h3>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">People only see the projects they are given. “All projects” is for viewing: to add a record, log a gate entry, approve a step or change settings, pick one project first.</p>
        </section>
        <section className="surface p-4">
          <span className="grid size-9 place-items-center rounded-xl border border-warning/25 bg-warning-soft text-warning"><ShieldAlert size={16} /></span>
          <h3 className="mt-3 font-display text-[14.5px] font-semibold tracking-tight text-ink">Nobody approves their own work</h3>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">Each approval step checks the person’s role and asks for the evidence that step needs. Whoever raised or submitted a record can’t also approve or verify it: someone else must.</p>
        </section>
        <section className="surface p-4">
          <span className="grid size-9 place-items-center rounded-xl border border-success/25 bg-success-soft text-success"><MessageCircle size={16} /></span>
          <h3 className="mt-3 font-display text-[14.5px] font-semibold tracking-tight text-ink">WhatsApp and Biggie follow the same rules</h3>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">Answers on WhatsApp and from Biggie only use records that the person’s role and project allow, never another department’s private registers. Messages from unknown numbers are refused.</p>
        </section>
      </div>

      <details className="group surface overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[12.5px] font-bold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
          <Wrench size={14} className="text-ink-3" />
          Technical details (for IT)
          <ChevronDown size={14} className="ml-auto text-ink-3 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 border-t border-line-soft px-4 py-3.5 text-[11.5px] leading-relaxed text-ink-2">
          <p>
            Signed in as: <span className="font-mono text-[11px]">{context?.actorId ?? 'unknown'}</span> · {isSession ? 'verified session' : 'no session (built-in local account)'}.
            Role rules are checked on the server for every create, edit, approval, gate, WhatsApp, AI and user request, not only hidden in the screens. The role list is loaded from <span className="font-mono text-[11px]">/api/roles</span>.
          </p>
          <p>
            Sign-in: when <span className="font-mono text-[11px]">SENTRAVA_AUTH_REQUIRED=true</span>, every request needs a valid session (HttpOnly cookie or Bearer token). Passwords are stored as salted scrypt hashes and session tokens as SHA-256 hashes that expire. Without it, requests use the local account set with:
          </p>
          <div className="space-y-1 rounded-xl border border-line-soft bg-surface-2/50 p-2.5 font-mono text-[10.5px] leading-relaxed text-ink-2">
            <div>SENTRAVA_DEV_ACTOR_ID=<span className="text-gold">&lt;username&gt;</span></div>
            <div>SENTRAVA_DEV_ROLE=<span className="text-gold">&lt;role id, e.g. safety_manager&gt;</span></div>
            <div>SENTRAVA_DEV_PROJECTS=<span className="text-gold">&lt;project ids, comma separated&gt;</span></div>
          </div>
          <p>
            Project scope travels in the <span className="font-mono text-[11px]">x-project-id</span> header; the <span className="font-mono text-[11px]">all</span> scope is read-only. WhatsApp webhooks must carry a valid Meta <span className="font-mono text-[11px]">X-Hub-Signature-256</span>, and repeated message IDs are ignored.
            Rules live in <span className="font-mono text-[11px]">server/access.mjs</span>, <span className="font-mono text-[11px]">server/identity.mjs</span>, <span className="font-mono text-[11px]">server/workflows.mjs</span> and <span className="font-mono text-[11px]">server/whatsapp.mjs</span>.
          </p>
          <p>Role ids: {roles.map((role) => <span key={role.id} className="mr-2 inline-block font-mono text-[10.5px]">{role.id}</span>)}</p>
        </div>
      </details>
    </div>
  )
}

function PermissionMark({ allowed }: { allowed: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[12px] font-semibold', allowed ? 'text-success' : 'text-ink-3')}>
      {allowed ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
      {allowed ? 'Yes' : 'No'}
    </span>
  )
}
