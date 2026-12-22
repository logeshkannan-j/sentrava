import {
  CalendarDays, ClipboardCheck, Download, ExternalLink, FileBarChart, FileSearch, FileSpreadsheet, FileText,
  FlaskConical, HeartPulse, Info, Presentation, Search, SearchX, ShieldCheck, X, type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import {
  canPreviewInBrowser, downloadSections, fileTypeMeta, filterCardsByTitle, formatFileSize, groupArchiveCards,
  sortCardsByFormNumber, type DownloadFileEntry, type DownloadFileType, type DownloadFormCard, type DownloadSection, type DownloadSectionId,
} from '../lib/downloads'
import { cn } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { Tabs } from '../components/ui/tabs'
import { EmptyState } from '../components/ui/states'

const SECTION_ICONS: Record<DownloadSectionId, LucideIcon> = {
  'work-permits': ShieldCheck,
  checklists: ClipboardCheck,
  audits: FileSearch,
  'worker-fitness': HeartPulse,
  coshh: FlaskConical,
  monthly: FileBarChart,
}

const FILE_ICONS: Record<DownloadFileType, LucideIcon> = {
  pdf: FileText,
  xlsx: FileSpreadsheet,
  xlsm: FileSpreadsheet,
  pptx: Presentation,
}

function openFile(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}

function downloadFromUrl(url: string, fileName: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener noreferrer'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

function FileActions({ card, file }: { card: DownloadFormCard; file: DownloadFileEntry }) {
  if (!file.available || !file.url) return null
  const url = file.url
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      {canPreviewInBrowser(file.type) && (
        <Button variant="secondary" icon={<ExternalLink size={14} aria-hidden="true" />} onClick={() => openFile(url)} aria-label={`View ${card.title} in a new tab`}>
          View
        </Button>
      )}
      <Button
        variant="secondary"
        icon={<Download size={14} aria-hidden="true" />}
        onClick={() => downloadFromUrl(url, file.fileName)}
        aria-label={`Download ${card.title} (${fileTypeMeta(file.type).label})`}
        title={`Download ${file.fileName}`}
      >
        Download
      </Button>
    </div>
  )
}

function FileBlock({ card, file }: { card: DownloadFormCard; file: DownloadFileEntry }) {
  const meta = fileTypeMeta(file.type)
  const noteId = file.note ? `${card.id}-${file.fileName}-note` : undefined
  const size = formatFileSize(file.sizeBytes)
  return (
    <div className="border-t border-line-soft pt-3 first:border-t-0 first:pt-0" aria-describedby={noteId} title={file.available ? file.fileName : undefined}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge tone="neutral">{meta.label}</Badge>
        {file.label && <span className="text-label font-semibold text-ink-2">{file.label}</span>}
        {file.available && size && <span className="text-label font-medium text-ink-3">{size}</span>}
        {!file.available && <span className="text-label font-semibold text-ink-3">Coming soon</span>}
      </div>
      {file.note && (
        <div id={noteId} className="mt-1.5 flex items-start gap-1.5 text-label leading-snug text-ink-2">
          <SignMark tone="warning" size={11} className="mt-1" />
          <span>{file.note}</span>
        </div>
      )}
      <FileActions card={card} file={file} />
    </div>
  )
}

function FormCard({ card }: { card: DownloadFormCard }) {
  const primaryType = card.files[0]?.type ?? 'pdf'
  const Icon = FILE_ICONS[primaryType]
  return (
    <article className="surface flex h-full flex-col p-4 sm:p-5" aria-label={card.title}>
      <div className="flex items-start justify-between gap-3">
        <Icon size={22} strokeWidth={1.8} className="shrink-0 text-ink-3" aria-hidden="true" />
        {card.formNumber && (
          <span className="rounded-sm bg-surface-3 px-2 py-0.5 font-mono text-meta font-bold text-ink-2" title={`Form number ${card.formNumber}`}>
            Form {card.formNumber}
          </span>
        )}
      </div>
      <h3 className="mt-3 font-display text-sub font-semibold leading-snug text-ink">{card.title}</h3>
      <p className="mt-1.5 text-ui leading-relaxed text-ink-2">{card.description}</p>
      <div className="mt-auto space-y-3 pt-4">
        {card.files.map((file) => <FileBlock key={file.fileName} card={card} file={file} />)}
      </div>
    </article>
  )
}

function GroupHeading({ title, description, count, noun = 'form' }: { title: string; description?: string; count: number; noun?: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <h2 className="font-display text-title font-semibold text-ink">{title}</h2>
        {description && <p className="mt-1 max-w-[70ch] text-ui leading-relaxed text-ink-2">{description}</p>}
      </div>
      <Badge tone="neutral">{count} {noun}{count === 1 ? '' : 's'}</Badge>
    </div>
  )
}

function ArchiveGroup({ cards }: { cards: DownloadFormCard[] }) {
  const years = groupArchiveCards(cards)
  return (
    <div className="space-y-4">
      {years.map((year) => (
        <section key={year.year} className="surface-flat overflow-hidden" aria-label={`Year ${year.year}`}>
          <div className="flex items-center gap-2 border-b border-line-soft bg-surface-2 px-4 py-3">
            <CalendarDays size={16} className="text-ink-3" aria-hidden="true" />
            <h3 className="font-display text-sub font-semibold text-ink">{year.year}</h3>
            <span className="text-label text-ink-3">{year.months.length} {year.months.length === 1 ? 'month' : 'months'}</span>
          </div>
          <div className="space-y-4 p-3 sm:p-4">
            {year.months.map((month) => (
              <div key={month.month}>
                <div className="mb-2.5 flex items-center gap-2">
                  <span className="text-label font-semibold text-ink">{month.monthLabel} {year.year}</span>
                  <span className="h-px flex-1 bg-line-soft" aria-hidden="true" />
                  <span className="text-meta font-medium text-ink-3">{month.cards.length} {month.cards.length === 1 ? 'report' : 'reports'}</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {month.cards.map((card) => <FormCard key={card.id} card={card} />)}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

export function DownloadsPage({ section }: { section?: DownloadSection }) {
  const { navigate } = useApp()
  const active = section ?? downloadSections[0]
  const [query, setQuery] = useState('')

  // Start each section page with a clean search so results never leak between sections.
  useEffect(() => { setQuery('') }, [active.id])

  const summary = useMemo(() => {
    const allCards = active.groups.flatMap((group) => group.cards)
    const matchedCards = active.groups.map((group) => filterCardsByTitle(group.cards, query))
    const matchCount = matchedCards.reduce((sum, cards) => sum + cards.length, 0)
    return { total: allCards.length, matched: matchCount, hadQuery: query.trim().length > 0 }
  }, [active, query])

  const hasResults = summary.matched > 0

  return (
    <div className="space-y-5">
      <PageHeader title={active.name} description={active.description} />

      <nav aria-label="Downloads sections">
        <Tabs
          tabs={downloadSections.map((item) => {
            const Icon = SECTION_ICONS[item.id]
            return { id: item.id, label: item.name, icon: <Icon size={15} strokeWidth={1.9} aria-hidden="true" /> }
          })}
          value={active.id}
          onValueChange={(id) => { const target = downloadSections.find((item) => item.id === id); if (target) navigate(target.navKey) }}
        />
      </nav>

      {/* Search box at the top of the Downloads area — filters every card in this section by title. */}
      <div className="surface p-3 sm:p-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${active.name.toLowerCase()} by title…`}
              aria-label="Search forms by title"
              className="field h-10 !pl-10 !pr-10"
              autoComplete="off"
              spellCheck={false}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-0.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 text-label font-medium text-ink-3 sm:justify-end" role="status" aria-live="polite">
            <span>
              {summary.hadQuery
                ? `${summary.matched} of ${summary.total} match`
                : `${summary.total} ${summary.total === 1 ? 'form' : 'forms'}`}
            </span>
          </div>
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-label leading-relaxed text-ink-3">
          <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>PDF forms open in a new tab or download. Excel and PowerPoint files download only: open them in Excel or PowerPoint.</span>
        </p>
      </div>

      {!hasResults ? (
        <div className="surface">
          <EmptyState
            icon={<SearchX size={21} />}
            title="No forms match your search"
            description={`Nothing in ${active.name} matches “${query.trim()}”. Try a shorter word, check the spelling, or clear the search.`}
            action={(
              <Button variant="secondary" icon={<X size={14} aria-hidden="true" />} onClick={() => setQuery('')}>Clear search</Button>
            )}
          />
        </div>
      ) : (
        <div className={cn('space-y-6', active.groups.length > 1 && 'pt-1')}>
          {active.groups.map((group, groupIndex) => {
            const filtered = filterCardsByTitle(group.cards, query)
            if (!filtered.length) return null
            const heading = group.title
              ? <GroupHeading title={group.title} description={group.description} count={filtered.length} noun={group.archive ? 'report' : 'form'} />
              : null
            if (group.archive) {
              return (
                <section key={group.id} aria-label={group.title ?? 'Archive'}>
                  {heading}
                  <ArchiveGroup cards={filtered} />
                </section>
              )
            }
            return (
              <section key={group.id} aria-label={group.title ?? active.name}>
                {heading}
                <div className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3', groupIndex > 0 && !group.title && 'mt-6')}>
                  {sortCardsByFormNumber(filtered).map((card) => <FormCard key={card.id} card={card} />)}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
