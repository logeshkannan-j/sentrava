import type { DashboardData, MonthlyReport } from '../../lib/types'
import type { Tone } from '../../lib/utils'
import { formatCount, latestScore, longMonth, openObservationAge, plural } from './report-format'

/* What the dashboard's site safety board shows: the handful of figures on the board at a site gate.
   Each cell reads as a phrase: the numeral, then what it counts ("12,400 safe man-hours this month"). */

export interface BoardCell {
  key: string
  /** The figure, already formatted. */
  value: string
  /** What the figure counts, continuing from it in lower case: "safe man-hours this month". */
  label: string
  /** One short line of context under the label. */
  note?: string
  /** Set only when the figure needs attention: that sign shape is drawn beside the label. The numeral stays in ink. */
  sign?: Tone
}

/** The board for a project with a monthly safety report. A figure the report does not have is left out, never guessed. */
export function reportBoardCells(report: MonthlyReport): BoardCell[] {
  const data = report.data
  const stats = data.statistics ?? {}
  const obs = data.observations?.month
  const age = openObservationAge(data)
  const score = latestScore(data)
  const cells: BoardCell[] = []
  if (stats.safeManHours) {
    cells.push({ key: 'safe-man-hours', value: formatCount(stats.safeManHours.month), label: 'safe man-hours this month', note: `${formatCount(stats.safeManHours.cumulative)} since start` })
  }
  if (stats.firstAid) {
    // Anything worse than first aid this month is named in the note and marked with the red sign.
    const serious = (stats.medicalTreatment?.month ?? 0) + (stats.permanentDisability?.month ?? 0) + (stats.fatality?.month ?? 0)
    cells.push({
      key: 'first-aid',
      value: formatCount(stats.firstAid.month),
      label: `first-aid ${stats.firstAid.month === 1 ? 'case' : 'cases'} this month`,
      note: serious > 0 ? `and ${plural(serious, 'more serious injury', 'more serious injuries')}` : `${formatCount(stats.firstAid.cumulative)} since start`,
      sign: serious > 0 ? 'critical' : stats.firstAid.month > 0 ? 'warning' : undefined,
    })
  }
  if (stats.nearHits) {
    cells.push({ key: 'near-hits', value: formatCount(stats.nearHits.month), label: `near ${stats.nearHits.month === 1 ? 'hit' : 'hits'} this month`, note: `${formatCount(stats.nearHits.cumulative)} since start` })
  }
  if (obs) {
    cells.push({
      key: 'open-observations',
      value: formatCount(obs.open),
      label: `open ${obs.open === 1 ? 'observation' : 'observations'}`,
      note: obs.open === 0 ? `all ${formatCount(obs.total)} closed` : age ? (age.older > 0 ? `${formatCount(age.older)} open for 7 days or more` : 'all under 7 days old') : `of ${formatCount(obs.total)} raised`,
      sign: obs.open > 0 && age && age.older > 0 ? 'critical' : undefined,
    })
  }
  if (score) {
    cells.push({ key: 'safety-score', value: String(score.score), label: 'safety score out of 100', note: `${longMonth(score.month)}${score.band ? `, rated ${score.band}` : ''}`, sign: score.score < 71 ? 'critical' : undefined })
  }
  // A thin report still gets a board: fill up with the figures it does have.
  if (cells.length < 4 && typeof data.averageManpower === 'number') {
    cells.unshift({ key: 'manpower', value: formatCount(data.averageManpower), label: 'workers on site on average', note: data.daysWorked ? `${data.daysWorked} days worked` : 'this month' })
  }
  if (cells.length < 4 && obs) {
    cells.push({ key: 'observations-raised', value: formatCount(obs.total), label: `${obs.total === 1 ? 'observation' : 'observations'} raised this month`, note: `${formatCount(obs.closed)} closed` })
  }
  return cells
}

/** The same board from the live registers, for a project without a monthly report. */
export function recordsBoardCells(stats: DashboardData['stats']): BoardCell[] {
  const compliance = Number(stats.compliance.toFixed(1))
  return [
    stats.daysSinceLti != null
      ? { key: 'days-without-lti', value: formatCount(stats.daysSinceLti), label: `${stats.daysSinceLti === 1 ? 'day' : 'days'} without a lost-time injury`, note: stats.lostTime === 0 ? 'none on record' : `${plural(stats.lostTime, 'lost-time injury', 'lost-time injuries')} on record` }
      : { key: 'lost-time', value: formatCount(stats.lostTime), label: `lost-time ${stats.lostTime === 1 ? 'injury' : 'injuries'}`, note: 'on record' },
    { key: 'near-misses', value: formatCount(stats.nearMiss), label: `near ${stats.nearMiss === 1 ? 'miss' : 'misses'} reported`, note: stats.incidents === 0 ? 'no incidents recorded' : `of ${plural(stats.incidents, 'incident')} recorded` },
    {
      key: 'open-observations',
      value: formatCount(stats.openObservations),
      label: `open ${stats.openObservations === 1 ? 'observation' : 'observations'}`,
      note: stats.openObservationsOverdue > 0 ? `${formatCount(stats.openObservationsOverdue)} overdue` : stats.openObservations === 0 ? 'nothing open' : 'none overdue',
      sign: stats.openObservationsOverdue > 0 ? 'critical' : undefined,
    },
    { key: 'workers', value: formatCount(stats.workforceInside), label: `${stats.workforceInside === 1 ? 'worker' : 'workers'} on site now`, note: `of ${formatCount(stats.totalWorkforce)} registered` },
    { key: 'compliance', value: `${compliance}%`, label: 'safety compliance', note: `target ${stats.complianceTarget}%`, sign: compliance < stats.complianceTarget ? 'warning' : undefined },
  ]
}

/** One sentence for the strip under the board when there is no monthly report: who is on site and what is waiting. */
export function recordsHeadline(stats: DashboardData['stats'], needingAttention: number) {
  const people = stats.totalWorkforce === 0
    ? 'No workers are registered yet'
    : `${formatCount(stats.workforceInside)} of ${plural(stats.totalWorkforce, 'worker')} ${stats.totalWorkforce === 1 ? 'is' : 'are'} on site`
  const permits = stats.activePermits === 0 ? 'no active permits' : plural(stats.activePermits, 'active permit')
  const attention = needingAttention === 0 ? 'nothing waiting for attention' : `${plural(needingAttention, 'item')} that ${needingAttention === 1 ? 'needs' : 'need'} attention`
  return `${people}, with ${permits} and ${attention}.`
}
