import { useQuery } from '@tanstack/react-query'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, ArrowUpRight, CheckCircle2, Gauge, Info, Layers, ShieldAlert, Sparkles, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getDashboard, getOverview } from '../lib/api'
import { cn, formatDateTime } from '../lib/utils'
import { Badge, Button, PageHeader, ProgressBar } from '../components/ui/primitives'
import { ChartCard, ChartLegend, chartAxisStroke, chartAxisTick, chartGridStroke, chartTooltipItemStyle, chartTooltipLabelStyle, chartTooltipStyle } from '../components/ui/chart-kit'
import { DetailGrid } from '../components/ui/tabs'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { Tooltip as HintTooltip } from '../components/ui/controls'

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value))

export function PredictiveRiskPage() {
  const { projectId, projects, openAI, navigate } = useApp()
  const dashQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const overviewQuery = useQuery({ queryKey: ['overview', projectId], queryFn: ({ signal }) => getOverview(signal) })
  const d = dashQuery.data
  const overview = overviewQuery.data
  const activeProject = projects.find((project) => project.id === projectId)
  const scopeLabel = projectId === 'all' ? 'All authorized projects' : activeProject?.name ?? 'Active project'

  if (dashQuery.isLoading || overviewQuery.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Intelligence" title="Predictive Risk" description="Where risk is building up on site, and what to do first." />
        <div className="grid gap-4 lg:grid-cols-3">{[...Array(3)].map((_, index) => <div key={index} className="surface p-5"><Skeleton className="h-4 w-32" /><Skeleton className="mt-4 h-10 w-24" /><Skeleton className="mt-3 h-3 w-full" /></div>)}</div>
        <Skeleton className="h-[360px] rounded-2xl" />
      </div>
    )
  }
  if (dashQuery.isError || overviewQuery.isError || !d || !overview) {
    return <div className="surface mt-6 p-6"><ErrorState message={(dashQuery.error as Error)?.message ?? (overviewQuery.error as Error)?.message ?? 'Risk model data could not be loaded.'} onRetry={() => { void dashQuery.refetch(); void overviewQuery.refetch() }} /></div>
  }

  const s = d.stats
  const avgContractor = d.contractorPerformance.length ? d.contractorPerformance.reduce((sum, item) => sum + item.compliance, 0) / d.contractorPerformance.length : 100

  // Transparent deterministic leading-indicator model (0–100, higher = more risk).
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
  const drivers = [
    { label: 'Overdue observations', weight: clamp(s.openObservationsOverdue * 9, 0, 22), detail: `${s.openObservationsOverdue} of ${s.openObservations} open observations are past due`, max: 22 },
    { label: 'Open NCRs & corrective actions', weight: clamp(s.openNcr * 6 + s.pendingNcr * 2, 0, 18), detail: `${s.openNcr} open · ${s.pendingNcr} in progress`, max: 18 },
    { label: 'Permits pending or expiring', weight: clamp(s.pendingPermitApprovals * 5 + s.expiringPermits * 6, 0, 16), detail: `${s.pendingPermitApprovals} pending approval · ${s.expiringPermits} expiring`, max: 16 },
    { label: 'Incident frequency & severity', weight: clamp(s.openIncidents * 6 + s.lostTime * 4, 0, 14), detail: `${plural(s.incidents, 'incident')} · ${s.lostTime} lost time · ${s.daysSinceLti == null ? 'days since LTI not recorded' : `${s.daysSinceLti} days since LTI`}`, max: 14 },
    { label: 'Compliance gap to target', weight: clamp((s.complianceTarget - s.compliance) * 1.6, 0, 14), detail: `${s.compliance}% against ${s.complianceTarget}% target`, max: 14 },
    { label: 'Inspection completion gap', weight: clamp((100 - s.inspectionRate) * 0.16, 0, 8), detail: s.inspectionsTotal ? `${s.inspectionsCompleted} of ${s.inspectionsTotal} inspections complete` : 'No inspections recorded yet', max: 8 },
    { label: 'Contractor compliance gap', weight: clamp((95 - avgContractor) * 0.25, 0, 8), detail: d.contractorPerformance.length ? `Average contractor compliance ${Math.round(avgContractor)}%` : 'No contractors registered yet', max: 8 },
  ]
  const riskScore = Math.round(clamp(drivers.reduce((sum, item) => sum + item.weight, 0), 0, 100))
  const riskLevel = riskScore >= 65 ? 'High' : riskScore >= 40 ? 'Elevated' : riskScore >= 20 ? 'Moderate' : 'Low'
  const levelTone = riskScore >= 65 ? 'critical' : riskScore >= 40 ? 'warning' : riskScore >= 20 ? 'gold' : 'success'
  const levelColor = { critical: 'var(--critical)', warning: 'var(--warning)', gold: 'var(--gold)', success: 'var(--success)' }[levelTone]

  // 30-day outlook: 6 five-day steps, projecting the safety score using recent momentum, damped toward target.
  const momentum = d.safetyTrend.length >= 2 ? (Number(d.safetyTrend[d.safetyTrend.length - 1].score) - Number(d.safetyTrend[d.safetyTrend.length - 2].score)) / 30 : 0
  const outlook = Array.from({ length: 7 }, (_, index) => {
    const day = index * 5
    const baseProjection = clamp(s.compliance + momentum * day * 0.9 - (s.openObservationsOverdue + s.openNcr) * 0.08 * (day / 5), 60, 100)
    const withAction = clamp(baseProjection + Math.min(8, (s.openObservationsOverdue * 0.6 + s.openNcr * 0.8)) * (day / 30), 60, 100)
    return { name: day === 0 ? 'Today' : `+${day}d`, projected: Number(baseProjection.toFixed(1)), mitigated: Number(withAction.toFixed(1)) }
  })

  const dayThirty = outlook[outlook.length - 1]

  const zoneRisk = overview.zones.map((zone) => {
    const score = clamp(zone.permits * 8 + zone.observations * 9 + zone.incidents * 16 + Math.min(20, zone.workforce * 0.6), 0, 100)
    const level = score >= 60 ? 'High' : score >= 35 ? 'Elevated' : score >= 15 ? 'Moderate' : 'Low'
    return { ...zone, risk: Math.round(score), level }
  })

  // Only actions whose condition holds today are recommended.
  const recommendations = [
    s.openObservationsOverdue > 0 && { title: `Close ${plural(s.openObservationsOverdue, 'overdue observation')}`, body: 'Assign an owner and check the fix on site before the next weekly review.', tone: 'critical', icon: AlertTriangle },
    s.pendingPermitApprovals + s.expiringPermits > 0 && { title: [s.pendingPermitApprovals > 0 && `Clear ${plural(s.pendingPermitApprovals, 'permit approval')}`, s.expiringPermits > 0 && `renew or close ${s.expiringPermits} expiring`].filter(Boolean).join(' and '), body: 'Unapproved or expired permits are a stop-work gap for high-risk activities.', tone: 'warning', icon: Activity },
    s.openNcr > 0 && { title: `Close ${plural(s.openNcr, 'open NCR')}`, body: 'Confirm each corrective action works and attach the evidence.', tone: 'warning', icon: TrendingUp },
    s.inspectionsTotal > 0 && s.inspectionRate < 80 && { title: 'Bring inspection completion back to 80% or more', body: `Currently ${s.inspectionRate}%. Schedule the pending inspections in the look-ahead list.`, tone: 'info', icon: Gauge },
  ].filter(Boolean) as Array<{ title: string; body: string; tone: string; icon: typeof AlertTriangle }>

  const recommendPrompt = `What are the top predictive risks in ${scopeLabel} and what actions should I prioritise?`

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Intelligence"
        title="Predictive Risk"
        description={`Where risk is building up at ${scopeLabel}, worked out from today's records, and what to do first.`}
        actions={<Button variant="primary" size="sm" icon={<Sparkles size={14} />} onClick={() => openAI(recommendPrompt)}>Ask Biggie for controls</Button>}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="surface relative overflow-hidden p-5 lg:col-span-1">
          <div className="pointer-events-none absolute -right-12 -top-12 size-40 rounded-full" style={{ background: 'radial-gradient(circle, var(--gold-soft), transparent 68%)' }} />
          <div className="flex items-center justify-between">
            <div className="eyebrow flex items-center gap-1.5">Overall risk index<InfoTip label="How the risk index is worked out">Points are added for overdue observations, open NCRs, permits waiting or expiring, open incidents, the gap to the safety target, missed inspections and contractor compliance. 0 is lowest risk, 100 highest. It updates every time you open this page.</InfoTip></div>
            <Badge tone={levelTone}>{riskLevel} risk</Badge>
          </div>
          <div className="mt-4 flex items-end gap-2">
            <span className="font-display text-[54px] font-semibold leading-none tracking-[-0.04em] text-ink">{riskScore}</span>
            <span className="mb-1.5 text-[12px] font-semibold text-ink-3">/ 100</span>
          </div>
          <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-surface-3">
            {[0, 25, 50, 75].map((start) => <span key={start} className="h-full flex-1 border-r border-surface last:border-0" style={{ background: start < riskScore ? levelColor : 'transparent' }} />)}
          </div>
          <div className="mt-1.5 flex justify-between text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-3"><span>Low</span><span>Moderate</span><span>Elevated</span><span>High</span></div>
          <p className="mt-4 text-[12px] leading-relaxed text-ink-2">
            {riskScore >= 40
              ? 'Leading indicators show elevated exposure. Prioritise closing overdue observations and clearing the permit approval queue before starting new high-risk work.'
              : 'Leading indicators are within a manageable range. Keep closing observations on time and maintain inspection completion.'}
          </p>
          <div className="mt-4 text-[10px] text-ink-3">Worked out {formatDateTime(d.generatedAt)}</div>
        </section>

        <section className="surface p-5 lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <div><div className="eyebrow">What adds to the index</div><h2 className="mt-1 font-display text-[15px] font-semibold tracking-tight text-ink">Where the risk comes from</h2></div>
            <Gauge size={18} className="text-ink-3" />
          </div>
          <div className="mt-4 grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
            {drivers.map((driver) => (
              <div key={driver.label}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12px] font-bold text-ink">{driver.label}</span>
                  <span className="shrink-0 font-mono text-[10.5px] font-bold text-ink-2">{Math.round(driver.weight)} / {driver.max}</span>
                </div>
                <ProgressBar value={(driver.weight / driver.max) * 100} tone={driver.weight / driver.max >= 0.66 ? 'critical' : driver.weight / driver.max >= 0.33 ? 'warning' : 'success'} className="mt-1.5" />
                <div className="mt-1 text-[10.5px] leading-snug text-ink-3">{driver.detail}</div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard title="30-day compliance outlook" subtitle="Where the score is heading, based on the last month's change and today's open items" className="xl:col-span-3" bodyClassName="pt-3">
          <div style={{ height: 270 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={outlook} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="outlookFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-blue)" stopOpacity={0.26} /><stop offset="100%" stopColor="var(--chart-blue)" stopOpacity={0.02} /></linearGradient>
                </defs>
                <CartesianGrid stroke={chartGridStroke} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} />
                <YAxis domain={[60, 100]} ticks={[60, 70, 80, 90, 100]} tick={chartAxisTick} tickLine={false} axisLine={false} width={48} tickFormatter={(value) => `${value}%`} />
                <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartTooltipLabelStyle} itemStyle={chartTooltipItemStyle} cursor={{ stroke: 'var(--border)' }} formatter={(value, name) => [`${value}%`, name === 'projected' ? 'Projected (no action)' : 'With recommended actions']} />
                <ReferenceLine y={s.complianceTarget} stroke="var(--chart-green)" strokeDasharray="5 5" label={{ value: `Target ${s.complianceTarget}%`, position: 'insideBottomRight', fill: 'var(--chart-green)', fontSize: 10, fontWeight: 700 }} />
                <Area type="monotone" dataKey="projected" stroke="var(--chart-gold)" strokeWidth={2.2} fill="none" strokeDasharray="5 4" dot={false} />
                <Area type="monotone" dataKey="mitigated" stroke="var(--chart-blue)" strokeWidth={2.2} fill="url(#outlookFill)" dot={{ r: 2.5, fill: 'var(--surface)', stroke: 'var(--chart-blue)', strokeWidth: 2 }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="px-3"><ChartLegend items={[{ label: 'Projected without intervention', color: 'var(--chart-gold)', shape: 'line' }, { label: 'With recommended actions closed out', color: 'var(--chart-blue)', shape: 'line' }]} /></div>
          <div className="mx-2 mt-2 rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-2">
            {dayThirty.mitigated > dayThirty.projected ? (
              <>In 30 days: <span className="font-bold text-ink">{dayThirty.projected}%</span> if open items stay untouched, improving to <span className="font-bold text-success">{dayThirty.mitigated}%</span> when overdue observations and open NCRs are closed on plan.</>
            ) : (
              <>In 30 days: <span className="font-bold text-ink">{dayThirty.projected}%</span> · <span className="font-bold text-ink">Stable</span>. There are no overdue observations or open NCRs to close, so closing items would not change it.</>
            )}
          </div>
        </ChartCard>

        <section className="surface flex flex-col p-5 xl:col-span-2">
          <div className="flex items-center justify-between"><div className="eyebrow">Recommended controls</div><ShieldAlert size={16} className="text-gold" /></div>
          <h2 className="mt-1 font-display text-[15px] font-semibold tracking-tight text-ink">Priority actions for the next 14 days</h2>
          <div className="mt-4 space-y-2.5">
            {(recommendations.length ? recommendations : [
              { title: 'Nothing needs action right now', body: 'No overdue observations, open NCRs, waiting permits or missed inspections in the registers. Keep closing items on time.', tone: 'success', icon: CheckCircle2 },
            ]).map((item) => {
              const Icon = item.icon
              const tones = { critical: 'border-critical/25 bg-critical-soft text-critical', warning: 'border-warning/25 bg-warning-soft text-warning', success: 'border-success/25 bg-success-soft text-success', info: 'border-info/25 bg-info-soft text-info' }
              return (
                <div key={item.title} className="flex items-start gap-3 rounded-xl border border-line-soft bg-surface-2/40 px-3.5 py-3">
                  <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border', tones[item.tone as keyof typeof tones])}><Icon size={13} /></span>
                  <div><div className="text-[12px] font-bold text-ink">{item.title}</div><div className="mt-0.5 text-[11px] leading-relaxed text-ink-2">{item.body}</div></div>
                </div>
              )
            })}
          </div>
          <Button variant="secondary" size="sm" className="mt-auto w-full" icon={<Sparkles size={13} />} onClick={() => openAI(recommendPrompt)}>Discuss with Biggie</Button>
        </section>
      </div>

      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-5 pb-3 pt-4">
          <div><div className="eyebrow flex items-center gap-1.5">Site risk heat map<InfoTip label="How zone scores are worked out">Each zone gets points for its open permits, open observations and open incidents, plus a little for how many people work there. Higher means more risk.</InfoTip></div><h2 className="mt-1 font-display text-[15px] font-semibold tracking-tight text-ink">Risk by zone</h2></div>
          <div className="flex items-center gap-2 text-[10px] font-bold text-ink-2"><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-success/70" />Low</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-gold-bright/70" />Moderate</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-warning/80" />Elevated</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-critical/80" />High</span></div>
        </div>
        {zoneRisk.length === 0 ? (
          <EmptyState
            icon={<Layers size={21} />}
            title="No site zones yet"
            description="The heat map fills in once the site layout with its zones is added in Project Overview."
            action={<Button variant="secondary" size="sm" onClick={() => navigate('project-overview')}>Open Project Overview</Button>}
            className="py-10"
          />
        ) : (
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-5">
          {zoneRisk.map((zone) => {
            const levelClass = zone.level === 'High' ? 'border-critical/40 bg-critical-soft' : zone.level === 'Elevated' ? 'border-warning/35 bg-warning-soft' : zone.level === 'Moderate' ? 'border-gold-bright/30 bg-gold-soft' : 'border-success/30 bg-success-soft'
            const textClass = zone.level === 'High' ? 'text-critical' : zone.level === 'Elevated' ? 'text-warning' : zone.level === 'Moderate' ? 'text-gold' : 'text-success'
            return (
              <div key={zone.id} className={cn('rounded-xl border p-3.5', levelClass)}>
                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-[12.5px] font-bold text-ink">{zone.name}</div><div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">{zone.type}</div></div><span className={cn('font-display text-[24px] font-semibold leading-none tracking-tight', textClass)}>{zone.risk}</span></div>
                <div className="mt-2.5 inline-flex items-center gap-1 rounded-md bg-surface/70 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em]"><span className={textClass}>{zone.level}</span></div>
                <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
                  {[['Permits', zone.permits], ['Obs', zone.observations], ['Inc', zone.incidents]].map(([label, value]) => <div key={String(label)} className="rounded-lg bg-surface/70 px-1 py-1.5"><div className="font-mono text-[12px] font-bold text-ink">{value}</div><div className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-ink-3">{label}</div></div>)}
                </div>
                <div className="mt-2.5 text-[10.5px] text-ink-2">{zone.workforce} workers in zone</div>
              </div>
            )
          })}
        </div>
        )}
      </section>

      <div className="surface p-5">
        <div className="eyebrow mb-3">Figures used</div>
        <DetailGrid columns={4} items={[
          { label: 'Open observations', value: `${s.openObservations} (${s.openObservationsOverdue} overdue)` },
          { label: 'Open NCRs', value: `${s.openNcr} (${s.pendingNcr} in progress)` },
          { label: 'Permits', value: `${s.activePermits} active · ${s.pendingPermitApprovals} pending · ${s.expiringPermits} expiring` },
          { label: 'Inspection completion', value: s.inspectionsTotal ? `${s.inspectionRate}% (${s.inspectionsCompleted}/${s.inspectionsTotal})` : 'None recorded' },
          { label: 'Incidents', value: `${s.incidents} total · ${s.nearMiss} near miss · ${s.lostTime} lost time` },
          { label: 'Compliance', value: `${s.compliance}% vs ${s.complianceTarget}% target` },
          { label: 'Contractor compliance', value: d.contractorPerformance.length ? `${Math.round(avgContractor)}% average` : 'No contractors yet' },
          { label: 'Days since LTI', value: s.daysSinceLti == null ? 'Not recorded' : String(s.daysSinceLti) },
        ]} />
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-2.5 text-[11px] text-ink-2">
          <ArrowUpRight size={13} className="text-gold" />
          <span>This is a guide to help you decide where to look first. It is not a formal risk assessment, so use it with your own judgement on site.</span>
        </div>
      </div>
    </div>
  )
}

function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <HintTooltip content={children} side="bottom" align="start">
      <button type="button" aria-label={label} className="grid size-5 place-items-center rounded-full text-ink-3 normal-case tracking-normal transition-colors hover:bg-surface-2 hover:text-ink focus-visible:text-ink"><Info size={13} /></button>
    </HintTooltip>
  )
}
