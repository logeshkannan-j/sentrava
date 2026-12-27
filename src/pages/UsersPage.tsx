import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { Plus, ShieldCheck, Ticket, UserCheck, UserRound, Users, X } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { createUser, getAccessCodes, getDepartments, getRoles, getUsers, updateUser } from '../lib/api'
import type { RoleCatalogEntry, UpdateUserInput, UserAccount } from '../lib/types'
import { cn, formatRelative, roleLabel, type Tone } from '../lib/utils'
import { Checkbox, Switch } from '../components/ui/controls'
import { DataTable } from '../components/ui/data-table'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuItem, MoreMenu } from '../components/ui/menu'
import { Badge, Button, PageHeader, Panel, RefreshButton, SignMark } from '../components/ui/primitives'
import { Avatar, EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { Tabs } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { AccessCodesPanel } from '../components/users/AccessCodesPanel'

/** Same rule as the server: at least 8 characters, with letters and numbers. */
function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'The password needs at least 8 characters.'
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'The password needs both letters and numbers.'
  return null
}

/** Departments that are not in the department list (site roles), named as the server names them on an account. */
const EXTRA_DEPARTMENTS: Record<string, string> = { operations: 'Project Operations' }

/** One page of this list is short enough to show whole: the table grows with its rows and the page scrolls, not a box inside it. */
const WHOLE_TABLE = '[&>.muted-scroll]:max-h-none'
/** A list too short for search, filters or column choices: the table's tool row (its first block) is not drawn. */
const BARE_TABLE = '[&>div:first-child:has(button[aria-label="Columns_and_rows"])]:hidden'

/** Tiles, search and filters appear from this many accounts: fewer can be counted by looking. */
const TOOLS_FROM = 6

function projectSummary(projectIds: string[] | '*', projectNames: Map<string, string>): string {
  if (projectIds === '*') return 'All projects'
  if (!projectIds.length) return 'No projects'
  if (projectIds.length <= 2) return projectIds.map((id) => projectNames.get(id) ?? id).join(', ')
  return `${projectIds.length} projects`
}

/** Where an account stands: in use, made but never used, or switched off. Every account is exactly one of these. */
type AccountState = 'active' | 'pending' | 'off'

const STATE_VIEW: Record<AccountState, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'success' },
  pending: { label: 'Not signed in yet', tone: 'neutral' },
  off: { label: 'Switched off', tone: 'critical' },
}

function accountState(user: UserAccount): AccountState {
  if (!user.active) return 'off'
  return user.lastLoginAt ? 'active' : 'pending'
}

/** Whole days from now until a time (at least 1 while it is still ahead). */
function daysUntil(iso: string): number {
  return Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000))
}

/** One line of the people table. The words are kept beside the account so the table's search finds what is on screen. */
interface PersonRow {
  user: UserAccount
  role: string
  department: string
  projects: string
  state: AccountState
  stateLabel: string
}

interface UserFormProps {
  onClose: () => void
  user: UserAccount | null
  roles: RoleCatalogEntry[]
  departmentOptions: Array<{ id: string; label: string }>
  projects: Array<{ id: string; code: string; name: string }>
  onSaved: (user: UserAccount, created: boolean) => void
}

/** The add and edit dialog. Its form is mounted only while the dialog is open, so it starts fresh each time. */
function UserFormDialog({ open, ...form }: UserFormProps & { open: boolean }) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) form.onClose() }}>
      <DialogContent variant="wide" className="max-w-[640px]">
        <UserForm {...form} saving={saving} onSavingChange={setSaving} />
      </DialogContent>
    </Dialog>
  )
}

function UserForm({ onClose, user, roles, departmentOptions, projects, onSaved, saving, onSavingChange: setSaving }: UserFormProps & { saving: boolean; onSavingChange: (saving: boolean) => void }) {
  const editing = Boolean(user)
  const [username, setUsername] = useState(user?.username ?? '')
  const [displayName, setDisplayName] = useState(user?.name ?? '')
  const [role, setRole] = useState(user?.role ?? 'safety_officer')
  const [department, setDepartment] = useState(user?.department ?? 'safety')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [allProjects, setAllProjects] = useState(user ? user.projectIds === '*' : false)
  const [selectedProjects, setSelectedProjects] = useState<string[]>(() => (user ? (Array.isArray(user.projectIds) ? user.projectIds : []) : projects[0] ? [projects[0].id] : []))
  const [active, setActive] = useState(user?.active ?? true)
  const [error, setError] = useState<string | null>(null)

  const roleInfo = roles.find((entry) => entry.id === role)
  const changeRole = (nextRole: string) => {
    setRole(nextRole)
    const nextInfo = roles.find((entry) => entry.id === nextRole)
    if (nextInfo) setDepartment(nextInfo.department)
  }
  const toggleProject = (id: string) => {
    setSelectedProjects((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }
  // With one project there is nothing to choose: a new person gets it, and an existing person keeps what they have.
  const chooseProjects = projects.length > 1

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!displayName.trim()) { setError('Enter the person’s name.'); return }
    if (!editing && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,40}$/.test(username.trim())) { setError('The username needs 3 to 41 letters or numbers. Dots, dashes and underscores are fine; spaces are not.'); return }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter a full email address, like name@example.com, or leave it empty.'); return }
    const passwordIssue = !editing || password ? passwordProblem(password) : null
    if (passwordIssue) { setError(passwordIssue); return }
    if (!allProjects && selectedProjects.length === 0) { setError(chooseProjects ? 'Choose at least one project.' : 'Add a project before adding people.'); return }
    setSaving(true)
    try {
      const projectIds: string[] | '*' = allProjects ? '*' : selectedProjects
      if (user) {
        const patch: UpdateUserInput = { displayName: displayName.trim(), role, department, phone: phone.trim(), email: email.trim(), projectIds, active }
        if (password) patch.password = password
        const result = await updateUser(user.id, patch)
        onSaved(result.user, false)
      } else {
        const result = await createUser({ username: username.trim().toLowerCase(), displayName: displayName.trim(), role, department, password, phone: phone.trim(), email: email.trim() || undefined, projectIds, active })
        onSaved(result.user, true)
      }
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${user?.name}` : 'Add user'}</DialogTitle>
          {/* The username can't be changed, so it is shown here and not as a field. */}
          {editing && <DialogDescription>Signs in as <span className="font-semibold text-ink">{user?.username}</span></DialogDescription>}
        </DialogHeader>
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-5">
            {error && <InlineAlert tone="critical">{error}</InlineAlert>}
            <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
              <label className={cn('block', editing && 'sm:col-span-2')}>
                <span className="label">Name</span>
                <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="field" autoComplete="off" />
              </label>
              {!editing && (
                <label className="block">
                  <span className="label">Username</span>
                  <input value={username} onChange={(event) => setUsername(event.target.value)} className="field" placeholder="safety.officer2" autoComplete="off" spellCheck={false} />
                </label>
              )}
              <label className="block">
                <span className="label">Role</span>
                <select value={role} onChange={(event) => changeRole(event.target.value)} className="field">
                  {roles.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Department</span>
                <select value={department} onChange={(event) => setDepartment(event.target.value)} className="field">
                  {departmentOptions.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                </select>
              </label>
              {/* What the chosen role opens: it changes with the choice, so it is the answer, not a hint. */}
              {roleInfo && <p className="-mt-2 text-label leading-snug text-ink-2 sm:col-span-2">{roleInfo.summary}</p>}
              <label className="block">
                <span className="label">Email <span className="font-normal text-ink-3">(optional)</span></span>
                <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" className="field" placeholder="name@example.com" autoComplete="off" spellCheck={false} />
              </label>
              <label className="block">
                <span className="label">WhatsApp number <span className="font-normal text-ink-3">(optional)</span></span>
                <input value={phone} onChange={(event) => setPhone(event.target.value)} className="field" placeholder="+91 98765 43210" inputMode="tel" autoComplete="off" aria-describedby="user-phone-hint" />
                <span id="user-phone-hint" className="mt-1.5 block text-meta leading-snug text-ink-3">With the country code.</span>
              </label>
            </div>

            {chooseProjects && (
              <div className="border-t border-line-soft pt-4">
                <fieldset>
                  <legend className="label">Projects</legend>
                  <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-ui text-ink">
                    <Checkbox checked={allProjects} onCheckedChange={(value) => setAllProjects(value === true)} />
                    All projects, and any added later
                  </label>
                  {!allProjects && (
                    <div className="grid gap-x-4 sm:grid-cols-2">
                      {projects.map((project) => (
                        <label key={project.id} className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 text-ui text-ink">
                          <Checkbox checked={selectedProjects.includes(project.id)} onCheckedChange={() => toggleProject(project.id)} />
                          <span className="min-w-0 truncate">{project.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
              </div>
            )}

            <div className="grid gap-x-3 gap-y-4 border-t border-line-soft pt-4 sm:grid-cols-2">
              <label className="block">
                <span className="label">{editing ? 'New password' : 'Password'}</span>
                <span className="relative block">
                  <input value={password} onChange={(event) => setPassword(event.target.value)} type={showPassword ? 'text' : 'password'} className="field pr-16" placeholder={editing ? 'Leave empty to keep it' : undefined} autoComplete="new-password" aria-describedby="user-password-hint" />
                  <button type="button" onClick={() => setShowPassword((current) => !current)} className="absolute right-0.5 top-1/2 h-10 -translate-y-1/2 rounded-md px-2.5 text-label font-semibold text-ink-2 hover:bg-surface-3 hover:text-ink" aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
                </span>
                <span id="user-password-hint" className="mt-1.5 block text-meta leading-snug text-ink-3">At least 8 characters, with letters and numbers.</span>
              </label>
              {editing && (
                <div className="flex min-h-11 items-center justify-between gap-4 sm:mt-[1.65rem] sm:self-start">
                  <label htmlFor="user-active" className="cursor-pointer text-ui font-semibold text-ink">Can sign in</label>
                  <Switch id="user-active" checked={active} onCheckedChange={setActive} />
                </div>
              )}
            </div>
          </DialogBody>
          <DialogFooter className="sticky bottom-0 bg-surface">
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>{editing ? 'Save changes' : 'Add user'}</Button>
          </DialogFooter>
        </form>
    </>
  )
}

type UsersTab = 'people' | 'codes' | 'roles'

const filterClass = 'field h-10 min-h-0 w-auto min-w-0 flex-1 cursor-pointer py-0 text-ui max-sm:basis-[40%] sm:max-w-[13rem] sm:flex-none'

export function UsersPage() {
  const { context, projects } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const canManage = Boolean(context?.canManageUsers)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [deptFilter, setDeptFilter] = useState('all')
  const [stateFilter, setStateFilter] = useState<AccountState | 'all'>('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null)
  const [tab, setTab] = useState<UsersTab>('people')
  const [creatingCode, setCreatingCode] = useState(false)

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: ({ signal }) => getUsers(signal), enabled: canManage, staleTime: 15000 })
  const mail = usersQuery.data?.email
  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: ({ signal }) => getRoles(signal), enabled: canManage, staleTime: 300000 })
  const departmentsQuery = useQuery({ queryKey: ['departments'], queryFn: ({ signal }) => getDepartments(signal), enabled: canManage, staleTime: 300000 })
  // Same key as the access codes list, so the figure and the list share one request.
  const codesQuery = useQuery({ queryKey: ['access-codes'], queryFn: ({ signal }) => getAccessCodes(signal), enabled: canManage, staleTime: 15_000 })

  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data])
  const roles = useMemo(() => rolesQuery.data?.roles ?? [], [rolesQuery.data])
  const departmentCatalog = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data])

  const departmentOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const dept of departmentCatalog) map.set(dept.id, dept.label)
    for (const role of roles) if (!map.has(role.department)) map.set(role.department, EXTRA_DEPARTMENTS[role.department] ?? role.department.replace(/\b\w/g, (char) => char.toUpperCase()))
    for (const user of users) if (!map.has(user.department)) map.set(user.department, user.departmentLabel || user.department)
    return [...map.entries()].map(([id, label]) => ({ id, label }))
  }, [departmentCatalog, roles, users])

  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const multiProject = projects.length > 1

  const rows = useMemo<PersonRow[]>(() => {
    const roleNames = new Map(roles.map((entry) => [entry.id, entry.label]))
    return users.map((user) => {
      const state = accountState(user)
      return {
        user,
        role: roleNames.get(user.role) ?? user.roleLabel ?? roleLabel(user.role),
        department: user.departmentLabel || user.department,
        projects: projectSummary(user.projectIds, projectNames),
        state,
        stateLabel: STATE_VIEW[state].label,
      }
    })
  }, [users, roles, projectNames])

  const shownRows = useMemo(() => rows.filter((row) => {
    if (stateFilter !== 'all' && row.state !== stateFilter) return false
    if (roleFilter !== 'all' && row.user.role !== roleFilter) return false
    if (deptFilter !== 'all' && row.user.department !== deptFilter) return false
    return true
  }), [rows, stateFilter, roleFilter, deptFilter])

  // Filters offer only what someone on the list has, in the order of the role and department lists.
  const roleChoices = useMemo(() => {
    const used = new Map<string, string>()
    for (const row of rows) used.set(row.user.role, row.role)
    const order = roles.map((entry) => entry.id)
    return [...used.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  }, [rows, roles])
  const departmentChoices = useMemo(() => {
    const used = new Map<string, string>()
    for (const row of rows) used.set(row.user.department, row.department)
    const order = departmentOptions.map((entry) => entry.id)
    return [...used.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  }, [rows, departmentOptions])

  const counts = useMemo(() => {
    const result: Record<AccountState, number> = { active: 0, pending: 0, off: 0 }
    for (const row of rows) result[row.state] += 1
    return result
  }, [rows])

  const codes = useMemo(() => codesQuery.data?.codes ?? [], [codesQuery.data])
  const waitingCodes = useMemo(() => codes.filter((code) => code.status === 'waiting'), [codes])
  const nextCodeEnd = useMemo(() => waitingCodes.reduce<string>((soonest, code) => (!soonest || code.expiresAt < soonest ? code.expiresAt : soonest), ''), [waitingCodes])
  const peopleByRole = useMemo(() => {
    const map = new Map<string, number>()
    for (const user of users) map.set(user.role, (map.get(user.role) ?? 0) + 1)
    return map
  }, [users])

  const clearFilters = () => { setSearch(''); setRoleFilter('all'); setDeptFilter('all'); setStateFilter('all') }
  const showState = (state: AccountState) => {
    setTab('people')
    setStateFilter((current) => (current === state ? 'all' : state))
  }
  const showRole = (role: string) => {
    setSearch('')
    setDeptFilter('all')
    setStateFilter('all')
    setRoleFilter(role)
    setTab('people')
  }

  const openCreate = () => { setEditingUser(null); setDialogOpen(true) }
  const openEdit = (user: UserAccount) => { setEditingUser(user); setDialogOpen(true) }
  const openNewCode = () => { setTab('codes'); setCreatingCode(true) }
  const refresh = () => {
    void usersQuery.refetch()
    void codesQuery.refetch()
  }
  const onSaved = (user: UserAccount, created: boolean) => {
    setDialogOpen(false)
    setEditingUser(null)
    toast.success(created ? `${user.name} can now sign in` : `${user.name} updated`)
    void queryClient.invalidateQueries({ queryKey: ['users'] })
    void queryClient.invalidateQueries({ queryKey: ['department-summary'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  const selfId = context?.user?.id
  const columns = useMemo<LegacyColumnDef<PersonRow, any>[]>(() => [
    {
      id: 'person', header: 'Person', accessorFn: (row) => row.user.name, meta: { mobile: 'primary' },
      cell: ({ row }) => {
        const { user, state, role, department } = row.original
        return (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={user.name} className={state === 'off' ? 'opacity-60' : undefined} />
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-ui font-semibold text-ink">{user.name}</span>
                {user.id === selfId && <Badge tone="info">You</Badge>}
              </div>
              <div className="truncate text-meta text-ink-3">{user.username}</div>
              {/* On a phone the role and contact lines sit here, so a card never shows an empty field. */}
              <div className="mt-1 text-label leading-snug text-ink-2 md:hidden">{role}, {department}</div>
              {(user.email || user.phone) && (
                <div className="tabular mt-0.5 break-all text-meta text-ink-2 md:hidden">{[user.email, user.phone].filter(Boolean).join(', ')}</div>
              )}
            </div>
          </div>
        )
      },
    },
    {
      id: 'role', header: 'Role', accessorFn: (row) => row.role, meta: { mobileHidden: true },
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="truncate text-ui text-ink">{row.original.role}</div>
          <div className="truncate text-meta text-ink-3">{row.original.department}</div>
        </div>
      ),
    },
    {
      id: 'contact', header: 'Email and WhatsApp', accessorFn: (row) => row.user.email || row.user.phone || '', meta: { mobileHidden: true },
      cell: ({ row }) => {
        const { email, phone } = row.original.user
        if (!email && !phone) return <span className="text-ink-3" aria-label="None">—</span>
        return (
          <div className="min-w-0">
            {email && <div className="truncate text-label text-ink-2">{email}</div>}
            {phone && <div className="tabular truncate text-label text-ink-2">{phone}</div>}
          </div>
        )
      },
    },
    // One project: everyone is on it, so the column would say the same thing on every row.
    ...(multiProject ? [{
      id: 'projects', header: 'Projects', accessorFn: (row: PersonRow) => row.projects,
      cell: ({ row }: { row: { original: PersonRow } }) => <span className="text-label text-ink-2">{row.original.projects}</span>,
    } satisfies LegacyColumnDef<PersonRow, any>] : []),
    {
      id: 'signin', header: 'Sign-in', meta: { mobile: 'inline' },
      // Sorts by state first, then by the latest sign-in.
      accessorFn: (row) => `${row.state === 'active' ? 0 : row.state === 'pending' ? 1 : 2}${row.user.lastLoginAt ?? ''}`,
      cell: ({ row }) => {
        const view = STATE_VIEW[row.original.state]
        const last = row.original.state === 'active' ? row.original.user.lastLoginAt : null
        return (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Badge tone={view.tone} dot>{view.label}</Badge>
            {last && <span className="whitespace-nowrap text-meta text-ink-3">signed in {formatRelative(last)}</span>}
          </span>
        )
      },
    },
  ], [selfId, multiProject])

  if (!canManage) {
    return (
      <div className="space-y-6">
        <PageHeader title="Users and access" />
        <Panel flush>
          <EmptyState icon={<ShieldCheck size={22} strokeWidth={1.7} />} title="Only an organization admin can manage users" description="Ask your organization admin for a new account, a new password or another project." />
        </Panel>
      </div>
    )
  }

  const showTools = users.length >= TOOLS_FROM
  const kpis: KpiItem[] = [
    {
      id: 'active', label: 'Active', value: counts.active, icon: UserCheck, tone: 'success',
      onClick: () => showState('active'), active: tab === 'people' && stateFilter === 'active', actionLabel: `Show the ${counts.active} active accounts`,
    },
    {
      id: 'pending', label: 'Not signed in yet', value: counts.pending, icon: UserRound, tone: 'neutral',
      onClick: () => showState('pending'), active: tab === 'people' && stateFilter === 'pending', actionLabel: `Show the ${counts.pending} accounts that have not signed in yet`,
    },
    {
      id: 'codes', label: 'Access codes waiting', value: waitingCodes.length, icon: Ticket, tone: 'info',
      hint: nextCodeEnd ? `Next one ends in ${daysUntil(nextCodeEnd)} day${daysUntil(nextCodeEnd) === 1 ? '' : 's'}` : undefined,
      onClick: () => setTab('codes'), active: tab === 'codes', actionLabel: 'Show access codes',
    },
  ]

  const filters = showTools && (roleChoices.length > 1 || departmentChoices.length > 1 || stateFilter !== 'all') ? (
    <>
      {roleChoices.length > 1 && (
        <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} className={filterClass} aria-label="Filter by role">
          <option value="all">All roles</option>
          {roleChoices.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select>
      )}
      {departmentChoices.length > 1 && (
        <select value={deptFilter} onChange={(event) => setDeptFilter(event.target.value)} className={filterClass} aria-label="Filter by department">
          <option value="all">All departments</option>
          {departmentChoices.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select>
      )}
      {stateFilter !== 'all' && (
        <button type="button" onClick={() => setStateFilter('all')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-action bg-info-soft px-3 text-label font-semibold text-ink transition-colors hover:bg-surface-3" aria-label={`Stop showing only: ${STATE_VIEW[stateFilter].label}`}>
          <SignMark tone={STATE_VIEW[stateFilter].tone} size={10} />
          {STATE_VIEW[stateFilter].label}
          <X size={15} className="text-ink-2" aria-hidden="true" />
        </button>
      )}
    </>
  ) : undefined

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users and access"
        actions={
          <>
            <RefreshButton onClick={refresh} busy={usersQuery.isFetching || codesQuery.isFetching} />
            <Button variant="secondary" className="max-sm:hidden" onClick={openNewCode}>New access code</Button>
            <MoreMenu className="sm:hidden">
              <DropdownMenuItem onSelect={openNewCode}>New access code</DropdownMenuItem>
            </MoreMenu>
            <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>Add user</Button>
          </>
        }
      />

      {mail && !mail.enabled && (
        <InlineAlert tone="warning">Email is not set up: set new passwords here, and share access codes by phone or WhatsApp.</InlineAlert>
      )}

      {(usersQuery.isLoading || showTools) && <KpiStrip label="Accounts and access codes" columns={3} hideWhenEmpty loading={usersQuery.isLoading} items={kpis} />}

      <Tabs
        value={tab}
        onValueChange={(id) => setTab(id === 'codes' ? 'codes' : id === 'roles' ? 'roles' : 'people')}
        tabs={[
          { id: 'people', label: 'People', count: users.length || undefined },
          { id: 'codes', label: 'Access codes' },
          { id: 'roles', label: 'Roles' },
        ]}
      />

      {tab === 'codes' && <AccessCodesPanel projects={projects} creating={creatingCode} onCreatingChange={setCreatingCode} />}

      {tab === 'people' && (
        usersQuery.isError && !usersQuery.data ? (
          <ErrorState message={(usersQuery.error as Error).message} onRetry={() => { void usersQuery.refetch() }} />
        ) : (
          <DataTable<PersonRow>
            tableId="users"
            className={cn(WHOLE_TABLE, !showTools && BARE_TABLE)}
            data={shownRows}
            columns={columns}
            getRowId={(row) => row.user.id}
            loading={usersQuery.isLoading}
            blank={users.length === 0}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search people"
            hideSearch={!showTools}
            filters={filters}
            onRowClick={(row) => openEdit(row.user)}
            initialPageSize={25}
            emptyTitle={users.length === 0 ? 'No accounts yet' : 'No one matches these filters'}
            emptyDescription={users.length === 0 ? 'Add the first person, or give them an access code to set up their own sign-in.' : undefined}
            emptyAction={users.length === 0 ? <Button variant="secondary" icon={<Plus size={15} />} onClick={openCreate}>Add user</Button> : <Button size="sm" variant="secondary" onClick={clearFilters}>Clear filters</Button>}
          />
        )
      )}

      {tab === 'roles' && (
        <Panel flush className="@container" aria-label="Roles">
          {rolesQuery.isLoading && (
            <div className="divide-y divide-line-soft">
              {Array.from({ length: 4 }).map((_, index) => <div key={index} className="space-y-2 px-4 py-3.5 sm:px-5"><Skeleton className="h-3.5 w-44" /><Skeleton className="h-3 w-72" /></div>)}
            </div>
          )}
          {rolesQuery.isError && <div className="p-4"><ErrorState message={(rolesQuery.error as Error).message} onRetry={() => { void rolesQuery.refetch() }} compact /></div>}
          <ul className="divide-y divide-line-soft">
            {roles.map((entry) => {
              const count = peopleByRole.get(entry.id) ?? 0
              return (
                <li key={entry.id} className="grid gap-x-5 gap-y-1 px-4 py-3 sm:px-5 @3xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_7.5rem] @3xl:items-center">
                  <div className="min-w-0">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-ui font-semibold text-ink">{entry.label}</span>
                      {entry.id === context?.role && <Badge tone="info">Your role</Badge>}
                    </div>
                    <div className="text-meta text-ink-3">{departmentOptions.find((option) => option.id === entry.department)?.label ?? entry.department}</div>
                  </div>
                  <p className="text-label leading-snug text-ink-2">{entry.summary}</p>
                  <div className="flex @3xl:justify-end">
                    {count > 0 && (
                      <Button size="sm" variant="ghost" className="-ml-3 h-10 @3xl:-mr-3 @3xl:ml-0" icon={<Users size={15} />} onClick={() => showRole(entry.id)} aria-label={`Show the ${count} ${count === 1 ? 'person' : 'people'} with the ${entry.label} role`}>
                        {count} {count === 1 ? 'person' : 'people'}
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </Panel>
      )}

      <UserFormDialog
        open={dialogOpen}
        onClose={() => { setDialogOpen(false); setEditingUser(null) }}
        user={editingUser}
        roles={roles}
        departmentOptions={departmentOptions}
        projects={projects}
        onSaved={onSaved}
      />
    </div>
  )
}
