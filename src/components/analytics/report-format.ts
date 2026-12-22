import type { MonthlyReport, MonthlyReportData } from '../../lib/types'

/* Formatting and summary helpers for the monthly safety report, kept apart from the chart
   components so those files export only components. */

/** Share of items closed, as a percentage. Rounded, but never shown as 100% while some are still open,
    or as 0% once some are closed. */
export function closedPercent(closed: number, total: number) {
  if (!(total > 0)) return 0
  const share = (closed / total) * 100
  const rounded = Math.round(share)
  if (rounded >= 100 && closed < total) return Math.floor(share * 10) / 10
  if (rounded <= 0 && closed > 0) return Math.ceil(share * 10) / 10
  return rounded
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const formatCount = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-IN') : '—')

/** "2026-11" → "Nov" (or "Nov 2026" with the year). */
export function shortMonth(month: string, withYear = false) {
  const [year, number] = month.split('-')
  const name = MONTHS[Number(number) - 1] ?? month
  return withYear ? `${name} ${year}` : name
}

/** "2026-11" → "November 2026". */
export function longMonth(month: string) {
  const [year, number] = month.split('-')
  return `${LONG_MONTHS[Number(number) - 1] ?? month} ${year}`
}

/** "Apr–Nov 2026", or "Dec 2026–Jan 2027" across years. */
export function monthRange(months: string[]) {
  if (!months.length) return ''
  const first = months[0]
  const last = months[months.length - 1]
  if (first === last) return longMonth(first)
  return first.slice(0, 4) === last.slice(0, 4)
    ? `${shortMonth(first)}–${shortMonth(last)} ${last.slice(0, 4)}`
    : `${shortMonth(first, true)}–${shortMonth(last, true)}`
}

/** One-sentence summary of the month for the dashboard hero. */
export function reportHeadline(report: MonthlyReport, projectName: string) {
  const data = report.data
  const parts: string[] = []
  const obs = data.observations?.month
  if (obs) {
    const under7 = data.observations?.openAgeing?.find((bucket) => /under 7|< ?7/i.test(bucket.label))?.count
    const openNote = obs.open === 0 ? 'none left open' : `${formatCount(obs.open)} still open${under7 === obs.open ? ' (all under 7 days old)' : ''}`
    parts.push(`${projectName} closed ${closedPercent(obs.closed, obs.total)}% of ${formatCount(obs.total)} safety observations in ${longMonth(report.month)}, with ${openNote}.`)
  } else {
    parts.push(`${projectName} safety performance for ${longMonth(report.month)}.`)
  }
  const stats = data.statistics
  const injuries: string[] = []
  if (stats?.firstAid) injuries.push(stats.firstAid.month === 1 ? '1 first-aid case' : `${formatCount(stats.firstAid.month)} first-aid cases`)
  if (stats?.nearHits) injuries.push(stats.nearHits.month === 0 ? 'no near hits' : `${formatCount(stats.nearHits.month)} near hit${stats.nearHits.month === 1 ? '' : 's'}`)
  if (stats?.safeManHours) parts.push(`The site worked ${formatCount(stats.safeManHours.month)} safe man-hours${injuries.length ? ` with ${injuries.join(' and ')}` : ''}.`)
  else if (injuries.length) parts.push(`It recorded ${injuries.join(' and ')}.`)
  return parts.join(' ')
}

/** The latest month that has a score, and its rating band. */
export function latestScore(data: MonthlyReportData) {
  const scored = (data.scoreTrend ?? []).filter((point): point is { month: string; score: number } => typeof point.score === 'number')
  const latest = scored[scored.length - 1]
  if (!latest) return null
  const band = data.scoreBands?.find((item) => latest.score >= item.min && latest.score <= item.max)?.label
  return { ...latest, band }
}

/** Months in the score series that the report left blank. */
export function unscoredMonths(data: MonthlyReportData) {
  return (data.scoreTrend ?? []).filter((point) => typeof point.score !== 'number').map((point) => point.month)
}

/** True when the report has enough data for each card (cards with nothing to show are skipped). */
export const reportHas = {
  manpower: (report: MonthlyReport) => Boolean(report.data.manpowerTrend?.length),
  score: (report: MonthlyReport) => Boolean(report.data.scoreTrend?.some((point) => typeof point.score === 'number')),
  training: (report: MonthlyReport) => Boolean(report.data.trainingTrend?.length),
  hazards: (report: MonthlyReport) => Boolean(report.data.observations?.byHazard?.some((item) => item.count > 0)),
  staff: (report: MonthlyReport) => Boolean(report.data.observations?.byStaff?.length),
  causes: (report: MonthlyReport) => Boolean(report.data.observations?.byCause?.length),
}
