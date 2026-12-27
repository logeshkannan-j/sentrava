import { useQuery } from '@tanstack/react-query'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Gauge, ShieldAlert, TrendingUp } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { getDashboard, getOverview } from '../lib/api'
import { cn, formatDateTime, type Tone } from '../lib/utils'
import { PageHeader, Panel, ProgressBar, SignMark } from '../components/ui/primitives'
import { ChartCard, ChartLegend, chartSeries } from '../components/ui/chart-kit'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { ErrorState, Skeleton } from '../components/ui/states'
import { RankedBars, ReportCard } from '../components/analytics/ReportCharts'
import { gridProps, lineActiveDot, lineDot, lineTooltipProps, markText, referenceLabelStyle, referenceLineProps, xAxisProps, yAxisProps, type MarkLabelProps } from '../components/analytics/chart-props'
import { formatCount, formatDecimal, plural } from '../components/analytics/report-format'

/*
 * Predictive risk: a risk index worked out from today's records, what adds to it, what to do first, and where
 * the compliance score is heading. The page says once, under its title, that it is a guide and not a formal
 * risk assessment. An indicator that adds nothing is named in one line, not drawn as an empty bar; the zones
 * are left out until the site has zones.
 */

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value))

/** Height of the outlook chart, in px. */
const OUTLOOK_HEIGHT = 260

/** The two outlook lines: series slots 1 and 2, in that order. */
const withActionsColor = chartSeries[0]
const noActionColor = chartSeries[1]

const zoneTone = (level: string): Tone => (level === 'High' ? 'critical' : level === 'Elevated' ? 'warning' : level === 'Moderate' ? 'gold' : 'success')

/** "a, b and c" */
const listWords = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] ?? '')

export function PredictiveRiskPage() {
  const { projectId } = useApp()
  const dashQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const overviewQuery = useQuery({ queryKey: ['overview', projectId], queryFn: ({ signal }) => getOverview(signal) })
  const d = dashQuery.data
  const overview = overviewQuery.data

  if (dashQuery.isLoading || overviewQuery.isLoading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title="Predictive risk" />
        <KpiStrip items={[]} loading columns={3} />
        <Skeleton className="h-[320px] rounded-2xl" />
      </div>
    )
  }
  if (dashQuery.isError || overviewQuery.isError || !d || !overview) {
    return <div className="surface mx-auto mt-8 max-w-xl p-6"><ErrorState message={(dashQuery.error as Error)?.message ?? (overviewQuery.error as Error)?.message ?? 'Risk model data could not be loaded.'} onRetry={() => { void dashQuery.refetch(); void overviewQuery.refetch() }} /></div>
  }

  const s = d.stats
  const avgContractor = d.contractorPerformance.length ? d.contractorPerformance.reduce((sum, item) => sum + item.compliance, 0) / d.contractorPerformance.length : 100

  // Transparent deterministic leading-indicator model (0–100, higher = more risk). `short` names an indicator
  // in the one line that lists those adding nothing.
  const drivers = [
    { label: 'Overdue observations', short: 'overdue observations', weight: clamp(s.openObservationsOverdue * 9, 0, 22), max: 22, detail: `${formatCount(s.openObservationsOverdue)} of ${plural(s.openObservations, 'open observation')} past due` },
    { label: 'Open non-conformances and corrective actions', short: 'open NCRs', weight: clamp(s.openNcr * 6 + s.pendingNcr * 2, 0, 18), max: 18, detail: `${formatCount(s.openNcr)} open, ${formatCount(s.pendingNcr)} in progress` },
    { label: 'Permits pending or expiring', short: 'permits', weight: clamp(s.pendingPermitApprovals * 5 + s.expiringPermits * 6, 0, 16), max: 16, detail: `${formatCount(s.pendingPermitApprovals)} waiting for approval, ${formatCount(s.expiringPermits)} expiring` },
    { label: 'Incident frequency and severity', short: 'incidents', weight: clamp(s.openIncidents * 6 + s.lostTime * 4, 0, 14), max: 14, detail: `${plural(s.openIncidents, 'open incident')}, ${plural(s.lostTime, 'lost-time injury', 'lost-time injuries')}` },
    { label: 'Compliance gap to target', short: 'the compliance gap', weight: clamp((s.complianceTarget - s.compliance) * 1.6, 0, 14), max: 14, detail: `${formatDecimal(s.compliance)}% on average against the ${s.complianceTarget}% target` },
    { label: 'Inspection completion gap', short: 'inspections', weight: clamp((100 - s.inspectionRate) * 0.16, 0, 8), max: 8, detail: s.inspectionsTotal ? `${formatCount(s.inspectionsCompleted)} of ${plural(s.inspectionsTotal, 'inspection')} complete` : 'No inspections recorded yet' },
    { label: 'Contractor compliance gap', short: 'contractor compliance', weight: clamp((95 - avgContractor) * 0.25, 0, 8), max: 8, detail: `Average contractor compliance ${Math.round(avgContractor)}%` },
  ]
  const riskScore = Math.round(clamp(drivers.reduce((sum, item) => sum + item.weight, 0), 0, 100))
  const riskLevel = riskScore >= 65 ? 'High' : riskScore >= 40 ? 'Elevated' : riskScore >= 20 ? 'Moderate' : 'Low'
  const levelTone: Tone = riskScore >= 65 ? 'critical' : riskScore >= 40 ? 'warning' : riskScore >= 20 ? 'gold' : 'success'
  const adding = drivers.filter((driver) => Math.round(driver.weight) > 0)
  const quiet = drivers.filter((driver) => Math.round(driver.weight) === 0)

  // 30-day outlook: 6 five-day steps, projecting the safety score using recent momentum, damped toward target.
  const momentum = d.safetyTrend.length >= 2 ? (Number(d.safetyTrend[d.safetyTrend.length - 1].score) - Number(d.safetyTrend[d.safetyTrend.length - 2].score)) / 30 : 0
  const outlook = Array.from({ length: 7 }, (_, index) => {
    const day = index * 5
    const baseProjection = clamp(s.compliance + momentum * day * 0.9 - (s.openObservationsOverdue + s.openNcr) * 0.08 * (day / 5), 60, 100)
    const withAction = clamp(baseProjection + Math.min(8, (s.openObservationsOverdue * 0.6 + s.openNcr * 0.8)) * (day / 30), 60, 100)
    return { name: day === 0 ? 'Today' : `+${day}d`, projected: Number(baseProjection.toFixed(1)), mitigated: Number(withAction.toFixed(1)) }
  })
  const dayThirty = outlook[outlook.length - 1]
  const actionsHelp = outlook.some((point) => point.mitigated !== point.projected)

  const zoneRisk = overview.zones.map((zone) => {
    const score = clamp(zone.permits * 8 + zone.observations * 9 + zone.incidents * 16 + Math.min(20, zone.workforce * 0.6), 0, 100)
    const level = score >= 60 ? 'High' : score >= 35 ? 'Elevated' : score >= 15 ? 'Moderate' : 'Low'
    return { ...zone, risk: Math.round(score), level }
  })

  // Only actions whose condition holds today are recommended.
  const recommendations = [
    s.openObservationsOverdue > 0 && { title: `Close ${plural(s.openObservationsOverdue, 'overdue observation')}`, body: 'Assign an owner and check the fix on site before the next weekly review.', tone: 'critical' },
    s.pendingPermitApprovals + s.expiringPermits > 0 && { title: [s.pendingPermitApprovals > 0 && `Clear ${plural(s.pendingPermitApprovals, 'permit approval')}`, s.expiringPermits > 0 && `${s.pendingPermitApprovals > 0 ? 'renew' : 'Renew'} or close ${plural(s.expiringPermits, 'expiring permit')}`].filter(Boolean).join(' and '), body: 'Unapproved or expired permits are a stop-work gap for high-risk activities.', tone: 'warning' },
    s.openNcr > 0 && { title: `Close ${plural(s.openNcr, 'open NCR')}`, body: 'Confirm each corrective action works and attach the evidence.', tone: 'warning' },
    s.inspectionsTotal > 0 && s.inspectionRate < 80 && { title: 'Bring inspection completion back to 80% or more', body: `It stands at ${s.inspectionRate}%.`, tone: 'info' },
  ].filter(Boolean) as Array<{ title: string; body: string; tone: Tone }>
  const actionTone: Tone = recommendations.some((item) => item.tone === 'critical') ? 'critical' : recommendations.some((item) => item.tone === 'warning') ? 'warning' : recommendations.length ? 'info' : 'success'

  const figures: KpiItem[] = [
    { id: 'risk-index', label: 'Risk index', value: riskScore, unit: '/ 100', icon: Gauge, tone: levelTone, progress: riskScore, progressTone: levelTone, hint: `${riskLevel} risk` },
    {
      id: 'outlook', label: 'Compliance in 30 days', value: formatDecimal(dayThirty.projected), unit: '%', icon: TrendingUp,
      tone: dayThirty.projected >= s.complianceTarget ? 'success' : 'warning',
      trend: { value: Math.round((dayThirty.projected - outlook[0].projected) * 10) / 10, label: 'vs today' },
      hint: actionsHelp ? `${formatDecimal(dayThirty.mitigated)}% with the priority actions closed` : undefined,
    },
    { id: 'actions', label: 'Priority actions', value: recommendations.length, icon: ShieldAlert, tone: actionTone },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Predictive risk" note={<>A guide to where to look first, not a formal risk assessment. <span className="whitespace-nowrap">Worked out {formatDateTime(d.generatedAt)}.</span></>} />

      <KpiStrip label="Risk at a glance" items={figures} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-5 [&>*]:min-w-0">
        <Panel title="Where the risk comes from" className="xl:col-span-3">
          {adding.length > 0 && (
            <ul className={cn('grid gap-x-6 gap-y-4', adding.length > 1 && 'sm:grid-cols-2')}>
              {adding.map((driver) => {
                const share = driver.weight / driver.max
                return (
                  <li key={driver.label} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-ui font-semibold leading-snug text-ink">{driver.label}</span>
                      <span className="tabular shrink-0 text-label font-semibold text-ink">{Math.round(driver.weight)} <span className="font-normal text-ink-2">of {driver.max} points</span></span>
                    </div>
                    <ProgressBar value={share * 100} tone={share >= 0.66 ? 'critical' : share >= 0.33 ? 'warning' : 'info'} className="mt-1.5" label={`${driver.label}: ${Math.round(driver.weight)} of ${driver.max} points`} />
                    <p className="mt-1 text-label leading-snug text-ink-2">{driver.detail}</p>
                  </li>
                )
              })}
            </ul>
          )}
          {quiet.length > 0 && (
            <p className={cn('text-label leading-snug text-ink-2', adding.length > 0 && 'mt-4 border-t border-line-soft pt-3')}>
              {adding.length > 0 ? `No points from: ${listWords(quiet.map((driver) => driver.short))}.` : 'No indicator adds points today.'}
            </p>
          )}
        </Panel>

        <Panel title="Priority actions" count={recommendations.length || undefined} flush={recommendations.length > 0} className="xl:col-span-2">
          {recommendations.length === 0 ? (
            <p className="flex items-center gap-2 text-ui text-ink-2"><SignMark tone="success" size={11} />Nothing needs action today</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {recommendations.map((item) => (
                <li key={item.title} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                  <SignMark tone={item.tone} size={12} className="mt-[0.3125rem]" />
                  <div className="min-w-0">
                    <p className="text-ui font-semibold leading-snug text-ink">{item.title}</p>
                    <p className="mt-0.5 text-label leading-snug text-ink-2">{item.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <ChartCard title="30-day compliance outlook" className={zoneRisk.length ? 'xl:col-span-3' : 'xl:col-span-5'} bodyClassName="pt-3">
          <OutlookChart data={outlook} target={s.complianceTarget} showActions={actionsHelp} />
        </ChartCard>

        {zoneRisk.length > 0 && (
          <ReportCard
            title="Risk by zone"
            subtitle="Out of 100"
            className="xl:col-span-2"
            table={{
              columns: ['Zone', 'Risk', 'Level', 'Permits', 'Observations', 'Incidents', 'Workers'],
              numeric: [1, 3, 4, 5, 6],
              rows: [...zoneRisk].sort((a, b) => b.risk - a.risk).map((zone) => [zone.name, zone.risk, zone.level, formatCount(zone.permits), formatCount(zone.observations), formatCount(zone.incidents), formatCount(zone.workforce)]),
            }}
            bodyClassName="pt-3"
          >
            <div className="space-y-3">
              <RankedBars
                data={zoneRisk.map((zone) => ({
                  name: zone.name,
                  count: zone.risk,
                  tone: zoneTone(zone.level),
                  detail: `${zone.level}: ${plural(zone.permits, 'permit')}, ${plural(zone.observations, 'observation')}, ${plural(zone.incidents, 'incident')}, ${plural(zone.workforce, 'worker')}`,
                }))}
                unit="of 100"
                max={100}
                zeros
                stacked
              />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-meta font-semibold text-ink-2">
                {['Low', 'Moderate', 'Elevated', 'High'].map((level) => <span key={level} className="inline-flex items-center gap-1"><SignMark tone={zoneTone(level)} />{level}</span>)}
              </div>
            </div>
          </ReportCard>
        )}
      </div>
    </div>
  )
}

/**
 * The compliance outlook: where the score goes if nothing changes (slot 2) and with the priority actions closed
 * (slot 1), against the target. When closing items would change nothing there is only the one line, in slot 1.
 */
function OutlookChart({ data, target, showActions }: { data: Array<{ name: string; projected: number; mitigated: number }>; target: number; showActions: boolean }) {
  const last = data.length - 1
  const end = data[last]
  const projectedColor = showActions ? noActionColor : withActionsColor
  // The day-30 values are written just right of the last points, outside the plot, so they never sit on the
  // target line; when the two lines end close together the labels are pushed apart.
  const pixelsPerPoint = (OUTLOOK_HEIGHT - 22 - 32) / 40
  const gap = Math.abs(end.mitigated - end.projected) * pixelsPerPoint
  const push = showActions && gap < 16 ? (16 - gap) / 2 : 0
  const endLabel = (key: 'projected' | 'mitigated') => (props: MarkLabelProps) => {
    if (props.index !== last) return <g />
    const higher = key === 'mitigated' ? end.mitigated >= end.projected : end.projected > end.mitigated
    return <text x={Number(props.x) + 10} y={Number(props.y) + (push ? (higher ? -push : push) : 0)} dy="0.35em" textAnchor="start" {...markText}>{`${formatDecimal(Number(props.value))}%`}</text>
  }
  return (
    <div>
      <div style={{ height: OUTLOOK_HEIGHT }} role="img" aria-label={`Compliance outlook: ${showActions ? `${formatDecimal(end.projected)}% in 30 days if nothing changes, ${formatDecimal(end.mitigated)}% with the priority actions closed` : `${formatDecimal(end.projected)}% in 30 days`}. The target is ${target}%.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 22, right: 58, left: 0, bottom: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="name" {...xAxisProps} padding={{ left: 12, right: 12 }} />
            <YAxis {...yAxisProps} domain={[60, 100]} ticks={[60, 70, 80, 90, 100]} width={46} tickFormatter={(value) => `${value}%`} />
            <Tooltip {...lineTooltipProps} formatter={(value, name) => [`${formatDecimal(Number(value))}%`, name === 'projected' ? (showActions ? 'If nothing changes' : 'Projected') : 'With the actions closed']} />
            <ReferenceLine y={target} {...referenceLineProps} label={{ value: `Target ${target}%`, position: 'insideBottomLeft', ...referenceLabelStyle }} />
            <Line type="monotone" dataKey="projected" stroke={projectedColor} strokeWidth={2} strokeLinecap="round" dot={lineDot(projectedColor)} activeDot={lineActiveDot(projectedColor)} isAnimationActive={false} label={endLabel('projected')} />
            {showActions && <Line type="monotone" dataKey="mitigated" stroke={withActionsColor} strokeWidth={2} strokeLinecap="round" dot={lineDot(withActionsColor)} activeDot={lineActiveDot(withActionsColor)} isAnimationActive={false} label={endLabel('mitigated')} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {showActions && <ChartLegend items={[{ label: 'With the priority actions closed', color: withActionsColor, shape: 'line' }, { label: 'If nothing changes', color: noActionColor, shape: 'line' }]} />}
    </div>
  )
}
