import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Hourglass, IdCard, RotateCcw, ShieldCheck, ShieldX, UserPlus } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, getIdCardControl, setIdCardControl } from '../lib/api'
import { usePhotoIndex, type PhotoIndex } from '../lib/id-cards'
import type { IdCardControlRow } from '../lib/types'
import { cn, formatDate, formatDateTime, type Tone } from '../lib/utils'
import { PersonPhoto } from '../components/idcards/PersonPhoto'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuItem } from '../components/ui/menu'
import { Badge, Button, PageHeader, RefreshButton } from '../components/ui/primitives'
import { EmptyState, ErrorState } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { ErrorList, TextAreaField } from '../components/workforce/shared'
import { CodeTag, ProjectScopeNotice, RegisterPanel, RowMenu, RowsSkeleton, SearchField } from '../components/workforce/list'

/** What the figures filter by: cards that work at the gate, cards waiting on the worker, cards the safety team stopped. */
type Group = 'all' | 'cleared' | 'pending' | 'rejected'

/** Figures and the search box appear once there are enough cards to need them. */
const MANY_CARDS = 6

const REJECTION_PRESETS = [
  'Identity documents could not be verified',
  'Medical fitness certificate expired or invalid',
  'Safety induction not completed for this project',
  'Photograph does not match the worker',
  'Duplicate or forged credential suspected',
]

const groupOf = (card: IdCardControlRow): Exclude<Group, 'all'> => (card.cardState === 'Rejected' ? 'rejected' : card.cardState === 'Pending' ? 'pending' : 'cleared')

/** A worker whose own status lets a card work at the gate. Only such a card can be approved by hand. */
const workerCleared = (card: IdCardControlRow) => card.workerStatus === 'Active' || card.workerStatus === 'Inside' || card.workerStatus === 'Outside'

/** The one badge of a card. A card that waits on its worker shows what the worker is waiting for. */
function cardBadge(card: IdCardControlRow): { tone: Tone; label: string } {
  if (card.cardState === 'Rejected') return { tone: 'critical', label: 'Rejected' }
  if (card.cardState === 'Approved') return { tone: 'success', label: 'Approved' }
  if (card.cardState === 'Pending') return { tone: 'warning', label: card.workerStatus }
  return { tone: 'success', label: 'Cleared' }
}

function RejectDialog({ card, onClose, onDone }: { card: IdCardControlRow; onClose: () => void; onDone: (card: IdCardControlRow) => void }) {
  const [reason, setReason] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (reason.trim().length < 3) { setIssues(['Give a reason of at least 3 characters.']); return }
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
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Reject ID card for {card.name}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <TextAreaField label="Reason" value={reason} onChange={setReason} rows={3} maxLength={300} hint="The gate operator sees this when the card is scanned." />
            <select className="field h-10 min-h-0 cursor-pointer py-0 text-ui" value="" onChange={(event) => { if (event.target.value) setReason(event.target.value) }} aria-label="Use a common reason">
              <option value="">Use a common reason</option>
              {REJECTION_PRESETS.map((preset) => <option key={preset} value={preset}>{preset}</option>)}
            </select>
            <ErrorList issues={issues} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="danger" loading={saving}>Reject card</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CardControlRow({ card, photoIndex, canDecide, busy, waiting, onOpen, onApprove, onReject, onReset }: {
  card: IdCardControlRow
  photoIndex: PhotoIndex | undefined
  /** This person may change cards, and one project is chosen. */
  canDecide: boolean
  /** This card's decision is being saved. */
  busy: boolean
  /** Another card's decision is being saved. */
  waiting: boolean
  /** Opens the worker's record; left out for people who may not open worker records. */
  onOpen?: () => void
  onApprove: () => void
  onReject: () => void
  onReset: () => void
}) {
  const badge = cardBadge(card)
  const rejected = card.decision === 'rejected'
  const decidedBy = card.decidedByName || card.decidedBy
  const stamp = card.decision === 'auto' ? '' : [decidedBy, card.decidedAt ? formatDateTime(card.decidedAt) : ''].filter(Boolean).join(', ')
  const canApprove = card.decision !== 'approved' && workerCleared(card)
  const canResetFromMenu = card.decision === 'approved'
  const disabled = busy || waiting
  const nameClass = 'text-left text-ui font-semibold leading-snug text-ink'
  return (
    <li
      aria-label={`${card.name}, ${card.code}`}
      className={cn(
        'relative grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-3.5 sm:px-5 lg:items-center lg:gap-x-5',
        canDecide ? 'lg:grid-cols-[2.5rem_minmax(0,1.3fr)_minmax(0,1.7fr)_9.5rem]' : 'lg:grid-cols-[2.5rem_minmax(0,1.3fr)_minmax(0,1.7fr)]',
        onOpen && 'transition-colors hover:bg-surface-2',
      )}
    >
      {card.cardState === 'Rejected' && <span className="hazard-stripe absolute inset-y-0 left-0 w-1" aria-hidden="true" />}
      <PersonPhoto type="worker" id={card.workerId} name={card.name} code={card.code} index={photoIndex} className="aspect-[4/5] w-10 shrink-0 border border-line" rounded="lg" />

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {onOpen
            ? <button type="button" onClick={onOpen} className={cn(nameClass, 'rounded-sm after:absolute after:inset-0')}>{card.name}</button>
            : <span className={nameClass}>{card.name}</span>}
          <CodeTag>{card.code}</CodeTag>
        </div>
        <p className="mt-0.5 truncate text-label text-ink-2">{[card.trade || 'General operative', card.contractor].filter(Boolean).join(', ')}</p>
      </div>

      <div className="col-start-2 min-w-0 lg:col-start-auto">
        <Badge tone={badge.tone} dot>{badge.label}</Badge>
        {rejected && card.reason && <p className="mt-1 text-ui leading-snug text-ink">{card.reason}</p>}
        {stamp && <p className="mt-0.5 text-meta text-ink-3">{rejected ? 'Rejected' : 'Approved'} by {stamp}</p>}
        {card.cardState === 'Pending' && card.dueDate && <p className="mt-0.5 text-meta text-ink-3">Induction {formatDate(card.dueDate)}</p>}
      </div>

      {canDecide && (
        <div className="relative z-[1] col-start-2 flex items-center gap-1 lg:col-start-auto lg:justify-end">
          {rejected
            ? <Button variant="secondary" size="sm" className="h-10 lg:h-9" icon={<RotateCcw size={15} />} loading={busy} disabled={disabled} onClick={onReset} aria-label={`Reset the decision for ${card.name}`}>Reset</Button>
            : <Button variant="secondary" size="sm" className="h-10 lg:h-9" disabled={disabled} onClick={onReject} aria-label={`Reject the card of ${card.name}`}>Reject</Button>}
          {canApprove || canResetFromMenu ? (
            <RowMenu label={`More for ${card.name}`}>
              {canApprove && <DropdownMenuItem disabled={disabled} onSelect={onApprove}><BadgeCheck size={16} className="text-ink-3" />Approve</DropdownMenuItem>}
              {canResetFromMenu && <DropdownMenuItem disabled={disabled} onSelect={onReset}><RotateCcw size={16} className="text-ink-3" />Reset</DropdownMenuItem>}
            </RowMenu>
          ) : <span className="size-10 shrink-0" aria-hidden="true" />}
        </div>
      )}
    </li>
  )
}

export function IdCardControlPage() {
  const { context, projectId, projects, setProjectId, navigate, openRecord } = useApp()
  const queryClient = useQueryClient()
  const { data: photoIndex } = usePhotoIndex()
  const toast = useToast()
  const canView = Boolean(context?.canViewIdCardControl)
  const canControl = Boolean(context?.canControlIdCards)
  const needsProject = projectId === 'all'
  const canDecide = canControl && !needsProject
  const allowedTypes = context?.allowedTypes
  const canOpenWorkers = allowedTypes === '*' || (Array.isArray(allowedTypes) && allowedTypes.includes('worker'))
  const createTypes = context?.createTypes
  const canRegister = createTypes === '*' || (Array.isArray(createTypes) && createTypes.includes('worker'))

  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<Group>('all')
  const [rejecting, setRejecting] = useState<IdCardControlRow | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // One request for every card of the project; the figures and the search narrow it in the browser.
  const cardsQuery = useQuery({
    queryKey: ['id-card-control', projectId],
    queryFn: ({ signal }) => getIdCardControl({}, signal),
    enabled: canView,
    placeholderData: (previous) => previous,
  })

  const cards = useMemo(() => cardsQuery.data?.cards ?? [], [cardsQuery.data])
  const summary = cardsQuery.data?.summary ?? { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 }
  const many = summary.total >= MANY_CARDS
  const activeGroup: Group = many ? group : 'all'
  const text = many ? search.trim().toLowerCase() : ''
  const shown = useMemo(() => cards.filter((card) => {
    if (activeGroup !== 'all' && groupOf(card) !== activeGroup) return false
    if (text && !`${card.name} ${card.code} ${card.trade} ${card.contractor} ${card.workerStatus}`.toLowerCase().includes(text)) return false
    return true
  }), [cards, activeGroup, text])
  const showAll = () => { setSearch(''); setGroup('all') }
  const toggleGroup = (value: Exclude<Group, 'all'>) => setGroup((current) => (current === value ? 'all' : value))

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
      toast.success(decision === 'approve' ? `${result.card.name}’s card approved` : `Decision removed for ${result.card.name}`)
    } catch (error) {
      toast.error(decision === 'approve' ? 'The card was not approved' : 'The card was not reset', (error as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const onRejected = (card: IdCardControlRow) => {
    setRejecting(null)
    invalidate()
    toast.toast({ title: `${card.name}’s card rejected`, description: `The gate now refuses ${card.code}.`, variant: 'warning' })
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="ID card control" />
        <div className="surface">
          <EmptyState icon={<IdCard size={22} strokeWidth={1.7} />} title="You can’t open ID card control" description="Ask an administrator for access." />
        </div>
      </div>
    )
  }

  const loading = cardsQuery.isLoading && !cardsQuery.data
  const failed = cardsQuery.isError && !cardsQuery.data
  const blank = !loading && !failed && summary.total === 0

  const figure = (id: Exclude<Group, 'all'>, label: string, value: number, tone: Tone, icon: KpiItem['icon'], hint?: string): KpiItem => ({
    id, label, value, tone, icon, hint, onClick: () => toggleGroup(id), active: activeGroup === id, actionLabel: `${label}, ${value}. Show only these cards`,
  })
  const figures: KpiItem[] = many ? [
    figure('cleared', 'Cleared for site', summary.active + summary.approved, 'success', ShieldCheck, `of ${summary.total} cards`),
    figure('pending', 'Not cleared yet', summary.pending, 'warning', Hourglass),
    figure('rejected', 'Rejected', summary.rejected, 'critical', ShieldX),
  ] : []

  return (
    <div className="space-y-6">
      <PageHeader title="ID card control" actions={blank ? undefined : <RefreshButton onClick={() => { void cardsQuery.refetch() }} busy={cardsQuery.isFetching} />} />

      {canControl && needsProject && !blank && <ProjectScopeNotice title="Choose a project to approve or reject cards" projects={projects} onPick={setProjectId} />}

      <KpiStrip items={figures} columns={3} hideWhenEmpty label="ID card figures. Press a figure to show only those cards." />

      {loading ? (
        <RegisterPanel label="ID card register"><RowsSkeleton rows={4} photo /></RegisterPanel>
      ) : failed ? (
        <ErrorState message={(cardsQuery.error as Error).message} onRetry={() => { void cardsQuery.refetch() }} />
      ) : blank ? (
        <div className="surface">
          <EmptyState
            icon={<IdCard size={22} strokeWidth={1.7} />}
            title="No worker ID cards yet"
            description="Every registered worker gets a card to control here."
            action={canRegister ? <Button variant="primary" icon={<UserPlus size={15} />} onClick={() => navigate('worker-registration')}>Register worker</Button> : undefined}
          />
        </div>
      ) : (
        <RegisterPanel
          label="ID card register"
          toolbar={many ? <SearchField value={search} onChange={setSearch} label="Search ID cards by worker, worker ID, company or trade" placeholder="Search workers" className="w-full md:max-w-sm" /> : undefined}
        >
          {shown.length === 0 ? (
            <EmptyState title="No cards match" action={<Button variant="secondary" onClick={showAll}>Show all cards</Button>} className="py-10" />
          ) : (
            <ul className="divide-y divide-line-soft">
              {shown.map((card) => (
                <CardControlRow
                  key={card.workerId}
                  card={card}
                  photoIndex={photoIndex}
                  canDecide={canDecide}
                  busy={busyId === card.workerId}
                  waiting={busyId !== null && busyId !== card.workerId}
                  onOpen={canOpenWorkers ? () => openRecord({ id: card.workerId, type: 'worker', module: 'Workforce' }) : undefined}
                  onApprove={() => { void decide(card, 'approve') }}
                  onReject={() => setRejecting(card)}
                  onReset={() => { void decide(card, 'reset') }}
                />
              ))}
            </ul>
          )}
        </RegisterPanel>
      )}

      {rejecting && <RejectDialog card={rejecting} onClose={() => setRejecting(null)} onDone={onRejected} />}
    </div>
  )
}
