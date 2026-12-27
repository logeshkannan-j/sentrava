import type { KpiItem, KpiTrend } from '../ui/kpi'
import type { DashboardData, MonthlyReport } from '../../lib/types'
import type { Tone } from '../../lib/utils'
import { recordsKpiItems, reportKpiItems } from './kpi-items'
import { formatCount, formatDecimal, latestScore, longMonth, monthName, plural, previousScore, scoreTone, shortMonth, spellMonth } from './report-format'

/* What the top row of the dashboard shows: the safety score in the dark tile, and the four figures beside it.
   A figure the data does not have is left out, never guessed. */

/** The score in the dark tile's ring, with its rating. */
export interface BoardScore {
  /** The number in the middle of the ring, already formatted ("79", "87.1%"). */
  display: string
  value: number
  max: number
  /** Small words under the number, inside the ring ("out of 100"). Left out for a percentage. */
  scale?: string
  /** What the ring measures: "Site safety score", "Safety compliance". */
  label: string
  /** The rating in words, drawn with the sign shape of `tone`: "Rated OK", "Meets the 95% target". */
  rating: string
  tone: Tone
  /** The month the score belongs to, written out ("October 2026"). */
  period: string
  /** Change since the month before. */
  trend?: KpiTrend
  /** A few words of context, such as when the score is older than the figures beside it ("November was not scored"). */
  note?: string
}

/** The score for a project with a monthly safety report: the latest scored month, with the report's own rating band. */
export function reportBoardScore(report: MonthlyReport): BoardScore | null {
  const data = report.data
  const score = latestScore(data)
  if (!score) return null
  const previous = previousScore(data)
  return {
    display: String(score.score),
    value: score.score,
    max: 100,
    scale: 'out of 100',
    label: 'Site safety score',
    rating: score.band ? `Rated ${score.band}` : `${score.score} out of 100`,
    tone: scoreTone(score.score),
    period: longMonth(score.month),
    trend: previous ? { value: score.score - previous.score, label: `vs ${shortMonth(previous.month)}` } : undefined,
    note: score.month !== report.month ? `${monthName(report.month)} was not scored` : undefined,
  }
}

/** The score from the live registers: the latest month's safety compliance against the target. */
export function recordsBoardScore(stats: DashboardData['stats'], trend: DashboardData['safetyTrend']): BoardScore | null {
  const latest = trend[trend.length - 1]
  if (!latest || !Number.isFinite(Number(latest.score))) return null
  const previous = trend[trend.length - 2]
  const value = Number(latest.score)
  const target = stats.complianceTarget
  const meets = value >= target
  const gap = Math.round((target - value) * 10) / 10
  return {
    display: `${formatDecimal(value)}%`,
    value,
    max: 100,
    label: 'Safety compliance',
    rating: meets ? `Meets the ${target}% target` : `${formatDecimal(gap)} ${gap === 1 ? 'point' : 'points'} below the ${target}% target`,
    tone: meets ? 'success' : 'warning',
    period: spellMonth(latest.name),
    trend: previous ? { value: Math.round((value - Number(previous.score)) * 10) / 10, label: `vs ${previous.name}` } : undefined,
    note: trend.length > 2 ? `${trend.length}-month average ${formatDecimal(stats.compliance)}%` : undefined,
  }
}

/**
 * The four figures beside the score for a project with a monthly safety report. They carry no sign icons: the
 * tiles are narrow there, and every label has to stay on one line. A thin report fills up with what it does have.
 */
export function reportBoardCells(report: MonthlyReport): KpiItem[] {
  const main = reportKpiItems(report, ['safeManHours', 'firstAid', 'nearHits', 'openObservations'], { icons: false })
  if (main.length >= 4) return main
  const [manpower] = reportKpiItems(report, ['manpower'], { icons: false })
  const [raised] = reportKpiItems(report, ['observations'], { icons: false })
  return [...(manpower ? [manpower] : []), ...main, ...(raised ? [raised] : [])].slice(0, 4)
}

/** The same four from the live registers, for a project without a monthly report. */
export function recordsBoardCells(stats: DashboardData['stats']): KpiItem[] {
  return recordsKpiItems(stats, ['daysWithoutLti', 'nearMisses', 'openObservations', 'workers'], { icons: false })
}

/** One sentence under the dashboard's title when there is no monthly report: where the permits to work stand. */
export function recordsHeadline(stats: DashboardData['stats']) {
  const active = stats.activePermits === 0 ? 'No permits are active' : `${plural(stats.activePermits, 'permit')} ${stats.activePermits === 1 ? 'is' : 'are'} active`
  const more = [
    stats.pendingPermitApprovals > 0 && `${formatCount(stats.pendingPermitApprovals)} ${stats.pendingPermitApprovals === 1 ? 'is' : 'are'} waiting for approval`,
    stats.expiringPermits > 0 && `${formatCount(stats.expiringPermits)} ${stats.expiringPermits === 1 ? 'expires' : 'expire'} soon`,
  ].filter(Boolean) as string[]
  if (!more.length) return `${active}.`
  return `${active}, ${more.join(' and ')}.`
}
