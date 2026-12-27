import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarCheck2, ChevronDown, Contact, LogIn, LogOut, MessageSquareText, Pencil, Plus, Trash2, UserX } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, createStaff, deleteStaff, getStaff, recordStaffMovement, updateStaff } from '../lib/api'
import { uploadPhoto, usePhotoIndex, useRefreshIdCardData, type PhotoIndex } from '../lib/id-cards'
import type { StaffInput, StaffMember, StaffStatus, StaffType } from '../lib/types'
import { cn, formatDate, formatDateTime, formatRelative, todayISO, type Tone } from '../lib/utils'
import { PersonAvatar, PersonPhotoPanel, PhotoField } from '../components/idcards/PersonPhoto'
import { Checkbox } from '../components/ui/controls'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuItem, DropdownMenuSeparator } from '../components/ui/menu'
import { Badge, Button, PageHeader, RefreshButton } from '../components/ui/primitives'
import { EmptyState, ErrorState } from '../components/ui/states'
import { SegmentedControl } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { ErrorList, SelectField, TextAreaField, TextField, useDebouncedValue } from '../components/workforce/shared'
import { CodeTag, Fact, ProjectScopeNotice, RegisterPanel, RowMenu, RowsSkeleton, SearchField } from '../components/workforce/list'

type TypeTab = 'all' | StaffType
type StatusFilter = 'all' | StaffStatus
type SortKey = 'newest' | 'name' | 'code' | 'joined-desc' | 'movement'
type Direction = 'IN' | 'OUT'

/** Figures, search and filters appear once there are enough people to need them. */
const MANY_PEOPLE = 6
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Photo, person, contact, status, last movement, then the row's button and menu, then the open mark. */
const ROW_GRID = 'lg:grid-cols-[2.5rem_minmax(0,1.8fr)_minmax(0,1.25fr)_7rem_minmax(0,1.1fr)_9.5rem_1.25rem]'
const ROW_GRID_VIEW = 'lg:grid-cols-[2.5rem_minmax(0,1.8fr)_minmax(0,1.25fr)_7rem_minmax(0,1.1fr)_1.25rem]'

function staffStatusTone(status: StaffStatus): Tone {
  if (status === 'In') return 'success'
  if (status === 'Out') return 'neutral'
  return 'warning'
}

function staffStatusLabel(status: StaffStatus): string {
  if (status === 'In') return 'On site'
  if (status === 'Out') return 'Off site'
  return 'Inactive'
}

/** YYYY-MM-DD on this device's clock. */
function localDay(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

// ---------- Add or edit a person ----------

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

function StaffFormDialog({ editing, onClose, onSaved, photoIndex }: { editing: StaffMember | null; onClose: () => void; onSaved: (staff: StaffMember, created: boolean) => void; photoIndex?: PhotoIndex }) {
  const toast = useToast()
  const refreshPhotos = useRefreshIdCardData()
  const [form, setForm] = useState<StaffFormState>(() => (editing ? formFromStaff(editing) : emptyStaffForm('employee')))
  // A new person's photo waits in the form and is stored once the person exists.
  const [photo, setPhoto] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof StaffFormState>(key: K, value: StaffFormState[K]) => setForm((current) => ({ ...current, [key]: value }))
  const isContractor = form.staffType === 'contractor'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (form.name.trim().length < 2) clientIssues.push('Enter the full name.')
    if (isContractor && !form.company.trim()) clientIssues.push('Enter the contractor’s company.')
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) clientIssues.push('Enter a valid email address.')
    if (clientIssues.length) { setIssues(clientIssues); return }
    const payload: StaffInput = {
      name: form.name.trim(), company: form.company.trim(), department: isContractor ? '' : form.department.trim(),
      roleTitle: form.roleTitle.trim(), phone: form.phone.trim(), email: form.email.trim(), idNumber: form.idNumber.trim(),
      joinedOn: form.joinedOn, notes: form.notes.trim(),
    }
    if (!editing) {
      if (form.code.trim()) payload.code = form.code.trim().toUpperCase()
      payload.staffType = form.staffType
      payload.status = form.status
    } else {
      payload.active = form.active
    }
    setSaving(true)
    setIssues([])
    try {
      const result = editing ? await updateStaff(editing.id, payload) : await createStaff(payload)
      if (!editing && photo) {
        try {
          await uploadPhoto('staff', result.staff.id, photo, result.staff.projectId)
          refreshPhotos()
        } catch (error) {
          toast.toast({ title: 'The photo was not saved', description: `${(error as Error).message} Add it from “Edit”.`, variant: 'warning' })
        }
      }
      onSaved(result.staff, !editing)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="wide" aria-describedby={undefined}>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add person'}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {!editing && (
              <SegmentedControl<StaffType>
                size="lg"
                className="flex w-full sm:inline-flex sm:w-auto [&>button]:flex-1 [&>button]:justify-center"
                options={[{ value: 'employee', label: 'Employee' }, { value: 'contractor', label: 'Contractor' }]}
                value={form.staffType}
                onChange={(value) => set('staffType', value)}
              />
            )}
            {editing
              ? <PersonPhotoPanel type="staff" id={editing.id} name={editing.name} code={editing.code} index={photoIndex} canEdit projectId={editing.projectId} />
              : <PhotoField value={photo} onChange={setPhoto} name={form.name.trim() || undefined} />}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label="Full name" value={form.name} onChange={(value) => set('name', value)} required maxLength={120} autoComplete="off" />
              {!editing && <TextField label="Staff code" value={form.code} onChange={(value) => set('code', value.toUpperCase())} placeholder="Made automatically" maxLength={24} autoComplete="off" />}
              {isContractor ? (
                <>
                  <TextField label="Company" value={form.company} onChange={(value) => set('company', value)} required maxLength={160} />
                  <TextField label="Trade or role" value={form.roleTitle} onChange={(value) => set('roleTitle', value)} maxLength={120} />
                </>
              ) : (
                <>
                  <TextField label="Department" value={form.department} onChange={(value) => set('department', value)} maxLength={120} />
                  <TextField label="Designation" value={form.roleTitle} onChange={(value) => set('roleTitle', value)} maxLength={120} />
                </>
              )}
              <TextField label="Phone" value={form.phone} onChange={(value) => set('phone', value)} type="tel" maxLength={24} />
              <TextField label="Email" value={form.email} onChange={(value) => set('email', value)} type="email" maxLength={160} />
              <TextField label="ID number" value={form.idNumber} onChange={(value) => set('idNumber', value)} maxLength={60} autoComplete="off" />
              <TextField label="Joined on" value={form.joinedOn} onChange={(value) => set('joinedOn', value)} type="date" maxLength={10} />
            </div>

            <TextAreaField label="Notes" value={form.notes} onChange={(value) => set('notes', value)} rows={2} maxLength={600} />
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-ui font-medium text-ink">
              {editing
                ? <Checkbox checked={form.active} onCheckedChange={(value) => set('active', value === true)} />
                : <Checkbox checked={form.status === 'In'} onCheckedChange={(value) => set('status', value === true ? 'In' : 'Out')} />}
              {editing ? 'Active (can be checked in and out)' : 'On site now'}
            </label>
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>{editing ? 'Save' : 'Add person'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- A check-in or check-out with a note ----------

function MovementDialog({ target, onClose, onDone }: {
  target: { staff: StaffMember; direction: Direction }
  onClose: () => void
  onDone: (staff: StaffMember, direction: Direction) => void
}) {
  const [note, setNote] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const { staff, direction } = target
  const verb = direction === 'IN' ? 'Check in' : 'Check out'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setIssues([])
    try {
      const result = await recordStaffMovement(staff.id, { direction, note: note.trim() || undefined })
      onDone(result.staff, direction)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{verb} {staff.name}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <TextAreaField label="Note" value={note} onChange={setNote} rows={2} maxLength={240} />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>{verb}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- One person in the list ----------

function lastMovement(member: StaffMember): { label: string; at: string } | null {
  const lastIn = member.lastInAt ?? ''
  const lastOut = member.lastOutAt ?? ''
  if (!lastIn && !lastOut) return null
  return lastIn >= lastOut ? { label: 'Checked in', at: lastIn } : { label: 'Checked out', at: lastOut }
}

function StaffRow({ member, photoIndex, canRecord, expanded, busy, waiting, onToggle, onCheck, onCheckWithNote, onEdit, onDelete }: {
  member: StaffMember
  photoIndex: PhotoIndex | undefined
  /** This person may change the directory, and one project is chosen. */
  canRecord: boolean
  expanded: boolean
  /** This person's check-in or check-out is being saved. */
  busy: boolean
  /** Someone else's is being saved. */
  waiting: boolean
  onToggle: () => void
  onCheck: (direction: Direction) => void
  onCheckWithNote: (direction: Direction) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const isContractor = member.staffType === 'contractor'
  const last = lastMovement(member)
  const canMove = canRecord && member.active && member.status !== 'Inactive'
  const direction: Direction = member.status === 'In' ? 'OUT' : 'IN'
  const verb = direction === 'IN' ? 'Check in' : 'Check out'
  const detailsId = `staff-details-${member.id}`
  const phoneHref = member.phone ? `tel:${member.phone.replace(/[^\d+]/g, '')}` : ''
  return (
    <li aria-label={`${member.name}, ${member.code}`}>
      <div className={cn(
        'relative grid grid-cols-[2.5rem_minmax(0,1fr)_1.25rem] items-start gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-surface-2 sm:px-5 lg:items-center lg:gap-x-4',
        canRecord ? ROW_GRID : ROW_GRID_VIEW,
        expanded && 'bg-surface-2',
      )}>
        <PersonAvatar type="staff" id={member.id} name={member.name} index={photoIndex} size="md" />

        {/* Person: pressing anywhere on the row opens the details */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button type="button" onClick={onToggle} aria-expanded={expanded} aria-controls={detailsId} className="rounded-sm text-left text-ui font-semibold leading-snug text-ink after:absolute after:inset-0">{member.name}</button>
            <CodeTag>{member.code}</CodeTag>
          </div>
          <p className="mt-0.5 truncate text-label text-ink-2">{[isContractor ? 'Contractor' : 'Employee', member.roleTitle, isContractor ? member.company : member.department].filter(Boolean).join(', ')}</p>
        </div>

        {/* Contact (in the details on a phone) */}
        <div className="hidden min-w-0 text-label leading-snug text-ink-2 lg:block">
          {member.phone && <a href={phoneHref} className="tabular relative z-[1] block truncate hover:text-ink hover:underline">{member.phone}</a>}
          {member.email && <a href={`mailto:${member.email}`} className="relative z-[1] block truncate hover:text-ink hover:underline">{member.email}</a>}
        </div>

        {/* Status and last movement: one line on a phone, two columns on a wide screen */}
        <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 lg:contents">
          <div><Badge tone={staffStatusTone(member.status)} dot>{staffStatusLabel(member.status)}</Badge></div>
          <div className="min-w-0 text-label leading-snug text-ink-2">
            {last && <>{last.label} <time dateTime={last.at} title={formatDateTime(last.at)} className="font-semibold text-ink">{formatRelative(last.at)}</time></>}
          </div>
        </div>

        {canRecord && (
          <div className="relative z-[1] col-span-2 col-start-2 flex items-center gap-1 lg:col-span-1 lg:col-start-auto lg:justify-end">
            {canMove && <Button variant="secondary" size="sm" className="h-10 lg:h-9" icon={direction === 'IN' ? <LogIn size={15} /> : <LogOut size={15} />} loading={busy} disabled={waiting} onClick={() => onCheck(direction)} aria-label={`${verb} ${member.name}`}>{verb}</Button>}
            <RowMenu label={`More for ${member.name}`}>
              {canMove && <DropdownMenuItem onSelect={() => onCheckWithNote(direction)}><MessageSquareText size={16} className="text-ink-3" />{verb} with a note</DropdownMenuItem>}
              <DropdownMenuItem onSelect={onEdit}><Pencil size={16} className="text-ink-3" />Edit</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onDelete} className="text-critical"><Trash2 size={16} />Remove</DropdownMenuItem>
            </RowMenu>
          </div>
        )}

        <ChevronDown size={18} className={cn('col-start-3 row-start-1 mt-2.5 text-ink-3 transition-transform lg:col-start-auto lg:row-start-auto lg:mt-0', expanded && 'rotate-180')} aria-hidden="true" />
      </div>

      {expanded && (
        <div id={detailsId} className="border-t border-line-soft bg-surface-2 px-4 pb-4 pt-3 sm:px-5 lg:pl-[4.5rem]">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {member.phone && <Fact label="Phone" className="lg:hidden"><a href={phoneHref} className="tabular hover:underline">{member.phone}</a></Fact>}
            {member.email && <Fact label="Email" className="max-sm:col-span-2 lg:hidden"><a href={`mailto:${member.email}`} className="hover:underline">{member.email}</a></Fact>}
            <Fact label="Joined">{formatDate(member.joinedOn)}</Fact>
            {member.idNumber && <Fact label="ID number">{member.idNumber}</Fact>}
            <Fact label="Added">{[member.createdByName, formatDate(member.createdAt)].filter(Boolean).join(', ')}</Fact>
            {member.notes && <Fact label="Notes" className="col-span-2 sm:col-span-3">{member.notes}</Fact>}
          </dl>
          {member.movements.length > 0 && (
            <>
              <h4 className="mt-4 text-label font-semibold text-ink-2">Check-ins and check-outs</h4>
              <ol className="mt-1.5 space-y-1.5">
                {member.movements.map((movement) => (
                  <li key={movement.id} className="flex items-baseline gap-2.5 text-label leading-snug">
                    <span className={cn('inline-flex h-6 w-10 shrink-0 items-center justify-center self-start rounded-sm text-meta font-semibold text-ink', movement.direction === 'IN' ? 'bg-success-soft' : 'bg-surface-3')}>{movement.direction === 'IN' ? 'In' : 'Out'}</span>
                    <span className="min-w-0">
                      <span className="tabular font-semibold text-ink">{formatDateTime(movement.occurredAt)}</span>
                      <span className="text-ink-3">{[movement.note, movement.recordedByName || movement.recordedBy].filter(Boolean).map((part) => `, ${part}`).join('')}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </li>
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

  const [typeTab, setTypeTab] = useState<TypeTab>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('newest')
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ editing: StaffMember | null } | null>(null)
  const { data: photoIndex } = usePhotoIndex()
  const [movementTarget, setMovementTarget] = useState<{ staff: StaffMember; direction: Direction } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<StaffMember | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const debouncedSearch = useDebouncedValue(search.trim(), 250)

  // Everyone, unfiltered: the figures, today's check-ins and which filters have anything behind them.
  const everyoneQuery = useQuery({
    queryKey: ['staff', projectId, 'all', 'all', '', 'newest', '', ''],
    queryFn: ({ signal }) => getStaff({ sort: 'newest' }, signal),
    placeholderData: (previous) => previous,
  })
  const everyone = useMemo(() => everyoneQuery.data?.staff ?? [], [everyoneQuery.data])
  const summary = everyoneQuery.data?.summary ?? { total: 0, employees: 0, contractors: 0, in: 0, out: 0, inactive: 0 }
  const many = summary.total >= MANY_PEOPLE

  // Which joining years and months have people in them. A filter with one choice is not offered.
  const joined = useMemo(() => {
    const years = new Map<string, Set<number>>()
    for (const member of everyone) {
      const [y, m] = (member.joinedOn || '').split('-')
      if (!y || !m) continue
      if (!years.has(y)) years.set(y, new Set())
      years.get(y)?.add(Number(m))
    }
    return years
  }, [everyone])
  const yearOptions = [...joined.keys()].sort().reverse()
  const bothTypes = summary.employees > 0 && summary.contractors > 0

  // Filters apply only while their controls are on the page.
  const typeValue: TypeTab = many && bothTypes ? typeTab : 'all'
  const statusValue: StatusFilter = many ? statusFilter : 'all'
  const searchValue = many ? debouncedSearch : ''
  const sortValue: SortKey = many ? sort : 'newest'
  const yearValue = many && yearOptions.length > 1 && joined.has(year) ? year : ''
  const monthOptions = yearValue ? [...(joined.get(yearValue) ?? [])].sort((a, b) => a - b) : []
  const monthValue = yearValue && monthOptions.length > 1 && monthOptions.includes(Number(month)) ? month : ''

  // Without filters this is the same request as the one above.
  const staffQuery = useQuery({
    queryKey: ['staff', projectId, typeValue, statusValue, searchValue, sortValue, yearValue, monthValue],
    queryFn: ({ signal }) => getStaff({
      type: typeValue === 'all' ? undefined : typeValue,
      status: statusValue === 'all' ? undefined : statusValue,
      q: searchValue || undefined,
      sort: sortValue,
      year: yearValue || undefined,
      month: monthValue || undefined,
    }, signal),
    placeholderData: (previous) => previous,
  })
  const staff = useMemo(() => staffQuery.data?.staff ?? [], [staffQuery.data])
  const hasFilters = typeValue !== 'all' || statusValue !== 'all' || Boolean(many && search.trim()) || Boolean(yearValue)

  const checkIns = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, index) => todayISO(index - 13))
    const counts = new Map(days.map((day) => [day, 0]))
    for (const member of everyone) {
      for (const movement of member.movements) {
        if (movement.direction !== 'IN') continue
        const day = localDay(movement.occurredAt)
        if (counts.has(day)) counts.set(day, (counts.get(day) ?? 0) + 1)
      }
    }
    const series = days.map((day) => counts.get(day) ?? 0)
    return { today: series[series.length - 1], series, fortnight: series.reduce((sum, value) => sum + value, 0), daysWithData: series.filter((value) => value > 0).length }
  }, [everyone])

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['staff'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }
  const clearFilters = () => { setTypeTab('all'); setStatusFilter('all'); setSearch(''); setYear(''); setMonth('') }
  const toggleStatus = (value: StaffStatus) => setStatusFilter((current) => (current === value ? 'all' : value))

  const onSaved = (member: StaffMember, created: boolean) => {
    setDialog(null)
    invalidate()
    toast.success(created ? `${member.name} added` : `${member.name} updated`)
  }

  const movedToast = (member: StaffMember, direction: Direction) => toast.success(direction === 'IN' ? `${member.name} checked in` : `${member.name} checked out`)

  /** One press records the movement; "with a note" in the row's menu opens a dialog first. */
  const move = async (member: StaffMember, direction: Direction) => {
    if (busyId) return
    setBusyId(member.id)
    try {
      await recordStaffMovement(member.id, { direction })
      invalidate()
      movedToast(member, direction)
    } catch (error) {
      toast.error(direction === 'IN' ? 'The check-in was not recorded' : 'The check-out was not recorded', (error as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteStaff(deleting.id)
      toast.success(`${deleting.name} removed`)
      if (expandedId === deleting.id) setExpandedId(null)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error('The person was not removed', (error as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  const loading = everyoneQuery.isLoading && !everyoneQuery.data
  const failed = everyoneQuery.isError && !everyoneQuery.data
  const blank = !loading && !failed && summary.total === 0

  const active = summary.in + summary.out
  const statusFigure = (id: StaffStatus, label: string, value: number, tone: Tone, icon: KpiItem['icon'], hint?: string): KpiItem => ({
    id, label, value, tone, icon, hint, onClick: () => toggleStatus(id), active: statusValue === id, actionLabel: `${label}, ${value}. Show only these people`,
  })
  const figures: KpiItem[] = many ? [
    statusFigure('In', 'On site now', summary.in, 'success', LogIn, `of ${active} active`),
    statusFigure('Out', 'Off site', summary.out, 'neutral', LogOut),
    ...(summary.inactive ? [statusFigure('Inactive', 'Inactive', summary.inactive, 'warning', UserX)] : []),
    {
      id: 'today', label: 'Check-ins today', value: checkIns.today, icon: CalendarCheck2, tone: 'info',
      hint: checkIns.fortnight > checkIns.today ? `${checkIns.fortnight} in the last 14 days` : undefined,
      spark: checkIns.daysWithData >= 3 ? checkIns.series : undefined, sparkKind: 'bars',
    },
  ] : []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff directory"
        actions={blank ? undefined : (
          <>
            <RefreshButton onClick={() => { void staffQuery.refetch(); void everyoneQuery.refetch() }} busy={staffQuery.isFetching || everyoneQuery.isFetching} />
            {canRecord && <Button variant="primary" icon={<Plus size={15} />} onClick={() => setDialog({ editing: null })}>Add person</Button>}
          </>
        )}
      />

      {canManage && needsProject && <ProjectScopeNotice title="Choose a project to add people or record check-ins" projects={projects} onPick={setProjectId} />}

      <KpiStrip items={figures} hideWhenEmpty label="Staff figures. Press a figure to show only those people." />

      {loading ? (
        <RegisterPanel label="Staff"><RowsSkeleton rows={6} /></RegisterPanel>
      ) : failed ? (
        <ErrorState message={(everyoneQuery.error as Error).message} onRetry={() => { void everyoneQuery.refetch() }} />
      ) : blank ? (
        <div className="surface">
          <EmptyState
            icon={<Contact size={22} strokeWidth={1.7} />}
            title="No staff yet"
            description="Add employees and contractors to see who is on site."
            action={canRecord ? <Button variant="primary" icon={<Plus size={15} />} onClick={() => setDialog({ editing: null })}>Add person</Button> : undefined}
          />
        </div>
      ) : (
        <RegisterPanel
          label="Staff"
          toolbar={many ? (
            <>
              <SearchField value={search} onChange={setSearch} label="Search staff by name, code, company, trade or phone" placeholder="Search people" className="w-full md:w-auto md:min-w-[14rem] md:flex-1" />
              {bothTypes && (
                <SegmentedControl<TypeTab>
                  value={typeValue}
                  onChange={setTypeTab}
                  className="max-md:flex max-md:w-full max-md:[&>button]:flex-1 max-md:[&>button]:justify-center"
                  options={[{ value: 'all', label: 'Everyone' }, { value: 'employee', label: 'Employees' }, { value: 'contractor', label: 'Contractors' }]}
                />
              )}
              {yearOptions.length > 1 && (
                <SelectField label="Joined in year" value={yearValue} onChange={(value) => { setYear(value); setMonth('') }} hideLabel className="min-w-[8.5rem] flex-1 md:flex-none">
                  <option value="">Joined any year</option>
                  {yearOptions.map((option) => <option key={option} value={option}>Joined {option}</option>)}
                </SelectField>
              )}
              {monthOptions.length > 1 && (
                <SelectField label="Joined in month" value={monthValue} onChange={setMonth} hideLabel className="min-w-[8.5rem] flex-1 md:flex-none">
                  <option value="">Any month</option>
                  {monthOptions.map((value) => <option key={value} value={String(value)}>{MONTHS[value - 1]}</option>)}
                </SelectField>
              )}
              <SelectField label="Sort order" value={sortValue} onChange={(value) => setSort(value as SortKey)} hideLabel className="min-w-[10rem] flex-1 md:flex-none">
                <option value="newest">Newest first</option>
                <option value="name">Name, A to Z</option>
                <option value="code">Staff code</option>
                <option value="joined-desc">Joining date</option>
                <option value="movement">Latest movement</option>
              </SelectField>
              {hasFilters && <Button variant="ghost" onClick={clearFilters}>Reset</Button>}
            </>
          ) : undefined}
        >
          {staff.length === 0 && staffQuery.isError ? (
            <div className="p-4"><ErrorState message={(staffQuery.error as Error).message} onRetry={() => { void staffQuery.refetch() }} /></div>
          ) : staff.length === 0 && staffQuery.isLoading ? (
            <RowsSkeleton rows={4} />
          ) : staff.length === 0 ? (
            <EmptyState title="No people match" action={<Button variant="secondary" onClick={clearFilters}>Show everyone</Button>} className="py-10" />
          ) : (
            <ul className={cn('divide-y divide-line-soft transition-opacity', staffQuery.isFetching && staffQuery.isPlaceholderData && 'opacity-60')}>
              {staff.map((member) => (
                <StaffRow
                  key={member.id}
                  member={member}
                  photoIndex={photoIndex}
                  canRecord={canRecord}
                  expanded={expandedId === member.id}
                  busy={busyId === member.id}
                  waiting={busyId !== null && busyId !== member.id}
                  onToggle={() => setExpandedId((current) => (current === member.id ? null : member.id))}
                  onCheck={(direction) => { void move(member, direction) }}
                  onCheckWithNote={(direction) => setMovementTarget({ staff: member, direction })}
                  onEdit={() => setDialog({ editing: member })}
                  onDelete={() => setDeleting(member)}
                />
              ))}
            </ul>
          )}
        </RegisterPanel>
      )}

      {dialog && <StaffFormDialog key={dialog.editing?.id ?? 'new'} editing={dialog.editing} photoIndex={photoIndex} onClose={() => setDialog(null)} onSaved={onSaved} />}
      {movementTarget && <MovementDialog target={movementTarget} onClose={() => setMovementTarget(null)} onDone={(member, direction) => { setMovementTarget(null); invalidate(); movedToast(member, direction) }} />}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent className="max-w-md" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>Remove {deleting.name}?</DialogTitle>
            </DialogHeader>
            <DialogBody className="py-4">
              <p className="text-ui leading-relaxed text-ink-2">This deletes their check-in history too. It can’t be undone.</p>
            </DialogBody>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" loading={deleteBusy} onClick={() => { void confirmDelete() }}>Remove</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
