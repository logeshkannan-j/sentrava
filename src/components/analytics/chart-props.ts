import { chartTooltipItemStyle, chartTooltipLabelStyle, chartTooltipStyle } from '../ui/chart-kit'

/* Small pieces every chart here shares, kept apart from the chart files so those export only components. */

/** Props Recharts passes to a custom bar or line label. */
export interface MarkLabelProps { x?: number | string; y?: number | string; width?: number | string; index?: number; value?: unknown }

/** The one hue used for a single measure: the action blue of the chart tokens. */
export const seriesColor = 'var(--chart-gold)'

/** Axis numbers: thousands shortened ("12K") so the axis stays narrow. */
export const compactTick = (value: number) => (Math.abs(value) >= 10000 ? `${Math.round(value / 1000)}K` : value.toLocaleString('en-IN'))

/** Hover tooltip in the shared chart style, with a quiet band behind the bar under the pointer. */
export const tooltipProps = {
  contentStyle: chartTooltipStyle,
  labelStyle: chartTooltipLabelStyle,
  itemStyle: chartTooltipItemStyle,
  cursor: { fill: 'var(--surface-2)', opacity: 0.7 },
}

/** The same tooltip for line charts: a thin vertical line under the pointer instead of a band. */
export const lineTooltipProps = { ...tooltipProps, cursor: { stroke: 'var(--border)', strokeWidth: 1 } }

/** A target or threshold line: dashed, in the secondary text colour, never a series colour. */
export const referenceLineProps = { stroke: 'var(--text-2)', strokeWidth: 1.5, strokeDasharray: '6 4', strokeOpacity: 0.6 }

/** The words on a target or threshold line. */
export const referenceLabelStyle = { fill: 'var(--text-2)', fontSize: 12, fontWeight: 600 }
