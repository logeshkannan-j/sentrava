import { useMutation, useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, BadgeCheck, Building2, CalendarClock, CheckCircle2, Copy, Droplet, ExternalLink, History, IdCard as IdCardIcon, Lock,
  Printer, QrCode, RefreshCw, Search, Settings, ShieldAlert, ShieldCheck, UserPlus, Users, X,
} from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getRecords } from '../lib/api'
import {
  canChangeWorkerPhotos, getCardHistory, legacyWorkerCode, loadPhoto, parseScannedCardCode, photoPath, reissueIdCard, useIdCards,
  usePersonPhoto, usePhotoIndex, useRefreshIdCardData, type IdCardInfo,
} from '../lib/id-cards'
import type { RecordRow } from '../lib/types'
import { cn, formatDate, formatDateTime, statusTone, todayISO } from '../lib/utils'
import { IdCardBack, IdCardFront, type IdCardData, type IdCardState, type IdCardTone } from '../components/brand/IdCard'
import { IdCardPrint, type PrintCard, type PrintLayout } from '../components/idcards/IdCardPrint'
import { PersonPhoto, PersonPhotoPanel } from '../components/idcards/PersonPhoto'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

type StatusFilter = 'all' | 'active' | 'pending' | 'other'

function textMeta(record: RecordRow, key: string): string | undefined {
  const value = record.meta?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

// Seeded and gate-processed workers carry live gate states ("Inside" / "Outside") once they are inducted;
// workflow-only profiles carry "Active". All three are cleared for site and accepted at the gate.
const VALID_CREDENTIAL_STATUSES = new Set(['Active', 'Inside', 'Outside'])
const isActiveStatus = (status: string) => VALID_CREDENTIAL_STATUSES.has(status)

function statusCategory(status: string): Exclude<StatusFilter, 'all'> {
  if (isActiveStatus(status)) return 'active'
  if (/pending|draft|verified/i.test(status)) return 'pending'
  return 'other'
}

function cardStateFor(worker: RecordRow, card?: IdCardInfo): IdCardState {
  if (card?.blocked || card?.expired || /suspended|rejected/i.test(worker.status)) return 'blocked'
  return isActiveStatus(worker.status) ? 'valid' : 'provisional'
}

function toCardData(worker: RecordRow, projectName: string, projectCode: string | undefined, card: IdCardInfo | undefined, photoUrl: string | undefined): IdCardData {
  return {
    name: worker.name,
    code: worker.code,
    role: worker.trade || textMeta(worker, 'designation') || 'General worker',
    contractor: worker.owner,
    project: projectName,
    site: projectCode,
    bloodGroup: textMeta(worker, 'bloodGroup'),
    validUntil: card ? card.validUntil : textMeta(worker, 'validUntil'),
    issued: card?.issuedAt?.slice(0, 10) ?? worker.date,
    emergency: textMeta(worker, 'emergencyContact'),
    photoUrl,
    status: worker.status,
    qrValue: card?.qrValue,
    issueNo: card?.issueNo,
  }
}

function statusGuidance(worker: RecordRow, card?: IdCardInfo): { tone: 'success' | 'warning' | 'critical'; title: string; body: string; icon: typeof CheckCircle2 } {
  if (card?.blocked) {
    return { tone: 'critical', title: 'Card blocked in ID Card Control', body: 'The gate refuses this card and the card check shows “Card blocked”. Do not issue it until ID Card Control resets the decision.', icon: ShieldAlert }
  }
  if (card?.expired) {
    return { tone: 'critical', title: `Card expired on ${formatDate(card.validUntil)}`, body: 'The gate refuses this card. Issue a new card with a new valid-until date.', icon: CalendarClock }
  }
  if (isActiveStatus(worker.status)) {
    return { tone: 'success', title: `${worker.status} · cleared for site`, body: 'The QR works at the gate and opens the live card check on any phone. Print at 100% (actual size) and laminate before issue.', icon: CheckCircle2 }
  }
  if (/suspended|rejected/i.test(worker.status)) {
    return { tone: 'critical', title: `${worker.status} · access blocked`, body: 'The gate refuses this worker. Do not print or issue a card until the worker is reinstated.', icon: ShieldAlert }
  }
  return { tone: 'warning', title: `${worker.status} · not cleared yet`, body: 'The worker has not finished verification and induction. A printout is a preview only and is marked “Not valid for site access”.', icon: Lock }
}

export function IdCardsPage() {
  const { projectId, projects, openRecord, navigate, context } = useApp()
  const toast = useToast()
  const activeProject = projects.find((project) => project.id === projectId)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [printOpen, setPrintOpen] = useState(false)
  const [reissueOpen, setReissueOpen] = useState(false)
  const [printJob, setPrintJob] = useState<{ cards: PrintCard[]; layout: PrintLayout; tone: IdCardTone } | null>(null)

  const workersQuery = useQuery({
    queryKey: ['records', projectId, 'id-cards', 'worker'],
    queryFn: ({ signal }) => getRecords({ types: ['worker'], limit: 100, sort: 'name' }, signal),
    placeholderData: (previous) => previous,
  })
  const cardsQuery = useIdCards()
  const photosQuery = usePhotoIndex()
  const workers = useMemo(() => workersQuery.data?.records ?? [], [workersQuery.data])
  const cards = cardsQuery.data?.cards
  const photoIndex = photosQuery.data
  const canEditPhotos = canChangeWorkerPhotos(context)

  // A scanned card (QR address or card code) or an older card's QR finds its worker.
  const scannedWorkerId = useMemo(() => {
    const code = parseScannedCardCode(search)
    if (!code || !cards) return null
    return Object.values(cards).find((card) => card.code === code)?.workerId ?? 'none'
  }, [search, cards])

  const filtered = useMemo(() => {
    if (scannedWorkerId) return workers.filter((worker) => worker.id === scannedWorkerId)
    const legacy = legacyWorkerCode(search).toLowerCase()
    const query = legacy || search.trim().toLowerCase()
    return workers.filter((worker) => {
      if (statusFilter !== 'all' && statusCategory(worker.status) !== statusFilter) return false
      if (query && !`${worker.name} ${worker.code} ${worker.owner} ${worker.trade ?? ''}`.toLowerCase().includes(query)) return false
      return true
    })
  }, [workers, search, statusFilter, scannedWorkerId])

  const selected = useMemo<RecordRow | null>(() => (
    filtered.find((worker) => worker.id === selectedId)
      ?? (scannedWorkerId ? filtered[0] : undefined)
      ?? workers.find((worker) => worker.id === selectedId)
      ?? filtered.find((worker) => isActiveStatus(worker.status))
      ?? filtered[0]
      ?? workers[0]
      ?? null
  ), [filtered, workers, selectedId, scannedWorkerId])

  const counts = useMemo(() => ({
    all: workers.length,
    active: workers.filter((worker) => statusCategory(worker.status) === 'active').length,
    pending: workers.filter((worker) => statusCategory(worker.status) === 'pending').length,
    other: workers.filter((worker) => statusCategory(worker.status) === 'other').length,
  }), [workers])

  const projectName = activeProject?.name ?? (projectId === 'all' ? 'All projects' : 'Project')
  const projectCode = activeProject?.code
  const selectedCard = selected ? cards?.[selected.id] : undefined
  const selectedPhoto = usePersonPhoto('worker', selected?.id, photoIndex)
  const cardState = selected ? cardStateFor(selected, selectedCard) : 'valid'
  const cardData = selected ? toCardData(selected, projectName, projectCode, selectedCard, selectedPhoto) : null
  const guidance = selected ? statusGuidance(selected, selectedCard) : null
  const GuidanceIcon = guidance?.icon ?? CheckCircle2
  const printableAll = filtered.filter((worker) => cards?.[worker.id] && cardStateFor(worker, cards[worker.id]) === 'valid')

  const startPrint = async (which: 'one' | 'all', layout: PrintLayout, tone: IdCardTone) => {
    const list = which === 'one' && selected ? [selected] : printableAll
    const prepared = await Promise.all(list.map(async (worker) => {
      const card = cards?.[worker.id]
      const url = photoPath('worker', worker.id, photoIndex?.worker[worker.id])
      const photo = url ? await loadPhoto(url) : null
      return { key: worker.id, data: toCardData(worker, projectName, projectCode, card, photo ?? undefined), state: cardStateFor(worker, card) }
    }))
    setPrintOpen(false)
    setPrintJob({ cards: prepared, layout, tone })
  }

  const copyLink = async (card: IdCardInfo) => {
    try {
      await navigator.clipboard.writeText(card.verifyUrl)
      toast.success('Check link copied', card.verifyUrl)
    } catch {
      toast.error('Could not copy', card.verifyUrl)
    }
  }

  const guidanceTone = guidance ? {
    success: 'border-success/30 bg-success-soft/60 text-success',
    warning: 'border-warning/30 bg-warning-soft/60 text-warning',
    critical: 'border-critical/30 bg-critical-soft/60 text-critical',
  }[guidance.tone] : ''

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Workforce · Digital ID Cards"
        title="Digital ID Cards"
        description="Real QR ID cards from live worker records. Any phone camera can scan the QR to check the card; the gate scanner reads it too. Only workers cleared for site get a valid card."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={workersQuery.isFetching || cardsQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void workersQuery.refetch(); void cardsQuery.refetch(); void photosQuery.refetch() }} disabled={workersQuery.isFetching}>Refresh</Button>
            <Button variant="primary" size="sm" icon={<UserPlus size={14} />} onClick={() => navigate('worker-registration')}>Register worker</Button>
          </>
        }
      />

      {!activeProject && projectId !== 'all' && (
        <div className="rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[11.5px] font-semibold text-warning">No active project selected. Choose a project in the top bar to load its workforce.</div>
      )}

      {cardsQuery.data?.isLocal && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3" role="note">
          <AlertTriangle size={16} className="shrink-0 text-warning" />
          <p className="min-w-0 flex-1 text-[12.5px] font-semibold text-warning">Phones can't open this address. Set the ID card scan address in Organization Settings.</p>
          {context?.isAdmin && <Button size="xs" variant="secondary" icon={<Settings size={12} />} onClick={() => navigate('org-settings')}>Open settings</Button>}
        </div>
      )}
      {cardsQuery.isError && <InlineAlert tone="warning" title="QR codes could not be loaded">{(cardsQuery.error as Error).message}</InlineAlert>}

      {workersQuery.isLoading && workers.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="surface space-y-2 p-4 lg:col-span-4">{[...Array(5)].map((_, index) => <Skeleton key={index} className="h-16 rounded-xl" />)}</div>
          <div className="surface p-5 lg:col-span-8"><Skeleton className="h-6 w-56" /><Skeleton className="mx-auto mt-6 aspect-[85.6/54] w-full max-w-[520px] rounded-[20px]" /><Skeleton className="mx-auto mt-4 aspect-[85.6/54] w-full max-w-[520px] rounded-[20px]" /></div>
        </div>
      ) : workersQuery.isError && workers.length === 0 ? (
        <ErrorState message={(workersQuery.error as Error).message} onRetry={() => { void workersQuery.refetch() }} />
      ) : workers.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={<IdCardIcon size={22} />}
            title="No workers registered yet"
            description={`${projectId === 'all' ? 'No workers exist in any of your projects' : `${projectName} has no workers`}. Register a worker to create their ID card.`}
            action={<Button variant="primary" size="sm" icon={<UserPlus size={13} />} onClick={() => navigate('worker-registration')}>Register worker</Button>}
          />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Worker selector */}
          <section className="surface flex min-h-0 flex-col overflow-hidden lg:col-span-4" aria-label="Workers">
            <div className="border-b border-line-soft p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="eyebrow flex items-center gap-1.5"><Users size={12} />Workers</div>
                  <h2 className="mt-0.5 font-display text-[15px] font-semibold tracking-tight text-ink">Select a worker</h2>
                </div>
                <span className="font-mono text-[10.5px] font-bold text-ink-3">{filtered.length}/{workers.length}</span>
              </div>
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search or scan a card…" aria-label="Search workers by name, worker ID, company or trade, or scan a card" className="field h-9 pl-9 pr-8 text-[12.5px]" />
                {search && <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search"><X size={12} /></button>}
              </div>
              {scannedWorkerId === 'none' && <p className="mt-2 text-[11.5px] font-semibold text-critical">This card is not a current card in this project. It may have been replaced.</p>}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {([
                  { id: 'all', label: 'All', count: counts.all },
                  { id: 'active', label: 'Cleared', count: counts.active },
                  { id: 'pending', label: 'Not cleared yet', count: counts.pending },
                  ...(counts.other > 0 ? [{ id: 'other' as const, label: 'Other', count: counts.other }] : []),
                ] as Array<{ id: StatusFilter; label: string; count: number }>).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatusFilter(item.id)}
                    aria-pressed={statusFilter === item.id}
                    className={cn('inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-bold transition-colors', statusFilter === item.id ? 'border-gold-bright/40 bg-gold-soft text-gold' : 'border-line bg-surface-2 text-ink-2 hover:text-ink')}
                  >
                    {item.label}
                    <span className="font-mono text-[9.5px] opacity-80">{item.count}</span>
                  </button>
                ))}
              </div>
            </div>
            {filtered.length === 0 ? (
              <EmptyState icon={<Search size={20} />} title="No workers match" description="Try a different search or filter." action={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setStatusFilter('all') }}>Clear filters</Button>} className="py-8" />
            ) : (
              <ul className="max-h-[620px] divide-y divide-line-soft overflow-y-auto muted-scroll">
                {filtered.map((worker) => {
                  const active = selected?.id === worker.id
                  const state = cardStateFor(worker, cards?.[worker.id])
                  return (
                    <li key={worker.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(worker.id)}
                        aria-pressed={active}
                        className={cn('flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors', active ? 'bg-gold-soft/50' : 'hover:bg-surface-2/60')}
                      >
                        <PersonPhoto type="worker" id={worker.id} name={worker.name} code={worker.code} index={photoIndex} className={cn('aspect-[4/5] w-10 shrink-0 border', active ? 'border-gold-bright/50' : 'border-line')} rounded="lg" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-bold text-ink">{worker.name}</span>
                            {active && <BadgeCheck size={13} className="shrink-0 text-gold" />}
                          </span>
                          <span className="mt-0.5 block truncate font-mono text-[10px] font-bold text-gold">{worker.code}</span>
                          <span className="mt-0.5 block truncate text-[10.5px] text-ink-3">{worker.trade || 'General worker'} · {worker.owner}</span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <Badge tone={state === 'valid' ? 'success' : state === 'blocked' ? 'critical' : statusTone(worker.status)} dot>{state === 'blocked' && cards?.[worker.id]?.blocked ? 'Blocked' : state === 'blocked' && cards?.[worker.id]?.expired ? 'Expired' : worker.status}</Badge>
                          {state === 'provisional' && <span className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-warning">Preview only</span>}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="border-t border-line-soft px-3.5 py-2.5 text-[10.5px] leading-snug text-ink-3">
              Tip: scan a card into the search box to find its worker.
            </div>
          </section>

          {/* Preview */}
          <section className="min-w-0 lg:col-span-8" aria-label="ID card">
            {selected && cardData && guidance && (
              <div className="space-y-4">
                <div className="surface p-4 sm:p-5">
                  <div className="flex flex-wrap items-start gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold tracking-[0.06em] text-gold">{selected.code}</span>
                        <Badge tone={cardState === 'valid' ? 'success' : cardState === 'blocked' ? 'critical' : 'warning'} dot>{selected.status}</Badge>
                        {selectedCard && <Badge tone="neutral" icon={<QrCode size={10} />}>Card {selectedCard.issueNo}</Badge>}
                      </div>
                      <h2 className="mt-1 font-display text-[21px] font-semibold leading-tight tracking-[-0.02em] text-ink">{selected.name}</h2>
                      <p className="mt-0.5 text-[12px] text-ink-2">{selected.trade || 'General worker'} · {selected.owner} · {projectName}</p>
                    </div>
                    <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                      <Button variant="primary" size="sm" icon={<Printer size={14} />} onClick={() => setPrintOpen(true)} disabled={!selectedCard}>{cardState === 'valid' ? 'Print card' : 'Print preview'}</Button>
                      {cardsQuery.data?.canReissue && selectedCard && <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} onClick={() => setReissueOpen(true)}>New card</Button>}
                      <Button variant="ghost" size="sm" icon={<IdCardIcon size={13} />} onClick={() => openRecord({ id: selected.id, type: 'worker', module: selected.module })}>Worker record</Button>
                    </div>
                  </div>
                  <div className={cn('mt-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-3', guidanceTone)}>
                    <GuidanceIcon size={16} className="mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[12px] font-bold">{guidance.title}</div>
                      <div className="mt-0.5 text-[11.5px] leading-relaxed text-ink-2">{guidance.body}</div>
                    </div>
                  </div>
                  <div className="mt-4 border-t border-line-soft pt-4">
                    <PersonPhotoPanel type="worker" id={selected.id} name={selected.name} code={selected.code} index={photoIndex} canEdit={canEditPhotos} projectId={selected.projectId} />
                  </div>
                </div>

                <div className="surface p-4 sm:p-6">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="eyebrow">Card preview</div>
                      <h3 className="mt-0.5 font-display text-[16px] font-semibold tracking-tight text-ink">Front &amp; back · 85.6 × 54 mm</h3>
                    </div>
                    {selectedCard && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="xs" variant="secondary" icon={<ExternalLink size={12} />} onClick={() => window.open(selectedCard.verifyUrl, '_blank', 'noopener,noreferrer')}>Open card check</Button>
                        <Button size="xs" variant="ghost" icon={<Copy size={12} />} onClick={() => { void copyLink(selectedCard) }}>Copy link</Button>
                      </div>
                    )}
                  </div>
                  <div className="mx-auto max-w-[540px] space-y-4">
                    <IdCardFront data={cardData} state={cardState} />
                    <IdCardBack data={cardData} state={cardState} />
                  </div>
                  <dl className="mt-6 grid gap-x-5 gap-y-3 border-t border-line-soft pt-4 sm:grid-cols-2 lg:grid-cols-3">
                    <Fact icon={<QrCode size={14} />} label="QR opens" value={selectedCard ? selectedCard.verifyUrl.replace(/^https?:\/\//, '') : 'Loading…'} mono />
                    <Fact icon={<ShieldCheck size={14} />} label="Valid until" value={selectedCard?.validUntil ? formatDate(selectedCard.validUntil) : 'Until project exit'} />
                    <Fact icon={<History size={14} />} label="Card issued" value={selectedCard ? `${formatDateTime(selectedCard.issuedAt)}${selectedCard.issuedByName ? ` · ${selectedCard.issuedByName}` : ''}` : '—'} />
                    <Fact icon={<Building2 size={14} />} label="Company / contractor" value={selected.owner} />
                    <Fact icon={<Droplet size={14} />} label="Blood group" value={textMeta(selected, 'bloodGroup') ?? 'Not recorded'} />
                    <Fact icon={<AlertTriangle size={14} />} label="Emergency contact (back)" value={textMeta(selected, 'emergencyContact') ?? 'Site control room'} />
                  </dl>
                  <p className="mt-4 text-[10.5px] leading-relaxed text-ink-3">
                    The QR holds only a random card code and the details printed on the card. Phone numbers and ID numbers are never printed or shown in the card check. Issuing a new card stops the old QR at once.
                  </p>
                  {cardsQuery.data?.canReissue && selectedCard && <CardHistory workerId={selected.id} issueNo={selectedCard.issueNo} />}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {selected && (
        <PrintOptionsDialog
          open={printOpen}
          onOpenChange={setPrintOpen}
          workerName={selected.name}
          selectedValid={cardState === 'valid'}
          allCount={printableAll.length}
          onPrint={(which, layout, tone) => { void startPrint(which, layout, tone) }}
        />
      )}
      {selected && selectedCard && (
        <ReissueDialog open={reissueOpen} onOpenChange={setReissueOpen} worker={selected} card={selectedCard} />
      )}
      {printJob && <IdCardPrint cards={printJob.cards} layout={printJob.layout} tone={printJob.tone} projectName={projectName} onDone={() => setPrintJob(null)} />}
    </div>
  )
}

function Fact({ icon, label, value, mono }: { icon: ReactNode; label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2">{icon}</span>
      <div className="min-w-0"><dt className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{label}</dt><dd className={cn('break-all text-[12px] font-semibold text-ink', mono && 'font-mono text-[11px]')}>{value}</dd></div>
    </div>
  )
}

function CardHistory({ workerId, issueNo }: { workerId: string; issueNo: number }) {
  const query = useQuery({ queryKey: ['id-card-history', workerId, issueNo], queryFn: ({ signal }) => getCardHistory(workerId, signal), enabled: issueNo > 1 })
  if (issueNo <= 1 || !query.data?.history.length) return null
  return (
    <div className="mt-4 border-t border-line-soft pt-4">
      <div className="eyebrow mb-2 flex items-center gap-1.5"><History size={12} />Earlier cards</div>
      <ul className="space-y-1.5">
        {query.data.history.map((entry) => (
          <li key={entry.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-2">
            <span className="font-bold text-ink">Card {entry.issueNo}</span>
            <Badge tone={entry.status === 'active' ? 'success' : 'neutral'}>{entry.status === 'active' ? 'In use' : 'Stopped'}</Badge>
            <span>Issued {formatDate(entry.issuedAt.slice(0, 10))}{entry.issuedByName ? ` by ${entry.issuedByName}` : ''}</span>
            {entry.reason && <span className="text-ink-3">· {entry.reason}</span>}
            <span className="font-mono text-ink-3">· …{entry.codeEnd}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PrintOptionsDialog({ open, onOpenChange, workerName, selectedValid, allCount, onPrint }: {
  open: boolean; onOpenChange: (open: boolean) => void; workerName: string; selectedValid: boolean; allCount: number
  onPrint: (which: 'one' | 'all', layout: PrintLayout, tone: IdCardTone) => void
}) {
  const [which, setWhich] = useState<'one' | 'all'>('one')
  const [layout, setLayout] = useState<PrintLayout>('sheet')
  const [tone, setTone] = useState<IdCardTone>('dark')
  const option = (active: boolean) => cn('flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-gold', active ? 'border-gold-bright/60 bg-gold-soft' : 'border-line bg-surface-2 hover:border-ink-3/50')
  const radio = (active: boolean) => cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2', active ? 'border-gold bg-gold' : 'border-ink-3')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent variant="center">
        <DialogHeader>
          <DialogTitle>Print ID cards</DialogTitle>
          <DialogDescription>Cards print at real size, 85.6 × 54 mm. In the print window choose “Actual size” or 100% scale.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="label mb-1.5">Which cards</legend>
            <button type="button" role="radio" aria-checked={which === 'one'} onClick={() => setWhich('one')} className={option(which === 'one')}>
              <span className={radio(which === 'one')} /><span><span className="block text-[13px] font-bold text-ink">{workerName}</span><span className="text-[11.5px] text-ink-2">{selectedValid ? 'This worker’s card' : 'Preview only — marked “Not valid for site access”'}</span></span>
            </button>
            <button type="button" role="radio" aria-checked={which === 'all'} disabled={allCount === 0} onClick={() => setWhich('all')} className={cn(option(which === 'all'), allCount === 0 && 'opacity-50')}>
              <span className={radio(which === 'all')} /><span><span className="block text-[13px] font-bold text-ink">All cleared workers in the list ({allCount})</span><span className="text-[11.5px] text-ink-2">Four cards on each A4 sheet</span></span>
            </button>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="label mb-1.5">Printer</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" role="radio" aria-checked={layout === 'sheet'} onClick={() => setLayout('sheet')} className={option(layout === 'sheet')}>
                <span className={radio(layout === 'sheet')} /><span><span className="block text-[13px] font-bold text-ink">Office printer</span><span className="text-[11.5px] text-ink-2">A4 sheet with cut marks</span></span>
              </button>
              <button type="button" role="radio" aria-checked={layout === 'card'} onClick={() => setLayout('card')} className={option(layout === 'card')}>
                <span className={radio(layout === 'card')} /><span><span className="block text-[13px] font-bold text-ink">Card printer</span><span className="text-[11.5px] text-ink-2">One 85.6 × 54 mm page per side</span></span>
              </button>
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="label mb-1.5">Card colour</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" role="radio" aria-checked={tone === 'dark'} onClick={() => setTone('dark')} className={option(tone === 'dark')}>
                <span className={radio(tone === 'dark')} /><span><span className="block text-[13px] font-bold text-ink">Dark</span><span className="text-[11.5px] text-ink-2">Same as on screen</span></span>
              </button>
              <button type="button" role="radio" aria-checked={tone === 'light'} onClick={() => setTone('light')} className={option(tone === 'light')}>
                <span className={radio(tone === 'light')} /><span><span className="block text-[13px] font-bold text-ink">White</span><span className="text-[11.5px] text-ink-2">Uses less ink</span></span>
              </button>
            </div>
          </fieldset>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" icon={<Printer size={15} />} onClick={() => onPrint(which, layout, tone)}>Print</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const REISSUE_REASONS = ['Card lost', 'Card damaged', 'Details changed', 'Validity extended', 'Card may have been copied']

function ReissueDialog({ open, onOpenChange, worker, card }: { open: boolean; onOpenChange: (open: boolean) => void; worker: RecordRow; card: IdCardInfo }) {
  const toast = useToast()
  const refresh = useRefreshIdCardData()
  const [reason, setReason] = useState(REISSUE_REASONS[0])
  const [otherReason, setOtherReason] = useState('')
  const [validUntil, setValidUntil] = useState(card.validUntil)
  const finalReason = reason === 'Other' ? otherReason.trim() : reason
  const mutation = useMutation({
    mutationFn: () => reissueIdCard(worker.id, { reason: finalReason, validUntil }),
    onSuccess: (data) => {
      refresh()
      onOpenChange(false)
      toast.success(`New card issued for ${worker.name}`, `Card ${data.card.issueNo} is ready to print. The old card no longer works.`)
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent variant="center">
        <DialogHeader>
          <DialogTitle>Issue a new card</DialogTitle>
          <DialogDescription>{worker.name} · {worker.code} · now card {card.issueNo}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); mutation.mutate() }}>
          <DialogBody className="space-y-4">
            <InlineAlert tone="warning" title="The old card stops working at once">The gate refuses it and its QR shows “Old card — not valid”. Print and hand over the new card.</InlineAlert>
            <div>
              <label htmlFor="reissue-reason" className="label">Reason</label>
              <select id="reissue-reason" className="field h-10" value={reason} onChange={(event) => setReason(event.target.value)}>
                {[...REISSUE_REASONS, 'Other'].map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            {reason === 'Other' && (
              <div>
                <label htmlFor="reissue-other" className="label">Describe the reason</label>
                <input id="reissue-other" className="field h-10" value={otherReason} maxLength={200} onChange={(event) => setOtherReason(event.target.value)} required minLength={3} />
              </div>
            )}
            <div>
              <label htmlFor="reissue-valid" className="label">Valid until</label>
              <input id="reissue-valid" type="date" className="field h-10" value={validUntil} min={todayISO()} onChange={(event) => setValidUntil(event.target.value)} aria-describedby="reissue-valid-hint" />
              <p id="reissue-valid-hint" className="mt-1 text-[11.5px] text-ink-3">Leave empty if the card is valid until the worker leaves the project.</p>
            </div>
            {mutation.isError && <InlineAlert tone="critical">{(mutation.error as Error).message}</InlineAlert>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" icon={<RefreshCw size={14} />} loading={mutation.isPending} disabled={finalReason.length < 3}>Issue new card</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
