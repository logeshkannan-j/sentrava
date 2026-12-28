import { useMutation, useQuery } from '@tanstack/react-query'
import { CalendarClock, Camera, Copy, ExternalLink, IdCard as IdCardIcon, Lock, Printer, RefreshCw, ShieldAlert, ShieldCheck, UserPlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getRecords } from '../lib/api'
import {
  canChangeWorkerPhotos, getCardHistory, legacyWorkerCode, loadPhoto, parseScannedCardCode, photoPath, reissueIdCard, useIdCards,
  usePersonPhoto, usePhotoIndex, useRefreshIdCardData, type IdCardInfo, type PhotoIndex,
} from '../lib/id-cards'
import type { RecordRow } from '../lib/types'
import { useMediaQuery } from '../lib/hooks'
import { cn, formatDate, formatDateTime, shortPlace, statusTone, todayISO } from '../lib/utils'
import { IdCardBack, IdCardFront, type IdCardData, type IdCardState, type IdCardTone } from '../components/brand/IdCard'
import { IdCardPrint, type PrintCard, type PrintLayout } from '../components/idcards/IdCardPrint'
import { PersonPhoto, PersonPhotoPanel } from '../components/idcards/PersonPhoto'
import { VerificationQueue, VerifyWorkerDialog } from '../components/idcards/WorkerVerification'
import { AWAITING_CHECK, takeWorkerReviewRequest, WORKER_REVIEW_EVENT } from '../lib/worker-review'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { DropdownMenuItem, MoreMenu } from '../components/ui/menu'
import { Badge, Button, PageHeader, RefreshButton, SignMark } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { DetailGrid, SegmentedControl } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { CodeTag, ProjectScopeNotice, SearchField } from '../components/workforce/list'

/** Cards issued before sign-in existed carry the local account id; show it as the name the app now uses. */
const issuerName = (name: string) => (name === 'local-developer' ? 'Local admin' : name)

/** What the figures above the list filter by: the card's state, or what the card still needs. */
type CardFilter = 'all' | IdCardState | 'expiring' | 'no-photo'

/** Figures and the search box appear once there are enough workers to need them. */
const MANY_WORKERS = 6

function textMeta(record: RecordRow, key: string): string | undefined {
  const value = record.meta?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

// Seeded and gate-processed workers carry live gate states ("Inside" / "Outside") once they are inducted;
// workflow-only profiles carry "Active". All three are cleared for site and accepted at the gate.
const VALID_CREDENTIAL_STATUSES = new Set(['Active', 'Inside', 'Outside'])
const isActiveStatus = (status: string) => VALID_CREDENTIAL_STATUSES.has(status)

function cardStateFor(worker: RecordRow, card?: IdCardInfo): IdCardState {
  if (card?.blocked || card?.expired || /suspended|rejected/i.test(worker.status)) return 'blocked'
  return isActiveStatus(worker.status) ? 'valid' : 'provisional'
}

/** A cleared card whose valid-until date falls in the next 30 days. */
function expiresSoon(card: IdCardInfo | undefined, state: IdCardState): boolean {
  return state === 'valid' && Boolean(card?.validUntil) && !card?.expired && (card?.validUntil ?? '') <= todayISO(30)
}

function matchesFilter(worker: RecordRow, filter: CardFilter, cards: Record<string, IdCardInfo> | undefined, photoIndex: PhotoIndex | undefined): boolean {
  if (filter === 'all') return true
  const card = cards?.[worker.id]
  const state = cardStateFor(worker, card)
  if (filter === 'expiring') return expiresSoon(card, state)
  if (filter === 'no-photo') return Boolean(photoIndex) && !photoIndex?.worker?.[worker.id]
  return state === filter
}

/** The one badge that says where a card stands: blocked and expired cards say so, every other card shows the worker's status. */
function stateBadge(worker: RecordRow, card: IdCardInfo | undefined, state: IdCardState): { tone: ReturnType<typeof statusTone>; label: string } {
  if (state === 'blocked' && card?.blocked) return { tone: 'critical', label: 'Blocked' }
  if (state === 'blocked' && card?.expired) return { tone: 'critical', label: 'Expired' }
  if (state === 'blocked') return { tone: 'critical', label: worker.status }
  if (state === 'valid') return { tone: 'success', label: worker.status }
  return { tone: statusTone(worker.status) === 'success' ? 'warning' : statusTone(worker.status), label: worker.status }
}

function toCardData(worker: RecordRow, projectName: string, projectPlace: string | undefined, card: IdCardInfo | undefined, photoUrl: string | undefined): IdCardData {
  return {
    name: worker.name,
    code: worker.code,
    role: worker.trade || textMeta(worker, 'designation') || 'General worker',
    contractor: worker.owner,
    project: projectName,
    site: projectPlace,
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

export function IdCardsPage() {
  const { projectId, projects, setProjectId, openRecord, navigate, context } = useApp()
  const toast = useToast()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const workspaceRef = useRef<HTMLElement>(null)
  const activeProject = projects.find((project) => project.id === projectId)
  const [search, setSearch] = useState('')
  const [cardFilter, setCardFilter] = useState<CardFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [face, setFace] = useState<'front' | 'back'>('front')
  const [printOpen, setPrintOpen] = useState(false)
  const [reissueOpen, setReissueOpen] = useState(false)
  const [printJob, setPrintJob] = useState<{ cards: PrintCard[]; layout: PrintLayout; tone: IdCardTone } | null>(null)

  const workersQuery = useQuery({
    queryKey: ['records', projectId, 'id-cards', 'worker'],
    queryFn: ({ signal }) => getRecords({ types: ['worker'], limit: 100, sort: 'name' }, signal),
    placeholderData: (previous) => previous,
  })
  // Finished registrations wait here for someone to check the ID and accept or reject the worker.
  const waitingQuery = useQuery({
    queryKey: ['records', projectId, 'id-cards', 'awaiting-check'],
    queryFn: ({ signal }) => getRecords({ types: ['worker'], status: AWAITING_CHECK, limit: 100, sort: 'updated' }, signal),
    placeholderData: (previous) => previous,
  })
  const waiting = useMemo(() => waitingQuery.data?.records ?? [], [waitingQuery.data])
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const openReview = (workerId: string) => { setReviewId(workerId); setReviewOpen(true) }
  // A tap on a waiting worker elsewhere (dashboard, notifications, the record) opens that worker's check here.
  useEffect(() => {
    const take = () => { const requested = takeWorkerReviewRequest(); if (requested) openReview(requested) }
    take()
    window.addEventListener(WORKER_REVIEW_EVENT, take)
    return () => window.removeEventListener(WORKER_REVIEW_EVENT, take)
  }, [])
  const cardsQuery = useIdCards()
  const photosQuery = usePhotoIndex()
  const workers = useMemo(() => workersQuery.data?.records ?? [], [workersQuery.data])
  const cards = cardsQuery.data?.cards
  const photoIndex = photosQuery.data
  const reviewWorker = waiting.find((worker) => worker.id === reviewId) ?? workers.find((worker) => worker.id === reviewId) ?? null
  const canEditPhotos = canChangeWorkerPhotos(context)
  const many = workers.length >= MANY_WORKERS

  const counts = useMemo(() => {
    const result = { valid: 0, provisional: 0, blocked: 0, expiring: 0, noPhoto: 0 }
    for (const worker of workers) {
      const card = cards?.[worker.id]
      const state = cardStateFor(worker, card)
      result[state] += 1
      if (expiresSoon(card, state)) result.expiring += 1
      if (photoIndex && !photoIndex.worker?.[worker.id]) result.noPhoto += 1
    }
    return result
  }, [workers, cards, photoIndex])

  const toggleFilter = (value: CardFilter) => setCardFilter((current) => (current === value ? 'all' : value))
  const figure = (id: Exclude<CardFilter, 'all'>, label: string, value: number, tone: KpiItem['tone'], icon: KpiItem['icon'], hint?: string): KpiItem => ({
    id, label, value, tone, icon, hint, onClick: () => toggleFilter(id), active: cardFilter === id, actionLabel: `${label}, ${value}. Show only these workers`,
  })
  // At most four figures: the two every site has, then whatever needs attention.
  const figures: KpiItem[] = many ? [
    figure('valid', 'Cleared for site', counts.valid, 'success', ShieldCheck, `of ${workers.length} workers`),
    figure('provisional', 'Not cleared yet', counts.provisional, 'warning', Lock),
    ...(counts.blocked ? [figure('blocked', 'Blocked or expired', counts.blocked, 'critical', ShieldAlert)] : []),
    ...(counts.expiring ? [figure('expiring', 'Ending within 30 days', counts.expiring, 'warning', CalendarClock)] : []),
    ...(counts.noPhoto ? [figure('no-photo', 'No photo yet', counts.noPhoto, 'warning', Camera)] : []),
  ].slice(0, 4) : []
  // A figure that is no longer shown cannot stay applied as a filter.
  const activeFilter: CardFilter = figures.some((item) => item.id === cardFilter) ? cardFilter : 'all'
  const query = many ? search : ''

  // A scanned card (QR address or card code) or an older card's QR finds its worker.
  const scannedWorkerId = useMemo(() => {
    const code = parseScannedCardCode(query)
    if (!code || !cards) return null
    return Object.values(cards).find((card) => card.code === code)?.workerId ?? 'none'
  }, [query, cards])

  const filtered = useMemo(() => {
    if (scannedWorkerId) return workers.filter((worker) => worker.id === scannedWorkerId)
    const legacy = legacyWorkerCode(query).toLowerCase()
    const text = legacy || query.trim().toLowerCase()
    return workers.filter((worker) => {
      if (!matchesFilter(worker, activeFilter, cards, photoIndex)) return false
      if (text && !`${worker.name} ${worker.code} ${worker.owner} ${worker.trade ?? ''}`.toLowerCase().includes(text)) return false
      return true
    })
  }, [workers, query, activeFilter, scannedWorkerId, cards, photoIndex])

  // The card on show is always one of the listed workers: the one picked, else the first cleared one.
  const selected = useMemo<RecordRow | null>(() => (
    filtered.find((worker) => worker.id === selectedId)
      ?? filtered.find((worker) => isActiveStatus(worker.status))
      ?? filtered[0]
      ?? workers.find((worker) => worker.id === selectedId)
      ?? workers[0]
      ?? null
  ), [filtered, workers, selectedId])

  // The card names the worker's own project, also while every project is on screen at once.
  const projectOf = (worker: RecordRow) => projects.find((project) => project.id === worker.projectId) ?? activeProject
  const cardDataFor = (worker: RecordRow, card: IdCardInfo | undefined, photoUrl: string | undefined) => {
    const project = projectOf(worker)
    return toCardData(worker, project?.name ?? 'Project', shortPlace(project?.location), card, photoUrl)
  }
  const scopeName = activeProject?.name ?? (projectId === 'all' ? 'All projects' : 'Project')
  const selectedCard = selected ? cards?.[selected.id] : undefined
  const selectedPhoto = usePersonPhoto('worker', selected?.id, photoIndex)
  const cardState = selected ? cardStateFor(selected, selectedCard) : 'valid'
  const cardData = selected ? cardDataFor(selected, selectedCard, selectedPhoto) : null
  const printableAll = filtered.filter((worker) => cards?.[worker.id] && cardStateFor(worker, cards[worker.id]) === 'valid')
  const refreshing = workersQuery.isFetching || cardsQuery.isFetching

  const startPrint = async (which: 'one' | 'all', layout: PrintLayout, tone: IdCardTone) => {
    const list = which === 'one' && selected ? [selected] : printableAll
    const prepared = await Promise.all(list.map(async (worker) => {
      const card = cards?.[worker.id]
      const url = photoPath('worker', worker.id, photoIndex?.worker[worker.id])
      const photo = url ? await loadPhoto(url) : null
      return { key: worker.id, data: cardDataFor(worker, card, photo ?? undefined), state: cardStateFor(worker, card) }
    }))
    setPrintOpen(false)
    setPrintJob({ cards: prepared, layout, tone })
  }

  const copyLink = async (card: IdCardInfo) => {
    try {
      await navigator.clipboard.writeText(card.verifyUrl)
      toast.success('Link copied')
    } catch {
      toast.error('The link was not copied', card.verifyUrl)
    }
  }

  const pick = (workerId: string) => {
    setSelectedId(workerId)
    // On a phone the card is below the list: bring it into view.
    if (!isDesktop) {
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      window.requestAnimationFrame(() => workspaceRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }))
    }
  }
  const showAll = () => { setSearch(''); setCardFilter('all') }
  const refresh = () => { void workersQuery.refetch(); void cardsQuery.refetch(); void photosQuery.refetch() }

  const loading = workersQuery.isLoading && workers.length === 0
  const failed = workersQuery.isError && workers.length === 0
  const blank = !loading && !failed && workers.length === 0
  const withList = workers.length > 1

  return (
    <div className="space-y-6">
      <PageHeader
        title="ID cards"
        actions={blank ? undefined : (
          <>
            <RefreshButton onClick={refresh} busy={refreshing} />
            <Button variant="secondary" icon={<UserPlus size={15} />} onClick={() => navigate('worker-registration')}>Register worker</Button>
          </>
        )}
      />

      {!activeProject && projectId !== 'all' && <ProjectScopeNotice title="Choose a project to see its workers" projects={projects} onPick={setProjectId} />}
      {cardsQuery.data?.isLocal && !blank && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-xl bg-tile-warning px-3.5 py-2.5 text-ui" role="status">
          <SignMark tone="warning" size={12} />
          <span className="min-w-0 flex-1 basis-56 font-medium text-ink">Phones can’t open this card check address.</span>
          {context?.isAdmin && <button type="button" onClick={() => navigate('org-settings')} className="-my-2 inline-flex min-h-10 items-center rounded-md font-semibold text-action underline-offset-2 hover:underline">Open settings</button>}
        </div>
      )}
      {cardsQuery.isError && <InlineAlert tone="warning" title="QR codes could not be loaded">{(cardsQuery.error as Error).message}</InlineAlert>}

      <VerificationQueue workers={waiting} photoIndex={photoIndex} onReview={openReview} />

      <KpiStrip items={figures} hideWhenEmpty label="ID card figures. Press a figure to show only those workers." />

      {loading ? (
        <div className="surface p-5"><Skeleton className="h-7 w-56" /><Skeleton className="mx-auto mt-6 aspect-[85.6/54] w-full max-w-[520px] rounded-xl" /></div>
      ) : failed ? (
        <ErrorState message={(workersQuery.error as Error).message} onRetry={() => { void workersQuery.refetch() }} />
      ) : blank ? (
        <div className="surface">
          <EmptyState
            icon={<IdCardIcon size={22} strokeWidth={1.7} />}
            title="No workers yet"
            description="Register a worker to make their ID card."
            action={<Button variant="primary" icon={<UserPlus size={15} />} onClick={() => navigate('worker-registration')}>Register worker</Button>}
          />
        </div>
      ) : (
        <div className={cn('grid grid-cols-1 items-start gap-5', withList && 'lg:grid-cols-[20rem_minmax(0,1fr)]')}>
          {/* Worker list: only when there is more than one worker to choose from */}
          {withList && (
            <section className="surface flex min-h-0 flex-col overflow-hidden lg:sticky lg:top-7" aria-label="Workers">
              {many && (
                <div className="border-b border-line-soft p-3">
                  <SearchField value={search} onChange={setSearch} label="Search workers by name, worker ID, company or trade, or scan a card" placeholder="Search or scan a card" />
                  {scannedWorkerId === 'none' && <p className="mt-2 text-label font-medium leading-snug text-ink" role="status">Not a current card of this project. It may have been replaced.</p>}
                </div>
              )}
              {filtered.length === 0 ? (
                <EmptyState title="No workers match" action={<Button variant="secondary" onClick={showAll}>Show all workers</Button>} className="py-8" />
              ) : (
                <ul className="max-h-[22rem] divide-y divide-line-soft overflow-y-auto muted-scroll lg:max-h-[calc(100dvh-9.5rem)]">
                  {filtered.map((worker) => {
                    const active = selected?.id === worker.id
                    const card = cards?.[worker.id]
                    const badge = stateBadge(worker, card, cardStateFor(worker, card))
                    return (
                      <li key={worker.id}>
                        <button
                          type="button"
                          onClick={() => pick(worker.id)}
                          aria-pressed={active}
                          className={cn('relative flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left transition-colors sm:px-4', active ? 'bg-surface-2' : 'hover:bg-surface-2')}
                        >
                          {active && <span className="absolute inset-y-0 left-0 w-[3px] bg-action" aria-hidden="true" />}
                          <PersonPhoto type="worker" id={worker.id} name={worker.name} code={worker.code} index={photoIndex} className="aspect-[4/5] w-10 shrink-0 border border-line" rounded="lg" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ui font-semibold text-ink">{worker.name}</span>
                            <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-mono text-meta font-semibold text-ink-2">{worker.code}</span>
                              <Badge tone={badge.tone} dot>{badge.label}</Badge>
                            </span>
                            <span className="mt-1 block truncate text-meta text-ink-3">{worker.trade || 'General worker'}, {worker.owner}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )}

          {/* The selected worker's card */}
          <section ref={workspaceRef} className="min-w-0 scroll-mt-[4.5rem] lg:scroll-mt-7" aria-label="ID card">
            {selected && cardData && (
              <SelectedCard
                worker={selected}
                card={selectedCard}
                state={cardState}
                data={cardData}
                face={face}
                onFace={setFace}
                projectName={projectId === 'all' ? projectOf(selected)?.name : undefined}
                photo={<PersonPhotoPanel type="worker" id={selected.id} name={selected.name} code={selected.code} index={photoIndex} canEdit={canEditPhotos} projectId={selected.projectId} layout="row" className="self-start md:w-60" />}
                canReissue={Boolean(cardsQuery.data?.canReissue)}
                onPrint={() => setPrintOpen(true)}
                onReissue={() => setReissueOpen(true)}
                onOpenRecord={() => openRecord({ id: selected.id, type: 'worker', module: selected.module })}
                onCopyLink={(card) => { void copyLink(card) }}
              />
            )}
          </section>
        </div>
      )}

      {selected && (
        <PrintOptionsDialog
          open={printOpen}
          onOpenChange={setPrintOpen}
          allCount={printableAll.length}
          onPrint={(which, layout, tone) => startPrint(which, layout, tone)}
        />
      )}
      {selected && selectedCard && (
        <ReissueDialog key={`${selected.id}:${selectedCard.issueNo}`} open={reissueOpen} onOpenChange={setReissueOpen} worker={selected} card={selectedCard} />
      )}
      <VerifyWorkerDialog worker={reviewWorker} photoIndex={photoIndex} open={reviewOpen} onOpenChange={setReviewOpen} onDone={(record) => setSelectedId(record.id)} />
      {printJob && <IdCardPrint cards={printJob.cards} layout={printJob.layout} tone={printJob.tone} projectName={scopeName} onDone={() => setPrintJob(null)} />}
    </div>
  )
}

/** One worker's card: who it is and what can be done, the card itself, then the facts behind it. */
function SelectedCard({ worker, card, state, data, face, onFace, projectName, photo, canReissue, onPrint, onReissue, onOpenRecord, onCopyLink }: {
  worker: RecordRow; card: IdCardInfo | undefined; state: IdCardState; data: IdCardData; face: 'front' | 'back'; onFace: (face: 'front' | 'back') => void
  projectName?: string; photo: ReactNode; canReissue: boolean; onPrint: () => void; onReissue: () => void; onOpenRecord: () => void; onCopyLink: (card: IdCardInfo) => void
}) {
  const badge = stateBadge(worker, card, state)
  // Why a card is refused (or not issued yet) is worth one line; status is already on the badge and on the card.
  const refusal = card?.blocked
    ? 'Blocked in ID card control. The gate refuses this card.'
    : card?.expired
      ? `Expired on ${formatDate(card.validUntil)}. Issue a new card to renew it.`
      : !card && state === 'provisional'
        ? `No ID card yet. A card is issued only after induction is completed — this worker is ${worker.status}.`
        : null
  return (
    <div className="surface overflow-hidden">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 p-4 sm:p-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="break-words font-display text-h3 font-bold leading-tight text-ink">{worker.name}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <CodeTag>{worker.code}</CodeTag>
            <Badge tone={badge.tone} dot>{badge.label}</Badge>
            {card && card.issueNo > 1 && <Badge tone="neutral">Card {card.issueNo}</Badge>}
            <span className="text-ui text-ink-2">{worker.trade || 'General worker'}{projectName ? `, ${projectName}` : ''}</span>
          </div>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Button variant="primary" className="max-sm:h-12 max-sm:flex-1" icon={<Printer size={15} />} onClick={onPrint} disabled={!card}>Print</Button>
          {canReissue && card && <Button variant="secondary" className="max-sm:h-12 max-sm:flex-1" icon={<RefreshCw size={15} />} onClick={onReissue}>New card</Button>}
          <MoreMenu label={`More for ${worker.name}`} className="max-sm:size-12">
            <DropdownMenuItem onSelect={onOpenRecord}><IdCardIcon size={16} className="text-ink-3" />Worker record</DropdownMenuItem>
            {card && <DropdownMenuItem onSelect={() => window.open(card.verifyUrl, '_blank', 'noopener,noreferrer')}><ExternalLink size={16} className="text-ink-3" />Open card check</DropdownMenuItem>}
            {card && <DropdownMenuItem onSelect={() => onCopyLink(card)}><Copy size={16} className="text-ink-3" />Copy link</DropdownMenuItem>}
          </MoreMenu>
        </div>
        {refusal && (
          <div className="flex w-full items-start gap-2.5 rounded-xl bg-tile-critical px-3.5 py-2.5 text-ui font-medium leading-snug text-ink" role="status">
            <SignMark tone="critical" size={12} className="mt-1" />
            {refusal}
          </div>
        )}
      </div>

      {/* The card, exactly as it prints */}
      <div className="border-y border-line-soft bg-surface-2 px-4 py-4 sm:px-6 sm:py-5">
        <div className="mx-auto max-w-[540px]">
          <SegmentedControl className="mb-3" options={[{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }]} value={face} onChange={onFace} />
          {face === 'front' ? <IdCardFront data={data} state={state} /> : <IdCardBack data={data} state={state} />}
        </div>
      </div>

      {/* The photo and the facts behind the card */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 p-4 sm:p-5 md:grid-cols-[auto_minmax(0,1fr)]">
        {photo}
        <DetailGrid
          className="content-start gap-y-3"
          items={[
            { label: 'Valid until', value: card?.validUntil ? formatDate(card.validUntil) : 'Until project exit' },
            { label: 'Issued', value: card ? `${formatDateTime(card.issuedAt)}${card.issuedByName ? `, by ${issuerName(card.issuedByName)}` : ''}` : state === 'provisional' ? 'Not issued yet — induction pending' : formatDate(worker.date) },
            { label: 'Company', value: worker.owner },
            { label: 'Blood group', value: textMeta(worker, 'bloodGroup') ?? 'Not recorded' },
            { label: 'Emergency contact', value: textMeta(worker, 'emergencyContact') ?? 'Site control room', wide: true },
            ...(card ? [{ label: 'QR code opens', value: <span className="break-all font-mono text-label">{card.verifyUrl.replace(/^https?:\/\//, '')}</span>, wide: true }] : []),
          ]}
        />
      </div>
      {canReissue && card && <CardHistory workerId={worker.id} issueNo={card.issueNo} />}
    </div>
  )
}

function CardHistory({ workerId, issueNo }: { workerId: string; issueNo: number }) {
  const query = useQuery({ queryKey: ['id-card-history', workerId, issueNo], queryFn: ({ signal }) => getCardHistory(workerId, signal), enabled: issueNo > 1 })
  if (issueNo <= 1 || !query.data?.history.length) return null
  return (
    <div className="border-t border-line-soft px-4 py-3.5 sm:px-5">
      <h3 className="text-label font-semibold text-ink-2">Earlier cards</h3>
      <ul className="mt-1.5 divide-y divide-line-soft">
        {query.data.history.map((entry) => (
          <li key={entry.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 py-1.5 text-label text-ink-2">
            <span className="font-semibold text-ink">Card {entry.issueNo}</span>
            <Badge tone={entry.status === 'active' ? 'success' : 'neutral'}>{entry.status === 'active' ? 'In use' : 'Stopped'}</Badge>
            <span>Issued {formatDate(entry.issuedAt.slice(0, 10))}{entry.issuedByName ? ` by ${issuerName(entry.issuedByName)}` : ''}</span>
            {entry.reason && <span className="text-ink-3">{entry.reason}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A label over a row of choices. */
function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div className="label">{label}</div>
      {children}
    </div>
  )
}

const choiceRow = 'flex w-full [&>button]:flex-1 [&>button]:justify-center'

function PrintOptionsDialog({ open, onOpenChange, allCount, onPrint }: {
  open: boolean; onOpenChange: (open: boolean) => void; allCount: number
  onPrint: (which: 'one' | 'all', layout: PrintLayout, tone: IdCardTone) => Promise<void>
}) {
  const [which, setWhich] = useState<'one' | 'all'>('one')
  const [layout, setLayout] = useState<PrintLayout>('sheet')
  const [tone, setTone] = useState<IdCardTone>('dark')
  const [busy, setBusy] = useState(false)
  const all = which === 'all' && allCount > 1
  const print = async () => {
    setBusy(true)
    try { await onPrint(all ? 'all' : 'one', layout, tone) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Print ID card</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {allCount > 1 && (
            <Choice label="Cards">
              <SegmentedControl size="lg" className={choiceRow} options={[{ value: 'one', label: 'This card' }, { value: 'all', label: `All cleared (${allCount})` }]} value={which} onChange={setWhich} />
            </Choice>
          )}
          <Choice label="Paper">
            <SegmentedControl size="lg" className={choiceRow} options={[{ value: 'sheet', label: 'A4 sheet' }, { value: 'card', label: 'Card printer' }]} value={layout} onChange={setLayout} />
          </Choice>
          <Choice label="Card colour">
            <SegmentedControl size="lg" className={choiceRow} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'White' }]} value={tone} onChange={setTone} />
          </Choice>
          <p className="text-label leading-snug text-ink-3">In the print window, choose “Actual size” (100%).</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" icon={<Printer size={15} />} loading={busy} onClick={() => { void print() }}>{all ? `Print ${allCount} cards` : 'Print'}</Button>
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
      toast.success(`New card issued for ${worker.name}`, `Card ${data.card.issueNo} is ready to print.`)
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>New card for {worker.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); mutation.mutate() }}>
          <DialogBody className="space-y-4">
            <InlineAlert tone="warning">The old card stops working at once.</InlineAlert>
            <div>
              <label htmlFor="reissue-reason" className="label">Reason</label>
              <select id="reissue-reason" className="field" value={reason} onChange={(event) => setReason(event.target.value)}>
                {[...REISSUE_REASONS, 'Other'].map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            {reason === 'Other' && (
              <div>
                <label htmlFor="reissue-other" className="label">Describe the reason</label>
                <input id="reissue-other" className="field" value={otherReason} maxLength={200} onChange={(event) => setOtherReason(event.target.value)} required minLength={3} />
              </div>
            )}
            <div>
              <label htmlFor="reissue-valid" className="label">Valid until (optional)</label>
              <input id="reissue-valid" type="date" className="field" value={validUntil} min={todayISO()} onChange={(event) => setValidUntil(event.target.value)} aria-describedby="reissue-valid-hint" />
              <p id="reissue-valid-hint" className="mt-1 text-label leading-snug text-ink-3">Empty means until the worker leaves the project.</p>
            </div>
            {mutation.isError && <InlineAlert tone="critical">{(mutation.error as Error).message}</InlineAlert>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={mutation.isPending} disabled={finalReason.length < 3}>Issue new card</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
