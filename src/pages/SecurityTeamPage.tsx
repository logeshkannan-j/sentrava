import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays, Clock, DoorOpen, Pencil, Phone, Plus, RefreshCw, Search, ShieldAlert, ShieldCheck, Trash2, UserCheck, Users,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, createSecurityTeamMember, deleteSecurityTeamMember, getSecurityTeam, updateSecurityTeamMember } from '../lib/api'
import type { SecurityStatus, SecurityTeamInput, SecurityTeamMember } from '../lib/types'
import { cn, formatDate, formatDateTime, todayISO, type Tone } from '../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiCard } from '../components/ui/kpi-card'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { Avatar, EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import {
  ErrorList, FilterChip, SelectField, TextAreaField, TextField, formInputClass, formLabelClass, useDebouncedValue,
} from '../components/workforce/shared'

type StatusFilter = 'all' | SecurityStatus

const SHIFT_OPTIONS = ['General', 'Shift A', 'Shift B', 'Shift C', 'Night']
const DESIGNATION_SUGGESTIONS = ['Security Officer', 'Head Security Supervisor', 'Security Supervisor', 'Gate Incharge', 'Security Guard']
const GATE_SUGGESTIONS = ['Main Gate', 'North Gate', 'South Gate', 'East Gate', 'Tunnel Gate', 'Store Gate']

function securityStatusTone(status: SecurityStatus): Tone {
  if (status === 'On duty') return 'success'
  if (status === 'Off duty') return 'info'
  return 'warning'
}

interface SecurityFormState {
  name: string
  designation: string
  gateAssignment: string
  shift: string
  phone: string
  idNumber: string
  status: SecurityStatus
  joinedOn: string
  notes: string
}

function formFromMember(member: SecurityTeamMember | null): SecurityFormState {
  if (!member) {
    return { name: '', designation: 'Security Guard', gateAssignment: 'Main Gate', shift: 'General', phone: '', idNumber: '', status: 'On duty', joinedOn: todayISO(), notes: '' }
  }
  return {
    name: member.name, designation: member.designation, gateAssignment: member.gateAssignment, shift: member.shift,
    phone: member.phone, idNumber: member.idNumber, status: member.status, joinedOn: member.joinedOn, notes: member.notes,
  }
}

function SecurityFormDialog({ editing, knownGates, onClose, onSaved }: {
  editing: SecurityTeamMember | null
  knownGates: string[]
  onClose: () => void
  onSaved: (member: SecurityTeamMember, created: boolean) => void
}) {
  const [form, setForm] = useState<SecurityFormState>(() => formFromMember(editing))
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof SecurityFormState>(key: K, value: SecurityFormState[K]) => setForm((current) => ({ ...current, [key]: value }))
  const gates = useMemo(() => [...new Set([...GATE_SUGGESTIONS, ...knownGates])], [knownGates])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (form.name.trim().length < 2) clientIssues.push('Full name is required (at least 2 characters).')
    if (form.designation.trim().length < 2) clientIssues.push('Designation is required.')
    if (form.phone.trim() && !/^[+0-9()\-.\s]{6,24}$/.test(form.phone.trim())) clientIssues.push('Phone must contain 6–24 digits or standard phone characters.')
    if (clientIssues.length) { setIssues(clientIssues); return }
    const payload: SecurityTeamInput = {
      name: form.name.trim(), designation: form.designation.trim(), gateAssignment: form.gateAssignment.trim(), shift: form.shift,
      phone: form.phone.trim(), idNumber: form.idNumber.trim(), status: form.status, joinedOn: form.joinedOn, notes: form.notes.trim(),
    }
    setSaving(true)
    setIssues([])
    try {
      const result = editing ? await updateSecurityTeamMember(editing.id, payload) : await createSecurityTeamMember(payload)
      onSaved(result.member, !editing)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="wide">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add security team member'}</DialogTitle>
            <DialogDescription>
              {editing ? `${editing.code} · change the gate, shift, phone or duty status. The roster updates straight away.` : 'A security code is given to each new member automatically. Their gate and shift help the control room reach the right person quickly.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Full name" value={form.name} onChange={(value) => set('name', value)} placeholder="e.g. Vikram Singh" required maxLength={120} autoComplete="off" />
              <label className="block min-w-0">
                <span className={formLabelClass}>Designation<span className="ml-0.5 text-critical">*</span></span>
                <input list="security-designations" value={form.designation} onChange={(event) => set('designation', event.target.value)} placeholder="e.g. Security Guard" maxLength={100} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Designation" />
                <datalist id="security-designations">{DESIGNATION_SUGGESTIONS.map((item) => <option key={item} value={item} />)}</datalist>
              </label>
              <label className="block min-w-0">
                <span className={formLabelClass}>Gate assignment</span>
                <input list="security-gates" value={form.gateAssignment} onChange={(event) => set('gateAssignment', event.target.value)} placeholder="e.g. North Gate" maxLength={80} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Gate assignment" />
                <datalist id="security-gates">{gates.map((gate) => <option key={gate} value={gate} />)}</datalist>
              </label>
              <SelectField label="Shift" value={form.shift} onChange={(value) => set('shift', value)}>
                {SHIFT_OPTIONS.map((shift) => <option key={shift} value={shift}>{shift}</option>)}
              </SelectField>
              <SelectField label="Duty status" value={form.status} onChange={(value) => set('status', value as SecurityStatus)}>
                <option value="On duty">On duty</option>
                <option value="Off duty">Off duty</option>
                <option value="On leave">On leave</option>
              </SelectField>
              <TextField label="Phone" value={form.phone} onChange={(value) => set('phone', value)} placeholder="+91 98420 30000" maxLength={24} />
              <TextField label="ID / PSARA licence number" value={form.idNumber} onChange={(value) => set('idNumber', value)} placeholder="e.g. PSARA-TN-1121" maxLength={60} />
              <TextField label="Joined on" value={form.joinedOn} onChange={(value) => set('joinedOn', value)} type="date" maxLength={10} />
            </div>
            <TextAreaField label="Notes" value={form.notes} onChange={(value) => set('notes', value)} rows={2} maxLength={600} placeholder="Shift handover notes, leave approvals or responsibilities" />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} icon={editing ? <Pencil size={13} /> : <Plus size={13} />}>{editing ? 'Save changes' : 'Add to security team'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function MemberCard({ member, canManage, canRecord, onToggleDuty, onEdit, onDelete }: {
  member: SecurityTeamMember
  canManage: boolean
  canRecord: boolean
  onToggleDuty: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const onDuty = member.status === 'On duty'
  return (
    <article className="surface flex flex-col p-4" aria-label={`${member.name} · ${member.code}`}>
      <div className="flex items-start gap-3">
        <Avatar name={member.name} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[13.5px] font-bold leading-tight text-ink">{member.name}</h3>
            <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-2">{member.code}</span>
          </div>
          <p className="mt-0.5 text-[11.5px] font-semibold text-ink-2">{member.designation}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-3">
            {member.phone && <span className="inline-flex items-center gap-1"><Phone size={11} />{member.phone}</span>}
            {member.idNumber && <span>ID · {member.idNumber}</span>}
          </div>
        </div>
        <Badge tone={securityStatusTone(member.status)} dot>{member.status}</Badge>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-line-soft bg-surface-2/50 px-3 py-2.5 text-[10.5px]">
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Gate assignment</dt>
          <dd className="mt-0.5 flex items-center gap-1 font-semibold text-ink-2"><DoorOpen size={11} className="text-ink-3" />{member.gateAssignment || 'Not assigned'}</dd>
        </div>
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Shift</dt>
          <dd className="mt-0.5 flex items-center gap-1 font-semibold text-ink-2"><Clock size={11} className="text-ink-3" />{member.shift}</dd>
        </div>
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Joined</dt>
          <dd className="mt-0.5 font-semibold text-ink-2">{formatDate(member.joinedOn)}</dd>
        </div>
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Added to roster</dt>
          <dd className="mt-0.5 font-semibold text-ink-2" title={formatDateTime(member.createdAt)}>{member.createdByName || 'System'} · {formatDate(member.createdAt)}</dd>
        </div>
      </dl>

      {member.notes && <p className="mt-2 text-[11.5px] leading-relaxed text-ink-2">{member.notes}</p>}

      {canManage && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
          <Button variant={onDuty ? 'secondary' : 'success'} size="xs" icon={onDuty ? <Clock size={12} /> : <UserCheck size={12} />} disabled={!canRecord} title={!canRecord ? 'Select a specific project to update duty status' : undefined} onClick={onToggleDuty}>
            {onDuty ? 'Mark off duty' : 'Mark on duty'}
          </Button>
          <span className="ml-auto flex items-center gap-0.5">
            <Button variant="ghost" size="xs" icon={<Pencil size={12} />} disabled={!canRecord} onClick={onEdit}>Edit</Button>
            <Button variant="ghost" size="xs" icon={<Trash2 size={12} />} disabled={!canRecord} onClick={onDelete}>Delete</Button>
          </span>
        </div>
      )}
    </article>
  )
}

export function SecurityTeamPage() {
  const { context, projectId, projects, setProjectId, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const canView = Boolean(context?.canViewSecurityTeam)
  const canManage = Boolean(context?.canManageSecurityTeam)
  const needsProject = projectId === 'all'
  const canRecord = canManage && !needsProject

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [gateFilter, setGateFilter] = useState('')
  const [shiftFilter, setShiftFilter] = useState('')
  const [sort, setSort] = useState('status')
  const [dialog, setDialog] = useState<{ editing: SecurityTeamMember | null } | null>(null)
  const [deleting, setDeleting] = useState<SecurityTeamMember | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const debouncedSearch = useDebouncedValue(search.trim(), 250)

  const teamQuery = useQuery({
    queryKey: ['security-team', projectId, debouncedSearch, statusFilter, gateFilter, shiftFilter, sort],
    queryFn: ({ signal }) => getSecurityTeam({
      q: debouncedSearch || undefined,
      status: statusFilter === 'all' ? undefined : statusFilter,
      gate: gateFilter || undefined,
      shift: shiftFilter || undefined,
      sort,
    }, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const members = useMemo(() => teamQuery.data?.members ?? [], [teamQuery.data])
  const summary = teamQuery.data?.summary ?? { total: 0, onDuty: 0, offDuty: 0, onLeave: 0, gates: [] }
  const shifts = useMemo(() => [...new Set([...SHIFT_OPTIONS, ...members.map((member) => member.shift).filter(Boolean)])], [members])
  const hasFilters = Boolean(search.trim()) || statusFilter !== 'all' || Boolean(gateFilter) || Boolean(shiftFilter) || sort !== 'status'
  // Nobody on the roster yet (as opposed to filters hiding everyone).
  const rosterEmpty = Boolean(teamQuery.data) && summary.total === 0

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['security-team'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  const clearFilters = () => { setSearch(''); setStatusFilter('all'); setGateFilter(''); setShiftFilter(''); setSort('status') }

  const onSaved = (member: SecurityTeamMember, created: boolean) => {
    setDialog(null)
    invalidate()
    toast.success(created ? `${member.name} added to the security team` : `${member.name} updated`, `${member.code} · ${member.designation} · ${member.gateAssignment || 'Unassigned gate'} · ${member.shift} · ${member.status}`)
  }

  const toggleDuty = async (member: SecurityTeamMember) => {
    if (busyId) return
    const next: SecurityStatus = member.status === 'On duty' ? 'Off duty' : 'On duty'
    setBusyId(member.id)
    try {
      const result = await updateSecurityTeamMember(member.id, { status: next })
      invalidate()
      toast.success(`${result.member.name} marked ${next.toLowerCase()}`, `${result.member.code} · ${result.member.gateAssignment || 'Unassigned gate'} · ${result.member.shift}`)
    } catch (error) {
      toast.error('Could not update duty status', (error as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteSecurityTeamMember(deleting.id)
      toast.success(`${deleting.name} removed from the security team`, `${deleting.code} · roster updated.`)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('Could not remove the security team member', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!canView) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Security & Access · Security Team" title="Security Team" description="Your security officers and guards: the gate each one covers, their shift, and who is on duty now." />
        <div className="surface">
          <EmptyState icon={<ShieldAlert size={22} />} title="Security roster restricted" description="Your role does not include access to the security team roster. Administrators, the safety manager, safety officers and gate operators can view it." action={<Button variant="secondary" size="sm" onClick={() => navigate('dashboard')}>Back to dashboard</Button>} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Security & Access · Security Team"
        title="Security Team"
        description="Your security officers and guards: the gate each one covers, their shift, and who is on duty now."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={teamQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void teamQuery.refetch() }}>Refresh</Button>
            {canManage && (
              <Button variant="primary" size="sm" icon={<Plus size={14} />} disabled={needsProject} title={needsProject ? 'Select a specific project before adding a security team member.' : undefined} onClick={() => setDialog({ editing: null })}>Add security member</Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Security roster" value={summary.total} icon={<ShieldCheck size={16} />} tone="gold" hint={`${summary.gates.length} gate${summary.gates.length === 1 ? '' : 's'} covered`} loading={teamQuery.isLoading && !teamQuery.data} />
        <KpiCard label="On duty" value={summary.onDuty} icon={<UserCheck size={16} />} tone="success" hint="Currently deployed at gates" loading={teamQuery.isLoading && !teamQuery.data} />
        <KpiCard label="Off duty" value={summary.offDuty} icon={<Clock size={16} />} tone="info" hint="Resting after shift" loading={teamQuery.isLoading && !teamQuery.data} />
        <KpiCard label="On leave" value={summary.onLeave} icon={<CalendarDays size={16} />} tone="warning" hint="Approved leave" loading={teamQuery.isLoading && !teamQuery.data} />
      </div>

      {canManage && needsProject && (
        <InlineAlert tone="warning" title="You are viewing all projects">
          Choose a project to add, change or remove security team members.
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.slice(0, 4).map((project) => (
              <Button key={project.id} size="xs" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}
      {!canManage && (
        <InlineAlert tone="info" title="View only">
          You can see the roster and who is on duty. Only administrators and the safety manager can add or change security team members.
        </InlineAlert>
      )}

      {!(rosterEmpty && !hasFilters) && <div className="surface space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active={statusFilter === 'all'} onClick={() => setStatusFilter('all')} count={summary.total}>All members</FilterChip>
          <FilterChip active={statusFilter === 'On duty'} onClick={() => setStatusFilter('On duty')} count={summary.onDuty}>On duty</FilterChip>
          <FilterChip active={statusFilter === 'Off duty'} onClick={() => setStatusFilter('Off duty')} count={summary.offDuty}>Off duty</FilterChip>
          <FilterChip active={statusFilter === 'On leave'} onClick={() => setStatusFilter('On leave')} count={summary.onLeave}>On leave</FilterChip>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <label className="relative block sm:col-span-2 lg:col-span-4">
            <span className={cn(formLabelClass, 'sr-only')}>Search security team</span>
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, code, designation, gate, phone or ID…" className={cn(formInputClass, 'h-9 w-full py-0 pl-8 pr-8 text-[12.5px]')} aria-label="Search security team" />
            {search && <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search">Clear</button>}
          </label>
          <SelectField label="Gate" value={gateFilter} onChange={setGateFilter} className="lg:col-span-2" hideLabel>
            <option value="">All gates</option>
            {summary.gates.map((gate) => <option key={gate} value={gate}>{gate}</option>)}
          </SelectField>
          <SelectField label="Shift" value={shiftFilter} onChange={setShiftFilter} className="lg:col-span-2" hideLabel>
            <option value="">All shifts</option>
            {shifts.map((shift) => <option key={shift} value={shift}>{shift}</option>)}
          </SelectField>
          <SelectField label="Sort order" value={sort} onChange={setSort} className="lg:col-span-2" hideLabel>
            <option value="status">Duty status first</option>
            <option value="name">Name (A–Z)</option>
            <option value="newest">Newest added first</option>
            <option value="oldest">Oldest added first</option>
            <option value="joined">Recently joined first</option>
          </SelectField>
          <div className="flex items-end lg:col-span-2">
            <Button variant="secondary" size="sm" className="h-9 w-full" disabled={!hasFilters} onClick={clearFilters}>Clear filters</Button>
          </div>
        </div>
        <div className="text-[11px] text-ink-3">Showing <span className="font-bold text-ink-2">{members.length}</span> of <span className="font-bold text-ink-2">{summary.total}</span> security team members</div>
      </div>}

      {teamQuery.isLoading && !teamQuery.data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="surface p-4">
              <div className="flex gap-3"><Skeleton className="size-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24" /></div></div>
              <Skeleton className="mt-4 h-16 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : teamQuery.isError && !teamQuery.data ? (
        <div className="surface"><ErrorState message={(teamQuery.error as Error).message} onRetry={() => { void teamQuery.refetch() }} /></div>
      ) : members.length === 0 && (rosterEmpty || !hasFilters) ? (
        <div className="surface">
          <EmptyState
            icon={<ShieldCheck size={22} />}
            title="No security staff added yet"
            description={canRecord
              ? 'Add your security officers and guards with their gate and shift. The gate team and control room will then see who is on duty.'
              : canManage
                ? 'Choose a project in the top bar, then add your security officers and guards.'
                : 'The safety manager or an administrator adds security staff here.'}
            action={canRecord ? <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setDialog({ editing: null })}>Add security member</Button> : undefined}
          />
        </div>
      ) : members.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={<Users size={22} />}
            title="No members match these filters"
            description="Try another search, duty status, gate or shift."
            action={<Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button>}
          />
        </div>
      ) : (
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {members.map((member) => (
            <MemberCard
              key={member.id}
              member={member}
              canManage={canManage}
              canRecord={canRecord && busyId !== member.id}
              onToggleDuty={() => { void toggleDuty(member) }}
              onEdit={() => setDialog({ editing: member })}
              onDelete={() => setDeleting(member)}
            />
          ))}
        </div>
      )}

      {dialog && <SecurityFormDialog editing={dialog.editing} knownGates={summary.gates} onClose={() => setDialog(null)} onSaved={onSaved} />}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove {deleting.name} from the security team?</DialogTitle>
              <DialogDescription>{deleting.code} · {deleting.designation} · {deleting.gateAssignment || 'Unassigned gate'} will be removed from the roster. Gate events already recorded are not affected. This cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" size="sm" loading={deleteBusy} icon={<Trash2 size={13} />} onClick={() => { void confirmDelete() }}>Remove member</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
