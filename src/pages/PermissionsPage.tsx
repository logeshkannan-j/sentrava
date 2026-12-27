import { useQuery } from '@tanstack/react-query'
import { ChevronDown, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDepartments, getRoles } from '../lib/api'
import { registerCatalog } from '../lib/registers'
import type { RoleCatalogEntry } from '../lib/types'
import { cn, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { ErrorState, Skeleton } from '../components/ui/states'

/** Departments that have no entry in the department list (site roles and shared areas), named as the server names them. */
const EXTRA_DEPARTMENTS: Record<string, string> = {
  operations: 'Project Operations', communication: 'Communication', intelligence: 'Intelligence',
}

const TOTAL_REGISTERS = Object.keys(registerCatalog).length

/** A long register list starts with this many rows; the rest open with one press. */
const FIRST_ROWS = 12

/**
 * What a role can do besides registers. The server decides these (canUseGate, canSendWhatsApp and canManageUsers in
 * server/access.mjs) and sends them only for the person who is signed in, so the same three rules are repeated here
 * to show them for every role. Keep the two in step.
 */
const GATE_ROLES = new Set(['org_admin', 'project_admin', 'gate_operator', 'supervisor'])
function roleAbilities(roleId: string) {
  return { gate: GATE_ROLES.has(roleId), whatsapp: roleId !== 'worker', users: roleId === 'org_admin' }
}

function policyAllows(policy: string[] | '*' | undefined, type: string): boolean {
  if (!policy) return false
  return policy === '*' || policy.includes(type)
}

function policyCount(policy: string[] | '*' | undefined): number {
  if (!policy) return 0
  return policy === '*' ? TOTAL_REGISTERS : policy.length
}

/** A yes or no cell: the column heading says what it answers. */
function PermissionMark({ allowed }: { allowed: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-label font-semibold', allowed ? 'text-ink' : 'text-ink-2')}>
      <SignMark tone={allowed ? 'success' : 'neutral'} size={11} />
      {allowed ? 'Yes' : 'No'}
    </span>
  )
}

/** A row that opens to show text most people never need. */
function FoldedRow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 -outline-offset-2 transition-colors hover:bg-surface-2 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 text-ui font-semibold text-ink-2 group-hover:text-ink group-open:text-ink">{title}</span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="border-t border-line-soft px-4 py-4 sm:px-5">{children}</div>
    </details>
  )
}

export function PermissionsPage() {
  const { context } = useApp()
  const currentRole = context?.role ?? 'org_admin'
  const [previewId, setPreviewId] = useState<string>('')
  const [deptFilter, setDeptFilter] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: ({ signal }) => getRoles(signal), staleTime: 300_000 })
  const departmentsQuery = useQuery({ queryKey: ['departments'], queryFn: ({ signal }) => getDepartments(signal), staleTime: 300_000 })
  const roles = useMemo(() => rolesQuery.data?.roles ?? [], [rolesQuery.data])
  const departments = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data])
  const departmentLabels = useMemo(() => new Map(departments.map((department) => [department.id, department.label])), [departments])
  const departmentName = (id: string) => departmentLabels.get(id) ?? EXTRA_DEPARTMENTS[id] ?? titleCase(id)

  const role: RoleCatalogEntry | null = roles.find((entry) => entry.id === (previewId || currentRole)) ?? roles[0] ?? null
  const isOwnRole = role?.id === currentRole

  const registerRows = useMemo(() => {
    if (!role) return []
    return Object.entries(registerCatalog)
      .filter(([type]) => policyAllows(role.allowedTypes, type) || policyAllows(role.createTypes, type))
      .map(([type, register]) => ({
        type,
        label: register.label,
        module: register.module,
        department: register.department,
        canView: policyAllows(role.allowedTypes, type),
        canCreate: policyAllows(role.createTypes, type),
      }))
      .sort((a, b) => a.department.localeCompare(b.department) || a.module.localeCompare(b.module) || a.label.localeCompare(b.label))
  }, [role])

  // The departments this role reaches, with how much of each, in the server's department order.
  const departmentRows = useMemo(() => {
    if (!role) return []
    const rows = new Map<string, { id: string; total: number; sees: number; adds: number }>()
    for (const [type, register] of Object.entries(registerCatalog)) {
      const row = rows.get(register.department) ?? { id: register.department, total: 0, sees: 0, adds: 0 }
      row.total += 1
      if (policyAllows(role.allowedTypes, type)) row.sees += 1
      if (policyAllows(role.createTypes, type)) row.adds += 1
      rows.set(register.department, row)
    }
    const order = departments.map((department) => department.id)
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
    return [...rows.values()].filter((row) => row.sees > 0 || row.adds > 0).sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))
  }, [role, departments])

  // The person looking at their own role gets what the server says about them; every other role gets the rules.
  const abilities = useMemo(() => {
    if (!role) return []
    const rules = roleAbilities(role.id)
    const gate = isOwnRole && context ? Boolean(context.canUseGate) : rules.gate
    const whatsapp = isOwnRole && context ? Boolean(context.canSendWhatsApp) : rules.whatsapp
    const users = isOwnRole && context ? Boolean(context.canManageUsers) : rules.users
    return [
      { label: 'Gate', on: gate, detail: gate ? 'scans people in and out' : 'no access' },
      { label: 'WhatsApp', on: whatsapp, detail: whatsapp ? 'sends and replies' : 'no access' },
      { label: 'Users', on: users, detail: users ? 'adds and edits accounts' : 'no access' },
    ]
  }, [role, isOwnRole, context])

  const groups = [
    { title: 'Department roles', list: roles.filter((entry) => entry.primary) },
    { title: 'Site and other roles', list: roles.filter((entry) => !entry.primary) },
  ].filter((group) => group.list.length > 0)

  const filteredRows = deptFilter ? registerRows.filter((row) => row.department === deptFilter) : registerRows
  const folded = !deptFilter && !showAll && filteredRows.length > FIRST_ROWS + 3
  const shownRows = folded ? filteredRows.slice(0, FIRST_ROWS) : filteredRows

  const pickRole = (id: string) => { setPreviewId(id); setDeptFilter(null); setShowAll(false) }

  return (
    <div className="space-y-6">
      <PageHeader title="What each role can do" />

      {/* The roles on the left, what the chosen one can see and add on the right. */}
      <section className="@container surface overflow-hidden" aria-label="Roles and their registers">
        {rolesQuery.isError && <div className="p-4"><ErrorState message={(rolesQuery.error as Error).message} onRetry={() => { void rolesQuery.refetch() }} compact /></div>}
        {rolesQuery.isLoading && (
          <div className="grid gap-5 p-5 @3xl:grid-cols-[16rem_minmax(0,1fr)]">
            <div className="space-y-2">{Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-9" />)}</div>
            <div className="space-y-3"><Skeleton className="h-6 w-56" /><Skeleton className="h-4 w-96 max-w-full" />{Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-8" />)}</div>
          </div>
        )}
        {role && (
          <div className="grid @3xl:grid-cols-[16.5rem_minmax(0,1fr)]">
            {/* Role list (wide) or a role picker (narrow). */}
            <div className="border-b border-line-soft @3xl:border-b-0 @3xl:border-r">
              <div className="p-4 @3xl:hidden">
                <label htmlFor="role-picker" className="label">Role</label>
                <select id="role-picker" value={role.id} onChange={(event) => pickRole(event.target.value)} className="field">
                  {groups.map((group) => (
                    <optgroup key={group.title} label={group.title}>
                      {group.list.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}{entry.id === currentRole ? ' (your role)' : ''}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
              <nav className="hidden py-2 @3xl:block" aria-label="Roles">
                {groups.map((group) => (
                  <div key={group.title} className="pb-2">
                    <p className="px-4 pb-1 pt-2 text-meta font-semibold text-ink-3">{group.title}</p>
                    <ul>
                      {group.list.map((entry) => {
                        const selected = entry.id === role.id
                        const sees = policyCount(entry.allowedTypes)
                        return (
                          <li key={entry.id}>
                            <button
                              type="button"
                              onClick={() => pickRole(entry.id)}
                              aria-current={selected ? 'true' : undefined}
                              title={`${entry.label} can see ${sees} of ${TOTAL_REGISTERS} registers`}
                              className={cn(
                                'flex min-h-10 w-full items-center gap-2 px-4 py-2 text-left text-label -outline-offset-2 transition-colors',
                                selected ? 'bg-surface-2 font-semibold text-ink shadow-[inset_3px_0_0_var(--action)]' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                              )}
                            >
                              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                              {entry.id === currentRole && <Badge tone="info">You</Badge>}
                              <span className="tabular shrink-0 text-meta text-ink-3">
                                <span className="sr-only">sees </span>{sees}<span className="sr-only"> registers</span>
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </nav>
            </div>

            {/* What the chosen role can do */}
            <div className="min-w-0 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-h3 font-bold leading-tight text-ink">{role.label}</h2>
                    {isOwnRole && <Badge tone="info">Your role</Badge>}
                  </div>
                  <p className="mt-0.5 text-label font-semibold text-ink-3">{departmentName(role.department)}</p>
                </div>
                <dl className="flex gap-6">
                  <div>
                    <dt className="text-meta font-semibold text-ink-3">Can see</dt>
                    <dd className="tabular font-display text-title font-bold leading-tight text-ink">{policyCount(role.allowedTypes)} <span className="text-label font-semibold text-ink-3">of {TOTAL_REGISTERS} registers</span></dd>
                  </div>
                  <div>
                    <dt className="text-meta font-semibold text-ink-3">Can add to</dt>
                    <dd className="tabular font-display text-title font-bold leading-tight text-ink">{policyCount(role.createTypes)}</dd>
                  </div>
                </dl>
              </div>
              <p className="mt-2 max-w-[70ch] text-ui leading-relaxed text-ink-2">{role.summary}</p>

              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5" aria-label="What else this role can do">
                {abilities.map((item) => (
                  <li key={item.label} className="inline-flex items-center gap-1.5 text-label text-ink-2">
                    <SignMark tone={item.on ? 'success' : 'neutral'} size={11} />
                    <span><span className="font-semibold text-ink">{item.label}:</span> {item.detail}</span>
                  </li>
                ))}
              </ul>

              {/* Department meters: press one to list only that department's registers. */}
              {departmentRows.length > 1 && (
                <div className="mt-5 border-t border-line-soft pt-4">
                  <h3 className="text-ui font-semibold text-ink">By department</h3>
                  <ul className="-mx-2 mt-2 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-0.5 @2xl:grid-cols-[repeat(2,minmax(0,1fr))]">
                    {departmentRows.map((row) => {
                      const selected = deptFilter === row.id
                      const share = row.total ? (row.sees / row.total) * 100 : 0
                      return (
                        <li key={row.id} className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setDeptFilter(selected ? null : row.id)}
                            aria-pressed={selected}
                            aria-label={`${departmentName(row.id)}: sees ${row.sees} of ${row.total} registers, adds to ${row.adds}. ${selected ? 'Showing its registers' : 'Show its registers'}`}
                            className={cn('block min-h-10 w-full rounded-md px-2 py-2 text-left transition-colors', selected ? 'bg-info-soft' : 'hover:bg-surface-2')}
                          >
                            <span className="flex items-baseline justify-between gap-3">
                              <span className={cn('truncate text-label text-ink', selected ? 'font-semibold' : 'font-medium')}>{departmentName(row.id)}</span>
                              <span className="tabular shrink-0 text-label text-ink-2"><span className="font-semibold text-ink">{row.sees}</span> of {row.total}{row.adds !== row.sees ? `, adds ${row.adds}` : ''}</span>
                            </span>
                            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                              <span className={cn('block h-full rounded-full', row.sees === 0 ? 'bg-transparent' : 'bg-action')} style={{ width: `${share}%` }} />
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}

              {/* Registers */}
              <div className="mt-5 border-t border-line-soft pt-4">
                <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
                  <h3 className="text-ui font-semibold text-ink">
                    {deptFilter ? `${departmentName(deptFilter)} registers` : 'Registers'} <span className="tabular font-normal text-ink-3">({filteredRows.length})</span>
                  </h3>
                  {deptFilter && <Button variant="ghost" size="sm" className="h-10" icon={<X size={14} />} onClick={() => setDeptFilter(null)}>All departments</Button>}
                </div>
                {filteredRows.length === 0 ? (
                  <p className="mt-1 text-ui text-ink-2">This role can’t see any registers.</p>
                ) : (
                  <table className="mt-1 w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line-soft text-meta text-ink-2">
                        <th scope="col" className="py-2 pr-3 font-semibold">Register</th>
                        {!deptFilter && <th scope="col" className="hidden px-3 py-2 font-semibold @2xl:table-cell">Department</th>}
                        <th scope="col" className="hidden px-3 py-2 font-semibold @2xl:table-cell">Area</th>
                        <th scope="col" className="w-20 px-3 py-2 font-semibold">Can see</th>
                        <th scope="col" className="w-20 py-2 pl-3 font-semibold">Can add</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownRows.map((row) => (
                        <tr key={row.type} className="border-b border-line-soft last:border-0">
                          <td className="py-2 pr-3">
                            <div className="text-label font-semibold text-ink">{row.label}</div>
                            <div className="text-meta text-ink-3 @2xl:hidden">{deptFilter || row.module === departmentName(row.department) ? row.module : `${departmentName(row.department)}, ${row.module}`}</div>
                          </td>
                          {!deptFilter && <td className="hidden px-3 py-2 text-label text-ink-2 @2xl:table-cell">{departmentName(row.department)}</td>}
                          <td className="hidden px-3 py-2 text-label text-ink-2 @2xl:table-cell">{row.module}</td>
                          <td className="px-3 py-2"><PermissionMark allowed={row.canView} /></td>
                          <td className="py-2 pl-3"><PermissionMark allowed={row.canCreate} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {!deptFilter && filteredRows.length > FIRST_ROWS + 3 && (
                  <Button variant="ghost" size="sm" className="-ml-2 mt-2 h-10" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}>
                    {showAll ? 'Show fewer' : `Show all ${filteredRows.length}`}
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Text most people never need, folded away at the end. */}
      <section className="surface divide-y divide-line-soft overflow-hidden" aria-label="More about access">
        <FoldedRow title="Rules that always apply">
          <div className="grid gap-x-8 gap-y-4 md:grid-cols-3">
            <div>
              <h3 className="text-ui font-semibold text-ink">Project by project</h3>
              <p className="mt-1 text-label leading-relaxed text-ink-2">People only see the projects they are given. “All projects” is for viewing: to add a record, log a gate entry, approve a step or change settings, pick one project first.</p>
            </div>
            <div>
              <h3 className="text-ui font-semibold text-ink">Nobody approves their own work</h3>
              <p className="mt-1 text-label leading-relaxed text-ink-2">Each approval step checks the person’s role and asks for the evidence that step needs. Whoever raised or submitted a record can’t also approve or verify it.</p>
            </div>
            <div>
              <h3 className="text-ui font-semibold text-ink">Editing stops after the early stages</h3>
              <p className="mt-1 text-label leading-relaxed text-ink-2">A record can be edited only while it is at an early stage, such as Draft or Planned, and only by a role that can add to its register. WhatsApp and Biggie answer only from records the person’s role and project allow.</p>
            </div>
          </div>
        </FoldedRow>
        <FoldedRow title="For your IT person">
          <div className="max-w-[70ch] space-y-3 text-label leading-relaxed text-ink-2">
            <p>
              {context?.authMode === 'session' ? 'You are signed in with a verified session.' : 'Nobody is signed in, so the built-in local account is used.'}{' '}
              Role rules are checked on the server for every create, edit, approval, gate, WhatsApp, assistant and user request, not only hidden in the screens.
            </p>
            <p>
              Sign-in is required for every request when the setting <span className="font-semibold text-ink">SENTRAVA_AUTH_REQUIRED</span> is true. Passwords and session tokens are stored only as one-way hashes. Without sign-in, requests use the local account set with these settings:
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li><span className="font-semibold text-ink">SENTRAVA_DEV_ACTOR_ID</span>: the username</li>
              <li><span className="font-semibold text-ink">SENTRAVA_DEV_ROLE</span>: the role, for example safety_manager</li>
              <li><span className="font-semibold text-ink">SENTRAVA_DEV_PROJECTS</span>: project names, separated by commas</li>
            </ul>
            <p>The “All projects” view is read-only. WhatsApp messages must carry a valid Meta signature, and repeated messages are ignored. Messages from unknown numbers are refused.</p>
          </div>
        </FoldedRow>
      </section>
    </div>
  )
}
