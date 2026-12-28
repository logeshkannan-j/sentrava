import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarCheck, LocateFixed, MapPin, Pencil, Plus, Trash2, Users } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, createSecurityGate, createShiftAssignment, deleteShiftAssignment, getGateAttendance, getRecords, getSecurityGates, getShiftAssignments, getShiftConfig, updateSecurityGate, updateShiftConfig } from '../lib/api'
import { getCurrentGpsReading } from '../lib/gate-location'
import type { SecurityGate, SecurityGateInput, SecurityShiftConfig, WorkShift } from '../lib/types'
import { formatDate, formatTime, todayISO } from '../lib/utils'
import { Badge, Button, PageHeader, Panel, RefreshButton } from '../components/ui/primitives'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { SegmentedControl } from '../components/ui/tabs'
import { EmptyState, ErrorState, InlineAlert } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { ErrorList, SelectField, TextField, formInputClass, formLabelClass } from '../components/workforce/shared'
import { CodeTag, ProjectScopeNotice, RowsSkeleton } from '../components/workforce/list'

interface GateFormState {
  name: string
  area: string
  lat: string
  lng: string
  radiusM: string
  active: boolean
}

const emptyForm = (): GateFormState => ({ name: '', area: '', lat: '', lng: '', radiusM: '200', active: true })

const formFromGate = (gate: SecurityGate): GateFormState => ({
  name: gate.name, area: gate.area, lat: String(gate.lat), lng: String(gate.lng),
  radiusM: String(gate.radiusM), active: gate.active,
})

const formatCoordinate = (value: number) => value.toFixed(6)

function GateFormDialog({ editing, onClose, onSaved }: {
  editing: SecurityGate | null
  onClose: () => void
  onSaved: (gate: SecurityGate, created: boolean) => void
}) {
  const toast = useToast()
  const [form, setForm] = useState<GateFormState>(() => (editing ? formFromGate(editing) : emptyForm()))
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [locating, setLocating] = useState(false)
  const [locationNote, setLocationNote] = useState('')
  const set = <K extends keyof GateFormState>(key: K, value: GateFormState[K]) => setForm((current) => ({ ...current, [key]: value }))

  const fillFromMyLocation = async () => {
    setLocating(true)
    setLocationNote('')
    try {
      const reading = await getCurrentGpsReading()
      setForm((current) => ({ ...current, lat: reading.lat.toFixed(6), lng: reading.lng.toFixed(6) }))
      setLocationNote(`This phone is at ±${Math.round(reading.accuracyM)} m accuracy. Stand at the gate point, then save.`)
    } catch (error) {
      setLocationNote((error as Error).message)
    } finally {
      setLocating(false)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    const radius = Number(form.radiusM)
    const lat = Number(form.lat)
    const lng = Number(form.lng)
    const clientIssues: string[] = []
    if (form.name.trim().length < 2) clientIssues.push('Enter the gate name (at least 2 characters).')
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) clientIssues.push('Enter a latitude between -90 and 90, or use “Use my location”.')
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) clientIssues.push('Enter a longitude between -180 and 180, or use “Use my location”.')
    if (!Number.isInteger(radius) || radius < 10 || radius > 700) clientIssues.push('Radius must be a whole number between 10 and 700 metres.')
    if (clientIssues.length) { setIssues(clientIssues); return }
    const payload: SecurityGateInput = {
      name: form.name.trim(), area: form.area.trim(), lat, lng, radiusM: radius, active: form.active,
    }
    setSaving(true)
    setIssues([])
    try {
      const result = editing ? await updateSecurityGate(editing.id, payload) : await createSecurityGate(payload)
      toast.success(editing ? 'Gate updated.' : 'Gate added.')
      onSaved(result.gate, !editing)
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
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add a gate'}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label="Gate name" value={form.name} onChange={(value) => set('name', value)} required maxLength={80} placeholder="Main Gate" autoComplete="off" />
              <TextField label="Area" value={form.area} onChange={(value) => set('area', value)} maxLength={120} placeholder="North side, near car park" autoComplete="off" />
            </div>
            <div className="space-y-2 rounded-xl border border-line-soft p-3.5">
              <p className="text-ui font-semibold text-ink">Gate point (GPS)</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block min-w-0">
                  <span className={formLabelClass}>Latitude<span className="ml-0.5 text-critical">*</span></span>
                  <input type="number" step="any" inputMode="decimal" value={form.lat} onChange={(event) => set('lat', event.target.value)} placeholder="13.082680" className={`${formInputClass} h-12 w-full py-0 font-mono`} aria-label="Latitude" />
                </label>
                <label className="block min-w-0">
                  <span className={formLabelClass}>Longitude<span className="ml-0.5 text-critical">*</span></span>
                  <input type="number" step="any" inputMode="decimal" value={form.lng} onChange={(event) => set('lng', event.target.value)} placeholder="80.270721" className={`${formInputClass} h-12 w-full py-0 font-mono`} aria-label="Longitude" />
                </label>
              </div>
              <Button type="button" variant="secondary" size="lg" icon={<LocateFixed size={18} />} loading={locating} onClick={() => void fillFromMyLocation()} className="h-12 w-full sm:w-auto">
                Use my location
              </Button>
              {locationNote && <p className="text-label leading-snug text-ink-2" role="status">{locationNote}</p>}
              <p className="text-meta leading-snug text-ink-3">Stand at the gate and tap “Use my location”, or paste the coordinates. Large values of ±accuracy are common indoors — set the point outdoors where the phone can lock GPS.</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0">
                <span className={formLabelClass}>Allowed radius (metres)<span className="ml-0.5 text-critical">*</span></span>
                <input type="number" min={10} max={700} step={10} inputMode="numeric" value={form.radiusM} onChange={(event) => set('radiusM', event.target.value)} className={`${formInputClass} h-12 w-full py-0`} aria-label="Allowed radius in metres" />
                <span className="mt-1 block text-meta text-ink-3">Default 200 m. Scans further than this from the gate point are refused.</span>
              </label>
              <SelectField label="Status" value={form.active ? 'active' : 'inactive'} onChange={(value) => set('active', value === 'active')}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </SelectField>
            </div>
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" size="lg" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" size="lg" loading={saving} className="max-sm:h-12 max-sm:flex-1">{editing ? 'Save gate' : 'Add gate'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Who was marked present for one date + shift, from gate IN scans. Day and Night are kept separate. */
function AttendancePanel() {
  const { projectId } = useApp()
  const [date, setDate] = useState(todayISO())
  const [shift, setShift] = useState<WorkShift>('Day')
  const attendanceQuery = useQuery({
    queryKey: ['gate-attendance', projectId, date, shift],
    queryFn: ({ signal }) => getGateAttendance(date, shift, signal),
  })
  const data = attendanceQuery.data
  const counts = data?.counts

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block min-w-0 sm:w-52">
          <span className={formLabelClass}>Attendance date</span>
          <input type="date" value={date} onChange={(event) => setDate(event.target.value || todayISO())} className={`${formInputClass} h-12 w-full py-0`} aria-label="Attendance date" />
        </label>
        <SegmentedControl<WorkShift>
          size="lg"
          value={shift}
          onChange={setShift}
          className="w-full sm:w-auto [&>button]:flex-1 [&>button]:justify-center"
          options={[{ value: 'Day', label: 'Day shift' }, { value: 'Night', label: 'Night shift' }]}
        />
      </div>
      <p className="text-label leading-snug text-ink-3">
        {data ? <>Day {data.config.day.start}–{data.config.day.end} · Night {data.config.night.start}–{data.config.night.end}. Night attendance belongs to the date the shift started.</> : 'Day and night shifts are shown separately; night attendance belongs to its start date.'}
      </p>
      {attendanceQuery.isLoading ? (
        <RowsSkeleton rows={4} />
      ) : attendanceQuery.isError || !data || !counts ? (
        <ErrorState message={(attendanceQuery.error as Error)?.message ?? 'Attendance could not be loaded.'} onRetry={() => { void attendanceQuery.refetch() }} />
      ) : (
        <Panel title={`${shift} shift · ${formatDate(data.date)}`} count={counts.present} flush>
          <div className="flex flex-wrap gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
            {[
              ['Present', counts.present], ['On site now', counts.insideNow], ['Male', counts.male], ['Female', counts.female],
              ['In-house', counts.inHouse], ['Contractor', counts.contractor], ['Rostered', data.assignedCount],
            ].map(([label, value]) => (
              <span key={label} className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-label font-semibold text-ink-2">
                {label} <span className="tabular text-ink">{value}</span>
              </span>
            ))}
          </div>
          {data.present.length === 0 ? (
            <EmptyState icon={<Users size={22} strokeWidth={1.7} />} title="Nobody marked present yet" description="Workers marked IN at the gate terminal for this shift will be listed here." />
          ) : (
            <ul className="divide-y divide-line-soft">
              {data.present.map((entry) => (
                <li key={entry.code} className="flex min-h-14 items-center gap-3 px-4 py-3 sm:px-5">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-words text-ui font-semibold text-ink">{entry.name}</span>
                      <CodeTag>{entry.code}</CodeTag>
                      {entry.manual && <Badge tone="warning">Manual</Badge>}
                    </span>
                    <span className="mt-0.5 block truncate text-label text-ink-3">
                      {[entry.trade || null, entry.owner || null, `in ${entry.firstInAt ? formatTime(entry.firstInAt) : ''}`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <Badge tone={entry.insideNow ? 'success' : 'neutral'} dot>{entry.insideNow ? 'On site' : 'Left'}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  )
}

/** Shift timings (Admin) and the weekly per-worker roster (Admin/HR/Safety). */
function RosterPanel({ canManageRoster, canManageTimes }: { canManageRoster: boolean; canManageTimes: boolean }) {
  const { projectId } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [workerId, setWorkerId] = useState('')
  const [shift, setShift] = useState<WorkShift>('Day')
  const [effectiveFrom, setEffectiveFrom] = useState(todayISO())
  const [times, setTimes] = useState<SecurityShiftConfig>({ day: { start: '08:00', end: '20:00' }, night: { start: '20:00', end: '08:00' } })

  const workersQuery = useQuery({
    queryKey: ['records', projectId, 'security-roster', 'worker'],
    queryFn: ({ signal }) => getRecords({ types: ['worker'], limit: 100, sort: 'name' }, signal),
  })
  const workers = useMemo(() => workersQuery.data?.records ?? [], [workersQuery.data])
  const assignmentsQuery = useQuery({
    queryKey: ['shift-assignments', projectId],
    queryFn: ({ signal }) => getShiftAssignments(signal),
  })
  const configQuery = useQuery({
    queryKey: ['shift-config', projectId],
    queryFn: ({ signal }) => getShiftConfig(signal),
  })
  useEffect(() => {
    if (configQuery.data) setTimes(configQuery.data.config)
  }, [configQuery.data])

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['shift-assignments'] })
    void queryClient.invalidateQueries({ queryKey: ['gate-attendance'] })
    void queryClient.invalidateQueries({ queryKey: ['gate'] })
  }
  const assignMutation = useMutation({
    mutationFn: () => createShiftAssignment({ workerId, shift, effectiveFrom }),
    onSuccess: () => { toast.success('Shift assigned.'); invalidate() },
    onError: (error) => toast.error('Shift was not assigned', (error as Error).message),
  })
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteShiftAssignment(id),
    onSuccess: () => { toast.success('Assignment removed.'); invalidate() },
    onError: (error) => toast.error('Assignment was not removed', (error as Error).message),
  })
  const timesMutation = useMutation({
    mutationFn: () => updateShiftConfig(times),
    onSuccess: () => { toast.success('Shift timings saved.'); void queryClient.invalidateQueries({ queryKey: ['shift-config'] }); void queryClient.invalidateQueries({ queryKey: ['gate-attendance'] }) },
    onError: (error) => toast.error('Timings were not saved', (error as Error).message),
  })

  const setTime = (section: 'day' | 'night', field: 'start' | 'end', value: string) =>
    setTimes((current) => ({ ...current, [section]: { ...current[section], [field]: value } }))

  return (
    <div className="space-y-5">
      {canManageRoster && (
        <Panel title="Assign a shift">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SelectField label="Worker" value={workerId} onChange={setWorkerId}>
              <option value="">Choose worker</option>
              {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name} ({worker.code})</option>)}
            </SelectField>
            <SelectField label="Shift" value={shift} onChange={(value) => setShift(value === 'Night' ? 'Night' : 'Day')}>
              <option value="Day">Day</option>
              <option value="Night">Night</option>
            </SelectField>
            <label className="block min-w-0">
              <span className={formLabelClass}>From date<span className="ml-0.5 text-critical">*</span></span>
              <input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} className={`${formInputClass} h-12 w-full py-0`} aria-label="Assignment starts from" />
            </label>
          </div>
          <p className="mt-2 text-label leading-snug text-ink-3">The assignment runs from this date until a later assignment replaces it — set a new one each week when shifts rotate. Workers without an assignment use the shift on their worker record.</p>
          <Button
            type="button" variant="primary" size="lg" className="mt-3 h-12 w-full sm:w-auto"
            loading={assignMutation.isPending} disabled={!workerId || !effectiveFrom}
            onClick={() => assignMutation.mutate()}
          >
            Assign shift
          </Button>
        </Panel>
      )}

      <Panel title="Current assignments" count={assignmentsQuery.data?.assignments.length} flush>
        {assignmentsQuery.isLoading ? (
          <RowsSkeleton rows={3} />
        ) : assignmentsQuery.isError ? (
          <div className="p-4"><ErrorState compact message={(assignmentsQuery.error as Error).message} onRetry={() => { void assignmentsQuery.refetch() }} /></div>
        ) : (assignmentsQuery.data?.assignments.length ?? 0) === 0 ? (
          <EmptyState icon={<CalendarCheck size={22} strokeWidth={1.7} />} title="No roster assignments yet" description="Everyone follows the shift on their worker record until assignments are added here." />
        ) : (
          <ul className="divide-y divide-line-soft">
            {assignmentsQuery.data!.assignments.map((assignment) => (
              <li key={assignment.id} className="flex min-h-14 items-center gap-3 px-4 py-3 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-words text-ui font-semibold text-ink">{assignment.workerName || assignment.workerCode}</span>
                    <Badge tone={assignment.shift === 'Night' ? 'info' : 'success'}>{assignment.shift}</Badge>
                  </span>
                  <span className="mt-0.5 block truncate text-label text-ink-3">
                    {[assignment.workerCode, `from ${formatDate(assignment.effectiveFrom)}`, assignment.effectiveTo ? `to ${formatDate(assignment.effectiveTo)}` : 'ongoing'].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {canManageRoster && (
                  <Button type="button" variant="secondary" size="sm" icon={<Trash2 size={14} />} loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate(assignment.id)}>Remove</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {canManageTimes && (
        <Panel title="Shift timings">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              ['day', 'start', 'Day start'], ['day', 'end', 'Day end'], ['night', 'start', 'Night start'], ['night', 'end', 'Night end'],
            ] as const).map(([section, field, label]) => (
              <label key={`${section}-${field}`} className="block min-w-0">
                <span className={formLabelClass}>{label}</span>
                <input type="time" value={times[section][field]} onChange={(event) => setTime(section, field, event.target.value)} className={`${formInputClass} h-12 w-full py-0`} aria-label={label} />
              </label>
            ))}
          </div>
          <p className="mt-2 text-label leading-snug text-ink-3">Defaults: Day 08:00–20:00, Night 20:00–08:00. A night scan after midnight is counted on the date the shift started.</p>
          <Button type="button" variant="primary" size="lg" className="mt-3 h-12 w-full sm:w-auto" loading={timesMutation.isPending} onClick={() => timesMutation.mutate()}>
            Save timings
          </Button>
        </Panel>
      )}
    </div>
  )
}

export function SecurityGatePage() {
  const { projectId, projects, setProjectId, context } = useApp()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<SecurityGate | null | undefined>(undefined)
  const [tab, setTab] = useState<'gates' | 'attendance' | 'roster'>('gates')
  const canManage = Boolean(context?.isAdmin)
  const canManageRoster = Boolean(context?.isAdmin || ['workforce_admin', 'safety_manager', 'safety_officer'].includes(context?.role ?? ''))
  const readOnlyScope = projectId === 'all'

  const gatesQuery = useQuery({
    queryKey: ['security-gates', projectId],
    enabled: !readOnlyScope,
    queryFn: ({ signal }) => getSecurityGates(signal),
  })
  const gates = gatesQuery.data?.gates ?? []

  const saved = () => {
    setEditing(undefined)
    void queryClient.invalidateQueries({ queryKey: ['security-gates'] })
    void queryClient.invalidateQueries({ queryKey: ['gate'] })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security Gate"
        actions={<>
          <RefreshButton onClick={() => { void gatesQuery.refetch() }} busy={gatesQuery.isFetching} />
          {canManage && !readOnlyScope && tab === 'gates' && (
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing(null)}>Add gate</Button>
          )}
        </>}
      />

      <p className="max-w-3xl text-ui leading-relaxed text-ink-2">
        Each gate is a GPS point with an allowed radius around it. The gate terminal checks every scan on the server:
        only readings taken within the radius, fresher than 2 minutes and accurate to 75 m or better are let through.
      </p>

      {!readOnlyScope && (
        <SegmentedControl<'gates' | 'attendance' | 'roster'>
          size="lg"
          value={tab}
          onChange={setTab}
          className="w-full sm:w-auto [&>button]:flex-1 [&>button]:justify-center"
          options={[{ value: 'gates', label: 'Gates' }, { value: 'attendance', label: 'Attendance' }, { value: 'roster', label: 'Roster & shifts' }]}
        />
      )}

      {tab === 'attendance' && !readOnlyScope ? (
        <AttendancePanel />
      ) : tab === 'roster' && !readOnlyScope ? (
        <RosterPanel canManageRoster={canManageRoster} canManageTimes={canManage} />
      ) : readOnlyScope ? (
        <ProjectScopeNotice title="Choose the project whose gates you are setting up" projects={projects} onPick={setProjectId} limit={projects.length} />
      ) : gatesQuery.isLoading ? (
        <RowsSkeleton rows={3} />
      ) : gatesQuery.isError ? (
        <ErrorState message={(gatesQuery.error as Error).message} onRetry={() => { void gatesQuery.refetch() }} />
      ) : (
        <Panel title="Gates" count={gates.length} flush>
          {gates.length === 0 ? (
            <EmptyState
              icon={<MapPin size={22} strokeWidth={1.7} />}
              title="No gates set up yet"
              description={canManage ? 'Add the first gate with its GPS point. Until a gate has a point, scanning at it is not location-checked.' : 'An administrator adds gates here. Until then, scanning is not location-checked.'}
            />
          ) : (
            <ul className="divide-y divide-line-soft">
              {gates.map((gate) => (
                <li key={gate.id} className="flex min-h-14 items-center gap-3 px-4 py-3 sm:px-5">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-words text-ui font-semibold text-ink">{gate.name}</span>
                      <Badge tone={gate.active ? 'success' : 'neutral'} dot>{gate.active ? 'Active' : 'Inactive'}</Badge>
                    </span>
                    <span className="mt-0.5 block truncate text-label text-ink-3">
                      {[gate.area || null, `${formatCoordinate(gate.lat)}, ${formatCoordinate(gate.lng)}`, `radius ${gate.radiusM} m`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {canManage && (
                    <Button type="button" variant="secondary" size="sm" icon={<Pencil size={14} />} onClick={() => setEditing(gate)}>Edit</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canManage && gates.length === 0 && (
            <div className="border-t border-line-soft p-4">
              <Button variant="primary" size="lg" icon={<Plus size={17} />} className="h-12 w-full sm:w-auto" onClick={() => setEditing(null)}>Add the first gate</Button>
            </div>
          )}
        </Panel>
      )}

      {!canManage && !readOnlyScope && tab === 'gates' && (
        <InlineAlert tone="info">Only administrators can add or change gates. The gate terminal uses the active gates to check scanning location.</InlineAlert>
      )}

      {editing !== undefined && (
        <GateFormDialog editing={editing} onClose={() => setEditing(undefined)} onSaved={saved} />
      )}
    </div>
  )
}
