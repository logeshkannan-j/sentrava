import type { DashboardData } from '../../lib/types'

/* Whether the live registers hold anything for each chart. A chart with nothing to draw is left out of a page
   (and a group of charts that are all empty is replaced by one line), so pages ask here before they draw one.
   The same idea for the monthly safety report is `reportHas` in report-format.ts. */

const total = <T,>(rows: T[], value: (row: T) => number) => rows.reduce((sum, row) => sum + value(row), 0)

export const recordsHas = {
  compliance: (d: DashboardData) => d.safetyTrend.length > 0,
  attendance: (d: DashboardData) => d.manpower.length > 0,
  risk: (d: DashboardData) => total(d.riskDistribution, (item) => item.value) > 0,
  permits: (d: DashboardData) => total(d.permitActivity, (item) => item.count) > 0,
  contractors: (d: DashboardData) => d.contractorPerformance.length > 0,
  ncr: (d: DashboardData) => total(d.correctiveActions, (item) => item.value) > 0,
  incidents: (d: DashboardData) => d.stats.incidents > 0 || d.safetyTrend.some((point) => Number(point.lostTime) > 0),
  /** The on-site ring needs registered workers to split. */
  onSite: (d: DashboardData) => d.stats.totalWorkforce > 0,
  /** Progress side by side only says something with more than one project. */
  projects: (d: DashboardData) => d.projects.length > 1,
}
