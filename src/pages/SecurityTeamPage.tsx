import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpDown, CalendarDays, Clock, DoorOpen, Pencil, Plus, ShieldCheck, Trash2, UserCheck } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, createSecurityTeamMember, deleteSecurityTeamMember, getSecurityTeam, updateSecurityTeamMember } from '../lib/api'
import type { SecurityStatus, SecurityTeamInput, SecurityTeamMember } from '../lib/types'
import { cn, todayISO, type Tone } from '../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuCheckboxItem, DropdownMenuItem, MoreMenu } from '../components/ui/menu'
import { Badge, Button, PageHeader, RefreshButton } from '../components/ui/primitives'
import { Avatar, EmptyState, ErrorState } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import {
  ErrorList, SelectField, TextAreaField, TextField, formInputClass, formLabelClass, useDebouncedValue,
} from '../components/workforce/shared'
import { CodeTag, ProjectScopeNotice, RegisterHead, RegisterPanel, RowMenu, RowsSkeleton, SearchField } from '../components/workforce/list'

type StatusFilter = 'all' | SecurityStatus

const SHIFT_OPTIONS = ['General', 'Shift A', 'Shift B', 'Shift C', 'Night']
const DESIGNATION_SUGGESTIONS = ['Security Officer', 'Head Security Supervisor', 'Security Supervisor', 'Gate Incharge', 'Security Guard']
const GATE_SUGGESTIONS = ['Main Gate', 'North Gate', 'South Gate', 'East Gate', 'Tunnel Gate', 'Store Gate']
const SORT_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'status', label: 'On duty first' },
  { id: 'name', label: 'Name, A to Z' },
  { id: 'newest', label: 'Newest added first' },
  { id: 'oldest', label: 'Oldest added first' },
  { id: 'joined', label: 'Recently joined first' },
]
/** A roster shorter than this is read in one look: it gets no figures, search or filters. */
const FULL_ROSTER = 6
/** Person, gate and shift, contact, duty and, for people who can change the roster, the row's actions. */
const ROW_GRID = 'lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_7rem_11.5rem]'
const ROW_GRID_VIEW = 'lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_7rem]'

function securityStatusTone(status: SecurityStatus): Tone {
  if (status === 'On duty') return 'success'
  if (status === 'Off duty') return 'neutral'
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
  const gates = useMemo(() => [...new Set([...knownGates, ...GATE_SUGGESTIONS])], [knownGates])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clientIssues: string[] = []
    if (form.name.trim().length < 2) clientIssues.push('Enter the full name (at least 2 characters).')
    if (form.designation.trim().length < 2) clientIssues.push('Enter the designation, for example Security Guard.')
    if (form.phone.trim() && !/^[+0-9()\-.\s]{6,24}$/.test(form.phone.trim())) clientIssues.push('Enter a phone number of 6 to 24 characters (digits, spaces, + and - are fine), or leave it empty.')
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
      <DialogContent variant="wide" aria-describedby={undefined}>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add team member'}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label="Full name" value={form.name} onChange={(value) => set('name', value)} required maxLength={120} autoComplete="off" />
              <label className="block min-w-0">
                <span className={formLabelClass}>Designation<span className="ml-0.5 text-critical">*</span></span>
                <input list="security-designations" value={form.designation} onChange={(event) => set('designation', event.target.value)} maxLength={100} className={cn(formInputClass, 'h-10 w-full py-0')} aria-label="Designation" />
                <datalist id="security-designations">{DESIGNATION_SUGGESTIONS.map((item) => <option key={item} value={item} />)}</datalist>
              </label>
              <label className="block min-w-0">
                <span className={formLabelClass}>Gate</span>
                <input list="security-gates" value={form.gateAssignment} onChange={(event) => set('gateAssignment', event.target.value)} maxLength={80} className={cn(formInputClass, 'h-10 w-full py-0')} aria-label="Gate" />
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
              <TextField label="ID or PSARA licence number" value={form.idNumber} onChange={(value) => set('idNumber', value)} maxLength={60} />
              <TextField label="Joined on" value={form.joinedOn} onChange={(value) => set('joinedOn', value)} type="date" maxLength={10} />
            </div>
            <TextAreaField label="Notes" value={form.notes} onChange={(value) => set('notes', value)} rows={2} maxLength={600} />
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="md" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" size="md" loading={saving}>{editing ? 'Save changes' : 'Add team member'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function MemberRow({ member, canManage, canRecord, busy, waiting, onToggleDuty, onEdit, onDelete }: {
  member: SecurityTeamMember
  canManage: boolean
  canRecord: boolean
  /** This member's duty change is being saved. */
  busy: boolean
  /** Another member's duty change is being saved. */
  waiting: boolean
  onToggleDuty: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const onDuty = member.status === 'On duty'
  const badge = <Badge tone={securityStatusTone(member.status)} dot>{member.status}</Badge>
  const hasContact = Boolean(member.phone || member.idNumber)
  return (
    <li aria-label={`${member.name}, ${member.code}`} className={cn('grid grid-cols-1 gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5 lg:items-center', canManage ? ROW_GRID : ROW_GRID_VIEW)}>
      {/* Person */}
      <div className="flex min-w-0 items-start gap-3">
        <Avatar name={member.name} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-ui font-semibold leading-snug text-ink">{member.name}</h3>
            <CodeTag>{member.code}</CodeTag>
            <span className="ml-auto lg:hidden">{badge}</span>
          </div>
          <p className="mt-0.5 text-label text-ink-2">{member.designation}</p>
          {member.notes && <p className="mt-0.5 line-clamp-1 text-meta leading-snug text-ink-3" title={member.notes}>{member.notes}</p>}
        </div>
      </div>

      {/* Gate and shift */}
      <div className="flex min-w-0 flex-wrap gap-x-2 pl-[3.25rem] text-label lg:block lg:pl-0">
        <span className={cn('font-semibold', member.gateAssignment ? 'text-ink' : 'text-ink-3')}>{member.gateAssignment || 'No gate'}</span>
        <span className="text-ink-2 lg:block">{member.shift}</span>
      </div>

      {/* Contact */}
      <div className={cn('min-w-0 flex-wrap items-center gap-x-3 pl-[3.25rem] text-label text-ink-2 lg:block lg:pl-0', hasContact ? 'flex' : 'hidden')}>
        {member.phone && <a href={`tel:${member.phone.replace(/[^\d+]/g, '')}`} className="tabular inline-flex min-h-10 items-center font-medium text-action hover:underline lg:min-h-0">{member.phone}</a>}
        {member.idNumber && <span className="block min-w-0 truncate">{member.idNumber}</span>}
      </div>

      {/* Duty */}
      <div className="hidden lg:block">{badge}</div>

      {/* The row's one button is the daily job, the duty change; the rest is in the menu. */}
      {canManage && (
        <div className="flex items-center gap-2 pl-[3.25rem] lg:justify-end lg:pl-0">
          <Button variant="secondary" size="sm" className="h-11 flex-1 lg:h-9 lg:flex-none" loading={busy} disabled={!canRecord || waiting} onClick={onToggleDuty}>
            {onDuty ? 'Mark off duty' : 'Mark on duty'}
          </Button>
          <RowMenu label={`More actions for ${member.name}`} className="max-lg:size-11">
            <DropdownMenuItem disabled={!canRecord} onSelect={onEdit}><Pencil size={15} aria-hidden="true" />Edit</DropdownMenuItem>
            <DropdownMenuItem disabled={!canRecord} onSelect={onDelete} className="text-critical"><Trash2 size={15} aria-hidden="true" />Remove</DropdownMenuItem>
          </RowMenu>
        </div>
      )}
    </li>
  )
}

export function SecurityTeamPage() {
  const { context, projectId, projects, setProjectId } = useApp()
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
  // The whole roster, for gate cover and the shifts in use. Without filters it is the same request as the list.
  const rosterQuery = useQuery({
    queryKey: ['security-team', projectId, '', 'all', '', '', 'status'],
    queryFn: ({ signal }) => getSecurityTeam({ sort: 'status' }, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const members = useMemo(() => teamQuery.data?.members ?? [], [teamQuery.data])
  const summary = teamQuery.data?.summary ?? { total: 0, onDuty: 0, offDuty: 0, onLeave: 0, gates: [] }
  const hasFilters = Boolean(search.trim()) || statusFilter !== 'all' || Boolean(gateFilter) || Boolean(shiftFilter)
  // Nobody on the roster yet (as opposed to filters hiding everyone).
  const rosterEmpty = Boolean(teamQuery.data) && summary.total === 0
  const fullRoster = summary.total >= FULL_ROSTER

  const roster = useMemo(() => rosterQuery.data?.members ?? [], [rosterQuery.data])
  const shiftsInUse = useMemo(() => [...new Set(roster.map((member) => member.shift).filter(Boolean))], [roster])
  const cover = useMemo(() => {
    const gates = [...new Set(roster.map((member) => member.gateAssignment.trim()).filter(Boolean))].sort()
    const manned = new Set(roster.filter((member) => member.status === 'On duty').map((member) => member.gateAssignment.trim()).filter(Boolean))
    return { gates, covered: gates.filter((gate) => manned.has(gate)), uncovered: gates.filter((gate) => !manned.has(gate)) }
  }, [roster])

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['security-team'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  const clearFilters = () => { setSearch(''); setStatusFilter('all'); setGateFilter(''); setShiftFilter('') }
  const toggleStatus = (value: SecurityStatus) => setStatusFilter((current) => (current === value ? 'all' : value))

  const onSaved = (member: SecurityTeamMember, created: boolean) => {
    setDialog(null)
    invalidate()
    toast.success(created ? `${member.name} added to the security team` : `${member.name} updated`)
  }

  const toggleDuty = async (member: SecurityTeamMember) => {
    if (busyId) return
    const next: SecurityStatus = member.status === 'On duty' ? 'Off duty' : 'On duty'
    setBusyId(member.id)
    try {
      const result = await updateSecurityTeamMember(member.id, { status: next })
      invalidate()
      toast.success(`${result.member.name} marked ${next.toLowerCase()}`)
    } catch (error) {
      toast.error('The duty status was not changed', `${(error as Error).message} Try again.`)
    } finally {
      setBusyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    try {
      await deleteSecurityTeamMember(deleting.id)
      toast.success(`${deleting.name} removed from the security team`)
      setDeleting(null)
      invalidate()
    } catch (error) {
      toast.error(`${deleting.name} was not removed`, `${(error as Error).message} Try again.`)
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Security team" />
        <div className="surface">
          <EmptyState title="You cannot open the security roster" description="Ask an administrator or the safety manager for access." />
        </div>
      </div>
    )
  }

  const allCovered = cover.gates.length > 0 && cover.uncovered.length === 0
  const figures: KpiItem[] = [
    {
      id: 'on', label: 'On duty', value: summary.onDuty, icon: UserCheck, tone: 'success',
      onClick: () => toggleStatus('On duty'), active: statusFilter === 'On duty', actionLabel: `On duty: ${summary.onDuty}. Show only these`,
    },
    {
      id: 'off', label: 'Off duty', value: summary.offDuty, icon: Clock, tone: 'neutral',
      onClick: () => toggleStatus('Off duty'), active: statusFilter === 'Off duty', actionLabel: `Off duty: ${summary.offDuty}. Show only these`,
    },
    {
      id: 'leave', label: 'On leave', value: summary.onLeave, icon: CalendarDays, tone: 'warning',
      onClick: () => toggleStatus('On leave'), active: statusFilter === 'On leave', actionLabel: `On leave: ${summary.onLeave}. Show only these`,
    },
    ...(cover.gates.length > 0 ? [{
      id: 'cover', label: 'Gates covered', value: cover.covered.length, unit: `of ${cover.gates.length}`,
      icon: DoorOpen, tone: allCovered ? 'success' : 'warning', keepTone: true,
      hint: allCovered ? undefined : `Nobody on duty at ${cover.uncovered.join(', ')}`,
    } satisfies KpiItem] : []),
  ]

  const showToolbar = fullRoster || hasFilters
  const add = () => setDialog({ editing: null })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security team"
        actions={
          <>
            <RefreshButton onClick={() => { void teamQuery.refetch(); void rosterQuery.refetch() }} busy={teamQuery.isFetching} />
            {canManage && <Button variant="primary" size="md" icon={<Plus size={15} />} disabled={needsProject} onClick={add}>Add team member</Button>}
          </>
        }
      />

      {canManage && needsProject && (
        <ProjectScopeNotice title="Choose a project to change the roster" projects={projects} onPick={setProjectId}>{null}</ProjectScopeNotice>
      )}

      {fullRoster && <KpiStrip items={figures} columns={4} hideWhenEmpty label="Security team figures. Press a figure to show only those people." />}

      {teamQuery.isError && !teamQuery.data ? (
        <ErrorState message={(teamQuery.error as Error).message} onRetry={() => { void teamQuery.refetch() }} />
      ) : rosterEmpty && !hasFilters ? (
        <div className="surface">
          <EmptyState
            icon={<ShieldCheck size={22} strokeWidth={1.7} />}
            title="No security staff yet"
            description={canManage ? 'Add each guard with their gate and shift.' : 'The safety manager or an administrator adds the guards here.'}
            action={canRecord ? <Button variant="secondary" size="md" icon={<Plus size={15} />} onClick={add}>Add team member</Button> : undefined}
          />
        </div>
      ) : (
        <RegisterPanel
          label="Security roster"
          toolbar={showToolbar ? (
            <>
              <SearchField value={search} onChange={setSearch} label="Search the security team" placeholder="Search name, code, gate or phone" className="w-full md:w-auto md:min-w-[16rem] md:flex-1" />
              {(summary.gates.length > 1 || gateFilter) && (
                <SelectField label="Gate" value={gateFilter} onChange={setGateFilter} className="min-w-[9rem] flex-1 md:w-44 md:flex-none" hideLabel>
                  <option value="">All gates</option>
                  {summary.gates.map((gate) => <option key={gate} value={gate}>{gate}</option>)}
                </SelectField>
              )}
              {(shiftsInUse.length > 1 || shiftFilter) && (
                <SelectField label="Shift" value={shiftFilter} onChange={setShiftFilter} className="min-w-[9rem] flex-1 md:w-40 md:flex-none" hideLabel>
                  <option value="">All shifts</option>
                  {shiftsInUse.map((shift) => <option key={shift} value={shift}>{shift}</option>)}
                </SelectField>
              )}
              {hasFilters && <Button variant="ghost" size="md" onClick={clearFilters}>Clear filters</Button>}
              <MoreMenu label="Sort the roster" icon={<ArrowUpDown size={17} />} className="ml-auto">
                {SORT_OPTIONS.map((option) => (
                  <DropdownMenuCheckboxItem key={option.id} checked={sort === option.id} onCheckedChange={() => setSort(option.id)}>{option.label}</DropdownMenuCheckboxItem>
                ))}
              </MoreMenu>
            </>
          ) : undefined}
          header={members.length > 0 ? <RegisterHead className={canManage ? ROW_GRID : ROW_GRID_VIEW} columns={[{ label: 'Team member' }, { label: 'Gate and shift' }, { label: 'Contact' }, { label: 'Duty' }, ...(canManage ? [{ label: '' }] : [])]} /> : undefined}
        >
          {teamQuery.isLoading && !teamQuery.data ? (
            <RowsSkeleton rows={5} />
          ) : members.length === 0 ? (
            <EmptyState
              title="Nobody matches"
              description="Try another search, gate or shift."
              action={<Button variant="secondary" size="md" onClick={clearFilters}>Clear filters</Button>}
            />
          ) : (
            <ul className={cn('divide-y divide-line-soft transition-opacity', teamQuery.isFetching && teamQuery.isPlaceholderData && 'opacity-60')}>
              {members.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  canManage={canManage}
                  canRecord={canRecord}
                  busy={busyId === member.id}
                  waiting={busyId !== null && busyId !== member.id}
                  onToggleDuty={() => { void toggleDuty(member) }}
                  onEdit={() => setDialog({ editing: member })}
                  onDelete={() => setDeleting(member)}
                />
              ))}
            </ul>
          )}
        </RegisterPanel>
      )}

      {dialog && <SecurityFormDialog editing={dialog.editing} knownGates={summary.gates} onClose={() => setDialog(null)} onSaved={onSaved} />}

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove {deleting.name}?</DialogTitle>
              <DialogDescription>Their past gate records are kept. This cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" size="md" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancel</Button>
              <Button variant="danger" size="md" loading={deleteBusy} onClick={() => { void confirmDelete() }}>Remove</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
