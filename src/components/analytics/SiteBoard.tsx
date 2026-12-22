import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { SignMark } from '../ui/primitives'
import type { BoardCell } from './board-cells'

/*
 * The site safety board: the dashboard's one bold element, modelled on the board at a site gate.
 * An asphalt panel (always dark), the site name, one yellow rule, then the month's figures in large
 * condensed numerals divided by thin lines. Under it, a light strip with one sentence and the actions.
 * Nothing on it moves: the figures are simply there when the page opens.
 *
 * Every numeral is the same size, and that size is the largest step of the type scale at which the
 * longest figure still fits its cell, so a seven-digit man-hours count never runs into its neighbour.
 */

/** The steps of the type scale a numeral may use, largest first (rem at the default text size). */
const numeralSizes = [
  { className: 'text-d1', rem: 4 },
  { className: 'text-d2', rem: 3 },
  { className: 'text-d3', rem: 2.5 },
  { className: 'text-h1', rem: 2.125 },
  { className: 'text-h2', rem: 1.75 },
  { className: 'text-h3', rem: 1.5 },
  { className: 'text-title', rem: 1.3125 },
]

/** Width of a figure in em in the condensed display face with fixed-width numerals (measured: a digit is 0.53em wide). */
const numeralEm = (value: string) => [...value].reduce((sum, char) => sum + (/\d/.test(char) ? 0.532 : char === '%' ? 0.76 : /[.,]/.test(char) ? 0.245 : 0.62), 0)

interface BoardLayout {
  /** grid-template-columns */
  columns: string
  /** How many grid columns each cell covers. */
  spans: number[]
  /** Side padding of a cell in rem (and its class). */
  roomy: boolean
  /** The numeral's size class. */
  size: string
}

/**
 * Lays the cells out for a board `width` rem wide:
 *   wide    one row; a cell with a long figure gets a wider column
 *   middle  five cells as three over two
 *   narrow  two columns (a phone); an odd last cell takes the full row
 */
function boardLayout(cells: BoardCell[], width: number | null): BoardLayout {
  const count = cells.length
  const ems = cells.map((cell) => numeralEm(cell.value))
  const smallest = numeralSizes[numeralSizes.length - 1].className
  /** The largest size, no bigger than `cap` rem, at which every figure fits its slot. */
  const fit = (slots: number[], padding: number, cap: number) => numeralSizes.find((size) => size.rem <= cap && ems.every((em, index) => em * size.rem + padding <= slots[index]))?.className
  const narrow = (): BoardLayout => {
    const spans = cells.map((_, index) => (count % 2 === 1 && index === count - 1 ? 2 : 1))
    const size = width == null ? smallest : fit(spans.map((span) => (width * span) / 2), 2.1, 3) ?? smallest
    return { columns: 'repeat(2, minmax(0, 1fr))', spans, roomy: false, size }
  }
  if (width == null || count < 2) return narrow()
  if (width >= 48) {
    // Each column is as wide as its figure needs at the largest size, and never too narrow for its label.
    const weights = ems.map((em) => Math.max(9.5, em * 4 + 2.6))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    const size = fit(weights.map((weight) => (width * weight) / total), 2.6, width >= 60 ? 4 : 3)
    if (size) return { columns: weights.map((weight) => `minmax(0, ${weight.toFixed(2)}fr)`).join(' '), spans: cells.map(() => 1), roomy: true, size }
  }
  if (width >= 34 && (count === 5 || count === 3)) {
    const spans = count === 5 ? [2, 2, 2, 3, 3] : [2, 2, 2]
    const size = fit(spans.map((span) => (width * span) / 6), 2.6, 3)
    if (size) return { columns: 'repeat(6, minmax(0, 1fr))', spans, roomy: true, size }
  }
  return narrow()
}

/** The board's own width in rem, measured before the first paint and again whenever it changes. */
function useWidthInRem() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      setWidth(Math.round((element.clientWidth / rem) * 10) / 10)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

export function SiteBoard({ siteName, caption, date, cells, summary, actions }: {
  /** The page's title: the site this board belongs to. */
  siteName: string
  /** What the board covers, e.g. "Site safety board, November 2026". */
  caption: string
  /** Today's date, written out. */
  date: string
  cells: BoardCell[]
  /** One plain sentence under the board. */
  summary: ReactNode
  /** At most two buttons; exactly one of them is the page's primary button. */
  actions?: ReactNode
}) {
  const [ref, width] = useWidthInRem()
  const layout = boardLayout(cells, width)
  return (
    <section aria-label="Site safety board">
      <div ref={ref} data-theme="dark" className="overflow-hidden rounded-t-xl border border-line bg-sidebar text-ink">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 px-4 pb-4 pt-4 sm:px-5 sm:pt-5">
          <div className="min-w-0">
            <h1 className="font-display text-h2 font-bold leading-[1.05] text-ink sm:text-h1">{siteName}</h1>
            <p className="mt-1 text-ui text-ink-2">{caption}</p>
          </div>
          <p className="text-label text-ink-2">{date}</p>
        </div>
        <div className="lane-line" aria-hidden="true" />
        {cells.length > 0 && (
          <ul className="-mb-px -mr-px grid" style={{ gridTemplateColumns: layout.columns }}>
            {cells.map((cell, index) => (
              <li key={cell.key} className={cn('min-w-0 border-b border-r border-line', layout.roomy ? 'px-5 py-5' : 'p-4')} style={{ gridColumn: `span ${layout.spans[index]}` }}>
                <div className={cn('tabular font-display font-bold text-ink', layout.size, 'leading-none')}>{cell.value}</div>
                <div className="mt-2 flex items-start gap-1.5 text-label font-semibold leading-snug text-ink">
                  {cell.sign && <SignMark tone={cell.sign} size={11} className="mt-[0.22rem]" />}
                  <span>{cell.sign && <span className="sr-only">Needs attention: </span>}{cell.label}</span>
                </div>
                {cell.note && <div className="mt-0.5 text-label leading-snug text-ink-2">{cell.note}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-3 rounded-b-xl border border-t-0 border-line bg-surface px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
        <p className="max-w-[70ch] text-body leading-snug text-ink">{summary}</p>
        {actions && <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">{actions}</div>}
      </div>
    </section>
  )
}
