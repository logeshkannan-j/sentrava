import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2, CalendarDays, Contact, History, LogIn, LogOut, Mail, Pencil, Phone, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserRound,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, createStaff, deleteStaff, getStaff, recordStaffMovement, updateStaff } from '../lib/api'
import type { StaffInput, StaffMember, StaffMovement, StaffStatus, StaffType } from '../lib/types'
import { cn, formatDate, formatDateTime, formatRelative, todayISO, type Tone } from '../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiCard } from '../components/ui/kpi-card'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { PersonAvatar, PersonPhotoPanel } from '../components/idcards/PersonPhoto'
import { usePhotoIndex, type PhotoIndex } from '../lib/id-cards'
import {
  ErrorList, FilterChip, SelectField, TextAreaField, TextField, formInputClass, formLabelClass, useDebouncedValue,
} from '../components/workforce/shared'

type TypeTab = 'all' | StaffType
type StatusFilter = 'all' | StaffStatus
type SortKey = 'newest' | 'oldest' | 'name' | 'joined-desc' | 'joined-asc' | 'movement' | 'code'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function staffStatusTone(status: StaffStatus): Tone {
  if (status === 'In') return 'success'
  if (status === 'Out') return 'info'
  return 'warning'
}

function staffStatusLabel(status: StaffStatus): string {
  if (status === 'In') return 'IN · On site'
  if (status === 'Out') return 'OUT'
  return 'Inactive'
}

// ---------- Add / edit staff dialog ----------

interface StaffFormState {
  staffType: StaffType
  code: string
  name: string
  company: string
  department: string
  roleTitle: string
  phone: string
  email: string
  idNumber: string
  joinedOn: string
  status: 'In' | 'Out'
  notes: string
  active: boolean
}

function emptyStaffForm(staffType: StaffType): StaffFormState {
  return {
    staffType, code: '', name: '', company: '', department: '', roleTitle: '', phone: '', email: '', idNumber: '',
    joinedOn: todayISO(), status: 'Out', notes: '', active: true,
  }
}

function formFromStaff(staff: StaffMember): StaffFormState {
  return {
    staffType: staff.staffType, code: staff.code, name: staff.name, company: staff.company, department: staff.department,
    roleTitle: staff.roleTitle, phone: staff.phone, email: staff.email, idNumber: staff.idNumber, joinedOn: staff.joinedOn,
    status: staff.status === 'In' ? 'In' : 'Out', notes: staff.notes, active: staff.active,
  }
}

function StaffFormDialog({ editing, onClose, onSaved, photoIndex, justAdded = false }: { editing: StaffMember | null; onClose: () => void; onSaved: (staff: StaffMember, created: boolean) => void; photoIndex?: PhotoIndex; justAdded?: boolean }) {
  const [form, setForm] = useState<StaffFormState>(() => (editing ? formFromStaff(editing) : emptyStaffForm('employee')))
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof StaffFormState>(key: K, value: StaffFormState[K]) => setForm((current) => ({ ...current, [key]: value }))
  const isContractor = form.staffType === 'contractor'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (form.name.trim().length < 2) clientIssues.push('Full name is required (at least 2 characters).')
    if (isContractor && !form.company.trim()) clientIssues.push('Company is required for contractors.')
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) clientIssues.push('Enter a valid email address.')
    if (clientIssues.length) { setIssues(clientIssues); return }
    const payload: StaffInput = {
      name: form.name.trim(), company: isContractor ? form.company.trim() : form.company.trim(), department: isContractor ? '' : form.department.trim(),
      roleTitle: form.roleTitle.trim(), phone: form.phone.trim(), email: form.email.trim(), idNumber: form.idNumber.trim(),
      joinedOn: form.joinedOn, notes: form.notes.trim(),
    }
    if (form.code.trim()) payload.code = form.code.trim().toUpperCase()
    if (!editing) {
      payload.staffType = form.staffType
      payload.status = form.status
    } else {
      payload.active = form.active
    }
    setSaving(true)
    setIssues([])
    try {
      const result = editing ? await updateStaff(editing.id, payload) : await createStaff(payload)
      onSaved(result.staff, !editing)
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
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add employee or contractor'}</DialogTitle>
            <DialogDescription>
              {editing ? `${editing.code} · changes update the staff directory immediately and are recorded in the audit trail.` : 'Staff codes are generated automatically (EMP-#### for employees, CON-#### for contractors) unless you enter a custom code.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {editing && justAdded && <InlineAlert tone="success" title={`${editing.name} was added`}>Add a photo now, or close this window and add it later.</InlineAlert>}
            {editing && (
              <div className="rounded-xl border border-line-soft bg-surface-2/40 p-3">
                <PersonPhotoPanel type="staff" id={editing.id} name={editing.name} code={editing.code} index={photoIndex} canEdit projectId={editing.projectId} />
              </div>
            )}
            {!editing && (
              <fieldset>
                <legend className={formLabelClass}>Staff type</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([
                    { value: 'employee' as const, title: 'Employee', body: 'Direct SENTRAVA / project payroll staff.', icon: UserRound },
                    { value: 'contractor' as const, title: 'Contractor', body: 'Contract workmen and subcontractor staff.', icon: Building2 },
                  ]).map((option) => {
                    const active = form.staffType === option.value
                    const Icon = option.icon
                    return (
                      <button key={option.value} type="button" onClick={() => set('staffType', option.value)} aria-pressed={active}
                        className={cn('flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors', active ? 'border-gold-bright/60 bg-gold-soft/70' : 'border-line bg-surface-2/50 hover:border-ink-3/40')}>
                        <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border', active ? 'border-gold-bright/40 bg-surface text-gold' : 'border-line bg-surface text-ink-3')}><Icon size={15} /></span>
                        <span className="min-w-0">
                          <span className="block text-[12.5px] font-bold text-ink">{option.title}</span>
                          <span className="mt-0.5 block text-[10.5px] leading-snug text-ink-3">{option.body}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Full name" value={form.name} onChange={(value) => set('name', value)} placeholder={isContractor ? 'e.g. Suresh Painter' : 'e.g. Rahul Verma'} required maxLength={120} autoComplete="off" />
              <TextField label="Staff code" value={form.code} onChange={(value) => set('code', value.toUpperCase())} placeholder={editing ? form.code : `Auto (${isContractor ? 'CON' : 'EMP'}-####)`} maxLength={24} hint={editing ? 'Staff code cannot be changed after creation.' : 'Leave blank to let SENTRAVA number it.'} />
              {isContractor ? (
                <>
                  <TextField label="Company" value={form.company} onChange={(value) => set('company', value)} placeholder="e.g. Metro Contractors" required maxLength={160} />
                  <TextField label="Trade / role" value={form.roleTitle} onChange={(value) => set('roleTitle', value)} placeholder="e.g. Welder, Electrician, Scaffolder" maxLength={120} />
                </>
              ) : (
                <>
                  <TextField label="Department" value={form.department} onChange={(value) => set('department', value)} placeholder="e.g. Safety, Operations, Planning" maxLength={120} />
                  <TextField label="Designation" value={form.roleTitle} onChange={(value) => set('roleTitle', value)} placeholder="e.g. Site Supervisor" maxLength={120} />
                </>
              )}
              <TextField label="Phone" value={form.phone} onChange={(value) => set('phone', value)} placeholder="+91 98410 50000" maxLength={24} />
              <TextField label="Email" value={form.email} onChange={(value) => set('email', value)} placeholder="name@company.in" type="email" maxLength={160} />
              <TextField label="ID / document number" value={form.idNumber} onChange={(value) => set('idNumber', value)} placeholder="e.g. Aadhaar / PAN / DL reference" maxLength={60} />
              <TextField label={editing ? 'Joined on' : 'Joining / induction date'} value={form.joinedOn} onChange={(value) => set('joinedOn', value)} type="date" maxLength={10} />
              {!editing ? (
                <label className="block">
                  <span className={formLabelClass}>Opening status</span>
                  <select value={form.status} onChange={(event) => set('status', event.target.value === 'In' ? 'In' : 'Out')} className={cn(formInputClass, 'h-9 w-full py-0 text-[12.5px]')} aria-label="Opening status">
                    <option value="Out">OUT — not yet checked in</option>
                    <option value="In">IN — on site now (records a check-in)</option>
                  </select>
                  <span className="mt-1 block text-[10.5px] leading-relaxed text-ink-3">Every later IN / OUT change is timestamped in the movement history.</span>
                </label>
              ) : (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-2/50 px-3 py-2.5">
                  <input type="checkbox" checked={form.active} onChange={(event) => set('active', event.target.checked)} className="mt-0.5 size-4 accent-[var(--gold-bright)]" />
                  <span className="min-w-0">
                    <span className="block text-[12px] font-bold text-ink">Active in directory</span>
                    <span className="mt-0.5 block text-[10.5px] leading-snug text-ink-3">Deactivating marks the person Inactive and stops new IN / OUT movements until reactivated.</span>
                  </span>
                </label>
              )}
            </div>

            <TextAreaField label="Notes" value={form.notes} onChange={(value) => set('notes', value)} rows={2} maxLength={600} placeholder="Certifications, gate restrictions or other useful context" />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} icon={editing ? <Pencil size={13} /> : <Plus size={13} />}>{editing ? 'Save changes' : 'Add to directory'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Movement dialog (IN / OUT with optional note) ----------

function MovementDialog({ target, onClose, onDone }: {
  target: { staff: StaffMember; direction: 'IN' | 'OUT' }
  onClose: () => void
  onDone: (staff: StaffMember, movement: StaffMovement, direction: 'IN' | 'OUT') => void
}) {
  const [note, setNote] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const { staff, direction } = target
  const isIn = direction === 'IN'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setIssues([])
    try {
      const result = await recordStaffMovement(staff.id, { direction, note: note.trim() || undefined })
      onDone(result.staff, result.movement, direction)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{isIn ? 'Record check-in' : 'Record check-out'}</DialogTitle>
            <DialogDescription>
              {staff.name} ({staff.code}) · {staff.staffType === 'contractor' ? `Contractor${staff.company ? ` · ${staff.company}` : ''}` : `Employee${staff.department ? ` · ${staff.department}` : ''}`}. The time and your name are recorded against this movement.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <TextAreaField label="Movement note (optional)" value={note} onChange={setNote} rows={2} maxLength={240} placeholder={isIn ? 'e.g. Reported for morning shift at North Gate' : 'e.g. Left site for medical appointment'} />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving} icon={isIn ? <LogIn size={13} /> : <LogOut size={13} />}>{isIn ? 'Confirm IN' : 'Confirm OUT'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Staff card ----------

function StaffCard({ member, canManage, canRecord, busy, expanded, onToggleHistory, onCheck, onEdit, onDelete, photoIndex }: {
  member: StaffMember
  photoIndex: PhotoIndex | undefined
  canManage: boolean
  canRecord: boolean
  busy: boolean
  expanded: boolean
  onToggleHistory: () => void
  onCheck: (direction: 'IN' | 'OUT') => void
  onEdit: () => void
  onDelete: () => void
}) {
  const isContractor = member.staffType === 'contractor'
  const movementDisabled = !canRecord || busy
  return (
    <article className="surface flex flex-col p-4" aria-label={`${member.name} · ${member.code}`}>
      <div className="flex items-start gap-3">
        <PersonAvatar type="staff" id={member.id} name={member.name} index={photoIndex} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[13.5px] font-bold leading-tight text-ink">{member.name}</h3>
            <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-2">{member.code}</span>
            <Badge tone={isContractor ? 'violet' : 'info'}>{isContractor ? 'Contractor' : 'Employee'}</Badge>
          </div>
          <p className="mt-0.5 text-[11.5px] text-ink-2">
            {member.roleTitle || 'Role not recorded'}
            {isContractor ? (member.company ? ` · ${member.company}` : '') : member.department ? ` · ${member.department}` : ''}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-3">
            {member.phone && <span className="inline-flex items-center gap-1"><Phone size={11} />{member.phone}</span>}
            {member.email && <span className="inline-flex min-w-0 items-center gap-1"><Mail size={11} className="shrink-0" /><span className="truncate">{member.email}</span></span>}
            {!member.phone && !member.email && <span>No contact details recorded</span>}
          </div>
        </div>
        <Badge tone={staffStatusTone(member.status)} dot>{staffStatusLabel(member.status)}</Badge>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-line-soft bg-surface-2/50 px-3 py-2.5 text-[10.5px] sm:grid-cols-3">
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Joined</dt>
          <dd className="mt-0.5 font-semibold text-ink-2">{formatDate(member.joinedOn)}</dd>
        </div>
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Last IN</dt>
          <dd className="mt-0.5 font-semibold text-ink-2" title={member.lastInAt ? formatDateTime(member.lastInAt) : undefined}>{member.lastInAt ? formatDateTime(member.lastInAt) : '—'}</dd>
        </div>
        <div>
          <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">Last OUT</dt>
          <dd className="mt-0.5 font-semibold text-ink-2" title={member.lastOutAt ? formatDateTime(member.lastOutAt) : undefined}>{member.lastOutAt ? formatDateTime(member.lastOutAt) : '—'}</dd>
        </div>
        {member.idNumber && (
          <div className="col-span-2 sm:col-span-3">
            <dt className="font-extrabold uppercase tracking-[0.1em] text-ink-3">ID document</dt>
            <dd className="mt-0.5 font-semibold text-ink-2">{member.idNumber}</dd>
          </div>
        )}
      </dl>

      {member.notes && <p className="mt-2 text-[11.5px] leading-relaxed text-ink-2">{member.notes}</p>}

      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
        {canManage && member.active && member.status === 'Out' && (
          <Button variant="success" size="xs" icon={<LogIn size={12} />} disabled={movementDisabled} title={!canRecord ? 'Select a specific project to record movements' : undefined} onClick={() => onCheck('IN')}>Check in</Button>
        )}
        {canManage && member.active && member.status === 'In' && (
          <Button variant="secondary" size="xs" icon={<LogOut size={12} />} disabled={movementDisabled} title={!canRecord ? 'Select a specific project to record movements' : undefined} onClick={() => onCheck('OUT')}>Check out</Button>
        )}
        <Button variant="ghost" size="xs" icon={<History size={12} />} onClick={onToggleHistory} aria-expanded={expanded}>
          {expanded ? 'Hide history' : `History (${member.movements.length})`}
        </Button>
        {canManage && (
          <span className="ml-auto flex items-center gap-0.5">
            <Button variant="ghost" size="xs" icon={<Pencil size={12} />} disabled={!canRecord} title={!canRecord ? 'Select a specific project to edit staff' : undefined} onClick={onEdit}>Edit</Button>
            <Button variant="ghost" size="xs" icon={<Trash2 size={12} />} disabled={!canRecord} title={!canRecord ? 'Select a specific project to remove staff' : undefined} onClick={onDelete}>Delete</Button>
          </span>
        )}
      </div>

      {expanded && (
        <div className="mt-3 rounded-xl border border-line bg-surface-2/60 p-3">
          <div className="eyebrow mb-2 flex items-center gap-1.5"><History size={12} /> Movement history</div>
          {member.movements.length === 0 ? (
            <p className="text-[11.5px] leading-relaxed text-ink-3">No IN / OUT movements have been recorded for this person yet. Use “Check in” to start the movement log.</p>
          ) : (
            <ol className="space-y-2.5">
              {member.movements.map((movement) => (
                <li key={movement.id} className="flex items-start gap-2.5">
                  <span className={cn('mt-0.5 inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[9.5px] font-extrabold tracking-[0.08em]', movement.direction === 'IN' ? 'bg-success-soft text-success' : 'bg-surface-3 text-ink-2')}>
                    {movement.direction === 'IN' ? <LogIn size={10} /> : <LogOut size={10} />}{movement.direction}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-semibold leading-snug text-ink">
                      {formatDateTime(movement.occurredAt)} <span className="font-normal text-ink-3">· {formatRelative(movement.occurredAt)}</span>
                    </div>
                    <div className="text-[10.5px] leading-snug text-ink-3">
                      {movement.note || (movement.direction === 'IN' ? 'Checked in' : 'Checked out')} · recorded by {movement.recordedByName || movement.recordedBy || 'System'}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </article>
  )
}

// ---------- Page ----------

export function StaffDirectoryPage() {
  const { context, projectId, projects, setProjectId } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const canManage = Boolean(context?.canManageStaff)
  const needsProject = projectId === 'all'
  const canRecord = canManage && !needsProject
  const readOnlyScope = canManage && needsProject

  const [typeTab, setTypeTab] = useState<TypeTab>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('newest')
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ editing: StaffMember | null; justAdded?: boolean } | null>(null)
  const { data: photoIndex } = usePhotoIndex()
  const [movementTarget, setMovementTarget] = useState<{ staff: StaffMember; direction: 'IN' | 'OUT' } | null>(null)
  const [deleting, setDeleting] = useState<StaffMember | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const debouncedSearch = useDebouncedValue(search.trim(), 250)

  const currentYear = new Date().getFullYear()
  const yearOptions = useMemo(() => [currentYear, currentYear - 1, currentYear - 2, currentYear - 3].map(String), [currentYear])

  const staffQuery = useQuery({
    queryKey: ['staff', projectId, typeTab, statusFilter, debouncedSearch, sort, year, month],
    queryFn: ({ signal }) => getStaff({
      type: typeTab === 'all' ? undefined : typeTab,
      status: statusFilter === 'all' ? undefined : statusFilter,
      q: debouncedSearch || undefined,
      sort,
      year: year || undefined,
      month: month || undefined,
    }, signal),
    placeholderData: (previous) => previous,
  })

  const staff = useMemo(() => staffQuery.data?.staff ?? [], [staffQuery.data])
  const summary = staffQuery.data?.summary ?? { total: 0, employees: 0, contractors: 0, in: 0, out: 0, inactive: 0 }
  const hasFilters = typeTab !== 'all' || statusFilter !== 'all' || Boolean(search.trim()) || Boolean(year) || Boolean(month) || sort !== 'newest'

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['staff'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  const clearFilters = () => {
    setTypeTab('all'); setStatusFilter('all'); setSearch(''); setSort('newest'); setYear(''); setMonth('')
  }

  const onSaved = (member: StaffMember, created: boolean) => {
    // A new person stays open so a photo can be added straight away.
    setDialog(created ? { editing: member, justAdded: true } : null)
    invalidate()
    toast.success(created ? `${member.name} added to the staff directory` : `${member.name} updated`, `${member.code} · ${member.staffType === 'contractor' ? 'Contractor' : 'Employee'} · ${member.status === 'In' ? 'IN now' : member.status === 'Out' ? 'OUT' : 'Inactive'}`)
  }

  const onMovementDone = (member: StaffMember, movement: StaffMovement, direction: 'IN' | 'OUT') => {
    setMovementTarget(null)
    setExpandedId(member.id)
    invalidate()
    toast.success(direction === 'IN' ? `${member.name} checked in` : `${member.name} checked out`, `${formatDateTime(movement.occurredAt)} · ${movement.note || (direction === 'IN' ? 'Checked in' : 'Checked out')}`)
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteStaff(deleting.id)
      toast.success(`${deleting.name} removed from the staff directory`, `${deleting.code} and the movement history were deleted.`)
      if (expandedId === deleting.id) setExpandedId(null)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('Could not remove the staff record', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Workforce & HR · Staff Directory"
        title="Staff Directory"
        description="Employees and contractors with live IN / OUT status, timestamped movement history and order, date, month and year filters. Administrators and the HR / workforce manager add people and record movements."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={staffQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void staffQuery.refetch() }}>Refresh</Button>
            {canManage && (
              <Button variant="primary" size="sm" icon={<Plus size={14} />} disabled={needsProject} title={needsProject ? 'Select a specific project before adding staff.' : undefined} onClick={() => setDialog({ editing: null })}>Add employee / contractor</Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="People on record" value={summary.total} icon={<Contact size={16} />} tone="gold" hint={`${summary.employees} employees · ${summary.contractors} contractors`} loading={staffQuery.isLoading && !staffQuery.data} />
        <KpiCard label="Currently IN" value={summary.in} icon={<LogIn size={16} />} tone="success" hint="Checked in on site now" loading={staffQuery.isLoading && !staffQuery.data} />
        <KpiCard label="Currently OUT" value={summary.out} icon={<LogOut size={16} />} tone="info" hint="Checked out / not on site" loading={staffQuery.isLoading && !staffQuery.data} />
        <KpiCard label="Inactive records" value={summary.inactive} icon={<ShieldCheck size={16} />} tone="warning" hint="No new movements accepted" loading={staffQuery.isLoading && !staffQuery.data} />
      </div>

      {readOnlyScope && (
        <InlineAlert tone="warning" title="Portfolio scope is read-only">
          Pick a project to add staff or record IN / OUT movements. You can keep browsing every project&apos;s directory below.
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.slice(0, 4).map((project) => (
              <Button key={project.id} size="xs" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}
      {!canManage && (
        <InlineAlert tone="info" title="Read-only directory">
          Your role can view staff details and movement history for projects in your scope. Only administrators and the HR / workforce manager can add people, edit records or record IN / OUT movements.
        </InlineAlert>
      )}

      <div className="surface space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active={typeTab === 'all'} onClick={() => setTypeTab('all')} count={summary.total}>All staff</FilterChip>
          <FilterChip active={typeTab === 'employee'} onClick={() => setTypeTab('employee')} count={summary.employees}>Employees</FilterChip>
          <FilterChip active={typeTab === 'contractor'} onClick={() => setTypeTab('contractor')} count={summary.contractors}>Contractors</FilterChip>
          <span className="mx-1 hidden h-5 w-px bg-line sm:inline-block" aria-hidden="true" />
          <FilterChip active={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>All statuses</FilterChip>
          <FilterChip active={statusFilter === 'In'} onClick={() => setStatusFilter('In')} count={summary.in}>IN now</FilterChip>
          <FilterChip active={statusFilter === 'Out'} onClick={() => setStatusFilter('Out')} count={summary.out}>OUT</FilterChip>
          <FilterChip active={statusFilter === 'Inactive'} onClick={() => setStatusFilter('Inactive')} count={summary.inactive}>Inactive</FilterChip>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <label className="relative block sm:col-span-2 lg:col-span-4">
            <span className={cn(formLabelClass, 'sr-only')}>Search staff</span>
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, code, company, trade, phone or ID…" className={cn(formInputClass, 'h-9 w-full py-0 pl-8 pr-8 text-[12.5px]')} aria-label="Search staff" />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search">Clear</button>
            )}
          </label>
          <SelectField label="Sort order" value={sort} onChange={(value) => setSort(value as SortKey)} className="lg:col-span-2">
            <option value="newest">Newest added first</option>
            <option value="oldest">Oldest added first</option>
            <option value="name">Name (A–Z)</option>
            <option value="code">Staff code</option>
            <option value="joined-desc">Joined — newest first</option>
            <option value="joined-asc">Joined — oldest first</option>
            <option value="movement">Latest movement first</option>
          </SelectField>
          <SelectField label="Joined year" value={year} onChange={(value) => { setYear(value); if (!value) setMonth('') }} className="lg:col-span-2">
            <option value="">All years</option>
            {yearOptions.map((option) => <option key={option} value={option}>{option}</option>)}
          </SelectField>
          <SelectField label="Joined month" value={month} onChange={setMonth} className="lg:col-span-2">
            <option value="">All months</option>
            {MONTHS.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
          </SelectField>
          <div className="flex items-end lg:col-span-2">
            <Button variant="secondary" size="sm" className="h-9 w-full" disabled={!hasFilters} onClick={clearFilters}>Clear filters</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-3">
          <CalendarDays size={12} aria-hidden="true" />
          <span>Showing <span className="font-bold text-ink-2">{staff.length}</span> of <span className="font-bold text-ink-2">{summary.total}</span> people{year ? ` · joined ${year}` : ''}{month ? ` · ${MONTHS[Number(month) - 1]}` : ''}</span>
        </div>
      </div>

      {staffQuery.isLoading && !staffQuery.data ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="surface p-4">
              <div className="flex gap-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-44" /><Skeleton className="h-3 w-56" /><Skeleton className="h-3 w-36" /></div>
              </div>
              <Skeleton className="mt-4 h-12 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : staffQuery.isError && !staffQuery.data ? (
        <div className="surface"><ErrorState message={(staffQuery.error as Error).message} onRetry={() => { void staffQuery.refetch() }} /></div>
      ) : staff.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={<Contact size={22} />}
            title="No staff match these filters"
            description={hasFilters ? 'Try a different search, status, type, or join month / year.' : 'Add the first employee or contractor to start tracking IN / OUT movements.'}
            action={hasFilters ? <Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button> : canRecord ? <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setDialog({ editing: null })}>Add employee / contractor</Button> : undefined}
          />
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {staff.map((member) => (
            <StaffCard
              key={member.id}
              member={member}
              photoIndex={photoIndex}
              canManage={canManage}
              canRecord={canRecord}
              busy={false}
              expanded={expandedId === member.id}
              onToggleHistory={() => setExpandedId((current) => (current === member.id ? null : member.id))}
              onCheck={(direction) => setMovementTarget({ staff: member, direction })}
              onEdit={() => setDialog({ editing: member })}
              onDelete={() => setDeleting(member)}
            />
          ))}
        </div>
      )}

      {dialog && <StaffFormDialog key={dialog.editing?.id ?? 'new'} editing={dialog.editing} justAdded={dialog.justAdded} photoIndex={photoIndex} onClose={() => setDialog(null)} onSaved={onSaved} />}
      {movementTarget && <MovementDialog target={movementTarget} onClose={() => setMovementTarget(null)} onDone={onMovementDone} />}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove {deleting.name}?</DialogTitle>
              <DialogDescription>{deleting.code} and all recorded IN / OUT movements will be deleted from the staff directory. This cannot be undone. To keep the history, edit the record and untick “Active in directory” instead.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" size="sm" loading={deleteBusy} icon={<Trash2 size={13} />} onClick={() => { void confirmDelete() }}>Remove staff record</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
