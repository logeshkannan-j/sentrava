import { ArrowUpRight } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Delta, KpiStrip, KpiTile, StatRing, type KpiItem } from '../ui/kpi'
import { SignMark } from '../ui/primitives'
import type { BoardScore } from './board-cells'

/*
 * The top row of the dashboard: the safety score on an ink tile (the app's one bold element, black and yellow
 * like the brand) and up to four pale figure tiles beside it.
 *
 * The row lays itself out by its own width, not the window's, so it is right with the side menu open or folded:
 *   wide (from 62rem)   one row: the score tile, twice as wide as a figure tile, then the figures
 *   middle (from 36rem) the score tile on the left, the figures two by two beside it
 *   narrow (a phone)    the score tile across the top, the figures two by two under it
 * At every width a figure tile is wide enough for a seven-digit count ("12,34,567").
 */

/** grid-template-columns of the wide row, by how many figure tiles there are. */
const wideColumns: Record<number, string> = {
  1: '@[62rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]',
  2: '@[62rem]:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))]',
  3: '@[62rem]:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]',
  4: '@[62rem]:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]',
}

const boardGrid = 'grid grid-cols-2 gap-3 @xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)]'

/** The ink tile: dark in both themes, with a hairline so it also reads on the dark page. Its colours print as they are. */
const inkTile = 'relative flex h-full w-full items-center rounded-3xl border border-rail-line bg-rail p-4 text-left [print-color-adjust:exact] sm:p-[1.125rem]'

/** The ring with the score, and beside it what it measures, the rating with its sign shape, the month and the change. */
function ScoreBody({ score }: { score: BoardScore }) {
  // Two digits fill the ring; a percentage or a longer figure steps down so it clears the ring's inner edge.
  const figureSize = score.display.length <= 2 ? 'text-d3' : score.display.length <= 4 ? 'text-h2' : 'text-h3'
  return (
    // Everything inside is read on black, so it takes the dark theme's ink, sign and chip colours in both themes.
    <span data-theme="dark" className="flex w-full flex-wrap items-center gap-x-4 gap-y-3 text-ink">
      <StatRing
        value={score.value}
        max={score.max}
        size={104}
        thickness={10}
        tone="warning"
        label={`${score.label}: ${score.display}${score.scale ? ` ${score.scale}` : ''}. ${score.rating}.`}
      >
        <span className={cn('block font-display font-bold leading-none text-ink', figureSize)}>{score.display}</span>
        {score.scale && <span className="mt-1 block text-micro font-semibold text-ink-2">{score.scale}</span>}
      </StatRing>
      <span className="block min-w-[9.5rem] flex-1">
        <span className="block text-label font-semibold text-ink-2">{score.label}</span>
        <span className="mt-1 flex items-start gap-2 font-display text-title font-bold leading-tight text-ink">
          <SignMark tone={score.tone} size={13} className="mt-[0.3rem]" />
          <span>{score.rating}</span>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-ink-2">
          <span>{score.period}</span>
          {score.trend && <Delta trend={score.trend} />}
        </span>
        {score.note && <span className="mt-1 block text-label leading-snug text-ink-2">{score.note}</span>}
      </span>
    </span>
  )
}

/**
 * The safety score on the ink tile. With `onOpen` the whole tile is a button (to the month's report);
 * `openLabel` says where it leads, after the score itself, for people who cannot see the tile.
 */
export function ScoreTile({ score, onOpen, openLabel = 'Open the report', className }: { score: BoardScore; onOpen?: () => void; openLabel?: string; className?: string }) {
  if (!onOpen) return <div className={cn(inkTile, className)}><ScoreBody score={score} /></div>
  const spoken = [`${score.label} ${score.display}${score.scale ? ` ${score.scale}` : ''}`, score.rating, score.period, score.note, openLabel].filter(Boolean).join('. ')
  return (
    <button type="button" onClick={onOpen} aria-label={spoken} className={cn(inkTile, 'cursor-pointer transition-colors hover:bg-rail-2', className)}>
      <ScoreBody score={score} />
      <ArrowUpRight size={17} className="absolute right-3.5 top-3.5 text-rail-text-2" aria-hidden="true" />
    </button>
  )
}

export function SiteBoard({ score, items, onOpenScore, openLabel }: {
  /** The safety score for the ink tile, when the data has one. */
  score?: BoardScore | null
  /** Up to four figures. */
  items: KpiItem[]
  /** Makes the score tile a button. */
  onOpenScore?: () => void
  openLabel?: string
}) {
  const figures = items.slice(0, 4)
  if (!score) return <KpiStrip items={figures} columns={4} label="Site safety figures" />
  const oddLast = figures.length % 2 === 1
  return (
    <section aria-label="Site safety figures" className="@container">
      <div className={cn(boardGrid, wideColumns[figures.length])}>
        <ScoreTile
          score={score}
          onOpen={onOpenScore}
          openLabel={openLabel}
          className={cn('col-span-2 @xl:col-span-1 @[62rem]:row-span-1', figures.length > 2 && '@xl:row-span-2', figures.length === 0 && '@xl:col-span-3')}
        />
        {figures.map((item, index) => (
          <KpiTile key={item.id ?? item.label} item={item} size="md" className={cn(oddLast && index === figures.length - 1 && 'col-span-2 @[62rem]:col-span-1')} />
        ))}
      </div>
    </section>
  )
}

/** The same row while the dashboard loads: the ink tile and four grey tiles in their places. */
export function SiteBoardSkeleton() {
  return (
    <div className="@container" aria-busy="true">
      <div className={cn(boardGrid, wideColumns[4])}>
        <div className={cn(inkTile, 'col-span-2 gap-4 @xl:col-span-1 @xl:row-span-2 @[62rem]:row-span-1')}>
          <span className="size-[6.5rem] shrink-0 rounded-full border-[10px] border-rail-3" />
          <span className="block flex-1 space-y-2.5">
            <span className="block h-3 w-28 max-w-full rounded-sm bg-rail-3" />
            <span className="block h-5 w-24 max-w-full rounded-sm bg-rail-3" />
            <span className="block h-3 w-32 max-w-full rounded-sm bg-rail-3" />
          </span>
        </div>
        {[0, 1, 2, 3].map((index) => <KpiTile key={index} item={{ label: '', value: '' }} size="md" loading />)}
      </div>
    </div>
  )
}
