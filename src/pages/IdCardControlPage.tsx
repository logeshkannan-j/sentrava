import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BadgeCheck, IdCard, RefreshCw, RotateCcw, Search, ShieldAlert, ShieldCheck, ShieldX, UserCheck,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, getIdCardControl, setIdCardControl } from '../lib/api'
import type { IdCardControlRow, IdCardState } from '../lib/types'
import { cn, formatDateTime, statusTone, type Tone } from '../lib/utils'
import { PersonPhoto } from '../components/idcards/PersonPhoto'
import { usePhotoIndex, type PhotoIndex } from '../lib/id-cards'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiCard } from '../components/ui/kpi-card'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { ErrorList, FilterChip, TextAreaField, formInputClass, formLabelClass, useDebouncedValue } from '../components/workforce/shared'

type StateFilter = 'all' | IdCardState

const REJECTION_PRESETS = [
  'Identity documents could not be verified',
  'Medical fitness certificate expired or invalid',
  'Safety induction not completed for this project',
  'Photograph does not match the worker',
  'Duplicate or forged credential suspected',
]

function cardStateMeta(state: IdCardState): { tone: Tone; label: string } {
  if (state === 'Rejected') return { tone: 'critical', label: 'Rejected · gate blocked' }
  if (state === 'Approved') return { tone: 'gold', label: 'Approved' }
  if (state === 'Pending') return { tone: 'warning', label: 'Pending onboarding' }
  return { tone: 'success', label: 'Active · auto clearance' }
}

function workerStatusTone(status: string): Tone {
  return status === 'Inside' ? 'success' : status === 'Active' || status === 'Outside' ? 'info' : statusTone(status)
}

function RejectDialog({ card, onClose, onDone }: { card: IdCardControlRow; onClose: () => void; onDone: (card: IdCardControlRow) => void }) {
  const [reason, setReason] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (reason.trim().length < 3) { setIssues(['Add a rejection reason of at least 3 characters so the gate operator and the worker know why access is blocked.']); return }
    setSaving(true)
    setIssues([])
    try {
      const result = await setIdCardControl(card.workerId, { decision: 'reject', reason: reason.trim() })
      onDone(result.card)
    } catch (error) {
      setIssues(error instanceof ApiError && error.details.length ? error.details : [(error as Error).message])
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Reject ID card — {card.name}</DialogTitle>
            <DialogDescription>
              {card.code} · {card.trade || 'General operative'} · {card.contractor || 'Contractor not recorded'}. Rejecting takes effect immediately: the gate terminal will deny entry and exit and show this reason to the gate operator.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <TextAreaField label="Rejection reason" value={reason} onChange={setReason} rows={3} maxLength={300} required placeholder="Explain why this ID card is being rejected…" hint={`${reason.trim().length}/300 characters · shown to the gate operator and recorded in the audit trail.`} />
            <div>
              <span className={formLabelClass}>Common reasons — click to use</span>
              <div className="flex flex-wrap gap-1.5">
                {REJECTION_PRESETS.map((preset) => (
                  <button key={preset} type="button" onClick={() => setReason(preset)} className={cn('rounded-full border px-2.5 py-1 text-[10.5px] font-semibold transition-colors', reason === preset ? 'border-critical/40 bg-critical-soft text-critical' : 'border-line bg-surface-2/70 text-ink-2 hover:border-ink-3/40 hover:text-ink')}>
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="danger" size="sm" loading={saving} icon={<ShieldX size={13} />}>Reject ID card &amp; block gate access</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CardControlItem({ card, canControl, canDecide, busy, onApprove, onReject, onReset, photoIndex }: {
  card: IdCardControlRow
  photoIndex: PhotoIndex | undefined
  canControl: boolean
  canDecide: boolean
  busy: boolean
  onApprove: () => void
  onReject: () => void
  onReset: () => void
}) {
  const stateMeta = cardStateMeta(card.cardState)
  const pendingOnboarding = card.workerStatus !== 'Active' && card.workerStatus !== 'Inside' && card.workerStatus !== 'Outside'
  const disabled = !canDecide || busy
  return (
    <article className={cn('surface flex flex-col p-4', card.cardState === 'Rejected' && 'border-critical/35')} aria-label={`${card.name} · ${card.code}`}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <PersonPhoto type="worker" id={card.workerId} name={card.name} code={card.code} index={photoIndex} className="aspect-[4/5] w-12 shrink-0 border border-line" rounded="xl" />
        <div className="min-w-0 flex-1 basis-[180px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[13.5px] font-bold leading-tight text-ink">{card.name}</h3>
            <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-2">{card.code}</span>
          </div>
          <p className="mt-0.5 text-[11.5px] text-ink-2">{card.trade || 'General operative'} · {card.contractor || 'Contractor not recorded'}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={workerStatusTone(card.workerStatus)}>Worker status · {card.workerStatus}</Badge>
            {card.dueDate && <span className="text-[10.5px] text-ink-3">Induction date {card.dueDate}</span>}
          </div>
        </div>
        <Badge tone={stateMeta.tone} dot className="ml-auto">{stateMeta.label}</Badge>
      </div>

      <div className={cn('mt-3 rounded-xl border px-3 py-2.5 text-[11.5px] leading-relaxed',
        card.decision === 'rejected' ? 'border-critical/30 bg-critical-soft' : card.decision === 'approved' ? 'border-gold-bright/40 bg-gold-soft/60' : 'border-line-soft bg-surface-2/50')}>
        {card.decision === 'rejected' ? (
          <>
            <div className="flex items-start gap-1.5 font-bold text-critical"><ShieldAlert size={14} className="mt-0.5 shrink-0" />ID card rejected — gate access is blocked</div>
            <p className="mt-1 text-[12px] font-semibold text-ink">Reason: {card.reason || 'No reason recorded'}</p>
            <p className="mt-1 text-[10.5px] text-ink-3">Rejected by {card.decidedByName || card.decidedBy || 'Safety team'} · {card.decidedAt ? formatDateTime(card.decidedAt) : 'time not recorded'}</p>
          </>
        ) : card.decision === 'approved' ? (
          <>
            <div className="flex items-start gap-1.5 font-bold text-ink"><BadgeCheck size={14} className="mt-0.5 shrink-0 text-gold" />Manually approved</div>
            <p className="mt-1 text-[10.5px] text-ink-3">Approved by {card.decidedByName || card.decidedBy || 'Safety team'} · {card.decidedAt ? formatDateTime(card.decidedAt) : 'time not recorded'}. Gate clearance follows the worker status ({card.workerStatus}).</p>
          </>
        ) : (
          <>
            <div className="flex items-start gap-1.5 font-bold text-ink-2"><ShieldCheck size={14} className="mt-0.5 shrink-0" />Automatic clearance</div>
            <p className="mt-1 text-[10.5px] text-ink-3">
              {card.cardState === 'Pending'
                ? `No manual decision. The worker is still “${card.workerStatus}”, so the card cannot be approved or used at the gate until onboarding and induction clearance are complete.`
                : 'No manual decision. An active worker card works at the gate unless safety rejects it here.'}
            </p>
          </>
        )}
      </div>

      {canControl && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button variant="success" size="xs" icon={<BadgeCheck size={12} />} disabled={disabled || card.decision === 'approved' || pendingOnboarding}
            title={pendingOnboarding ? 'Worker has not completed onboarding and induction clearance yet.' : card.decision === 'approved' ? 'Card is already approved.' : !canDecide ? 'Select a specific project to control ID cards.' : undefined}
            onClick={onApprove}>Approve card</Button>
          <Button variant="danger" size="xs" icon={<ShieldX size={12} />} disabled={disabled || card.decision === 'rejected'}
            title={card.decision === 'rejected' ? 'Card is already rejected. Use Reset to automatic first if you need to change the decision.' : !canDecide ? 'Select a specific project to control ID cards.' : undefined}
            onClick={onReject}>Reject card…</Button>
          {card.decision !== 'auto' && (
            <Button variant="secondary" size="xs" icon={<RotateCcw size={12} />} disabled={disabled} title={!canDecide ? 'Select a specific project to control ID cards.' : undefined} onClick={onReset}>Reset to automatic</Button>
          )}
          {pendingOnboarding && card.decision !== 'rejected' && (
            <span className="w-full text-[10.5px] leading-relaxed text-ink-3">Approval unlocks once the worker is Active, Inside or Outside. You can still reject a pending card to stop it being used.</span>
          )}
        </div>
      )}
    </article>
  )
}

export function IdCardControlPage() {
  const { context, projectId, projects, setProjectId, navigate } = useApp()
  const queryClient = useQueryClient()
  const { data: photoIndex } = usePhotoIndex()
  const toast = useToast()
  const canView = Boolean(context?.canViewIdCardControl)
  const canControl = Boolean(context?.canControlIdCards)
  const needsProject = projectId === 'all'
  const canDecide = canControl && !needsProject
  const allowedTypes = context?.allowedTypes
  const canOpenIdCards = allowedTypes === '*' || (Array.isArray(allowedTypes) && allowedTypes.includes('worker'))

  const [search, setSearch] = useState('')
  const [stateFilter, setStateFilter] = useState<StateFilter>('all')
  const [rejecting, setRejecting] = useState<IdCardControlRow | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const debouncedSearch = useDebouncedValue(search.trim(), 250)

  const cardsQuery = useQuery({
    queryKey: ['id-card-control', projectId, debouncedSearch, stateFilter],
    queryFn: ({ signal }) => getIdCardControl({ q: debouncedSearch || undefined, status: stateFilter === 'all' ? undefined : stateFilter }, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const cards = useMemo(() => cardsQuery.data?.cards ?? [], [cardsQuery.data])
  const summary = cardsQuery.data?.summary ?? { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 }
  const eligible = summary.active + summary.approved
  const hasFilters = Boolean(search.trim()) || stateFilter !== 'all'

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['id-card-control'] })
    void queryClient.invalidateQueries({ queryKey: ['id-cards'] })
    void queryClient.invalidateQueries({ queryKey: ['gate'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  const decide = async (card: IdCardControlRow, decision: 'approve' | 'reset') => {
    if (busyId) return
    setBusyId(card.workerId)
    try {
      const result = await setIdCardControl(card.workerId, { decision })
      invalidate()
      if (decision === 'approve') {
        toast.success(`${result.card.name}'s ID card approved`, `${result.card.code} · gate clearance now follows the worker status (${result.card.workerStatus}).`)
      } else {
        toast.success(`${result.card.name}'s card reset to automatic clearance`, `${result.card.code} · ${result.card.cardState === 'Rejected' ? 'still rejected while the worker record is ' + result.card.workerStatus : 'the manual decision was removed'}.`)
      }
    } catch (error) {
      toast.error(decision === 'approve' ? 'Could not approve the ID card' : 'Could not reset the ID card', (error as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const onRejected = (card: IdCardControlRow) => {
    setRejecting(null)
    invalidate()
    toast.toast({ title: `${card.name}'s ID card rejected`, description: `${card.code} · gate terminal will deny access — ${card.reason}`, variant: 'warning' })
  }

  if (!canView) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Workforce & HR · ID Card Control" title="ID Card Control" description="Approve, reject or reset worker ID cards with gate-level enforcement." />
        <div className="surface">
          <EmptyState icon={<ShieldAlert size={22} />} title="ID card control restricted" description="Your role does not include access to the ID card control register. Administrators, the safety team, the HR / workforce manager and gate operators can view it." action={<Button variant="secondary" size="sm" onClick={() => navigate('dashboard')}>Back to dashboard</Button>} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Workforce & HR · ID Card Control"
        title="ID Card Control"
        description="Approve, reject or reset worker ID cards. A rejected card is enforced immediately at the Gate Terminal: entry and exit are denied and the rejection reason is shown to the gate operator."
        actions={
          <>
            {canOpenIdCards && <Button variant="secondary" size="sm" icon={<IdCard size={13} />} onClick={() => navigate('id-cards')}>Digital ID cards</Button>}
            {context?.canUseGate && <Button variant="secondary" size="sm" icon={<ShieldCheck size={13} />} onClick={() => navigate('gate-terminal')}>Gate Terminal</Button>}
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={cardsQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void cardsQuery.refetch() }}>Refresh</Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Worker ID cards" value={summary.total} icon={<IdCard size={16} />} tone="gold" hint={`${summary.active} auto-active · ${summary.approved} approved`} loading={cardsQuery.isLoading && !cardsQuery.data} />
        <KpiCard label="Eligible at gate" value={eligible} icon={<UserCheck size={16} />} tone="success" hint="Active or approved for their worker status" loading={cardsQuery.isLoading && !cardsQuery.data} />
        <KpiCard label="Pending onboarding" value={summary.pending} icon={<ShieldCheck size={16} />} tone="warning" hint="Not yet cleared for a card" loading={cardsQuery.isLoading && !cardsQuery.data} />
        <KpiCard label="Rejected" value={summary.rejected} icon={<ShieldX size={16} />} tone="critical" hint="Blocked at the gate terminal" loading={cardsQuery.isLoading && !cardsQuery.data} />
      </div>

      {canControl && needsProject && (
        <InlineAlert tone="warning" title="Portfolio scope is read-only">
          Pick a project to approve, reject or reset ID cards.
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.slice(0, 4).map((project) => (
              <Button key={project.id} size="xs" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}
      {!canControl && (
        <InlineAlert tone="info" title="Read-only card register">
          Your role can review ID card states and rejection reasons. Only administrators and the safety team (Safety Manager, Safety Officer) can approve, reject or reset ID cards. Rejections are enforced by the gate terminal as soon as they are saved.
        </InlineAlert>
      )}
      {canControl && !needsProject && (
        <InlineAlert tone="info" title="How control decisions are enforced">
          <span className="font-semibold">Reject</span> blocks the worker at every gate and records your reason with your name and timestamp. <span className="font-semibold">Approve</span> records a manual approval — the worker still needs an Active, Inside or Outside status to pass the gate. <span className="font-semibold">Reset</span> removes the manual decision and returns the card to automatic clearance.
        </InlineAlert>
      )}

      <div className="surface space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active={stateFilter === 'all'} onClick={() => setStateFilter('all')} count={summary.total}>All cards</FilterChip>
          <FilterChip active={stateFilter === 'Rejected'} onClick={() => setStateFilter('Rejected')} count={summary.rejected}>Rejected</FilterChip>
          <FilterChip active={stateFilter === 'Pending'} onClick={() => setStateFilter('Pending')} count={summary.pending}>Pending onboarding</FilterChip>
          <FilterChip active={stateFilter === 'Active'} onClick={() => setStateFilter('Active')} count={summary.active}>Auto-active</FilterChip>
          <FilterChip active={stateFilter === 'Approved'} onClick={() => setStateFilter('Approved')} count={summary.approved}>Approved</FilterChip>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="relative block min-w-0 flex-1 basis-64">
            <span className={cn(formLabelClass, 'sr-only')}>Search ID card register</span>
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search a worker or scan their card…" className={cn(formInputClass, 'h-9 w-full py-0 pl-8 pr-8 text-[12.5px]')} aria-label="Search ID card register" />
            {search && <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search">Clear</button>}
          </label>
          <Button variant="secondary" size="sm" className="h-9" disabled={!hasFilters} onClick={() => { setSearch(''); setStateFilter('all') }}>Clear filters</Button>
        </div>
        <div className="text-[11px] text-ink-3">Showing <span className="font-bold text-ink-2">{cards.length}</span> of <span className="font-bold text-ink-2">{summary.total}</span> worker ID cards</div>
      </div>

      {cardsQuery.isLoading && !cardsQuery.data ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="surface p-4">
              <div className="flex gap-3"><Skeleton className="size-14 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-52" /><Skeleton className="h-3 w-32" /></div></div>
              <Skeleton className="mt-4 h-16 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : cardsQuery.isError && !cardsQuery.data ? (
        <div className="surface"><ErrorState message={(cardsQuery.error as Error).message} onRetry={() => { void cardsQuery.refetch() }} /></div>
      ) : cards.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={<IdCard size={22} />}
            title="No worker ID cards match these filters"
            description={hasFilters ? 'Try a different status filter or search term.' : 'Worker records registered for this project will appear here for ID card control.'}
            action={hasFilters ? <Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStateFilter('all') }}>Clear filters</Button> : undefined}
          />
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {cards.map((card) => (
            <CardControlItem
              key={card.workerId}
              card={card}
              photoIndex={photoIndex}
              canControl={canControl}
              canDecide={canDecide && busyId !== card.workerId}
              busy={busyId === card.workerId}
              onApprove={() => { void decide(card, 'approve') }}
              onReject={() => setRejecting(card)}
              onReset={() => { void decide(card, 'reset') }}
            />
          ))}
        </div>
      )}

      {rejecting && <RejectDialog card={rejecting} onClose={() => setRejecting(null)} onDone={onRejected} />}
    </div>
  )
}
