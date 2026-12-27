import { AlertTriangle, ClipboardCheck, Eye, HeartPulse, ShieldCheck, Users } from 'lucide-react'
import type { KpiItem, KpiTrend } from '../ui/kpi'
import type { DashboardData, MonthlyReport } from '../../lib/types'
import { closedPercent, formatCount, openObservationAge, plural, shortMonth } from './report-format'

/* The figures for the tiles on the dashboard and the monthly report, built from the data in one place so the same
   figure reads the same on both pages. A figure the data does not have is left out, never guessed. A hint is
   given only when it adds a fact: a count since the start, a share, how old the open items are. */

export interface FigureOptions {
  /** Draw the small safety sign on each tile. Leave it off where tiles are narrow, so every label stays on one line. */
  icons?: boolean
}

const finish = (items: Array<KpiItem | null>, options?: FigureOptions): KpiItem[] => items
  .filter((item): item is KpiItem => item !== null)
  .map((item) => (options?.icons === false ? { ...item, icon: undefined } : item))

/** Change between the last two points of a monthly series, with the earlier month's name. */
function lastChange<T extends { month: string }>(series: T[] | undefined, value: (point: T) => number | undefined): KpiTrend | undefined {
  if (!series || series.length < 2) return undefined
  const current = value(series[series.length - 1])
  const previous = value(series[series.length - 2])
  if (typeof current !== 'number' || typeof previous !== 'number') return undefined
  return { value: current - previous, label: `vs ${shortMonth(series[series.length - 2].month)}` }
}

export type ReportFigureKey = 'safeManHours' | 'observations' | 'openObservations' | 'firstAid' | 'nearHits' | 'manpower'

/** The month's figures from the monthly safety report, in the order asked for. */
export function reportKpiItems(report: MonthlyReport, keys: ReportFigureKey[], options?: FigureOptions): KpiItem[] {
  const data = report.data
  const stats = data.statistics ?? {}
  const obs = data.observations?.month
  const age = openObservationAge(data)
  const build: Record<ReportFigureKey, () => KpiItem | null> = {
    safeManHours: () => (stats.safeManHours ? {
      id: 'safe-man-hours', label: 'Safe man-hours', value: stats.safeManHours.month, icon: ShieldCheck, tone: 'success',
      hint: `${formatCount(stats.safeManHours.cumulative)} since start`,
    } : null),
    observations: () => {
      if (!obs) return null
      const share = closedPercent(obs.closed, obs.total)
      return {
        id: 'observations', label: 'Observations', value: obs.total, icon: Eye, tone: 'info',
        progress: obs.total > 0 ? share : undefined, progressTone: share >= 90 ? 'success' : 'warning',
        hint: obs.total > 0 ? `${formatCount(obs.closed)} closed (${share}%), ${formatCount(obs.open)} open` : undefined,
      }
    },
    openObservations: () => (obs ? {
      id: 'open-observations', label: 'Open observations', value: obs.open, icon: ClipboardCheck, tone: age && age.older > 0 ? 'critical' : 'info',
      hint: obs.open === 0
        ? (obs.total > 0 ? `All ${formatCount(obs.total)} closed` : undefined)
        : age ? (age.older > 0 ? `${formatCount(age.older)} open 7 days or more` : 'All under 7 days old') : `of ${formatCount(obs.total)} raised`,
    } : null),
    firstAid: () => {
      if (!stats.firstAid) return null
      // Anything worse than first aid this month is named in the hint and turns the tile red.
      const serious = (stats.medicalTreatment?.month ?? 0) + (stats.permanentDisability?.month ?? 0) + (stats.fatality?.month ?? 0)
      return {
        id: 'first-aid', label: 'First-aid cases', value: stats.firstAid.month, icon: HeartPulse,
        tone: serious > 0 ? 'critical' : stats.firstAid.month > 0 ? 'warning' : 'success', keepTone: serious > 0,
        hint: serious > 0 ? `and ${plural(serious, 'more serious injury', 'more serious injuries')}` : `${formatCount(stats.firstAid.cumulative)} since start`,
      }
    },
    nearHits: () => {
      if (!stats.nearHits) return null
      const highPotential = stats.highPotential?.month ?? 0
      return {
        id: 'near-hits', label: 'Near hits', value: stats.nearHits.month, icon: AlertTriangle, tone: highPotential > 0 ? 'warning' : 'info',
        hint: `${formatCount(stats.nearHits.cumulative)} since start${highPotential > 0 ? `, ${formatCount(highPotential)} high-potential` : ''}`,
      }
    },
    manpower: () => (typeof data.averageManpower === 'number' ? {
      id: 'manpower', label: 'Average manpower', value: data.averageManpower, icon: Users, tone: 'info',
      trend: lastChange(data.manpowerTrend, (point) => point.averageManpower),
      hint: data.daysWorked ? `${data.daysWorked} days worked` : undefined,
    } : null),
  }
  return finish(keys.map((key) => build[key]()), options)
}

export type RecordsFigureKey = 'daysWithoutLti' | 'nearMisses' | 'openObservations' | 'workers'

/** The same kind of figures from the live registers, for a project without a monthly report. */
export function recordsKpiItems(stats: DashboardData['stats'], keys: RecordsFigureKey[], options?: FigureOptions): KpiItem[] {
  const build: Record<RecordsFigureKey, () => KpiItem | null> = {
    // "LTI" is spelled out in the hint. Where lost-time injuries are not tracked by day, the count stands in.
    daysWithoutLti: () => (stats.daysSinceLti != null ? {
      id: 'days-without-lti', label: 'Days without LTI', value: stats.daysSinceLti, icon: ShieldCheck, tone: 'success',
      hint: stats.lostTime === 0 ? 'No lost-time injury on record' : `${plural(stats.lostTime, 'lost-time injury', 'lost-time injuries')} on record`,
    } : {
      id: 'lost-time', label: 'Lost-time injuries', value: stats.lostTime, icon: ShieldCheck, tone: stats.lostTime > 0 ? 'critical' : 'success',
    }),
    nearMisses: () => ({
      id: 'near-misses', label: 'Near misses', value: stats.nearMiss, icon: AlertTriangle, tone: 'info',
      hint: stats.incidents > 0 ? `of ${plural(stats.incidents, 'incident')} recorded` : undefined,
    }),
    openObservations: () => ({
      id: 'open-observations', label: 'Open observations', value: stats.openObservations, icon: ClipboardCheck,
      tone: stats.openObservationsOverdue > 0 ? 'critical' : 'info',
      hint: stats.openObservationsOverdue > 0 ? `${formatCount(stats.openObservationsOverdue)} overdue` : undefined,
    }),
    workers: () => ({
      id: 'workers', label: 'Workers on site', value: stats.workforceInside, icon: Users, tone: 'info',
      hint: stats.totalWorkforce > 0 ? `of ${formatCount(stats.totalWorkforce)} registered` : undefined,
    }),
  }
  return finish(keys.map((key) => build[key]()), options)
}
