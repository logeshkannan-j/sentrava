import { chartAxisStroke, chartAxisTick, chartGridStroke, chartMuted, chartSeries, chartTooltipItemStyle, chartTooltipLabelStyle, chartTooltipStyle } from '../ui/chart-kit'

/* Small pieces every chart here shares, kept apart from the chart files so those export only components. */

/** Props Recharts passes to a custom bar or line label. */
export interface MarkLabelProps { x?: number | string; y?: number | string; width?: number | string; height?: number | string; index?: number; value?: unknown }

/** The one hue used for a single measure: series slot 1. */
export const seriesColor = chartSeries[0]

/** Earlier periods beside the current one, which takes slot 1. */
export const earlierColor = chartMuted

/** Closed and open: series slots 1 and 2, the same pair everywhere in the app. Slot 3 is "in progress". */
export const closedColor = chartSeries[0]
export const openColor = chartSeries[1]
export const progressColor = chartSeries[2]

/** Axis numbers: thousands shortened ("12K") so the axis stays narrow. */
export const compactTick = (value: number) => (Math.abs(value) >= 10000 ? `${Math.round(value / 1000)}K` : value.toLocaleString('en-IN'))

/** The x axis under columns and lines: ink-coloured ticks, a hairline baseline, no tick marks. */
export const xAxisProps = { tick: chartAxisTick, tickLine: false, axisLine: { stroke: chartAxisStroke }, dy: 6 } as const

/** The value axis: ticks only, no line (the gridlines carry the scale). */
export const yAxisProps = { tick: chartAxisTick, tickLine: false, axisLine: false } as const

/** Solid hairline gridlines, horizontal only. */
export const gridProps = { stroke: chartGridStroke, vertical: false } as const

/** Hover tooltip in the shared chart style, with a quiet band behind the bar under the pointer. */
export const tooltipProps = {
  contentStyle: chartTooltipStyle,
  labelStyle: chartTooltipLabelStyle,
  itemStyle: chartTooltipItemStyle,
  cursor: { fill: 'var(--surface-2)', opacity: 0.7 },
  // A tooltip left open under a resting pointer stays off the paper.
  wrapperClassName: 'print:hidden!',
}

/** The same tooltip for line charts: a thin vertical line under the pointer instead of a band. */
export const lineTooltipProps = { ...tooltipProps, cursor: { stroke: 'var(--border-strong)', strokeWidth: 1 } }

/** A target or threshold line: dashed, in the secondary text colour, never a series colour. */
export const referenceLineProps = { stroke: 'var(--text-2)', strokeWidth: 1.5, strokeDasharray: '6 4', strokeOpacity: 0.7 }

/** The words on a target or threshold line. */
export const referenceLabelStyle = { fill: 'var(--text-2)', fontSize: 12, fontWeight: 600 }

/** A dot on a line: filled with the series colour, ringed in the surface colour so it stays clear where lines cross. */
export const lineDot = (color: string) => ({ r: 4, fill: color, fillOpacity: 1, stroke: 'var(--surface)', strokeWidth: 2 })
export const lineActiveDot = (color: string) => ({ r: 6, fill: color, stroke: 'var(--surface)', strokeWidth: 2 })

/** Text written on a chart (the value at the end of a line, on the cap of a column): ink, never the series colour. */
export const markText = { fill: 'var(--text)', fontSize: 13, fontWeight: 700 } as const

/**
 * Hover card for bars drawn in HTML (ranked bars, closure bars): hidden until the row is hovered or holds focus,
 * styled like the Recharts tooltip. Decorative copy of the visible figures, so it is hidden from screen readers
 * and never printed.
 */
export const hoverTipClass = 'pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 hidden min-w-[10rem] max-w-[18rem] rounded-lg border border-[var(--chart-tooltip-border)] bg-[var(--chart-tooltip)] px-3 py-2 text-left shadow-pop group-hover:block group-focus-within:block print:hidden!'
