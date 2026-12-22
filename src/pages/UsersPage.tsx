import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2, Check, KeyRound, Mail, MailCheck, MailWarning, Pencil, Plus, RefreshCw, Search, ShieldCheck, Ticket, UserCheck, UserRound, Users, UserX,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { createUser, getDepartments, getRoles, getUsers, updateUser } from '../lib/api'
import type { RoleCatalogEntry, UpdateUserInput, UserAccount } from '../lib/types'
import { cn, formatRelative, roleLabel } from '../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiCard } from '../components/ui/kpi-card'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { Tabs } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { AccessCodesPanel } from '../components/users/AccessCodesPanel'

/** Same rule as the server: at least 8 characters, with letters and numbers. */
function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'The password needs at least 8 characters.'
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'The password needs both letters and numbers.'
  return null
}

const inputClass = 'field'
const labelClass = 'mb-1.5 block text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink-3'

function projectSummary(projectIds: string[] | '*', projectNames: Map<string, string>): string {
  if (projectIds === '*') return 'All projects'
  if (!projectIds.length) return 'No projects'
  if (projectIds.length <= 2) return projectIds.map((id) => projectNames.get(id) ?? id).join(', ')
  return `${projectIds.length} projects`
}

function UserFormDialog({ open, onClose, user, roles, departmentOptions, projects, onSaved }: {
  open: boolean
  onClose: () => void
  user: UserAccount | null
  roles: RoleCatalogEntry[]
  departmentOptions: Array<{ id: string; label: string }>
  projects: Array<{ id: string; code: string; name: string }>
  onSaved: (user: UserAccount, created: boolean) => void
}) {
  const editing = Boolean(user)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState('safety_officer')
  const [department, setDepartment] = useState('safety')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [allProjects, setAllProjects] = useState(true)
  const [selectedProjects, setSelectedProjects] = useState<string[]>([])
  const [active, setActive] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setError(null)
    setPassword('')
    setShowPassword(false)
    if (user) {
      setUsername(user.username)
      setDisplayName(user.name)
      setRole(user.role)
      setDepartment(user.department)
      setPhone(user.phone || '')
      setEmail(user.email || '')
      setAllProjects(user.projectIds === '*')
      setSelectedProjects(Array.isArray(user.projectIds) ? user.projectIds : [])
      setActive(user.active)
    } else {
      setUsername('')
      setDisplayName('')
      setRole('safety_officer')
      setDepartment('safety')
      setPhone('')
      setEmail('')
      setAllProjects(false)
      setSelectedProjects(projects[0] ? [projects[0].id] : [])
      setActive(true)
    }
  }, [open, user, projects])

  const roleInfo = roles.find((entry) => entry.id === role)
  const changeRole = (nextRole: string) => {
    setRole(nextRole)
    const nextInfo = roles.find((entry) => entry.id === nextRole)
    if (nextInfo) setDepartment(nextInfo.department)
  }
  const toggleProject = (id: string) => {
    setSelectedProjects((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!displayName.trim()) { setError('Enter the person’s name.'); return }
    if (!editing && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,40}$/.test(username.trim())) { setError('The username needs 3–41 letters or numbers. Dots, dashes and underscores are fine; no spaces.'); return }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter a valid email address, like name@example.com, or leave it empty.'); return }
    const passwordIssue = !editing || password ? passwordProblem(password) : null
    if (passwordIssue) { setError(passwordIssue); return }
    if (!allProjects && selectedProjects.length === 0) { setError('Select at least one project, or choose all projects.'); return }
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
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogContent variant="wide" className="max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${user?.name}` : 'Add a user'}</DialogTitle>
          <DialogDescription>{editing ? 'Change the role, projects, email, WhatsApp number or password. Changes apply straight away.' : 'Create an account and give the person their username and password. Prefer they choose their own? Use an access code instead.'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate>
          <DialogBody className="space-y-4">
            {error && <InlineAlert tone="critical" title="Could not save user">{error}</InlineAlert>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>Username</span>
                <input value={username} onChange={(event) => setUsername(event.target.value)} disabled={editing} className={cn(inputClass, 'font-mono', editing && 'opacity-60')} placeholder="e.g. safety.officer2" autoComplete="off" spellCheck={false} />
              </label>
              <label className="block">
                <span className={labelClass}>Display name</span>
                <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} className={inputClass} placeholder="Full name" autoComplete="off" />
              </label>
              <label className="block sm:col-span-2">
                <span className={labelClass}>Email <span className="font-semibold normal-case tracking-normal text-ink-3">(optional)</span></span>
                <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" className={inputClass} placeholder="name@example.com" autoComplete="off" spellCheck={false} />
                <span className="mt-1.5 block text-[10.5px] leading-relaxed text-ink-3">They can sign in with this email too, and use “Forgot password?” to get a reset code by email.</span>
              </label>
              <label className="block">
                <span className={labelClass}>Role</span>
                <select value={role} onChange={(event) => changeRole(event.target.value)} className={inputClass}>
                  {roles.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
                {roleInfo && <span className="mt-1.5 block text-[10.5px] leading-relaxed text-ink-3">{roleInfo.summary}</span>}
              </label>
              <label className="block">
                <span className={labelClass}>Department</span>
                <select value={department} onChange={(event) => setDepartment(event.target.value)} className={inputClass}>
                  {departmentOptions.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                </select>
                <span className="mt-1.5 block text-[10.5px] leading-relaxed text-ink-3">Controls which department dashboards and registers the role owns.</span>
              </label>
              <label className="block sm:col-span-2">
                <span className={labelClass}>WhatsApp phone number <span className="font-semibold normal-case tracking-normal text-ink-3">(optional)</span></span>
                <input value={phone} onChange={(event) => setPhone(event.target.value)} className={cn(inputClass, 'font-mono')} placeholder="+91 98765 43210" inputMode="tel" autoComplete="off" />
                <span className="mt-1.5 block text-[10.5px] leading-relaxed text-ink-3">Include country code. When set, messages from this number on the verified WhatsApp Business account are answered as this user, within their role permissions and projects.</span>
              </label>
            </div>

            <fieldset>
              <legend className={labelClass}>Project access</legend>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-surface-2/50 px-3 py-2.5 text-[12px] font-semibold text-ink">
                <input type="checkbox" checked={allProjects} onChange={(event) => setAllProjects(event.target.checked)} className="size-4 accent-[var(--gold-bright)]" />
                <span className="flex-1">All projects <span className="font-normal text-ink-3">— current and any added later</span></span>
                {allProjects && <Badge tone="gold">Full portfolio</Badge>}
              </label>
              {!allProjects && (
                <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {projects.map((project) => {
                    const checked = selectedProjects.includes(project.id)
                    return (
                      <label key={project.id} className={cn('flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-[12px] transition-colors', checked ? 'border-gold-bright/40 bg-gold-soft/60 text-ink' : 'border-line bg-surface-2/40 text-ink-2 hover:border-ink-3/40')}>
                        <input type="checkbox" checked={checked} onChange={() => toggleProject(project.id)} className="size-4 accent-[var(--gold-bright)]" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 font-semibold"><span className="font-mono text-[10px] text-ink-3">{project.code}</span><span className="truncate">{project.name}</span></span>
                        </span>
                        {checked && <Check size={13} className="shrink-0 text-gold" />}
                      </label>
                    )
                  })}
                </div>
              )}
              <span className="mt-1.5 block text-[10.5px] leading-relaxed text-ink-3">Users only see records and gate data for their assigned projects. Leaving every project unchecked is rejected.</span>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>{editing ? 'Set a new password' : 'Password'}</span>
                <span className="relative block">
                  <input value={password} onChange={(event) => setPassword(event.target.value)} type={showPassword ? 'text' : 'password'} className={cn(inputClass, 'pr-16')} placeholder={editing ? 'Leave blank to keep the current one' : 'At least 8 characters'} autoComplete="new-password" />
                  <button type="button" onClick={() => setShowPassword((current) => !current)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-[10.5px] font-bold text-ink-2 hover:bg-surface-3 hover:text-ink" aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
                </span>
                <span className="mt-1.5 flex items-start gap-1 text-[10.5px] leading-relaxed text-ink-3"><KeyRound size={11} className="mt-0.5 shrink-0" />{editing ? 'At least 8 characters, with letters and numbers. A new password signs them out on other devices.' : 'At least 8 characters, with letters and numbers.'}</span>
              </label>
              {editing && (
                <div>
                  <span className={labelClass}>Account status</span>
                  <label className="flex h-[38px] cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-surface-2/50 px-3 text-[12px] font-semibold text-ink">
                    <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} className="size-4 accent-[var(--gold-bright)]" />
                    Active — can sign in and use assigned registers
                  </label>
                  <span className="mt-1.5 block text-[10.5px] leading-relaxed text-ink-3">Switching an account off signs the person out at once and blocks sign-in.</span>
                </div>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} icon={editing ? <Check size={13} /> : <Plus size={13} />}>{editing ? 'Save changes' : 'Create user'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function UsersPage() {
  const { context, projects, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const canManage = Boolean(context?.canManageUsers)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [deptFilter, setDeptFilter] = useState('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null)
  const [tab, setTab] = useState<'people' | 'codes'>('people')

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: ({ signal }) => getUsers(signal), enabled: canManage, staleTime: 15000 })
  const mail = usersQuery.data?.email
  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: ({ signal }) => getRoles(signal), enabled: canManage, staleTime: 300000 })
  const departmentsQuery = useQuery({ queryKey: ['departments'], queryFn: ({ signal }) => getDepartments(signal), enabled: canManage, staleTime: 300000 })

  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data])
  const roles = useMemo(() => rolesQuery.data?.roles ?? [], [rolesQuery.data])
  const departmentCatalog = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data])

  const departmentOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const dept of departmentCatalog) map.set(dept.id, dept.label)
    for (const role of roles) if (!map.has(role.department)) map.set(role.department, role.department.replace(/\b\w/g, (char) => char.toUpperCase()))
    for (const user of users) if (!map.has(user.department)) map.set(user.department, user.departmentLabel || user.department)
    return [...map.entries()].map(([id, label]) => ({ id, label }))
  }, [departmentCatalog, roles, users])

  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const roleName = (id: string) => roles.find((entry) => entry.id === id)?.label ?? roleLabel(id)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users.filter((user) => {
      if (roleFilter !== 'all' && user.role !== roleFilter) return false
      if (deptFilter !== 'all' && user.department !== deptFilter) return false
      if (!q) return true
      return [user.name, user.username, user.email, user.roleLabel, user.departmentLabel, user.phone].some((value) => value?.toLowerCase().includes(q))
    })
  }, [users, search, roleFilter, deptFilter])

  const stats = useMemo(() => ({
    total: users.length,
    active: users.filter((user) => user.active).length,
    withPhone: users.filter((user) => Boolean(user.phone)).length,
    withEmail: users.filter((user) => Boolean(user.email)).length,
    departments: new Set(users.map((user) => user.department)).size,
  }), [users])

  const openCreate = () => { setEditingUser(null); setDialogOpen(true) }
  const openEdit = (user: UserAccount) => { setEditingUser(user); setDialogOpen(true) }
  const onSaved = (user: UserAccount, created: boolean) => {
    setDialogOpen(false)
    setEditingUser(null)
    toast.success(created ? `${user.name} can now sign in` : `${user.name} updated`, created ? `${user.roleLabel} · ${user.departmentLabel}${user.phone ? ` · WhatsApp ${user.phone}` : ''}` : 'The changes apply straight away.')
    void queryClient.invalidateQueries({ queryKey: ['users'] })
    void queryClient.invalidateQueries({ queryKey: ['department-summary'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  if (!canManage) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Administration · Users & Access" title="Users & Access" description="Accounts, roles, project access and access codes for your team." />
        <div className="surface">
          <EmptyState icon={<ShieldCheck size={22} />} title="Only the organization admin can open this page" description="Ask your organization admin if you need a new account, a password reset or access to another project. You can see what your own role can do under User Permissions." action={<Button variant="secondary" size="sm" onClick={() => navigate('user-permissions')}>See my permissions</Button>} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration · Users & Access"
        title="Users & Access"
        description="Accounts, roles and project access for your team. Sign-ins, changes and password resets are kept in the audit trail. Only the organization admin can manage this page."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={usersQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void usersQuery.refetch() }}>Refresh</Button>
            <Button variant="secondary" size="sm" icon={<Ticket size={14} />} onClick={() => setTab('codes')}>Access codes</Button>
            <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={openCreate}>Add user</Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Total accounts" value={stats.total} icon={<Users size={16} />} tone="gold" hint={`${stats.departments} department${stats.departments === 1 ? '' : 's'}`} loading={usersQuery.isLoading} />
        <KpiCard label="Active accounts" value={stats.active} icon={<UserCheck size={16} />} tone="success" hint={`${stats.total - stats.active} switched off`} loading={usersQuery.isLoading} />
        <KpiCard label="With email" value={stats.withEmail} icon={<Mail size={16} />} tone="info" hint="Can reset their own password" loading={usersQuery.isLoading} />
        <KpiCard label="WhatsApp-linked phones" value={stats.withPhone} icon={<KeyRound size={16} />} tone="violet" hint="Can use SENTRAVA on WhatsApp" loading={usersQuery.isLoading} />
      </div>

      {mail && (
        <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3.5 py-2.5 text-[12px]', mail.enabled ? 'border-success/30 bg-success-soft' : 'border-warning/30 bg-warning-soft')} role="status">
          {mail.enabled ? <MailCheck size={15} className="shrink-0 text-success" aria-hidden="true" /> : <MailWarning size={15} className="shrink-0 text-warning" aria-hidden="true" />}
          <span className="font-bold text-ink">{mail.enabled ? `Email is set up${mail.provider ? ` (${mail.provider})` : ''}` : 'Email is not set up yet'}</span>
          <span className="text-ink-2">{mail.enabled
            ? 'People with an email can reset their own password, and access codes can be emailed.'
            : 'Forgot-password codes cannot be emailed. Set new passwords here with Edit, and share access codes by phone or WhatsApp.'}</span>
        </div>
      )}

      <Tabs
        value={tab}
        onValueChange={(id) => setTab(id === 'codes' ? 'codes' : 'people')}
        tabs={[{ id: 'people', label: 'People', icon: <Users size={13} />, count: users.length }, { id: 'codes', label: 'Access codes', icon: <Ticket size={13} /> }]}
        className="w-fit"
      />

      {tab === 'codes' && <AccessCodesPanel projects={projects} />}

      {tab === 'people' && (
      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
          <div className="relative min-w-[200px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, username, email, phone…" className="field h-9 w-full pl-8" aria-label="Search users" />
          </div>
          <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} className="field h-9 w-auto min-w-[150px]" aria-label="Filter by role">
            <option value="all">All roles</option>
            {roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
          <select value={deptFilter} onChange={(event) => setDeptFilter(event.target.value)} className="field h-9 w-auto min-w-[150px]" aria-label="Filter by department">
            <option value="all">All departments</option>
            {departmentOptions.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </div>

        {usersQuery.isError && <div className="p-4"><ErrorState message={(usersQuery.error as Error).message} onRetry={() => { void usersQuery.refetch() }} compact /></div>}

        {usersQuery.isLoading && (
          <div className="divide-y divide-line-soft">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 px-4 py-3.5 sm:px-5"><Skeleton className="size-9 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-40" /><Skeleton className="h-2.5 w-56" /></div><Skeleton className="h-6 w-24 rounded-full" /></div>
            ))}
          </div>
        )}

        {!usersQuery.isLoading && !usersQuery.isError && (
          <>
            <div className="hidden border-b border-line-soft bg-surface-2/40 px-4 py-2 text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3 md:grid md:grid-cols-[minmax(0,1.45fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto] md:items-center md:gap-3 sm:px-5">
              <span>User</span><span>Role &amp; department</span><span>WhatsApp phone</span><span>Project scope</span><span className="text-right">Actions</span>
            </div>
            {filtered.length === 0 ? (
              <EmptyState icon={<Users size={22} />} title={users.length === 0 ? 'No accounts yet' : 'No users match those filters'} description={users.length === 0 ? 'Add the first department user to get started.' : 'Try clearing the search or choosing another role or department.'} action={users.length > 0 ? <Button size="sm" variant="secondary" onClick={() => { setSearch(''); setRoleFilter('all'); setDeptFilter('all') }}>Clear filters</Button> : undefined} />
            ) : (
              <ul className="divide-y divide-line-soft">
                {filtered.map((user) => {
                  const isSelf = context?.user?.id === user.id
                  return (
                    <li key={user.id} className="grid gap-2 px-4 py-3 transition-colors hover:bg-surface-2/40 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto] md:items-center md:gap-3 sm:px-5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className={cn('grid size-9 shrink-0 place-items-center rounded-full border', user.active ? 'border-gold-bright/30 bg-gold-soft text-gold' : 'border-line bg-surface-3 text-ink-3')}>
                          {user.active ? <UserRound size={16} /> : <UserX size={16} />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-bold text-ink">{user.name}</span>
                            {isSelf && <Badge tone="gold">You</Badge>}
                            {!user.active && <Badge tone="neutral">Deactivated</Badge>}
                          </div>
                          <div className="truncate font-mono text-[10.5px] text-ink-3">{user.username}{user.lastLoginAt ? ` · last signed in ${formatRelative(user.lastLoginAt)}` : ' · never signed in'}</div>
                          <div className="truncate text-[10.5px] text-ink-3">{user.email ? user.email : 'No email'}</div>
                        </div>
                      </div>
                      <div className="min-w-0 md:pr-2">
                        <div className="truncate text-[11.5px] font-semibold text-ink-2">{roleName(user.role)}</div>
                        <div className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] text-ink-3"><Building2 size={10} className="shrink-0" />{user.departmentLabel || user.department}</div>
                      </div>
                      <div className="min-w-0">
                        {user.phone ? <span className="font-mono text-[11px] text-ink-2">{user.phone}</span> : <span className="text-[10.5px] text-ink-3">Not linked</span>}
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-ink-2">{projectSummary(user.projectIds, projectNames)}</span>
                      </div>
                      <div className="flex items-center justify-start gap-1.5 md:justify-end">
                        <Button size="xs" variant="secondary" icon={<Pencil size={11} />} onClick={() => openEdit(user)}>Edit</Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5 text-[10.5px] text-ink-3 sm:px-5">
              <span>Showing {filtered.length} of {users.length} accounts</span>
              <span>Passwords are stored securely and are never shown, not even to admins.</span>
            </div>
          </>
        )}
      </section>
      )}

      {tab === 'people' && roles.length > 0 && (
        <section className="surface overflow-hidden">
          <div className="border-b border-line-soft px-4 py-3 sm:px-5">
            <div className="eyebrow">Role reference</div>
            <h2 className="mt-0.5 font-display text-[15px] font-semibold tracking-tight text-ink">Standard department roles</h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-2">Each role opens a fixed set of registers and actions. Change a person’s role with Edit, or see everything a role can do under User Permissions.</p>
          </div>
          <div className="grid gap-px bg-line-soft sm:grid-cols-2 xl:grid-cols-4">
            {roles.filter((entry) => entry.primary).map((entry) => (
              <div key={entry.id} className="bg-surface px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-bold text-ink">{entry.label}</span>
                  {entry.id === context?.role && <Badge tone="gold">Your role</Badge>}
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-2">{entry.summary}</p>
              </div>
            ))}
          </div>
        </section>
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
